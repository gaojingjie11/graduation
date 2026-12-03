"""Benchmark BSW07 sign-only entry point. This is the sole reader of its authority."""

from base64 import b64decode, b64encode
from contextlib import asynccontextmanager
from hashlib import sha256
from hmac import compare_digest
import json
from pathlib import Path
from threading import Lock
from time import perf_counter
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException

from .online_state import UNIVERSE, key_id, key_path, rpc_token, state_path
from .pairing_state import BASELINE, pack_key, params_id, read_private, write_once
from .signing import Issue


class PairingSigner:
    def __init__(self, home: Path):
        self.home = home
        self.token = rpc_token(home, "signer.token")
        authority = home / "pairing-authority.json"
        if not authority.exists():
            pk, master = BASELINE.setup()
            payload = {name: b64encode(BASELINE.pack(value)).decode()
                       for name, value in {"public": pk, "master": master}.items()}
            write_once(authority, json.dumps(payload).encode())
        content = json.loads(read_private(authority))
        public = b64decode(content["public"], validate=True)
        self.pk = BASELINE.unpack(public)
        self.master = BASELINE.unpack(b64decode(content["master"], validate=True))
        self.params_id = params_id(public)
        write_once(home / "pairing-public.msgpack", public)
        if read_private(home / "pairing-public.msgpack") != public:
            raise ValueError("public pairing parameters differ from their authority")
        (home / "subject-keys").mkdir(mode=0o700, exist_ok=True)
        self.lock = Lock()

    def issue(self, body: Issue):
        if body.paramsId != self.params_id:
            raise HTTPException(409, detail="PARAMS_MISMATCH")
        attributes = sorted(set(body.attributes))
        if not set(attributes) <= UNIVERSE:
            raise HTTPException(422, detail="INVALID_ATTRIBUTES")
        identifier = key_id(self.params_id, body.subjectId, body.revision)
        path = key_path(self.home, identifier).with_suffix(".json")
        with self.lock:
            if not path.exists():
                started = perf_counter()
                key = BASELINE.extract(self.pk, self.master, set(attributes))
                elapsed = (perf_counter() - started) * 1000
                raw = BASELINE.pack(key)
                metadata = {
                    "keyId": identifier, "paramsId": self.params_id, "subjectId": body.subjectId,
                    "revision": body.revision, "attributes": attributes, "extractMs": elapsed,
                    "skBytes": len(raw), "oHash": sha256(raw).hexdigest(),
                }
                write_once(path, pack_key(metadata, key))
            recorded = json.loads(read_private(path))["meta"]
        if recorded["attributes"] != attributes:
            raise HTTPException(409, detail="KEY_SCOPE_MISMATCH")
        return recorded


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.signer = PairingSigner(state_path())
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def auth(key: Annotated[str | None, Header(alias="X-Internal-Crypto-Key")] = None) -> PairingSigner:
    signer = app.state.signer
    if not key or not compare_digest(signer.token, key.encode()):
        raise HTTPException(401, detail="DENY_AUTH")
    return signer


@app.get("/healthz")
def health():
    return {"status": "up"}


@app.post("/crypto/extract")
def issue(body: Issue, signer: Annotated[PairingSigner, Depends(auth)]):
    return signer.issue(body)
