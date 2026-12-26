/**
 * Fiscal-period guardrail: the browser engine must classify the same hand-checked fixtures as Python
 * (tests/fixtures/period_cases.json, tests/test_periods.py).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import * as A from "./analytics";
import { decode } from "./data";
import { classifyPeriod, comparePeriods } from "./periods";

interface PeriodCase {
  id: string;
  why: string;
  fy_begin: string | null;
  fy_end: string | null;
  expect: { status: string; period_days: number | null; flags: string[]; annualization_factor: number | null };
}
interface PairCase {
  id: string;
  why: string;
  a: [string, string];
  b: [string, string];
  expect: { compatible: boolean; overlap_days: number | null; reasons: string[] };
}

const fixtures = JSON.parse(readFileSync(resolve(__dirname, "../../../tests/fixtures/period_cases.json"), "utf8")) as {
  periods: PeriodCase[];
  pairs: PairCase[];
};

describe("fiscal-period guardrail fixtures", () => {
  it("has at least 20 deliberately incompatible periods, all flagged", () => {
    const bad = fixtures.periods.filter((c) => c.id.startsWith("I"));
    expect(bad.length).toBeGreaterThanOrEqual(20);
    for (const c of bad) {
      const got = classifyPeriod(c.fy_begin, c.fy_end);
      expect(got.status, c.id).toBe("incompatible");
      expect(got.comparable, c.id).toBe(false);
      expect(got.flags.length, c.id).toBeGreaterThan(0);
    }
  });

  it.each(fixtures.periods)("$id: $why", (c) => {
    const got = classifyPeriod(c.fy_begin, c.fy_end);
    expect(got.status).toBe(c.expect.status);
    expect(got.period_days).toBe(c.expect.period_days);
    expect(got.flags.map((f) => f.code)).toEqual(c.expect.flags);
    expect(got.comparable).toBe(c.expect.status !== "incompatible");
    if (c.expect.annualization_factor === null) expect(got.annualization_factor).toBeNull();
    else expect(got.annualization_factor).toBeCloseTo(c.expect.annualization_factor, 12);
    expect(got.adjustment !== null).toBe(c.expect.status === "adjusted");
  });

  it.each(fixtures.pairs)("$id: $why", (c) => {
    expect(comparePeriods(classifyPeriod(...c.a), classifyPeriod(...c.b))).toEqual(c.expect);
  });
});

describe("missing and reversed dates", () => {
  it.each([null, undefined, "", "NaT", "2024-13-01"])("never throws on %s", (missing) => {
    for (const got of [classifyPeriod(missing, "2024-12-31"), classifyPeriod("2024-01-01", missing)]) {
      expect(got.status).toBe("incompatible");
      expect(got.flags[0].code).toBe("missing_dates");
    }
  });

  const dataDir = resolve(__dirname, "../../public/data");
  const ready = existsSync(resolve(dataDir, "hospitals.json"));
  const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));

  it.skipIf(!ready).each(["missing", "reversed"])("every analytic still answers when dates are %s", (mode) => {
    const ds = decode(read(resolve(dataDir, "hospitals.json")), read(resolve(dataDir, "kpis.json")));
    const r = ds.byCcn.get("330013")!.find((x) => x.year === 2024)!;
    if (mode === "missing") Object.assign(r, { fy_begin: "", fy_end: "", period_days: null, full_year: false });
    else Object.assign(r, { fy_end: "2023-12-31", period_days: 0, full_year: false });
    expect(A.profile(ds, "330013", 2024).period.status).toBe("incompatible");
    expect(A.benchmark(ds, "330013", 2024).period_check.passed).toBe(0);
    const o = A.opportunities(ds, "330013", 2024);
    expect(o.total_recurring_cost_savings_usd).toBeNull();
    for (const x of o.opportunities) expect(x.assumptions).not.toMatch(/-day report/);
    expect(A.trend(ds, "330013").period_excluded_years).toContain(2024);
    const cap = A.capacityPlan(ds, "330013", 2024, 5, null, null, true, 0.35);
    expect(cap.notes.some((n) => n.includes("has no usable fiscal dates"))).toBe(true);
  });
});
