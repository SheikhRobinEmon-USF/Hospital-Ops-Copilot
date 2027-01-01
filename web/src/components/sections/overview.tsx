"use client";

import { AlertTriangle, Info } from "lucide-react";

import { Sparkline } from "@/components/charts/sparkline";
import { PeriodBadge, PeriodNotice } from "@/components/sections/period";
import { Button, Card, CardHeader, ErrorState, Figure, Pill, Skeleton, StatusBadge } from "@/components/ui/primitives";
import { Tooltip } from "@/components/ui/tooltip";
import type { Insight, KpiDef, KpiRow } from "@/lib/api";
import { useBenchmark, useInsights, useKpiDefs, useProfile, useTrend } from "@/lib/queries";
import { cn, formatKpi, usd } from "@/lib/utils";
import { HEADLINE_KPIS } from "@/lib/prefetch";
import { useWorkspace } from "@/lib/workspace";
import { displayName } from "@/engine/names";

export const HEADLINE = HEADLINE_KPIS;

export function HospitalHeader() {
  const { data: p, isPending } = useProfile();
  const bm = useBenchmark();
  if (isPending || !p) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-9 w-96 max-w-full md:h-10" />
        <Skeleton className="h-6 w-[36rem] max-w-full" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>CCN {p.ccn}</span>·<span>Cost report {p.year}</span>·
        {p.period ? <PeriodBadge period={p.period} /> : <span>{p.fiscal_period.replace(" to ", " → ")}</span>}
      </div>
      <h1 className="text-balance text-3xl font-semibold tracking-tight md:text-4xl">{displayName(p.name)}</h1>
      <div className="flex flex-wrap gap-1.5">
        <Pill>{p.city}, {p.state}</Pill>
        <Pill>{p.facility_type}</Pill>
        <Pill>{p.beds ?? "?"} beds</Pill>
        <Pill>{p.ownership.split(" (")[0]}</Pill>
        <Tooltip content="Medicare's urban/rural indicator from the cost report. Some city hospitals reclassify as rural for payment purposes.">
          <span><Pill>{p.urban_rural}</Pill></span>
        </Tooltip>
        {bm.data && (
          <Pill className="bg-[var(--accent)]/10 text-[var(--accent)] ring-[var(--accent)]/25">
            {bm.data.peer_group.n_hospitals} peers: {bm.data.peer_group.definition}
          </Pill>
        )}
      </div>
      {p.period && p.period.status === "incompatible" && (
        <PeriodNotice>
          {p.period.flags.map((f) => f.message).join(" ")} This report is excluded from annualized comparisons: dollar opportunities are not annualized and trend changes skip it. Ratio KPIs are still benchmarked.
        </PeriodNotice>
      )}
      {p.data_quality_flags.length > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-3.5" /> Data quality flags: {p.data_quality_flags.join(", ")}. Flagged values are excluded as implausible.
        </p>
      )}
    </div>
  );
}

