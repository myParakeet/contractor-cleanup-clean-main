import { forwardRef } from "react";
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "outline" | "signal";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export function buttonClass({
  variant = "primary",
  size = "md",
  className
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-lg border font-semibold transition-[transform,background-color,border-color,filter] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
    size === "sm" && "h-8 px-3 text-sm",
    size === "md" && "h-10 px-4 text-sm",
    size === "lg" && "h-12 px-5 text-[15px]",
    size === "icon" && "h-9 w-9 p-0",
    variant === "primary" && "border-primary bg-primary text-primary-foreground hover:brightness-110",
    variant === "secondary" && "border-transparent bg-accent text-accent-foreground hover:bg-muted",
    variant === "ghost" && "border-transparent bg-transparent text-foreground hover:bg-accent",
    variant === "outline" && "border-border bg-card text-foreground hover:border-foreground",
    variant === "danger" && "border-danger bg-danger text-white hover:brightness-105",
    variant === "signal" && "border-signal bg-signal text-signal-foreground hover:brightness-105",
    className
  );
}

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  }
>(function Button({ className, variant = "primary", size = "md", ...props }, ref) {
  return (
    <button
      ref={ref}
      className={buttonClass({ variant, size, className })}
      {...props}
    />
  );
});

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("min-w-0 rounded-lg border border-border bg-card text-card-foreground", className)}
      {...props}
    />
  );
}

export function Badge({
  children,
  tone = "neutral",
  className
}: {
  children: ReactNode;
  tone?: "green" | "amber" | "gray" | "red" | "neutral";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex min-h-6 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        tone === "green" && "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
        tone === "amber" && "border-defer/40 bg-defer/10 text-defer dark:border-defer/40 dark:bg-defer/10 dark:text-defer",
        tone === "gray" && "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
        tone === "red" && "border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300",
        tone === "neutral" && "border-border bg-accent text-accent-foreground",
        className
      )}
    >
      {children}
    </span>
  );
}

export function KpiCard({
  label,
  value,
  detail,
  tone = "neutral"
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "green" | "amber" | "neutral" | "red";
}) {
  return (
    <Card className="relative overflow-hidden p-5">
      <span aria-hidden className="absolute right-4 top-4 h-2 w-2 border-r border-t border-border" />
      <div className="font-mono text-[11px] uppercase text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-3 font-display text-4xl font-semibold tabular-nums leading-none",
          tone === "green" && "text-merge",
          tone === "amber" && "text-defer",
          tone === "red" && "text-danger"
        )}
      >
        {value}
      </div>
      {detail ? <div className="mt-2 text-sm text-muted-foreground">{detail}</div> : null}
    </Card>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-muted", className)} />;
}

