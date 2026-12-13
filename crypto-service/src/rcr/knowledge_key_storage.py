"""Exercise the signer and reader in a private temporary directory. No live grants or keys."""
import argparse
import json
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
from secrets import token_bytes, token_hex
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient

from . import online, signing
from .knowledge_benchmark import Grant, encode, load_chapters, policy, subject_scopes
from .online_state import SAMPLING_DEVICES, key_path, load_key

# Effective permission patterns as of access revision 330. No usernames or private material needed.
FULL = Grant(frozenset({1, 2, 3}), True)
CASES = {
    "admin": dict.fromkeys(SAMPLING_DEVICES, FULL),
    "operator": dict.fromkeys(SAMPLING_DEVICES, Grant(frozenset({1, 2}), True)),
    "viewer": {"IDF-01": FULL, "RHF-02": Grant(frozenset({1}), True)},
}


def allowed(chapter, grants):
    if not chapter["devices"]:
        return chapter["level"] == 1 and any(1 in g.levels for g in grants.values())
    return all(device in grants and chapter["level"] in grants[device].levels
               and (not chapter["telemetry"] or grants[device].telemetry) for device in chapter["devices"])


def measure(home, chapters):
    auth, signer_auth = ({"X-Internal-Crypto-Key": token_hex(32)} for _ in range(2))
    for filename, headers in (("rpc.token", auth), ("signer.token", signer_auth)):
        path = home / filename
        path.write_text(headers["X-Internal-Crypto-Key"])
        path.chmod(0o600)

    def post(client, route, body, headers):
        response = client.post("/crypto/" + route, json=body, headers=headers)
        response.raise_for_status()
        return response.json()

    with TestClient(signing.app) as issuer, TestClient(online.app) as reader:
        params = reader.get("/crypto/profile", headers=auth).json()["paramsId"]
        auth["X-Internal-Access-Revision"] = "1"
        cipher = {}
        for chapter in chapters:
            expression = policy(chapter)
            if chapter['id'] in cipher:
                raise ValueError("duplicate chapter identifier")
            dek = b64encode(token_bytes(32)).decode()
            ct = post(reader, "encaps", dict(paramsId=params, policy=expression, dek=dek), auth)
            cipher[chapter['id']] = (dek, dict(policy=expression, ciphertext=ct["payload"]))

        results = {}
        for case, grants in CASES.items():
            for actor in ("human", "maintenance", "data"):
                subject = sha256(f"{case}#{actor}".encode()).hexdigest()
                scopes = subject_scopes(actor, grants)
                keys, stats = {}, {}
                for purpose, attrs in scopes.items():
                    request = dict(subjectId=subject, paramsId=params, revision=1, attributes=sorted(attrs), purpose=purpose)
                    meta = post(issuer, "extract", request, signer_auth)
                    if post(issuer, "extract", request, signer_auth) != meta:
                        raise ValueError("repeat issuance mismatch")
                    keys[purpose] = meta["keyId"]
                    private_file = key_path(home, meta["keyId"])
                    _, key = load_key(private_file)
                    size = key.o.nbytes + sum(a.nbytes for a in key.components.values())
                    stats[purpose] = dict(attributes=len(attrs), originalBytes=meta["skBytes"],
                                          cachedArraysBytes=size, fileBytes=private_file.stat().st_size)
                reads = denied = 0
                repeats = []
                for chapter in chapters:
                    chosen = keys.get(f"l{chapter['level']}", next(iter(keys.values())))
                    dek, payload = cipher[chapter["id"]]
                    request = dict(paramsId=params, keyId=chosen, payload=payload)
                    response = reader.post("/crypto/decaps", json=request, headers=auth)
                    if actor == "data" or not allowed(chapter, grants):
                        if response.status_code != 403 or response.json().get("detail") != "DENY_POLICY" or "dek" in response.json():
                            raise ValueError("wrong denial")
                        denied += 1
                        continue
                    if response.json().get("dek") != dek:
                        raise ValueError("authorized data key mismatch")
                    reads += 1
                    start = perf_counter()
                    repeated = post(reader, "decaps", request, auth)
                    repeats.append((perf_counter()-start)*1000)
                    if repeated["dek"] != dek:
                        raise ValueError("cached data key mismatch")
                results[case + "/" + actor] = dict(keys=stats, allowed=reads, denied=denied,
                    fileBytes=sum(s["fileBytes"] for s in stats.values()),
                    cachedArraysBytes=sum(s["cachedArraysBytes"] for s in stats.values()),
                    medianRepeatMs=round(median(repeats),3) if repeats else None)
        count = sum(len(row["keys"]) for row in results.values())
        if len(list((home / "subject-keys").glob("*.npz"))) != count:
            raise ValueError("unexpected number of private files")
        return {"profiles":results, "chapters":len(chapters), "issued":count,
                "corpusSha256":sha256(encode(chapters)).hexdigest(),
                "scope":"FastAPI TestClient, temporary keys, revision 330 grant patterns, no Go, DB or model"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    chapters = load_chapters()
    with TemporaryDirectory() as directory, patch.dict("os.environ", {"THESIS_VAULT_STATE":directory}):
        result = measure(Path(directory), chapters)
    with args.out.open("x") as file:
        json.dump(result, file, indent=2)
        file.write("\n")


if __name__ == "__main__":
    main()
