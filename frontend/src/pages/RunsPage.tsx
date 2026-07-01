import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Filter,
  GitCompareArrows,
  History,
  ListChecks,
  Play,
  Scale,
  Search,
  type LucideIcon
} from "lucide-react";
import { compareRuns, formatPercent, getRuns, shortHash, type RunSummary } from "../lib/api";
import { Badge, Button, Card, EmptyState, MetricTile, PageHeader, StatusPanel, buttonClass } from "../components/ui";
import { openReviewCount, publicationResolvedCount, titleize } from "../lib/utils";

type BadgeTone = "green" | "amber" | "gray" | "red" | "neutral";

type RunNextAction = {
  label: string;
  detail: string;
  tone: BadgeTone;
  icon: LucideIcon;
  primaryTo: string;
  primaryLabel: string;
  primaryAriaLabel: string;
  secondaryTo?: string;
  secondaryLabel?: string;
  secondaryAriaLabel?: string;
};

function formatDelta(key: string, value: number) {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  const magnitude = Math.abs(value);
  if (key.endsWith("_percent")) return `${sign}${magnitude.toFixed(1)} pp`;
  if (Number.isInteger(value)) return `${sign}${magnitude.toLocaleString()}`;
  return `${sign}${magnitude.toFixed(1)}`;
}

function perThousand(value: number, rows: number) {
  return rows ? ((value / rows) * 1000).toFixed(1) : "0.0";
}

function perThousandNumber(value: number, rows: number) {
  return rows ? (value / rows) * 1000 : 0;
}

function formatRateDelta(value: number) {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}${Math.abs(value).toFixed(1)}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || "Unknown error");
}

function runOptionLabel(run: RunSummary) {
  const source = run.source_filename || "unknown source";
  return `${run.label} - ${run.timestamp} - ${run.source_row_count.toLocaleString()} rows - ${source} - ${shortHash(run.source_sha256)} - ${run.status}`;
}

function runStatusTone(status: string): BadgeTone {
  if (status === "complete") return "green";
  if (status === "running") return "amber";
  return "red";
}

function runNextAction(run: RunSummary): RunNextAction {
  const resolved = publicationResolvedCount(run.decision_counts);
  const openReviews = openReviewCount(run.review_count, run.decision_counts);
  if (run.status === "running") {
    return {
      label: "Monitor run",
      detail: "Pipeline is still writing outputs.",
      tone: "amber",
      icon: History,
      primaryTo: `/runs/${run.id}/overview`,
      primaryLabel: "Monitor run",
      primaryAriaLabel: `Monitor ${run.label}`
    };
  }
  if (openReviews > 0) {
    return {
      label: "Review open pairs",
      detail: `${openReviews.toLocaleString()} open / ${resolved.toLocaleString()} resolved`,
      tone: "amber",
      icon: ListChecks,
      primaryTo: `/runs/${run.id}/review`,
      primaryLabel: `Review ${openReviews.toLocaleString()} open`,
      primaryAriaLabel: `Review ${openReviews.toLocaleString()} open pairs for ${run.label}`,
      secondaryTo: `/runs/${run.id}/overview`,
      secondaryLabel: "Open dossier",
      secondaryAriaLabel: `Open dossier for ${run.label}`
    };
  }
  if (run.warnings_count > 0) {
    return {
      label: "Inspect warnings",
      detail: `${run.warnings_count.toLocaleString()} validation warnings`,
      tone: "red",
      icon: AlertTriangle,
      primaryTo: `/runs/${run.id}/overview`,
      primaryLabel: "Open dossier",
      primaryAriaLabel: `Open dossier for ${run.label}`
    };
  }
  if (run.is_smoke || run.limit_rows) {
    return {
      label: "Run full source",
      detail: "Smoke runs are not publication-grade.",
      tone: "amber",
      icon: Play,
      primaryTo: "/run",
      primaryLabel: "New full run",
      primaryAriaLabel: `Run the full source after smoke run ${run.label}`,
      secondaryTo: `/runs/${run.id}/overview`,
      secondaryLabel: "Open dossier",
      secondaryAriaLabel: `Open dossier for smoke run ${run.label}`
    };
  }
  return {
    label: "Ready for handoff",
    detail: `${resolved.toLocaleString()} resolved decisions`,
    tone: "green",
    icon: FileText,
    primaryTo: `/runs/${run.id}/overview`,
    primaryLabel: "Open dossier",
    primaryAriaLabel: `Open dossier for ${run.label}`
  };
}

