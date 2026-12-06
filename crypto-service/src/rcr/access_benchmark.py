"""Compare fixed replay reads locally with no model or application services."""

import argparse
import base64
import csv
from dataclasses import dataclass
from hashlib import sha256
from importlib.metadata import version
import json
import math
from pathlib import Path
import platform
import re
from secrets import token_bytes
from statistics import mean, median
from tempfile import TemporaryDirectory
from time import perf_counter_ns

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from msgpack import packb, unpackb

from . import scheme, worker
from .benchmark import LATTICE_SCHEME, timed
from .pairing import CURVE, SCHEME as PAIRING_SCHEME, PairingBaseline
from .policy import spm_gen

PLAIN = "plaintext"
ENGINES = (PLAIN, LATTICE_SCHEME, PAIRING_SCHEME)
DAY = "2026-11-08"
FURNACE = "RHF-01"
FAN = "IDF-01"
MODES = ("reuse", "issue")
METRICS = ("totalMs", "storageMs", "keyIssueMs", "abeDecMs", "aesDecMs", "processMs",
           "storedBytes", "payloadBytes", "baselineDeltaMs", "baselineDeltaPercent")


@dataclass(frozen=True)
class Block:
    name: str
    policy: str
    payload: bytes
    count: int
    kind: str = "telemetry"

    @property
    def aad(self) -> bytes:
        return f"access-benchmark/v1/{self.name}/{self.policy}".encode()


@dataclass(frozen=True)
class Workload:
    name: str
    blocks: tuple[Block, ...]

    @property
    def attributes(self) -> frozenset[str]:
        return frozenset(label for block in self.blocks for label in spm_gen(block.policy).labels)


def workloads(history: dict, handbook: str) -> tuple[Workload, ...]:
    days: dict[tuple[str, str], list[dict]] = {}
    for code, samples in sorted(history.items()):
        for sample in samples:
            day = sample["time"].split("T", 1)[0]
            days.setdefault((code, day), []).append(sample)
    blocks = {
        (code, day): Block(f"{code}-{day}", f"actor:data AND cap:telemetry.read@dev:{code}",
                           json.dumps(samples, separators=(",", ":")).encode(), len(samples))
        for (code, day), samples in sorted(days.items())
    }
    day_blocks = tuple(block for (_, day), block in blocks.items() if day == DAY)
    furnace_week = tuple(block for (code, _), block in blocks.items() if code == FURNACE)
    chapters = []
    for section in re.split(r"(?m)^## ", handbook)[1:]:
        marker = re.search(r"<!-- devices: ([^>]+?) -->", section)
        if not marker:
            continue
        codes = tuple(code.strip() for code in marker[1].split(","))
        if not set(codes) <= {FURNACE, FAN}:
            continue
        requirements = [f"cap:knowledge.l2@dev:{code}" for code in codes]
        if "<!-- telemetry: required -->" in section:
            requirements += [f"cap:telemetry.read@dev:{code}" for code in codes]
        chapters.append(Block(f"furnace-chapter-{len(chapters) + 1}", " AND ".join(["actor:maintenance", *requirements]),
                              ("## " + section).encode(), 1, "knowledge"))
    if len(history) != 10 or len(blocks) != 80 or len(day_blocks) != 10 or len(chapters) != 4:
        raise ValueError("unexpected replay coverage")
    return (
        Workload("single", (blocks[(FURNACE, DAY)],)),
        Workload("compare", (blocks[(FURNACE, DAY)], blocks[(FAN, DAY)])),
        Workload("week", furnace_week),
        Workload("line_day", day_blocks),
        Workload("line_week", tuple(blocks.values())),
        Workload("knowledge", tuple(chapters)),
    )


def process_payload(block: Block, raw: bytes) -> tuple[int, str]:
    if block.kind == "knowledge":
        title, _, _ = raw.decode().partition("\n")
        return 1, title
    samples = json.loads(raw)
    metrics = samples[0]["values"]
    maxima = {key: max(sample["values"][key] for sample in samples) for key in metrics}
    return len(samples), json.dumps(maxima, sort_keys=True)


