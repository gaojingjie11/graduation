from base64 import b64encode
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from rcr import online, signing
from rcr.online_state import key_path
from rcr.prune_keys import prune_keys

HEADERS = {"X-Internal-Crypto-Key": "1" * 64}
SIGNER_HEADERS = {"X-Internal-Crypto-Key": "2" * 64}
POLICY = "actor:data AND cap:telemetry.read@dev:RHF-01"
ATTRS = ["actor:data", "cap:telemetry.read@dev:RHF-01"]
DEK = b64encode(bytes(range(32))).decode()


@pytest.fixture
def home(tmp_path: Path, monkeypatch):
    for name, headers in (("rpc.token", HEADERS), ("signer.token", SIGNER_HEADERS)):
        path = tmp_path / name
        path.write_text(headers["X-Internal-Crypto-Key"])
        path.chmod(0o600)
    monkeypatch.setenv("THESIS_VAULT_STATE", str(tmp_path))
    return tmp_path


def test_issue_idempotent_and_decaps_reuses_the_issued_key(home, monkeypatch):
    calls = 0
    original = signing.extract

    def count(*args):
        nonlocal calls
        calls += 1
        return original(*args)

    monkeypatch.setattr(signing, "extract", count)
    with TestClient(signing.app) as signer, TestClient(online.app) as reader:
        params = reader.get("/crypto/profile", headers=HEADERS).json()["paramsId"]
        issue = {"paramsId": params, "subjectId": "a" * 64, "revision": 1, "attributes": ATTRS}
        first = signer.post("/crypto/extract", json=issue, headers=SIGNER_HEADERS)
        assert first.status_code == 200
        key = first.json()
        assert signer.post("/crypto/extract", json=issue, headers=HEADERS).status_code == 401
        assert key == signer.post("/crypto/extract", json=issue, headers=SIGNER_HEADERS).json()
        assert signer.post("/crypto/extract", json={**issue, "attributes": ["actor:data"]}, headers=SIGNER_HEADERS).status_code == 409

        wrapped = reader.post("/crypto/encaps", json={"paramsId":params, "policy":POLICY, "dek":DEK}, headers=HEADERS)
        assert wrapped.status_code == 200
        body = {"paramsId":params, "keyId":key["keyId"], "payload":{"policy":POLICY, "ciphertext":wrapped.json()["payload"]}}
        epoch = {**HEADERS, "X-Internal-Access-Revision":"1"}
        assert reader.post("/crypto/extract", json=issue, headers=HEADERS).status_code == 404
        assert reader.post("/crypto/decaps", json=body).status_code == 401
        assert reader.post("/crypto/decaps", json={**body, "attributes":ATTRS}, headers=epoch).status_code == 422
        assert reader.post("/crypto/decaps", json={**body, "keyId":"b"*64}, headers=epoch).status_code == 404
        # The online process has only public parameters and previously issued subject keys.
        (home / "authority.npz").unlink()
        for _ in range(2):
            result = reader.post("/crypto/decaps", json=body, headers=epoch)
            assert result.status_code == 200
            assert result.json()["dek"] == DEK
            assert result.json()["abeAlgoMs"] > 0
        assert calls == 1


