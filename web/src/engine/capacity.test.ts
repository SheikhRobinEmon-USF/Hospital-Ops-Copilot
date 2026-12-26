/**
 * Capacity-constrained volume planning: the browser engine must reproduce the same hand-checked
 * fixtures as the Python analytics (tests/fixtures/capacity_cases.json, tests/test_capacity.py).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { capacityMath, InvalidInputError, NotFoundError } from "./analytics";

interface Case {
  id: string;
  why: string;
  inputs: Record<string, number | null>;
  error?: "invalid" | "missing-data";
  expect?: {
    requested_days: number;
    served_days: number;
    unserved_days: number;
    feasible_discharges: number;
    unserved_discharges: number;
    utilization: number;
    capacity_binding: boolean;
    feasible_volume_change_pct: number;
    financial?: { net_patient_revenue: number; operating_expense: number; operating_income: number; operating_income_delta: number } | null;
    financial_note_contains?: string;
  };
}

const cases: Case[] = JSON.parse(readFileSync(resolve(__dirname, "../../../tests/fixtures/capacity_cases.json"), "utf8")).cases;

const run = (i: Case["inputs"]) =>
  capacityMath(
    i.baseline_days, i.baseline_discharges, i.demand_growth_pct, i.alos_days, i.available_bed_days,
    i.npr, i.opex, i.inpatient_charges, i.total_charges, i.variable_cost_share ?? 0.35,
  );

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-9);

describe("capacity planning: hand-checked fixtures", () => {
  it("has at least 20 cases", () => expect(cases.length).toBeGreaterThanOrEqual(20));

  for (const c of cases) {
    it(`${c.id}: ${c.why}`, () => {
      if (c.error) {
        expect(() => run(c.inputs)).toThrow(c.error === "invalid" ? InvalidInputError : NotFoundError);
        return;
      }
      const out = run(c.inputs);
      const x = c.expect!;
      expect(close(out.requested.patient_days, x.requested_days)).toBe(true);
      expect(close(out.feasible.patient_days, x.served_days)).toBe(true);
      expect(close(out.unserved.patient_days, x.unserved_days)).toBe(true);
      expect(close(out.feasible.discharges, x.feasible_discharges)).toBe(true);
      expect(close(out.unserved.discharges_equivalent, x.unserved_discharges)).toBe(true);
      expect(close(out.feasible.utilization, x.utilization)).toBe(true);
      expect(out.capacity_binding).toBe(x.capacity_binding);
      expect(close(out.feasible.volume_change_pct, x.feasible_volume_change_pct)).toBe(true);
      if ("financial" in x) {
        if (x.financial === null) {
          expect(out.financial).toBeNull();
          expect(out.financial_note).toContain(x.financial_note_contains);
        } else {
          const f = out.financial!;
          expect(close(f.feasible.net_patient_revenue, x.financial!.net_patient_revenue)).toBe(true);
          expect(close(f.feasible.operating_expense, x.financial!.operating_expense)).toBe(true);
          expect(close(f.feasible.operating_income, x.financial!.operating_income)).toBe(true);
          expect(close(f.delta.operating_income, x.financial!.operating_income_delta)).toBe(true);
        }
      }
    });
  }

  it("never serves more than capacity, and a tighter cap never reduces unmet demand", () => {
    for (const growth of [-50, -5, 0, 0.1, 3.3, 10, 25, 80]) {
      for (const stay of [null, 2.5, 4.7, 9]) {
        let prev = -1;
        for (const cap of [60000, 40000, 30000, 20000, 12345.6, 5000, 1]) {
          const out = capacityMath(25000, 5000, growth, stay, cap);
          expect(out.feasible.patient_days).toBeLessThanOrEqual(cap);
          expect(out.unserved.patient_days).toBeGreaterThanOrEqual(prev);
          prev = out.unserved.patient_days;
        }
      }
    }
  });
});
