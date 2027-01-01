"""Break-even volume: exact fixtures, properties, store wrapper and API."""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from hospital_ops_copilot.analytics import benchmark as bm

CASES = json.loads((Path(__file__).parent / "fixtures" / "breakeven_cases.json").read_text())["cases"]


def run(i: dict) -> dict:
    return bm.breakeven_math(i["baseline_discharges"], i["npr"], i["opex"], i["revenue_per_discharge"],
                             i["variable_cost_per_discharge"], i["target_margin_pct"], i["fixed_costs"],
                             i["capacity_discharges"])


def same(a, b) -> bool:
    if b is None:
        return a is None
    return a is not None and math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)


def test_has_30_cases():
    assert len(CASES) == 30


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_fixture(case):
    if "error" in case:
        err = bm.InvalidInputError if case["error"] == "invalid" else bm.NotFoundError
        with pytest.raises(err):
            run(case["inputs"])
        return
    out, x = run(case["inputs"]), case["expect"]
    assert out["status"] == x["status"]
    assert same(out["required_discharges"], x["required_discharges"])
    assert same(out["gap_to_capacity"], x["gap_to_capacity"])
    assert same(out["contribution_at_target"], x["contribution_at_target"])
    assert same(out["baseline"]["operating_margin"], x["baseline_margin"])
    assert same(out["assumptions"]["fixed_costs"], x["fixed_costs"])
    assert same(out["assumptions"]["other_revenue"], x["other_revenue"])
    assert same(out["change_from_baseline_pct"], x["change_from_baseline_pct"])


@pytest.mark.parametrize("target", [-20, -5, 0, 2.5, 8, 15])
@pytest.mark.parametrize("rpd", [12_000, 30_000, 55_000])
def test_required_volume_hits_the_target_margin(target, rpd):
    """At the required volume the modelled margin equals the target (unless clamped at zero)."""
    out = bm.breakeven_math(2000, 100e6, 105e6, rpd, 10_000, target)
    if out["required_discharges"] is None or out["required_discharges"] == 0:
        return
    a, d = out["assumptions"], out["required_discharges"]
    rev = a["other_revenue"] + d * a["revenue_per_discharge"]
    exp = a["fixed_costs"] + d * a["variable_cost_per_discharge"]
    assert math.isclose((rev - exp) / rev, target / 100, abs_tol=1e-9)


def test_higher_target_needs_more_volume():
    needed = [bm.breakeven_math(2000, 100e6, 105e6, 30_000, 10_000, t)["required_discharges"] for t in (-5, 0, 5, 10)]
    assert needed == sorted(needed) and len(set(needed)) == 4


def test_plan_from_report(store):
    ccn = store.df["ccn"].iloc[0]
    out = bm.breakeven_plan(store, ccn)
    assert out["status"] in {"met", "reachable", "above_capacity", "no_contribution"}
    assert out["inputs"]["revenue_per_discharge_basis"] == "report"
    assert out["source"]["report_id"]
    # Targeting the report's own margin gives back its own volume.
    own = out["baseline"]["operating_margin"] * 100
    again = bm.breakeven_plan(store, ccn, target_margin_pct=own)
    assert again["status"] == "met"
    assert math.isclose(again["required_discharges"], out["baseline"]["discharges"], rel_tol=1e-6)


def test_plan_assumptions_override_report(store):
    ccn = store.df["ccn"].iloc[0]
    out = bm.breakeven_plan(store, ccn, revenue_per_discharge=20_000, variable_cost_per_discharge=5_000,
                            fixed_costs=1e6, use_reported_capacity=False, available_bed_days=50_000, alos_days=5)
    assert out["assumptions"]["revenue_per_discharge"] == 20_000
    assert out["assumptions"]["fixed_costs"] == 1e6
    assert out["inputs"]["capacity_basis"] == "planning_input"
    assert out["capacity_discharges"] == 10_000


def test_api(store, monkeypatch):
    from hospital_ops_copilot.api import main

    monkeypatch.setattr(main, "get_store", lambda: store)
    client = TestClient(main.app)
    ccn = store.df["ccn"].iloc[0]
    ok = client.post(f"/hospitals/{ccn}/breakeven", json={"target_margin_pct": 2})
    assert ok.status_code == 200 and ok.json()["target_margin_pct"] == 2
    bad = client.post(f"/hospitals/{ccn}/breakeven", json={"target_margin_pct": 100})
    assert bad.status_code == 400 and "below 100%" in bad.json()["detail"]