def test_rotation_rejects_stale_keys_and_preserves_ciphertext(home):
    with TestClient(signing.app) as signer, TestClient(online.app) as reader:
        params = reader.get("/crypto/profile", headers=HEADERS).json()["paramsId"]
        issue = {"paramsId":params, "subjectId":"a"*64, "revision":1, "attributes":ATTRS}
        one = signer.post("/crypto/extract", json=issue, headers=SIGNER_HEADERS).json()
        two = signer.post("/crypto/extract", json={**issue, "revision":2, "attributes":["actor:data"]}, headers=SIGNER_HEADERS).json()
        assert one["keyId"] != two["keyId"] and one["oHash"] != two["oHash"]

        wrapped = reader.post("/crypto/encaps", json={"paramsId":params, "policy":POLICY, "dek":DEK}, headers=HEADERS).json()
        request = {"paramsId":params,"keyId":one["keyId"],"payload":{"policy":POLICY,"ciphertext":wrapped["payload"]}}
        epoch = {**HEADERS, "X-Internal-Access-Revision":"2"}
        assert reader.post("/crypto/decaps", json=request, headers=epoch).json()["detail"] == "STALE_KEY"
        result = reader.post("/crypto/decaps", json={**request, "keyId":two["keyId"]}, headers=epoch)
        assert result.status_code == 403 and result.json()["detail"] == "DENY_POLICY"
        assert "dek" not in result.json()
        assert reader.post("/crypto/decaps", json=request, headers={**epoch, "X-Internal-Access-Revision":"1"}).status_code == 403

        assert signer.post("/crypto/extract", json=issue, headers=SIGNER_HEADERS).status_code == 403
        old_key = key_path(home, one["keyId"])
        current_key = key_path(home, two["keyId"])
        foreign_profile_file = home / "subject-keys" / ("b" * 64 + ".npz")
        foreign_profile_file.write_bytes(b"not a subject key")
        foreign_profile_file.chmod(0o600)
        inventory = prune_keys(home)
        assert inventory == {"revision":2, "obsoleteKeys":1, "obsoleteBytes":old_key.stat().st_size,
                             "removedKeys":0, "skippedFiles":1}
        assert old_key.exists()
        assert prune_keys(home, apply=True)["removedKeys"] == 1
        assert not old_key.exists() and current_key.exists() and foreign_profile_file.exists()
        assert prune_keys(home, apply=True)["removedKeys"] == 0

        three = signer.post("/crypto/extract", json={**issue, "revision":3}, headers=SIGNER_HEADERS).json()
        result = reader.post("/crypto/decaps", json={**request, "keyId":three["keyId"]},
                             headers={**epoch, "X-Internal-Access-Revision":"3"})
        assert result.status_code == 200 and result.json()["dek"] == DEK

    with TestClient(online.app) as restarted:
        result = restarted.post("/crypto/decaps", json=request,
                                headers={**HEADERS, "X-Internal-Access-Revision":"1"})
        assert result.status_code == 403 and result.json()["detail"] == "STALE_KEY"


def test_sandbox_scenarios_expose_stepwise_collusion_evidence():
    from rcr import sandbox

    res_a = sandbox.run("A")
    assert res_a["decision"] == "ALLOW" and res_a["subjects"][0]["decrypted"] is True
    assert res_a["timing"]["storageMs"] == 0.0
    assert res_a["timing"]["keyIssueMs"] > 0 and res_a["timing"]["abeAlgoMs"] > 0 and res_a["timing"]["aesDecMs"] > 0

    res_d = sandbox.run("D")
    assert res_d["decision"] == "DENY_COLLUSION"
    assert res_d["timing"]["keyIssueMs"] > 0 and res_d["timing"]["abeAlgoMs"] > 0 and res_d["timing"]["aesDecMs"] > 0
    assert len(res_d["subjects"]) == 2
    assert all(not item["policyMatched"] and not item["decrypted"] for item in res_d["subjects"])
    assert res_d["subjects"][0]["oHash"] != res_d["subjects"][1]["oHash"]
    check = res_d["collusionCheck"]
    assert check["unionMatched"] is True
    assert check["distinctVectors"] is True
    assert check["splicedDecapsAttempted"] is True
    assert check["gcmAuthPassed"] is False
    assert check["leakedBytes"] == 0


