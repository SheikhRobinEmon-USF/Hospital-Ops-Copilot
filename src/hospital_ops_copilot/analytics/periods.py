"""Fiscal-period comparability guardrail.

Cost reports cover the hospital's own fiscal year, and some cover far less or far more than a year
(new providers, changes of ownership, terminations). This module classifies each report period and
decides whether two reports can be compared on an annualized basis.

Status of one report period:
- standard: exactly 12 calendar months (fiscal year end = begin + 12 months - 1 day).
- adjusted: not 12 calendar months, but a documented adjustment applies: a 52/53-week fiscal year
  (364 or 371 days) or a 365/366-day window off the calendar-month grid. Annual figures are scaled
  by 365 / period days, the same factor used for every report.
- incompatible: missing or reversed dates, or any other length. Excluded from annualized comparisons.

Two reports are compatible when both are standard or adjusted and their windows overlap for at least
half of the shorter period (otherwise they mostly describe different months).
"""

from __future__ import annotations

import calendar
import re
from datetime import date, datetime, timedelta

STANDARD, ADJUSTED, INCOMPATIBLE = "standard", "adjusted", "incompatible"
WEEK_BASED_DAYS = (364, 371)
MIN_OVERLAP_SHARE = 0.5

FLAG_TEXT = {
    "missing_dates": "The fiscal year begin or end date is missing or unreadable.",
    "end_before_begin": "The fiscal year end date is before the begin date.",
    "short_period": "The report covers {days} days, less than a full year.",
    "long_period": "The report covers {days} days, more than a full year.",
    "week_based_year": "A {days}-day 52/53-week fiscal year.",
    "irregular_window": "A {days}-day window that does not run 12 calendar months.",
}
PAIR_TEXT = {
    "subject_incompatible": "This report's period is not comparable.",
    "peer_incompatible": "The other report's period is not comparable.",
    "nonaligned_window": "The two reporting windows overlap for less than half of the shorter period.",
}


def _parse(v) -> date | None:
    if v is None or v != v:  # None, NaN, or pandas NaT (NaT != NaT): a missing date
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    text = str(v)[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _twelve_months_end(b: date) -> date:
    """Last day of a 12-calendar-month period starting on b."""
    y = b.year + 1
    d = min(b.day, calendar.monthrange(y, b.month)[1])
    return date(y, b.month, d) - timedelta(days=1)


def classify_period(fy_begin, fy_end) -> dict:
    b, e = _parse(fy_begin), _parse(fy_end)
    out = {"fy_begin": b.isoformat() if b else None, "fy_end": e.isoformat() if e else None,
           "period_days": None, "status": INCOMPATIBLE, "comparable": False, "flags": [],
           "annualization_factor": None, "adjustment": None}

    def flag(code: str, days: int | None = None) -> None:
        out["flags"].append({"code": code, "message": FLAG_TEXT[code].format(days=days)})

    if b is None or e is None:
        flag("missing_dates")
    elif e < b:
        out["period_days"] = (e - b).days + 1
        flag("end_before_begin")
    else:
        days = (e - b).days + 1
        out["period_days"] = days
        if e == _twelve_months_end(b):
            out["status"] = STANDARD
        elif days in WEEK_BASED_DAYS or days in (365, 366):
            out["status"] = ADJUSTED
            flag("week_based_year" if days in WEEK_BASED_DAYS else "irregular_window", days)
            out["adjustment"] = f"Annual figures scaled by 365 / {days} (documented in the methodology)."
        else:
            flag("short_period" if days < 365 else "long_period", days)
        if out["status"] != INCOMPATIBLE:
            out["comparable"] = True
            out["annualization_factor"] = 365.0 / days
    out["label"] = period_label(out)
    return out


def period_label(p: dict) -> str:
    if p["status"] == STANDARD:
        return "Standard 12-month period"
    if p["status"] == ADJUSTED:
        return "Nonstandard period, adjusted"
    return "Nonstandard period, not comparable"


def compare_periods(a: dict, b: dict) -> dict:
    """Can report a (the subject) be compared with report b on an annualized basis?"""
    reasons = []
    if not a["comparable"]:
        reasons.append("subject_incompatible")
    if not b["comparable"]:
        reasons.append("peer_incompatible")
    overlap = None
    if a["comparable"] and b["comparable"]:
        ab, ae, bb, be = (_parse(x) for x in (a["fy_begin"], a["fy_end"], b["fy_begin"], b["fy_end"]))
        overlap = max(0, (min(ae, be) - max(ab, bb)).days + 1)
        if overlap < MIN_OVERLAP_SHARE * min(a["period_days"], b["period_days"]):
            reasons.append("nonaligned_window")
    return {"compatible": not reasons, "overlap_days": overlap, "reasons": reasons}


def peer_period_check(subject: dict, peers: list[tuple]) -> dict:
    """Pass rate of subject-vs-peer comparisons. peers: (fy_begin, fy_end) pairs."""
    cache: dict[tuple, dict] = {}
    counts = {k: 0 for k in PAIR_TEXT}
    passed = 0
    for key in peers:
        if key not in cache:
            cache[key] = compare_periods(subject, classify_period(*key))
        res = cache[key]
        passed += res["compatible"]
        for reason in res["reasons"]:
            counts[reason] += 1
    n = len(peers)
    return {
        "subject": subject,
        "comparisons": n,
        "passed": passed,
        "pass_rate_pct": round(passed / n * 100, 1) if n else None,
        "failed_by_reason": {k: v for k, v in counts.items() if v},
        "note": ("Benchmark KPIs are ratios, so peers stay in the group; this counts how many peer reports "
                 "pass the period check against this report."),
    }
