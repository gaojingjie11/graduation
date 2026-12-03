"""The online KEM service reads public parameters and issued subject keys."""

from base64 import b64decode, b64encode
from contextlib import asynccontextmanager
from functools import lru_cache
from hmac import compare_digest
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from time import perf_counter
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .online_state import check_private, key_path, load_key, profile_id, public_key, rpc_token, state_path
from .policy import spm_gen
from .scheme import PolicyDenied, decaps, encaps
from .worker import PARAMS, pack, unpack

Identifier = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
String = Annotated[str, StringConstraints(min_length=1, max_length=180)]
Policy = Annotated[str, StringConstraints(min_length=1, max_length=2048)]
CipherBytes = Annotated[str, StringConstraints(min_length=1, max_length=1_600_000)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")
    paramsId: String


class Wrap(Input):
    policy: Policy
    dek: Annotated[str, StringConstraints(min_length=44, max_length=44)]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    policy: Policy
    ciphertext: CipherBytes


class PolicyList(Input):
    policies: list[Policy] = Field(min_length=1, max_length=24)


class Unwrap(Input):
    keyId: Identifier
    payload: Payload


class Online:
    def __init__(self):
        self.home = state_path()
        self.token = rpc_token(self.home)
        path = self.home / "public-key.npz"
        check_private(path)
        with np.load(path, allow_pickle=False) as data:
            self.pk = public_key(data)
        self.params_id = profile_id(self.pk)
        self.lock = Lock()
        self.revision_file = self.home / "online-revision"
        try:
            check_private(self.revision_file)
            self.current_revision = int(self.revision_file.read_text())
        except FileNotFoundError:
            self.current_revision = 0
        self.issued = lru_cache(maxsize=32)(load_key)

    def advance_revision(self, revision: int) -> None:
        with self.lock:
            if revision < self.current_revision:
                raise HTTPException(403, detail="STALE_KEY")
            if revision == self.current_revision:
                return
            with NamedTemporaryFile(dir=self.home, delete=False) as stage:
                replacement = Path(stage.name)
                try:
                    stage.write(str(revision).encode())
                    stage.flush()
                    os.fsync(stage.fileno())
                    os.replace(replacement, self.revision_file)
                finally:
                    replacement.unlink(missing_ok=True)
            self.current_revision = revision
            self.issued.cache_clear()

    def check_profile(self, params_id: str) -> None:
        if params_id != self.params_id:
            raise HTTPException(409, detail="PARAMS_MISMATCH")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.crypto = Online()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def auth(key: Annotated[str | None, Header(alias="X-Internal-Crypto-Key")] = None) -> Online:
    crypto = app.state.crypto
    if not key or not compare_digest(crypto.token, key.encode("utf-8")):
        raise HTTPException(401, detail="DENY_AUTH")
    return crypto


@app.get("/healthz")
def health():
    return {"status": "up"}


@app.get("/crypto/profile")
def profile(crypto: Annotated[Online, Depends(auth)]):
    return {"paramsId": crypto.params_id, "parameters": {
        "n": PARAMS.n, "q": PARAMS.q, "subjectMode": PARAMS.subject_mode,
        "noiseSigma": PARAMS.noise_sigma, "universeSize": len(crypto.pk.universe),
    }}


@app.post("/crypto/security/policies")
def security_policies(body: PolicyList, crypto: Annotated[Online, Depends(auth)]):
    crypto.check_profile(body.paramsId)
    try:
        entries = [spm_gen(expression) for expression in body.policies]
        if any(not set(entry.labels) <= crypto.pk.universe for entry in entries):
            raise ValueError("unknown attribute")
    except ValueError:
        raise HTTPException(422, detail="INVALID_POLICY") from None
    return {"matrices": [{"labels": entry.labels, "rows": entry.rows} for entry in entries]}



@app.post("/crypto/encaps")
def wrap(body: Wrap, crypto: Annotated[Online, Depends(auth)]):
    crypto.check_profile(body.paramsId)
    try:
        with crypto.lock:
            ct = encaps(crypto.pk, body.policy, b64decode(body.dek, validate=True))
        return {"payload": pack(ct)}
    except ValueError:
        raise HTTPException(422, detail="INVALID_INPUT") from None


@app.post("/crypto/decaps")
def unwrap(body: Unwrap, crypto: Annotated[Online, Depends(auth)],
           revision: Annotated[int, Header(alias="X-Internal-Access-Revision", ge=1)]):
    crypto.check_profile(body.paramsId)
    crypto.advance_revision(revision)
    try:
        try:
            metadata, key = crypto.issued(key_path(crypto.home, body.keyId))
        except FileNotFoundError:
            raise HTTPException(404, detail="KEY_NOT_ISSUED") from None
        if metadata["paramsId"] != crypto.params_id or metadata["revision"] != revision or metadata["keyId"] != body.keyId:
            raise HTTPException(403, detail="STALE_KEY")
        ct = unpack(body.payload.policy, body.payload.ciphertext)
        if not set(ct.policy.labels) <= crypto.pk.universe:
            raise ValueError("unknown attribute")
        started = perf_counter()
        dek = decaps(PARAMS, ct, key)
        algorithm_ms = (perf_counter() - started) * 1000
        with crypto.lock:
            if revision != crypto.current_revision:
                raise HTTPException(403, detail="STALE_KEY")
        return {**metadata, "dek": b64encode(dek).decode(), "abeAlgoMs": algorithm_ms}
    except PolicyDenied:
        return JSONResponse({"detail": "DENY_POLICY", **metadata}, status_code=403)
    except ValueError:
        raise HTTPException(422, detail="INVALID_CIPHERTEXT") from None
