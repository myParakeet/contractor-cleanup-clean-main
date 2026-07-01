export type SourceInfo = {
  path: string;
  directory: string;
  exists: boolean;
  candidates: string[];
  candidate_details?: {
    path: string;
    exists: boolean;
    sha256: string | null;
    encoding: string | null;
    row_count: number | null;
    column_count: number | null;
    last_modified: string | null;
    format?: SourceFormat;
    error: string | null;
  }[];
  sha256: string | null;
  encoding: string | null;
  row_count: number | null;
  column_count: number | null;
  last_modified: string | null;
  format?: SourceFormat;
  error: string | null;
};

export type SourceFormat = {
  valid: boolean;
  status: "valid" | "invalid";
  message: string;
  required_columns: string[];
  expected_column_count: number;
  missing_required_columns: string[];
  extra_columns: string[];
};

export type RunSummary = {
  id: string;
  path: string;
  timestamp: string;
  label: string;
  status: string;
  source_file?: string;
  source_filename?: string;
  source_sha256?: string;
  source_encoding?: string;
  limit_rows?: number | string | null;
  is_smoke?: boolean;
  source_row_count: number;
  source_column_count?: number;
  clean_row_count: number;
  review_count: number;
  auto_duplicate_edges: number;
  match_edge_count: number;
  auto_merge_percent: number;
  review_percent: number;
  warnings_count: number;
  warnings: string[];
  review_decisions_count: number;
  last_modified: string;
  validation_report?: string;
  command?: string;
  error?: string;
  ui_status?: {
    error?: string;
    process_log?: string;
    process_log_tail?: string;
    [key: string]: unknown;
  };
  files?: Record<string, number>;
  decision_counts?: Record<string, number>;
  match_decision_counts?: Record<string, number>;
  configs?: Record<string, unknown>;
};

export type RunPreview = {
  run_id: string;
  timestamp: string;
  requested_timestamp: string;
  label_adjusted: boolean;
  source_path: string;
  command: string;
};

export type TablePage = {
  rows: Record<string, unknown>[];
  columns: string[];
  total: number;
  page: number;
  page_size: number;
  decisions?: Record<string, ReviewDecision>;
};

export type ReviewDecision = {
  unique_id_l: string;
  unique_id_r: string;
  decision_reason: string;
  reviewer_action: "merge" | "separate" | "needs_research" | "defer";
  reviewer_note: string;
  reviewer_email: string;
  decided_at_iso: string;
  field_overrides_json?: string;
};

export type ConfigBundle = {
  files: Record<
    string,
    {
      path: string;
      values: Record<string, unknown>;
      metadata: Record<
        string,
        {
          label: string;
          description: string;
          units?: string | null;
          valid_range?: string | null;
          default_value?: unknown;
          why_it_matters: string;
          effect?: string | null;
          current_value?: unknown;
        }
      >;
    }
  >;
};

export type ConfigSnapshot = {
  id: string;
  path: string;
  created_at_iso: string | null;
  source: string;
  complete: boolean;
  files: {
    name: string;
    exists: boolean;
    size_bytes: number | null;
    last_modified: string | null;
  }[];
};

export type RunArtifact = {
  name: string;
  path: string;
  kind: string;
  size_bytes: number | null;
  row_count: number | null;
  last_modified: string;
  description: string;
};

export type FinalizationResult = {
  path: string;
  row_count: number;
  source_row_count: number;
  review_queue_count: number;
  review_decision_count: number;
  cluster_review_decision_count?: number;
  merge_decision_count: number;
  separate_decision_count: number;
  field_override_count?: number;
  source_map_path: string;
  report_path: string;
  warnings: string[];
};

export type MergePreviewCandidate = {
  unique_id: string;
  source_row_number: string;
  doe_unique_number: string;
  value: string;
};

export type MergePreviewField = {
  column: string;
  label: string;
  default_value: string;
  candidates: MergePreviewCandidate[];
};

export type MergePreview = {
  fields: MergePreviewField[];
  source_count: number;
  canonical_ids?: string[];
  note: string;
};

export type ReviewWorkbenchRowPreview = {
  edge_id: string;
  unique_id_l: string;
  unique_id_r: string;
  name_l: string;
  name_r: string;
  address_l: string;
  address_r: string;
  location_l: string;
  location_r: string;
  phone_l: string;
  phone_r: string;
  website_l: string;
  website_r: string;
  decision_reason: string;
  match_probability_percent: number;
  same_street_zip: boolean;
  same_phone: boolean;
  same_domain_zip: boolean;
  same_full_address: boolean;
  conflicts: string[];
};

