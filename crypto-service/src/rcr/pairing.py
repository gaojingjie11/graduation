"""Charm BSW07 historical baseline and authenticated 32-byte DEK wrapper."""

from dataclasses import dataclass
from functools import cache
from os import urandom
from time import perf_counter_ns

from charm.core.engine.util import deserializeObject, serializeObject
from charm.schemes.abenc.abenc_bsw07 import CPabe_BSW07
from charm.toolbox.pairinggroup import GT, PairingGroup
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from msgpack import packb, unpackb

from .policy import Node, spm_gen
from .scheme import PolicyDenied

SCHEME = "pairing_bsw07"
CURVE = "SS512"


@cache
def _charm():
    # Charm's reference implementation keeps its group in a module global.
    group = PairingGroup(CURVE)
    return group, CPabe_BSW07(group)


@dataclass(frozen=True)
class PairingCiphertext:
    expression: str
    abe: dict
    nonce: bytes
    wrapped: bytes


class PairingBaseline:
    def __init__(self, universe: set[str]):
        if not universe:
            raise ValueError("empty attribute universe")
        self._labels = {name: f"A{index:03d}" for index, name in enumerate(sorted(universe), 1)}
        self.group, self.abe = _charm()

    def setup(self):
        return self.abe.setup()

    def extract(self, pk, master, attributes: set[str]):
        if not attributes <= self._labels.keys():
            raise ValueError("attribute outside the setup universe")
        return self.abe.keygen(pk, master, sorted(self._labels[label] for label in attributes))

    def _policy(self, expression: str) -> str:
        policy = spm_gen(expression)
        if not set(policy.labels) <= self._labels.keys():
            raise ValueError("policy uses an unknown attribute")

        def translate(node: Node) -> str:
            if node.left is None or node.right is None:
                return self._labels[node.value]
            return f"({translate(node.left)} {node.value.lower()} {translate(node.right)})"

        return translate(policy.root)

    def _key(self, secret, expression: str) -> bytes:
        return HKDF(
            algorithm=hashes.SHA256(), length=32, salt=None,
            info=b"industrial-abe/bsw07/dek/v1\0" + expression.encode(),
        ).derive(self.group.serialize(secret))

    def _aad(self, expression: str, abe: dict) -> bytes:
        # Bind the policy and reference ciphertext to the wrapped key.
        return self.pack((SCHEME, CURVE, expression, abe))

    def encaps(self, pk, expression: str, dek: bytes) -> tuple[PairingCiphertext, float]:
        if len(dek) != 32:
            raise ValueError("expected a 32-byte DEK")
        policy = self._policy(expression)
        started = perf_counter_ns()
        secret = self.group.random(GT)
        ciphertext = self.abe.encrypt(pk, secret, policy)
        algorithm_ms = (perf_counter_ns() - started) / 1_000_000
        nonce = urandom(12)
        wrapped = AESGCM(self._key(secret, expression)).encrypt(nonce, dek, self._aad(expression, ciphertext))
        return PairingCiphertext(expression, ciphertext, nonce, wrapped), algorithm_ms

    def decaps(self, pk, sk, ciphertext: PairingCiphertext) -> tuple[bytes, float]:
        expression = ciphertext.expression
        if ciphertext.abe["policy"] != self._policy(expression):
            raise ValueError("invalid pairing ciphertext policy")
        started = perf_counter_ns()
        secret = self.abe.decrypt(pk, sk, ciphertext.abe)
        algorithm_ms = (perf_counter_ns() - started) / 1_000_000
        if secret is False:
            raise PolicyDenied("DENY_POLICY")
        dek = AESGCM(self._key(secret, expression)).decrypt(
            ciphertext.nonce, ciphertext.wrapped, self._aad(expression, ciphertext.abe),
        )
        return dek, algorithm_ms

    def pack(self, value) -> bytes:
        return packb(serializeObject(value, self.group), use_bin_type=True)

    def unpack(self, payload: bytes):
        if len(payload) > 2 * 1024 * 1024:
            raise ValueError("pairing object exceeds the wire limit")
        return deserializeObject(unpackb(payload, raw=False), self.group)

    def pack_ciphertext(self, ciphertext: PairingCiphertext) -> bytes:
        return packb(
            [ciphertext.expression, serializeObject(ciphertext.abe, self.group), ciphertext.nonce, ciphertext.wrapped],
            use_bin_type=True,
        )

    def unpack_ciphertext(self, payload: bytes) -> PairingCiphertext:
        if len(payload) > 2 * 1024 * 1024:
            raise ValueError("pairing ciphertext exceeds the wire limit")
        expression, serialized, nonce, wrapped = unpackb(payload, raw=False)
        if not isinstance(expression, str) or len(nonce) != 12 or len(wrapped) != 48:
            raise ValueError("invalid pairing ciphertext")
        return PairingCiphertext(expression, deserializeObject(serialized, self.group), nonce, wrapped)
