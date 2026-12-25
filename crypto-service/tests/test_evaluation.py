import json
from pathlib import Path

import pytest

from rcr.evaluation import provider_billing_failure, save, summarize


@pytest.mark.parametrize("row, expected", [
    ({"failureClass": "provider_billing"}, True),
    ({"failureClass": "provider_quota"}, True),
    ({"error": "403: Arrearage"}, True),
    ({"error": '403: {"code": "insufficient_quota"}'}, True),
    ({"error": "Free quota exhausted."}, True),
    ({"error": "tool call timed out"}, False),
    ({"error": "DENY_POLICY"}, False),
    ({"error": None}, False),
    ({"success": True, "error": "Free quota exhausted."}, False),
])
def test_provider_failures_are_distinct_from_task_failures(row, expected):
    assert provider_billing_failure(row) is expected


@pytest.mark.parametrize("name", ["phase2c-online", "phase2c-qwen4-35b-a3b"])
def test_historical_results_are_reproducible(name, tmp_path):
    path = Path(__file__).resolve().parents[1] / "experiments" / f"{name}.json"
    original = path.read_bytes()
    report = json.loads(original)
    rows = report["trials"]
    assert summarize(rows) == report["groups"]

    environment = report["environment"]
    output = tmp_path / name
    save(output, rows, environment["reasoning"], environment["trialsPerSchemeAndQuestion"],
         report["stopReason"], environment=environment)
    reproduced = json.loads(output.with_suffix(".json").read_text())
    assert reproduced == report
    assert path.read_bytes() == original
