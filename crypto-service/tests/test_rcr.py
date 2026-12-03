from itertools import combinations
from random import Random

import numpy as np
import pytest

from rcr.policy import spm_gen
from rcr.ring import Ring
from rcr.sampling import Arithmetic, Parameters
from rcr.scheme import PolicyDenied, SubjectKey, decaps, encaps, extract, noise_peak, setup
from rcr.worker import pack, unpack


@pytest.mark.parametrize("bits", [24, 28, 32, 40])
def test_fast_negacyclic_arithmetic_matches_reference(bits):
    params = Parameters(modulus_bits=bits)
    ar = Arithmetic(params, Random(9))
    a, b = ar.uniform((2, params.n))
    assert tuple(ar.mul(a, b)) == Ring(params.n, params.q).mul(a, b)


def test_small_policy_matrix_truth_table_and_reconstruction():
    policy = spm_gen("(A OR B) AND (C OR D)")
    assert policy.rows == ((1, -1), (1, -1), (0, 1), (0, 1))
    labels = ("A", "B", "C", "D")
    for count in range(5):
        for candidate in combinations(labels, count):
            keys = set(candidate)
            rows = policy.select(keys)
            allowed = bool(keys & {"A", "B"}) and bool(keys & {"C", "D"})
            assert (rows is not None) == allowed
            if rows is not None:
                assert tuple(sum(policy.rows[i][j] for i in rows) for j in range(2)) == (1, 0)


def test_invalid_policy():
    for expression in ("", "A B", "A AND", "A OR ( B", "A # B"):
        with pytest.raises(ValueError):
            spm_gen(expression)


def test_independent_partial_keys_do_not_restore_dek_when_mixed():
    rng = Random(867)
    params = Parameters(subject_mode="ternary")
    pk, msk = setup(params, {"A", "B"}, rng)
    key_a = extract(pk, msk, "subject-a", {"A"}, rng)
    key_b = extract(pk, msk, "subject-b", {"B"}, rng)
    authorized = extract(pk, msk, "subject-c", {"A", "B"}, rng)
    assert not np.array_equal(key_a.o, key_b.o)
    for _ in range(10):
        dek = rng.randbytes(32)
        ct = encaps(pk, "A AND B", dek, rng)
        for partial in (key_a, key_b):
            with pytest.raises(PolicyDenied):
                decaps(params, ct, partial)
        mixed = {**key_a.components, **key_b.components}
        assert ct.policy.select(set(mixed)) is not None
        for subject in (key_a, key_b):
            assert decaps(params, ct, SubjectKey(subject.subject, subject.o, mixed)) != dek
        assert decaps(params, ct, authorized) == dek
        assert decaps(params, unpack(ct.expression, pack(ct)), authorized) == dek
        assert noise_peak(params, ct, authorized, dek) < params.q // 4


@pytest.mark.parametrize("n,block_count", [(64, 4), (128, 2), (256, 1), (512, 1)])
def test_full_dek_round_trip_at_each_dimension(n, block_count, monkeypatch):
    rng = Random(730 + n)
    params = Parameters(n=n, subject_mode="ternary")
    pk, msk = setup(params, {"A", "B"}, rng)
    key = extract(pk, msk, "reviewed-subject", {"A", "B"}, rng)
    dek = rng.randbytes(32)
    vectors = []
    uniform = Arithmetic.uniform

    def capture_vector(ar, shape):
        vector = uniform(ar, shape)
        vectors.append(vector.copy())
        return vector

    monkeypatch.setattr(Arithmetic, "uniform", capture_vector)
    ct = encaps(pk, "A AND B", dek, rng)
    assert ct.c.shape == (block_count, n)
    assert len(vectors) == block_count
    assert len({vector.tobytes() for vector in vectors}) == block_count
    assert decaps(params, ct, key) == dek
    assert noise_peak(params, ct, key, dek) < params.q // 4
