"""Attribute authority. Only the signing process opens the master trapdoor."""

from contextlib import asynccontextmanager
from hashlib import sha256
from hmac import compare_digest
import json
import os
import subprocess
import sys
from pathlib import Path
from threading import Lock
from time import perf_counter
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException
import numpy as np
from pydantic import BaseModel, ConfigDict, Field

from .online import Identifier, Input, String
from .online_state import (GENERAL, LEGACY_UNIVERSE, PUBLIC_NAMES, UNIVERSE, check_private, compact_component,
                           key_id, key_path, load_key, profile_id, public_key, read_online_revision, rpc_token,
                           state_path, store_once)
from .sampling import trap_from_top
from .scheme import extract, setup
from .worker import PARAMS


class Issue(Input):
    subjectId: Identifier
    revision: int = Field(ge=1)
    attributes: list[String] = Field(max_length=32)


class LatticeIssue(Issue):
    purpose: Literal["telemetry", "l1", "l2", "l3"] | None = None


def valid_scope(attributes: set[str], purpose: str | None) -> bool:
    if purpose is None:
        return attributes <= LEGACY_UNIVERSE
    actors = {attr for attr in attributes if attr.startswith("actor:")}
    allowed = {"actor:human", "actor:data" if purpose == "telemetry" else "actor:maintenance"}
    if len(actors) != 1 or not actors <= allowed or not attributes <= UNIVERSE:
        return False
    capabilities = attributes - actors
    if purpose == "telemetry":
        return bool(capabilities) and all(c.startswith("cap:telemetry.read@dev:") for c in capabilities)
    prefix = f"cap:knowledge.{purpose}"
    for cap in capabilities:
        if cap == GENERAL and purpose == "l1":
            continue
        if not cap.startswith((prefix + "@dev:", prefix + ".numeric@dev:")):
            return False
        if cap.replace(".numeric@", "@") not in capabilities:
            return False
    return bool(capabilities - {GENERAL})


class Signer:
    def __init__(self, home: Path):
        self.home = home
        self.token = rpc_token(home, "signer.token")
        master = home / "authority.npz"
        if not master.exists():
            pk, trap = setup(PARAMS, set(UNIVERSE))
            store_once(master, **{name: getattr(pk, name) for name in PUBLIC_NAMES}, top=trap.top)
        check_private(master)
        with np.load(master, allow_pickle=False) as data:
            self.pk = public_key(data)
            self.trap = trap_from_top(PARAMS, data["top"])
        self.params_id = profile_id(self.pk)
        public = home / "public-key.npz"
        store_once(public, **{name: getattr(self.pk, name) for name in PUBLIC_NAMES})
        check_private(public)
        with np.load(public, allow_pickle=False) as data:
            if profile_id(public_key(data)) != self.params_id:
                raise ValueError("public parameters do not match the authority")
        (home / "subject-keys").mkdir(mode=0o700, exist_ok=True)
        self.lock = Lock()

    def issue(self, body: LatticeIssue) -> dict:
        if body.paramsId != self.params_id:
            raise HTTPException(409, detail="PARAMS_MISMATCH")
        attributes = sorted(set(body.attributes))
        if not valid_scope(set(attributes), body.purpose):
            raise HTTPException(422, detail="INVALID_ATTRIBUTES")
        identifier = key_id(self.params_id, body.subjectId, body.revision, body.purpose)
        path = key_path(self.home, identifier)
        with self.lock:
            self.check_revision(body.revision)
            if not path.exists():
                started = perf_counter()
                key = extract(self.pk, self.trap, body.subjectId, set(attributes))
                elapsed = (perf_counter() - started) * 1000
                metadata = {
                    "keyId": identifier, "paramsId": self.params_id, "subjectId": body.subjectId,
                    "revision": body.revision, "attributes": attributes,
                    "extractMs": elapsed, "skBytes": key.o.nbytes + sum(a.nbytes for a in key.components.values()),
                    "oHash": sha256(key.o.astype("<i8").tobytes()).hexdigest(),
                }
                if body.purpose is not None:
                    metadata["purpose"] = body.purpose
                components = {"o": compact_component(key.o)}
                for index, attribute in enumerate(attributes):
                    components[f"d{index}"] = compact_component(key.components[attribute])
                # skBytes remains comparable to past experiments. This measures the new array representation.
                metadata["storedArrayBytes"] = sum(item.nbytes for item in components.values())
                self.check_revision(body.revision)
                store_once(path, metadata=np.frombuffer(json.dumps(metadata).encode(),dtype=np.uint8), **components)
            recorded, _ = load_key(path)
        if recorded["attributes"] != attributes or recorded["revision"] != body.revision:
            raise HTTPException(409, detail="KEY_SCOPE_MISMATCH")
        return recorded

    def check_revision(self, revision: int) -> None:
        if revision < read_online_revision(self.home):
            raise HTTPException(403, detail="STALE_KEY")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.signer = Signer(state_path())
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def auth(key: Annotated[str | None, Header(alias="X-Internal-Crypto-Key")] = None) -> Signer:
    signer = app.state.signer
    if not key or not compare_digest(signer.token, key.encode("utf-8")):
        raise HTTPException(401, detail="DENY_AUTH")
    return signer


@app.get("/healthz")
def health():
    return {"status": "up"}


@app.post("/crypto/extract")
def issue(body: LatticeIssue, signer: Annotated[Signer, Depends(auth)]):
    return signer.issue(body)


class SandboxInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scenario: Literal["A", "B", "C", "D"]


sandbox_slot = Lock()


@app.post("/crypto/security/sandbox")
def security_sandbox(body: SandboxInput, signer: Annotated[Signer, Depends(auth)]):
    if not sandbox_slot.acquire(blocking=False):
        raise HTTPException(429, detail="SANDBOX_BUSY")
    try:
        result = subprocess.run(
            [sys.executable, "-m", "rcr.sandbox", body.scenario],
            env={"PYTHONPATH": os.pathsep.join(path for path in sys.path if Path(path).is_absolute())},
            cwd="/", capture_output=True, check=True, timeout=3,
        )
        return {"sandbox": json.loads(result.stdout)}
    except (OSError, ValueError, subprocess.SubprocessError):
        raise HTTPException(503, detail="SANDBOX_UNAVAILABLE") from None
    finally:
        sandbox_slot.release()
