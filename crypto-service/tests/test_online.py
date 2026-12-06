from base64 import b64encode
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from rcr import online, signing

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
