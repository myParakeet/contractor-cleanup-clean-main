import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  FileSearch,
  FileSpreadsheet,
  FolderOpen,
  GitCompareArrows,
  ListChecks,
  Play,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Table2
} from "lucide-react";
import { getRuns, getSource } from "../lib/api";
import { openReviewCount, publicationResolvedCount } from "../lib/utils";
import { useUiStore } from "../state/uiStore";
import { Badge, Button, Card, EmptyState, KpiCard, MetricTile, PageHeader, ProgressMeter, Skeleton, StatusPanel } from "../components/ui";
import { StageStrip, type Stage } from "../components/StageStrip";
import { RevealStatusMessage, useRevealPath } from "../lib/useRevealPath";

const glossary = [
  ["Blocking rule", "A guarded way to decide which row pairs are worth scoring."],
  ["Candidate pair", "Two source rows Splink scored as possible duplicates."],
  ["Jaro-Winkler threshold", "A 0 to 1 text-similarity cutoff for fuzzy names and addresses."],
  ["Match probability", "Splink's estimate that a candidate pair is a duplicate."],
  ["Auto duplicate", "A pair the pipeline can merge automatically using score plus deterministic evidence."],
  ["Review queue", "Pairs that need a person to decide before merging."],
  ["Cluster", "A connected set of automatically merged source rows."],
  ["Survivor row", "The source row chosen as the canonical draft for a cluster."]
];

function Sparkline({ runs }: { runs: { auto_merge_percent: number; status?: string }[] }) {
  const values = runs
    .filter((run) => run.status === "complete")
    .slice(0, 10)
    .reverse()
    .map((run) => Number(run.auto_merge_percent || 0));
  if (!values.length) return <div className="h-14 rounded-md bg-muted" />;
  const points = values
    .map((value, index) => {
      const x = (index / Math.max(values.length - 1, 1)) * 220;
      const y = 52 - (Math.min(Math.max(value, 0), 100) / 100) * 46;
      return `${x},${y}`;
    })
    .join(" ");
  return (
    <svg viewBox="0 0 220 58" className="h-16 w-full" role="img" aria-label="Auto-duplicate edge share trend for recent completed runs">
      <polyline fill="none" stroke="currentColor" strokeWidth="3" points={points} className="text-primary" />
    </svg>
  );
}

function fileName(path: string | undefined) {
  return path?.split(/[\\/]/).filter(Boolean).pop() || path || "";
}