export function KpiCard({ row, def, spark, peerSpark }: { row: KpiRow; def?: KpiDef; spark?: (number | null)[]; peerSpark?: (number | null)[] }) {
  const unit = def?.unit ?? "ratio";
  const diff = row.value !== null && row.peer_median !== null ? row.value - row.peer_median : null;
  const good = diff === null || row.direction === null ? null : row.direction === "higher" ? diff >= 0 : diff <= 0;
  const diffText =
    diff === null ? "" : unit === "pct" ? `${diff >= 0 ? "+" : ""}${(diff * 100).toFixed(1)} pts` : `${diff >= 0 ? "+" : "-"}${formatKpi(unit, Math.abs(diff))}`;
  return (
    <div>
      <Card className="group h-full min-h-[130px] p-4 sm:min-h-[146px]">
        <div className="flex items-start justify-between gap-2">
          <Tooltip content={<><p className="font-medium">{row.label}</p><p className="mt-1 text-muted">{def?.description}</p><p className="mt-1.5 font-mono text-[10px] text-muted">{def?.formula}</p></>}>
            <p className="line-clamp-2 flex cursor-help items-center gap-1 text-xs font-medium text-muted">
              {row.label} <Info className="size-3 opacity-0 transition group-hover:opacity-100" />
            </p>
          </Tooltip>
          <StatusBadge status={row.status} />
        </div>
        <div className="mt-3 flex items-end justify-between gap-2">
          <div>
            <Figure value={row.value} format={(v) => formatKpi(unit, v)} className="text-2xl font-semibold tracking-tight" />
            <p className="mt-1 text-xs text-muted">
              <span className={cn("font-medium", good === null ? "" : good ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>{diffText}</span>
              {diffText && " vs median "}
              <span className="tabular">{row.peer_median_fmt}</span>
            </p>
          </div>
          {spark && <Sparkline values={spark} peer={peerSpark} width={96} height={34} />}
        </div>
      </Card>
    </div>
  );
}

const KIND = {
  risk: { label: "Risk", dot: "bg-rose-500" },
  strength: { label: "Strength", dot: "bg-emerald-500" },
  opportunity: { label: "Opportunity", dot: "bg-[var(--accent)]" },
} as const;

function InsightRow({ insight }: { insight: Insight }) {
  const { askCopilot } = useWorkspace();
  const kind = KIND[insight.kind];
  return (
    <li className="flex items-start gap-3 px-5 py-3">
      <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", kind.dot)} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="sr-only">{kind.label}: </span>
          <span className="font-medium">{insight.title}</span>
        </p>
        <p className="mt-0.5 text-xs text-muted">{insight.detail}</p>
      </div>
      <Button size="sm" variant="ghost" className="shrink-0 text-xs text-muted" onClick={() => askCopilot(insight.ask)} aria-label={`Ask the copilot: ${insight.ask}`}>
        Ask
      </Button>
    </li>
  );
}

export function Overview() {
  const bm = useBenchmark();
  const defs = useKpiDefs();
  const insights = useInsights();
  const profile = useProfile();
  const trend = useTrend(HEADLINE);
  const defByKey = Object.fromEntries((defs.data ?? []).map((d) => [d.key, d]));

  if (bm.isError) return <ErrorState title="Could not load benchmarks" detail={String(bm.error)} />;
  const rows = bm.data ? HEADLINE.map((k) => bm.data!.kpis.find((r) => r.kpi === k)).filter(Boolean) as KpiRow[] : [];
  const f = profile.data?.financials;

  return (
    <div className="space-y-8">
      <section aria-label="Financial summary" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Net patient revenue", f?.net_patient_revenue],
          ["Operating expense", f?.operating_expense],
          ["Net income", f?.net_income],
          ["Payroll FTEs", f?.fte],
        ].map(([label, v]) => (
          <div key={label as string} className="rounded-xl border border-border px-4 py-3">
            <p className="text-xs text-muted">{label}</p>
            {profile.isPending ? (
              <Skeleton className="mt-2 h-7 w-24" />
            ) : (
              <Figure
                value={(v as number | null) ?? null}
                format={(x) => (label === "Payroll FTEs" ? Math.round(x).toLocaleString() : usd(x))}
                className="mt-1 block text-xl font-semibold tracking-tight"
              />
            )}
          </div>
        ))}
      </section>

      <section aria-labelledby="insights-h">
        <Card className="pb-2">
          <CardHeader
            title={<span id="insights-h">Highlights</span>}
            description="Largest sized opportunity, and the KPIs furthest from the peer median."
          />
          {insights.isPending ? (
            <div className="space-y-2 px-5 py-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : insights.data?.insights.length ? (
            <ul className="mt-2 divide-y divide-border">
              {insights.data.insights.slice(0, 6).map((i) => <InsightRow key={i.title} insight={i} />)}
            </ul>
          ) : (
            <p className="px-5 py-3 text-sm text-muted">Every directional KPI is within the peer interquartile range.</p>
          )}
        </Card>
      </section>

      <section aria-labelledby="kpis-h">
        <Card className="pb-5">
          <CardHeader
            title={<span id="kpis-h">Headline KPIs</span>}
            description="Value, gap to the peer median, and 4-year trend (dashed line: peer median)."
          />
          {bm.isPending ? (
            <div className="grid gap-3 px-5 pt-4 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">{HEADLINE.map((k) => <Skeleton key={k} className="h-[130px] sm:h-[146px]" />)}</div>
          ) : (
            <div className="grid gap-3 px-5 pt-4 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
              {rows.map((r) => (
                <KpiCard
                  key={r.kpi}
                  row={r}
                  def={defByKey[r.kpi]}
                  spark={trend.data?.series.map((p) => p[r.kpi] as number | null)}
                  peerSpark={trend.data?.series.map((p) => p[`${r.kpi}_peer_median`] as number | null)}
                />
              ))}
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}
