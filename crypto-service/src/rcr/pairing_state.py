"""Benchmark-only BSW07 material exchange between the signer and public reader."""

from base64 import b64encode, b64decode
from hashlib import sha256
import json
from pathlib import Path
import os
from tempfile import NamedTemporaryFile

from .online_state import UNIVERSE, check_private
from .pairing import CURVE, PairingBaseline

BASELINE = PairingBaseline(set(UNIVERSE))


def params_id(public: bytes) -> str:
    return "bsw07-" + CURVE.lower() + "-" + sha256(public).hexdigest()[:24]


def write_once(path: Path, data: bytes) -> None:
    with NamedTemporaryFile(dir=path.parent) as temporary:
        temporary.write(data)
        temporary.flush()
        os.fsync(temporary.fileno())
        try:
            os.link(temporary.name, path)
        except FileExistsError:
            pass


def read_private(path: Path) -> bytes:
    check_private(path)
    return path.read_bytes()


def pack_key(metadata: dict, key) -> bytes:
    return json.dumps({"meta": metadata, "key": b64encode(BASELINE.pack(key)).decode()}).encode()


def unpack_key(path: Path):
    payload = json.loads(read_private(path))
    return payload["meta"], BASELINE.unpack(b64decode(payload["key"], validate=True))
