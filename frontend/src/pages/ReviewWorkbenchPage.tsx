import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  GitMerge,
  HelpCircle,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Split,
  Table2,
  Timer,
  TriangleAlert,
  Users,
  XCircle
} from "lucide-react";
import {
  applyBulkReview,
  getReviewWorkbench,
  previewBulkReview,
  type BulkReviewPreview,
  type ReviewDecision,
  type ReviewWorkbenchLane,
  type ReviewWorkbenchRowPreview
} from "../lib/api";
import { cn, titleize } from "../lib/utils";
import { Badge, Button, Card, EmptyState, KpiCard, Skeleton, StatusPanel } from "../components/ui";

type Action = ReviewDecision["reviewer_action"];

const actionLabels: Record<Action, string> = {
  merge: "Merge",
  separate: "Separate",
  needs_research: "Needs research",
  defer: "Defer"
};

const actionIcons = {
  merge: GitMerge,
  separate: Split,
  needs_research: HelpCircle,
  defer: Timer
};

const actionTone: Record<Action, string> = {
  merge: "border-merge bg-merge text-white",
  separate: "border-primary bg-primary text-primary-foreground",
  needs_research: "border-defer bg-defer text-white",
  defer: "border-defer bg-defer text-white"
};

const laneTone: Record<string, string> = {
  strong_no_conflict: "border-l-merge",
  same_street_zip: "border-l-signal",
  same_phone_or_domain: "border-l-signal",
  weak_no_conflict: "border-l-muted-foreground",
  strong_locator_weaker_name: "border-l-defer",
  conflict_review: "border-l-danger"
};

function formatRange(min: number | null, max: number | null) {
  if (min === null || max === null) return "No open rows";
  if (min === max) return `${max.toFixed(1)}%`;
  return `${min.toFixed(1)}% to ${max.toFixed(1)}%`;
}

function countLabel(value: number, noun: string) {
  return `${value.toLocaleString()} ${noun}${value === 1 ? "" : "s"}`;
}

function ActionButton({
  action,
  selected,
  disabled,
  onClick
}: {
  action: Action;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const Icon = actionIcons[action];
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex h-10 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        selected ? actionTone[action] : "border-border bg-card text-foreground hover:border-foreground"
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span>{actionLabels[action]}</span>
    </button>
  );
}

function LaneButton({
  lane,
  selected,
  onSelect
}: {
  lane: ReviewWorkbenchLane;
  selected: boolean;
  onSelect: () => void;
}) {
  const suggested = actionLabels[lane.suggested_action];
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "grid gap-3 rounded-lg border border-l-4 bg-card p-4 text-left transition hover:border-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal",
        laneTone[lane.id] || "border-l-border",
        selected ? "border-foreground shadow-soft" : "border-border"
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-semibold">{lane.label}</div>
          <div className="mt-1 text-sm text-muted-foreground">{lane.description}</div>
        </div>
        <Badge tone={lane.open_count ? "amber" : "green"}>{lane.open_count.toLocaleString()}</Badge>
      </div>
      <div className="grid gap-2 text-sm text-muted-foreground">
        <div className="flex items-center justify-between gap-2">
          <span>Suggested</span>
          <span className="font-medium text-foreground">{suggested}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Probability</span>
          <span className="csv-mono text-foreground">{formatRange(lane.probability_min_percent, lane.probability_max_percent)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>Already decided</span>
          <span className="csv-mono text-foreground">{lane.decided_count.toLocaleString()}</span>
        </div>
      </div>
    </button>
  );
}

function EvidencePill({ active, label }: { active: boolean; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs",
        active
          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
          : "border-border bg-muted text-muted-foreground"
      )}
    >
      {label}
    </span>
  );
}

