"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { BreakevenPlanner } from "@/components/sections/breakeven";
import { CapacityPlanner } from "@/components/sections/capacity-plan";
import { Lever } from "@/components/sections/lever";
import { Figure, Button, Card, ErrorState, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { cn, usd } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace";

const LEVERS = [
  { key: "volume_change_pct", label: "Patient volume", min: -20, max: 20, step: 0.5, unit: "%" },
  { key: "rate_change_pct", label: "Payment rates", min: -10, max: 10, step: 0.5, unit: "%" },
  { key: "opex_change_pct", label: "Operating expense", min: -10, max: 10, step: 0.5, unit: "%" },
  { key: "labor_cost_change_pct", label: "Labor cost", min: -10, max: 15, step: 0.5, unit: "%" },
] as const;

type Levers = Record<(typeof LEVERS)[number]["key"] | "variable_cost_share", number>;
const ZERO: Levers = { volume_change_pct: 0, rate_change_pct: 0, opex_change_pct: 0, labor_cost_change_pct: 0, variable_cost_share: 0.35 };

const tone = (v: number) => (Math.abs(v) < 1e-6 ? "text-muted" : v > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400");

export function Scenario() {
  const { ccn, year, askCopilot } = useWorkspace();
  const [levers, setLevers] = useState<Levers>(ZERO);
  const deferred = useDeferredValue(levers); // keep sliders at 60fps; recompute when idle
  const q = useQuery({
    queryKey: ["scenario", ccn, year, deferred],
    queryFn: () => api.scenario(ccn, { year, ...deferred }),
    placeholderData: keepPreviousData,
  });
  if (q.isError) return <ErrorState title="Could not run the scenario" detail={String(q.error)} />;
  const s = q.data;
  const pct = (v: number) => `${v > 0 ? "+" : ""}${v}%`;
  const bars = s
    ? [
        { label: "Revenue", base: s.baseline.net_patient_revenue, next: s.scenario.net_patient_revenue },
        { label: "Expense", base: s.baseline.operating_expense, next: s.scenario.operating_expense },
      ]
    : [];
  const maxBar = Math.max(1, ...bars.flatMap((b) => [b.base, b.next]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">What-if scenario</h2>
          <p className="text-sm text-muted">Change volume, rate or cost assumptions and see the effect on operating margin, starting from the cost report.</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setLevers(ZERO)}><RotateCcw />Reset</Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const parts = LEVERS.filter((l) => levers[l.key]).map((l) => `${l.label.toLowerCase()} ${pct(levers[l.key])}`);
              askCopilot(parts.length ? `What if ${parts.join(" and ")}? What happens to our operating margin?` : "What if volume grows 5%?");
            }}
          >
            Ask the copilot
          </Button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(280px,1fr)_1.4fr]">
        <Card className="space-y-6 p-5">
          {LEVERS.map((l) => (
            <Lever key={l.key} label={l.label} value={levers[l.key]} min={l.min} max={l.max} step={l.step} format={pct} onChange={(v) => setLevers((x) => ({ ...x, [l.key]: v }))} />
          ))}
          <div className="border-t border-border pt-5">
            <Lever signed={false} label="Variable cost share" value={levers.variable_cost_share} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setLevers((x) => ({ ...x, variable_cost_share: v }))} />
            <p className="mt-2 text-xs text-muted">Share of operating expense that moves with volume. 35% is a planning default.</p>
          </div>
        </Card>

        <Card className="p-5">
          {!s ? (
            <Skeleton className="h-72" />
          ) : (
            <div className={cn("space-y-6 transition-opacity", q.isFetching && "opacity-80")}>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-muted">Operating margin</p>
                  <Figure value={s.scenario.operating_margin} format={(v) => `${(v * 100).toFixed(1)}%`} className="mt-1 block text-3xl font-semibold tracking-tight" />
                  <p className="tabular text-xs text-muted">
                    Baseline {s.baseline.operating_margin_fmt}
                    {Math.abs(s.delta.operating_margin_pp) >= 0.05 && (
                      <span className={cn("ml-1.5 font-medium", tone(s.delta.operating_margin_pp))}>
                        {s.delta.operating_margin_pp > 0 ? "+" : ""}{s.delta.operating_margin_pp.toFixed(1)} pts
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted">Operating income change</p>
                  <Figure value={s.delta.operating_income} format={(v) => (Math.abs(v) < 0.5 ? "$0" : `${v > 0 ? "+" : ""}${usd(v)}`)} className={cn("mt-1 block text-3xl font-semibold tracking-tight", tone(s.delta.operating_income))} />
                  <p className="tabular text-xs text-muted">Scenario income {usd(s.scenario.operating_income)}</p>
                </div>
              </div>
              <div className="space-y-4">
                {bars.map((b) => (
                  <div key={b.label}>
                    <div className="mb-1 flex justify-between text-xs"><span className="font-medium">{b.label}</span><span className="tabular text-muted">{usd(b.base)} → <span className="text-foreground">{usd(b.next)}</span></span></div>
                    <div className="relative h-3 rounded-full bg-foreground/[0.06]">
                      <div className="absolute inset-y-0 left-0 rounded-full bg-foreground/15" style={{ width: `${(b.base / maxBar) * 100}%` }} />
                      <div className={cn("absolute inset-y-0 left-0 rounded-full opacity-85 transition-[width] duration-300", b.label === "Revenue" ? "bg-[var(--accent)]" : "bg-rose-500/80")} style={{ width: `${(b.next / maxBar) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="font-mono text-[11px] leading-relaxed text-muted">{s.formula}</p>
            </div>
          )}
        </Card>
      </div>
      <CapacityPlanner variableCostShare={deferred.variable_cost_share} />
      <BreakevenPlanner variableCostShare={deferred.variable_cost_share} />
    </div>
  );
}