function joinPath(base: string, filename: string) {
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${filename}`;
}

function decisionParkedCount(decisionCounts: Record<string, unknown> | undefined) {
  return Number(decisionCounts?.defer || 0) + Number(decisionCounts?.needs_research || 0);
}

export function HomePage() {
  const navigate = useNavigate();
  const source = useQuery({ queryKey: ["source"], queryFn: getSource });
  const runs = useQuery({ queryKey: ["runs"], queryFn: getRuns });
  const runDraft = useUiStore((state) => state.runDraft);
  const setRunDraft = useUiStore((state) => state.setRunDraft);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const firstRun = (runs.data?.length || 0) === 0;
  const lastRun = runs.data?.[0];
  const sourcePath = runDraft.sourcePath || source.data?.path || "";
  const selectedSource =
    source.data?.candidate_details?.find((candidate) => candidate.path === sourcePath) ||
    (!sourcePath || sourcePath === source.data?.path ? source.data : undefined);
  const sourceReady = Boolean(selectedSource?.exists && !selectedSource?.error && selectedSource?.format?.valid !== false);
  const sourceHasFormatIssue = Boolean(selectedSource?.exists && selectedSource?.format?.valid === false);

  useEffect(() => {
    if (!source.data?.path) return;
    if (!runDraft.sourcePath || !source.data.candidates.includes(runDraft.sourcePath)) {
      setRunDraft({ sourcePath: source.data.path });
    }
  }, [runDraft.sourcePath, setRunDraft, source.data?.candidates, source.data?.path]);

  const startSmoke = () => {
    setRunDraft({ label: "first_smoke", limitRows: "500", encoding: "", sourcePath });
    const params = new URLSearchParams({ label: "first_smoke", limit_rows: "500" });
    if (sourcePath) params.set("source_path", sourcePath);
    navigate(`/run?${params.toString()}`);
  };

  if (source.isLoading || runs.isLoading) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-14" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (firstRun) {
    const firstRunStages: Stage[] = [
      {
        key: "source",
        label: "Source",
        state: sourceReady ? "done" : "active",
        detail: sourceReady ? fileName(sourcePath) || "Ready" : "Confirm the CSV"
      },
      { key: "process", label: "Process", state: sourceReady ? "active" : "todo", detail: "Run the pipeline" },
      { key: "adjudicate", label: "Adjudicate", state: "locked", detail: "Unlocks after a run" },
      { key: "finalize", label: "Finalize", state: "locked", detail: "Publish unique CSV" }
    ];
    return (
      <div className="reveal-stagger grid gap-6">
        <PageHeader
          eyebrow="DOE Contractor Cleanup · First run"
          title="Get started"
          description="Confirm the raw contractor CSV, run a bounded smoke test, then inspect review and publication-readiness outputs. Nothing is changed in the source file."
          meta={
            <>
              <Badge tone={sourceReady ? "green" : sourceHasFormatIssue ? "red" : "amber"}>
                {sourceReady ? "Source ready" : sourceHasFormatIssue ? "Format issue" : "Source needed"}
              </Badge>
              <Badge tone="neutral">Smoke test first</Badge>
              <Badge tone="neutral">Raw input read-only</Badge>
            </>
          }
        />

        <StageStrip stages={firstRunStages} />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricTile
            label="Source rows"
            value={selectedSource?.row_count?.toLocaleString() || "0"}
            detail={selectedSource?.exists ? "Detected source row count" : "Waiting for a CSV under data/raw/current_dataset"}
            tone={sourceReady ? "green" : "neutral"}
          />
          <MetricTile
            label="Columns"
            value={selectedSource?.column_count?.toLocaleString() || "0"}
            detail={selectedSource?.format ? `${selectedSource.format.expected_column_count.toLocaleString()} expected core columns` : "Format metadata pending"}
          />
          <MetricTile
            label="Encoding"
            value={selectedSource?.encoding || "Unknown"}
            detail={`SHA256 ${selectedSource?.sha256 || "Unavailable"}`}
          />
          <MetricTile
            label="Format"
            value={selectedSource?.format?.valid === false ? "Issue" : sourceReady ? "OK" : "Pending"}
            detail={selectedSource?.format?.message || "Source profile not loaded"}
            tone={selectedSource?.format?.valid === false ? "red" : sourceReady ? "green" : "amber"}
          />
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <FileSearch className="h-4 w-4" aria-hidden="true" />
                Step 1
              </div>
              {sourceReady ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : sourceHasFormatIssue ? (
                <Badge tone="red">Format issue</Badge>
              ) : (
                <Badge tone="red">Missing</Badge>
              )}
            </div>
            <h2 className="mt-3 text-xl font-semibold">Confirm source</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {sourceHasFormatIssue
                ? "The selected CSV is present but does not match the expected contractor format."
                : selectedSource?.exists
                  ? "Detected the current contractor CSV."
                  : "Place the source CSV under data/raw/current_dataset/."}
            </p>
            <div className="mt-4 rounded-md bg-accent p-3 text-sm">
              {source.data?.candidates?.length && source.data.candidates.length > 1 ? (
                <select
                  aria-label="First-run source dataset"
                  className="h-10 w-full min-w-0 max-w-full truncate rounded-md border border-border bg-background px-3"
                  value={sourcePath}
                  onChange={(event) => setRunDraft({ sourcePath: event.target.value })}
                >
                  {source.data.candidates.map((candidate) => (
                    <option key={candidate} value={candidate}>
                      {fileName(candidate)}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="break-words [overflow-wrap:anywhere]" title={sourcePath}>
                  {sourcePath}
                </div>
              )}
              <div className="mt-3 rounded-md border border-border bg-background p-3">
                <div className="text-xs font-medium uppercase text-muted-foreground">Selected source fingerprint</div>
                <div className="mt-1 break-words font-medium [overflow-wrap:anywhere]">{fileName(sourcePath) || "No source selected"}</div>
                <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {sourcePath || "No source path selected"}
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span className="csv-mono">
                    {selectedSource?.row_count?.toLocaleString() || "No"} rows - {selectedSource?.encoding || "unknown encoding"}
                  </span>
                  <span className="csv-mono min-w-0 break-words [overflow-wrap:anywhere]">
                    SHA256 {selectedSource?.sha256 || "Unavailable"}
                  </span>
                </div>
              </div>
              {selectedSource?.format ? (
                <div className="mt-3 flex flex-wrap items-start gap-2">
                  <Badge tone={selectedSource.format.valid ? "green" : "red"}>
                    {selectedSource.format.valid ? "Format OK" : "Format issue"}
                  </Badge>
                  <div className={selectedSource.format.valid ? "text-sm text-muted-foreground" : "text-sm text-red-600"}>
                    {selectedSource.format.message}
                  </div>
                </div>
              ) : null}
              {selectedSource?.format?.missing_required_columns?.length ? (
                <div className="mt-2 text-sm text-red-600">
                  Missing: {selectedSource.format.missing_required_columns.slice(0, 4).join(", ")}
                  {selectedSource.format.missing_required_columns.length > 4 ? "..." : ""}
                </div>
              ) : null}
              {selectedSource?.format?.extra_columns?.length ? (
                <div className="mt-2 text-sm text-muted-foreground">
                  Extra columns preserved: {selectedSource.format.extra_columns.slice(0, 4).join(", ")}
                  {selectedSource.format.extra_columns.length > 4 ? "..." : ""}
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => source.refetch()} disabled={source.isFetching}>
                  <RefreshCw className="h-4 w-4" />
                  {source.isFetching ? "Refreshing" : "Refresh list"}
                </Button>
                {source.data?.directory ? (
                  <>
                    <Button variant="outline" size="sm" onClick={() => reveal(source.data?.directory || "", "source folder")}>
                      <FolderOpen className="h-4 w-4" />
                      Open source folder
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => copyPath(source.data?.directory || "", "source folder path")}>
                      <ClipboardCopy className="h-4 w-4" />
                      Copy folder path
                    </Button>
                  </>
                ) : null}
              </div>
              {source.isFetching && !source.isLoading ? (
                <div className="mt-2 text-sm text-muted-foreground">Checking source CSVs and format metadata...</div>
              ) : null}
              <RevealStatusMessage status={revealStatus} className="mt-4" />
            </div>
          </Card>

          <Card className="p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Play className="h-4 w-4" aria-hidden="true" />
              Step 2
            </div>
            <h2 className="mt-3 text-xl font-semibold">Run a smoke test</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              It is a 30-second preview so you can see if the output looks reasonable before running the full selected CSV.
            </p>
            <Button variant="signal" className="mt-5 w-full" onClick={startSmoke} disabled={!sourceReady}>
              <Play className="h-4 w-4" />
              Run 500-row smoke test
            </Button>
          </Card>

          <Card className="p-5 opacity-80">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Table2 className="h-4 w-4" aria-hidden="true" />
              Step 3
            </div>
            <h2 className="mt-3 text-xl font-semibold">Review and decide</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The pipeline auto-merges what it is confident about and leaves the rest for the Review page.
            </p>
            <Button className="mt-5 w-full" variant="outline" disabled>
              Review unlocks after a run
            </Button>
          </Card>
        </div>

        <StatusPanel
          title={
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              What this tool does not do
            </span>
          }
          tone="neutral"
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>It does not geocode.</div>
            <div>It does not edit source files.</div>
            <div>It does not auto-publish.</div>
            <div>A smoke test is not publication validation.</div>
          </div>
        </StatusPanel>

        <Card className="p-5">
          <button
            type="button"
            className="flex w-full items-center justify-between text-left font-semibold"
            onClick={() => setGlossaryOpen((open) => !open)}
          >
            Glossary
            <ChevronDown className={`h-4 w-4 transition ${glossaryOpen ? "rotate-180" : ""}`} />
          </button>
          {glossaryOpen ? (
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {glossary.map(([term, definition]) => (
                <div key={term} className="rounded-md border border-border p-3">
                  <div className="font-medium">{term}</div>
                  <div className="mt-1 text-sm text-muted-foreground">{definition}</div>
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      </div>
    );
  }

  if (!lastRun) {
    return <EmptyState title="No runs found" body="Run folders will appear here after the first pipeline run." />;
  }
  const lastRunOpenReview = openReviewCount(lastRun.review_count, lastRun.decision_counts);
  const lastRunResolvedReview = publicationResolvedCount(lastRun.decision_counts);
  const lastRunParkedReview = decisionParkedCount(lastRun.decision_counts);
  const lastRunIsSmoke = Boolean(lastRun.is_smoke || lastRun.limit_rows);
  const lastRunComplete = lastRun.status === "complete";
  const lastRunRunning = lastRun.status === "running";
  const lastRunTerminalProblem = !lastRunComplete && !lastRunRunning;
  const dashboardStages: Stage[] = [
    { key: "source", label: "Source", state: "done", detail: `${lastRun.source_row_count.toLocaleString()} rows` },
    {
      key: "process",
      label: "Process",
      state: lastRunComplete ? "done" : lastRunRunning ? "active" : "locked",
      detail: lastRunComplete ? `${lastRun.auto_merge_percent}% auto-duplicate edges` : lastRunRunning ? "Run in progress" : "Run did not complete"
    },
    {
      key: "adjudicate",
      label: "Adjudicate",
      state: !lastRunComplete ? "locked" : lastRunOpenReview > 0 ? "active" : "done",
      detail: !lastRunComplete ? "Unlocks after completion" : lastRunOpenReview > 0 ? `${lastRunOpenReview.toLocaleString()} open pairs` : "All pairs resolved"
    },
    {
      key: "finalize",
      label: "Finalize",
      state: !lastRunComplete || lastRunIsSmoke ? "locked" : lastRunOpenReview > 0 ? "todo" : "active",
      detail: !lastRunComplete ? "Run must complete" : lastRunIsSmoke ? "Full run required" : "Publish unique CSV"
    }
  ];
  const outputFileCount = lastRun.files ? Object.keys(lastRun.files).length : 0;
  const dashboardActions = [
    {
      label: "Inspect generated outputs",
      detail: outputFileCount ? `${outputFileCount.toLocaleString()} tracked files in the run folder` : "Open artifacts, validation report, and summaries",
      value: outputFileCount ? `${outputFileCount.toLocaleString()} files` : "Artifacts",
      to: `/runs/${lastRun.id}/overview`,
      icon: FileSpreadsheet
    },
    {
      label: lastRunOpenReview ? "Resolve review queue" : "Audit review decisions",
      detail: lastRunOpenReview
        ? `${lastRunOpenReview.toLocaleString()} unresolved or parked pairs block publication`
        : `${lastRunResolvedReview.toLocaleString()} merge/separate decisions are recorded`,
      value: `${lastRunOpenReview.toLocaleString()} open`,
      to: `/runs/${lastRun.id}/review`,
      icon: ListChecks
    },
    {
      label: "Run another pass",
      detail: "Launch a bounded smoke test or full selected-source run",
      value: "Pipeline",
      to: "/run",
      icon: Play
    },
    {
      label: "Adjust parameters",
      detail: "Tune thresholds, aliases, and blocking rules before the next run",
      value: "Config",
      to: "/configure",
      icon: Settings2
    },
    {
      label: "Compare run history",
      detail: "Check whether tuning changed review rate, warnings, and auto-duplicate edge share",
      value: "History",
      to: "/runs",
      icon: GitCompareArrows
    }
  ];

  return (
    <div className="reveal-stagger grid gap-6">
      <PageHeader
        eyebrow="Latest run"
        title={lastRun.label}
        description={lastRun.source_filename || lastRun.source_file || "Most recent generated output folder"}
        meta={
          <>
            <Badge tone={lastRun.status === "complete" ? "green" : lastRun.status === "running" ? "amber" : "red"}>
              {lastRun.status}
            </Badge>
            {lastRunIsSmoke ? <Badge tone="amber">Smoke run</Badge> : null}
            <Badge tone={lastRunOpenReview ? "amber" : "green"}>{lastRunOpenReview.toLocaleString()} open review</Badge>
            <Badge tone={lastRun.warnings_count ? "red" : "green"}>{lastRun.warnings_count.toLocaleString()} warnings</Badge>
          </>
        }
      />
      <RevealStatusMessage status={revealStatus} />

      <StageStrip stages={dashboardStages} />

      <section aria-label="Latest run actions" className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        {dashboardActions.map((action) => {
          const Icon = action.icon;
          return (
            <Link
              key={action.label}
              to={action.to}
              className="group min-w-0 rounded-lg border border-border bg-card p-4 text-card-foreground transition hover:border-foreground hover:bg-accent"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                  <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                </div>
                <ArrowRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5" aria-hidden="true" />
              </div>
              <div className="mt-4 text-xs font-medium uppercase text-muted-foreground">{action.value}</div>
              <div className="mt-1 font-semibold">{action.label}</div>
              <p className="mt-2 break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">{action.detail}</p>
            </Link>
          );
        })}
      </section>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Source rows" value={lastRun.source_row_count.toLocaleString()} />
        <KpiCard
          label="Auto duplicate edges"
          value={lastRunComplete ? `${lastRun.auto_merge_percent}%` : "N/A"}
          detail="Edge-classification share, not a record merge rate"
          tone={lastRunComplete ? "green" : lastRunTerminalProblem ? "red" : "neutral"}
        />
        <KpiCard
          label="Open review"
          value={lastRunOpenReview.toLocaleString()}
          detail={`${lastRunResolvedReview.toLocaleString()} resolved`}
          tone={lastRunOpenReview ? "amber" : "green"}
        />
        <KpiCard label="Warnings" value={lastRun.warnings_count.toLocaleString()} tone={lastRun.warnings_count ? "red" : "neutral"} />
      </div>

      <StatusPanel
        title={
          lastRunTerminalProblem
            ? "Latest run did not complete"
            : lastRunRunning
              ? "Latest run is still running"
              : lastRunIsSmoke
                ? "Latest run is a smoke test"
                : lastRunOpenReview > 0
                  ? "Open review work is the next gate"
                  : lastRun.warnings_count
                    ? "Warnings need operator review"
                    : "Latest run is ready for final inspection"
        }
        tone={lastRunTerminalProblem ? "red" : lastRunRunning || lastRunIsSmoke || lastRunOpenReview > 0 ? "amber" : lastRun.warnings_count ? "red" : "green"}
      >
        <div className="grid gap-4">
          <p>
            {lastRunTerminalProblem
              ? `The latest run status is ${lastRun.status}. Resolve the failure or rerun before using its artifacts for handoff.`
              : lastRunRunning
                ? "The pipeline is still running. Wait for completion before reviewing or finalizing outputs."
                : lastRunIsSmoke
              ? "This row-limited smoke run is useful for tuning checks, but it cannot be finalized for publication. Run the full selected CSV before handoff."
              : lastRunOpenReview > 0
              ? `${lastRunOpenReview.toLocaleString()} candidate pairs still need adjudication before publication-ready finalization.`
              : lastRun.warnings_count
                ? `${lastRun.warnings_count.toLocaleString()} warnings were recorded; inspect the validation report before finalizing.`
                : "No open Merge/Separate review work or warnings are recorded for the latest run."}
          </p>
          <ProgressMeter resolved={lastRunResolvedReview} parked={lastRunParkedReview} total={lastRun.review_count} />
          <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
            <div className="rounded-md border border-border/60 bg-background/60 p-2">
              <div className="font-semibold text-foreground">{lastRunResolvedReview.toLocaleString()} resolved pairs</div>
              <div>Merge or Separate decisions</div>
            </div>
            <div className="rounded-md border border-border/60 bg-background/60 p-2">
              <div className="font-semibold text-foreground">{lastRunParkedReview.toLocaleString()} parked pairs</div>
              <div>Deferred or research-needed</div>
            </div>
            <div className="rounded-md border border-border/60 bg-background/60 p-2">
              <div className="font-semibold text-foreground">{lastRun.review_count.toLocaleString()} total review pairs</div>
              <div>Original queue size</div>
            </div>
          </div>
          <div className="rounded-md border border-border/60 bg-background/60 p-3">
            <div className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              Output folder
            </div>
            <div className="csv-mono mt-2 break-words text-sm [overflow-wrap:anywhere]">{lastRun.path}</div>
          </div>
          <div className="rounded-md border border-border/60 bg-background/60 p-3">
            <div className="flex items-center gap-2 text-xs font-medium uppercase text-muted-foreground">
              <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
              Source fingerprint
            </div>
            <div className="mt-2 break-words text-sm font-medium [overflow-wrap:anywhere]">
              {lastRun.source_filename || lastRun.source_file || "Unknown source"}
            </div>
            <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {lastRun.source_file || "No source path recorded"}
            </div>
            <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
              SHA256 {lastRun.source_sha256 || "Unavailable"}
            </div>
          </div>
        </div>
      </StatusPanel>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card className="p-5">
          <div className="font-semibold">Auto-duplicate edge trend</div>
          <Sparkline runs={runs.data || []} />
        </Card>
        <Card className="p-5">
          <div className="flex flex-col justify-between gap-3 border-b border-border pb-4 sm:flex-row sm:items-start">
            <div className="min-w-0">
              <div className="font-semibold">Top warnings</div>
              <p className="mt-1 text-sm text-muted-foreground">Open the validation report when warnings affect publication readiness.</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => reveal(joinPath(lastRun.path, "validation_report.md"), "validation report folder")}>
                <FolderOpen className="h-4 w-4" />
                Open report
              </Button>
              <Button variant="outline" size="sm" onClick={() => copyPath(joinPath(lastRun.path, "validation_report.md"), "validation report path")}>
                <ClipboardCopy className="h-4 w-4" />
                Copy report path
              </Button>
            </div>
          </div>
          <div className="mt-3 grid gap-2 text-sm text-muted-foreground">
            {(lastRun.warnings || []).slice(0, 3).map((warning) => (
              <div key={warning} className="rounded-md bg-accent p-3">
                {warning}
              </div>
            ))}
            {!lastRun.warnings?.length ? <div>No runtime warnings were recorded.</div> : null}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => reveal(lastRun.path, "latest run folder")}>
              <FolderOpen className="h-4 w-4" />
              Open latest run folder
            </Button>
            <Button variant="outline" size="sm" onClick={() => copyPath(lastRun.path, "latest run folder path")}>
              <ClipboardCopy className="h-4 w-4" />
              Copy latest run path
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
