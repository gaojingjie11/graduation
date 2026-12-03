from base64 import b64encode
import os

import pytest

pytest.importorskip("charm.toolbox.pairinggroup")

from fastapi.testclient import TestClient

from rcr import pairing_online, pairing_signing


def test_pairing_reader_uses_only_public_and_revision_bound_key_files(tmp_path, monkeypatch):
    monkeypatch.setenv("THESIS_VAULT_STATE", str(tmp_path))
    for filename, char in (("rpc.token", "a"), ("signer.token", "b")):
        path = tmp_path / filename
        path.write_text(char * 64)
        os.chmod(path, 0o600)
    reading = {"X-Internal-Crypto-Key": "a" * 64, "X-Internal-Access-Revision": "9"}
    signing = {"X-Internal-Crypto-Key": "b" * 64}
    attributes = ["actor:data", "cap:telemetry.read@dev:RHF-01"]
    policy = " AND ".join(attributes)
    with TestClient(pairing_signing.app) as authority:
        params = pairing_signing.app.state.signer.params_id
        request = {"paramsId": params, "subjectId": "c" * 64, "revision": 9, "attributes": attributes}
        issued = authority.post("/crypto/extract", headers=signing, json=request)
        assert issued.status_code == 200, issued.json()
        restricted = authority.post("/crypto/extract", headers=signing,
                                    json={**request, "subjectId": "d" * 64, "attributes": attributes[:1]})
        assert restricted.status_code == 200, restricted.json()
    (tmp_path / "pairing-authority.json").unlink()
    dek = b64encode(b"a" * 32).decode()
    with TestClient(pairing_online.app) as reader:
        sealed = reader.post("/crypto/encaps", headers=reading, json={"paramsId": params, "policy": policy, "dek": dek})
        assert sealed.status_code == 200, sealed.json()
        request = {
            "paramsId": params, "keyId": issued.json()["keyId"],
            "payload": {"policy": policy, "ciphertext": sealed.json()["payload"]},
        }
        opened = reader.post("/crypto/decaps", headers=reading, json=request)
        assert opened.status_code == 200 and opened.json()["dek"] == dek
        denied = reader.post("/crypto/decaps", headers=reading,
                             json={**request, "keyId": restricted.json()["keyId"]})
        assert denied.status_code == 403 and "dek" not in denied.json()
        advanced = {**reading, "X-Internal-Access-Revision": "10"}
        assert reader.post("/crypto/decaps", headers=advanced, json=request).status_code == 403
        assert reader.post("/crypto/decaps", headers=reading, json=request).status_code == 403
