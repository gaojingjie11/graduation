"""Compare per-day and per-sample encryption on the same generated replay samples."""

import argparse
import base64
import csv
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from importlib.metadata import version
import json
from math import ceil
from pathlib import Path
import platform
from secrets import token_bytes
from statistics import median
from time import perf_counter_ns

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import scheme, worker

DEVICE = "RHF-01"
DAY = "2026-11-08"
ZONE = timezone(timedelta(hours=8))
CAPABILITY = f"cap:telemetry.read@dev:{DEVICE}"
POLICY = f"(actor:human OR actor:data) AND {CAPABILITY}"
MODES = ("daily_hybrid", "per_sample_hybrid", "per_sample_abe")
KEY_BYTES = 32
NONCE_BYTES = 12


def ms(start: int) -> float:
    return (perf_counter_ns() - start) / 1_000_000


@dataclass
class Timing:
    abe_ms: float = 0
    aes_ms: float = 0
    codec_ms: float = 0
    abe_calls: int = 0


@dataclass(frozen=True)
class Sample:
    time: str
    values: bytes


@dataclass(frozen=True)
class EncryptedDay:
    mode: str
    abes: tuple[tuple[str, ...], ...]
    records: tuple[bytes, ...]
    lengths: tuple[int, ...]


def samples_for_day(fixture: dict) -> list[Sample]:
    samples = []
    minutes = []
    for entry in fixture[DEVICE]:
        at = datetime.fromisoformat(entry["time"]).astimezone(ZONE)
        if at.date().isoformat() != DAY or at.minute % 10 or at.second or at.microsecond:
            continue
        minutes.append(at.hour * 60 + at.minute)
        values = json.dumps(entry["values"], separators=(",", ":"), sort_keys=True, allow_nan=False).encode()
        samples.append(Sample(at.isoformat(), values))
    if minutes != list(range(0, 24 * 60, 10)):
        raise ValueError("fixture must contain all 144 ten-minute samples for the selected day")
    return samples


def encrypt_block(pk: scheme.PublicKey, raw: bytes, timing: Timing) -> str:
    start = perf_counter_ns()
    ciphertext = scheme.encaps(pk, POLICY, raw)
    timing.abe_ms += ms(start)
    timing.abe_calls += 1
    start = perf_counter_ns()
    packed = worker.pack(ciphertext)
    timing.codec_ms += ms(start)
    return packed


def decrypt_block(key: scheme.SubjectKey, packed: str, timing: Timing) -> bytes:
    start = perf_counter_ns()
    ciphertext = worker.unpack(POLICY, packed)
    timing.codec_ms += ms(start)
    start = perf_counter_ns()
    raw = scheme.decaps(worker.PARAMS, ciphertext, key)
    timing.abe_ms += ms(start)
    timing.abe_calls += 1
    return raw


def sample_aad(sample: Sample, header: tuple[str, ...]) -> bytes:
    digest = sha256(header[0].encode("ascii")).hexdigest()
    return f"sampling-benchmark/v1|{DEVICE}|{sample.time}|{POLICY}|{digest}".encode()


def encrypt_day(pk: scheme.PublicKey, samples: list[Sample], mode: str, timing: Timing) -> EncryptedDay:
    headers = []
    records = []
    lengths = []
    if mode == "per_sample_abe":
        for sample in samples:
            raw = sample.values
            headers.append(tuple(encrypt_block(pk, raw[i:i + KEY_BYTES].ljust(KEY_BYTES, b"\0"), timing)
                                 for i in range(0, len(raw), KEY_BYTES)))
            lengths.append(len(raw))
    else:
        for index, sample in enumerate(samples):
            if index == 0 or mode == "per_sample_hybrid":
                dek = token_bytes(KEY_BYTES)
                headers.append((encrypt_block(pk, dek, timing),))
                aes = AESGCM(dek)
            nonce = token_bytes(NONCE_BYTES)
            aad = sample_aad(sample, headers[-1])
            start = perf_counter_ns()
            sealed = aes.encrypt(nonce, sample.values, aad)
            timing.aes_ms += ms(start)
            records.append(nonce + sealed)
    return EncryptedDay(mode, tuple(headers), tuple(records), tuple(lengths))


def decrypt_range(day: EncryptedDay, samples: list[Sample], key: scheme.SubjectKey,
                  indices: range, timing: Timing) -> list[bytes]:
    if day.mode == "per_sample_abe":
        return [b"".join(decrypt_block(key, block, timing) for block in day.abes[i])[:day.lengths[i]] for i in indices]
    result = []
    for offset, i in enumerate(indices):
        header = day.abes[0 if day.mode == "daily_hybrid" else i]
        if offset == 0 or day.mode == "per_sample_hybrid":
            aes = AESGCM(decrypt_block(key, header[0], timing))
        record = day.records[i]
        aad = sample_aad(samples[i], header)
        start = perf_counter_ns()
        raw = aes.decrypt(record[:NONCE_BYTES], record[NONCE_BYTES:], aad)
        timing.aes_ms += ms(start)
        result.append(raw)
    return result


