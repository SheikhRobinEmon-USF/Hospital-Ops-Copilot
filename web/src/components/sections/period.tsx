"use client";

import { AlertTriangle, CalendarRange } from "lucide-react";

import { Pill } from "@/components/ui/primitives";
import { Tooltip } from "@/components/ui/tooltip";
import type { PeriodCheck } from "@/lib/api";
import { cn } from "@/lib/utils";

const STYLE: Record<PeriodCheck["status"], { text: string; className: string }> = {
  standard: { text: "12-month period", className: "" },
  adjusted: { text: "Nonstandard period, adjusted", className: "text-amber-700 ring-amber-500/30 dark:text-amber-400" },
  incompatible: { text: "Nonstandard period, not comparable", className: "text-red-700 ring-red-500/30 dark:text-red-400" },
};

function explain(p: PeriodCheck): string {
  if (p.status === "standard") return "Exactly 12 calendar months, so annual comparisons need no adjustment.";
  const flags = p.flags.map((f) => f.message).join(" ");
  return p.status === "adjusted"
    ? `${flags} ${p.adjustment ?? ""}`
    : `${flags} Excluded from annualized comparisons: dollar opportunities are not annualized and trend changes skip this year.`;
}

/** Fiscal start and end, duration, and the comparability status of one cost report. */
export function PeriodBadge({ period }: { period: PeriodCheck }) {
  const s = STYLE[period.status];
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1">
        <CalendarRange className="size-3.5" aria-hidden />
        <span>
          Fiscal year {period.fy_begin ?? "unknown"} → {period.fy_end ?? "unknown"}
          {period.period_days !== null && period.period_days > 0 ? ` · ${period.period_days} days` : ""}
        </span>
      </span>
      <Tooltip content={explain(period)}>
        <span tabIndex={0} aria-label={`${s.text}. ${explain(period)}`} className="cursor-help rounded-full focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
          <Pill className={cn(s.className)}>
            {period.status !== "standard" && <AlertTriangle className="size-3" aria-hidden />}
            {s.text}
          </Pill>
        </span>
      </Tooltip>
    </span>
  );
}

/** Callout shown wherever a guardrail changed what is compared. */
export function PeriodNotice({ children, tone = "warn" }: { children: React.ReactNode; tone?: "warn" | "info" }) {
  return (
    <p
      role="note"
      className={cn(
        "flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed ring-1 ring-inset",
        tone === "warn" ? "bg-amber-500/10 text-amber-800 ring-amber-500/25 dark:text-amber-300" : "bg-foreground/[0.03] text-muted ring-border",
      )}
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
