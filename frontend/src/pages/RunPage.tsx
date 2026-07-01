import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  Database,
  FileCheck2,
  FileText,
  FolderOpen,
  GitBranch,
  ListChecks,
  Pause,
  Play,
  RefreshCw,
  Square,
  Table2,
  Terminal
} from "lucide-react";
import { cancelRun, getRun, getSource, previewRun, startRun, type RunSummary } from "../lib/api";
import { cn, openReviewCount, publicationResolvedCount, todaySlug } from "../lib/utils";
import { useUiStore } from "../state/uiStore";
import { Badge, Button, Card, MetricTile, PageHeader, StatusPanel, buttonClass } from "../components/ui";
import { RevealStatusMessage, useRevealPath } from "../lib/useRevealPath";
import { StageStrip, type Stage } from "../components/StageStrip";

const steps = [
  { key: "normalizing", label: "Normalizing", marker: "Normalizing" },
  { key: "matching", label: "Splink matching", marker: "Running Splink matching" },
  { key: "classifying", label: "Classifying", marker: "Classifying" },
  { key: "writing", label: "Writing outputs", marker: "Run complete" }
];

const scopePresets = [
  {
    key: "smoke",
    label: "Smoke check",
    value: "500",
    rows: "500 rows",
    description: "Fast validation pass before spending time on the full source."
  },
  {
    key: "pilot",
    label: "Pilot run",
    value: "2000",
    rows: "2,000 rows",
    description: "Broader sample for tuning changes and artifact review."
  },
  {
    key: "full",
    label: "Full selected CSV",
    value: "",
    rows: "All rows",
    description: "Publication-scale run; large sources require launch confirmation."
  }
];

const expectedOutputs = [
  {
    name: "validation_report.md",
    label: "Validation",
    detail: "Command, counts, warnings, and limitations for this exact run.",
    tone: "neutral" as const,
    icon: FileText
  },
  {
    name: "clean_contractors.csv",
    label: "Draft",
    detail: "Canonical draft rows; review decisions are not silently applied.",
    tone: "amber" as const,
    icon: Table2
  },
  {
    name: "review_queue.csv",
    label: "Review",
    detail: "Pairs needing human adjudication before publication handoff.",
    tone: "amber" as const,
    icon: ListChecks
  },
  {
    name: "cluster_summary.csv",
    label: "Audit",
    detail: "Canonical grouping evidence and review status by cluster.",
    tone: "neutral" as const,
    icon: GitBranch
  }
];

function runStateText(status: string | undefined, checking = false) {
  if (checking) return { title: "Checking run status", badge: "Checking", tone: "amber" as const };
  if (status === "completed" || status === "complete") return { title: "Run complete", badge: "Complete", tone: "green" as const };
  if (status === "cancelled") return { title: "Run cancelled", badge: "Cancelled", tone: "amber" as const };
  if (status === "incomplete") return { title: "Run incomplete", badge: "Incomplete", tone: "red" as const };
  if (status === "failed") return { title: "Run failed", badge: "Failed", tone: "red" as const };
  return { title: "Run in progress", badge: "Running", tone: "amber" as const };
}

function wsUrl(path: string) {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}//${window.location.host}${path}`;
}

function fileName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function statusText(value: unknown) {
  return value === undefined || value === null ? "" : String(value);
}

