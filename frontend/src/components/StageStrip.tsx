import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { cn } from "../lib/utils";

export type StageState = "done" | "active" | "todo" | "locked";

export type Stage = {
  key: string;
  label: string;
  state: StageState;
  detail?: string;
  to?: string;
};

const ordinal = (index: number) => String(index + 1).padStart(2, "0");

const markerClass: Record<StageState, string> = {
  done: "border-merge bg-merge/10 text-merge",
  active: "border-signal bg-signal text-signal-foreground",
  todo: "border-border text-muted-foreground",
  locked: "border-border text-muted-foreground"
};

/**
 * The end-to-end operator workflow — Source → Process → Adjudicate → Finalize —
 * rendered as a single orientation strip so the operator always knows where
 * they are. `compact` renders a slim inline variant for dense headers; the full
 * variant renders labelled stage cards with connectors.
 */
export function StageStrip({
  stages,
  compact = false,
  className
}: {
  stages: Stage[];
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <ol className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1", className)} aria-label="Workflow progress">
        {stages.map((stage, index) => (
          <li key={stage.key} className="flex items-center gap-1.5">
            {index > 0 ? <span aria-hidden className="text-border">/</span> : null}
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
                stage.state === "active" && "bg-signal/12 text-signal",
                stage.state === "done" && "text-merge",
                (stage.state === "todo" || stage.state === "locked") && "text-muted-foreground"
              )}
              aria-current={stage.state === "active" ? "step" : undefined}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  stage.state === "active" && "bg-signal atlas-pulse",
                  stage.state === "done" && "bg-merge",
                  (stage.state === "todo" || stage.state === "locked") && "bg-muted-foreground/40"
                )}
              />
              {stage.label}
            </span>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <ol
      className={cn(
        "grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-2 sm:grid-cols-2 lg:grid-cols-4",
        className
      )}
      aria-label="Workflow progress"
    >
      {stages.map((stage, index) => {
        const interactive = Boolean(stage.to) && stage.state !== "locked";
        const inner = (
          <>
            <span
              className={cn(
                "grid h-9 w-9 flex-none place-items-center rounded-full border font-mono text-sm font-semibold tabular-nums",
                markerClass[stage.state]
              )}
            >
              {stage.state === "done" ? (
                <Check className="h-4 w-4" aria-hidden />
              ) : stage.state === "active" ? (
                <span className="h-2 w-2 rounded-full bg-current atlas-pulse" />
              ) : (
                ordinal(index)
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="break-words text-sm font-semibold [overflow-wrap:anywhere]">{stage.label}</span>
                {stage.state === "active" ? (
                  <span className="font-mono text-[10px] uppercase text-signal">Now</span>
                ) : null}
              </span>
              {stage.detail ? (
                <span className="mt-0.5 block break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{stage.detail}</span>
              ) : null}
            </span>
          </>
        );
        const base = cn(
          "flex items-center gap-3 rounded-lg px-3 py-2.5 transition",
          stage.state === "active" && "bg-signal/[0.06] ring-1 ring-inset ring-signal/30",
          stage.state === "locked" && "opacity-55",
          interactive && "hover:bg-accent"
        );
        return (
          <li key={stage.key} aria-current={stage.state === "active" ? "step" : undefined}>
            {interactive && stage.to ? (
              <Link to={stage.to} className={base}>
                {inner}
              </Link>
            ) : (
              <div className={base}>{inner}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