export type ReviewLaneDefinition = {
  id: string;
  label: string;
  description: string;
  suggested_action: ReviewDecision["reviewer_action"];
  guardrail: string;
};

export type ReviewWorkbenchLane = ReviewLaneDefinition & {
  total_count: number;
  open_count: number;
  decided_count: number;
  conflict_count: number;
  probability_min_percent: number | null;
  probability_max_percent: number | null;
  sample: ReviewWorkbenchRowPreview[];
};

export type ReviewWorkbench = {
  run_id: string;
  summary: RunSummary;
  review_total: number;
  review_open: number;
  review_decided: number;
  saved_decisions: number;
  bulk_ready_open: number;
  lanes: ReviewWorkbenchLane[];
  conflict_flags: {
    column: string;
    label: string;
    meaning: string;
    operator_action: string;
  }[];
  reason_counts: { value: string; count: number }[];
  open_reason_counts: { value: string; count: number }[];
  cluster_workload: {
    total_clusters: number;
    review_clusters: number;
    multi_record_clusters: number;
    largest_cluster_size: number;
    status_counts: { value: string; count: number }[];
    largest_clusters: {
      canonical_id: string;
      name: string;
      cluster_size: number;
      status: string;
      requires_review: boolean;
    }[];
  };
};

export type BulkReviewRequest = {
  lane_id: string;
  action: ReviewDecision["reviewer_action"];
  note?: string;
  reviewer_email?: string;
  expected_count?: number;
  expected_hash?: string;
  limit?: number;
};

export type BulkReviewPreview = {
  run_id: string;
  lane: ReviewLaneDefinition;
  action: ReviewDecision["reviewer_action"];
  note_required: boolean;
  reviewer_required: boolean;
  count: number;
  expected_count: number;
  expected_hash: string;
  conflict_count: number;
  note: string;
  sample: ReviewWorkbenchRowPreview[];
};

export type BulkReviewApplyResult = {
  run_id: string;
  lane: ReviewLaneDefinition;
  action: ReviewDecision["reviewer_action"];
  applied_count: number;
  conflict_count: number;
  path: string;
  sample: ReviewWorkbenchRowPreview[];
};

const DEFAULT_API_TIMEOUT_MS = 30_000;

function parseErrorPayload(text: string, fallback: string) {
  if (!text.trim()) return fallback;
  try {
    const payload = JSON.parse(text);
    return typeof payload.detail === "string" ? payload.detail : JSON.stringify(payload.detail);
  } catch {
    return text;
  }
}

export async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const externalSignal = options?.signal;
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, DEFAULT_API_TIMEOUT_MS);
  const abortFromExternalSignal = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  externalSignal?.addEventListener("abort", abortFromExternalSignal, { once: true });

  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options?.headers || {})
      }
    });
  } catch (error) {
    if (timedOut) throw new Error(`Request timed out after ${DEFAULT_API_TIMEOUT_MS / 1000} seconds.`);
    if (controller.signal.aborted) throw new Error("Request was cancelled.");
    const message = error instanceof Error ? error.message : String(error || "Unknown network error");
    throw new Error(`Network request failed: ${message}`);
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abortFromExternalSignal);
  }
  const text = await response.text();
  if (!response.ok) {
    const message = parseErrorPayload(text, response.statusText);
    throw new Error(message || response.statusText);
  }
  if (!text.trim()) {
    throw new Error("API returned an empty response.");
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("API returned invalid JSON.");
  }
}

export const getHealth = () => apiFetch<{ status: string; version: string; python_version: string }>("/api/health");
export const getSource = () => apiFetch<SourceInfo>("/api/source");
export const profileSource = () => apiFetch<Record<string, unknown>>("/api/source/profile", { method: "POST" });
export const getConfig = () => apiFetch<ConfigBundle>("/api/config");
export const saveConfig = (files: Record<string, Record<string, unknown>>) =>
  apiFetch<{ diff: { file: string; path: string; before: unknown; after: unknown }[]; backup_path?: string | null }>("/api/config", {
    method: "PUT",
    body: JSON.stringify({ files })
  });
export const getConfigSnapshots = () => apiFetch<{ snapshots: ConfigSnapshot[] }>("/api/config/snapshots");
export const restoreConfigSnapshot = (snapshotId: string) =>
  apiFetch<{ snapshot: ConfigSnapshot; restored_files: string[]; backup_path: string; config: ConfigBundle }>(
    `/api/config/snapshots/${encodeURIComponent(snapshotId)}/restore`,
    { method: "POST" }
  );