export function RunPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const runDraft = useUiStore((state) => state.runDraft);
  const setRunDraft = useUiStore((state) => state.setRunDraft);
  const [runId, setRunId] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [complete, setComplete] = useState<{ status: string; summary?: RunSummary } | null>(null);
  const [paused, setPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedError, setCopiedError] = useState(false);
  const [copyErrorStatus, setCopyErrorStatus] = useState<{ tone: "green" | "red"; message: string } | null>(null);
  const [commandCopyStatus, setCommandCopyStatus] = useState<{ tone: "green" | "red"; message: string } | null>(null);
  const [cancelStatus, setCancelStatus] = useState<{ tone: "green" | "red"; message: string } | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const prefillAppliedRef = useRef(false);
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const source = useQuery({ queryKey: ["source"], queryFn: getSource });
  const runStatus = useQuery({
    queryKey: ["run", runId],
    queryFn: () => getRun(runId || ""),
    enabled: Boolean(runId && !complete),
    refetchInterval: runId && !complete ? 2000 : false,
    retry: false
  });

  const connectRunLog = useCallback(
    (nextRunId: string, nextWsUrl: string, nextCommand = "") => {
      socketRef.current?.close();
      setRunId(nextRunId);
      setCommand(nextCommand);
      setLogs([]);
      setComplete(null);
      setCancelStatus(null);

      const socket = new WebSocket(wsUrl(nextWsUrl));
      socketRef.current = socket;
      socket.onmessage = (event) => {
        const payload = JSON.parse(event.data);
        if (payload.type === "line") {
          setLogs((current) => [...current, payload.line]);
        }
        if (payload.type === "complete") {
          setComplete({ status: payload.status, summary: payload.summary });
          queryClient.invalidateQueries({ queryKey: ["runs"] });
          socket.close();
        }
      };
      socket.onerror = () => {
        setLogs((current) => [...current, "ERROR: Lost connection to run log stream."]);
      };
    },
    [queryClient]
  );

  useEffect(() => {
    const runIdParam = params.get("run_id");
    if (runIdParam && runIdParam !== runId) {
      connectRunLog(runIdParam, `/api/runs/${runIdParam}/log`);
    }
  }, [connectRunLog, params, runId]);

  useEffect(() => {
    if (prefillAppliedRef.current) return;
    prefillAppliedRef.current = true;
    const labelParam = params.get("label");
    const limitRowsParam = params.get("limit_rows");
    const sourcePathParam = params.get("source_path");
    if (labelParam || limitRowsParam || sourcePathParam) {
      setRunDraft({
        ...(labelParam ? { label: labelParam } : {}),
        ...(limitRowsParam ? { limitRows: limitRowsParam } : {}),
        ...(sourcePathParam ? { sourcePath: sourcePathParam } : {})
      });
      if (!params.get("run_id")) {
        setParams({}, { replace: true });
      }
    }
  }, [params, setParams, setRunDraft]);

  useEffect(() => {
    return () => socketRef.current?.close();
  }, []);

  useEffect(() => {
    if (!source.data?.path) return;
    if (!runDraft.sourcePath || !source.data.candidates.includes(runDraft.sourcePath)) {
      setRunDraft({ sourcePath: source.data.path });
    }
  }, [runDraft.sourcePath, setRunDraft, source.data?.candidates, source.data?.path]);

  const label = runDraft.label || todaySlug();
  const sourcePath = runDraft.sourcePath || source.data?.path || "";
  const selectedSource =
    source.data?.candidate_details?.find((candidate) => candidate.path === sourcePath) ||
    (!sourcePath || sourcePath === source.data?.path ? source.data : undefined);
  const limitRows = runDraft.limitRows;
  const encoding = runDraft.encoding;
  const sourceReady = Boolean(sourcePath && selectedSource?.exists && !selectedSource?.error && selectedSource?.format?.valid !== false);
  const disabledReason = source.isLoading
    ? "Checking source dataset..."
    : !sourcePath
      ? "Select a source CSV before starting a run."
      : !selectedSource?.exists
        ? "Selected source CSV was not found under data/raw/current_dataset/."
        : selectedSource.error
          ? selectedSource.error
          : selectedSource.format?.valid === false
            ? selectedSource.format.message
            : "";
  const commandPreview = useMemo(() => {
    const parts = ["python", "-m", "contractor_cleanup", "dedupe-current"];
    if (sourcePath) parts.push("--input", `"${sourcePath}"`);
    parts.push("--timestamp", label);
    if (limitRows) parts.push("--limit-rows", limitRows);
    if (encoding) parts.push("--encoding", encoding);
    return parts.join(" ");
  }, [label, limitRows, encoding, sourcePath]);
  const runPreview = useQuery({
    queryKey: ["run-preview", label, sourcePath, limitRows, encoding],
    queryFn: () =>
      previewRun({
        label,
        source_path: sourcePath || undefined,
        limit_rows: limitRows ? Number(limitRows) : undefined,
        encoding: encoding || undefined
      }),
    enabled: sourceReady,
    retry: false
  });
  const resolvedCommandPreview = runPreview.data?.command || commandPreview;
  const fullRunRowCount = !limitRows && selectedSource?.row_count ? selectedSource.row_count : null;
  const fullRunNeedsConfirmation = Boolean(fullRunRowCount && fullRunRowCount > 1000);
  const runScopeText = limitRows
    ? `${Number(limitRows).toLocaleString()} row smoke`
    : fullRunRowCount
      ? `${fullRunRowCount.toLocaleString()} row full run`
      : "Full run";
  const selectedScopePreset = scopePresets.find((preset) => preset.value === limitRows);
  const customScopeActive = Boolean(limitRows && !selectedScopePreset);
  const launchStages: Stage[] = [
    {
      key: "source",
      label: "Source",
      state: sourceReady ? "done" : "active",
      detail: sourceReady ? fileName(sourcePath) : "Select a valid CSV"
    },
    {
      key: "scope",
      label: "Scope",
      state: sourceReady ? "done" : "todo",
      detail: runScopeText
    },
    {
      key: "command",
      label: "Command",
      state: sourceReady && !runPreview.error ? "done" : sourceReady ? "todo" : "locked",
      detail: runPreview.isFetching ? "Resolving" : "Preview ready"
    },
    {
      key: "launch",
      label: "Launch",
      state: sourceReady ? "active" : "locked",
      detail: fullRunNeedsConfirmation ? "Confirmation required" : "Ready to start"
    }
  ];

  const mutation = useMutation({
    mutationFn: () =>
      startRun({
        label,
        source_path: sourcePath || undefined,
        limit_rows: limitRows ? Number(limitRows) : undefined,
        encoding: encoding || undefined
      }),
    onSuccess: (result) => {
      setParams({ run_id: result.run_id });
      connectRunLog(result.run_id, result.ws_url, result.command);
    }
  });
  const cancelMutation = useMutation({
    mutationFn: () => cancelRun(runId || ""),
    onMutate: () => {
      setCancelStatus({ tone: "green", message: "Cancel requested. Waiting for the pipeline process to stop." });
    },
    onSuccess: (result) => {
      if (result.cancelled) {
        setCancelStatus({ tone: "green", message: "Cancel signal sent. The run status will update when the process exits." });
      } else {
        setCancelStatus({
          tone: "red",
          message: "This UI session cannot cancel that process. It may have already exited or was started by another server session."
        });
      }
      queryClient.invalidateQueries({ queryKey: ["run", runId] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error || "Unknown error");
      setCancelStatus({ tone: "red", message: `Could not cancel run: ${message}` });
    }
  });
  const startRunFromForm = () => {
    if (!sourceReady) return;
    if (
      fullRunNeedsConfirmation &&
      !window.confirm(
        `Run the full selected CSV with ${fullRunRowCount?.toLocaleString()} rows? Use a row limit first if this is only a smoke test.`
      )
    ) {
      return;
    }
    mutation.mutate();
  };

  useEffect(() => {
    if (autoScroll && !paused) logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [autoScroll, logs, paused]);

  useEffect(() => {
    if (!runStatus.data || complete) return;
    if (runStatus.data.status === "complete") {
      setComplete({ status: "completed", summary: runStatus.data });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
    } else if (["failed", "cancelled", "incomplete"].includes(runStatus.data.status)) {
      setComplete({ status: runStatus.data.status, summary: runStatus.data });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
    }
  }, [complete, queryClient, runStatus.data]);

  const activeStep = complete ? steps.length - 1 : steps.reduce((index, step, stepIndex) => {
    return logs.some((line) => line.includes(step.marker)) ? stepIndex : index;
  }, -1);
  const observedStatus = complete?.status || runStatus.data?.status;
  const terminalComplete = observedStatus === "completed" || observedStatus === "complete";
  const terminalStopped = Boolean(complete && !terminalComplete);
  const runState = runStateText(observedStatus, Boolean(runId && !complete && runStatus.isLoading && !logs.length));
  const warningCount = logs.filter((line) => line.includes("WARNING") || line.includes("ERROR")).length;
  const currentStepLabel = terminalComplete
    ? "Finished"
    : activeStep >= 0
      ? steps[Math.min(activeStep, steps.length - 1)].label
      : complete
        ? "Stopped before first marker"
        : "Waiting for log";
  const monitorStages: Stage[] = steps.map((step, index) => {
    const reached = terminalComplete || index < activeStep;
    const current = index === activeStep || (activeStep < 0 && index === 0 && !terminalComplete);
    let detail = "Waiting";
    if (terminalComplete) {
      detail = "Completed";
    } else if (reached) {
      detail = "Observed";
    } else if (current && terminalStopped && activeStep >= 0) {
      detail = "Stopped here";
    } else if (current && terminalStopped) {
      detail = "Stopped before marker";
    } else if (current && activeStep >= 0) {
      detail = "Current log marker";
    } else if (current && runStatus.isLoading) {
      detail = "Checking status";
    } else if (current) {
      detail = "Waiting for log";
    }
    return {
      key: step.key,
      label: step.label,
      state: reached ? "done" : current ? "active" : terminalStopped ? "locked" : "todo",
      detail
    };
  });
  const visibleCommand = command || runStatus.data?.command || "";
  const observedRunPath = complete?.summary?.path || runStatus.data?.path || "";
  const completedReviewOpen = complete?.summary
    ? openReviewCount(complete.summary.review_count, complete.summary.decision_counts)
    : 0;
  const completedReviewResolved = complete?.summary ? publicationResolvedCount(complete.summary.decision_counts) : 0;
  const completedOutputPath = complete?.summary?.path || "";
  const jumpToWarning = () => {
    let index = -1;
    for (let candidate = logs.length - 1; candidate >= 0; candidate -= 1) {
      if (logs[candidate].includes("WARNING") || logs[candidate].includes("ERROR")) {
        index = candidate;
        break;
      }
    }
    if (index < 0) return;
    setPaused(true);
    setAutoScroll(false);
    const target = logRef.current?.querySelector<HTMLElement>(`[data-log-index="${index}"]`);
    target?.scrollIntoView({ block: "center" });
  };
  const copyErrorSummary = () => {
    const summary = complete?.summary;
    if (!summary) return;
    const text = [
      `Run: ${summary.id}`,
      `Status: ${summary.status}`,
      summary.error ? `Error: ${summary.error}` : "",
      summary.ui_status?.process_log ? `Process log: ${statusText(summary.ui_status.process_log)}` : "",
      summary.ui_status?.process_log_tail ? `Log tail:\n${statusText(summary.ui_status.process_log_tail)}` : ""
    ]
      .filter(Boolean)
      .join("\n");
    if (!navigator.clipboard?.writeText) {
      setCopiedError(false);
      setCopyErrorStatus({ tone: "red", message: "Clipboard is not available. Copy the error text from the log panel." });
      return;
    }
    navigator.clipboard.writeText(text)
      .then(() => {
        setCopiedError(true);
        setCopyErrorStatus({ tone: "green", message: "Error summary copied to clipboard." });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error || "Unknown error");
        setCopiedError(false);
        setCopyErrorStatus({ tone: "red", message: `Could not copy error summary: ${message}` });
      });
  };
  const copyCommandPreview = () => {
    const text = command || resolvedCommandPreview;
    if (!navigator.clipboard?.writeText) {
      setCommandCopyStatus({ tone: "red", message: "Clipboard is not available. Copy the command from the preview." });
      return;
    }
    navigator.clipboard.writeText(text)
      .then(() => setCommandCopyStatus({ tone: "green", message: "Command copied to clipboard." }))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error || "Unknown error");
        setCommandCopyStatus({ tone: "red", message: `Could not copy command: ${message}` });
      });
  };

  if (runId) {
    return (
      <div className="reveal-stagger grid gap-6">
        <PageHeader
          eyebrow="Run monitor"
          title={runState.title}
          description={
            <>
              Attached to <span className="csv-mono break-all">{runId}</span>. Watch the CLI log, command evidence, and completion handoff from one run session.
            </>
          }
          meta={
            <>
              <Badge tone={runState.tone}>{runState.badge}</Badge>
              <Badge tone={paused ? "amber" : "neutral"}>{paused ? "Scroll paused" : "Auto-scroll on"}</Badge>
            </>
          }
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setPaused((value) => !value);
                  setAutoScroll(paused);
                }}
              >
                <Pause className="h-4 w-4" />
                {paused ? "Resume scroll" : "Pause scroll"}
              </Button>
              {!complete ? (
                <Button variant="danger" disabled={cancelMutation.isPending} onClick={() => runId && cancelMutation.mutate()}>
                  <Square className="h-4 w-4" />
                  {cancelMutation.isPending ? "Cancelling..." : "Cancel run"}
                </Button>
              ) : null}
            </>
          }
        />
        <RevealStatusMessage status={revealStatus} />
        <RevealStatusMessage status={cancelStatus} />

        <StageStrip stages={monitorStages} />

        <section id="run-status" aria-label="Run status and launch command" className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(280px,420px)]">
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <FileCheck2 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="font-semibold">Status telemetry</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Live status from the websocket log and run summary endpoint.
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MetricTile label="Current step" value={currentStepLabel} detail={complete ? "Terminal state" : "From latest log marker"} tone={complete ? runState.tone : "amber"} />
              <MetricTile label="Log lines" value={logs.length.toLocaleString()} detail={paused ? "Scroll paused" : autoScroll ? "Auto-scroll on" : "Auto-scroll off"} />
              <MetricTile label="Warnings/errors" value={warningCount.toLocaleString()} detail="Detected in streamed lines" tone={warningCount ? "red" : "green"} />
              <MetricTile label="Status" value={runState.badge} detail={runStatus.isFetching && !complete ? "Refreshing status" : "Latest observed state"} tone={runState.tone} />
            </div>
            {observedRunPath ? (
              <div className="csv-mono mt-4 break-words rounded-md border border-border bg-background p-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                Output folder: {observedRunPath}
              </div>
            ) : null}
          </Card>

          <Card className="p-5">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <Terminal className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="font-semibold">Launch command</h2>
                <p className="mt-1 text-sm text-muted-foreground">Command recorded when this browser session started or reattached to the run.</p>
              </div>
            </div>
            <pre className="csv-mono mt-4 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md bg-zinc-950 p-3 text-xs leading-5 text-zinc-100 [overflow-wrap:anywhere]">
              {visibleCommand || "Command unavailable for this run session."}
            </pre>
          </Card>
        </section>

        <section id="run-log" aria-label="Live run log">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="font-semibold">Live log</div>
              <div className="flex flex-wrap items-center justify-end gap-3">
                {warningCount ? (
                  <button type="button" className="text-sm font-medium text-amber-600 hover:underline" onClick={jumpToWarning}>
                    Jump to warning ({warningCount})
                  </button>
                ) : null}
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={autoScroll && !paused}
                    onChange={(event) => {
                      setAutoScroll(event.target.checked);
                      setPaused(!event.target.checked);
                    }}
                  />
                  Auto-scroll
                </label>
                <Badge tone={runState.tone}>{runState.badge}</Badge>
              </div>
            </div>
            <div
              ref={logRef}
              className="csv-mono scrollbar-thin h-[440px] overflow-auto bg-zinc-950 p-4 text-xs leading-6 text-zinc-100"
              aria-live="polite"
            >
              {!logs.length && !complete ? (
                <div className="text-zinc-400">
                  {runStatus.isLoading ? "Checking generated run status..." : "Waiting for run.log output..."}
                </div>
              ) : null}
              {logs.map((line, index) => (
                <div
                  key={`${line}-${index}`}
                  data-log-index={index}
                  className={
                    line.includes("ERROR")
                      ? "text-red-300"
                      : line.includes("WARNING")
                        ? "text-amber-200"
                        : "text-zinc-100"
                  }
                >
                  {line}
                </div>
              ))}
            </div>
          </Card>
        </section>

        {complete?.summary ? (
          <section id="run-handoff" aria-label="Run completion handoff">
            <Card className="p-5">
            <div className="flex items-center gap-2 text-lg font-semibold">
              {complete.status === "completed" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-red-600" />
              )}
              {runState.title}
            </div>
            {complete.status === "completed" ? (
              <>
                <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <MetricTile label="Source rows" value={complete.summary.source_row_count.toLocaleString()} />
                  <MetricTile label="Auto-merged" value={`${complete.summary.auto_merge_percent}%`} tone="green" />
                  <MetricTile
                    label="Open review"
                    value={completedReviewOpen.toLocaleString()}
                    detail={`${completedReviewResolved.toLocaleString()} resolved`}
                    tone={completedReviewOpen ? "amber" : "green"}
                  />
                  <MetricTile
                    label="Warnings"
                    value={complete.summary.warnings_count.toLocaleString()}
                    tone={complete.summary.warnings_count ? "red" : "neutral"}
                  />
                </div>
                <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(260px,360px)]">
                  <div className="rounded-lg border border-border bg-background p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="font-semibold">Completion handoff</h3>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Follow this order before treating generated CSVs as publication-ready.
                        </p>
                      </div>
                      <Badge tone={completedReviewOpen ? "amber" : "green"}>
                        {completedReviewOpen ? `${completedReviewOpen.toLocaleString()} open review` : "Review clear"}
                      </Badge>
                    </div>
                    <div className="mt-4 grid gap-3">
                      <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">1. Validation report first</div>
                          <p className="mt-1 text-sm leading-6 text-muted-foreground">
                            Check the run overview for warnings, generated file inventory, validation report, and command evidence.
                          </p>
                        </div>
                        <Link className={buttonClass({ className: "w-full whitespace-nowrap sm:w-auto" })} to={`/runs/${complete.summary.id}/overview`}>
                          Open run overview
                        </Link>
                      </div>
                      <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">2. Human review gate</div>
                          <p className="mt-1 text-sm leading-6 text-muted-foreground">
                            {completedReviewOpen
                              ? `Resolve ${completedReviewOpen.toLocaleString()} open records before final publication.`
                              : "No open review records remain in the run summary."}
                          </p>
                        </div>
                        {completedReviewOpen ? (
                          <Link className={buttonClass({ variant: "outline", className: "w-full whitespace-nowrap sm:w-auto" })} to={`/runs/${complete.summary.id}/review`}>
                            Open review queue
                          </Link>
                        ) : (
                          <Badge className="justify-self-start sm:justify-self-end" tone="green">Clear</Badge>
                        )}
                      </div>
                      <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_auto] sm:items-center">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">3. Output folder</div>
                          <p className="csv-mono mt-1 break-words text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                            {completedOutputPath || "Run folder path unavailable."}
                          </p>
                        </div>
                        <div className="flex min-w-0 flex-wrap gap-2 sm:justify-end">
                          <Button className="whitespace-nowrap" variant="outline" onClick={() => reveal(completedOutputPath, "output folder")} disabled={!completedOutputPath}>
                            <FolderOpen className="h-4 w-4" />
                            Open output folder
                          </Button>
                          <Button className="whitespace-nowrap" variant="outline" onClick={() => copyPath(completedOutputPath, "output folder path")} disabled={!completedOutputPath}>
                            <ClipboardCopy className="h-4 w-4" />
                            Copy path
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                  <StatusPanel
                    title="Publication gate"
                    tone={completedReviewOpen || complete.summary.warnings_count ? "amber" : "green"}
                  >
                    {completedReviewOpen || complete.summary.warnings_count
                      ? "Generated artifacts are ready for inspection, but publication still depends on resolving warnings and open review rows."
                      : "The summary has no warnings or open review rows. Use the overview to confirm files before finalization."}
                  </StatusPanel>
                </div>
              </>
            ) : (
              <div className="mt-4 grid gap-3 text-sm">
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
                  {complete.summary.error || complete.summary.ui_status?.error || "The pipeline did not complete."}
                </div>
                {complete.summary.ui_status?.process_log ? (
                  <div className="csv-mono rounded-md bg-accent p-3 text-xs">
                    Process log: {statusText(complete.summary.ui_status.process_log)}
                  </div>
                ) : null}
                {complete.summary.ui_status?.process_log_tail ? (
                  <pre className="csv-mono max-h-64 overflow-auto rounded-md bg-zinc-950 p-3 text-xs text-zinc-100">
                    {statusText(complete.summary.ui_status.process_log_tail)}
                  </pre>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {complete.summary.ui_status?.process_log ? (
                    <>
                      <Button variant="outline" onClick={() => reveal(statusText(complete.summary?.ui_status?.process_log), "failure log folder")}>
                        <FolderOpen className="h-4 w-4" />
                        Open failure log folder
                      </Button>
                      <Button variant="outline" onClick={() => copyPath(statusText(complete.summary?.ui_status?.process_log), "failure log path")}>
                        <ClipboardCopy className="h-4 w-4" />
                        Copy failure log path
                      </Button>
                    </>
                  ) : null}
                  <Button variant="outline" onClick={() => reveal(complete.summary?.path || "", "run folder")}>
                    <FolderOpen className="h-4 w-4" />
                    Open run folder
                  </Button>
                  <Button variant="outline" onClick={() => copyPath(complete.summary?.path || "", "run folder path")}>
                    <ClipboardCopy className="h-4 w-4" />
                    Copy run folder path
                  </Button>
                  <Button variant="outline" onClick={copyErrorSummary}>
                    {copiedError ? "Copied error summary" : "Copy error summary"}
                  </Button>
                </div>
                <RevealStatusMessage status={copyErrorStatus} />
              </div>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  socketRef.current?.close();
                  setParams({});
                  setRunId(null);
                  setComplete(null);
                  setLogs([]);
                  setCommand("");
                }}
              >
                Run again with same settings
              </Button>
            </div>
            </Card>
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <div className="reveal-stagger grid min-w-0 gap-6">
      <PageHeader
        eyebrow="Pipeline launcher"
        title="Run Pipeline"
        description="Start the existing Python CLI, confirm the raw source profile, and watch the generated run log from the browser."
        meta={
          <>
            <Badge tone={sourceReady ? "green" : "red"}>{sourceReady ? "Source ready" : "Source blocked"}</Badge>
            <Badge tone={fullRunNeedsConfirmation ? "amber" : "neutral"}>{runScopeText}</Badge>
            <Badge tone="neutral">Raw files remain read-only</Badge>
          </>
        }
      />
      <RevealStatusMessage status={revealStatus} />
      <StageStrip stages={launchStages} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <div className="grid min-w-0 gap-6">
          <Card className="min-w-0 p-5">
            <div className="mb-5 flex items-start gap-3 border-b border-border pb-4">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <Database className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-semibold">Run specification</h2>
                <p className="mt-1 text-sm text-muted-foreground">Choose a raw CSV, name the run folder, and decide whether this is a smoke test or full selected CSV.</p>
              </div>
            </div>
            <div className="grid gap-5">
              <label className="grid min-w-0 gap-2">
                <span className="text-sm font-medium">Source dataset</span>
                <div className="grid gap-2">
                  <select
                    aria-label="Source dataset"
                    className="h-10 w-full min-w-0 max-w-full truncate rounded-md border border-border bg-background px-3"
                    value={sourcePath}
                    onChange={(event) => setRunDraft({ sourcePath: event.target.value })}
                    disabled={source.isLoading || !source.data?.candidates?.length}
                  >
                    {(source.data?.candidates?.length ? source.data.candidates : sourcePath ? [sourcePath] : []).map((candidate) => (
                      <option key={candidate} value={candidate}>
                        {fileName(candidate)}
                      </option>
                    ))}
                  </select>
                  <div className="flex min-w-0 flex-wrap gap-2">
                    <Button className="whitespace-nowrap" variant="outline" onClick={() => source.refetch()} disabled={source.isFetching}>
                      <RefreshCw className="h-4 w-4" />
                      {source.isFetching ? "Refreshing" : "Refresh list"}
                    </Button>
                    {source.data?.directory ? (
                      <>
                        <Button
                          className="whitespace-nowrap"
                          variant="outline"
                          onClick={() => reveal(source.data?.directory || "", "source folder")}
                        >
                          <FolderOpen className="h-4 w-4" />
                          Open source folder
                        </Button>
                        <Button
                          className="whitespace-nowrap"
                          variant="outline"
                          onClick={() => copyPath(source.data?.directory || "", "source folder path")}
                        >
                          <ClipboardCopy className="h-4 w-4" />
                          Copy folder path
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
                <span className="text-sm text-muted-foreground">
                  Add a new CSV by placing it under data/raw/current_dataset/, then refresh this page. The UI will only run files from that folder.
                </span>
                {source.isLoading ? (
                  <span className="text-sm text-muted-foreground">Checking available CSV files...</span>
                ) : source.isFetching ? (
                  <span className="text-sm text-muted-foreground">Refreshing source list and checking CSV formats...</span>
                ) : source.error ? (
                  <span className="text-sm text-red-600">{source.error.message}</span>
                ) : selectedSource?.exists ? (
                  <div className="grid gap-2">
                    <div className="rounded-md border border-border bg-background p-3">
                      <div className="text-xs font-medium uppercase text-muted-foreground">Selected source fingerprint</div>
                      <div className="mt-1 break-words text-sm font-medium [overflow-wrap:anywhere]">{fileName(sourcePath)}</div>
                      <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{sourcePath}</div>
                      <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                        <span className="csv-mono">
                          {selectedSource.row_count?.toLocaleString() || "Unknown"} rows - {selectedSource.encoding || "unknown encoding"}
                        </span>
                        <span className="csv-mono min-w-0 break-words [overflow-wrap:anywhere]">
                          SHA256 {selectedSource.sha256 || "Unavailable"}
                        </span>
                      </div>
                    </div>
                    {selectedSource.format ? (
                      <div className="flex flex-wrap items-start gap-2">
                        <Badge tone={selectedSource.format.valid ? "green" : "red"}>
                          {selectedSource.format.valid ? "Format OK" : "Format issue"}
                        </Badge>
                      </div>
                    ) : null}
                    {selectedSource.format ? (
                      <div className={selectedSource.format.valid ? "text-sm text-muted-foreground" : "text-sm text-red-600"}>
                        {selectedSource.format.message}
                        {selectedSource.format.missing_required_columns.length ? (
                          <span className="block">
                            Missing: {selectedSource.format.missing_required_columns.slice(0, 6).join(", ")}
                            {selectedSource.format.missing_required_columns.length > 6 ? "..." : ""}
                          </span>
                        ) : null}
                        {selectedSource.format.extra_columns.length ? (
                          <span className="block">
                            Extra columns preserved: {selectedSource.format.extra_columns.slice(0, 6).join(", ")}
                            {selectedSource.format.extra_columns.length > 6 ? "..." : ""}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {selectedSource.error ? <span className="text-sm text-red-600">{selectedSource.error}</span> : null}
                  </div>
                ) : selectedSource?.error ? (
                  <span className="text-sm text-red-600">{selectedSource.error}</span>
                ) : null}
              </label>
              <div className="grid gap-5 md:grid-cols-2">
                <label className="grid gap-2">
                  <span className="text-sm font-medium">Label</span>
                  <input
                    className="h-10 rounded-md border border-border bg-background px-3"
                    value={label}
                    onChange={(event) => setRunDraft({ label: event.target.value })}
                  />
                </label>
                <label className="grid gap-2">
                  <span className="text-sm font-medium">Custom row limit</span>
                  <input
                    className="h-10 rounded-md border border-border bg-background px-3"
                    placeholder="Empty means full selected CSV"
                    value={limitRows}
                    onChange={(event) => setRunDraft({ limitRows: event.target.value.replace(/[^0-9]/g, "") })}
                  />
                </label>
              </div>
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium">Run scope</div>
                    <p className="mt-1 text-xs text-muted-foreground">Use a preset or type a custom row limit above.</p>
                  </div>
                  {customScopeActive ? <Badge tone="amber">Custom {Number(limitRows).toLocaleString()} rows</Badge> : null}
                </div>
                <div role="group" aria-label="Run scope presets" className="grid gap-2 md:grid-cols-3">
                  {scopePresets.map((preset) => {
                    const active = preset.value === limitRows;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        aria-label={`Use ${preset.label} scope`}
                        aria-pressed={active}
                        onClick={() => setRunDraft({ limitRows: preset.value })}
                        className={cn(
                          "min-w-0 rounded-lg border p-3 text-left transition hover:border-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active ? "border-primary bg-primary/5" : "border-border bg-background"
                        )}
                      >
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <span className="font-semibold">{preset.label}</span>
                          {active ? <Badge tone="green">Selected</Badge> : null}
                        </div>
                        <div className="mt-2 text-xl font-semibold tabular-nums">{preset.rows}</div>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">{preset.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="text-sm text-muted-foreground">
                {limitRows
                  ? `This run will process the first ${Number(limitRows).toLocaleString()} rows of the selected CSV.`
                  : fullRunRowCount
                    ? `Full selected CSV: ${fullRunRowCount.toLocaleString()} rows.${fullRunNeedsConfirmation ? " You will be asked to confirm before launch." : ""}`
                    : "Full selected CSV: row count unavailable; confirm the source profile before launch."}
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-medium">Encoding override</summary>
                <input
                  className="mt-3 h-10 w-full rounded-md border border-border bg-background px-3"
                  placeholder="Usually blank; example cp1252"
                  value={encoding}
                  onChange={(event) => setRunDraft({ encoding: event.target.value })}
                />
              </details>
            </div>
          </Card>

          <Card className="min-w-0 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                  <Terminal className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-semibold">Resolved command preview</h2>
                  <p className="mt-1 text-sm text-muted-foreground">This is the exact launch command after label and source-path resolution.</p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={copyCommandPreview}>
                <ClipboardCopy className="h-4 w-4" />
                Copy command
              </Button>
            </div>
            {runPreview.isFetching ? <div className="mt-2 text-sm text-muted-foreground">Updating launch preview...</div> : null}
            {runPreview.data?.label_adjusted ? (
              <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                A run with that label already exists. Launch will use <span className="csv-mono">{runPreview.data.timestamp}</span> and create{" "}
                <span className="csv-mono">{runPreview.data.run_id}</span>.
              </div>
            ) : null}
            {runPreview.error ? (
              <div className="mt-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
                Could not preview the exact launch command: {runPreview.error.message}
              </div>
            ) : null}
            <pre className="csv-mono mt-3 overflow-auto whitespace-pre-wrap break-words rounded-md bg-zinc-950 p-4 text-sm text-zinc-100 [overflow-wrap:anywhere]">
              {command || resolvedCommandPreview}
            </pre>
            <RevealStatusMessage status={commandCopyStatus} />
          </Card>
        </div>

        <aside className="grid gap-4 xl:sticky xl:top-20">
          <Card className="p-5">
            <div className="mb-4 flex items-start gap-3 border-b border-border pb-4">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <FileCheck2 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-semibold">Readiness ledger</h2>
                <p className="mt-1 text-sm text-muted-foreground">Launch state from the selected source, row scope, and command preview.</p>
              </div>
            </div>
            <div className="grid gap-3">
              <MetricTile
                label="Rows"
                value={selectedSource?.row_count?.toLocaleString() || "Unknown"}
                detail={fileName(sourcePath) || "No source selected"}
              />
              <MetricTile label="Scope" value={limitRows ? Number(limitRows).toLocaleString() : "Full"} detail={limitRows ? "Row-limited smoke run" : "Selected CSV"} />
              <MetricTile
                label="Format"
                value={selectedSource?.format?.valid === false ? "Issue" : sourceReady ? "OK" : "Pending"}
                tone={selectedSource?.format?.valid === false ? "red" : sourceReady ? "green" : "amber"}
                detail={selectedSource?.format?.message || disabledReason || "Waiting for source metadata"}
              />
              <StatusPanel
                title={sourceReady ? "Launch checks are clear" : "Launch is blocked"}
                tone={sourceReady ? "green" : "red"}
              >
                {sourceReady
                  ? "The selected CSV exists, is under the raw current_dataset folder, and passes client-side format checks."
                  : disabledReason || "Select a source dataset before starting a run."}
              </StatusPanel>
              {fullRunNeedsConfirmation ? (
                <StatusPanel title="Full CSV confirmation required" tone="amber">
                  The selected source has more than 1,000 rows, so the UI will ask for confirmation before launching.
                </StatusPanel>
              ) : null}
            </div>
          </Card>

          <Card className="p-5">
            <div className="mb-4 flex items-start gap-3 border-b border-border pb-4">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <FolderOpen className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="font-semibold">Output contract</h2>
                <p className="mt-1 text-sm text-muted-foreground">Core files this launcher expects the Python pipeline to write.</p>
              </div>
            </div>
            <div className="rounded-md border border-border bg-background p-3">
              <div className="text-xs font-medium uppercase text-muted-foreground">Run folder target</div>
              <div className="csv-mono mt-1 min-w-0 break-words text-xs [overflow-wrap:anywhere]">
                {runPreview.data?.run_id || (sourceReady ? "Resolving from the launch preview" : "Blocked until the source is valid")}
              </div>
            </div>
            <div className="mt-3 grid gap-3">
              {expectedOutputs.map((output) => {
                const Icon = output.icon;
                return (
                  <div key={output.name} className="flex min-w-0 items-start gap-3 rounded-md border border-border bg-background p-3">
                    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-border text-muted-foreground">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <div className="csv-mono min-w-0 break-words text-xs font-semibold [overflow-wrap:anywhere]">{output.name}</div>
                        <Badge tone={output.tone}>{output.label}</Badge>
                      </div>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">{output.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              Publication handoff remains gated: inspect the validation report, resolve review work, then finalize from the run overview.
            </div>
          </Card>

          {mutation.error ? <Badge tone="red">{mutation.error.message}</Badge> : null}

          <Card className="p-5">
            <div className="font-semibold">Launch control</div>
            <p className="mt-1 text-sm text-muted-foreground">Start streams run.log here; outputs are written to a new run folder under outputs/.</p>
            <Button variant="signal" size="lg" className="mt-4 w-full" onClick={startRunFromForm} disabled={mutation.isPending || !sourceReady}>
              <Play className="h-4 w-4" />
              {mutation.isPending ? "Starting..." : "Start run"}
            </Button>
            {!sourceReady && disabledReason ? <div className="mt-2 text-sm text-red-600">{disabledReason}</div> : null}
          </Card>
        </aside>
      </div>
    </div>
  );
}
