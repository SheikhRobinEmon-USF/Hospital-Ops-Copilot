"""Peer benchmarking, opportunity sizing, trends, rankings, and what-if scenarios.

Everything here is deterministic arithmetic on CMS data. The LLM never computes numbers; it
calls these functions through tools and explains their output.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field

import numpy as np
import pandas as pd

from .kpis import KPI_BY_KEY, KPIS, format_usd, format_value, ordinal
from .periods import classify_period, peer_period_check
from .store import SOURCE_NAME, DataStore

PEER_DIMENSIONS = {
    "facility_type": "facility type",
    "bed_band": "bed size",
    "state": "state",
    "ownership": "ownership",
    "urban_rural": "urban/rural",
}
DEFAULT_PEER_DIMS = ("facility_type", "bed_band")
MIN_PEERS = 10
# When a peer group is too small, drop dimensions in this order until it has MIN_PEERS hospitals.
RELAX_ORDER = ("state", "ownership", "urban_rural", "bed_band")


class NotFoundError(LookupError):
    pass


class InvalidInputError(ValueError):
    """A request that cannot be computed, such as a what-if that removes all revenue."""


def _clean(v):
    if v is None:
        return None
    if isinstance(v, (np.floating, float)):
        return None if np.isnan(v) else float(v)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.bool_,)):
        return bool(v)
    if isinstance(v, pd.Timestamp):
        return v.date().isoformat()
    return v


def _row(store: DataStore, ccn: str, year: int | None) -> pd.Series:
    row = store.get(ccn, year)
    if row is None:
        hint = f" for {year}" if year else ""
        raise NotFoundError(f"No cost report found for CCN {ccn}{hint}. Available years: {store.years}")
    return row


def source_citation(row: pd.Series, fields: list[str] | None = None) -> dict:
    return {
        "dataset": SOURCE_NAME,
        "year": int(row["year"]),
        "ccn": row["ccn"],
        "report_id": row.get("report_id"),
        "fiscal_period": f"{_clean(row['fy_begin'])} to {_clean(row['fy_end'])}",
        "fields": fields or [],
    }


def report_period(row: pd.Series) -> dict:
    """Fiscal start, end, duration and comparability status of one report."""
    return classify_period(_clean(row["fy_begin"]), _clean(row["fy_end"]))


def profile(store: DataStore, ccn: str, year: int | None = None) -> dict:
    r = _row(store, ccn, year)
    kpis = {k.key: _clean(r[k.key]) for k in KPIS}
    return {
        "ccn": r["ccn"],
        "name": r["name"],
        "city": r["city"],
        "state": r["state"],
        "year": int(r["year"]),
        "fiscal_period": f"{_clean(r['fy_begin'])} to {_clean(r['fy_end'])}",
        "facility_type": r["facility_type_desc"],
        "provider_type": r["provider_type_desc"],
        "ownership": f"{r['ownership']} ({r['control_desc']})",
        "urban_rural": r["urban_rural"],
        "beds": _clean(r["beds"]),
        "bed_band": r["bed_band"],
        "full_year_report": bool(r["full_year"]),
        "period": report_period(r),
        "financials": {
            "net_patient_revenue": _clean(r["net_patient_revenue"]),
            "operating_expense": _clean(r["operating_expense"]),
            "net_income": _clean(r["net_income"]),
            "total_assets": _clean(r["total_assets"]),
            "fte": _clean(r["fte"]),
            "discharges": _clean(r["discharges"]),
            "adjusted_discharges": _clean(r["adj_discharges"]),
            "patient_days": _clean(r["total_days"]),
        },
        "kpis": kpis,
        "kpis_formatted": {k: format_value(k, v) for k, v in kpis.items()},
        "data_quality_flags": [f for f in str(r["dq_flags"]).split(",") if f],
        "source": source_citation(r, ["Net Patient Revenue", "Less Total Operating Expense", "Net Income"]),
    }


@dataclass
class PeerGroup:
    dims: dict[str, str]
    requested_dims: list[str]
    relaxed: list[str]
    frame: pd.DataFrame = field(repr=False)

    @property
    def n(self) -> int:
        return len(self.frame)

    def describe(self) -> str:
        parts = [f"{PEER_DIMENSIONS[d]} = {v}" for d, v in self.dims.items()]
        return ", ".join(parts) if parts else "all hospitals"


def peer_group(store: DataStore, row: pd.Series, dims: list[str] | tuple[str, ...] | None = None,
               min_peers: int = MIN_PEERS) -> PeerGroup:
    requested = [d for d in (dims or DEFAULT_PEER_DIMS) if d in PEER_DIMENSIONS]
    active = list(requested)
    year_df = store.df[(store.df["year"] == row["year"]) & store.df["full_year"] & (store.df["ccn"] != row["ccn"])]
    relaxed: list[str] = []
    while True:
        mask = pd.Series(True, index=year_df.index)
        for d in active:
            mask &= year_df[d] == row[d]
        frame = year_df[mask]
        if len(frame) >= min_peers or not active:
            break
        drop = next((d for d in RELAX_ORDER if d in active), active[-1])
        active.remove(drop)
        relaxed.append(drop)
    return PeerGroup({d: str(row[d]) for d in active}, requested, relaxed, frame)


def _status(kpi_key: str, value: float | None, p25: float | None, p75: float | None) -> str:
    if value is None or p25 is None or p75 is None:
        return "insufficient data"
    k = KPI_BY_KEY[kpi_key]
    if p25 <= value <= p75:
        return "in line with peers"
    above = value > p75
    if k.direction is None:
        return "above peer range" if above else "below peer range"
    good = above if k.direction == "higher" else not above
    return "better than peers" if good else "worse than peers"


def benchmark(store: DataStore, ccn: str, year: int | None = None, peer_dims: list[str] | None = None,
              kpis: list[str] | None = None) -> dict:
    r = _row(store, ccn, year)
    pg = peer_group(store, r, peer_dims)
    rows = []
    for key in kpis or [k.key for k in KPIS]:
        if key not in KPI_BY_KEY:
            continue
        k = KPI_BY_KEY[key]
        value = _clean(r[key])
        peers = pg.frame[key].dropna()
        if len(peers) >= 3:
            p25, med, p75 = (float(x) for x in np.percentile(peers, [25, 50, 75]))
            pct = float((peers < value).mean() * 100 + (peers == value).mean() * 50) if value is not None else None
        else:
            p25 = med = p75 = pct = None
        rows.append({
            "kpi": key,
            "label": k.label,
            "category": k.category,
            "value": value,
            "value_fmt": format_value(key, value),
            "peer_median": med,
            "peer_median_fmt": format_value(key, med),
            "peer_p25": p25,
            "peer_p75": p75,
            "peer_range_fmt": f"{format_value(key, p25)} to {format_value(key, p75)}",
            "percentile": None if pct is None else round(pct, 1),
            "peers_with_data": int(len(peers)),
            "direction": k.direction,
            "status": _status(key, value, p25, p75),
        })
    return {
        "hospital": {"ccn": r["ccn"], "name": r["name"], "state": r["state"], "year": int(r["year"]),
                     "beds": _clean(r["beds"]), "facility_type": r["facility_type_desc"]},
        "peer_group": {"definition": pg.describe(), "n_hospitals": pg.n, "requested": pg.requested_dims,
                       "relaxed_dimensions": pg.relaxed,
                       "note": "Peers are other hospitals with full-year reports in the same year."},
        "period_check": peer_period_check(
            report_period(r), [(_clean(b), _clean(e)) for b, e in zip(pg.frame["fy_begin"], pg.frame["fy_end"], strict=True)]),
        "kpis": rows,
        "source": source_citation(r, sorted({f for key in (kpis or [k.key for k in KPIS]) if key in KPI_BY_KEY
                                             for f in KPI_BY_KEY[key].fields})),
    }


@dataclass
class Opportunity:
    area: str
    kpi: str
    current: str
    target: str
    annual_impact_usd: float | None
    impact_type: str
    formula: str
    assumptions: str
    period_excluded: bool = False

    def to_dict(self) -> dict:
        d = asdict(self)
        d["annual_impact_fmt"] = (format_usd(self.annual_impact_usd) if self.annual_impact_usd is not None
                                  else "not annualized" if self.period_excluded else "n/a")
        return d


def opportunities(store: DataStore, ccn: str, year: int | None = None, peer_dims: list[str] | None = None,
                  target: str = "median", contract_premium: float = 0.25) -> dict:
    """Size the gap to a peer target (median or top quartile) in dollars, KPI by KPI."""
    r = _row(store, ccn, year)
    pg = peer_group(store, r, peer_dims)
    q = 50 if target == "median" else 25  # 25 -> top quartile for "lower is better" metrics

    def tgt(key: str, higher_better: bool = False) -> float | None:
        s = pg.frame[key].dropna()
        if len(s) < 3:
            return None
        return float(np.percentile(s, 100 - q if higher_better else q))

    rp = report_period(r)
    period = float(r["period_days"]) if r["period_days"] == r["period_days"] else 365.0
    # Guardrail: dollar figures are annualized only for comparable periods (standard, or a documented adjustment).
    annualize = 365.0 / period if rp["comparable"] else None
    excluded_note = (f" Not annualized: this report covers {rp['period_days']} days, so no annual dollar figure is shown."
                     if rp["period_days"] else " Not annualized: the report period is unknown.")

    def annual(amount: float) -> float | None:
        return None if annualize is None else amount * annualize

    def opp(area: str, kpi: str, current: str, target_: str, amount: float | None, impact_type: str,
            formula: str, assumptions: str) -> Opportunity:
        excluded = annualize is None
        return Opportunity(area, kpi, current, target_, None if excluded else amount, impact_type, formula,
                           assumptions + (excluded_note if excluded else ""), excluded)

    out: list[Opportunity] = []

    v, t = _clean(r["opex_per_adj_discharge"]), tgt("opex_per_adj_discharge")
    adj = _clean(r["adj_discharges"])
    if v and t and adj and v > t:
        out.append(opp(
            "Unit cost", "opex_per_adj_discharge", format_value("opex_per_adj_discharge", v),
            format_value("opex_per_adj_discharge", t), annual((v - t) * adj), "cost savings",
            "(current - target cost per adjusted discharge) x adjusted discharges",
            "Volume held constant. Some gap may reflect case mix, teaching, or service lines that peers lack."))

    v, t = _clean(r["fte_per_adj_occupied_bed"]), tgt("fte_per_adj_occupied_bed")
    fte, sal = _clean(r["fte"]), _clean(r["salaries"])
    if v and t and fte and sal and v > t:
        excess_fte = fte * (1 - t / v)
        out.append(opp(
            "Staffing productivity", "fte_per_adj_occupied_bed", format_value("fte_per_adj_occupied_bed", v),
            format_value("fte_per_adj_occupied_bed", t), annual(excess_fte * (sal / fte)), "cost savings",
            "FTEs above target x average salary per FTE (Total Salaries / FTEs)",
            f"About {excess_fte:,.0f} FTEs above target. Achieved over time through attrition and scheduling, "
            "not layoffs. Excludes benefits."))

    v, t = _clean(r["contract_labor_ratio"]), tgt("contract_labor_ratio")
    if v is not None and t is not None and sal and v > t:
        excess = (v - t) * sal
        out.append(opp(
            "Contract labor", "contract_labor_ratio", format_value("contract_labor_ratio", v),
            format_value("contract_labor_ratio", t), annual(excess * contract_premium), "cost savings",
            f"(current - target ratio) x salaries x {contract_premium:.0%} contract premium",
            f"Assumes converting excess contract labor to employed staff saves {contract_premium:.0%} of that spend."))

    v, t = _clean(r["days_in_ar"]), tgt("days_in_ar")
    npr = _clean(r["net_patient_revenue"])
    if v and t and npr and v > t:
        out.append(Opportunity(
            "Revenue cycle", "days_in_ar", format_value("days_in_ar", v), format_value("days_in_ar", t),
            (v - t) * npr / period, "one-time cash release",
            "(current - target days in A/R) x daily net patient revenue",
            "A one-time working capital improvement, not recurring profit."))

    v, t = _clean(r["alos"]), tgt("alos")
    ap_dis = _clean(r["ap_discharges"])
    if v and t and ap_dis and v > t:
        freed_days = (v - t) * ap_dis
        out.append(Opportunity(
            "Length of stay", "alos", format_value("alos", v), format_value("alos", t), None, "capacity",
            "(current - target ALOS) x discharges = bed days freed",
            (f"Frees about {freed_days * annualize:,.0f} bed days a year"
             f" (about {freed_days / period:,.1f} beds of daily capacity). " if annualize is not None
             else f"Frees about {freed_days:,.0f} bed days over this {period:,.0f}-day report"
             f" (about {freed_days / period:,.1f} beds of daily capacity). " if (rp["period_days"] or 0) > 0
             else f"Frees about {freed_days:,.0f} bed days over this report (its length is unknown). ")
            + "Not case-mix adjusted; value depends on whether freed beds are refilled."))

    v, t = _clean(r["npr_per_adj_discharge"]), tgt("npr_per_adj_discharge", higher_better=True)
    if v and t and adj and v < t:
        out.append(opp(
            "Revenue yield", "npr_per_adj_discharge", format_value("npr_per_adj_discharge", v),
            format_value("npr_per_adj_discharge", t), annual((t - v) * adj), "revenue upside",
            "(target - current net revenue per adjusted discharge) x adjusted discharges",
            "Largely driven by payer mix and contracts. Treat as an upper bound."))

    items = sorted((o.to_dict() for o in out), key=lambda d: -(d["annual_impact_usd"] or 0))
    # Staffing and contract labor gaps are components of the unit-cost gap, so they are not added to it.
    by_area = {o["area"]: o["annual_impact_usd"] or 0 for o in items}
    labor = by_area.get("Staffing productivity", 0) + by_area.get("Contract labor", 0)
    recurring = max(by_area.get("Unit cost", 0), labor) if annualize is not None else None
    if rp["status"] == "standard":
        period_note = None
    elif rp["comparable"]:
        period_note = f"{rp['label']}: {rp['flags'][0]['message']} {rp['adjustment']}"
    else:
        period_note = (f"{rp['label']}. " + " ".join(f["message"] for f in rp["flags"])
                       + " Annual dollar figures are withheld; the KPI gaps are still shown.")
    return {
        "hospital": {"ccn": r["ccn"], "name": r["name"], "year": int(r["year"])},
        "target": "peer median" if target == "median" else "peer top quartile",
        "peer_group": {"definition": pg.describe(), "n_hospitals": pg.n},
        "opportunities": items,
        "total_recurring_cost_savings_usd": recurring,
        "total_recurring_cost_savings_fmt": format_usd(recurring) if recurring is not None else "not annualized",
        "period_check": rp,
        "period_note": period_note,
        "total_note": "Recurring cost savings = the larger of the unit-cost gap and the labor gaps, because "
                      "labor gaps are part of unit cost. Cash release and revenue upside are reported separately.",
        "caveat": "Benchmarks show where to look, not what to cut. Validate each gap against case mix and "
                  "service mix before setting targets.",
        "source": source_citation(r, ["Less Total Operating Expense", "FTE - Employees on Payroll",
                                      "Total Salaries From Worksheet A", "Contract Labor: Direct Patient Care",
                                      "Accounts Receivable", "Net Patient Revenue"]),
    }


def trend(store: DataStore, ccn: str, kpis: list[str] | None = None, peer_dims: list[str] | None = None) -> dict:
    hist = store.history(ccn)
    if hist.empty:
        raise NotFoundError(f"No cost reports found for CCN {ccn}.")
    keys = [k for k in (kpis or ["operating_margin", "opex_per_adj_discharge", "npr_per_adj_discharge",
                                  "occupancy_rate", "alos", "fte_per_adj_occupied_bed"]) if k in KPI_BY_KEY]
    series = []
    for _, r in hist.iterrows():
        pg = peer_group(store, r, peer_dims)
        rp = report_period(r)
        point = {"year": int(r["year"]), "full_year_report": bool(r["full_year"]), "period_status": rp["status"],
                 "period_days": rp["period_days"]}
        for k in keys:
            point[k] = _clean(r[k])
            med = pg.frame[k].median()
            point[f"{k}_peer_median"] = _clean(med)
        series.append(point)
    changes = {}
    # Guardrail: the first-to-last change uses comparable reports only (standard or adjusted periods).
    comparable = [p for p in series if p["period_status"] != "incompatible"]
    excluded_years = [p["year"] for p in series if p["period_status"] == "incompatible"]
    first, last = (comparable[0], comparable[-1]) if comparable else (series[0], series[0])
    for k in keys:
        a, b = first.get(k), last.get(k)
        if a is not None and b is not None and first["year"] != last["year"]:
            unit = KPI_BY_KEY[k].unit
            delta = b - a
            changes[k] = {
                "from_year": first["year"], "to_year": last["year"], "from": a, "to": b, "change": delta,
                "change_fmt": (f"{delta * 100:+.1f} percentage points" if unit == "pct"
                               else f"{(delta / a * 100 if a else 0):+.1f}%"),
            }
    r0 = hist.iloc[-1]
    return {"hospital": {"ccn": r0["ccn"], "name": r0["name"]}, "kpis": keys, "series": series,
            "change": changes, "period_excluded_years": excluded_years,
            "period_note": (f"Change excludes {', '.join(map(str, excluded_years))}: the report period is not "
                            "comparable (shorter or longer than a year, or dates unreadable)."
                            if excluded_years else None),
            "source": source_citation(r0, sorted({f for k in keys for f in KPI_BY_KEY[k].fields}))}


def scenario(store: DataStore, ccn: str, year: int | None = None, volume_change_pct: float = 0.0,
             rate_change_pct: float = 0.0, opex_change_pct: float = 0.0, labor_cost_change_pct: float = 0.0,
             variable_cost_share: float = 0.35) -> dict:
    """Transparent what-if on the operating margin.

    revenue  = NPR x (1 + volume) x (1 + rate)
    expense  = OpEx + OpEx x variable_share x volume + salaries x labor_change + OpEx x opex_change
    """
    r = _row(store, ccn, year)
    npr, opex, sal = _clean(r["net_patient_revenue"]), _clean(r["operating_expense"]), _clean(r["salaries"]) or 0.0
    if not npr or not opex:
        raise NotFoundError("Net patient revenue or operating expense is missing for this report.")
    if volume_change_pct <= -100 or rate_change_pct <= -100:
        raise InvalidInputError("Volume and payment rate changes must be greater than -100%.")
    vol, rate, oc, lc = (x / 100.0 for x in (volume_change_pct, rate_change_pct, opex_change_pct, labor_cost_change_pct))
    new_rev = npr * (1 + vol) * (1 + rate)
    new_opex = opex + opex * variable_cost_share * vol + sal * lc + opex * oc
    base_margin = (npr - opex) / npr
    new_margin = (new_rev - new_opex) / new_rev
    return {
        "hospital": {"ccn": r["ccn"], "name": r["name"], "year": int(r["year"])},
        "inputs": {"volume_change_pct": volume_change_pct, "rate_change_pct": rate_change_pct,
                   "opex_change_pct": opex_change_pct, "labor_cost_change_pct": labor_cost_change_pct,
                   "variable_cost_share": variable_cost_share},
        "baseline": {"net_patient_revenue": npr, "operating_expense": opex, "operating_income": npr - opex,
                     "operating_margin": base_margin, "operating_margin_fmt": format_value("operating_margin", base_margin)},
        "scenario": {"net_patient_revenue": new_rev, "operating_expense": new_opex,
                     "operating_income": new_rev - new_opex, "operating_margin": new_margin,
                     "operating_margin_fmt": format_value("operating_margin", new_margin)},
        "delta": {"operating_income": (new_rev - new_opex) - (npr - opex),
                  "operating_income_fmt": format_usd((new_rev - new_opex) - (npr - opex)),
                  "operating_margin_pp": (new_margin - base_margin) * 100},
        "formula": "revenue = NPR x (1 + volume) x (1 + rate); expense = OpEx x (1 + variable_share x volume + "
                   "opex_change) + salaries x labor_change",
        "source": source_citation(r, ["Net Patient Revenue", "Less Total Operating Expense",
                                      "Total Salaries From Worksheet A"]),
    }


CAPACITY_FIELDS = [
    "Hospital Total Days (V + XVIII + XIX + Unknown) For Adults & Peds",
    "Hospital Total Discharges (V + XVIII + XIX + Unknown) For Adults & Peds",
    "Hospital Total Bed Days Available For Adults & Peds",
]
FINANCIAL_FIELDS = ["Net Patient Revenue", "Less Total Operating Expense", "Inpatient Total Charges", "Combined Outpatient + Inpatient Total Charges"]
# Requested days within this relative tolerance of capacity count as fitting (floating-point noise only).
_FIT_TOLERANCE = 1e-9


def _finite(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def _positive(x) -> bool:
    return _finite(x) and x > 0


def capacity_math(baseline_days: float | None, baseline_discharges: float | None, demand_growth_pct: float | None,
                  alos_days: float | None, available_bed_days: float | None, npr: float | None = None,
                  opex: float | None = None, inpatient_charges: float | None = None,
                  total_charges: float | None = None, variable_cost_share: float = 0.35) -> dict:
    """Annual inpatient demand capped by available bed-days (adults and pediatrics), then priced.

    requested discharges = baseline discharges x (1 + growth)
    requested days       = requested discharges x average stay   (baseline days x (1 + growth) at the reported stay)
    served days          = min(requested days, available bed-days)
    unserved days        = requested days - served days
    feasible discharges  = requested discharges x served days / requested days

    Only the feasible volume is priced: net patient revenue changes by the feasible discharge change x the
    inpatient share of charges, through the same arithmetic as ``scenario``.
    """
    if not (_positive(baseline_days) and _positive(baseline_discharges)):
        raise NotFoundError("This report has no adult and pediatric inpatient days or discharges, so capacity "
                            "cannot be planned.")
    if demand_growth_pct is None or not _finite(demand_growth_pct) or demand_growth_pct <= -100 or demand_growth_pct > 1000:
        raise InvalidInputError("Demand growth must be a number above -100% and at most 1000%.")
    if alos_days is not None and not (_positive(alos_days) and alos_days <= 365):
        raise InvalidInputError("Average length of stay must be above 0 and at most 365 days.")
    if available_bed_days is None:
        raise InvalidInputError("Enter the available bed-days capacity (a planning input), or choose the reported "
                                "bed days available.")
    if not _positive(available_bed_days):
        raise InvalidInputError("Available bed-days must be a number above 0.")
    if not (_finite(variable_cost_share) and 0 <= variable_cost_share <= 1):
        raise InvalidInputError("Variable cost share must be between 0 and 1.")

    base_alos = baseline_days / baseline_discharges
    stay = base_alos if alos_days is None else float(alos_days)
    growth = 100 + demand_growth_pct
    req_discharges = baseline_discharges * growth / 100
    req_days = baseline_days * growth / 100 if alos_days is None else req_discharges * stay
    cap = float(available_bed_days)
    binding = req_days > cap * (1 + _FIT_TOLERANCE)
    served = cap if binding else min(req_days, cap)
    unserved = req_days - served if binding else 0.0
    feasible_discharges = req_discharges * served / req_days if binding else req_discharges
    unserved_discharges = req_discharges - feasible_discharges
    feasible_change_pct = (feasible_discharges / baseline_discharges - 1) * 100

    financial, financial_note = None, None
    if not (_positive(npr) and _positive(opex)):
        financial_note = "Net patient revenue or operating expense is missing for this report, so the feasible volume is not priced."
    elif not (_positive(inpatient_charges) and _positive(total_charges) and inpatient_charges <= total_charges):
        financial_note = "Inpatient or total charges are missing for this report, so the inpatient revenue share is unknown and the feasible volume is not priced."
    else:
        share = inpatient_charges / total_charges
        npr_change_pct = feasible_change_pct * share
        vol = npr_change_pct / 100.0
        new_rev = npr * (1 + vol)
        new_opex = opex + opex * variable_cost_share * vol
        base_income, new_income = npr - opex, new_rev - new_opex
        base_margin, new_margin = base_income / npr, new_income / new_rev
        financial = {
            "inpatient_revenue_share": share,
            "npr_volume_change_pct": npr_change_pct,
            "variable_cost_share": variable_cost_share,
            "baseline": {"net_patient_revenue": npr, "operating_expense": opex, "operating_income": base_income,
                         "operating_margin": base_margin,
                         "operating_margin_fmt": format_value("operating_margin", base_margin)},
            "feasible": {"net_patient_revenue": new_rev, "operating_expense": new_opex, "operating_income": new_income,
                         "operating_margin": new_margin,
                         "operating_margin_fmt": format_value("operating_margin", new_margin)},
            "delta": {"operating_income": new_income - base_income,
                      "operating_income_fmt": format_usd(new_income - base_income),
                      "operating_margin_pp": (new_margin - base_margin) * 100},
        }

    return {
        "baseline": {"discharges": baseline_discharges, "patient_days": baseline_days, "alos": base_alos,
                     "utilization": baseline_days / cap},
        "requested": {"discharges": req_discharges, "patient_days": req_days, "utilization": req_days / cap},
        "feasible": {"discharges": feasible_discharges, "patient_days": served, "utilization": served / cap,
                     "volume_change_pct": feasible_change_pct},
        "unserved": {"patient_days": unserved, "discharges_equivalent": unserved_discharges,
                     "share_of_requested": unserved / req_days},
        "capacity_binding": binding,
        "stay_days": stay,
        "financial": financial,
        "financial_note": financial_note,
    }


def capacity_plan(store: DataStore, ccn: str, year: int | None = None, demand_growth_pct: float = 0.0,
                  alos_days: float | None = None, available_bed_days: float | None = None,
                  use_reported_capacity: bool = False, variable_cost_share: float = 0.35) -> dict:
    """Capacity-constrained annual volume plan for one hospital-year (adults and pediatrics, inpatient)."""
    r = _row(store, ccn, year)
    reported = _clean(r["ap_bed_days_available"])
    if use_reported_capacity:
        if not reported:
            raise NotFoundError("This report has no bed days available for adults and pediatrics. Enter a capacity "
                                "planning input instead.")
        cap, basis = reported, "reported"
    else:
        cap, basis = available_bed_days, "planning_input"
    out = capacity_math(_clean(r["ap_days"]), _clean(r["ap_discharges"]), demand_growth_pct, alos_days, cap,
                        _clean(r["net_patient_revenue"]), _clean(r["operating_expense"]),
                        _clean(r["inpatient_charges"]), _clean(r["total_charges"]), variable_cost_share)
    rp = report_period(r)
    period = rp["period_days"]
    notes = ["Annual planning arithmetic on reported totals: it does not forecast arrivals, set discharge timing or "
             "prescribe clinical staffing. Not adjusted for case mix, seasonality or daily peaks."]
    if basis == "reported":
        notes.append("Capacity uses the reported bed days available for adults and pediatrics (CMS Worksheet S-3). "
                     "It is a reported figure, not a verified count of staffed beds.")
    else:
        notes.append("Capacity is a planning input you supplied, not a reported figure.")
    if rp["status"] != "standard":
        covers = f"covers {period} days" if (period or 0) > 0 else "has no usable fiscal dates"
        notes.append(f"{rp['label']}: this report {covers}, not 12 calendar months; "
                     "all volumes and capacity are for the report's own period.")
    if out["financial"]:
        notes.append("Only the feasible volume is priced. Revenue changes by the feasible discharge change x the "
                     "inpatient share of charges; operating expense moves with volume at the variable cost share (the "
                     "What-if lever). Payment rates, labor and other levers stay at zero.")
    return {
        "hospital": {"ccn": r["ccn"], "name": r["name"], "year": int(r["year"])},
        "period": {"fiscal_period": f"{_clean(r['fy_begin'])} to {_clean(r['fy_end'])}", "period_days": period,
                   "full_year": bool(r["full_year"]), "status": rp["status"], "flags": rp["flags"]},
        "inputs": {"demand_growth_pct": demand_growth_pct, "alos_days": out["stay_days"],
                   "alos_basis": "report" if alos_days is None else "assumption",
                   "available_bed_days": cap, "capacity_basis": basis, "variable_cost_share": variable_cost_share},
        "reference": {"reported_bed_days_available": reported, "reported_beds": _clean(r["beds"])},
        **{k: out[k] for k in ("baseline", "requested", "feasible", "unserved", "capacity_binding", "financial",
                               "financial_note")},
        "formula": "requested days = discharges x (1 + growth) x average stay; served days = min(requested days, "
                   "available bed-days); feasible discharges = requested discharges x served / requested",
        "notes": notes,
        "source": source_citation(r, CAPACITY_FIELDS + FINANCIAL_FIELDS),
    }


def breakeven_math(baseline_discharges: float | None, npr: float | None, opex: float | None,
                   revenue_per_discharge: float | None, variable_cost_per_discharge: float | None,
                   target_margin_pct: float | None = 0.0, fixed_costs: float | None = None,
                   capacity_discharges: float | None = None) -> dict:
    """Inpatient discharges needed to reach a target operating margin, against capacity.

    Revenue and expense are split into a part that moves with discharges and a part that does not:

    revenue(D) = other revenue + D x revenue per discharge     other revenue = NPR - D0 x revenue per discharge
    expense(D) = fixed costs   + D x variable cost per discharge     fixed costs = OpEx - D0 x variable cost (default)

    Setting (revenue - expense) / revenue = m and solving for D:

    D = (fixed costs - other revenue x (1 - m)) / (revenue per discharge x (1 - m) - variable cost per discharge)

    The denominator is the contribution of one discharge at the target margin. When it is zero or negative, more
    volume cannot reach the target and no discharge count is returned.
    """
    if not _positive(baseline_discharges):
        raise NotFoundError("This report has no adult and pediatric discharges, so break-even volume cannot be computed.")
    if not (_positive(npr) and _positive(opex)):
        raise NotFoundError("Net patient revenue or operating expense is missing for this report.")
    if target_margin_pct is None or not _finite(target_margin_pct) or not -100 < target_margin_pct < 100:
        raise InvalidInputError("Target operating margin must be a number above -100% and below 100%.")
    if not (_finite(revenue_per_discharge) and revenue_per_discharge >= 0):
        raise InvalidInputError("Revenue per discharge must be a number of at least 0.")
    if not (_finite(variable_cost_per_discharge) and variable_cost_per_discharge >= 0):
        raise InvalidInputError("Variable cost per discharge must be a number of at least 0.")
    if fixed_costs is not None and not (_finite(fixed_costs) and fixed_costs >= 0):
        raise InvalidInputError("Fixed costs must be a number of at least 0.")
    if capacity_discharges is not None and not _positive(capacity_discharges):
        raise InvalidInputError("Capacity must be a number of discharges above 0.")

    d0 = float(baseline_discharges)
    m = target_margin_pct / 100.0
    other_revenue = npr - d0 * revenue_per_discharge
    fixed = opex - d0 * variable_cost_per_discharge if fixed_costs is None else float(fixed_costs)
    base_rev = other_revenue + d0 * revenue_per_discharge
    base_exp = fixed + d0 * variable_cost_per_discharge
    base_margin = (base_rev - base_exp) / base_rev if base_rev > 0 else None
    met = base_margin is not None and base_margin >= m
    contribution = revenue_per_discharge - variable_cost_per_discharge
    contribution_at_target = revenue_per_discharge * (1 - m) - variable_cost_per_discharge

    required = None
    if contribution_at_target > 0:
        required = max(0.0, (fixed - other_revenue * (1 - m)) / contribution_at_target)
    if required is not None:
        status = "met" if met else "reachable"
    else:
        status = "met" if met else "no_contribution"

    cap = float(capacity_discharges) if capacity_discharges is not None else None
    gap = required - cap if (required is not None and cap is not None) else None
    if status == "reachable" and gap is not None and gap > cap * _FIT_TOLERANCE:
        status = "above_capacity"
    return {
        "status": status,
        "target_margin_pct": target_margin_pct,
        "baseline": {"discharges": d0, "net_patient_revenue": base_rev, "operating_expense": base_exp,
                     "operating_margin": base_margin,
                     "operating_margin_fmt": format_value("operating_margin", base_margin)},
        "assumptions": {"revenue_per_discharge": revenue_per_discharge,
                        "variable_cost_per_discharge": variable_cost_per_discharge,
                        "fixed_costs": fixed, "other_revenue": other_revenue},
        "contribution_per_discharge": contribution,
        "contribution_at_target": contribution_at_target,
        "required_discharges": required,
        "change_from_baseline": None if required is None else required - d0,
        "change_from_baseline_pct": None if required is None else (required / d0 - 1) * 100,
        "capacity_discharges": cap,
        "gap_to_capacity": gap,
    }


BREAKEVEN_NOTES = {
    "met": "The report already meets the target margin at its reported volume.",
    "reachable": "The target is reachable within capacity at the assumed revenue and cost per discharge.",
    "above_capacity": "The required volume is more than the capacity allows at the assumed average stay.",
    "no_contribution": "At the target margin, a discharge does not add enough revenue to cover its variable cost, "
                       "so more volume cannot reach the target. Change the price, cost or target assumption.",
}


def breakeven_plan(store: DataStore, ccn: str, year: int | None = None, target_margin_pct: float = 0.0,
                   variable_cost_share: float = 0.35, revenue_per_discharge: float | None = None,
                   variable_cost_per_discharge: float | None = None, fixed_costs: float | None = None,
                   alos_days: float | None = None, available_bed_days: float | None = None,
                   use_reported_capacity: bool = True) -> dict:
    """Break-even (or target-margin) inpatient volume for one hospital-year, compared with bed capacity."""
    r = _row(store, ccn, year)
    npr, opex = _clean(r["net_patient_revenue"]), _clean(r["operating_expense"])
    d0, days = _clean(r["ap_discharges"]), _clean(r["ap_days"])
    ip, tot = _clean(r["inpatient_charges"]), _clean(r["total_charges"])
    if not (_finite(variable_cost_share) and 0 <= variable_cost_share <= 1):
        raise InvalidInputError("Variable cost share must be between 0 and 1.")
    if alos_days is not None and not (_positive(alos_days) and alos_days <= 365):
        raise InvalidInputError("Average length of stay must be above 0 and at most 365 days.")

    share = ip / tot if (_positive(ip) and _positive(tot) and ip <= tot) else None
    derived = _positive(d0) and _positive(npr) and _positive(opex) and share is not None
    if (revenue_per_discharge is None or variable_cost_per_discharge is None) and not derived:
        raise NotFoundError("This report is missing discharges, revenue, expense or charges, so revenue and cost per "
                            "discharge cannot be derived. Enter them as assumptions.")
    rpd_basis = "assumption" if revenue_per_discharge is not None else "report"
    vcd_basis = "assumption" if variable_cost_per_discharge is not None else "report"
    if revenue_per_discharge is None:
        revenue_per_discharge = npr * share / d0
    if variable_cost_per_discharge is None:
        variable_cost_per_discharge = variable_cost_share * opex * share / d0

    if use_reported_capacity:
        cap_days, cap_basis = _clean(r["ap_bed_days_available"]), "reported"
    else:
        cap_days, cap_basis = available_bed_days, "planning_input"
    if cap_days is not None and not _positive(cap_days):
        raise InvalidInputError("Available bed-days must be a number above 0.")
    stay = alos_days if alos_days is not None else (days / d0 if _positive(days) and _positive(d0) else None)
    cap_discharges = cap_days / stay if (cap_days and stay) else None

    out = breakeven_math(d0, npr, opex, revenue_per_discharge, variable_cost_per_discharge, target_margin_pct,
                         fixed_costs, cap_discharges)
    rp = report_period(r)
    notes = ["Contribution-margin arithmetic on one year's reported totals. Revenue and cost per discharge are "
             "averages, not the marginal economics of a specific service line, and there is no case-mix adjustment.",
             BREAKEVEN_NOTES[out["status"]]]
    if rpd_basis == "report" or vcd_basis == "report":
        notes.append(f"Per-discharge figures from the report use the inpatient share of charges ({share:.1%}) and, for "
                     f"variable cost, the What-if variable cost share ({variable_cost_share:.0%}). Everything else in "
                     "operating expense is treated as fixed.")
    if cap_discharges is None:
        notes.append("No capacity to compare with: the report has no bed days available or no average stay. Enter a "
                     "capacity planning input.")
    elif cap_basis == "reported":
        notes.append("Capacity is the reported bed days available for adults and pediatrics divided by the average "
                     "stay. It is a reported figure, not a verified count of staffed beds.")
    else:
        notes.append("Capacity is a planning input you supplied, divided by the average stay.")
    if rp["status"] != "standard":
        notes.append(f"{rp['label']}: this report does not cover 12 calendar months, so volumes are for the "
                     "report's own period.")
    return {
        "hospital": {"ccn": r["ccn"], "name": r["name"], "year": int(r["year"])},
        "period": {"fiscal_period": f"{_clean(r['fy_begin'])} to {_clean(r['fy_end'])}",
                   "period_days": rp["period_days"], "status": rp["status"]},
        "inputs": {"target_margin_pct": target_margin_pct, "variable_cost_share": variable_cost_share,
                   "revenue_per_discharge_basis": rpd_basis, "variable_cost_per_discharge_basis": vcd_basis,
                   "fixed_costs_basis": "assumption" if fixed_costs is not None else "report",
                   "alos_days": stay, "alos_basis": "assumption" if alos_days is not None else "report",
                   "available_bed_days": cap_days, "capacity_basis": cap_basis,
                   "inpatient_revenue_share": share},
        **out,
        "formula": "required discharges = (fixed costs - other revenue x (1 - target)) / (revenue per discharge x "
                   "(1 - target) - variable cost per discharge); capacity = available bed-days / average stay",
        "notes": notes,
        "source": source_citation(r, CAPACITY_FIELDS + FINANCIAL_FIELDS),
    }


def rank(store: DataStore, kpi: str, year: int | None = None, state: str | None = None,
         facility_type: str | None = None, min_beds: int = 0, top_n: int = 10, best_first: bool = True) -> dict:
    if kpi not in KPI_BY_KEY:
        raise NotFoundError(f"Unknown KPI '{kpi}'. Options: {', '.join(KPI_BY_KEY)}")
    k = KPI_BY_KEY[kpi]
    top_n = max(1, int(top_n))
    year = int(year or store.latest_year)
    where = ["year = ?", "full_year", f"{kpi} IS NOT NULL", "coalesce(beds, 0) >= ?"]
    params: list = [year, min_beds]
    if state:
        where.append("state = ?")
        params.append(state.upper())
    if facility_type:
        where.append("facility_type = ?")
        params.append(facility_type.upper())
    ascending = (k.direction == "lower") == best_first if k.direction else not best_first
    order = "ASC" if ascending else "DESC"
    q = (f"SELECT ccn, name, city, state, facility_type, beds, {kpi} AS value FROM hospital_year "
         f"WHERE {' AND '.join(where)} ORDER BY value {order}, ccn ASC LIMIT ?")
    df = store.sql(q, params + [int(top_n)])
    n = store.sql(f"SELECT count(*) AS n FROM hospital_year WHERE {' AND '.join(where)}", params)["n"].iloc[0]
    rows = df.to_dict("records")
    for i, row in enumerate(rows, 1):
        row["rank"] = i
        row["value_fmt"] = format_value(kpi, row["value"])
        row["beds"] = _clean(row["beds"])
    return {"kpi": kpi, "label": k.label, "year": year, "order": "best first" if best_first else "worst first",
            "filters": {"state": state, "facility_type": facility_type, "min_beds": min_beds},
            "hospitals_considered": int(n), "results": rows,
            "source": {"dataset": SOURCE_NAME, "year": year, "fields": list(k.fields)}}


def period_report(store: DataStore, year: int | None = None, peer_dims: list[str] | None = None) -> dict:
    """Corpus KPI: share of benchmark comparisons (each report vs its default peers) that pass the period check."""
    year = int(year or store.latest_year)
    frame = store.df[store.df["year"] == year]
    if frame.empty:
        raise NotFoundError(f"No cost reports for {year}. Available years: {store.years}")
    status = {"standard": 0, "adjusted": 0, "incompatible": 0}
    flags: dict[str, int] = {}
    comparisons = passed = 0
    reasons: dict[str, int] = {}
    for _, r in frame.iterrows():
        rp = report_period(r)
        status[rp["status"]] += 1
        for f in rp["flags"]:
            flags[f["code"]] = flags.get(f["code"], 0) + 1
        pg = peer_group(store, r, peer_dims)
        chk = peer_period_check(rp, [(_clean(b), _clean(e)) for b, e in
                                     zip(pg.frame["fy_begin"], pg.frame["fy_end"], strict=True)])
        comparisons += chk["comparisons"]
        passed += chk["passed"]
        for k, v in chk["failed_by_reason"].items():
            reasons[k] = reasons.get(k, 0) + v
    n = len(frame)
    return {
        "year": year, "reports": n, "by_status": status, "flags": dict(sorted(flags.items())),
        "nonstandard_pct": round((n - status["standard"]) / n * 100, 2),
        "benchmark_comparisons": comparisons, "passed": passed,
        "pass_rate_pct": round(passed / comparisons * 100, 2) if comparisons else None,
        "failed_by_reason": reasons,
        "definition": "Each report is compared with every hospital in its default peer group; a comparison passes "
                      "when both periods are comparable and their windows overlap for at least half the shorter one.",
    }


def insights(store: DataStore, ccn: str, year: int | None = None, peer_dims: list[str] | None = None) -> dict:
    """Proactive, deterministic highlights: biggest strengths, risks, and the top sized opportunity."""
    b = benchmark(store, ccn, year, peer_dims)
    o = opportunities(store, ccn, year, peer_dims)
    directional = [r for r in b["kpis"] if r["percentile"] is not None and r["direction"]]

    def goodness(r: dict) -> float:
        return r["percentile"] if r["direction"] == "higher" else 100 - r["percentile"]

    items = []
    for r in sorted((r for r in directional if r["status"] == "worse than peers"), key=goodness)[:3]:
        items.append({"kind": "risk", "kpi": r["kpi"], "title": f"{r['label']} trails peers",
                      "detail": f"{r['value_fmt']} vs peer median {r['peer_median_fmt']} ({ordinal(r['percentile'])} percentile).",
                      "ask": f"Why is our {r['label'].lower()} worse than peers, and what would closing the gap be worth?"})
    for r in sorted((r for r in directional if r["status"] == "better than peers"), key=goodness, reverse=True)[:2]:
        items.append({"kind": "strength", "kpi": r["kpi"], "title": f"{r['label']} leads peers",
                      "detail": f"{r['value_fmt']} vs peer median {r['peer_median_fmt']} ({ordinal(r['percentile'])} percentile).",
                      "ask": f"How has our {r['label'].lower()} trended over time?"})
    sized = [x for x in o["opportunities"] if x["annual_impact_usd"]]
    if sized:
        top = sized[0]
        items.insert(0, {"kind": "opportunity", "kpi": top["kpi"], "title": f"{top['area']}: {top['annual_impact_fmt']}",
                         "detail": f"{top['current']} vs target {top['target']} ({top['impact_type']}).",
                         "ask": "What are our biggest savings opportunities?"})
    return {"hospital": b["hospital"], "peer_group": b["peer_group"], "insights": items}
