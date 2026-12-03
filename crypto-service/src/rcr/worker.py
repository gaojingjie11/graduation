"""Private stdio worker for the single-device experiment. No network listener."""

import base64
import json
import sys
from time import perf_counter

import numpy as np

from .policy import spm_gen
from .sampling import Parameters
from .scheme import Ciphertext, PolicyDenied, decaps, encaps, extract, setup

PROFILE = "rcr_short_ternary_n256_q24"
PARAMS = Parameters(subject_mode="ternary")


def pack(ct: Ciphertext) -> str:
    flat = np.concatenate([ct.c.ravel(), ct.t.ravel(), ct.rows.ravel()]).astype("<u4")
    return base64.b64encode(flat.view(np.uint8).reshape(-1, 4)[:, :3].tobytes()).decode()


def unpack(expression: str, packed: str) -> Ciphertext:
    policy = spm_gen(expression)
    n, m = PARAMS.n, PARAMS.m
    raw = base64.b64decode(packed, validate=True)
    count = n * (1 + m + 2 * m * len(policy.labels))
    if len(raw) != 3 * count:
        raise ValueError("invalid lattice ciphertext length")
    coefficients = np.zeros((count, 4), dtype=np.uint8)
    coefficients[:, :3] = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
    flat = coefficients.view("<u4").ravel().astype(np.int64)
    return Ciphertext(expression, policy, flat[:n].reshape(1, n), flat[n:(m + 1) * n].reshape(1, m, n),
                      flat[(m + 1) * n:].reshape(1, len(policy.labels), 2 * m, n))


def main() -> None:
    pk = msk = None
    for line in sys.stdin:
        try:
            request = json.loads(line)
            operation = request["op"]
            if operation == "setup" and pk is None:
                pk, msk = setup(PARAMS, set(request["universe"]))
                reply = {"profile": PROFILE}
            elif operation == "encaps" and pk is not None:
                dek = base64.b64decode(request["dek"], validate=True)
                reply = {"payload": pack(encaps(pk, request["policy"], dek))}
            elif operation == "decaps" and pk is not None and msk is not None:
                ct = unpack(request["policy"], request["payload"])
                key = extract(pk, msk, request["subject"], set(request["attributes"]))
                started = perf_counter()
                dek = decaps(PARAMS, ct, key)
                reply = {"dek": base64.b64encode(dek).decode(), "abeDecMs": (perf_counter() - started) * 1000}
            else:
                reply = {"error": "INVALID_OPERATION"}
        except PolicyDenied:
            reply = {"error": "DENY_POLICY"}
        except (ValueError, TypeError, KeyError, OverflowError):
            reply = {"error": "INVALID_REQUEST"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
