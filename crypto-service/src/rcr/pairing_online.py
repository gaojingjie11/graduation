"""Benchmark BSW07 public reader. It never loads the master key."""

from base64 import b64decode, b64encode
from contextlib import asynccontextmanager
from functools import lru_cache
from hmac import compare_digest
from threading import Lock
from typing import Annotated

from cryptography.exceptions import InvalidTag
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse

from .online import Online, Unwrap, Wrap
from .online_state import check_private, key_path, rpc_token, state_path
from .pairing_state import BASELINE, params_id, read_private, unpack_key
from .scheme import PolicyDenied


class PairingReader(Online):
    def __init__(self):
        self.home = state_path()
        self.token = rpc_token(self.home)
        public = read_private(self.home / "pairing-public.msgpack")
        self.pk = BASELINE.unpack(public)
        self.params_id = params_id(public)
        self.lock = Lock()
        self.pairing_lock = Lock()
        self.revision_file = self.home / "online-revision"
        try:
            check_private(self.revision_file)
            self.current_revision = int(self.revision_file.read_text())
        except FileNotFoundError:
            self.current_revision = 0
        self.issued = lru_cache(maxsize=32)(unpack_key)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.crypto = PairingReader()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def auth(key: Annotated[str | None, Header(alias="X-Internal-Crypto-Key")] = None) -> PairingReader:
    crypto = app.state.crypto
    if not key or not compare_digest(crypto.token, key.encode()):
        raise HTTPException(401, detail="DENY_AUTH")
    return crypto


@app.get("/healthz")
def health():
    return {"status": "up"}


@app.get("/crypto/profile")
def profile(crypto: Annotated[PairingReader, Depends(auth)]):
    return {"paramsId": crypto.params_id}


@app.post("/crypto/encaps")
def wrap(body: Wrap, crypto: Annotated[PairingReader, Depends(auth)]):
    crypto.check_profile(body.paramsId)
    try:
        with crypto.pairing_lock:
            ct, _ = BASELINE.encaps(crypto.pk, body.policy, b64decode(body.dek, validate=True))
            payload = BASELINE.pack_ciphertext(ct)
        return {"payload": b64encode(payload).decode()}
    except ValueError:
        raise HTTPException(422, detail="INVALID_INPUT") from None


@app.post("/crypto/decaps")
def unwrap(body: Unwrap, crypto: Annotated[PairingReader, Depends(auth)],
           revision: Annotated[int, Header(alias="X-Internal-Access-Revision", ge=1)]):
    crypto.check_profile(body.paramsId)
    crypto.advance_revision(revision)
    meta = {}
    try:
        with crypto.pairing_lock:
            meta, key = crypto.issued(key_path(crypto.home, body.keyId).with_suffix(".json"))
            if meta["paramsId"] != crypto.params_id or meta["revision"] != revision or meta["keyId"] != body.keyId:
                raise HTTPException(403, detail="STALE_KEY")
            ct = BASELINE.unpack_ciphertext(b64decode(body.payload.ciphertext, validate=True))
            if ct.expression != body.payload.policy:
                raise ValueError("ciphertext policy mismatch")
            dek, elapsed = BASELINE.decaps(crypto.pk, key, ct)
        with crypto.lock:
            if revision != crypto.current_revision:
                raise HTTPException(403, detail="STALE_KEY")
        return {**meta, "dek": b64encode(dek).decode(), "abeAlgoMs": elapsed}
    except FileNotFoundError:
        raise HTTPException(404, detail="KEY_NOT_ISSUED") from None
    except PolicyDenied:
        return JSONResponse({"detail": "DENY_POLICY", **meta}, status_code=403)
    except (ValueError, InvalidTag, KeyError, TypeError):
        raise HTTPException(422, detail="INVALID_CIPHERTEXT") from None