def measurements(timing: Timing, total: float) -> dict:
    return {"totalMs": total, "abeMs": timing.abe_ms, "aesGcmMs": timing.aes_ms,
            "codecMs": timing.codec_ms, "otherMs": max(0.0, total - timing.abe_ms - timing.aes_ms - timing.codec_ms),
            "abeOperations": timing.abe_calls}


def measure(samples: list[Sample], warmups: int, repeats: int) -> tuple[dict, list[dict]]:
    start = perf_counter_ns()
    pk, msk = scheme.setup(worker.PARAMS, {"actor:human", "actor:data", "actor:maintenance", CAPABILITY})
    setup_ms = ms(start)
    start = perf_counter_ns()
    key = scheme.extract(pk, msk, "sampling-benchmark-reader", {"actor:data", CAPABILITY})
    issue_ms = ms(start)
    denied = scheme.extract(pk, msk, "sampling-benchmark-denied", {"actor:data"})
    sizes = {}
    rows = []
    for run in range(-warmups, repeats):
        rotation = run % len(MODES)
        for mode in MODES[rotation:] + MODES[:rotation]:
            prefix = {"mode": mode, "trial": run + 1, "warmup": run < 0}
            timing = Timing()
            start = perf_counter_ns()
            ciphertext = encrypt_day(pk, samples, mode, timing)
            total = ms(start)
            abe_bytes = sum(len(base64.b64decode(block, validate=True)) for group in ciphertext.abes for block in group)
            aes_bytes = sum(map(len, ciphertext.records))
            sizes[mode] = {"abeBytes": abe_bytes, "aesGcmBytes": aes_bytes, "ciphertextBytes": abe_bytes + aes_bytes}
            if run == -warmups:
                try:
                    decrypt_range(ciphertext, samples, denied, range(1), Timing())
                except scheme.PolicyDenied:
                    pass
                else:
                    raise RuntimeError(f"{mode}: unauthorized key recovered a sample")
            rows.append({**prefix, "operation": "encrypt", "samples": len(samples), **measurements(timing,total)})
            for count in (1, 12, len(samples)):
                indices = range(len(samples) - count, len(samples))
                timing = Timing()
                start = perf_counter_ns()
                raw = decrypt_range(ciphertext, samples, key, indices, timing)
                total = ms(start)
                if raw != [samples[i].values for i in indices]:
                    raise RuntimeError(f"{mode}/{count}: recovered sample differs from input")
                rows.append({**prefix, "operation": "decrypt", "samples": count, **measurements(timing,total)})
        print(f"completed trial {run+1}/{repeats}" if run >= 0 else "completed warmup", flush=True)
    return {"setupMs": setup_ms, "subjectIssueMs": issue_ms, "ciphertextSizes": sizes}, rows


def summarize(rows: list[dict]) -> list[dict]:
    groups: dict[tuple, list[dict]] = {}
    for row in rows:
        if not row["warmup"]:
            key = row["mode"], row["operation"], row["samples"]
            groups.setdefault(key, []).append(row)
    summary = []
    for (mode, operation, samples), group in sorted(groups.items()):
        metrics = {}
        for field in ("totalMs","abeMs","aesGcmMs","codecMs","otherMs"):
            values = sorted(item[field] for item in group)
            metrics[field] = {"p50": median(values), "p95": values[ceil(len(values) * .95) - 1]}
        summary.append({"mode":mode,"operation":operation,"samples":samples,"abeOperations":group[0]["abeOperations"],
                        "trials":len(group),"metrics":metrics})
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="prefix of the new CSV and JSON files")
    parser.add_argument("--warmups", type=int, default=2)
    parser.add_argument("--repeats", type=int, default=15)
    args = parser.parse_args()
    if args.warmups < 0 or args.repeats < 1:
        parser.error("warmups must be non-negative and repeats must be positive")
    json_file, csv_file = (args.out.with_suffix(ext) for ext in (".json",".csv"))
    if json_file.exists() or csv_file.exists():
        parser.error("output files already exist")
    fixture = args.fixture.read_bytes()
    samples = samples_for_day(json.loads(fixture))
    phases, rows = measure(samples,args.warmups,args.repeats)
    report = {
        "fixtureSha256":sha256(fixture).hexdigest(),"device":DEVICE,"day":DAY,"timezone":"UTC+8","sampleMinutes":10,
        "samples":len(samples),"sampleBytes":sum(len(sample.values) for sample in samples),"policy":POLICY,"profile":worker.PROFILE,
        "parameterN":worker.PARAMS.n,"parameterQ":worker.PARAMS.q,"parameterM":worker.PARAMS.m,
        "warmupsPerMode":args.warmups,"trialsPerCase":args.repeats,
        "environment":{"system":platform.system(),"osRelease":platform.release(),"machine":platform.machine(),
                       "python":platform.python_version(),"numpy":version("numpy"),"cryptography":version("cryptography")},
        "verified":{"authorizedReadback":True,"deniedWithoutDeviceAttribute":True},
        **phases,"summary":summarize(rows),
    }
    with json_file.open("x") as output:
        json.dump(report,output,indent=2,ensure_ascii=False)
        output.write("\n")
    with csv_file.open("x",newline="") as output:
        writer = csv.DictWriter(output,fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


if __name__ == "__main__":
    main()
