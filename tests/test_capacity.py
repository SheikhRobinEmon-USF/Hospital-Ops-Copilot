"""Capacity-constrained volume planning: hand-checked fixtures, invariants, store wrapper and API."""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from hospital_ops_copilot.analytics import benchmark as bm

CASES = json.loads((Path(__file__).parent / "fixtures" / "capacity_cases.json").read_text())["cases"]


def run(inputs: dict) -> dict:
    return bm.capacity_math(**inputs)


def close(a: float, b: float) -> bool:
    return math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_hand_checked_fixture(case):
    if "error" in case:
        err = bm.InvalidInputError if case["error"] == "invalid" else bm.NotFoundError
        with pytest.raises(err):
            run(case["inputs"])
        return
    out, x = run(case["inputs"]), case["expect"]
    assert close(out["requested"]["patient_days"], x["requested_days"])
    assert close(out["feasible"]["patient_days"], x["served_days"])
    assert close(out["unserved"]["patient_days"], x["unserved_days"])
    assert close(out["feasible"]["discharges"], x["feasible_discharges"])
    assert close(out["unserved"]["discharges_equivalent"], x["unserved_discharges"])
    assert close(out["feasible"]["utilization"], x["utilization"])
    assert out["capacity_binding"] is x["capacity_binding"]
    assert close(out["feasible"]["volume_change_pct"], x["feasible_volume_change_pct"])
    if "financial" in x:
        if x["financial"] is None:
            assert out["financial"] is None and x["financial_note_contains"] in out["financial_note"]
        else:
            f, xf = out["financial"], x["financial"]
            assert close(f["feasible"]["net_patient_revenue"], xf["net_patient_revenue"])
            assert close(f["feasible"]["operating_expense"], xf["operating_expense"])
            assert close(f["feasible"]["operating_income"], xf["operating_income"])
            assert close(f["delta"]["operating_income"], xf["operating_income_delta"])


def test_zero_growth_is_exactly_the_baseline():
    out = bm.capacity_math(181650, 34542, 0, None, 203862, 1.2e9, 1.4e9, 2.3e9, 3.7e9)
    assert out["requested"]["patient_days"] == 181650 and out["unserved"]["patient_days"] == 0
    assert out["feasible"]["discharges"] == 34542 and out["feasible"]["volume_change_pct"] == 0
    assert out["financial"]["delta"]["operating_income"] == 0


@pytest.mark.parametrize("growth", [-50, -5, 0, 0.1, 3.3, 10, 25, 80])
@pytest.mark.parametrize("stay", [None, 2.5, 4.7, 9])
def test_never_serves_more_than_capacity_and_tighter_caps_never_help(growth, stay):
    previous_unserved = -1.0
    for cap in (60000, 40000, 30000, 20000, 12345.6, 5000, 1):
        out = bm.capacity_math(25000, 5000, growth, stay, cap)
        served, unserved, req = out["feasible"]["patient_days"], out["unserved"]["patient_days"], out["requested"]["patient_days"]
        assert served <= cap
        assert unserved >= 0 and math.isclose(served + unserved, req, rel_tol=1e-12)
        assert out["feasible"]["discharges"] <= out["requested"]["discharges"]
        assert unserved >= previous_unserved  # caps go down, unmet demand never goes down
        previous_unserved = unserved


def test_plan_requires_a_labelled_capacity(store, sample_ccn):
    with pytest.raises(bm.InvalidInputError, match="planning input"):
        bm.capacity_plan(store, sample_ccn, 2023, 5)
    planned = bm.capacity_plan(store, sample_ccn, 2023, 5, available_bed_days=50_000)
    assert planned["inputs"]["capacity_basis"] == "planning_input"
    reported = bm.capacity_plan(store, sample_ccn, 2023, 5, use_reported_capacity=True)
    assert reported["inputs"]["capacity_basis"] == "reported"
    assert reported["inputs"]["available_bed_days"] == reported["reference"]["reported_bed_days_available"]
    assert any("not a verified count of staffed beds" in n for n in reported["notes"])
    assert reported["source"]["report_id"] and "Inpatient Total Charges" in reported["source"]["fields"]


def test_api_capacity_endpoint(monkeypatch, store, sample_ccn):
    from hospital_ops_copilot.api import main

    monkeypatch.setattr(main, "get_store", lambda: store)
    client = TestClient(main.app)
    ok = client.post(f"/hospitals/{sample_ccn}/capacity", json={"year": 2023, "demand_growth_pct": 10, "use_reported_capacity": True})
    assert ok.status_code == 200 and ok.json()["inputs"]["capacity_basis"] == "reported"
    missing = client.post(f"/hospitals/{sample_ccn}/capacity", json={"year": 2023, "demand_growth_pct": 10})
    assert missing.status_code == 400 and "capacity" in missing.json()["detail"]
    bad = client.post(f"/hospitals/{sample_ccn}/capacity", json={"demand_growth_pct": -100, "available_bed_days": 1000})
    assert bad.status_code == 400
    assert client.post("/hospitals/999999/capacity", json={"available_bed_days": 1000}).status_code == 404