function RunNextActionSummary({ action }: { action: RunNextAction }) {
  const Icon = action.icon;
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge tone={action.tone}>{action.label}</Badge>
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="mt-1 break-words text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{action.detail}</div>
    </div>
  );
}

function RunActionLinks({ action }: { action: RunNextAction }) {
  const Icon = action.icon;
  return (
    <div className="flex min-w-0 flex-wrap gap-2">
      <Link className={buttonClass({ size: "sm" })} to={action.primaryTo} aria-label={action.primaryAriaLabel}>
        <Icon className="h-4 w-4" />
        {action.primaryLabel}
      </Link>
      {action.secondaryTo ? (
        <Link
          className={buttonClass({ variant: "outline", size: "sm" })}
          to={action.secondaryTo}
          aria-label={action.secondaryAriaLabel}
        >
          {action.secondaryLabel}
          <ArrowRight className="h-4 w-4" />
        </Link>
      ) : null}
    </div>
  );
}

function TopDeltaList({ deltas }: { deltas: Record<string, number> }) {
  const entries = Object.entries(deltas)
    .sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]))
    .slice(0, 4);
  if (!entries.length) {
    return <div className="text-sm text-muted-foreground">No numeric deltas were returned for these runs.</div>;
  }
  return (
    <div className="grid gap-2">
      {entries.map(([key, value]) => (
        <div key={key} className="flex items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm">
          <span className="min-w-0 break-words text-muted-foreground [overflow-wrap:anywhere]">{titleize(key)}</span>
          <span className="csv-mono shrink-0 font-semibold">{formatDelta(key, value)}</span>
        </div>
      ))}
    </div>
  );
}

function ComparisonRunIdentity({ label, run }: { label: string; run: RunSummary }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-background p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-[11px] uppercase text-muted-foreground">{label}</div>
          <div className="mt-1 break-words font-semibold [overflow-wrap:anywhere]" title={run.label}>{run.label}</div>
        </div>
        <Badge tone={run.status === "complete" ? "green" : run.status === "running" ? "amber" : "red"}>{run.status}</Badge>
      </div>
      <div className="mt-3 grid gap-1 text-xs text-muted-foreground">
        <div className="min-w-0 break-words font-medium text-foreground [overflow-wrap:anywhere]" title={run.source_file || ""}>
          {run.source_filename || "Unknown source"}
        </div>
        <div className="csv-mono min-w-0 break-words [overflow-wrap:anywhere]">{run.source_file || "No source path recorded"}</div>
        <div className="csv-mono min-w-0 break-words [overflow-wrap:anywhere]">{run.source_sha256 || "Checksum unavailable"}</div>
        <div>{run.source_row_count.toLocaleString()} source rows</div>
      </div>
    </div>
  );
}

