/**
 * Port of src/hospital_ops_copilot/analytics/periods.py: the fiscal-period comparability guardrail.
 * Python is the source of truth; tests/fixtures/period_cases.json is checked by both languages.
 */

import { pyRound } from "./pyfmt";

export type PeriodStatus = "standard" | "adjusted" | "incompatible";
export interface PeriodFlag { code: string; message: string }
export interface PeriodCheck {
  fy_begin: string | null;
  fy_end: string | null;
  period_days: number | null;
  status: PeriodStatus;
  comparable: boolean;
  flags: PeriodFlag[];
  annualization_factor: number | null;
  adjustment: string | null;
  label: string;
}

const WEEK_BASED_DAYS = [364, 371];
const MIN_OVERLAP_SHARE = 0.5;
const FLAG_TEXT: Record<string, string> = {
  missing_dates: "The fiscal year begin or end date is missing or unreadable.",
  end_before_begin: "The fiscal year end date is before the begin date.",
  short_period: "The report covers {days} days, less than a full year.",
  long_period: "The report covers {days} days, more than a full year.",
  week_based_year: "A {days}-day 52/53-week fiscal year.",
  irregular_window: "A {days}-day window that does not run 12 calendar months.",
};
export const PAIR_REASONS = ["subject_incompatible", "peer_incompatible", "nonaligned_window"] as const;

const DAY = 86_400_000;

/** Days since the epoch for an ISO date, or null when it is not a real calendar date. */
function parse(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v).slice(0, 10));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const dt = new Date(t);
  if (y < 1 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return t / DAY;
}

function iso(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

/** Last day of a 12-calendar-month period starting on `b`. */
function twelveMonthsEnd(b: number): number {
  const dt = new Date(b * DAY);
  const y = dt.getUTCFullYear() + 1;
  const mo = dt.getUTCMonth();
  const monthLen = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return Date.UTC(y, mo, Math.min(dt.getUTCDate(), monthLen)) / DAY - 1;
}

export function periodLabel(p: { status: PeriodStatus }): string {
  if (p.status === "standard") return "Standard 12-month period";
  if (p.status === "adjusted") return "Nonstandard period, adjusted";
  return "Nonstandard period, not comparable";
}

export function classifyPeriod(fyBegin: unknown, fyEnd: unknown): PeriodCheck {
  const b = parse(fyBegin);
  const e = parse(fyEnd);
  const out: PeriodCheck = {
    fy_begin: b === null ? null : iso(b), fy_end: e === null ? null : iso(e), period_days: null,
    status: "incompatible", comparable: false, flags: [], annualization_factor: null, adjustment: null, label: "",
  };
  const flag = (code: string, days: number | null = null) =>
    out.flags.push({ code, message: FLAG_TEXT[code].replace("{days}", String(days)) });
  if (b === null || e === null) flag("missing_dates");
  else if (e < b) {
    out.period_days = e - b + 1;
    flag("end_before_begin");
  } else {
    const days = e - b + 1;
    out.period_days = days;
    if (e === twelveMonthsEnd(b)) out.status = "standard";
    else if (WEEK_BASED_DAYS.includes(days) || days === 365 || days === 366) {
      out.status = "adjusted";
      flag(WEEK_BASED_DAYS.includes(days) ? "week_based_year" : "irregular_window", days);
      out.adjustment = `Annual figures scaled by 365 / ${days} (documented in the methodology).`;
    } else flag(days < 365 ? "short_period" : "long_period", days);
    if (out.status !== "incompatible") {
      out.comparable = true;
      out.annualization_factor = 365.0 / days;
    }
  }
  out.label = periodLabel(out);
  return out;
}

export function comparePeriods(a: PeriodCheck, b: PeriodCheck) {
  const reasons: string[] = [];
  if (!a.comparable) reasons.push("subject_incompatible");
  if (!b.comparable) reasons.push("peer_incompatible");
  let overlap: number | null = null;
  if (a.comparable && b.comparable) {
    const [ab, ae, bb, be] = [a.fy_begin, a.fy_end, b.fy_begin, b.fy_end].map((x) => parse(x)!);
    overlap = Math.max(0, Math.min(ae, be) - Math.max(ab, bb) + 1);
    if (overlap < MIN_OVERLAP_SHARE * Math.min(a.period_days!, b.period_days!)) reasons.push("nonaligned_window");
  }
  return { compatible: reasons.length === 0, overlap_days: overlap, reasons };
}

export function peerPeriodCheck(subject: PeriodCheck, peers: [unknown, unknown][]) {
  const cache = new Map<string, ReturnType<typeof comparePeriods>>();
  const counts: Record<string, number> = Object.fromEntries(PAIR_REASONS.map((k) => [k, 0]));
  let passed = 0;
  for (const [b, e] of peers) {
    const key = `${b}|${e}`;
    let res = cache.get(key);
    if (!res) cache.set(key, (res = comparePeriods(subject, classifyPeriod(b, e))));
    if (res.compatible) passed++;
    for (const r of res.reasons) counts[r]++;
  }
  const n = peers.length;
  return {
    subject,
    comparisons: n,
    passed,
    pass_rate_pct: n ? pyRound((passed / n) * 100, 1) : null,
    failed_by_reason: Object.fromEntries(Object.entries(counts).filter(([, v]) => v)),
    note: "Benchmark KPIs are ratios, so peers stay in the group; this counts how many peer reports pass the period check against this report.",
  };
}
