"""Phase 2A microbenchmark. Every measurement authenticates the complete DEK."""

import argparse
import csv
from dataclasses import asdict, dataclass
from importlib.metadata import version
import json
import math
from pathlib import Path
import platform
from random import Random
from statistics import mean, median
from time import perf_counter_ns

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from msgpack import packb

from . import scheme
from .pairing import CURVE, SCHEME as PAIRING_SCHEME, PairingBaseline
from .policy import spm_gen
from .sampling import Parameters

LATTICE_SCHEME = "lattice_rcr_cpabe"
UNIVERSE = frozenset("ABCDEFGHIJKLMNOP")
METRICS = ("setupMs", "extractMs", "encapsMs", "decapsMs", "encapsAlgoMs", "decapsAlgoMs",
           "encapsAdapterMs", "decapsAdapterMs", "publicKeyBytes", "subjectKeyBytes", "ciphertextBytes")


@dataclass(frozen=True)
class Case:
    series: str
    variation: str
    n: int
    attributes: frozenset[str]
    policy: str
    engines: tuple[str, ...]


def cases() -> list[Case]:
    both = (LATTICE_SCHEME, PAIRING_SCHEME)
    return [
        *(Case("dimension", str(n), n, frozenset("AB"), "A AND B", (LATTICE_SCHEME,))
          for n in (64, 128, 256, 512)),
        *(Case("attributes", str(count), 256, frozenset(sorted(UNIVERSE)[:count]), "A AND B", both)
          for count in (2, 4, 8, 12, 16)),
        *(Case("policy", label, 256, frozenset("ABCD"), expression, both) for label, expression in (
            ("and", "A AND B AND C AND D"), ("or", "A OR B OR C OR D"),
            ("mixed", "(A AND B) OR (C AND D)"),
        )),
    ]


def timed(fn, *args):
    started = perf_counter_ns()
    result = fn(*args)
    return result, (perf_counter_ns() - started) / 1_000_000


def rcr_trial(case: Case, params: Parameters, dek: bytes) -> tuple[dict, bytes]:
    (pk, msk), setup_ms = timed(scheme.setup, params, set(UNIVERSE))
    sk, extract_ms = timed(scheme.extract, pk, msk, "benchmark-subject", set(case.attributes))
    ct, encaps_ms = timed(scheme.encaps, pk, case.policy, dek)
    opened, decaps_ms = timed(scheme.decaps, params, ct, sk)
    # The reference encoding packs each ring coefficient into a fixed byte width.
    width = math.ceil(params.modulus_bits / 8)
    metadata = [params.n, params.modulus_bits, params.subject_mode]
    public_key_bytes = len(packb([metadata, sorted(UNIVERSE)])) + width * sum(
        value.size for value in (pk.a, pk.b, pk.c, pk.g, pk.u)
    )
    subject_key_bytes = len(packb([metadata, sk.subject, sorted(sk.components)])) + width * (
        sk.o.size + sum(value.size for value in sk.components.values())
    )
    ciphertext_bytes = len(packb([metadata, case.policy, ct.policy.rows, ct.policy.labels])) + width * (
        ct.c.size + ct.t.size + ct.rows.size
    )
    return {
        "setupMs": setup_ms, "extractMs": extract_ms, "encapsMs": encaps_ms, "decapsMs": decaps_ms,
        "encapsAlgoMs": encaps_ms, "decapsAlgoMs": decaps_ms, "encapsAdapterMs": 0.0, "decapsAdapterMs": 0.0,
        "publicKeyBytes": public_key_bytes, "subjectKeyBytes": subject_key_bytes, "ciphertextBytes": ciphertext_bytes,
        "noisePeak": scheme.noise_peak(params, ct, sk, dek), "blockCount": ct.c.shape[0],
    }, opened


def pairing_trial(case: Case, baseline: PairingBaseline, dek: bytes) -> tuple[dict, bytes]:
    (pk, msk), setup_ms = timed(baseline.setup)
    sk, extract_ms = timed(baseline.extract, pk, msk, set(case.attributes))
    (ct, encaps_algo_ms), encaps_ms = timed(baseline.encaps, pk, case.policy, dek)
    (opened, decaps_algo_ms), decaps_ms = timed(baseline.decaps, pk, sk, ct)
    return {
        "setupMs": setup_ms, "extractMs": extract_ms, "encapsMs": encaps_ms, "decapsMs": decaps_ms,
        "encapsAlgoMs": encaps_algo_ms, "decapsAlgoMs": decaps_algo_ms,
        "encapsAdapterMs": encaps_ms - encaps_algo_ms, "decapsAdapterMs": decaps_ms - decaps_algo_ms,
        "publicKeyBytes": len(baseline.pack(pk)), "subjectKeyBytes": len(baseline.pack(sk)),
        "ciphertextBytes": len(baseline.pack_ciphertext(ct)), "noisePeak": None, "blockCount": 1,
    }, opened


