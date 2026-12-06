"""Isolated security scenarios. Fixtures, keys and plaintext are ephemeral."""

from hashlib import sha256
import json
from secrets import token_bytes
import sys
from time import perf_counter

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import numpy as np

from .scheme import PolicyDenied, SubjectKey, decaps, encaps, extract, setup
from .worker import PARAMS

POLICY = "actor:data AND cap:telemetry.read@dev:SANDBOX"
ATTRIBUTES = frozenset({"actor:human", "actor:data", "actor:maintenance", "cap:telemetry.read@dev:SANDBOX"})
CAPABILITY = "cap:telemetry.read@dev:SANDBOX"
SUBJECT_LABELS = {
    "A": ["授权数据智能体"],
    "B": ["缺少单机采样能力的数据主体"],
    "C": ["越域访问采样密文的运维主体"],
    "D": ["合谋主体 A（仅主体身份）", "合谋主体 B（仅单机能力）"],
}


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
    labels = SUBJECT_LABELS[case]
    extracted = []
    key_issue_ms = 0.0
    for index, attributes in enumerate(subjects, 1):
        t0 = perf_counter()
        extracted.append(extract(pk, authority, f"sandbox_subject_{index}", attributes))
        key_issue_ms += (perf_counter() - t0) * 1000
    allowed = []
    subject_views = []
    abe_algo_ms = 0.0
    aes_dec_ms = 0.0
    for label, key in zip(labels, extracted):
        o_hash = sha256(key.o.astype("<i8").tobytes()).hexdigest()[:16]
        attrs = sorted(key.components)
        matched = ciphertext.policy.select(set(key.components)) is not None
        t0 = perf_counter()
        try:
            opened = decaps(PARAMS, ciphertext, key)
        except PolicyDenied:
            abe_algo_ms += (perf_counter() - t0) * 1000
            allowed.append(False)
            decrypted = False
        else:
            abe_algo_ms += (perf_counter() - t0) * 1000
            t1 = perf_counter()
            decrypted = AESGCM(opened).decrypt(nonce, payload, aad) == sample
            aes_dec_ms += (perf_counter() - t1) * 1000
            allowed.append(decrypted)
        subject_views.append({
            "label": label,
            "attributes": attrs,
            "oHash": o_hash,
            "policyMatched": matched,
            "decrypted": decrypted,
        })

    collusion_check = None
    if case == "D":
        key_a, key_b = extracted
        distinct_vectors = not bool(np.array_equal(key_a.o, key_b.o))
        if not distinct_vectors:
            raise ValueError("sandbox collusion vectors collided")
        mixed_components = {**key_a.components, **key_b.components}
        union_attrs = sorted(mixed_components)
        union_matched = ciphertext.policy.select(set(mixed_components)) is not None
        if not union_matched:
            raise ValueError("collusion attribute union did not match policy")
        gcm_auth_passed = False
        for base in (key_a, key_b):
            spliced = SubjectKey(base.subject, base.o, mixed_components)
            t0 = perf_counter()
            recovered = decaps(PARAMS, ciphertext, spliced)
            abe_algo_ms += (perf_counter() - t0) * 1000
            if recovered == dek:
                raise ValueError("colluding partial keys recovered DEK")
            t1 = perf_counter()
            try:
                AESGCM(recovered).decrypt(nonce, payload, aad)
                gcm_auth_passed = True
            except InvalidTag:
                pass
            finally:
                aes_dec_ms += (perf_counter() - t1) * 1000
        if gcm_auth_passed:
            raise ValueError("AES-GCM accepted spliced collusion key output")
        # Single-subject positive control proves ciphertext itself is valid.
        t0 = perf_counter()
        control = extract(pk, authority, "sandbox_control", {"actor:data", CAPABILITY})
        key_issue_ms += (perf_counter() - t0) * 1000
        t0 = perf_counter()
        control_dek = decaps(PARAMS, ciphertext, control)
        abe_algo_ms += (perf_counter() - t0) * 1000
        t1 = perf_counter()
        control_plain = AESGCM(control_dek).decrypt(nonce, payload, aad)
        aes_dec_ms += (perf_counter() - t1) * 1000
        if control_plain != sample:
            raise ValueError("the authorized control failed")
        collusion_check = {
            "unionAttributes": union_attrs,
            "unionMatched": union_matched,
            "distinctVectors": distinct_vectors,
            "splicedDecapsAttempted": True,
            "gcmAuthPassed": False,
            "controlPassed": True,
            "leakedBytes": 0,
        }

    if any(allowed) != (case == "A"):
        raise ValueError("unexpected sandbox result")
    result = {
        "case": case,
        "policy": POLICY,
        "decision": "ALLOW" if case == "A" else "DENY_COLLUSION" if case == "D" else "DENY_POLICY",
        "verified": True,
        "attempts": len(extracted),
        "elapsedMs": (perf_counter() - started) * 1000,
        "timing": {
            "storageMs": 0.0,
            "keyIssueMs": key_issue_ms,
            "abeAlgoMs": abe_algo_ms,
            "abeRpcMs": 0.0,
            "aesDecMs": aes_dec_ms,
        },
        "subjects": subject_views,
    }
    if collusion_check is not None:
        result["collusionCheck"] = collusion_check
    return result


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1])))
