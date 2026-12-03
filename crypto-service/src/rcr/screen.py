"""Run the phase-one parameter experiment and emit JSON with every trial."""

import argparse
import json
from random import Random
from time import perf_counter

import numpy as np

from .sampling import Arithmetic, Parameters
from .scheme import PolicyDenied, SubjectKey, decaps, encaps, extract, noise_peak, setup

CASES = (
    ("single", "A", {"A"}),
    ("and", "A AND B", {"A", "B"}),
    ("or", "A OR B", {"B"}),
    ("mixed", "(A OR B) AND (C OR D)", {"B", "D"}),
)


def test_profile(params: Parameters, rng: Random) -> dict:
    start = perf_counter()
    trials = []
    xis = []
    max_norm_ratio = 0.0
    for setup_index in range(10):
        pk, msk = setup(params, {"A", "B", "C", "D"}, rng)
        xis.append(msk.xi)
        # One independent subject per setup. Policies select only a subset of its keys.
        key = extract(pk, msk, f"subject-{setup_index}", set(pk.universe), rng)
        arithmetic = Arithmetic(params)
        unit = np.zeros(params.n, dtype=np.int64)
        unit[0] = 1
        identity = np.eye(params.modulus_bits, dtype=np.int64)
        gadget = np.array([
            arithmetic.dot(pk.a, np.vstack((msk.top[:, i], column[:, None] * unit)))
            for i, column in enumerate(identity)
        ])
        if not np.array_equal(gadget[:, 0], 1 << np.arange(params.modulus_bits)) or np.any(gadget[:, 1:]):
            raise ValueError("trapdoor relation failed")
        target = (pk.u + arithmetic.dot(pk.c, key.o)) & (params.q - 1)
        for label, component in key.components.items():
            if not np.array_equal(arithmetic.dot(pk.row(arithmetic, label), component), target):
                raise ValueError("preimage relation failed")
            ratio = float(np.linalg.norm(component) / (msk.xi * np.sqrt(component.size)))
            max_norm_ratio = max(max_norm_ratio, ratio)
            if ratio > 1:
                raise ValueError("preimage norm bound failed")
        for index in range(10):
            kind, expression, attributes = CASES[(10 * setup_index + index) % 4]
            narrowed = SubjectKey(key.subject, key.o, {label: key.components[label] for label in attributes})
            dek = rng.randbytes(32)
            ct = encaps(pk, expression, dek, rng)
            trials.append({"setup": setup_index, "case": kind,
                           "decoded": decaps(params, ct, narrowed) == dek,
                           "noisePeak": noise_peak(params, ct, narrowed, dek)})
    accepted = all(trial["decoded"] and trial["noisePeak"] < params.q // 4 for trial in trials)
    name = f"{params.subject_mode}-n{params.n}-q{params.modulus_bits}"
    return {"id": name, "q": params.q, "threshold": params.q // 4,
                     "trapSigma": params.trap_sigma, "gadgetSigma": params.gadget_sigma,
                     "roundingSigma": params.rounding_sigma, "noiseSigma": params.noise_sigma,
                     "xiRange": [min(xis), max(xis)], "maxPreimageNormRatio": max_norm_ratio,
                     "elapsedSeconds": perf_counter() - start, "accepted": accepted,
                     "decoded": sum(trial["decoded"] for trial in trials),
                     "worstNoise": max(trial["noisePeak"] for trial in trials), "trials": trials}


def screen(seed: int) -> dict:
    rng = Random(seed)
    profiles = []
    selected = None
    for mode in ("uniform", "ternary"):
        for bits in (24, 28, 32, 40):
            params = Parameters(modulus_bits=bits, subject_mode=mode)
            profile = test_profile(params, rng)
            profiles.append(profile)
            if profile["accepted"]:
                selected = profile["id"]
                break
        if selected:
            break
    return {"seed": seed, "selected": selected, "profiles": profiles}


def dimension_screen(seed: int) -> dict:
    dimensions = (64, 128, 256, 512)
    profiles = []
    for bits in (24, 28, 32, 40):
        round_profiles = [
            test_profile(Parameters(n=n, modulus_bits=bits, subject_mode="ternary"), Random(seed + n))
            for n in dimensions
        ]
        profiles.extend(round_profiles)
        if all(profile["accepted"] for profile in round_profiles):
            return {"seed": seed, "selected": bits, "profiles": profiles}
    return {"seed": seed, "selected": None, "profiles": profiles}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=20261202)
    parser.add_argument("--dimensions", action="store_true", help="screen a common modulus for phase two")
    args = parser.parse_args()
    result = dimension_screen(args.seed) if args.dimensions else screen(args.seed)
    print(json.dumps(result, indent=2))
    if result["selected"] is None:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
