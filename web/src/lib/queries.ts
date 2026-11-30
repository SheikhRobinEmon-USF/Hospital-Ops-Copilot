"use client";

import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";

import { api, API_URL } from "./api";
import { PRESETS, type PresetResult } from "./peer-compare";
import { useWorkspace } from "./workspace";

/** Data hooks bound to the current workspace selection. keepPreviousData avoids layout flashes on change. */

export function useProfile() {
  const { ccn, year } = useWorkspace();
  return useQuery({ queryKey: ["profile", ccn, year], queryFn: () => api.profile(ccn, year), placeholderData: keepPreviousData });
}

export function useBenchmark() {
  const { ccn, year, peerDims } = useWorkspace();
  return useQuery({
    queryKey: ["benchmark", ccn, year, peerDims],
    queryFn: () => api.benchmark(ccn, year, peerDims),
    placeholderData: keepPreviousData,
  });
}

/**
 * Peer sensitivity check: the three preset benchmarks for one hospital and year, loaded only while
 * the panel is open. Keys match useBenchmark (hospital, year, full peer-dimension array), so a preset
 * that equals the page's own peer group reuses its cached result. No placeholder data: a change of
 * hospital or year never shows the previous comparison.
 */
export function usePeerComparison(ccn: string, year: number | undefined, enabled: boolean): { results: PresetResult[]; retry: () => void } {
  const queries = useQueries({
    queries: PRESETS.map((p) => ({
      queryKey: ["benchmark", ccn, year, p.dims],
      queryFn: () => api.benchmark(ccn, year, p.dims),
      enabled,
      retry: 1,
    })),
  });
  const results = queries.map((q, i): PresetResult => {
    const preset = PRESETS[i];
    if (q.data) return { preset, state: "ok", data: q.data };
    if (q.isError) return { preset, state: "error", error: q.error instanceof Error ? q.error.message : String(q.error) };
    return { preset, state: "pending" };
  });
  return { results, retry: () => queries.forEach((q) => q.isError && q.refetch()) };
}

export function useInsights() {
  const { ccn, year, peerDims } = useWorkspace();
  return useQuery({
    queryKey: ["insights", ccn, year, peerDims],
    queryFn: () => api.insights(ccn, year, peerDims),
    placeholderData: keepPreviousData,
  });
}

export function useOpportunities(target: "median" | "top_quartile") {
  const { ccn, year, peerDims } = useWorkspace();
  return useQuery({
    queryKey: ["opportunities", ccn, year, peerDims, target],
    queryFn: () => api.opportunities(ccn, year, peerDims, target),
    placeholderData: keepPreviousData,
  });
}

export function useTrend(kpis: string[]) {
  const { ccn, peerDims } = useWorkspace();
  return useQuery({
    queryKey: ["trend", ccn, kpis, peerDims],
    queryFn: () => api.trend(ccn, kpis, peerDims),
    placeholderData: keepPreviousData,
  });
}

export function useKpiDefs() {
  return useQuery({ queryKey: ["kpis"], queryFn: api.kpis, staleTime: Infinity });
}

export function useHealth() {
  // A free hosted API sleeps when idle and takes up to a minute to wake: keep retrying instead of failing.
  const hosted = !/localhost|127\.0\.0\.1/.test(API_URL);
  return useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    staleTime: 30_000,
    retry: (count) => count < (hosted ? 40 : 1),
    retryDelay: 3000,
  });
}

export function useModels() {
  return useQuery({ queryKey: ["models"], queryFn: api.models, staleTime: 30_000, retry: 0 });
}