def test_exact_compaction_and_legacy_private_file(home):
    import numpy as np
    import json
    from rcr.online_state import compact_component, load_key, key_id, store_once

    small = np.array([-32768, -1, 0, 32767], dtype=np.int64)
    assert compact_component(small).dtype == np.int16
    assert np.array_equal(compact_component(small), small)
    for value in (-32769, 32768, 2**40):
        wide = np.array([0, value], dtype=np.int64)
        assert compact_component(wide) is wide
    with pytest.raises(ValueError):
        compact_component(np.array([1.5]))
    # A v1 file has full-width arrays and no purpose or storage metrics.
    identifier = key_id("params", "subject", 1)
    meta = dict(paramsId="params", subjectId="subject", keyId=identifier, revision=1, attributes=["actor:human"])
    path = key_path(home, identifier)
    path.parent.mkdir()
    store_once(path, metadata=np.frombuffer(json.dumps(meta).encode(),dtype=np.uint8), o=small, d0=wide)
    before = path.read_bytes()
    saved, cached = load_key(path)
    assert saved == meta and cached.o.dtype == np.int16
    assert np.array_equal(cached.components["actor:human"], wide)
    assert path.read_bytes() == before


def test_purpose_keys_separate_identity_and_recheck_revision(home):
    from rcr.online_state import key_id, load_key

    with TestClient(signing.app) as signer, TestClient(online.app) as reader:
        params = reader.get("/crypto/profile", headers=HEADERS).json()["paramsId"]
        subject = "c"*64
        base = dict(paramsId=params, subjectId=subject, revision=1)
        first = "cap:knowledge.l1@dev:IDF-01"
        second = "cap:knowledge.l2@dev:IDF-01"
        actor = "actor:maintenance"

        def issue(attrs, **extra):
            return signer.post("/crypto/extract", json={**base, "attributes":attrs, **extra}, headers=SIGNER_HEADERS)

        legacy = issue([actor, second]).json()
        assert legacy["keyId"] == key_id(params, subject, 1)
        for bad in ([actor, first, second], ["actor:data", first], [actor, "actor:human", first],
                    [actor, "cap:knowledge.l1.numeric@dev:IDF-01"], [actor, "cap:knowledge.l1.general"]):
            assert issue(bad, purpose="l1").status_code == 422
        assert issue([actor, first]).status_code == 422
        assert issue(["actor:human", first], purpose="telemetry").status_code == 422
        assert issue([actor, first], purpose="unknown").status_code == 422
        assert issue([actor, first]*17, purpose="l1").status_code == 422
        l1 = issue([actor, first], purpose="l1").json()
        assert l1 == issue([first, actor], purpose="l1").json()
        assert issue([actor, first, "cap:knowledge.l1.general"], purpose="l1").status_code == 409
        assert len(list((home / "subject-keys").glob("*.npz"))) == 2
        l2 = issue([actor, second], purpose="l2").json()
        assert len({legacy['keyId'], l1['keyId'], l2['keyId']}) == 3
        assert l1['storedArrayBytes'] < l1['skBytes']
        _, cached = load_key(key_path(home, l1['keyId']))
        assert cached.o.nbytes + sum(a.nbytes for a in cached.components.values()) == l1['storedArrayBytes']

        expression = "(actor:human OR actor:maintenance) AND " + first
        data = reader.post("/crypto/encaps", headers=HEADERS,
                           json=dict(paramsId=params, policy=expression, dek=DEK)).json()["payload"]

        def read(key, revision=1):
            return reader.post("/crypto/decaps", headers={**HEADERS,"X-Internal-Access-Revision":str(revision)},
                               json=dict(paramsId=params, keyId=key['keyId'], payload=dict(policy=expression,ciphertext=data)))

        assert read(l1).json()["dek"] == DEK
        assert read(l2).status_code == 403
        assert read(legacy).status_code == 403
        rotated = issue([actor, first], purpose="l1", revision=2).json()
        assert read(rotated, 2).json()["dek"] == DEK
        assert read(l1).status_code == 403
        assert issue([actor, second], purpose="l2").status_code == 403
        inventory = prune_keys(home)
        assert inventory['obsoleteKeys'] == 3 and inventory['skippedFiles'] == 0
