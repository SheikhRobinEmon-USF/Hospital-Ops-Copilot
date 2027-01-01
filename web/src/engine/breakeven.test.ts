/**
 * Break-even volume: the browser engine must reproduce the same fixtures as the Python analytics
 * (tests/fixtures/breakeven_cases.json, tests/test_breakeven.py).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { breakevenMath, InvalidInputError, NotFoundError } from "./analytics";

interface Case {
  id: string;
  why: string;
  inputs: Record<string, number | null>;
  error?: "invalid" | "missing-data";
  expect?: Record<string, number | string | null>;
}

const cases: Case[] = JSON.parse(readFileSync(resolve(__dirname, "../../../tests/fixtures/breakeven_cases.json"), "utf8")).cases;

const run = (i: Case["inputs"]) =>
  breakevenMath(
    i.baseline_discharges, i.npr, i.opex, i.revenue_per_discharge, i.variable_cost_per_discharge,
    i.target_margin_pct, i.fixed_costs, i.capacity_discharges,
  );

const same = (a: number | null, b: number | string | null) =>
  b === null ? a === null : a !== null && Math.abs(a - (b as number)) <= Math.max(1e-9, Math.abs(b as number) * 1e-9);

describe("break-even volume: fixtures", () => {
  it("has 30 cases", () => expect(cases.length).toBe(30));

  for (const c of cases) {
    it(`${c.id}: ${c.why}`, () => {
      if (c.error) {
        expect(() => run(c.inputs)).toThrow(c.error === "invalid" ? InvalidInputError : NotFoundError);
        return;
      }
      const out = run(c.inputs);
      const x = c.expect!;
      expect(out.status).toBe(x.status);
      expect(same(out.required_discharges, x.required_discharges)).toBe(true);
      expect(same(out.gap_to_capacity, x.gap_to_capacity)).toBe(true);
      expect(same(out.contribution_at_target, x.contribution_at_target)).toBe(true);
      expect(same(out.baseline.operating_margin, x.baseline_margin)).toBe(true);
      expect(same(out.assumptions.fixed_costs, x.fixed_costs)).toBe(true);
      expect(same(out.assumptions.other_revenue, x.other_revenue)).toBe(true);
      expect(same(out.change_from_baseline_pct, x.change_from_baseline_pct)).toBe(true);
    });
  }
});