def issue(engine: str, pairing: PairingBaseline, lattice_keys, pairing_keys, attributes: frozenset[str]):
    if engine == LATTICE_SCHEME:
        return scheme.extract(*lattice_keys, "fixed-access-reader", set(attributes))
    return pairing.extract(*pairing_keys, set(attributes))


def stored_payload(block: Block, engine: str, pairing: PairingBaseline, lattice_pk, pairing_pk) -> bytes:
    if engine == PLAIN:
        return packb((b"", b"", block.payload), use_bin_type=True)
    dek, nonce = token_bytes(32), token_bytes(12)
    if engine == LATTICE_SCHEME:
        wrapped = base64.b64decode(worker.pack(scheme.encaps(lattice_pk, block.policy, dek)))
    else:
        cipher, _ = pairing.encaps(pairing_pk, block.policy, dek)
        wrapped = pairing.pack_ciphertext(cipher)
    sealed = AESGCM(dek).encrypt(nonce, block.payload, block.aad)
    return packb((wrapped, nonce, sealed), use_bin_type=True)


def read_key(engine: str, block: Block, wrapped: bytes, key, pairing: PairingBaseline, pairing_pk) -> bytes:
    if engine == LATTICE_SCHEME:
        ciphertext = worker.unpack(block.policy, base64.b64encode(wrapped).decode())
        return scheme.decaps(worker.PARAMS, ciphertext, key)
    ciphertext = pairing.unpack_ciphertext(wrapped)
    dek, _ = pairing.decaps(pairing_pk, key, ciphertext)
    return dek


def run_trial(work: Workload, mode: str, engine: str, index: int, files, expected, warm_keys,
              pairing: PairingBaseline, lattice_keys, pairing_keys) -> dict:
    row = {"series": mode, "variation": work.name, "scheme": engine, "trial": index + 1,
           "warmup": index < 0, "success": False, "error": None, "blocks": len(work.blocks),
           "items": sum(block.count for block in work.blocks)}
    collected = []
    try:
        key, key_ms = warm_keys.get(engine), None
        storage_ms = process_ms = abe_ms = aes_ms = 0.0
        stored_bytes = payload_bytes = 0
        started = perf_counter_ns()
        if mode == "issue" and engine != PLAIN:
            key, key_ms = timed(issue, engine, pairing, lattice_keys, pairing_keys, work.attributes)
        for block in work.blocks:
            raw, elapsed = timed(files[(engine, block.name)].read_bytes)
            storage_ms += elapsed
            stored_bytes += len(raw)
            (wrapped, nonce, payload), elapsed = timed(unpackb, raw)
            process_ms += elapsed
            if engine != PLAIN:
                dek, elapsed = timed(read_key, engine, block, wrapped, key, pairing, pairing_keys[0])
                abe_ms += elapsed
                payload, elapsed = timed(lambda: AESGCM(dek).decrypt(nonce, payload, block.aad))
                aes_ms += elapsed
            payload_bytes += len(payload)
            summary, elapsed = timed(process_payload, block, payload)
            process_ms += elapsed
            collected.append((payload, summary))
        total_ms = (perf_counter_ns() - started) / 1_000_000
        row.update(totalMs=total_ms, storageMs=storage_ms, processMs=process_ms, storedBytes=stored_bytes,
                   payloadBytes=payload_bytes, keyIssueMs=key_ms, abeDecMs=abe_ms if engine != PLAIN else None,
                   aesDecMs=aes_ms if engine != PLAIN else None)
        row["success"] = collected == expected
        if not row["success"]:
            row["error"] = "RESULT_MISMATCH"
    except Exception as error:
        row["error"] = type(error).__name__
    return row


def summarize(trials: list[dict]) -> list[dict]:
    grouped: dict[tuple, list[dict]] = {}
    for row in trials:
        if not row["warmup"]:
            grouped.setdefault((row["series"], row["variation"], row["scheme"]), []).append(row)
    result = []
    for (mode, name, engine), rows in grouped.items():
        success = [row for row in rows if row["success"]]
        metrics = {}
        for metric in METRICS:
            values = sorted(row[metric] for row in success if row.get(metric) is not None)
            if values:
                metrics[metric] = {"mean": mean(values), "p50": median(values),
                                   "p95": values[math.ceil(.95 * len(values)) - 1]}
        result.append({"series": mode, "variation": name, "scheme": engine, "trials": len(rows),
                       "successes": len(success), "failures": len(rows) - len(success), "metrics": metrics})
    return result


