"""Fiscal-period comparability guardrail: classification, pairwise checks, and no change for standard periods."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd
import pytest

from hospital_ops_copilot.analytics import benchmark as bm
from hospital_ops_copilot.analytics.periods import classify_period, compare_periods
from hospital_ops_copilot.analytics.store import DataStore

FIXTURES = Path(__file__).parent / "fixtures"
CASES = json.loads((FIXTURES / "period_cases.json").read_text())
GOLDEN = json.loads((FIXTURES / "period_standard_golden.json").read_text())
REAL_DATA = Path(__file__).parents[1] / "data" / "processed" / "hospital_kpis.parquet"


@pytest.mark.parametrize("case", CASES["periods"], ids=lambda c: c["id"])
def test_period_cases(case):
    got = classify_period(case["fy_begin"], case["fy_end"])
    want = case["expect"]
    assert got["status"] == want["status"]
    assert got["period_days"] == want["period_days"]
    assert [f["code"] for f in got["flags"]] == want["flags"]
    assert got["comparable"] == (want["status"] != "incompatible")
    if want["annualization_factor"] is None:
        assert got["annualization_factor"] is None
    else:
        assert got["annualization_factor"] == pytest.approx(want["annualization_factor"], rel=1e-12)
    assert (got["adjustment"] is not None) == (want["status"] == "adjusted")


def test_all_incompatible_fixtures_are_flagged():
    bad = [c for c in CASES["periods"] if c["id"].startswith("I")]
    assert len(bad) >= 20
    for c in bad:
        got = classify_period(c["fy_begin"], c["fy_end"])
        assert got["status"] == "incompatible" and not got["comparable"] and got["flags"], c["id"]
        assert got["label"] == "Nonstandard period, not comparable"


@pytest.mark.parametrize("case", CASES["pairs"], ids=lambda c: c["id"])
def test_pair_cases(case):
    got = compare_periods(classify_period(*case["a"]), classify_period(*case["b"]))
    assert got == case["expect"]


def _with_period(frame: pd.DataFrame, ccn: str, year: int, days: int) -> DataStore:
    df = frame.copy()
    i = df.index[(df["ccn"] == ccn) & (df["year"] == year)][0]
    df.loc[i, "fy_end"] = df.loc[i, "fy_begin"] + pd.Timedelta(days=days - 1)
    df.loc[i, "period_days"] = days
    df.loc[i, "full_year"] = days >= 300
    return DataStore(df)


def test_incompatible_report_withholds_annual_dollars(kpi_frame, sample_ccn):
    year = int(kpi_frame["year"].max())
    store = _with_period(kpi_frame, sample_ccn, year, 182)
    o = bm.opportunities(store, sample_ccn, year)
    assert o["period_check"]["status"] == "incompatible"
    assert o["total_recurring_cost_savings_usd"] is None
    assert "withheld" in o["period_note"]
    for item in o["opportunities"]:
        if item["impact_type"] in ("cost savings", "revenue upside"):
            assert item["annual_impact_usd"] is None and item["period_excluded"]
            assert item["annual_impact_fmt"] == "not annualized"
            assert "Not annualized: this report covers 182 days" in item["assumptions"]
    assert bm.profile(store, sample_ccn, year)["period"]["flags"][0]["code"] == "short_period"


def test_adjusted_report_is_annualized_with_a_note(kpi_frame, sample_ccn):
    year = int(kpi_frame["year"].max())
    store = _with_period(kpi_frame, sample_ccn, year, 364)
    o = bm.opportunities(store, sample_ccn, year)
    assert o["period_check"]["status"] == "adjusted"
    assert "365 / 364" in o["period_note"]
    assert o["total_recurring_cost_savings_usd"] is not None
    assert all(not x["period_excluded"] for x in o["opportunities"])


def test_trend_change_skips_incompatible_years(kpi_frame, sample_ccn):
    first = int(kpi_frame["year"].min())
    store = _with_period(kpi_frame, sample_ccn, first, 90)
    t = bm.trend(store, sample_ccn)
    assert t["period_excluded_years"] == [first]
    assert str(first) in t["period_note"]
    assert all(c["from_year"] != first for c in t["change"].values())
    assert [p["period_status"] for p in t["series"]][0] == "incompatible"
    clean = bm.trend(DataStore(kpi_frame), sample_ccn)
    assert clean["period_excluded_years"] == [] and clean["period_note"] is None


def test_benchmark_period_check_counts_peers(store, sample_ccn):
    b = bm.benchmark(store, sample_ccn)
    chk = b["period_check"]
    assert chk["comparisons"] == b["peer_group"]["n_hospitals"]
    assert chk["passed"] == chk["comparisons"] and chk["pass_rate_pct"] == 100.0  # synthetic data: all calendar years
    assert chk["subject"]["status"] == "standard"


def test_period_report(store):
    rep = bm.period_report(store)
    assert rep["reports"] == sum(rep["by_status"].values())
    assert rep["pass_rate_pct"] == 100.0 and rep["nonstandard_pct"] == 0.0


def test_api_exposes_period(monkeypatch, store, sample_ccn):
    from fastapi.testclient import TestClient

    from hospital_ops_copilot.api import main

    monkeypatch.setattr(main, "get_store", lambda: store)
    c = TestClient(main.app)
    p = c.get(f"/hospitals/{sample_ccn}").json()
    assert p["period"]["status"] == "standard" and p["period"]["period_days"] in (365, 366)
    assert "period_check" in c.get(f"/hospitals/{sample_ccn}/benchmark").json()


@pytest.fixture(scope="module")
def real_store():
    if not REAL_DATA.exists():
        pytest.skip("processed CMS data not present")
    return DataStore(pd.read_parquet(REAL_DATA))


@pytest.mark.parametrize("case", GOLDEN["cases"], ids=lambda c: f"{c['ccn']}-{c['year']}")
def test_standard_periods_reproduce_existing_results(real_store, case):
    ccn, year = case["ccn"], case["year"]
    o = bm.opportunities(real_store, ccn, year)
    assert o["period_check"]["status"] == "standard" and o["period_note"] is None
    assert {x["area"]: x["annual_impact_usd"] for x in o["opportunities"]} == case["opportunities"]
    assert {x["area"]: x["assumptions"] for x in o["opportunities"]} == case["opportunity_assumptions"]
    assert o["total_recurring_cost_savings_usd"] == case["total_recurring"]
    b = bm.benchmark(real_store, ccn, year)
    assert {x["kpi"]: [x["value"], x["peer_median"], x["percentile"]] for x in b["kpis"]} == case["benchmark"]
    assert b["peer_group"]["n_hospitals"] == case["peers"]
    t = bm.trend(real_store, ccn)
    assert [p["year"] for p in t["series"]] == case["trend_years"]
    if not t["period_excluded_years"]:
        assert t["change"] == case["trend_change"]
    else:  # a nonstandard year elsewhere in this hospital's history: the change must start or end elsewhere
        ends = {c["from_year"] for c in t["change"].values()} | {c["to_year"] for c in t["change"].values()}
        assert not ends & set(t["period_excluded_years"])


@pytest.mark.parametrize("missing", [None, float("nan"), pd.NaT, "", "NaT"])
def test_missing_dates_never_raise(missing):
    for got in (classify_period(missing, "2024-12-31"), classify_period("2024-01-01", missing)):
        assert got["status"] == "incompatible" and got["flags"][0]["code"] == "missing_dates"


@pytest.mark.parametrize("mode", ["missing", "reversed"])
def test_missing_and_reversed_dates_flow_through_every_analytic(kpi_frame, sample_ccn, mode):
    """No fiscal dates (NaT) or an end one day before the begin (0 days): every analytic still answers."""
    year = int(kpi_frame["year"].max())
    df = kpi_frame.copy()
    i = df.index[(df["ccn"] == sample_ccn) & (df["year"] == year)][0]
    if mode == "missing":
        df.loc[i, ["fy_begin", "fy_end"]] = pd.NaT
        df.loc[i, "period_days"] = float("nan")
    else:
        df.loc[i, "fy_end"] = df.loc[i, "fy_begin"] - pd.Timedelta(days=1)
        df.loc[i, "period_days"] = 0
    df.loc[i, "full_year"] = False
    store = DataStore(df)
    assert bm.profile(store, sample_ccn, year)["period"]["status"] == "incompatible"
    assert bm.benchmark(store, sample_ccn, year)["period_check"]["passed"] == 0
    o = bm.opportunities(store, sample_ccn, year)
    assert o["total_recurring_cost_savings_usd"] is None
    assert all("-day report" not in x["assumptions"] for x in o["opportunities"])  # no "0-day" or "365-day" guess
    assert year in bm.trend(store, sample_ccn)["period_excluded_years"]
    cap = bm.capacity_plan(store, sample_ccn, year, 5.0, use_reported_capacity=True)
    assert any("has no usable fiscal dates" in n for n in cap["notes"])
    assert cap["period"]["period_days"] is None if mode == "missing" else cap["period"]["period_days"] == 0
