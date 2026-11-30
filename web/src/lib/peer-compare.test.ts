/** Peer sensitivity check on synthetic engine results: no fixture depends on a live hospital value. */
import { describe, expect, it } from "vitest";

import type { Benchmark, KpiRow, PeerDim, Status } from "./api";
import { comparePeerGroups, MIN_USABLE_PEERS, PRESETS, type PresetResult } from "./peer-compare";

const KPI = "synthetic_cost";

function row(over: Partial<KpiRow> = {}): KpiRow {
  return {
    kpi: KPI,
    label: "Synthetic cost per unit",
    category: "Cost",
    value: 100,
    value_fmt: "$100",
    peer_median: 100,
    peer_median_fmt: "$100",
    peer_p25: 80,
    peer_p75: 120,
    peer_range_fmt: "$80 to $120",
    percentile: 50,
    peers_with_data: 40,
    direction: "lower",
    status: "in line with peers",
    ...over,
  };
}

function bench(requested: PeerDim[], relaxed: string[], n: number, kpis: KpiRow[]): Benchmark {
  const active = requested.filter((d) => !relaxed.includes(d));
  return {
    hospital: { ccn: "000001", name: "Example Hospital", state: "ZZ", year: 2030, beds: 100, facility_type: "Example" },
    peer_group: { definition: active.map((d) => `${d} = x`).join(", "), n_hospitals: n, requested, relaxed_dimensions: relaxed },
    kpis,
    source: { dataset: "Synthetic", year: 2030, ccn: "000001", report_id: "R-1" },
  };
}

const [BASE, OWN, STATE] = PRESETS;
const ok = (preset: (typeof PRESETS)[number], relaxed: string[], n: number, r: KpiRow | null): PresetResult => ({
  preset,
  state: "ok",
  data: bench(preset.dims, relaxed, n, r ? [r] : []),
});

describe("comparePeerGroups", () => {
  it("unchanged conclusion: three cohorts, same status, no change flag", () => {
    const c = comparePeerGroups(KPI, [
      ok(BASE, [], 250, row()),
      ok(OWN, [], 180, row({ peers_with_data: 180 })),
      ok(STATE, [], 20, row({ peers_with_data: 20 })),
    ]);
    expect(c.cohorts).toHaveLength(3);
    expect(c.cohorts.map((x) => x.outcome)).toEqual(["comparable", "comparable", "comparable"]);
    expect(c.eligible.map((e) => e.status)).toEqual(["in line with peers", "in line with peers", "in line with peers"]);
    expect(c.statusChanged).toBe(false);
    expect(c.source?.report_id).toBe("R-1");
  });

  it("changed conclusion: a narrower cohort returns a different status", () => {
    const narrow = row({ peer_p25: 150, peer_p75: 200, peer_median: 170, peers_with_data: 18, status: "better than peers" });
    const c = comparePeerGroups(KPI, [ok(BASE, [], 250, row()), ok(OWN, [], 180, row()), ok(STATE, [], 18, narrow)]);
    expect(c.statusChanged).toBe(true);
    expect(new Set(c.eligible.map((e) => e.status))).toEqual(new Set<Status>(["in line with peers", "better than peers"]));
    const state = c.cohorts.find((x) => x.presets[0].preset.id === "state")!;
    expect(state.usablePeers).toBe(18);
    expect(state.nHospitals).toBe(18);
    expect(state.row?.status).toBe("better than peers");
  });

  it("fewer than ten usable records: figures withheld and excluded from the change check", () => {
    const thin = row({ peers_with_data: MIN_USABLE_PEERS - 1, status: "worse than peers" });
    const c = comparePeerGroups(KPI, [ok(BASE, [], 250, row()), ok(OWN, [], 180, row()), ok(STATE, [], 12, thin)]);
    const state = c.cohorts.find((x) => x.presets[0].preset.id === "state")!;
    expect(state.outcome).toBe("too-few-peers");
    expect(state.usablePeers).toBe(9);
    expect(state.nHospitals).toBe(12);
    expect(c.eligible).toHaveLength(2);
    expect(c.statusChanged).toBe(false);
  });

  it("exactly ten usable records is enough", () => {
    const c = comparePeerGroups(KPI, [ok(BASE, [], 10, row({ peers_with_data: 10 }))]);
    expect(c.cohorts[0].outcome).toBe("comparable");
  });

  it("coincident cohorts after relaxation fold into one result listing each preset", () => {
    const c = comparePeerGroups(KPI, [
      ok(BASE, [], 250, row()),
      ok(OWN, ["ownership"], 250, row()),
      ok(STATE, ["state"], 250, row({ status: "worse than peers" })),
    ]);
    expect(c.cohorts).toHaveLength(1);
    expect(c.cohorts[0].presets.map((p) => p.preset.id)).toEqual(["baseline", "ownership", "state"]);
    expect(c.cohorts[0].presets.map((p) => p.relaxed)).toEqual([[], ["ownership"], ["state"]]);
    // One distinct cohort can never report a change, even if a duplicate disagreed.
    expect(c.statusChanged).toBe(false);
  });

  it("folds by effective dimensions regardless of order", () => {
    const a = ok(STATE, ["state", "bed_band"], 300, row());
    const b: PresetResult = { preset: OWN, state: "ok", data: bench(["bed_band", "facility_type", "ownership"], ["ownership", "bed_band"], 300, [row()]) };
    const c = comparePeerGroups(KPI, [a, b]);
    expect(c.cohorts).toHaveLength(1);
    expect(c.cohorts[0].effectiveDims).toEqual(["facility_type"]);
  });

  it("missing hospital metric is distinct from a failed request", () => {
    const c = comparePeerGroups(KPI, [
      ok(BASE, [], 250, row({ value: null, value_fmt: "n/a", percentile: null, status: "insufficient data" })),
      ok(OWN, [], 180, null),
    ]);
    expect(c.cohorts.map((x) => x.outcome)).toEqual(["missing-value", "missing-kpi"]);
    expect(c.failed).toHaveLength(0);
    expect(c.statusChanged).toBe(false);
  });

  it("unavailable comparison: request errors are reported per preset", () => {
    const c = comparePeerGroups(KPI, [
      ok(BASE, [], 250, row()),
      { preset: OWN, state: "error", error: "Network error" },
      { preset: STATE, state: "pending" },
    ]);
    expect(c.cohorts).toHaveLength(1);
    expect(c.failed).toEqual([{ preset: OWN, error: "Network error" }]);
    expect(c.pending).toEqual([STATE]);
    expect(c.statusChanged).toBe(false);
  });

  it("statuses and peer counts come straight from the engine result", () => {
    const rows = [row({ status: "worse than peers", peers_with_data: 33 }), row({ status: "in line with peers", peers_with_data: 21 })];
    const c = comparePeerGroups(KPI, [ok(BASE, [], 40, rows[0]), ok(STATE, [], 25, rows[1])]);
    expect(c.cohorts.map((x) => [x.row, x.usablePeers, x.nHospitals])).toEqual([[rows[0], 33, 40], [rows[1], 21, 25]]);
    expect(c.statusChanged).toBe(true);
  });

  it("presets keep facility type and bed size as the baseline", () => {
    expect(PRESETS.map((p) => p.dims)).toEqual([
      ["facility_type", "bed_band"],
      ["facility_type", "bed_band", "ownership"],
      ["facility_type", "bed_band", "state"],
    ]);
  });
});