export const getRuns = () => apiFetch<RunSummary[]>("/api/runs");
export const getRun = (runId: string) => apiFetch<RunSummary>(`/api/runs/${encodeURIComponent(runId)}`);
export const getRunArtifacts = (runId: string) =>
  apiFetch<{ run_id: string; artifacts: RunArtifact[] }>(`/api/runs/${encodeURIComponent(runId)}/artifacts`);

export function getTable(runId: string, table: "clean" | "clusters", params: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") query.set(key, String(value));
  });
  return apiFetch<TablePage>(`/api/runs/${encodeURIComponent(runId)}/${table}?${query}`);
}

export function getArtifactRows(runId: string, artifactName: string, params: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") query.set(key, String(value));
  });
  return apiFetch<TablePage>(
    `/api/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactName)}/rows?${query}`
  );
}

export function getReviewQueue(runId: string, params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") query.set(key, String(value));
  });
  return apiFetch<TablePage>(`/api/runs/${encodeURIComponent(runId)}/review-queue?${query}`);
}

export const getReviewWorkbench = (runId: string) =>
  apiFetch<ReviewWorkbench>(`/api/runs/${encodeURIComponent(runId)}/review-workbench`);
export const previewBulkReview = (runId: string, body: BulkReviewRequest) =>
  apiFetch<BulkReviewPreview>(`/api/runs/${encodeURIComponent(runId)}/review-workbench/bulk-preview`, {
    method: "POST",
    body: JSON.stringify(body)
  });
export const applyBulkReview = (runId: string, body: BulkReviewRequest) =>
  apiFetch<BulkReviewApplyResult>(`/api/runs/${encodeURIComponent(runId)}/review-workbench/bulk-apply`, {
    method: "POST",
    body: JSON.stringify(body)
  });

export const getReviewPairContext = (runId: string, edgeId: string) =>
  apiFetch<{
    edge_id: string;
    canonical_ids: string[];
    source_rows: Record<string, unknown>[];
    edges: Record<string, unknown>[];
    merge_preview: MergePreview;
  }>(`/api/runs/${encodeURIComponent(runId)}/review-queue/${encodeURIComponent(edgeId)}/context`);

export const startRun = (body: { label: string; source_path?: string; limit_rows?: number; encoding?: string }) =>
  apiFetch<{ run_id: string; ws_url: string; command: string }>("/api/runs", {
    method: "POST",
    body: JSON.stringify(body)
  });
export const previewRun = (body: { label: string; source_path?: string; limit_rows?: number; encoding?: string }) =>
  apiFetch<RunPreview>("/api/runs/preview", {
    method: "POST",
    body: JSON.stringify(body)
  });
export const cancelRun = (runId: string) =>
  apiFetch<{ cancelled: boolean }>(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
export const finalizeRun = (runId: string) =>
  apiFetch<FinalizationResult>(`/api/runs/${encodeURIComponent(runId)}/finalize`, { method: "POST" });
export const saveDecision = (
  runId: string,
  edgeId: string,
  body: {
    action: ReviewDecision["reviewer_action"];
    note?: string;
    reviewer_email?: string;
    field_overrides?: Record<string, string>;
  }
) =>
  apiFetch<{ decision: ReviewDecision; path: string }>(
    `/api/review-decisions/${encodeURIComponent(runId)}/${encodeURIComponent(edgeId)}`,
    {
      method: "PUT",
      body: JSON.stringify(body)
    }
  );
export const deleteDecision = (runId: string, edgeId: string) =>
  apiFetch<{ removed: boolean; path: string }>(
    `/api/review-decisions/${encodeURIComponent(runId)}/${encodeURIComponent(edgeId)}`,
    { method: "DELETE" }
  );
export const exportDecisions = (runId: string) =>
  apiFetch<{ path: string; row_count: number }>(`/api/review-decisions/${encodeURIComponent(runId)}/export`, {
    method: "POST"
  });
export const revealPath = (path: string) =>
  apiFetch<{ path: string; revealed: string }>("/api/reveal", {
    method: "POST",
    body: JSON.stringify({ path })
  });
export const compareRuns = (leftId: string, rightId: string) =>
  apiFetch<Record<string, unknown>>(
    `/api/runs/compare?left_id=${encodeURIComponent(leftId)}&right_id=${encodeURIComponent(rightId)}`
  );

export function formatPercent(value: unknown) {
  const number = Number(value || 0);
  return `${number.toFixed(1)}%`;
}

export function shortHash(value: string | null | undefined) {
  return value ? `${value.slice(0, 12)}...` : "Unavailable";
}
