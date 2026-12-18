"use client";

import * as Slider from "@radix-ui/react-slider";

import { cn } from "@/lib/utils";

/** Labelled slider. Signed levers fill outward from zero, so "no change" reads as an empty track. */
export function Lever({ label, value, min, max, step, onChange, format, signed = true }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; signed?: boolean }) {
  // Signed levers fill outward from zero, so "no change" reads as an empty track.
  const pos = (v: number) => ((v - min) / (max - min)) * 100;
  const zero = pos(0);
  const at = pos(value);
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <label className="text-sm font-medium">{label}</label>
        <span className={cn("tabular text-sm font-semibold", !signed ? "text-[var(--accent)]" : value > 0 ? "text-emerald-600 dark:text-emerald-400" : value < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted")}>{format(value)}</span>
      </div>
      <Slider.Root value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} className="relative flex h-5 touch-none select-none items-center" aria-label={label}>
        <Slider.Track className="relative h-1.5 grow rounded-full bg-foreground/10">
          {signed ? (
            <>
              <span className="absolute top-1/2 h-3 w-px -translate-y-1/2 bg-foreground/30" style={{ left: `${zero}%` }} />
              <span
                className={cn("absolute h-full rounded-full", value >= 0 ? "bg-emerald-500" : "bg-rose-500")}
                style={{ left: `${Math.min(zero, at)}%`, width: `${Math.abs(at - zero)}%` }}
              />
            </>
          ) : (
            <Slider.Range className="absolute h-full rounded-full bg-gradient-to-r from-[var(--accent)] to-[var(--accent-2)]" />
          )}
        </Slider.Track>
        <Slider.Thumb aria-label={label} className="block size-4 rounded-full bg-white shadow-md ring-2 ring-[var(--accent)] transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--accent)]/40" />
      </Slider.Root>
    </div>
  );
}