export function EmptyState({
  title,
  body,
  action,
  icon
}: {
  title: string;
  body: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <Card className="flex min-h-48 flex-col items-center justify-center p-10 text-center">
      {icon ? (
        <div className="mb-4 grid h-14 w-14 place-items-center rounded-full border border-border text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <div className="font-display text-xl font-semibold">{title}</div>
      <p className="mt-2 max-w-xl text-sm text-muted-foreground">{body}</p>
      {action ? <div className="mt-6">{action}</div> : null}
    </Card>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  meta,
  className
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 border-b border-border pb-5", className)}>
      <div className="flex min-w-0 flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div className="min-w-0">
          {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
          <h1 className="mt-2 break-words [overflow-wrap:anywhere] font-display text-3xl font-semibold sm:text-4xl">{title}</h1>
          {description ? <p className="mt-2 max-w-3xl break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere] sm:text-base">{description}</p> : null}
          {meta ? <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2">{meta}</div> : null}
        </div>
        {actions ? <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </section>
  );
}

export function MetricTile({
  label,
  value,
  detail,
  tone = "neutral",
  className
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "green" | "amber" | "neutral" | "red" | "signal";
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-lg border border-border bg-background p-4", className)}>
      <div className="font-mono text-[11px] font-medium uppercase text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-2 break-words text-2xl font-semibold tabular-nums leading-none [overflow-wrap:anywhere]",
          tone === "green" && "text-merge",
          tone === "amber" && "text-defer",
          tone === "red" && "text-danger",
          tone === "signal" && "text-signal"
        )}
      >
        {value}
      </div>
      {detail ? <div className="mt-2 min-w-0 break-words text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{detail}</div> : null}
    </div>
  );
}

export function StatusPanel({
  title,
  children,
  tone = "neutral",
  action,
  className
}: {
  title: ReactNode;
  children?: ReactNode;
  tone?: "green" | "amber" | "neutral" | "red" | "signal";
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-lg border p-4",
        tone === "neutral" && "border-border bg-card text-card-foreground",
        tone === "green" && "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
        tone === "amber" && "border-defer/40 bg-defer/10 text-foreground dark:border-defer/40 dark:bg-defer/10 dark:text-foreground",
        tone === "red" && "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200",
        tone === "signal" && "border-signal/35 bg-signal/[0.08] text-foreground",
        className
      )}
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0">
          <div className="font-semibold">{title}</div>
          {children ? <div className="mt-1 text-sm leading-6">{children}</div> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

/** Monospaced kicker used above page and panel titles. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("font-mono text-[11px] font-medium uppercase text-muted-foreground", className)}>
      {children}
    </div>
  );
}

const gaugeBand = (value: number) =>
  value >= 92 ? "hsl(var(--signal))" : value >= 70 ? "hsl(var(--defer))" : "hsl(var(--muted-foreground))";

/**
 * Radial match-probability gauge. A 180° arc that fills clockwise and is
 * coloured by confidence band (strong / possible / weak) plus a fixed tick at
 * the auto-merge threshold so reviewers can see where 92% sits. Geometry ported
 * from the ATLAS design mockup.
 */
export function Gauge({ value, size = 96 }: { value: number; size?: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const cx = 46;
  const cy = 46;
  const r = 36;
  const arc = (fraction: number) => {
    const start = Math.PI;
    const end = Math.PI + Math.PI * Math.max(0, Math.min(1, fraction));
    const x0 = cx + r * Math.cos(start);
    const y0 = cy + r * Math.sin(start);
    const x1 = cx + r * Math.cos(end);
    const y1 = cy + r * Math.sin(end);
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  const tickAngle = Math.PI + Math.PI * 0.92;
  const tx0 = cx + (r - 6) * Math.cos(tickAngle);
  const ty0 = cy + (r - 6) * Math.sin(tickAngle);
  const tx1 = cx + (r + 4) * Math.cos(tickAngle);
  const ty1 = cy + (r + 4) * Math.sin(tickAngle);
  return (
    <svg
      viewBox="0 0 92 56"
      width={size}
      height={(size * 56) / 92}
      role="img"
      aria-label={`Match probability ${clamped} percent`}
    >
      <path d={arc(1)} fill="none" stroke="hsl(var(--muted))" strokeWidth={7} strokeLinecap="round" />
      <path d={arc(clamped / 100)} fill="none" stroke={gaugeBand(clamped)} strokeWidth={7} strokeLinecap="round" />
      <line x1={tx0} y1={ty0} x2={tx1} y2={ty1} stroke="hsl(var(--foreground))" strokeWidth={1.4} />
    </svg>
  );
}

/**
 * Horizontal review-progress meter: resolved (merge/separate) and parked
 * (defer/research) segments over a track sized to the total, with a compact
 * legend. Gives the operator a constant "how far am I" read.
 */
export function ProgressMeter({
  resolved,
  parked,
  total,
  className
}: {
  resolved: number;
  parked: number;
  total: number;
  className?: string;
}) {
  const safeTotal = Math.max(total, 1);
  const resolvedPct = Math.min((resolved / safeTotal) * 100, 100);
  const parkedPct = Math.min((parked / safeTotal) * 100, 100 - resolvedPct);
  const open = Math.max(total - resolved - parked, 0);
  return (
    <div
      className={cn("min-w-0", className)}
      role="group"
      aria-label={`Review progress: ${resolved.toLocaleString()} resolved, ${parked.toLocaleString()} parked, ${open.toLocaleString()} open`}
    >
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" role="presentation">
        <span className="h-full bg-merge transition-[width] duration-500" style={{ width: `${resolvedPct}%` }} />
        <span className="h-full bg-defer transition-[width] duration-500" style={{ width: `${parkedPct}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-merge" />
          <b className="font-semibold tabular-nums text-foreground">{resolved.toLocaleString()}</b> resolved
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-defer" />
          <b className="font-semibold tabular-nums text-foreground">{parked.toLocaleString()}</b> parked
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-muted-foreground/50" />
          <b className="font-semibold tabular-nums text-foreground">{open.toLocaleString()}</b> open
        </span>
      </div>
    </div>
  );
}

const stampColor: Record<string, string> = {
  merge: "text-merge",
  separate: "text-foreground",
  needs_research: "text-defer",
  defer: "text-defer"
};

/**
 * Decorative "slam" stamp shown over the verdict card the instant a decision is
 * saved. The caller bumps `fireKey` on each save; mounting with that key as the
 * React key replays the CSS animation exactly once. Suppressed under
 * prefers-reduced-motion.
 */
export function DecisionStamp({ label, action, fireKey }: { label: string; action: string; fireKey: number }) {
  if (fireKey <= 0) return null;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    return null;
  }
  return (
    <span key={fireKey} aria-hidden className={cn("atlas-stamp", stampColor[action] || "text-foreground")}>
      {label}
    </span>
  );
}
