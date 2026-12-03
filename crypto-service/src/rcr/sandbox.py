"""Isolated security scenarios. Fixtures, keys and plaintext are ephemeral."""

import json
from secrets import token_bytes
import sys
from time import perf_counter

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .scheme import PolicyDenied, decaps, encaps, extract, setup
from .worker import PARAMS

POLICY = "actor:data AND cap:telemetry.read@dev:SANDBOX"
ATTRIBUTES = frozenset({"actor:human", "actor:data", "actor:maintenance", "cap:telemetry.read@dev:SANDBOX"})
CAPABILITY = "cap:telemetry.read@dev:SANDBOX"


def run(case: str) -> dict:
    if case not in {"A", "B", "C", "D"}:
        raise ValueError("unknown scenario")
    started = perf_counter()
    pk, authority = setup(PARAMS, set(ATTRIBUTES))
    dek = token_bytes(32)
    nonce = token_bytes(12)
    sample = b"industrial-thesis sandbox telemetry"
    aad = b"industrial-thesis/sandbox/v1"
    payload = AESGCM(dek).encrypt(nonce, sample, aad)
    ciphertext = encaps(pk, POLICY, dek)
    subjects = {
        "A": [{"actor:data", CAPABILITY}],
        "B": [{"actor:data"}],
        "C": [{"actor:maintenance", CAPABILITY}],
        "D": [{"actor:data"}, {CAPABILITY}],
    }[case]
    extracted = [
        extract(pk, authority, f"sandbox_subject_{index}", attributes)
        for index, attributes in enumerate(subjects, 1)
    ]
    allowed = []
    for key in extracted:
        try:
            opened = decaps(PARAMS, ciphertext, key)
        except PolicyDenied:
            allowed.append(False)
        else:
            allowed.append(AESGCM(opened).decrypt(nonce, payload, aad) == sample)
    if case == "D":
        # A qualified single subject is the positive control. The public reader
        # accepts exactly one subject key, so each partial credential stays isolated.
        control = extract(pk, authority, "sandbox_control", {"actor:data", CAPABILITY})
        control_dek = decaps(PARAMS, ciphertext, control)
        if AESGCM(control_dek).decrypt(nonce, payload, aad) != sample:
            raise ValueError("the authorized control failed")
    if any(allowed) != (case == "A"):
        raise ValueError("unexpected sandbox result")
    return {
        "case": case, "policy": POLICY,
        "decision": "ALLOW" if case == "A" else "DENY_COLLUSION" if case == "D" else "DENY_POLICY",
        "verified": True, "attempts": len(extracted), "elapsedMs": (perf_counter() - started) * 1000,
    }


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1])))
