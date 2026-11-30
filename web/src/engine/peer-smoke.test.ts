/**
 * Public data smoke test for the peer sensitivity check: the documented example reproduces from the
 * shipped CMS export through the same engine and comparison code the demo uses.
 * Example: Albany Medical Center Hospital (CCN 330013), 2024 cost report, operating expense per
 * adjusted discharge. Requires `npm run data` (skipped otherwise, like the parity suite).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import type { Benchmark } from "@/lib/api";
import { comparePeerGroups, PRESETS } from "@/lib/peer-compare";

import * as A from "./analytics";
import { decode, type Dataset } from "./data";

const dataDir = resolve(__dirname, "../../public/data");
const ready = existsSync(resolve(dataDir, "hospitals.json"));
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));

describe.skipIf(!ready)("peer sensitivity smoke test (shipped CMS data)", () => {
  let ds: Dataset;
  beforeAll(() => {
    ds = decode(read(resolve(dataDir, "hospitals.json")), read(resolve(dataDir, "kpis.json")));
  });

  it("reproduces the Albany 2024 example and flags the status change", () => {
    const kpi = "opex_per_adj_discharge";
    const results = PRESETS.map((preset) => ({
      preset,
      state: "ok" as const,
      data: A.benchmark(ds, "330013", 2024, preset.dims) as Benchmark,
    }));
    const c = comparePeerGroups(kpi, results);
    expect(results[0].data.hospital.name).toBe("ALBANY MEDICAL CENTER HOSPITAL");
    expect(c.source?.report_id).toBe("811021");

    const byPreset = Object.fromEntries(c.cohorts.map((x) => [x.presets[0].preset.id, x]));
    expect(byPreset.baseline.row?.value_fmt).toBe("$25,654");
    expect(byPreset.baseline.definition).toBe("facility type = STH, bed size = 500+ beds");
    expect(byPreset.baseline.usablePeers).toBe(257);
    expect(byPreset.baseline.row?.status).toBe("in line with peers");

    expect(byPreset.state.definition).toBe("facility type = STH, bed size = 500+ beds, state = NY");
    expect(byPreset.state.presets[0].relaxed).toEqual([]);
    expect(byPreset.state.usablePeers).toBe(18);
    expect(byPreset.state.row?.status).toBe("better than peers");
    expect(byPreset.state.row!.value!).toBeLessThan(byPreset.state.row!.peer_p25!);

    expect(c.statusChanged).toBe(true);
  });
});
