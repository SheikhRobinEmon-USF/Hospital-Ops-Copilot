"use client";

import * as Dialog from "@radix-ui/react-dialog";
import type { RefObject } from "react";
import { ExternalLink, GitCompareArrows, RotateCcw, TriangleAlert, X } from "lucide-react";

import { Button, Skeleton, StatusBadge } from "@/components/ui/primitives";
import type { Benchmark } from "@/lib/api";
import { type Cohort, type Comparison, comparePeerGroups, MIN_USABLE_PEERS, type PresetResult } from "@/lib/peer-compare";
import { usePeerComparison } from "@/lib/queries";
import { cn, PEER_DIM_LABEL, STATUS_STYLE } from "@/lib/utils";
import { displayName } from "@/engine/names";

export const CMS_COST_REPORTS_URL = "https://data.cms.gov/provider-compliance/cost-reports/hospital-provider-cost-report";

const dimList = (dims: string[]) => (dims.length ? dims.map((d) => PEER_DIM_LABEL[d] ?? d).join(", ") : "none");

/**
 * Peer sensitivity check for one KPI. Hospital, report year and KPI stay fixed; three preset peer
 * definitions are benchmarked by the existing engine and shown side by side.
 */
export function PeerComparePanel({
  ccn,
  year,
  kpi,
  kpiLabel,
  onClose,
  returnFocus,
}: {
  ccn: string;
  year: number | undefined;
  kpi: string | null;
  kpiLabel: string;
  onClose: () => void;
  /** The row button that opened the panel; focus goes back to it on close. */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const open = kpi !== null;
  const { results, retry } = usePeerComparison(ccn, year, open);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" />
        <Dialog.Content
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col bg-[var(--surface-strong)] shadow-2xl ring-1 ring-border focus:outline-none"
          aria-describedby="peer-compare-desc"
          onCloseAutoFocus={(e) => {
            const el = returnFocus?.current;
            if (el?.isConnected) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          {open && <PanelBody kpi={kpi} kpiLabel={kpiLabel} results={results} retry={retry} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function PanelBody({ kpi, kpiLabel, results, retry }: { kpi: string; kpiLabel: string; results: PresetResult[]; retry?: () => void }) {
  const c = comparePeerGroups(kpi, results);
  const hospital = results.find((r): r is Extract<PresetResult, { state: "ok" }> => r.state === "ok")?.data.hospital;
  return (
    <>
      <header className="flex items-start gap-3 border-b border-border px-5 py-4">
        <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent)]/10 text-[var(--accent)]">
          <GitCompareArrows className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <Dialog.Title className="text-base font-semibold tracking-tight">Compare peer groups</Dialog.Title>
          <Dialog.Description id="peer-compare-desc" className="mt-0.5 text-xs text-muted">
            <span className="font-medium text-foreground">{kpiLabel}</span>
            {hospital ? ` · ${displayName(hospital.name)} · ${hospital.year} cost report` : ""}. The hospital, year and KPI stay fixed; only the peer
            definition changes.
          </Dialog.Description>
        </div>
        <Dialog.Close asChild>
          <Button variant="ghost" size="icon" aria-label="Close peer comparison" className="size-8 shrink-0">
            <X />
          </Button>
        </Dialog.Close>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <Verdict c={c} />
        {c.cohorts.map((cohort) => (
          <CohortCard key={cohort.key} cohort={cohort} />
        ))}
        {c.pending.map((p) => (
          <div key={p.id} role="status" aria-label={`Loading ${p.label}`}>
            <Skeleton className="h-36" />
          </div>
        ))}
        {c.failed.map((f) => (
          <section key={f.preset.id} className="rounded-xl border border-dashed border-red-500/40 px-4 py-3" aria-labelledby={`fail-${f.preset.id}`}>
            <h3 id={`fail-${f.preset.id}`} className="text-sm font-semibold">{f.preset.label}: comparison unavailable</h3>
            <p className="mt-1 text-xs text-muted">The request failed ({f.error}). This is a loading problem, not missing data.</p>
            {retry && (
              <Button size="sm" variant="outline" className="mt-2" onClick={retry}>
                <RotateCcw /> Try again
              </Button>
            )}
          </section>
        ))}
        <SourceNote source={c.source} />
      </div>
    </>
  );
}

function Verdict({ c }: { c: Comparison }) {
  if (c.pending.length && !c.cohorts.length) return null;
  if (c.statusChanged) {
    return (
      <div role="status" className="rounded-xl bg-amber-500/[0.08] px-4 py-3 ring-1 ring-inset ring-amber-500/30">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" /> Status changes across peer groups
        </h3>
        <ul className="mt-1.5 space-y-0.5 text-xs">
          {c.eligible.map((e) => (
            <li key={e.cohort.key}>
              <span className="text-muted">{e.cohort.definition}:</span> {STATUS_STYLE[e.status].label.toLowerCase()}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const n = c.eligible.length;
  const text =
    n >= 2
      ? `Same conclusion across ${n} distinct peer groups: ${STATUS_STYLE[c.eligible[0].status].label.toLowerCase()}.`
      : `Fewer than two distinct peer groups have at least ${MIN_USABLE_PEERS} peers with data, so sensitivity cannot be tested here.`;
  return (
    <p role="status" className="rounded-xl bg-foreground/[0.04] px-4 py-3 text-xs ring-1 ring-inset ring-border">
      {c.pending.length ? "Loading remaining peer groups... " : ""}
      {text}
    </p>
  );
}

function CohortCard({ cohort }: { cohort: Cohort }) {
  const r = cohort.row;
  const id = `cohort-${cohort.presets[0].preset.id}`;
  return (
    <section aria-labelledby={id} className="rounded-xl px-4 py-3 ring-1 ring-inset ring-border">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={id} className="text-sm font-semibold">
          {cohort.presets.map((p) => p.preset.label).join(" = ")}
        </h3>
        {cohort.outcome === "comparable" && r && <StatusBadge status={r.status} />}
      </div>
      <p className="mt-1 text-xs">
        <span className="text-muted">Effective cohort:</span> {cohort.definition}
      </p>
      <ul className="mt-1 space-y-0.5 text-[11px] text-muted">
        {cohort.presets.map((p) => (
          <li key={p.preset.id}>
            {cohort.presets.length > 1 ? `${p.preset.label}: requested` : "Requested"} {dimList(p.requested)}
            {p.relaxed.length ? (
              <span className="text-amber-700 dark:text-amber-400"> · relaxed {dimList(p.relaxed)} (fewer than 10 hospitals)</span>
            ) : (
              " · no filters relaxed"
            )}
          </li>
        ))}
      </ul>

      <dl className="tabular mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
        <Stat label="Total peers" value={cohort.nHospitals.toLocaleString("en-US")} />
        <Stat label="Peers with data" value={cohort.usablePeers.toLocaleString("en-US")} />
        {cohort.outcome === "comparable" && r && (
          <>
            <Stat label="This hospital" value={r.value_fmt} strong />
            <Stat label="Peer median" value={r.peer_median_fmt} />
            <Stat label="Middle 50%" value={r.peer_range_fmt} />
            <Stat label="Percentile" value={r.percentile === null ? "n/a" : `P${Math.round(r.percentile)}`} />
          </>
        )}
      </dl>
      {cohort.outcome !== "comparable" && (
        <p className={cn("mt-3 rounded-lg px-3 py-2 text-xs", "bg-foreground/[0.04]")}>
          {cohort.outcome === "too-few-peers" &&
            `Only ${cohort.usablePeers} peers report this KPI (at least ${MIN_USABLE_PEERS} are needed), so the median, range and status are not shown.`}
          {cohort.outcome === "missing-value" && "This hospital's cost report has no value for this KPI, so it cannot be compared with any peer group."}
          {cohort.outcome === "missing-kpi" && "The benchmark engine returned no result for this KPI."}
        </p>
      )}
    </section>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={cn("mt-0.5", strong && "font-semibold")}>{value}</dd>
    </div>
  );
}

function SourceNote({ source }: { source: Benchmark["source"] | null }) {
  return (
    <footer className="space-y-1.5 border-t border-border pt-3 text-[11px] leading-relaxed text-muted">
      <p>
        Source:{" "}
        <a href={CMS_COST_REPORTS_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground">
          CMS Hospital Provider Cost Report <ExternalLink className="size-3" />
        </a>
        {source ? (
          <>
            {" "}· cost report year {source.year} · report ID {source.report_id ?? "n/a"}
            {source.fiscal_period ? ` · fiscal period ${source.fiscal_period}` : ""}
          </>
        ) : null}
        .
      </p>
      <p>
        These figures are descriptive. They are not adjusted for case mix, and hospitals&apos; fiscal periods and cost allocations
        can differ, so a different status is a prompt to look closer, not a finding on its own. Peers are other hospitals with
        full-year reports in the same year; percentile = share of peers with a lower value.
      </p>
    </footer>
  );
}
