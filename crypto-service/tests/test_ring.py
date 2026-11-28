from itertools import zip_longest
from random import Random

import pytest

from rcr.ring import Ring


def test_wraparound_at_experimental_ring_dimension():
    ring = Ring(n=256, q=2**24)
    highest_monomial = (0,) * 255 + (1,)

    assert ring.mul(highest_monomial, (0, 1)) == (ring.q - 1,) + (0,) * 255


def test_reduce_negative_coefficients_and_multiple_wraps():
    ring = Ring(n=4, q=16)

    assert ring.reduce((-1, -18, 64, -32)) == (15, 14, 0, 0)
    assert ring.reduce((1, 2, 3, 4, 5, 6, 7, 8, 9)) == (5, 12, 12, 12)
    assert ring.reduce(()) == (0, 0, 0, 0)


@pytest.mark.parametrize(("q", "expected"), [(16, (0, 7, -8, -1)), (17, (0, 8, -8, -1))])
def test_centered_representatives_include_only_one_midpoint(q, expected):
    ring = Ring(n=4, q=q)

    assert ring.centered((0, (q - 1) // 2, (q + 1) // 2, q - 1)) == expected


@pytest.mark.parametrize(
    ("n", "q", "trials"),
    [(2, 17, 16), (8, 2**24, 16), (16, 2**40, 16), (256, 2**24, 2), (256, 2**40, 2)],
)
def test_product_matches_linear_integer_convolution(n, q, trials):
    ring = Ring(n=n, q=q)
    rng = Random(82416)

    for _ in range(trials):
        left = [rng.randrange(-3 * q, 3 * q) for _ in range(n)]
        right = [rng.randrange(-3 * q, 3 * q) for _ in range(n)]

        full_product = [0] * (2 * n - 1)
        for i, left_coefficient in enumerate(left):
            for j, right_coefficient in enumerate(right):
                full_product[i + j] += left_coefficient * right_coefficient
        expected = tuple(
            (low - high) % q
            for low, high in zip_longest(full_product[:n], full_product[n:], fillvalue=0)
        )

        assert ring.mul(left, right) == expected


def test_add_and_subtract_reduce_the_result():
    ring = Ring(n=4, q=16)

    assert ring.add((15, -1), (3, 2)) == (2, 1, 0, 0)
    assert ring.sub((0, 2), (1, 5)) == (15, 13, 0, 0)


@pytest.mark.parametrize(("n", "q"), [(0, 17), (3, 17), (4, 1)])
def test_reject_invalid_ring_parameters(n, q):
    with pytest.raises(ValueError):
        Ring(n=n, q=q)
