"""RCR-CP-ABE equations (18)–(23), with experimental parameter profiles."""

from dataclasses import dataclass, field
from hashlib import shake_256
from random import Random, SystemRandom

import numpy as np

from .policy import Policy, spm_gen
from .sampling import Array, Arithmetic, Parameters, Trapdoor, sample_left, trap_gen


class PolicyDenied(ValueError):
    """The supplied key does not cover the ciphertext policy."""


@dataclass
class PublicKey:
    params: Parameters
    universe: frozenset[str]
    a: Array
    b: Array
    c: Array
    g: Array
    u: Array
    attribute_rows: dict[str, Array] = field(default_factory=dict, init=False, repr=False)

    def row(self, arithmetic: Arithmetic, label: str) -> Array:
        if label not in self.universe:
            raise ValueError("attribute outside the setup universe")
        if label not in self.attribute_rows:
            p = self.params
            data = shake_256(b"industrial-rcr/tag/v1\0" + label.encode()).digest(8 * p.m * p.m * p.n)
            tag = (np.frombuffer(data, dtype="<u8") & (p.q - 1)).astype(np.int64).reshape(p.m, p.m, p.n)
            right = (self.g + np.stack([arithmetic.dot(row, self.b) for row in tag])) & (p.q - 1)
            self.attribute_rows[label] = np.vstack((self.a, right))
        return self.attribute_rows[label]


@dataclass(frozen=True)
class SubjectKey:
    subject: str
    o: Array = field(repr=False)
    components: dict[str, Array] = field(repr=False)


@dataclass(frozen=True)
class Ciphertext:
    """Ciphertext arrays have a leading axis for the ordered DEK blocks."""

    expression: str
    policy: Policy
    c: Array
    t: Array
    rows: Array


def setup(params: Parameters, universe: set[str], rng: Random | None = None) -> tuple[PublicKey, Trapdoor]:
    if not universe or any(len(label) > 256 or spm_gen(label).labels != (label,) for label in universe):
        raise ValueError("invalid attribute universe")
    arithmetic = Arithmetic(params, rng if rng is not None else SystemRandom())
    a, trap = trap_gen(arithmetic)
    shape = (params.m, params.n)
    return PublicKey(params, frozenset(universe), a, arithmetic.uniform(shape), arithmetic.uniform(shape),
                     arithmetic.uniform(shape), arithmetic.uniform((params.n,))), trap


def extract(pk: PublicKey, msk: Trapdoor, subject: str, attributes: set[str],
            rng: Random | None = None) -> SubjectKey:
    if not subject or not attributes <= pk.universe:
        raise ValueError("invalid extraction subject or attributes")
    ar = Arithmetic(pk.params, rng if rng is not None else SystemRandom())
    shape = pk.c.shape
    o = ar.uniform(shape) if pk.params.subject_mode == "uniform" else ar.ternary(shape)
    target = pk.u + ar.dot(pk.c, o)
    keys = {
        label: sample_left(ar, pk.a, pk.row(ar, label)[pk.params.m:], msk, target)
        for label in sorted(attributes)
    }
    return SubjectKey(subject, o, keys)


def _dek_blocks(dek: bytes, n: int) -> Array:
    if len(dek) != 32 or n < 64:
        raise ValueError("expected a 32-byte DEK and ring dimension at least 64")
    bits = np.unpackbits(np.frombuffer(dek, dtype=np.uint8)).astype(np.int64)
    return np.pad(bits, (0, max(n - bits.size, 0))).reshape(-1, n)


def encaps(pk: PublicKey, expression: str, dek: bytes, rng: Random | None = None) -> Ciphertext:
    blocks = _dek_blocks(dek, pk.params.n)
    ar = Arithmetic(pk.params, rng if rng is not None else SystemRandom())
    policy = spm_gen(expression)
    if not set(policy.labels) <= pk.universe:
        raise ValueError("policy uses an unknown attribute")
    q = pk.params.q
    matrix = np.asarray(policy.rows, dtype=np.int64)
    public_rows = [pk.row(ar, label) for label in policy.labels]
    c, t, rows = [], [], []
    for bits in blocks:
        # Each block has its own secret, sharing masks and encryption noise.
        vector = ar.uniform((matrix.shape[1], pk.params.n))
        shares = matrix @ vector
        secret = vector[0]
        c.append(ar.mul(pk.u, secret) + ar.noise(secret.shape) + bits * (q // 2))
        t.append(np.stack([ar.mul(poly, secret) for poly in pk.c]) + ar.noise(pk.c.shape))
        rows.append([np.stack([ar.mul(poly, share) for poly in row]) + ar.noise(row.shape)
                     for row, share in zip(public_rows, shares, strict=True)])
    return Ciphertext(expression, policy, np.stack(c) & (q - 1), np.stack(t) & (q - 1),
                      np.asarray(rows) & (q - 1))


def residual(params: Parameters, ct: Ciphertext, key: SubjectKey) -> Array:
    block_count = max(1, 256 // params.n)
    if (params.n < 64 or ct.c.shape != (block_count, params.n)
            or ct.t.shape != (block_count, params.m, params.n)
            or ct.rows.shape != (block_count, len(ct.policy.labels), 2 * params.m, params.n)):
        raise ValueError("invalid ciphertext block dimensions")
    selected = ct.policy.select(set(key.components))
    if selected is None:
        raise PolicyDenied("DENY_POLICY")
    ar = Arithmetic(params)
    result = []
    for c, t, rows in zip(ct.c, ct.t, ct.rows, strict=True):
        recovered = ar.dot(t, key.o)
        for index in selected:
            recovered -= ar.dot(rows[index], key.components[ct.policy.labels[index]])
        result.append(ar.centered(c + recovered))
    return np.stack(result)


def decaps(params: Parameters, ct: Ciphertext, key: SubjectKey) -> bytes:
    coefficients = residual(params, ct, key).ravel()
    return np.packbits(np.abs(coefficients[:256]) > params.q // 4).tobytes()


def noise_peak(params: Parameters, ct: Ciphertext, key: SubjectKey, dek: bytes) -> int:
    bits = _dek_blocks(dek, params.n)
    ar = Arithmetic(params)
    return int(np.abs(ar.centered(residual(params, ct, key) - bits * (params.q // 2))).max())
