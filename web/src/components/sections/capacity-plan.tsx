"use client";

import { useQuery } from "@tanstack/react-query";
import { BedDouble, ExternalLink } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";

import { Lever } from "@/components/sections/lever";
import { CMS_COST_REPORTS_URL } from "@/components/sections/peer-compare-panel";
import { Card, CardHeader, Skeleton } from "@/components/ui/primitives";
import { api, ApiError, type CapacityInput, type CapacityPlan } from "@/lib/api";
import { useProfile } from "@/lib/queries";
import { cn, usd } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace";

type CapMode = "planning" | "reported" | null;

const int = (v: number) => Math.round(v).toLocaleString("en-US");
const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const signedPct = (v: number) => `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(1)}%`;
const pctLever = (v: number) => `${v > 0 ? "+" : ""}${v}%`;

/** Parse a typed number; empty or malformed text becomes null so the engine explains what is missing. */
function parse(text: string): number | null {
  const t = text.replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

/**
 * Capacity-constrained volume planning (annual, adults and pediatrics). Demand growth is capped by an
 * explicitly labelled capacity, and only the feasible volume is priced. All arithmetic runs in the
 * shared analytics engine (Python API or the in-browser port).
 */
export function CapacityPlanner({ variableCostShare = 0.35 }: { variableCostShare?: number }) {
  const { ccn, year } = useWorkspace();
  const profile = useProfile();
  const ids = useId();
  const [growth, setGrowth] = useState(0);
  const [stayMode, setStayMode] = useState<"report" | "assumption">("report");
  const [stayText, setStayText] = useState("");
  const [capMode, setCapMode] = useState<CapMode>(null);
  const [capText, setCapText] = useState("");

  // A capacity entered for one hospital-year must never carry over to another.
  const scope = `${ccn}|${year ?? "latest"}`;
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setGrowth(0);
    setStayMode("report");
    setStayText("");
    setCapMode(null);
    setCapText("");
  }

  const input: CapacityInput = {
    year,
    demand_growth_pct: growth,
    alos_days: stayMode === "assumption" ? parse(stayText) : null,
    available_bed_days: capMode === "planning" ? parse(capText) : null,
    use_reported_capacity: capMode === "reported",
    variable_cost_share: variableCostShare,
  };
  // Malformed text is caught here so both engines (browser and API) never see it.
  // An empty box is "not entered yet": ask for it rather than send a request that can only fail, or
  // silently fall back to the reported stay when the analyst chose their own assumption.
  const formError =
    stayMode === "assumption" && input.alos_days === null
      ? "Enter the average stay assumption in days, or choose the reported stay."
      : stayMode === "assumption" && Number.isNaN(input.alos_days)
        ? "The average stay assumption must be a number of days."
        : capMode === "planning" && input.available_bed_days === null
          ? "Enter the available bed-days (a planning input), for example 190000."
          : capMode === "planning" && Number.isNaN(input.available_bed_days)
            ? "Available bed-days must be a number, for example 190000."
            : null;
  // Defer the validity together with the input: gating on the current input while fetching the deferred
  // one sent a stale, invalid request for one render after a field became valid.
  const pending = useDeferredValue({ input, ready: capMode !== null && formError === null });
  const deferred = pending.input;
  const q = useQuery({
    queryKey: ["capacity", ccn, deferred],
    queryFn: () => api.capacity(ccn, deferred),
    enabled: pending.ready && capMode !== null && formError === null,
    // Keep the last result on screen while typing, but never across a hospital or year change.
    placeholderData: (prev, prevQuery) =>
      prev && prevQuery?.queryKey[1] === ccn && (prevQuery.queryKey[2] as CapacityInput).year === year ? prev : undefined,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 1,
  });
  const plan = q.data && q.data.hospital.ccn === ccn ? q.data : undefined;
  const reportedAlos = profile.data?.kpis.alos ?? null;

  return (
    <Card>
      <CardHeader
        icon={<BedDouble />}
        title="Capacity-constrained volume"
        description="Annual inpatient planning for adults and pediatrics: how much of a demand change fits the bed-days you have, and what only the feasible volume is worth."
      />
      <div className="@container">
      <div className="grid gap-6 p-5 @4xl:grid-cols-[minmax(260px,1fr)_1.6fr]">
        <div className="space-y-6">
          <Lever label="Inpatient demand change" value={growth} min={-20} max={30} step={0.5} format={pctLever} onChange={setGrowth} />

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Average length of stay</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name={`${ids}-stay`} checked={stayMode === "report"} onChange={() => setStayMode("report")} className="accent-[var(--accent)]" />
              From the report{reportedAlos !== null ? ` (${reportedAlos.toFixed(2)} days)` : ""}
            </label>
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <input type="radio" name={`${ids}-stay`} checked={stayMode === "assumption"} onChange={() => setStayMode("assumption")} className="accent-[var(--accent)]" />
              Assumption
              <input
                type="text"
                inputMode="decimal"
                aria-label="Average length of stay assumption, in days"
                placeholder="days"
                value={stayText}
                onFocus={() => setStayMode("assumption")}
                onChange={(e) => {
                  setStayMode("assumption");
                  setStayText(e.target.value);
                }}
                className="tabular h-8 w-24 rounded-md bg-foreground/[0.04] px-2 text-sm ring-1 ring-inset ring-border focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            </label>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Available bed-days per year (required)</legend>
            <label className="flex flex-wrap items-center gap-2 text-sm">
              <input type="radio" name={`${ids}-cap`} checked={capMode === "planning"} onChange={() => setCapMode("planning")} className="accent-[var(--accent)]" />
              Planning input
              <input
                type="text"
                inputMode="numeric"
                aria-label="Available bed-days per year, planning input"
                placeholder="e.g. usable beds x 365"
                value={capText}
                onFocus={() => setCapMode("planning")}
                onChange={(e) => {
                  setCapMode("planning");
                  setCapText(e.target.value);
                }}
                className="tabular h-8 w-44 rounded-md bg-foreground/[0.04] px-2 text-sm ring-1 ring-inset ring-border focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name={`${ids}-cap`} checked={capMode === "reported"} onChange={() => setCapMode("reported")} className="mt-1 accent-[var(--accent)]" />
              <span>
                Reported bed days available
                <span className="block text-xs text-muted">CMS Worksheet S-3, adults and pediatrics. A reported figure, not a verified count of staffed beds.</span>
              </span>
            </label>
          </fieldset>
        </div>

        <div className="@container min-w-0">
          {capMode === null ? (
            <Prompt>Choose a capacity to see results: enter the bed-days you can actually staff, or use the reported figure, which is labelled as reported.</Prompt>
          ) : formError ? (
            <Prompt>Results hidden: {formError}</Prompt>
          ) : q.isError && !(q.error instanceof ApiError && q.error.status < 500) ? (
            <Prompt tone="error">Could not run the capacity plan: {String(q.error instanceof Error ? q.error.message : q.error)}</Prompt>
          ) : q.isError ? (
            <Prompt>Results hidden: {(q.error as Error).message}</Prompt>
          ) : !plan ? (
            <Skeleton className="h-80" />
          ) : (
            <Results plan={plan} stale={q.isFetching} />
          )}
        </div>
      </div>
      </div>
    </Card>
  );
}

