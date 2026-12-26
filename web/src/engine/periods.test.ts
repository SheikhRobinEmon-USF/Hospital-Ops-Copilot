/**
 * Fiscal-period guardrail: the browser engine must classify the same hand-checked fixtures as Python
 * (tests/fixtures/period_cases.json, tests/test_periods.py).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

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
