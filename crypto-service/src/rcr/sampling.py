"""Coefficient-domain reference sampler with an FFT Gaussian perturbation."""

from dataclasses import dataclass, field
from math import ceil, pi, sqrt
from random import Random, SystemRandom

import numpy as np

from .ring import Ring

Array = np.ndarray


@dataclass(frozen=True)
class Parameters:
    n: int = 256
    modulus_bits: int = 24
    subject_mode: str = "uniform"
    trap_sigma: float = 3.2
    gadget_sigma: float = 8.0
    rounding_sigma: float = 8.0
    noise_sigma: float = 3.2

    def __post_init__(self) -> None:
        Ring(self.n, self.q)
        if not 4 <= self.modulus_bits <= 40 or self.subject_mode not in {"uniform", "ternary"}:
            raise ValueError("unsupported RCR parameters")
        if any(not np.isfinite(s) or s < 1 for s in
               (self.trap_sigma, self.gadget_sigma, self.rounding_sigma, self.noise_sigma)):
            raise ValueError("invalid Gaussian parameter")

    @property
    def q(self) -> int:
        return 1 << self.modulus_bits

    @property
    def m(self) -> int:
        return self.modulus_bits + 2


@dataclass
class Arithmetic:
    params: Parameters
    rng: Random = field(default_factory=SystemRandom)

    def uniform(self, shape: tuple[int, ...]) -> Array:
        raw = self.rng.randbytes(8 * int(np.prod(shape)))
        return (np.frombuffer(raw, dtype="<u8") & (self.params.q - 1)).astype(np.int64).reshape(shape)

    def uniforms(self, size: int) -> Array:
        raw = np.frombuffer(self.rng.randbytes(8 * size), dtype="<u8")
        return ((raw >> 12).astype(np.float64) + 0.5) * (2.0 ** -52)

    def gaussian(self, center: Array, sigma: float, step: int = 1) -> Array:
        """Sample a bounded, floating point approximation to a discrete Gaussian."""
        flat = np.asarray(center, dtype=np.float64).ravel() / step
        offsets = np.arange(-ceil(8 * sigma / step), ceil(8 * sigma / step) + 1)
        integers = np.floor(flat).astype(np.int64)[:, None] + offsets
        weights = np.exp(-pi * ((integers - flat[:, None]) * (step / sigma)) ** 2)
        cumulative = np.cumsum(weights, axis=1)
        choice = (cumulative < (self.uniforms(flat.size) * cumulative[:, -1])[:, None]).sum(axis=1)
        return (step * integers[np.arange(flat.size), choice]).reshape(center.shape)

    def noise(self, shape: tuple[int, ...], sigma: float | None = None) -> Array:
        sigma = self.params.noise_sigma if sigma is None else sigma
        coefficients = np.arange(-ceil(8 * sigma), ceil(8 * sigma) + 1)
        weights = np.cumsum(np.exp(-pi * (coefficients / sigma) ** 2))
        indices = np.searchsorted(weights, self.uniforms(int(np.prod(shape))) * weights[-1])
        return coefficients[indices].reshape(shape)

    def centered(self, a: Array) -> Array:
        half = self.params.q // 2
        return ((a + half) & (self.params.q - 1)) - half

    def mul(self, a: Array, b: Array) -> Array:
        # Uint64 wrap is exact modulo q, a divisor of 2**64. No FFT on ciphertext.
        n = self.params.n
        product = np.convolve(a.astype(np.uint64), b.astype(np.uint64))
        product[:n - 1] -= product[n:]
        return (product[:n] & (self.params.q - 1)).astype(np.int64)

    def dot(self, a: Array, b: Array) -> Array:
        if a.shape != b.shape:
            raise ValueError("ring vector sizes differ")
        return np.sum([self.mul(x, y) for x, y in zip(a, b)], axis=0) & (self.params.q - 1)

    def ternary(self, shape: tuple[int, ...]) -> Array:
        size = int(np.prod(shape))
        result = np.empty(size, dtype=np.int64)
        filled = 0
        while filled < size:
            raw = np.frombuffer(self.rng.randbytes(size - filled), dtype=np.uint8)
            selected = raw[raw != 255]
            result[filled:filled + len(selected)] = selected % 3
            filled += len(selected)
        return (result - 1).reshape(shape)