function PairSampleTable({
  rows,
  conflictLabels
}: {
  rows: ReviewWorkbenchRowPreview[];
  conflictLabels: Map<string, string>;
}) {
  if (!rows.length) {
    return (
      <EmptyState
        title="No open pairs in this lane"
        body="Select another lane or refresh after new review decisions are saved."
        icon={<ListChecks className="h-6 w-6" />}
      />
    );
  }
  return (
    <div className="scrollbar-thin overflow-auto">
      <table className="w-full min-w-[980px] text-left text-sm">
        <thead className="border-b border-border bg-accent">
          <tr>
            <th className="px-4 py-3 font-medium">Pair</th>
            <th className="px-4 py-3 font-medium">Evidence</th>
            <th className="px-4 py-3 font-medium">Reason</th>
            <th className="px-4 py-3 text-right font-medium">Match</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.edge_id} className="border-b border-border align-top last:border-b-0">
              <td className="px-4 py-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <div className="font-medium">{row.name_l || row.unique_id_l}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{row.address_l}</div>
                    <div className="text-xs text-muted-foreground">{row.location_l}</div>
                  </div>
                  <div>
                    <div className="font-medium">{row.name_r || row.unique_id_r}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{row.address_r}</div>
                    <div className="text-xs text-muted-foreground">{row.location_r}</div>
                  </div>
                </div>
                <div className="csv-mono mt-2 text-[11px] text-muted-foreground">{row.edge_id}</div>
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap gap-1.5">
                  <EvidencePill active={row.same_street_zip} label="Street/ZIP" />
                  <EvidencePill active={row.same_phone} label="Phone" />
                  <EvidencePill active={row.same_domain_zip} label="Domain/ZIP" />
                  <EvidencePill active={row.same_full_address} label="Address" />
                  {row.conflicts.length ? (
                    <span title={row.conflicts.map((column) => conflictLabels.get(column) || titleize(column)).join(", ")}>
                      <Badge tone="red">{row.conflicts.length} conflict</Badge>
                    </span>
                  ) : (
                    <Badge tone="green">No conflict</Badge>
                  )}
                </div>
                <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
                  <span>{row.phone_l || row.phone_r ? `${row.phone_l || "No phone"} / ${row.phone_r || "No phone"}` : "No phone evidence"}</span>
                  <span>{row.website_l || row.website_r ? `${row.website_l || "No site"} / ${row.website_r || "No site"}` : "No website evidence"}</span>
                </div>
              </td>
              <td className="px-4 py-3 text-muted-foreground">
                {row.decision_reason ? titleize(row.decision_reason) : "Unspecified"}
              </td>
              <td className="px-4 py-3 text-right">
                <span className="csv-mono text-lg font-semibold tabular-nums">{row.match_probability_percent.toFixed(1)}%</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DistributionBars({ rows, title }: { rows: { value: string; count: number }[]; title: string }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <Card className="p-4">
      <div className="mb-4 flex items-center gap-2">
        <BarChart3 className="h-4 w-4 text-muted-foreground" />
        <h2 className="font-semibold">{title}</h2>
      </div>
      <div className="grid gap-3">
        {rows.length ? (
          rows.map((row) => (
            <div key={row.value} className="grid gap-1">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-muted-foreground" title={row.value}>
                  {titleize(row.value)}
                </span>
                <span className="csv-mono font-medium">{row.count.toLocaleString()}</span>
              </div>
              <div className="h-2 rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max((row.count / max) * 100, 3)}%` }} />
              </div>
            </div>
          ))
        ) : (
          <div className="text-sm text-muted-foreground">No rows available.</div>
        )}
      </div>
    </Card>
  );
}

function friendlyBulkError(message: string) {
  if (message.includes("selection changed")) {
    return "The preview is stale. Another decision was saved, or the run files changed, so the server found a different number of open pairs. Preview the lane again before applying.";
  }
  if (message.includes("expected_count")) {
    return "Preview the lane before applying. Bulk apply needs the exact row count returned by the preview.";
  }
  return message;
}