function Prompt({ children, tone }: { children: React.ReactNode; tone?: "error" }) {
  return (
    <p role="status" className={cn("rounded-xl px-4 py-6 text-sm ring-1 ring-inset", tone === "error" ? "ring-rose-500/30" : "bg-foreground/[0.03] text-muted ring-border")}>
      {children}
    </p>
  );
}

export function Results({ plan, stale }: { plan: CapacityPlan; stale?: boolean }) {
  const p = plan;
  const scale = Math.max(p.requested.patient_days, p.inputs.available_bed_days, p.baseline.patient_days);
  const w = (v: number) => `${(v / scale) * 100}%`;
  return (
    <div className={cn("space-y-5 transition-opacity", stale && "opacity-80")}>
      <div role="status" className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
            p.capacity_binding ? "bg-amber-500/10 text-amber-700 ring-amber-500/30 dark:text-amber-300" : "bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300",
          )}
        >
          {p.capacity_binding ? "Capacity limits this scenario" : "Fits within capacity"}
        </span>
        <span className="text-xs text-muted">
          {p.inputs.capacity_basis === "reported" ? "Reported capacity" : "Planning-input capacity"}: {int(p.inputs.available_bed_days)} bed-days
        </span>
      </div>

      <dl className="grid grid-cols-1 gap-4 @lg:grid-cols-3">
        <Tile label="Unserved demand" value={`${int(p.unserved.patient_days)} days`} sub={`about ${int(p.unserved.discharges_equivalent)} stays (${pct1(p.unserved.share_of_requested)} of requested)`} warn={p.capacity_binding} />
        <Tile label="Feasible stays" value={int(p.feasible.discharges)} sub={`of ${int(p.requested.discharges)} requested · ${signedPct(p.feasible.volume_change_pct)} vs baseline`} />
        <Tile label="Bed-days used" value={pct1(p.feasible.utilization)} sub={`requested would need ${pct1(p.requested.utilization)}`} />
      </dl>

      <div>
        <div className="relative h-4 rounded-full bg-foreground/[0.06]" role="img" aria-label={`Requested ${int(p.requested.patient_days)} patient-days against ${int(p.inputs.available_bed_days)} available; ${int(p.feasible.patient_days)} served.`}>
          <div className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]/80" style={{ width: w(p.feasible.patient_days) }} />
          {p.unserved.patient_days > 0 && (
            <div
              className="absolute inset-y-0 rounded-r-full bg-[repeating-linear-gradient(45deg,theme(colors.amber.500/.55)_0_4px,transparent_4px_8px)]"
              style={{ left: w(p.feasible.patient_days), width: w(p.unserved.patient_days) }}
            />
          )}
          <div className="absolute -inset-y-1 w-0.5 bg-foreground" style={{ left: `calc(${w(p.inputs.available_bed_days)} - 1px)` }} />
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[var(--accent)]" />Served</span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber-500/60" />Unserved</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-0.5 bg-foreground" />Available bed-days</span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="tabular w-full min-w-[300px] text-xs">
          <caption className="sr-only">Scenario comparison: baseline, requested and feasible volume</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted">
              <th scope="col" className="py-1.5 font-medium">Per year</th>
              <th scope="col" className="py-1.5 text-right font-medium">Baseline</th>
              <th scope="col" className="py-1.5 text-right font-medium">Requested</th>
              <th scope="col" className="py-1.5 text-right font-medium">Feasible</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <Row label="Stays (discharges)" a={int(p.baseline.discharges)} b={int(p.requested.discharges)} c={int(p.feasible.discharges)} />
            <Row label="Patient-days" a={int(p.baseline.patient_days)} b={int(p.requested.patient_days)} c={int(p.feasible.patient_days)} />
            <Row label="Average stay (days)" a={p.baseline.alos.toFixed(2)} b={p.inputs.alos_days.toFixed(2)} c={p.inputs.alos_days.toFixed(2)} />
            <Row label="Share of available bed-days" a={pct1(p.baseline.utilization)} b={pct1(p.requested.utilization)} c={pct1(p.feasible.utilization)} />
          </tbody>
        </table>
      </div>

      <div className="rounded-xl px-4 py-3 ring-1 ring-inset ring-border">
        <h4 className="text-sm font-semibold">Priced at feasible volume only</h4>
        {p.financial ? (
          <dl className="tabular mt-2 grid grid-cols-2 gap-3 text-xs @lg:grid-cols-3">
            <Stat label="Operating income change" value={p.financial.delta.operating_income_fmt === "$0" ? "$0" : `${p.financial.delta.operating_income > 0 ? "+" : ""}${p.financial.delta.operating_income_fmt}`} />
            <Stat label="Operating margin" value={`${p.financial.baseline.operating_margin_fmt} → ${p.financial.feasible.operating_margin_fmt}`} />
            <Stat label="Net patient revenue" value={`${usd(p.financial.baseline.net_patient_revenue)} → ${usd(p.financial.feasible.net_patient_revenue)}`} />
            <Stat label="Inpatient share of charges" value={pct1(p.financial.inpatient_revenue_share)} />
            <Stat label="Revenue volume change" value={signedPct(p.financial.npr_volume_change_pct)} />
            <Stat label="Variable cost share" value={pct1(p.financial.variable_cost_share)} />
          </dl>
        ) : (
          <p className="mt-1 text-xs text-muted">{p.financial_note}</p>
        )}
      </div>

      <div className="space-y-1.5 text-[11px] leading-relaxed text-muted">
        <ul className="list-disc space-y-1 pl-4">
          {p.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        <p className="font-mono">{p.formula}</p>
        <p>
          Source:{" "}
          <a href={CMS_COST_REPORTS_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground">
            CMS Hospital Provider Cost Report <ExternalLink className="size-3" />
          </a>{" "}
          · cost report year {p.source.year} · report ID {p.source.report_id ?? "n/a"} · fiscal period {p.period.fiscal_period} · fields: {p.source.fields?.join("; ")}.
        </p>
      </div>
    </div>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="rounded-xl px-3 py-2.5 ring-1 ring-inset ring-border">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={cn("mt-0.5 text-2xl font-semibold tracking-tight", warn && "text-amber-700 dark:text-amber-300")}>{value}</dd>
      <dd className="text-[11px] text-muted">{sub}</dd>
    </div>
  );
}

function Row({ label, a, b, c }: { label: string; a: string; b: string; c: string }) {
  return (
    <tr>
      <th scope="row" className="py-1.5 text-left font-normal text-muted">{label}</th>
      <td className="py-1.5 text-right">{a}</td>
      <td className="py-1.5 text-right">{b}</td>
      <td className="py-1.5 text-right font-semibold">{c}</td>
    </tr>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}