@dataclass(frozen=True)
class Trapdoor:
    top: Array
    perturbation_factor: Array
    xi: float


def trap_gen(arithmetic: Arithmetic) -> tuple[Array, Trapdoor]:
    p = arithmetic.params
    a = arithmetic.uniform((p.n,))
    one = np.zeros(p.n, dtype=np.int64)
    one[0] = 1
    r, v = arithmetic.noise((2, p.modulus_bits, p.n), p.trap_sigma)
    # Algorithm 1 orders the public prefix as [1,a]. Its matching trapdoor is [v;r].
    top = np.stack((v, r))
    gadget = np.zeros((p.modulus_bits, p.n), dtype=np.int64)
    gadget[:, 0] = 1 << np.arange(p.modulus_bits, dtype=np.int64)
    tail = np.array([g - (arithmetic.mul(a, x) + y) for g, x, y in zip(gadget, r, v)])
    public = np.vstack((one, a, tail & (p.q - 1)))

    return public, trap_from_top(p, top)


def trap_from_top(p: Parameters, top: Array) -> Trapdoor:
    if top.shape != (2, p.modulus_bits, p.n) or top.dtype != np.int64 or np.any(np.abs(top) > 64):
        raise ValueError("invalid trapdoor coordinates")
    twist = np.exp(-1j * pi * np.arange(p.n) / p.n)
    spectrum = np.fft.fft(top * twist, axis=-1).transpose(2, 0, 1)
    identity = np.broadcast_to(np.eye(p.modulus_bits), (p.n, p.modulus_bits, p.modulus_bits))
    transform = np.concatenate((spectrum, identity), axis=1)
    covariance = p.gadget_sigma ** 2 * (transform @ transform.conj().transpose(0, 2, 1))
    values, basis = np.linalg.eigh(covariance)
    xi = 1.35 * sqrt(values.max() + p.rounding_sigma ** 2)
    residual = xi ** 2 - p.rounding_sigma ** 2 - values
    factor = (basis * np.sqrt(residual)[:, None, :]) @ basis.conj().transpose(0, 2, 1)
    return Trapdoor(top, factor, xi)


def sample_g(arithmetic: Arithmetic, syndrome: Array) -> Array:
    """Sample the gadget coset a parity at a time for a power-of-two modulus."""
    current = syndrome.copy()
    digits = []
    for _ in range(arithmetic.params.modulus_bits):
        parity = current & 1
        digit = arithmetic.gaussian(-parity, arithmetic.params.gadget_sigma, step=2) + parity
        digits.append(digit)
        current = (current - digit) // 2
    return np.stack(digits)


def sample_pre(arithmetic: Arithmetic, public: Array, trap: Trapdoor, target: Array) -> Array:
    p = arithmetic.params
    pairs = arithmetic.uniforms(2 * p.m * p.n).reshape(2, p.m, p.n)
    normal = np.sqrt(-2 * np.log(pairs[0])) * np.cos(2 * pi * pairs[1])
    twist = np.exp(-1j * pi * np.arange(p.n) / p.n)
    spectrum = np.fft.fft(normal * twist, axis=-1).T
    correlated = np.einsum("fij,fj->fi", trap.perturbation_factor, spectrum)
    center = (np.fft.ifft(correlated.T, axis=-1) / twist).real / sqrt(2 * pi)
    perturbation = arithmetic.gaussian(center, p.rounding_sigma)
    syndrome = (target - arithmetic.dot(public, perturbation)) & (p.q - 1)
    gadget_preimage = sample_g(arithmetic, syndrome)
    correction = np.vstack(([arithmetic.dot(row, gadget_preimage) for row in trap.top], gadget_preimage))
    return arithmetic.centered(perturbation + correction)


def sample_left(arithmetic: Arithmetic, public: Array, right: Array, trap: Trapdoor, target: Array) -> Array:
    tail = arithmetic.noise(right.shape, trap.xi)
    left = sample_pre(arithmetic, public, trap, target - arithmetic.dot(right, tail))
    return np.vstack((left, tail))
