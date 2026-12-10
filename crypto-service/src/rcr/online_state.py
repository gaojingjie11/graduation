"""Public parameters and the revision-bound subject key store."""

import json
import os
import re
import stat
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np

from .scheme import PublicKey, SubjectKey
from .worker import PARAMS, PROFILE

DEVICES = ("RHF-01", "RHF-02", "IDF-01", "IDF-02")
SAMPLING_DEVICES = DEVICES + ("HPP-01", "RLT-01", "RM-01", "FM-01", "CLP-01", "HYD-01")
UNIVERSE = frozenset(
    {"actor:human", "actor:data", "actor:maintenance"}
    | {f"cap:{permission}@dev:{code}" for code in DEVICES
       for permission in ("knowledge.l2", "knowledge.l2.numeric")}
)
if os.environ.get("THESIS_EVAL_PROFILE") == "1":
    UNIVERSE |= {"cap:telemetry.read@dev:RHF-01", "cap:telemetry.read@dev:IDF-01"}
else:
    UNIVERSE |= {f"cap:telemetry.read@dev:{code}" for code in SAMPLING_DEVICES}

PUBLIC_NAMES = ("a", "b", "c", "g", "u")


def state_path() -> Path:
    return Path(os.environ.get("THESIS_VAULT_STATE", Path.home() / ".local/state/industrial-thesis/phase1b"))


def check_private(path: Path) -> None:
    mode = path.lstat().st_mode
    if not stat.S_ISREG(mode) or mode & 0o077:
        raise PermissionError("expected a private regular vault file")


def rpc_token(home: Path, filename: str = "rpc.token") -> bytes:
    path = home / filename
    check_private(path)
    token = path.read_bytes().strip()
    if len(token) != 64:
        raise ValueError("invalid internal authentication configuration")
    return token


def store_once(path: Path, **arrays) -> None:
    with NamedTemporaryFile(dir=path.parent) as out:
        np.savez(out, **arrays)
        out.flush()
        os.fsync(out.fileno())
        try:
            os.link(out.name, path)
        except FileExistsError:
            pass


def public_key(data) -> PublicKey:
    vectors = tuple(data[name] for name in PUBLIC_NAMES)
    for vector, shape in zip(vectors, ((PARAMS.m, PARAMS.n),) * 4 + ((PARAMS.n,),)):
        if (vector.shape != shape or vector.dtype != np.int64
                or np.any(vector < 0) or np.any(vector >= PARAMS.q)):
            raise ValueError("invalid authority parameters")
    return PublicKey(PARAMS, UNIVERSE, *vectors)


def profile_id(pk: PublicKey) -> str:
    digest = sha256(b"phase1b-authority-v1\0")
    for name in PUBLIC_NAMES:
        digest.update(getattr(pk, name).astype("<i8").tobytes())
    return PROFILE + "-" + digest.hexdigest()[:24]


def key_id(params_id: str, subject: str, revision: int) -> str:
    return sha256(f"industrial-key-v1\n{params_id}\n{subject}\n{revision}".encode()).hexdigest()


def key_path(home: Path, identifier: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{64}", identifier):
        raise ValueError("invalid key identifier")
    return home / "subject-keys" / (identifier + ".npz")


def load_key(path: Path) -> tuple[dict, SubjectKey]:
    check_private(path)
    with np.load(path, allow_pickle=False) as data:
        metadata = json.loads(data["metadata"].tobytes())
        components = {attr: data[f"d{i}"] for i, attr in enumerate(metadata["attributes"])}
        return metadata, SubjectKey(metadata["subjectId"], data["o"], components)