export function ReviewWorkbenchPage({ runId }: { runId: string }) {
  const queryClient = useQueryClient();
  const workbench = useQuery({
    queryKey: ["review-workbench", runId],
    queryFn: () => getReviewWorkbench(runId)
  });
  const lanes = workbench.data?.lanes || [];
  const firstOpenLane = useMemo(() => lanes.find((lane) => lane.open_count > 0) || lanes[0], [lanes]);
  const [selectedLaneId, setSelectedLaneId] = useState("");
  const selectedLane = lanes.find((lane) => lane.id === selectedLaneId) || firstOpenLane;
  const [action, setAction] = useState<Action>("merge");
  const [reviewerEmail, setReviewerEmail] = useState("");
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<BulkReviewPreview | null>(null);

  useEffect(() => {
    if (!selectedLaneId && firstOpenLane) {
      setSelectedLaneId(firstOpenLane.id);
      setAction(firstOpenLane.suggested_action);
    }
  }, [firstOpenLane, selectedLaneId]);

  useEffect(() => {
    if (selectedLane) {
      setAction(selectedLane.suggested_action);
      setPreview(null);
      setConfirmed(false);
    }
  }, [selectedLane?.id]);

  useEffect(() => {
    setPreview(null);
    setConfirmed(false);
  }, [action, note]);

  const previewMutation = useMutation({
    mutationFn: () =>
      previewBulkReview(runId, {
        lane_id: selectedLane?.id || "",
        action,
        note,
        reviewer_email: reviewerEmail,
        limit: 25
      }),
    onSuccess: (result) => {
      setPreview(result);
      setConfirmed(false);
    }
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      applyBulkReview(runId, {
        lane_id: selectedLane?.id || "",
        action,
        note,
        reviewer_email: reviewerEmail,
        expected_count: preview?.expected_count,
        expected_hash: preview?.expected_hash
      }),
    onSuccess: () => {
      setPreview(null);
      setConfirmed(false);
      queryClient.invalidateQueries({ queryKey: ["review-workbench", runId] });
      queryClient.invalidateQueries({ queryKey: ["run", runId] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      queryClient.invalidateQueries({ queryKey: ["review", runId] });
      queryClient.invalidateQueries({ queryKey: ["review-queue", runId] });
    }
  });

  if (workbench.isLoading) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-32" />
        <Skeleton className="h-80" />
      </div>
    );
  }

  if (workbench.error) {
    return (
      <div className="grid gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Review workbench</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Bulk lane controls are only available when the run has review workbench artifacts.
          </p>
        </div>
        <StatusPanel
          title="Review workbench unavailable"
          tone="red"
          action={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => workbench.refetch()} disabled={workbench.isFetching}>
                <RefreshCw className={cn("h-4 w-4", workbench.isFetching && "animate-spin")} />
                Retry
              </Button>
              <Link to={`/runs/${runId}/review`} className="inline-flex">
                <Button variant="outline">
                  <ListChecks className="h-4 w-4" />
                  Pair review
                </Button>
              </Link>
            </div>
          }
        >
          <div className="grid gap-2">
            <p>
              Use pair-by-pair review for this run, or regenerate the run after enabling the workbench output path.
            </p>
            <p className="csv-mono break-words text-xs text-red-700 dark:text-red-200 [overflow-wrap:anywhere]">
              {workbench.error.message}
            </p>
          </div>
        </StatusPanel>
      </div>
    );
  }
  const data = workbench.data;
  if (!data) return null;

  const noteRequired = action === "needs_research" || action === "defer";
  const conflictLabels = new Map((data.conflict_flags || []).map((flag) => [flag.column, flag.label]));
  const canApply =
    preview !== null &&
    preview.count > 0 &&
    reviewerEmail.trim() !== "" &&
    (!noteRequired || note.trim() !== "") &&
    confirmed &&
    !applyMutation.isPending;
  const previewRows = preview?.sample || selectedLane?.sample || [];
  const applyResult = applyMutation.data;
  const previewError = previewMutation.error ? friendlyBulkError(previewMutation.error.message) : "";
  const applyError = applyMutation.error ? friendlyBulkError(applyMutation.error.message) : "";

  return (
    <div className="reveal-stagger grid gap-5">
      <div className="grid gap-4 md:grid-cols-4">
        <KpiCard label="Open review" value={data.review_open.toLocaleString()} detail={`${data.review_decided.toLocaleString()} decided`} tone={data.review_open ? "amber" : "green"} />
        <KpiCard label="Bulk-ready" value={data.bulk_ready_open.toLocaleString()} detail="merge lanes without conflicts" tone={data.bulk_ready_open ? "green" : "neutral"} />
        <KpiCard label="Review clusters" value={data.cluster_workload.review_clusters.toLocaleString()} detail={`${data.cluster_workload.multi_record_clusters.toLocaleString()} multi-row clusters`} tone={data.cluster_workload.review_clusters ? "amber" : "green"} />
        <KpiCard label="Largest cluster" value={data.cluster_workload.largest_cluster_size.toLocaleString()} detail={`${data.cluster_workload.total_clusters.toLocaleString()} total clusters`} />
      </div>

      <Card className="overflow-hidden">
        <div className="grid gap-4 border-b border-border p-4 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold">Review workbench</h1>
              <Badge tone={data.review_open ? "amber" : "green"}>{countLabel(data.review_open, "open pair")}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{"review_queue.csv -> review_decisions.csv"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/runs/${runId}/review`}>
              <Button variant="outline">
                <ListChecks className="h-4 w-4" />
                Pair review
              </Button>
            </Link>
            <Link to={`/runs/${runId}/clusters`}>
              <Button variant="outline">
                <Users className="h-4 w-4" />
                Clusters
              </Button>
            </Link>
            <Link to={`/runs/${runId}/clean`}>
              <Button variant="outline">
                <Table2 className="h-4 w-4" />
                Clean draft
              </Button>
            </Link>
          </div>
        </div>

        <div className="grid gap-0 lg:grid-cols-[minmax(280px,380px)_1fr]">
          <aside className="grid content-start gap-3 border-b border-border p-4 lg:border-b-0 lg:border-r">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-muted-foreground" />
              Criteria lanes
            </div>
            <div className="grid gap-3">
              {lanes.map((lane) => (
                <LaneButton
                  key={lane.id}
                  lane={lane}
                  selected={selectedLane?.id === lane.id}
                  onSelect={() => setSelectedLaneId(lane.id)}
                />
              ))}
            </div>
          </aside>

          <section className="grid gap-4 p-4">
            {selectedLane ? (
              <>
                <div className="grid gap-4 2xl:grid-cols-[minmax(420px,1fr)_360px]">
                  <Card className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-semibold">{selectedLane.label}</h2>
                        <p className="mt-1 text-sm text-muted-foreground">{selectedLane.guardrail}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Badge tone={selectedLane.conflict_count ? "red" : "green"}>
                          {selectedLane.conflict_count ? `${selectedLane.conflict_count} conflicts` : "No conflicts"}
                        </Badge>
                        <Badge tone="neutral">{formatRange(selectedLane.probability_min_percent, selectedLane.probability_max_percent)}</Badge>
                      </div>
                    </div>

                    <div className="mt-5 grid gap-3 sm:grid-cols-4">
                      {(["merge", "separate", "needs_research", "defer"] as Action[]).map((item) => (
                        <ActionButton
                          key={item}
                          action={item}
                          selected={action === item}
                          disabled={selectedLane.id === "conflict_review" && item === "merge"}
                          onClick={() => setAction(item)}
                        />
                      ))}
                    </div>

                    <div className="mt-5 grid gap-3 md:grid-cols-2">
                      <label className="grid gap-1 text-sm">
                        <span className="font-medium">Reviewer email</span>
                        <input
                          value={reviewerEmail}
                          onChange={(event) => setReviewerEmail(event.target.value)}
                          className="h-10 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-signal"
                          placeholder="analyst@example.gov"
                          type="email"
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        <span className="font-medium">Reviewer note{noteRequired ? " required" : ""}</span>
                        <input
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          className="h-10 rounded-lg border border-border bg-card px-3 text-sm outline-none focus:border-signal"
                          placeholder={noteRequired ? "Research basis or deferral reason" : "Optional audit note"}
                        />
                      </label>
                    </div>

                    <div className="mt-5 flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        disabled={previewMutation.isPending || !selectedLane}
                        onClick={() => previewMutation.mutate()}
                      >
                        <RefreshCw className={cn("h-4 w-4", previewMutation.isPending && "animate-spin")} />
                        {previewMutation.isPending ? "Previewing..." : "Preview selection"}
                      </Button>
                      <Button
                        variant={action === "merge" ? "signal" : "primary"}
                        disabled={!canApply}
                        onClick={() => applyMutation.mutate()}
                      >
                        <ClipboardCheck className="h-4 w-4" />
                        {applyMutation.isPending ? "Applying..." : "Apply bulk decision"}
                      </Button>
                    </div>

                    {preview ? (
                      <label className="mt-5 flex items-start gap-3 rounded-lg border border-border bg-accent p-3 text-sm">
                        <input
                          type="checkbox"
                          checked={confirmed}
                          onChange={(event) => setConfirmed(event.target.checked)}
                          className="mt-1"
                        />
                        <span>
                          Preview locked <b>{preview.count.toLocaleString()}</b> currently open pairs. Apply{" "}
                          <b>{actionLabels[action]}</b> only if the server still finds exactly{" "}
                          <b>{preview.count.toLocaleString()}</b> matching open pairs; otherwise nothing is written and the lane must be previewed again.
                        </span>
                      </label>
                    ) : null}

                    {previewError ? <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">{previewError}</div> : null}
                    {applyError ? <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">{applyError}</div> : null}
                    {applyResult ? (
                      <div role="status" aria-live="polite" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                        Saved {applyResult.applied_count.toLocaleString()} {actionLabels[applyResult.action].toLowerCase()} decisions to review_decisions.csv.
                      </div>
                    ) : null}
                  </Card>

                  <Card className="grid content-start gap-4 p-4">
                    <div className="flex items-center gap-2">
                      {preview ? <CheckCircle2 className="h-4 w-4 text-merge" /> : <TriangleAlert className="h-4 w-4 text-defer" />}
                      <h2 className="font-semibold">{preview ? "Preview locked" : "Preview required"}</h2>
                    </div>
                    <div className="grid gap-3 text-sm text-muted-foreground">
                      <div className="flex items-center justify-between gap-3">
                        <span>Selected lane</span>
                        <span className="text-right font-medium text-foreground">{selectedLane.label}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span>Selected action</span>
                        <span className="font-medium text-foreground">{actionLabels[action]}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span>Preview count</span>
                        <span className="csv-mono font-medium text-foreground">{preview ? preview.count.toLocaleString() : "Not previewed"}</span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span>Reviewer</span>
                        <span className="max-w-[180px] truncate font-medium text-foreground" title={reviewerEmail || "Missing"}>
                          {reviewerEmail || "Missing"}
                        </span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-border p-3 text-sm">
                      <div className="mb-2 flex items-center gap-2 font-medium">
                        {selectedLane.id === "conflict_review" ? <XCircle className="h-4 w-4 text-danger" /> : <ShieldCheck className="h-4 w-4 text-merge" />}
                        API guardrails
                      </div>
                      <ul className="grid gap-1 text-muted-foreground">
                        <li>Reviewer email is required.</li>
                        <li>Research and defer decisions require a note.</li>
                        <li>Bulk merge is blocked when conflict flags are present.</li>
                        <li>Apply stops when the open-pair count changed after preview.</li>
                      </ul>
                      <details className="mt-3 rounded-md border border-border bg-background p-3">
                        <summary className="cursor-pointer font-medium">Conflict flags</summary>
                        <div className="mt-3 grid gap-3">
                          {data.conflict_flags.map((flag) => (
                            <div key={flag.column} className="grid gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{flag.label}</span>
                                <span className="csv-mono text-xs text-muted-foreground">{flag.column}</span>
                              </div>
                              <p className="text-muted-foreground">{flag.meaning}</p>
                              <p className="text-muted-foreground">{flag.operator_action}</p>
                            </div>
                          ))}
                        </div>
                      </details>
                    </div>
                  </Card>
                </div>

                <Card className="overflow-hidden">
                  <div className="border-b border-border p-4">
                    <h2 className="font-semibold">{preview ? "Preview sample" : "Lane sample"}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {preview
                        ? `${preview.count.toLocaleString()} open rows match the selected criteria.`
                        : `${selectedLane.open_count.toLocaleString()} open rows currently match this lane.`}
                    </p>
                  </div>
                  <PairSampleTable rows={previewRows} conflictLabels={conflictLabels} />
                </Card>
              </>
            ) : (
              <EmptyState
                title="No review lanes available"
                body="This run has no review_queue.csv rows to triage."
                icon={<ListChecks className="h-6 w-6" />}
              />
            )}
          </section>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <DistributionBars rows={data.open_reason_counts} title="Open review reasons" />
        <DistributionBars rows={data.cluster_workload.status_counts} title="Cluster status" />
      </div>

      <Card className="overflow-hidden">
        <div className="border-b border-border p-4">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-muted-foreground" />
            <h2 className="font-semibold">Largest clusters</h2>
          </div>
        </div>
        <div className="scrollbar-thin overflow-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-border bg-accent">
              <tr>
                <th className="px-4 py-3 font-medium">Canonical ID</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Rows</th>
              </tr>
            </thead>
            <tbody>
              {data.cluster_workload.largest_clusters.map((cluster) => (
                <tr key={cluster.canonical_id} className="border-b border-border last:border-b-0">
                  <td className="csv-mono px-4 py-3 text-xs">{cluster.canonical_id}</td>
                  <td className="px-4 py-3 font-medium">{cluster.name || "Unnamed cluster"}</td>
                  <td className="px-4 py-3">
                    <Badge tone={cluster.requires_review ? "amber" : "green"}>{titleize(cluster.status)}</Badge>
                  </td>
                  <td className="csv-mono px-4 py-3 text-right">{cluster.cluster_size.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