def run_case(case: Case, bits: int, warmups: int, repeats: int, seed: int, baseline: PairingBaseline) -> list[dict]:
    rng = Random(seed)
    params = Parameters(n=case.n, modulus_bits=bits, subject_mode="ternary")
    rows = spm_gen(case.policy).select(set(case.attributes))
    trials = []
    for index in range(-warmups, repeats):
        dek = rng.randbytes(32)
        nonce = rng.randbytes(12)
        aad = b"phase2a/identical-dek"
        message = b"Industrial security benchmark fixture"
        sealed = AESGCM(dek).encrypt(nonce, message, aad)
        # Both algorithms process the same fixture, in alternating order.
        engines = case.engines if index % 2 == 0 else case.engines[::-1]
        for engine in engines:
            stats = {}
            error = None
            try:
                lattice = engine == LATTICE_SCHEME
                stats, opened = rcr_trial(case, params, dek) if lattice else pairing_trial(case, baseline, dek)
                authenticated = AESGCM(opened).decrypt(nonce, sealed, aad) == message
                if opened != dek or not authenticated:
                    error = "DEK_MISMATCH"
                elif lattice and stats["noisePeak"] >= params.q // 4:
                    error = "NOISE_LIMIT"
            except InvalidTag:
                error = "AUTHENTICATION_FAILED"
            except (ValueError, TypeError, KeyError, RuntimeError) as exc:
                error = type(exc).__name__
            if index >= 0 or error:
                trials.append({
                    "series": case.series, "variation": case.variation, "scheme": engine,
                    "trial": index + 1, "warmup": index < 0, "n": case.n if engine == LATTICE_SCHEME else None,
                    "q": params.q if engine == LATTICE_SCHEME else None, "attributeCount": len(case.attributes),
                    "policy": case.policy, "selectedRows": len(rows) if rows is not None else 0,
                    "success": error is None, "error": error, **stats,
                })
    return trials


def summarize(trials: list[dict]) -> list[dict]:
    groups: dict[tuple, list[dict]] = {}
    for row in trials:
        if not row["warmup"]:
            groups.setdefault((row["series"], row["variation"], row["scheme"]), []).append(row)
    result = []
    for (series, variation, scheme_name), rows in groups.items():
        successful = [row for row in rows if row["success"]]
        metrics = {}
        for metric in METRICS:
            values = sorted(row[metric] for row in successful)
            if values:
                metrics[metric] = {"mean": mean(values), "p50": median(values), "p95": values[math.ceil(.95 * len(values)) - 1]}
        result.append({"series": series, "variation": variation, "scheme": scheme_name, "trials": len(rows),
                       "successes": len(successful), "failures": len(rows) - len(successful), "metrics": metrics})
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--warmups", type=int, default=10)
    parser.add_argument("--repeats", type=int, default=100)
    parser.add_argument("--seed", type=int, default=20261203)
    parser.add_argument("--modulus-bits", type=int, default=24)
    parser.add_argument("--pbc-version", required=True, help="actual local PBC version")
    parser.add_argument("--out", type=Path, required=True, help="output path without an extension")
    args = parser.parse_args()
    if args.warmups < 0 or args.repeats < 1:
        parser.error("invalid number of trials")
    baseline = PairingBaseline(set(UNIVERSE))
    trials = []
    for case in cases():
        print(f"{case.series}/{case.variation}", flush=True)
        trials.extend(run_case(case, args.modulus_bits, args.warmups, args.repeats, args.seed, baseline))
    result = {
        "environment": {"os": platform.platform(), "architecture": platform.machine(),
                        "python": platform.python_version(), "numpy": version("numpy"),
                        "cryptography": version("cryptography"), "msgpack": version("msgpack"),
                        "charm": version("charm-crypto-framework"), "pbc": args.pbc_version, "curve": CURVE},
        "latticeParameters": asdict(Parameters(modulus_bits=args.modulus_bits, subject_mode="ternary")),
        "fixtureSeed": args.seed, "warmupsPerGroup": args.warmups, "trialsPerGroup": args.repeats,
        "groups": summarize(trials), "trials": trials,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.with_suffix(".json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    fields = list(dict.fromkeys(key for trial in trials for key in trial))
    with args.out.with_suffix(".csv").open("w", encoding="utf-8", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(trials)
    if any(not row["success"] for row in trials):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
