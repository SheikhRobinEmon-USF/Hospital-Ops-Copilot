"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Scale } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";

import { Lever } from "@/components/sections/lever";
import { CMS_COST_REPORTS_URL } from "@/components/sections/peer-compare-panel";
import { Card, CardHeader, Skeleton } from "@/components/ui/primitives";
import { api, ApiError, type BreakevenInput, type BreakevenPlan, type BreakevenStatus } from "@/lib/api";
import { cn, usd } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace";

const int = (v: number) => Math.round(v).toLocaleString("en-US");
const dollars = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const marginLever = (v: number) => `${v}%`;

function parse(text: string): number | null {
  const t = text.replace(/[$,]/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

type Field = "rpd" | "vcd" | "fixed";
const FIELD_LABEL: Record<Field, string> = {
  rpd: "Revenue per discharge",
  vcd: "Variable cost per discharge",
  fixed: "Fixed costs per year",
};

const STATUS: Record<BreakevenStatus, { label: string; tone: string }> = {
  met: { label: "Target met at current volume", tone: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300" },
  reachable: { label: "Reachable within capacity", tone: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300" },
  above_capacity: { label: "Needs more volume than capacity allows", tone: "bg-amber-500/10 text-amber-700 ring-amber-500/30 dark:text-amber-300" },
  no_contribution: { label: "Not reachable through volume", tone: "bg-rose-500/10 text-rose-700 ring-rose-500/30 dark:text-rose-300" },
};

/**
 * Break-even volume: the inpatient discharges needed to reach a target operating margin, compared with
 * the discharges the bed capacity allows. The inverse of the What-if volume lever; arithmetic runs in the
 * shared analytics engine.
 */
export function BreakevenPlanner({ variableCostShare = 0.35 }: { variableCostShare?: number }) {
  const { ccn, year } = useWorkspace();
  const ids = useId();
  const [target, setTarget] = useState(0);
  const [mode, setMode] = useState<Record<Field, "report" | "assumption">>({ rpd: "report", vcd: "report", fixed: "report" });
  const [text, setText] = useState<Record<Field, string>>({ rpd: "", vcd: "", fixed: "" });
  const [capMode, setCapMode] = useState<"reported" | "planning">("reported");
  const [capText, setCapText] = useState("");
  // The report's own figures, remembered so the "From the report" option keeps showing them.
  const [known, setKnown] = useState<Partial<Record<Field, number>>>({});

  const scope = `${ccn}|${year ?? "latest"}`;
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setTarget(0);
    setMode({ rpd: "report", vcd: "report", fixed: "report" });
    setText({ rpd: "", vcd: "", fixed: "" });
    setCapMode("reported");
    setCapText("");
    setKnown({});
  }

  const value = (f: Field) => (mode[f] === "assumption" ? parse(text[f]) : null);
  const input: BreakevenInput = {
    year,
    target_margin_pct: target,
    variable_cost_share: variableCostShare,
    revenue_per_discharge: value("rpd"),
    variable_cost_per_discharge: value("vcd"),
    fixed_costs: value("fixed"),
    alos_days: null,
    available_bed_days: capMode === "planning" ? parse(capText) : null,
    use_reported_capacity: capMode === "reported",
  };
  const missing = (["rpd", "vcd", "fixed"] as Field[]).find((f) => mode[f] === "assumption" && (value(f) === null || Number.isNaN(value(f))));
  const formError = missing
    ? `Enter ${FIELD_LABEL[missing].toLowerCase()} as a number of dollars, or use the report's figure.`
    : capMode === "planning" && (input.available_bed_days === null || Number.isNaN(input.available_bed_days))
      ? "Enter the available bed-days (a planning input) as a number, for example 190000."
      : null;

  const pending = useDeferredValue({ input, ready: formError === null });
  const q = useQuery({
    queryKey: ["breakeven", ccn, pending.input],
    queryFn: () => api.breakeven(ccn, pending.input),
    enabled: pending.ready && formError === null,
    placeholderData: (prev, prevQuery) =>
      prev && prevQuery?.queryKey[1] === ccn && (prevQuery.queryKey[2] as BreakevenInput).year === year ? prev : undefined,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 1,
  });
  const plan = q.data && q.data.hospital.ccn === ccn ? q.data : undefined;

  const assumption = (f: Field, reportValue: number | undefined, key: string) => (
    <fieldset key={key} className="space-y-1.5">
      <legend className="mb-0.5 text-sm font-medium">{FIELD_LABEL[f]}</legend>
      <label className="flex items-center gap-2 text-sm">
        <input type="radio" name={`${ids}-${f}`} checked={mode[f] === "report"} onChange={() => setMode((m) => ({ ...m, [f]: "report" }))} className="accent-[var(--accent)]" />
        From the report{reportValue !== undefined ? ` (${f === "fixed" ? usd(reportValue) : dollars(reportValue)})` : ""}
      </label>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <input type="radio" name={`${ids}-${f}`} checked={mode[f] === "assumption"} onChange={() => setMode((m) => ({ ...m, [f]: "assumption" }))} className="accent-[var(--accent)]" />
        Assumption
        <input
          type="text"
          inputMode="decimal"
          aria-label={`${FIELD_LABEL[f]} assumption, in dollars`}
          placeholder="$"
          value={text[f]}
          onFocus={() => setMode((m) => ({ ...m, [f]: "assumption" }))}
          onChange={(e) => {
            setMode((m) => ({ ...m, [f]: "assumption" }));
            setText((t) => ({ ...t, [f]: e.target.value }));
          }}
          className="tabular h-8 w-36 rounded-md bg-foreground/[0.04] px-2 text-sm ring-1 ring-inset ring-border focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
        />
      </label>
    </fieldset>
  );

  if (plan && plan.hospital.year === (year ?? plan.hospital.year)) {
    const fresh: Partial<Record<Field, number>> = { ...known };
    if (plan.inputs.revenue_per_discharge_basis === "report") fresh.rpd = plan.assumptions.revenue_per_discharge;
    if (plan.inputs.variable_cost_per_discharge_basis === "report") fresh.vcd = plan.assumptions.variable_cost_per_discharge;
    if (plan.inputs.fixed_costs_basis === "report") fresh.fixed = plan.assumptions.fixed_costs;
    if (fresh.rpd !== known.rpd || fresh.vcd !== known.vcd || fresh.fixed !== known.fixed) setKnown(fresh);
  }
  const reported = known;

  return (
    <Card>
      <CardHeader
        icon={<Scale />}
        title="Break-even volume"
        description="Inpatient discharges needed to reach a target operating margin, compared with what the bed capacity allows."
      />
      <div className="@container">
        <div className="grid gap-6 p-5 @4xl:grid-cols-[minmax(260px,1fr)_1.6fr]">
          <div className="space-y-5">
            <Lever signed={false} label="Target operating margin" value={target} min={-10} max={15} step={0.5} format={marginLever} onChange={setTarget} />
            {assumption("rpd", reported.rpd, "rpd")}
            {assumption("vcd", reported.vcd, "vcd")}
            {assumption("fixed", reported.fixed, "fixed")}
            <fieldset className="space-y-1.5">
              <legend className="mb-0.5 text-sm font-medium">Capacity</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name={`${ids}-cap`} checked={capMode === "reported"} onChange={() => setCapMode("reported")} className="mt-1 accent-[var(--accent)]" />
                <span>
                  Reported capacity
                  <span className="block text-xs text-muted">Bed days available on the report, divided by its average stay.</span>
                </span>
              </label>
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <input type="radio" name={`${ids}-cap`} checked={capMode === "planning"} onChange={() => setCapMode("planning")} className="accent-[var(--accent)]" />
                Planning input
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Available bed-days per year for break-even, planning input"
                  placeholder="bed-days a year"
                  value={capText}
                  onFocus={() => setCapMode("planning")}
                  onChange={(e) => {
                    setCapMode("planning");
                    setCapText(e.target.value);
                  }}
                  className="tabular h-8 w-40 rounded-md bg-foreground/[0.04] px-2 text-sm ring-1 ring-inset ring-border focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                />
              </label>
            </fieldset>
          </div>

          <div className="@container min-w-0">
            {formError ? (
              <Prompt>Results hidden: {formError}</Prompt>
            ) : q.isError ? (
              <Prompt tone={q.error instanceof ApiError && q.error.status < 500 ? undefined : "error"}>
                Results hidden: {q.error instanceof Error ? q.error.message : String(q.error)}
              </Prompt>
            ) : !plan ? (
              <Skeleton className="h-72" />
            ) : (
              <BreakevenResults plan={plan} stale={q.isFetching} />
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

export function BreakevenResults({ plan, stale }: { plan: BreakevenPlan; stale?: boolean }) {
  const p = plan;
  const st = STATUS[p.status];
  const req = p.required_discharges;
  const cap = p.capacity_discharges;
  const gap = p.gap_to_capacity;
  const scale = Math.max(p.baseline.discharges, req ?? 0, cap ?? 0) || 1;
  const w = (v: number) => `${(v / scale) * 100}%`;
  const a = p.assumptions;
  const basis = (b: "report" | "assumption") => (b === "report" ? "from the report" : "assumption");

  return (
    <div className={cn("space-y-5 transition-opacity", stale && "opacity-80")}>
      <div role="status" className="flex flex-wrap items-center gap-2">
        <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", st.tone)}>{st.label}</span>
        <span className="text-xs text-muted">
          Target {p.target_margin_pct}% · current margin {p.baseline.operating_margin_fmt}
        </span>
      </div>

      <dl className="grid grid-cols-1 gap-4 @lg:grid-cols-3">
        <Tile
          label={p.target_margin_pct === 0 ? "Break-even discharges" : "Discharges for target"}
          value={req === null ? "None" : int(req)}
          sub={
            req === null
              ? "volume cannot reach the target"
              : `${int(p.baseline.discharges)} now (${(p.change_from_baseline ?? 0) >= 0 ? "+" : "-"}${int(Math.abs(p.change_from_baseline ?? 0))})`
          }
          warn={p.status === "no_contribution"}
        />
        <Tile
          label="Capacity"
          value={cap === null ? "n/a" : int(cap)}
          sub={cap === null ? "no bed days or stay on the report" : `discharges at ${p.inputs.alos_days?.toFixed(2)} days a stay`}
        />
        <Tile
          label={gap !== null && gap > 0 ? "Above capacity" : "Headroom"}
          value={gap === null ? "n/a" : int(Math.abs(gap))}
          sub={gap === null ? "" : gap > 0 ? "more discharges than the beds allow" : "discharges to spare at the target"}
          warn={gap !== null && gap > 0 && p.status === "above_capacity"}
        />
      </dl>

      {req !== null && (
        <div>
          <div
            className="relative h-4 rounded-full bg-foreground/[0.06]"
            role="img"
            aria-label={`Current ${int(p.baseline.discharges)} discharges, ${int(req)} needed${cap !== null ? `, ${int(cap)} capacity` : ""}.`}
          >
            <div className="absolute inset-y-0 left-0 rounded-full bg-foreground/20" style={{ width: w(p.baseline.discharges) }} />
            <div className="absolute -inset-y-1 w-0.5 bg-[var(--accent)]" style={{ left: `calc(${w(req)} - 1px)` }} />
            {cap !== null && <div className="absolute -inset-y-1 w-0.5 bg-foreground" style={{ left: `calc(${w(cap)} - 1px)` }} />}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-foreground/30" />Current discharges</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-0.5 bg-[var(--accent)]" />Needed</span>
            {cap !== null && <span className="flex items-center gap-1.5"><span className="h-2.5 w-0.5 bg-foreground" />Capacity</span>}
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="tabular w-full min-w-[300px] text-xs">
          <caption className="sr-only">Break-even assumptions</caption>
          <tbody className="divide-y divide-border">
            <Row label="Revenue per discharge" value={dollars(a.revenue_per_discharge)} note={basis(p.inputs.revenue_per_discharge_basis)} />
            <Row label="Variable cost per discharge" value={dollars(a.variable_cost_per_discharge)} note={basis(p.inputs.variable_cost_per_discharge_basis)} />
            <Row label="Contribution per discharge" value={dollars(p.contribution_per_discharge)} note="revenue minus variable cost" />
            <Row label="Contribution at the target margin" value={dollars(p.contribution_at_target)} note="revenue x (1 - target) minus variable cost" />
            <Row label="Fixed costs per year" value={usd(a.fixed_costs)} note={basis(p.inputs.fixed_costs_basis)} />
            <Row label="Revenue not tied to discharges" value={usd(a.other_revenue)} note="net patient revenue minus discharges x revenue per discharge" />
          </tbody>
        </table>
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
          · cost report year {p.source.year} · report ID {p.source.report_id ?? "n/a"} · fiscal period {p.period.fiscal_period}.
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

function Row({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <tr>
      <th scope="row" className="py-1.5 text-left font-normal text-muted">{label}</th>
      <td className="py-1.5 text-right font-semibold">{value}</td>
      <td className="hidden py-1.5 pl-4 text-right text-muted sm:table-cell">{note}</td>
    </tr>
  );
}
