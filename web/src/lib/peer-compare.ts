/**
 * Peer sensitivity check: does a benchmark conclusion for one KPI change with the peer definition?
 *
 * This module only arranges results the existing benchmark engine already returned (Python API or
 * the in-browser port). It never computes medians, percentiles or statuses itself.
 */

import type { Benchmark, KpiRow, PeerDim, Status } from "./api";

/** A comparison is shown only when at least this many peers have a usable value for the KPI. */
export const MIN_USABLE_PEERS = 10;

export interface Preset {
  id: "baseline" | "ownership" | "state";
  label: string;
  dims: PeerDim[];
}

const BASE: PeerDim[] = ["facility_type", "bed_band"];

export const PRESETS: readonly Preset[] = [
  { id: "baseline", label: "National: facility type + bed size", dims: BASE },
  { id: "ownership", label: "Add ownership", dims: [...BASE, "ownership"] },
  { id: "state", label: "Add state", dims: [...BASE, "state"] },
];

export type PresetResult =
  | { preset: Preset; state: "pending" }
  | { preset: Preset; state: "error"; error: string }
  | { preset: Preset; state: "ok"; data: Benchmark };

/**
 * comparable:     value, median, IQR and status are shown.
 * too-few-peers:  fewer than MIN_USABLE_PEERS peers report the KPI; figures are withheld.
 * missing-value:  this hospital's report has no value for the KPI.
 * missing-kpi:    the engine returned no row for the KPI.
 */
export type Outcome = "comparable" | "too-few-peers" | "missing-value" | "missing-kpi";

export interface Cohort {
  /** Effective dimensions after relaxation, sorted: presets with the same key share one peer set. */
  key: string;
  effectiveDims: string[];
  definition: string;
  nHospitals: number;
  presets: { preset: Preset; requested: string[]; relaxed: string[] }[];
  row: KpiRow | null;
  usablePeers: number;
  outcome: Outcome;
}

export interface Comparison {
  cohorts: Cohort[];
  failed: { preset: Preset; error: string }[];
  pending: Preset[];
  /** Statuses of comparable cohorts, in preset order. */
  eligible: { cohort: Cohort; status: Status }[];
  /** True only when two distinct comparable cohorts return different statuses. */
  statusChanged: boolean;
  /** Source of the hospital's cost report (identical for every preset). */
  source: Benchmark["source"] | null;
}

export function effectiveDims(requested: string[], relaxed: string[]): string[] {
  return requested.filter((d) => !relaxed.includes(d));
}

function outcomeOf(row: KpiRow | null): Outcome {
  if (!row) return "missing-kpi";
  if (row.value === null) return "missing-value";
  if (row.peers_with_data < MIN_USABLE_PEERS || row.status === "insufficient data") return "too-few-peers";
  return "comparable";
}

export function comparePeerGroups(kpi: string, results: PresetResult[]): Comparison {
  const cohorts: Cohort[] = [];
  const failed: Comparison["failed"] = [];
  const pending: Preset[] = [];
  let source: Comparison["source"] = null;

  for (const r of results) {
    if (r.state === "pending") {
      pending.push(r.preset);
      continue;
    }
    if (r.state === "error") {
      failed.push({ preset: r.preset, error: r.error });
      continue;
    }
    const pg = r.data.peer_group;
    const requested = pg.requested ?? r.preset.dims;
    const relaxed = pg.relaxed_dimensions ?? [];
    const dims = effectiveDims(requested, relaxed);
    const key = [...dims].sort().join("|");
    source ??= r.data.source;
    const existing = cohorts.find((c) => c.key === key);
    if (existing) {
      existing.presets.push({ preset: r.preset, requested, relaxed });
      continue;
    }
    const row = r.data.kpis.find((k) => k.kpi === kpi) ?? null;
    cohorts.push({
      key,
      effectiveDims: dims,
      definition: pg.definition,
      nHospitals: pg.n_hospitals,
      presets: [{ preset: r.preset, requested, relaxed }],
      row,
      usablePeers: row?.peers_with_data ?? 0,
      outcome: outcomeOf(row),
    });
  }

  const eligible = cohorts.filter((c) => c.outcome === "comparable").map((c) => ({ cohort: c, status: c.row!.status }));
  const statusChanged = new Set(eligible.map((e) => e.status)).size >= 2;
  return { cohorts, failed, pending, eligible, statusChanged, source };
}
