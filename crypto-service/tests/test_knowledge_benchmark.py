from dataclasses import replace

import pytest

pytest.importorskip('cryptography')
from cryptography.exceptions import InvalidTag

from rcr import scheme, worker
from rcr.knowledge_benchmark import Grant, decrypt, encrypt, policy, subject_scopes
from rcr.online_state import SAMPLING_DEVICES
from rcr.policy import spm_gen

FAN, FURNACE = 'IDF-01', 'RHF-01'
full = Grant(frozenset({1, 2, 3}), True)
basic = Grant(frozenset({1}), False)
chapter = dict(id='reference#1', level=2, devices=[FAN, FURNACE], telemetry=True, content='version one')


def test_scopes_are_independent_of_corpus_and_bounded():
    grants = dict.fromkeys(SAMPLING_DEVICES, full)
    scopes = subject_scopes('human', grants)
    assert max(map(len, scopes.values())) <= 32
    assert 'telemetry' not in subject_scopes('maintenance', grants)
    assert set(subject_scopes('data', grants)) == {'telemetry'}
    with pytest.raises(ValueError):
        subject_scopes('coordinator', grants)
    rules = {policy(dict(chapter, id=f'reference#{i}', content=str(i))) for i in range(1000)}
    assert rules == {policy(chapter)}
    assert spm_gen(policy(chapter)).select(scopes['l2']) is not None


@pytest.mark.parametrize('actor', ['maintenance', 'human'])
def test_numeric_cross_device_and_revoked_grants(actor):
    grants = {FAN: full, FURNACE: full}
    attrs = subject_scopes(actor, grants)['l2']
    pk, trap = scheme.setup(worker.PARAMS, attrs | {'actor:human', 'actor:maintenance'})
    record = encrypt(pk, chapter)
    key = scheme.extract(pk, trap, actor, attrs)
    assert b'version one' in decrypt(record, key)
    with pytest.raises(InvalidTag):
        decrypt(replace(record, revision='substituted'), key)
    for denied in (basic, Grant(full.levels, False), Grant(frozenset({3}), True)):
        limited = subject_scopes(actor, {FAN:full, FURNACE:denied})['l2']
        with pytest.raises(scheme.PolicyDenied):
            decrypt(record, scheme.extract(pk, trap, 'restricted', limited))


def test_general_and_wrong_agent():
    grants = {FAN: full}
    general = spm_gen(policy(dict(chapter, devices=[], level=1, telemetry=False)))
    assert general.select(subject_scopes('maintenance', {FAN:basic})['l1'])
    assert general.select(subject_scopes('data', grants)['telemetry']) is None
    assert general.select(subject_scopes('human', grants)['l3']) is None
    assert not subject_scopes('maintenance', {})
    with pytest.raises(ValueError):
        policy(dict(chapter, devices=[]))
