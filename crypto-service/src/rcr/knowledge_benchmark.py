"""Isolated comparison of knowledge access policies. No live state or credentials."""

import argparse
import base64
import json
import platform
import subprocess
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from secrets import token_bytes
from statistics import median
from time import perf_counter

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import scheme, worker
from .online_state import GENERAL, PURPOSES, SAMPLING_DEVICES


@dataclass(frozen=True)
class Grant:
    levels: frozenset[int]
    telemetry: bool


def capability(level: int, device: str, numeric: bool) -> str:
    if level not in (1, 2, 3) or device not in SAMPLING_DEVICES:
        raise ValueError('unknown scope')
    return f"cap:knowledge.l{level}{'.numeric' if numeric else ''}@dev:{device}"


def subject_scopes(actor: str, grants: dict[str, Grant]) -> dict[str, set[str]]:
    """Input is effective per-device access after asset and analysis prerequisites."""
    if actor not in ('human', 'maintenance', 'data'):
        raise ValueError('no decryption role')
    scopes = {p: set() for p in PURPOSES}
    for device, grant in grants.items():
        if device not in SAMPLING_DEVICES:
            raise ValueError('invalid device')
        if actor != 'maintenance' and grant.telemetry:
            scopes['telemetry'].add(f'cap:telemetry.read@dev:{device}')
        if actor == 'data':
            continue
        for level in grant.levels:
            group = scopes[f'l{level}']
            group.add(capability(level, device, False))
            if level == 1:
                group.add(GENERAL)
            if grant.telemetry:
                group.add(capability(level, device, True))
    return {p: attrs | {'actor:' + actor} for p, attrs in scopes.items() if attrs}


def policy(chapter: dict) -> str:
    level, devices, numeric = (chapter[k] for k in ('level', 'devices', 'telemetry'))
    if type(numeric) is not bool or not isinstance(devices, list):
        raise ValueError('malformed metadata')
    if not devices and (level != 1 or numeric):
        raise ValueError('invalid general reference')
    leaves = [capability(level, dev, numeric) for dev in devices] or [GENERAL]
    return ' AND '.join(['(actor:human OR actor:maintenance)', *leaves])


def encode(value) -> bytes:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()


@dataclass(frozen=True)
class Record:
    chapter_id: str
    revision: str
    expression: str
    ciphertext: str
    body: bytes


def encrypt(pk, chapter: dict) -> Record:
    plain = encode(chapter)
    dek, nonce = token_bytes(32), token_bytes(12)
    expression = policy(chapter)
    wrapped = worker.pack(scheme.encaps(pk, expression, dek))
    header = (chapter['id'], sha256(plain).hexdigest(), expression, wrapped)
    return Record(*header, nonce + AESGCM(dek).encrypt(nonce, plain, encode(header)))


def decrypt(record: Record, key) -> bytes:
    header = (record.chapter_id, record.revision, record.expression, record.ciphertext)
    dek = scheme.decaps(worker.PARAMS, worker.unpack(record.expression, record.ciphertext), key)
    return AESGCM(dek).decrypt(record.body[:12], record.body[12:], encode(header))


def load_chapters():
    agent = Path(__file__).resolve().parents[3] / 'agent-service'
    # Use the same parser as retrieval, excluding disabled documents. No plaintext export on disk.
    script = """import {readChunks} from './dist/knowledge.js';
        process.stdout.write(JSON.stringify(await readChunks('knowledge',false)));"""
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', script], cwd=agent))


def run(chapters, trials: int):
    if not chapters or trials < 1:
        raise ValueError('missing chapters or trials')
    full = {code: Grant(frozenset({1, 2, 3}), True) for code in SAMPLING_DEVICES}
    split = subject_scopes('human', full)
    single = set.union(*split.values())
    pk, trap = scheme.setup(worker.PARAMS, single | {'actor:maintenance', 'actor:data'})
    # Exercise full-capacity keys, even when today's books use a subset of the supported grants.
    cases = {'single': single, **split}
    timings = {name: [] for name in cases}
    sizes, keys = {}, {}
    for i in range(trials + 1):
        order = list(cases) if i % 2 == 0 else list(reversed(cases))
        for name in order:
            start = perf_counter()
            key = scheme.extract(pk, trap, 'local-benchmark-' + name, cases[name])
            elapsed = (perf_counter() - start) * 1000
            keys[name] = key
            sizes[name] = key.o.nbytes + sum(v.nbytes for v in key.components.values())
            if i:
                timings[name].append(round(elapsed, 3))
    records = [encrypt(pk, chapter) for chapter in chapters]
    for record, chapter in zip(records, chapters, strict=True):
        expected = encode(chapter)
        for name in ('single', 'l' + str(chapter['level'])):
            if decrypt(record, keys[name]) != expected:
                raise ValueError('decryption mismatch')
    return dict(profile=worker.PROFILE, platform=platform.machine(), python=platform.python_version(),
                scope='offline full grants for 10 devices, no RPC, one warmup per case',
                corpusSha256=sha256(encode(chapters)).hexdigest(), chapters=len(records),
                documents=len({r.chapter_id.split('#')[0] for r in records}),
                verifiedReads=len(records)*2, trials=trials,
                abeBytes=sum(len(base64.b64decode(r.ciphertext)) for r in records),
                aesBytes=sum(len(r.body) for r in records),
                keys={name: dict(attributes=len(attrs), keyBytes=sizes[name],
                                 medianMs=median(timings[name]), extractMs=timings[name])
                      for name, attrs in cases.items()})


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--trials', type=int, default=5)
    args = parser.parse_args()
    report = run(load_chapters(), args.trials)
    with args.out.open('x') as file:
        json.dump(report, file, indent=2)
        file.write('\n')