function RunComparisonDossier({
  leftRun,
  rightRun,
  deltas
}: {
  leftRun: RunSummary;
  rightRun: RunSummary;
  deltas: Record<string, number>;
}) {
  const leftOpen = openReviewCount(leftRun.review_count, leftRun.decision_counts);
  const rightOpen = openReviewCount(rightRun.review_count, rightRun.decision_counts);
  const reviewRateDelta = perThousandNumber(rightRun.review_count, rightRun.source_row_count) - perThousandNumber(leftRun.review_count, leftRun.source_row_count);
  const autoRateDelta =
    perThousandNumber(rightRun.auto_duplicate_edges, rightRun.source_row_count) -
    perThousandNumber(leftRun.auto_duplicate_edges, leftRun.source_row_count);
  const openDelta = rightOpen - leftOpen;
  const warningDelta = rightRun.warnings_count - leftRun.warnings_count;
  const differentSampleSize = leftRun.source_row_count !== rightRun.source_row_count;
  const differentSource =
    Boolean(leftRun.source_sha256 && rightRun.source_sha256 && leftRun.source_sha256 !== rightRun.source_sha256) ||
    Boolean(leftRun.source_file && rightRun.source_file && leftRun.source_file !== rightRun.source_file);
  const trustTone = differentSource ? "red" : differentSampleSize ? "amber" : "green";
  const trustTitle = differentSource
    ? "Different source files or checksums"
    : differentSampleSize
      ? "Different row counts"
      : "Comparable source fingerprint";
  const reviewDirection =
    reviewRateDelta > 0.05
      ? "Review workload increased after normalization."
      : reviewRateDelta < -0.05
        ? "Review workload decreased after normalization."
        : "Review workload is effectively unchanged after normalization.";

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_22rem]">
        <ComparisonRunIdentity label="From" run={leftRun} />
        <ComparisonRunIdentity label="To" run={rightRun} />
        <StatusPanel
          title={
            <span className="inline-flex items-center gap-2">
              {trustTone === "green" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              {trustTitle}
            </span>
          }
          tone={trustTone}
        >
          <div className="grid gap-1">
            <p>
              {differentSource
                ? "Confirm the dataset change is intentional before using tuning metrics from this comparison."
                : differentSampleSize
                  ? "Use rates for tuning comparisons; raw count deltas reflect sample size too."
                  : "Counts and rates can be interpreted against the same recorded input fingerprint."}
            </p>
            {differentSource && differentSampleSize ? (
              <p>
                <b>Different row counts:</b> use rates for tuning comparisons; raw count deltas reflect sample size too.
              </p>
            ) : null}
          </div>
        </StatusPanel>
      </div>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="rounded-lg border border-border bg-background p-4">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border">
              <Scale className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold">Normalized workload</h3>
              <p className="mt-1 text-sm text-muted-foreground">{reviewDirection}</p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-md bg-accent p-3">
              <div className="text-xs text-muted-foreground">Review pairs per 1k rows</div>
              <div className="mt-1 text-xl font-semibold">
                {perThousand(leftRun.review_count, leftRun.source_row_count)}{" -> "}
                {perThousand(rightRun.review_count, rightRun.source_row_count)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{formatRateDelta(reviewRateDelta)} per 1k</div>
            </div>
            <div className="rounded-md bg-accent p-3">
              <div className="text-xs text-muted-foreground">Auto edges per 1k rows</div>
              <div className="mt-1 text-xl font-semibold">
                {perThousand(leftRun.auto_duplicate_edges, leftRun.source_row_count)}{" -> "}
                {perThousand(rightRun.auto_duplicate_edges, rightRun.source_row_count)}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{formatRateDelta(autoRateDelta)} per 1k</div>
            </div>
            <div className="rounded-md bg-accent p-3">
              <div className="text-xs text-muted-foreground">Compared samples</div>
              <div className="mt-1 text-xl font-semibold">
                {leftRun.source_row_count.toLocaleString()}{" -> "}{rightRun.source_row_count.toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">source rows</div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-background p-4">
          <h3 className="font-semibold">Largest returned deltas</h3>
          <p className="mt-1 text-sm text-muted-foreground">Sorted by absolute change so tuning shifts are easier to scan.</p>
          <div className="mt-3">
            <TopDeltaList deltas={deltas} />
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-md border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Open review change</div>
          <div className="mt-1 text-xl font-semibold">{formatDelta("open_review", openDelta)}</div>
          <div className="mt-1 text-xs text-muted-foreground">{leftOpen.toLocaleString()}{" -> "}{rightOpen.toLocaleString()} open</div>
        </div>
        <div className="rounded-md border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Warning change</div>
          <div className="mt-1 text-xl font-semibold">{formatDelta("warnings_count", warningDelta)}</div>
          <div className="mt-1 text-xs text-muted-foreground">{leftRun.warnings_count.toLocaleString()}{" -> "}{rightRun.warnings_count.toLocaleString()} warnings</div>
        </div>
        <div className="rounded-md border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Review decisions</div>
          <div className="mt-1 text-xl font-semibold">
            {leftRun.review_decisions_count.toLocaleString()}{" -> "}{rightRun.review_decisions_count.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">saved decisions</div>
        </div>
      </div>
    </div>
  );
}

function DecisionDeltaGrid({ decisionDeltas }: { decisionDeltas: Record<string, number> }) {
  const entries = Object.entries(decisionDeltas);
  if (!entries.length) return null;
  return (
    <div className="grid gap-3">
      <div className="text-sm font-medium">Decision mix changed</div>
      <div className="grid gap-3 md:grid-cols-3">
        {entries.map(([key, value]) => (
          <div key={key} className="rounded-md bg-accent p-3">
            <div className="text-xs text-muted-foreground">{titleize(key)}</div>
            <div className="mt-1 text-xl font-semibold">{formatDelta(key, value)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RunsPage() {
  const runs = useQuery({ queryKey: ["runs"], queryFn: getRuns, refetchInterval: 5000 });
  const [q, setQ] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const compare = useQuery({
    queryKey: ["compare", left, right],
    queryFn: () => compareRuns(left, right),
    enabled: Boolean(left && right && left !== right)
  });
  const allRuns = runs.data || [];
  const filtered = useMemo(() => {
    const needle = q.toLowerCase();
    return allRuns.filter((run) => {
      const openReviews = openReviewCount(run.review_count, run.decision_counts);
      if (openOnly && openReviews <= 0) return false;
      return [
        run.id,
        run.label,
        run.timestamp,
        run.status,
        run.source_file,
        run.source_filename,
        run.source_sha256,
        run.source_encoding
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [allRuns, openOnly, q]);
  const hasRuns = allRuns.length > 0;
  const hasActiveFilters = Boolean(q || openOnly);
  const totalOpenReview = allRuns.reduce((total, run) => total + openReviewCount(run.review_count, run.decision_counts), 0);
  const totalWarnings = allRuns.reduce((total, run) => total + run.warnings_count, 0);
  const completeRuns = allRuns.filter((run) => run.status === "complete").length;
  const latestRun = allRuns[0];
  const selectedLeftRun = allRuns.find((run) => run.id === left);
  const selectedRightRun = allRuns.find((run) => run.id === right);
  const hasComparisonSelection = Boolean(left || right);
  const clearFilters = () => {
    setQ("");
    setOpenOnly(false);
  };
  const comparisonPanel = (
    <Card className="p-4">
      <div className="mb-4 flex items-start gap-3 border-b border-border pb-4">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
          <History className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        </div>
        <div>
          <h2 className="font-semibold">Run comparison</h2>
          <p className="mt-1 text-sm text-muted-foreground">Normalize tuning comparisons by row count before using raw deltas.</p>
        </div>
      </div>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <label className="grid min-w-0 flex-1 gap-2">
          <span className="text-sm font-medium">Compare from</span>
          <select className="h-10 w-full min-w-0 max-w-full truncate rounded-md border border-border bg-background px-3" value={left} onChange={(event) => setLeft(event.target.value)}>
            <option value="">Select run</option>
            {allRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {runOptionLabel(run)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 flex-1 gap-2">
          <span className="text-sm font-medium">Compare to</span>
          <select className="h-10 w-full min-w-0 max-w-full truncate rounded-md border border-border bg-background px-3" value={right} onChange={(event) => setRight(event.target.value)}>
            <option value="">Select run</option>
            {allRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {runOptionLabel(run)}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <GitCompareArrows className="h-4 w-4" />
          KPI deltas appear after selecting two different runs.
        </div>
      </div>
      {!compare.data && hasComparisonSelection ? (
        <div className="mt-4 grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">Selected comparison inputs</div>
            {left && right && left === right ? <Badge tone="amber">Same run selected</Badge> : null}
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {selectedLeftRun ? (
              <ComparisonRunIdentity label="From selection" run={selectedLeftRun} />
            ) : (
              <StatusPanel title="Choose a run to compare from" tone="neutral">
                Select the earlier or baseline run for the left side of the comparison.
              </StatusPanel>
            )}
            {selectedRightRun ? (
              <ComparisonRunIdentity label="To selection" run={selectedRightRun} />
            ) : (
              <StatusPanel title="Choose a run to compare against" tone="neutral">
                Select the later or candidate run for the right side of the comparison.
              </StatusPanel>
            )}
          </div>
          {left && right && left === right ? (
            <StatusPanel title="Select two different runs" tone="amber">
              Run metrics, source fingerprints, and decision deltas only update when the selected runs are different.
            </StatusPanel>
          ) : null}
        </div>
      ) : null}
      {compare.isLoading ? (
        <StatusPanel title="Loading comparison" tone="neutral" className="mt-4">
          Fetching normalized deltas, source fingerprints, and decision mix changes for the selected runs.
        </StatusPanel>
      ) : null}
      {compare.error ? (
        <StatusPanel
          title="Could not compare selected runs"
          tone="red"
          className="mt-4"
          action={
            <Button variant="outline" onClick={() => compare.refetch()}>
              Retry
            </Button>
          }
        >
          {errorMessage(compare.error)}
        </StatusPanel>
      ) : null}
      {compare.data ? (
        <div className="mt-4 grid gap-4">
          {(() => {
            const comparedLeftRun = compare.data.left as RunSummary;
            const comparedRightRun = compare.data.right as RunSummary;
            return (
              <RunComparisonDossier
                leftRun={comparedLeftRun}
                rightRun={comparedRightRun}
                deltas={(compare.data.deltas as Record<string, number>) || {}}
              />
            );
          })()}
          <DecisionDeltaGrid decisionDeltas={(compare.data.decision_deltas as Record<string, number>) || {}} />
        </div>
      ) : null}
    </Card>
  );

  if (runs.error) {
    return (
      <div className="grid gap-6">
        <div>
          <h1 className="text-3xl font-semibold">Run History</h1>
        </div>
        <Card className="border-red-200 bg-red-50 p-5 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
          <div className="font-semibold">Could not load run history.</div>
          <div className="mt-1 text-sm">{errorMessage(runs.error)}</div>
          <Button variant="outline" className="mt-4" onClick={() => runs.refetch()}>
            Retry
          </Button>
        </Card>
      </div>
    );
  }

  if (!runs.isLoading && !hasRuns) {
    return (
      <div className="grid gap-6">
        <div>
          <h1 className="text-3xl font-semibold">Run History</h1>
        </div>
        <EmptyState title="No run folders yet" body="Run history appears after the pipeline writes folders under outputs/." />
      </div>
    );
  }

  return (
    <div className="reveal-stagger grid gap-6">
      <PageHeader
        eyebrow="Output ledger"
        title="Run History"
        description="Browse generated output folders, find runs that still need review, and compare tuning outcomes across datasets."
        meta={
          <>
            <Badge tone="neutral">outputs/ folders</Badge>
            {runs.isLoading ? (
              <Badge tone="amber">Loading runs</Badge>
            ) : (
              <>
                <Badge tone={totalOpenReview ? "amber" : "green"}>{totalOpenReview.toLocaleString()} open review</Badge>
                <Badge tone={totalWarnings ? "red" : "green"}>{totalWarnings.toLocaleString()} warnings</Badge>
              </>
            )}
          </>
        }
        actions={
          <Link className={buttonClass({ variant: "outline" })} to="/run">
            <Play className="h-4 w-4" />
            New run
          </Link>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Runs tracked"
          value={runs.isLoading ? "..." : allRuns.length.toLocaleString()}
          detail={runs.isLoading ? "Loading output folders" : `${completeRuns.toLocaleString()} complete`}
        />
        <MetricTile
          label="Open review pairs"
          value={runs.isLoading ? "..." : totalOpenReview.toLocaleString()}
          detail={runs.isLoading ? "Waiting for run summaries" : "Across all visible run folders"}
          tone={!runs.isLoading && totalOpenReview ? "amber" : "green"}
        />
        <MetricTile
          label="Warnings"
          value={runs.isLoading ? "..." : totalWarnings.toLocaleString()}
          detail={runs.isLoading ? "Waiting for validation reports" : "Requires validation-report review"}
          tone={!runs.isLoading && totalWarnings ? "red" : "neutral"}
        />
        <MetricTile
          label="Latest run rows"
          value={runs.isLoading ? "..." : latestRun?.source_row_count.toLocaleString() || "0"}
          detail={runs.isLoading ? "Loading latest run" : latestRun ? `${latestRun.label} - ${latestRun.source_filename || "unknown source"}` : "No run selected"}
        />
      </div>

      <Card className="p-4">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,420px)] lg:items-center">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <Filter className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div>
              <div className="font-semibold">Run filters</div>
              <p className="mt-1 text-sm text-muted-foreground">Search labels, IDs, timestamps, source filenames, checksums, and status values.</p>
            </div>
          </div>
          <div className="grid gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <input
                aria-label="Filter runs"
                className="h-10 w-full rounded-md border border-border bg-background pl-9 pr-3"
                placeholder="Filter runs"
                value={q}
                onChange={(event) => setQ(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={openOnly} onChange={(event) => setOpenOnly(event.target.checked)} />
              Open review work only
            </label>
          </div>
        </div>
      </Card>

      <section className="flex flex-col justify-between gap-3 border-b border-border pb-4 md:flex-row md:items-end">
        <div>
          <h2 className="font-semibold">Run inventory</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Use the next-action lane for review, warning inspection, or handoff work; comparison controls stay below the inventory.
          </p>
        </div>
        <Badge tone={hasActiveFilters ? "amber" : "neutral"}>
          {runs.isLoading ? "Loading runs" : `${filtered.length.toLocaleString()} shown`}
        </Badge>
      </section>

      {!runs.isLoading && !filtered.length ? (
        <EmptyState
          title="No runs match the filters"
          body={hasActiveFilters ? "Clear the current search and review-work filter to return to run history." : "Run history appears after the pipeline writes folders under outputs/."}
          action={
            hasActiveFilters ? (
              <Button variant="outline" onClick={clearFilters}>
                Reset filters
              </Button>
            ) : null
          }
        />
      ) : null}

      {filtered.length ? (
        <div className="grid gap-3 lg:hidden">
          {filtered.map((run) => {
            const resolved = publicationResolvedCount(run.decision_counts);
            const openReviews = openReviewCount(run.review_count, run.decision_counts);
            const nextAction = runNextAction(run);
            return (
              <Card key={run.id} className="grid gap-3 p-4">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium">{run.label}</div>
                    <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{run.id}</div>
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-2">
                    {run.is_smoke || run.limit_rows ? <Badge tone="amber">Smoke</Badge> : null}
                    <Badge tone={runStatusTone(run.status)}>{run.status}</Badge>
                  </div>
                </div>
                <div className="grid min-w-0 gap-2 text-sm">
                  <div className="min-w-0">
                    <div className="text-xs text-muted-foreground">Source</div>
                    <div className="break-words font-medium [overflow-wrap:anywhere]" title={run.source_file || ""}>
                      {run.source_filename || "Unknown source"}
                    </div>
                    <div className="csv-mono break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {run.source_file || "No source path recorded"}
                    </div>
                    <div className="csv-mono break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {run.source_sha256 || "Checksum unavailable"}
                    </div>
                  </div>
                  <div className="grid min-w-0 grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Rows</div>
                      <div>{run.source_row_count.toLocaleString()}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs text-muted-foreground">Review progress</div>
                      <div>{openReviews.toLocaleString()} open / {resolved.toLocaleString()} resolved</div>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="font-mono text-[11px] uppercase text-muted-foreground">Next action</div>
                  <div className="mt-2">
                    <RunNextActionSummary action={nextAction} />
                  </div>
                </div>
                <div>
                  <RunActionLinks action={nextAction} />
                </div>
              </Card>
            );
          })}
        </div>
      ) : null}

      {filtered.length ? (
        <Card className="hidden overflow-hidden lg:block">
          <div className="scrollbar-thin overflow-auto">
            <table className="w-full min-w-[1240px] text-left text-sm">
              <thead className="bg-accent">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Label</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Rows</th>
                  <th className="px-4 py-3 font-medium">Auto-merged</th>
                  <th className="px-4 py-3 font-medium">Review progress</th>
                  <th className="px-4 py-3 font-medium">Warnings</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Next action</th>
                  <th className="px-4 py-3 font-medium">Workflow</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((run) => {
                  const resolved = publicationResolvedCount(run.decision_counts);
                  const openReviews = openReviewCount(run.review_count, run.decision_counts);
                  const nextAction = runNextAction(run);
                  return (
                    <tr key={run.id} className="border-t border-border hover:bg-accent/60">
                      <td className="px-4 py-3">{run.timestamp}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-words font-medium [overflow-wrap:anywhere]">{run.label}</span>
                          {run.is_smoke || run.limit_rows ? <Badge tone="amber">Smoke</Badge> : null}
                        </div>
                        <div className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{run.id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="max-w-[320px] break-words font-medium [overflow-wrap:anywhere]" title={run.source_file || ""}>
                          {run.source_filename || "Unknown source"}
                        </div>
                        <div className="csv-mono max-w-[360px] break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {run.source_file || "No source path recorded"}
                        </div>
                        <div className="csv-mono max-w-[360px] break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {run.source_sha256 || "Checksum unavailable"}
                        </div>
                      </td>
                      <td className="px-4 py-3">{run.source_row_count.toLocaleString()}</td>
                      <td className="px-4 py-3">{formatPercent(run.auto_merge_percent)}</td>
                      <td className="px-4 py-3">
                        <div>{openReviews.toLocaleString()} open</div>
                        <div className="text-xs text-muted-foreground">{resolved.toLocaleString()} resolved / {run.review_count.toLocaleString()} total</div>
                      </td>
                      <td className="px-4 py-3">{run.warnings_count}</td>
                      <td className="px-4 py-3">
                        <Badge tone={runStatusTone(run.status)}>{run.status}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <RunNextActionSummary action={nextAction} />
                      </td>
                      <td className="px-4 py-3">
                        <RunActionLinks action={nextAction} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {comparisonPanel}
    </div>
  );
}