def measure(cases: tuple[Workload, ...], warmups: int, repeats: int) -> list[dict]:
    universe = set().union(*(case.attributes for case in cases))
    pairing = PairingBaseline(universe)
    lattice_keys = scheme.setup(worker.PARAMS, universe)
    pairing_keys = pairing.setup()
    trials = []
    with TemporaryDirectory(prefix="rcr-fixed-access-") as directory:
        files = {}
        for block in {block.name: block for case in cases for block in case.blocks}.values():
            for engine in ENGINES:
                target = Path(directory, f"{engine}-{block.name}")
                target.write_bytes(stored_payload(block, engine, pairing, lattice_keys[0], pairing_keys[0]))
                files[(engine, block.name)] = target
        for case in cases:
            expected = [(block.payload, process_payload(block, block.payload)) for block in case.blocks]
            if any(summary[0] != block.count for block, (_, summary) in zip(case.blocks, expected)):
                raise ValueError("invalid workload response count")
            warm_keys = {engine: issue(engine, pairing, lattice_keys, pairing_keys, case.attributes)
                         for engine in ENGINES if engine != PLAIN}
            for mode in MODES:
                print(f"{mode}/{case.name}: {len(case.blocks)} blocks", flush=True)
                for index in range(-warmups, repeats):
                    offset = index % len(ENGINES)
                    order = ENGINES[offset:] + ENGINES[:offset]
                    rows = [run_trial(case, mode, engine, index, files, expected, warm_keys,
                                      pairing, lattice_keys, pairing_keys) for engine in order]
                    plain = next(row for row in rows if row["scheme"] == PLAIN)
                    if plain["success"]:
                        for row in rows:
                            if row["success"] and row["scheme"] != PLAIN:
                                delta = row["totalMs"] - plain["totalMs"]
                                row.update(baselineDeltaMs=delta, baselineDeltaPercent=100 * delta / plain["totalMs"])
                    trials.extend(row for row in rows if index >= 0 or not row["success"])
    return trials


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", required=True, type=Path, help="generated replay JSON from Go bench-fixture")
    parser.add_argument("--handbook", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path, help="output file prefix")
    parser.add_argument("--warmups", default=6, type=int)
    parser.add_argument("--repeats", default=30, type=int)
    parser.add_argument("--pbc-version", required=True)
    args = parser.parse_args()
    if args.warmups < 0 or args.repeats < 1:
        parser.error("invalid trial count")
    fixture, handbook = args.fixture.read_bytes(), args.handbook.read_bytes()
    cases = workloads(json.loads(fixture), handbook.decode())
    trials = measure(cases, args.warmups, args.repeats)
    report = {
        "environment": {
            "architecture": platform.machine(), "python": platform.python_version(), "os": platform.platform(),
            "charm": version("charm-crypto-framework"), "pbc": args.pbc_version, "curve": CURVE,
            "cryptography": version("cryptography"), "numpy": version("numpy"), "msgpack": version("msgpack"),
            "scope": "local_files_in_process", "llmCalls": 0,
            "fixtureSha256": sha256(fixture).hexdigest(), "handbookSha256": sha256(handbook).hexdigest(),
            "warmupsPerGroup": args.warmups, "trialsPerGroup": args.repeats,
        },
        "workloads": {case.name: {"blocks": len(case.blocks), "items": sum(block.count for block in case.blocks),
                                 "attributes": len(case.attributes)} for case in cases},
        "groups": summarize(trials), "trials": trials,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.with_suffix(".json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    fields = list(dict.fromkeys(key for row in trials for key in row))
    with args.out.with_suffix(".csv").open("w", encoding="utf-8", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(trials)
    if any(not row["success"] for row in trials):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
