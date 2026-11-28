"""Exact reference arithmetic for Z_q[x] / (x^n + 1) from paper section 2.1."""

from collections.abc import Iterable
from dataclasses import dataclass
from operator import index

Polynomial = tuple[int, ...]


@dataclass(frozen=True, slots=True)
class Ring:
    """Polynomials use ascending degree order and n coefficients after reduction."""

    n: int
    q: int

    def __post_init__(self) -> None:
        if type(self.n) is not int or type(self.q) is not int:
            raise TypeError("n and q must be Python integers")
        if self.n < 1 or (self.n & (self.n - 1)):
            raise ValueError("n must be a positive power of two")
        if self.q < 2:
            raise ValueError("q must be at least two")

    def reduce(self, coefficients: Iterable[int]) -> Polynomial:
        """Return the degree < n representative with coefficients in [0, q)."""
        result = [0] * self.n
        for degree, coefficient in enumerate(coefficients):
            wraps, position = divmod(degree, self.n)
            value = index(coefficient)
            result[position] += -value if wraps % 2 else value
        return tuple(value % self.q for value in result)

    def centered(self, coefficients: Iterable[int]) -> Polynomial:
        """Return representatives in [-(q // 2), (q - 1) // 2]."""
        midpoint = (self.q + 1) // 2
        return tuple(
            value - self.q if value >= midpoint else value
            for value in self.reduce(coefficients)
        )

    def add(self, left: Iterable[int], right: Iterable[int]) -> Polynomial:
        left_reduced = self.reduce(left)
        right_reduced = self.reduce(right)
        return tuple((a + b) % self.q for a, b in zip(left_reduced, right_reduced))

    def sub(self, left: Iterable[int], right: Iterable[int]) -> Polynomial:
        left_reduced = self.reduce(left)
        right_reduced = self.reduce(right)
        return tuple((a - b) % self.q for a, b in zip(left_reduced, right_reduced))

    def mul(self, left: Iterable[int], right: Iterable[int]) -> Polynomial:
        """Multiply by exact negacyclic convolution."""
        left_reduced = self.reduce(left)
        right_reduced = self.reduce(right)
        result = [0] * self.n

        for i, left_coefficient in enumerate(left_reduced):
            for j, right_coefficient in enumerate(right_reduced):
                degree = i + j
                product = left_coefficient * right_coefficient
                if degree < self.n:
                    result[degree] += product
                else:
                    result[degree - self.n] -= product

        return tuple(value % self.q for value in result)
