import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Eye, FileCog, GitCompareArrows, History, Plus, Play, RotateCcw, Save, Search, SlidersHorizontal, X } from "lucide-react";
import {
  getConfig,
  getConfigSnapshots,
  getRun,
  getRuns,
  restoreConfigSnapshot,
  saveConfig,
  shortHash,
  type ConfigBundle,
  type ConfigSnapshot,
  type RunSummary
} from "../lib/api";
import { cloneJson, deepEqual, getPath, setPath, titleize } from "../lib/utils";
import { Button, Card, Badge, Skeleton, PageHeader, MetricTile, StatusPanel } from "../components/ui";
import { useUiStore } from "../state/uiStore";

const allowedBlockingColumns = [
  "name_norm",
  "postal5",
  "street_number_norm",
  "street_name_norm",
  "phone_match_key",
  "website_registered_domain",
  "city_norm",
  "state_norm",
  "name_prefix"
];

const numericBounds: Record<string, { min: number; max: number; step: number }> = {
  "probability_two_random_records_match": { min: 0, max: 1, step: 0.0001 },
  "training.deterministic_recall": { min: 0, max: 1, step: 0.01 },
  "training.em_convergence": { min: 0, max: 1, step: 0.0001 },
  "training.max_random_pairs": { min: 1, max: 10000000, step: 1 },
  "training.max_iterations": { min: 1, max: 1000, step: 1 },
  "decision_policy.prediction_min_probability": { min: 0, max: 1, step: 0.01 },
  "decision_policy.auto_match_probability": { min: 0, max: 1, step: 0.01 },
  "decision_policy.review_match_probability": { min: 0, max: 1, step: 0.01 },
  "decision_policy.deterministic_name_high": { min: 0, max: 100, step: 1 },
  "decision_policy.deterministic_name_medium": { min: 0, max: 100, step: 1 },
  "decision_policy.deterministic_address_high": { min: 0, max: 100, step: 1 },
  "decision_policy.locator_review_name_min": { min: 0, max: 100, step: 1 },
  "decision_policy.max_review_edges": { min: 1, max: 1000000, step: 1 },
  "diagnostics.max_dashboard_pairs": { min: 1, max: 1000000, step: 1 },
  "runtime.duckdb_threads": { min: 1, max: 64, step: 1 }
};

const numericListPaths = new Set([
  "comparisons.name_jaro_winkler_thresholds",
  "comparisons.address_jaro_winkler_thresholds",
  "comparisons.city_jaro_winkler_thresholds"
]);

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function flatten(value: unknown, prefix = ""): [string, unknown][] {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
      flatten(item, prefix ? `${prefix}.${key}` : key)
    );
  }
  return [[prefix, value]];
}

function countChanges(original: Record<string, unknown>, draft: Record<string, unknown>) {
  return flatten(draft).filter(([path, value]) => !deepEqual(getPath(original, path), value));
}

function clientErrors(files: Record<string, Record<string, unknown>>) {
  const errors: string[] = [];
  const splink = files["splink_current_dataset.yml"];
  const survivor = files["survivor_rules.yml"];
  const autoValue = getPath(splink || {}, "decision_policy.auto_match_probability");
  const reviewValue = getPath(splink || {}, "decision_policy.review_match_probability");
  if (finiteNumber(autoValue) && finiteNumber(reviewValue) && autoValue <= reviewValue) {
    errors.push("Auto-merge confidence threshold must be greater than review queue threshold.");
  }
  if (splink) {
    for (const [path, bounds] of Object.entries(numericBounds)) {
      const value = getPath(splink, path);
      if (value === undefined) continue;
      if (!finiteNumber(value)) {
        errors.push(`${titleize(path)} must be a number.`);
      } else if (value < bounds.min || value > bounds.max) {
        errors.push(`${titleize(path)} must be between ${bounds.min} and ${bounds.max}.`);
      }
    }
    for (const path of numericListPaths) {
      const value = getPath(splink, path);
      if (value === undefined) continue;
      if (!Array.isArray(value) || !value.length || !value.every((item) => finiteNumber(item) && item >= 0 && item <= 1)) {
        errors.push(`${titleize(path)} must be a non-empty list of numbers between 0 and 1.`);
      }
    }
  }
  const prefix = String(getPath(survivor || {}, "canonical_id_prefix") || "");
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix)) {
    errors.push("Canonical ID prefix must start with a letter and use only letters, digits, and underscores.");
  }
  return errors;
}

function FieldEditor({
  path,
  value,
  onChange
}: {
  path: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const inputClass = "w-full min-w-0 rounded-md border border-border bg-background px-3";
  const textareaClass = "min-h-20 w-full min-w-0 resize-y rounded-md border border-border bg-background p-3 leading-5 [overflow-wrap:anywhere]";
  if (typeof value === "boolean") {
    return (
      <label className="inline-flex items-center gap-3">
        <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />
        <span className="text-sm">{value ? "Enabled" : "Disabled"}</span>
      </label>
    );
  }
  const bounds = numericBounds[path];
  if (bounds || typeof value === "number") {
    const numericValue = finiteNumber(value) ? value : "";
    const max = bounds?.max ?? (finiteNumber(value) && value <= 1 ? 1 : finiteNumber(value) && value <= 100 ? 100 : 10);
    const step = bounds?.step ?? (finiteNumber(value) && value <= 1 ? 0.01 : 1);
    const min = bounds?.min ?? 0;
    const parseNumericInput = (raw: string) => {
      const text = raw.trim();
      if (!text) return "";
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : raw;
    };
    return (
      <div className="grid gap-3">
        {finiteNumber(value) ? (
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        ) : null}
        <input
          type="number"
          className={`h-10 ${inputClass}`}
          value={numericValue}
          min={min}
          max={max}
          step={step}
          onChange={(event) => onChange(parseNumericInput(event.target.value))}
        />
      </div>
    );
  }
  if (numericListPaths.has(path)) {
    const values = Array.isArray(value) ? value : [];
    return (
      <textarea
        className="min-h-24 w-full min-w-0 resize-y rounded-md border border-border bg-background p-3 leading-5 [overflow-wrap:anywhere]"
        value={values.join("\n")}
        onChange={(event) =>
          onChange(
            event.target.value.split("\n").map((item) => {
              const text = item.trim();
              if (!text) return "";
              const parsed = Number(text);
              return Number.isFinite(parsed) ? parsed : text;
            })
          )
        }
      />
    );
  }
  if (typeof value === "string") {
    if (value.length > 56 || value.includes("\n")) {
      return (
        <textarea
          className={textareaClass}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    }
    return (
      <input
        className={`h-10 ${inputClass}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "string" || typeof item === "number")) {
    return (
      <textarea
        className="min-h-24 w-full min-w-0 resize-y rounded-md border border-border bg-background p-3 leading-5 [overflow-wrap:anywhere]"
        value={value.join("\n")}
        onChange={(event) =>
          onChange(
            event.target.value
              .split("\n")
              .map((item) => item.trim())
              .filter(Boolean)
          )
        }
      />
    );
  }
  return <JsonEditor value={value} onChange={onChange} minHeight="min-h-32" />;
}

function JsonEditor({
  value,
  onChange,
  minHeight = "min-h-32"
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  minHeight?: string;
}) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState("");

  useEffect(() => {
    setText(JSON.stringify(value, null, 2));
    setError("");
  }, [value]);

  return (
    <div className="grid gap-2">
      <textarea
        className={`csv-mono ${minHeight} w-full rounded-md border border-border bg-background p-3 text-xs`}
        value={text}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);
          try {
            onChange(JSON.parse(nextText));
            setError("");
          } catch (parseError) {
            const message = parseError instanceof Error ? parseError.message : "Invalid JSON";
            setError(message);
          }
        }}
      />
      {error ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
          Invalid JSON: {error}
        </div>
      ) : null}
    </div>
  );
}

function KnownMatchGroupsEditor({
  groups,
  onChange
}: {
  groups: unknown;
  onChange: (value: unknown) => void;
}) {
  const rows = Array.isArray(groups) ? (groups as Record<string, unknown>[]) : [];
  const sourceIdCount = rows.reduce((total, group) => {
    const ids = Array.isArray(group.source_doe_unique_numbers) ? group.source_doe_unique_numbers : [];
    return total + ids.length;
  }, 0);
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 rounded-md border border-border bg-accent p-3 text-sm sm:grid-cols-3">
        <div>
          <div className="text-xs text-muted-foreground">Groups</div>
          <div className="mt-1 text-xl font-semibold">{rows.length.toLocaleString()}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Source IDs</div>
          <div className="mt-1 text-xl font-semibold">{sourceIdCount.toLocaleString()}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Mode</div>
          <div className="mt-1 font-medium">Candidate-pair smoke checks</div>
        </div>
      </div>
      {rows.length ? (
        <div className="overflow-hidden rounded-md border border-border">
          {rows.map((group, index) => {
            const ids = Array.isArray(group.source_doe_unique_numbers) ? group.source_doe_unique_numbers.map(String) : [];
            return (
              <div key={`${String(group.name || "group")}-${index}`} className="grid gap-2 border-b border-border p-3 last:border-b-0">
                <div className="font-medium">{String(group.name || `Group ${index + 1}`)}</div>
                <div className="csv-mono text-xs text-muted-foreground">{ids.length ? ids.join(", ") : "No source IDs listed"}</div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-md border border-border p-3 text-sm text-muted-foreground">No known match groups are configured.</div>
      )}
      <details className="rounded-md border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">Edit known groups JSON</summary>
        <div className="mt-3">
          <JsonEditor value={groups} onChange={onChange} minHeight="min-h-56" />
        </div>
      </details>
    </div>
  );
}

function BlockingRulesEditor({
  rules,
  onChange
}: {
  rules: unknown;
  onChange: (value: unknown) => void;
}) {
  const rows = Array.isArray(rules) ? (rules as Record<string, unknown>[]) : [];
  const update = (next: Record<string, unknown>[]) => onChange(next);
  return (
    <div className="grid gap-3">
      {rows.map((rule, index) => (
        <div key={index} className="rounded-md border border-border p-3">
          <div className="grid gap-3 md:grid-cols-[180px_minmax(0,1fr)_auto]">
            <label className="grid min-w-0 gap-1">
              <span className="text-xs font-medium text-muted-foreground">Rule name</span>
              <input
                className="h-10 w-full min-w-0 rounded-md border border-border bg-background px-3"
                value={String(rule.name || "")}
                onChange={(event) => {
                  const next = [...rows];
                  next[index] = { ...rule, name: event.target.value };
                  update(next);
                }}
              />
            </label>
            <label className="grid min-w-0 gap-1">
              <span className="text-xs font-medium text-muted-foreground">Rationale</span>
              <textarea
                className="min-h-20 w-full min-w-0 resize-y rounded-md border border-border bg-background p-3 leading-5 [overflow-wrap:anywhere]"
                value={String(rule.description || "")}
                onChange={(event) => {
                  const next = [...rows];
                  next[index] = { ...rule, description: event.target.value };
                  update(next);
                }}
              />
            </label>
            <Button
              variant="ghost"
              size="sm"
              className="self-end"
              onClick={() => update(rows.filter((_, rowIndex) => rowIndex !== index))}
              aria-label={`Remove blocking rule ${index + 1}`}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {allowedBlockingColumns.map((column) => {
              const selected = Array.isArray(rule.columns) && rule.columns.includes(column);
              return (
                <button
                  type="button"
                  key={column}
                  onClick={() => {
                    const columns = new Set(Array.isArray(rule.columns) ? (rule.columns as string[]) : []);
                    if (selected) columns.delete(column);
                    else columns.add(column);
                    const next = [...rows];
                    next[index] = { ...rule, columns: Array.from(columns) };
                    update(next);
                  }}
                  className={`rounded-full border px-3 py-1 text-xs ${
                    selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-accent"
                  }`}
                >
                  {column}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <Button
        variant="outline"
        onClick={() =>
          update([
            ...rows,
            {
              name: "new_rule",
              columns: ["name_norm", "postal5"],
              description: "Describe why this candidate rule is useful."
            }
          ])
        }
      >
        <Plus className="h-4 w-4" />
        Add blocking rule
      </Button>
    </div>
  );
}

function SettingCard({
  fileName,
  path,
  value,
  metadata,
  baseline,
  originalValue,
  dirty,
  onChange
}: {
  fileName: string;
  path: string;
  value: unknown;
  metadata: Record<string, { label: string; why_it_matters: string; effect?: string | null; valid_range?: string | null; units?: string | null; default_value?: unknown }>;
  baseline: unknown;
  originalValue: unknown;
  dirty: boolean;
  onChange: (value: unknown) => void;
}) {
  const item = metadata[path];
  const title = item?.label || titleize(path);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{title}</h3>
            {dirty ? <Badge tone="amber">Unsaved</Badge> : null}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{item?.why_it_matters || "Pipeline configuration value."}</p>
          {item?.effect ? <p className="mt-1 text-xs text-muted-foreground">{item.effect}</p> : null}
          <div className="mt-3 flex min-w-0 flex-wrap gap-2">
            <Badge tone="neutral" className="max-w-full min-w-0">
              <span className="mr-1 text-muted-foreground">YAML path</span>
              <span className="csv-mono min-w-0 break-all">{path}</span>
            </Badge>
            <Badge tone="neutral">{valueKind(value)}</Badge>
            {item?.units ? <Badge tone="neutral">{item.units}</Badge> : null}
          </div>
          {item?.valid_range || item?.default_value !== undefined ? (
            <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
              {item.valid_range ? <div>Valid range: {item.valid_range}</div> : null}
              {item.default_value !== undefined ? (
                <div>
                  Default: <span className="csv-mono break-words [overflow-wrap:anywhere]">{valueSummary(item.default_value)}</span>
                </div>
              ) : null}
            </div>
          ) : null}
          {baseline !== undefined ? (
            <div className="mt-3 rounded-md border border-border bg-accent p-2 text-xs">
              Baseline from selected run:{" "}
              <span className="csv-mono break-words [overflow-wrap:anywhere]">{valueSummary(baseline)}</span>
            </div>
          ) : null}
        </div>
        <div className="csv-mono rounded-md bg-accent px-3 py-1 text-sm">{fileName.replace(".yml", "")}</div>
      </div>
      {dirty ? (
        <div className="mt-4 grid gap-3 rounded-lg border border-defer/40 bg-defer/10 p-3 text-xs sm:grid-cols-2">
          <div className="min-w-0">
            <div className="font-medium text-muted-foreground">Disk value</div>
            <div className="csv-mono mt-1 break-words [overflow-wrap:anywhere]">{valueSummary(originalValue)}</div>
          </div>
          <div className="min-w-0">
            <div className="font-medium text-muted-foreground">Draft value</div>
            <div className="csv-mono mt-1 break-words [overflow-wrap:anywhere]">{valueSummary(value)}</div>
          </div>
        </div>
      ) : null}
      <div className="mt-4">
        {path === "blocking_rules" ? (
          <BlockingRulesEditor rules={value} onChange={onChange} />
        ) : fileName === "known_examples.yml" && path === "known_match_groups" ? (
          <KnownMatchGroupsEditor groups={value} onChange={onChange} />
        ) : (
          <FieldEditor path={path} value={value} onChange={onChange} />
        )}
      </div>
    </Card>
  );
}

type SettingRow = {
  file: string;
  path: string;
  value: unknown;
  title: string;
  why: string;
  effect: string;
};

type ConfigChange = {
  file: string;
  path: string;
  before: unknown;
  after: unknown;
};

function PendingChangeCard({ change }: { change: ConfigChange }) {
  return (
    <div className="grid gap-3 rounded-lg border border-border bg-background p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{change.file}</Badge>
            <Badge tone={valueKind(change.before) === valueKind(change.after) ? "neutral" : "amber"}>
              {valueKind(change.before)}{" -> "}{valueKind(change.after)}
            </Badge>
          </div>
          <div className="csv-mono mt-2 break-words text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">
            {change.path}
          </div>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 rounded-md border border-border bg-card p-3">
          <div className="text-xs font-medium uppercase text-muted-foreground">Disk value</div>
          <pre className="csv-mono mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 [overflow-wrap:anywhere]">
            {valueSummary(change.before)}
          </pre>
        </div>
        <div className="min-w-0 rounded-md border border-defer/40 bg-defer/10 p-3">
          <div className="text-xs font-medium uppercase text-muted-foreground">Draft value</div>
          <pre className="csv-mono mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 [overflow-wrap:anywhere]">
            {valueSummary(change.after)}
          </pre>
        </div>
      </div>
    </div>
  );
}

function settingMatchesSearch(row: SettingRow, search: string) {
  if (!search.trim()) return true;
  const needle = search.toLowerCase();
  return [row.path, row.title, row.why, row.effect, JSON.stringify(row.value)]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(needle));
}

function groupLabel(path: string) {
  const group = path.split(".")[0] || "general";
  return titleize(group);
}

function valueKind(value: unknown) {
  if (Array.isArray(value)) return "array";
  if (value === null || value === undefined) return "blank";
  return typeof value;
}

function valueSummary(value: unknown) {
  if (typeof value === "string") return value || "\"\"";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const serialized = JSON.stringify(value, null, 2);
  return serialized === undefined ? String(value) : serialized;
}

function snapshotLabel(snapshot: ConfigSnapshot) {
  if (!snapshot.created_at_iso) return snapshot.id;
  return `${snapshot.id} (${snapshot.created_at_iso.replace("T", " ")})`;
}

function formatSnapshotBytes(value: number | null | undefined) {
  if (!value) return "0 B";
  if (value < 1024) return `${value.toLocaleString()} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function SnapshotCard({
  snapshot,
  restoring,
  onRestore
}: {
  snapshot: ConfigSnapshot;
  restoring: boolean;
  onRestore: () => void;
}) {
  const files = snapshot.files || [];
  const availableFiles = files.filter((file) => file.exists);
  const missingFiles = files.length - availableFiles.length;
  const totalBytes = availableFiles.reduce((total, file) => total + (file.size_bytes || 0), 0);
  return (
    <div className="grid gap-3 rounded-lg border border-border bg-background p-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="csv-mono min-w-0 break-words text-sm font-semibold [overflow-wrap:anywhere]" title={snapshot.path}>
            {snapshotLabel(snapshot)}
          </span>
          <Badge tone={snapshot.complete ? "green" : "red"}>{snapshot.complete ? "Complete" : "Incomplete"}</Badge>
          {missingFiles ? <Badge tone="red">{missingFiles.toLocaleString()} missing file{missingFiles === 1 ? "" : "s"}</Badge> : null}
        </div>
        <div className="mt-3 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
          <div className="rounded-md border border-border bg-card p-2">
            <div className="font-medium uppercase">Source</div>
            <div className="mt-1 break-words text-foreground [overflow-wrap:anywhere]">{snapshot.source || "Unknown"}</div>
          </div>
          <div className="rounded-md border border-border bg-card p-2">
            <div className="font-medium uppercase">Files captured</div>
            <div className="mt-1 text-foreground">
              {availableFiles.length.toLocaleString()} available / {files.length.toLocaleString()} expected
            </div>
          </div>
          <div className="rounded-md border border-border bg-card p-2">
            <div className="font-medium uppercase">Size</div>
            <div className="mt-1 text-foreground">{formatSnapshotBytes(totalBytes)}</div>
          </div>
        </div>
        {files.length ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {files.slice(0, 4).map((file) => (
              <Badge key={file.name} tone={file.exists ? "neutral" : "red"}>
                {file.name}
              </Badge>
            ))}
            {files.length > 4 ? <Badge tone="neutral">+{(files.length - 4).toLocaleString()} more</Badge> : null}
          </div>
        ) : null}
        <div className="csv-mono mt-3 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]" title={snapshot.path}>
          {snapshot.path}
        </div>
      </div>
      <Button
        variant="outline"
        disabled={!snapshot.complete || restoring}
        onClick={onRestore}
        aria-label={`Restore snapshot ${snapshot.id}`}
      >
        <ArchiveRestore className="h-4 w-4" />
        Restore
      </Button>
    </div>
  );
}

function baselineRunLabel(run: {
  label: string;
  timestamp: string;
  source_row_count: number;
  source_filename?: string;
  source_sha256?: string;
  status: string;
}) {
  const source = run.source_filename || "unknown source";
  return `${run.label} - ${run.timestamp} - ${run.source_row_count.toLocaleString()} rows - ${source} - ${shortHash(run.source_sha256)} - ${run.status}`;
}

export function ConfigurePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const config = useQuery({ queryKey: ["config"], queryFn: getConfig });
  const snapshots = useQuery({ queryKey: ["configSnapshots"], queryFn: getConfigSnapshots });
  const runs = useQuery({ queryKey: ["runs"], queryFn: getRuns });
  const setRunDraft = useUiStore((state) => state.setRunDraft);
  const [draft, setDraft] = useState<Record<string, Record<string, unknown>>>({});
  const [original, setOriginal] = useState<Record<string, Record<string, unknown>>>({});
  const [activeFile, setActiveFile] = useState("splink_current_dataset.yml");
  const [diffOpen, setDiffOpen] = useState(false);
  const [baselineId, setBaselineId] = useState("");
  const [settingSearch, setSettingSearch] = useState("");
  const baseline = useQuery({
    queryKey: ["run", baselineId],
    queryFn: () => getRun(baselineId),
    enabled: Boolean(baselineId)
  });

  const applyConfigBundle = (bundle: ConfigBundle) => {
    const values = Object.fromEntries(
      Object.entries(bundle.files).map(([file, item]) => [file, cloneJson(item.values)])
    );
    setDraft(values);
    setOriginal(cloneJson(values));
  };

  useEffect(() => {
    if (config.data) {
      applyConfigBundle(config.data);
    }
  }, [config.data]);

  const changes = useMemo<ConfigChange[]>(() => {
    return Object.entries(draft).flatMap(([file, values]) =>
      countChanges(original[file] || {}, values).map(([path, value]) => ({
        file,
        path,
        before: getPath(original[file] || {}, path),
        after: value
      }))
    );
  }, [draft, original]);
  const changeCountsByFile = useMemo(() => {
    return changes.reduce<Record<string, number>>((counts, change) => {
      counts[change.file] = (counts[change.file] || 0) + 1;
      return counts;
    }, {});
  }, [changes]);
  const publicationImpactChanges = useMemo(
    () =>
      changes.filter(
        (change) =>
          change.file === "splink_current_dataset.yml" &&
          (change.path.startsWith("comparisons.") ||
            change.path.startsWith("decision_policy.") ||
            change.path === "blocking_rules" ||
            change.path.startsWith("blocking_rules."))
      ),
    [changes]
  );
  const errors = useMemo(() => clientErrors(draft), [draft]);

  useEffect(() => {
    if (!changes.length) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [changes.length]);

  const mutation = useMutation({
    mutationFn: () => saveConfig(draft),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["config"] });
      queryClient.invalidateQueries({ queryKey: ["configSnapshots"] });
      setOriginal(cloneJson(draft));
    }
  });

  const restoreMutation = useMutation({
    mutationFn: (snapshotId: string) => restoreConfigSnapshot(snapshotId),
    onSuccess: (result) => {
      applyConfigBundle(result.config);
      queryClient.invalidateQueries({ queryKey: ["config"] });
      queryClient.invalidateQueries({ queryKey: ["configSnapshots"] });
    }
  });

  const updateValue = (file: string, path: string, value: unknown) => {
    setDraft((current) => {
      const next = cloneJson(current);
      setPath(next[file], path, value);
      return next;
    });
  };

  const smokeWithSettings = () => {
    setRunDraft({ label: "settings_smoke", limitRows: "500", encoding: "" });
    navigate("/run?label=settings_smoke&limit_rows=500");
  };

  const restoreSnapshot = (snapshot: ConfigSnapshot) => {
    const suffix = changes.length ? " Unsaved edits on this page will be discarded." : "";
    const confirmed = window.confirm(
      `Restore parameter snapshot ${snapshot.id}? Current parameters will be backed up first.${suffix}`
    );
    if (confirmed) restoreMutation.mutate(snapshot.id);
  };

  const activeRows = useMemo(() => {
    const metadata = config.data?.files[activeFile]?.metadata || {};
    return flatten(draft[activeFile] || {})
      .filter(([path]) => path)
      .map(([path, value]) => {
        const item = metadata[path];
        return {
          file: activeFile,
          path,
          value,
          title: item?.label || titleize(path),
          why: item?.why_it_matters || "",
          effect: item?.effect || ""
        };
      });
  }, [activeFile, config.data?.files, draft]);
  const visibleRows = useMemo(
    () => activeRows.filter((row) => settingMatchesSearch(row, settingSearch)),
    [activeRows, settingSearch]
  );
  const groupedRows = useMemo(() => {
    return visibleRows.reduce<Record<string, SettingRow[]>>((groups, row) => {
      const label = groupLabel(row.path);
      groups[label] = [...(groups[label] || []), row];
      return groups;
    }, {});
  }, [visibleRows]);
  const configFileCount = Object.keys(draft).length;
  const totalSettingCount = useMemo(() => {
    return Object.values(draft).reduce((total, values) => total + flatten(values).filter(([path]) => path).length, 0);
  }, [draft]);
  const snapshotCount = snapshots.data?.snapshots?.length || 0;
  const activeFileChangeCount = countChanges(original[activeFile] || {}, draft[activeFile] || {}).length;
  const selectedBaseline = (baseline.data || (runs.data || []).find((run) => run.id === baselineId)) as RunSummary | undefined;
  const verificationReady = !changes.length && (mutation.isSuccess || restoreMutation.isSuccess);
  const verificationTitle = restoreMutation.isSuccess
    ? "Parameters restored"
    : mutation.isSuccess && !changes.length
      ? "Parameters saved"
      : changes.length
        ? "Parameter edits are not saved yet"
        : "Parameter change workflow";
  const verificationTone = errors.length ? "red" : changes.length ? "amber" : verificationReady ? "green" : "neutral";
  const parameterSections = [
    {
      id: "change-ledger",
      label: "Change ledger",
      detail: changes.length ? `${changes.length.toLocaleString()} unsaved` : "Draft matches disk",
      icon: SlidersHorizontal,
      tone: changes.length ? "amber" : "green"
    },
    {
      id: "verification",
      label: "Verification",
      detail: errors.length ? `${errors.length.toLocaleString()} issue${errors.length === 1 ? "" : "s"}` : verificationReady ? "Smoke test ready" : "Save before run",
      icon: Play,
      tone: errors.length ? "red" : verificationReady ? "green" : changes.length ? "amber" : "neutral"
    },
    {
      id: "baseline",
      label: "Baseline",
      detail: baselineId ? "Run selected" : `${(runs.data || []).length.toLocaleString()} runs available`,
      icon: GitCompareArrows,
      tone: baselineId ? "green" : "neutral"
    },
    {
      id: "snapshots",
      label: "Snapshots",
      detail: `${snapshotCount.toLocaleString()} restore point${snapshotCount === 1 ? "" : "s"}`,
      icon: History,
      tone: snapshotCount ? "green" : "neutral"
    },
    {
      id: "yaml-bundles",
      label: "YAML bundles",
      detail: `${totalSettingCount.toLocaleString()} settings indexed`,
      icon: FileCog,
      tone: activeFileChangeCount ? "amber" : "neutral"
    }
  ] as const;

  if (config.isLoading) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-14" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (config.error) {
    return (
      <div className="grid gap-4">
        <PageHeader
          eyebrow="Parameter console"
          title="Parameters"
          description="Tune fuzzy matching thresholds, blocking rules, survivor logic, and known examples while preserving auditable YAML snapshots."
          meta={<Badge tone="red">Config unavailable</Badge>}
        />
        <StatusPanel
          title="Configuration unavailable"
          tone="red"
          action={
            <Button variant="outline" onClick={() => config.refetch()} disabled={config.isFetching}>
              {config.isFetching ? "Retrying..." : "Retry"}
            </Button>
          }
        >
          Could not load the editable configuration files. No parameters have been changed.
          <div className="mt-2 break-words font-mono text-xs [overflow-wrap:anywhere]">{config.error.message}</div>
        </StatusPanel>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow="Parameter console"
        title="Parameters"
        description="Tune fuzzy matching thresholds, blocking rules, survivor logic, and known examples while preserving auditable YAML snapshots."
        meta={
          <>
            <Badge tone={errors.length ? "red" : "green"}>{errors.length ? `${errors.length} validation issue${errors.length === 1 ? "" : "s"}` : "Client checks passing"}</Badge>
            <Badge tone={changes.length ? "amber" : "neutral"}>{changes.length ? `${changes.length} pending edit${changes.length === 1 ? "" : "s"}` : "Draft matches disk"}</Badge>
            {baselineId ? <Badge tone="neutral">Baseline selected</Badge> : null}
          </>
        }
      />

      <nav aria-label="Parameter page sections" className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
        {parameterSections.map((section) => {
          const Icon = section.icon;
          return (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="group grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-lg border border-border bg-card p-3 text-sm transition hover:border-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border bg-background">
                <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="break-words font-semibold [overflow-wrap:anywhere]">{section.label}</span>
                  <Badge tone={section.tone}>{section.detail}</Badge>
                </span>
              </span>
            </a>
          );
        })}
      </nav>

      <section id="change-ledger" aria-label="Change ledger" className="sticky top-0 z-10 -mx-4 scroll-mt-24 border-b border-border bg-background/95 px-4 py-3 backdrop-blur lg:top-0">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-card">
              <SlidersHorizontal className="h-5 w-5 text-signal" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold">Change ledger</div>
              <p className="mt-1 text-sm text-muted-foreground">Save writes a backup snapshot first; restore also keeps the previous config.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={changes.length ? "amber" : "green"}>{changes.length} unsaved changes</Badge>
            <Button variant="outline" disabled={!changes.length} onClick={() => setDraft(cloneJson(original))}>
              <RotateCcw className="h-4 w-4" />
              Discard
            </Button>
            <Button variant="outline" disabled={!changes.length} onClick={() => setDiffOpen(true)}>
              <Eye className="h-4 w-4" />
              Preview diff
            </Button>
            <Button disabled={!changes.length || Boolean(errors.length) || mutation.isPending} onClick={() => mutation.mutate()}>
              <Save className="h-4 w-4" />
              Save
            </Button>
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Config files"
          value={configFileCount.toLocaleString()}
          detail="Splink, survivor rules, and known examples"
        />
        <MetricTile label="Settings indexed" value={totalSettingCount.toLocaleString()} detail="Flattened editable YAML paths" />
        <MetricTile
          label="Active file edits"
          value={activeFileChangeCount.toLocaleString()}
          detail={activeFile.replace(".yml", "")}
          tone={activeFileChangeCount ? "amber" : "neutral"}
        />
        <MetricTile
          label="Snapshots"
          value={snapshotCount.toLocaleString()}
          detail="Backups available for restore"
          tone={snapshotCount ? "green" : "neutral"}
        />
      </div>

      <section id="verification" aria-label="Parameter verification" className="grid scroll-mt-24 gap-3">
        <StatusPanel
          title={verificationTitle}
          tone={verificationTone}
          action={
            verificationReady ? (
              <Button onClick={smokeWithSettings}>
                <Play className="h-4 w-4" />
                Run 500-row smoke test
              </Button>
            ) : null
          }
        >
          <div className="grid gap-3">
            <p>
              {verificationReady
                ? "Use a bounded smoke run to compare behavior before launching a full selected-source run."
                : changes.length
                  ? "Preview the diff and save the draft before using these parameters in a run."
                  : "Edit audit-safe YAML paths, save with an automatic snapshot, then validate the change with a 500-row smoke run."}
            </p>
            <div className="grid gap-2 md:grid-cols-3">
              <div className="rounded-md border border-border/70 bg-background/70 p-3">
                <div className="font-mono text-[11px] uppercase text-muted-foreground">Step 01</div>
                <div className="mt-1 font-semibold text-foreground">Review diff</div>
                <div className="mt-1 text-xs text-muted-foreground">{changes.length.toLocaleString()} pending edit{changes.length === 1 ? "" : "s"}</div>
              </div>
              <div className="rounded-md border border-border/70 bg-background/70 p-3">
                <div className="font-mono text-[11px] uppercase text-muted-foreground">Step 02</div>
                <div className="mt-1 font-semibold text-foreground">Snapshot save</div>
                <div className="mt-1 text-xs text-muted-foreground">{snapshotCount.toLocaleString()} restore point{snapshotCount === 1 ? "" : "s"} listed</div>
              </div>
              <div className="rounded-md border border-border/70 bg-background/70 p-3">
                <div className="font-mono text-[11px] uppercase text-muted-foreground">Step 03</div>
                <div className="mt-1 font-semibold text-foreground">Smoke verification</div>
                <div className="mt-1 text-xs text-muted-foreground">{verificationReady ? "Ready to launch" : "Available after save or restore"}</div>
              </div>
            </div>
            {mutation.isSuccess && !changes.length && mutation.data?.backup_path ? (
              <div className="csv-mono break-words rounded-md border border-border bg-background p-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                Backup snapshot: {mutation.data.backup_path}
              </div>
            ) : null}
            {restoreMutation.isSuccess ? (
              <div className="grid gap-1 rounded-md border border-border bg-background p-2 text-xs text-muted-foreground">
                <div className="csv-mono break-words [overflow-wrap:anywhere]">Restored snapshot: {restoreMutation.data.snapshot.id}</div>
                <div className="csv-mono break-words [overflow-wrap:anywhere]">Previous config backup: {restoreMutation.data.backup_path}</div>
              </div>
            ) : null}
          </div>
        </StatusPanel>

        {errors.length ? (
          <StatusPanel title="Fix parameter errors before saving" tone="red">
            {errors.map((error) => (
              <div key={error}>{error}</div>
            ))}
          </StatusPanel>
        ) : null}
        {publicationImpactChanges.length ? (
          <StatusPanel title="Publication-impacting matching edits" tone="amber">
            These threshold, decision, or blocking changes affect future publication runs. Save them, run a bounded smoke test, and compare review_queue.csv before using a full run for handoff.
          </StatusPanel>
        ) : null}
        {mutation.error ? <Badge tone="red">{mutation.error.message}</Badge> : null}
        {restoreMutation.error ? <Badge tone="red">{restoreMutation.error.message}</Badge> : null}
      </section>

      <section id="baseline" aria-label="Baseline comparison" className="scroll-mt-24">
      <Card className="p-4">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,420px)] lg:items-end">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <GitCompareArrows className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold">Baseline comparison</div>
              <p className="mt-1 text-sm text-muted-foreground">
                Show prior run values beside each editable setting so tuning changes stay anchored to actual outcomes.
              </p>
            </div>
          </div>
          <label className="grid min-w-0 gap-2">
            <span className="text-sm font-medium">Compare to baseline</span>
            <select
              className="h-10 min-w-0 max-w-full truncate rounded-md border border-border bg-background px-3"
              value={baselineId}
              onChange={(event) => setBaselineId(event.target.value)}
            >
              <option value="">No baseline selected</option>
              {(runs.data || []).map((run) => (
                <option key={run.id} value={run.id}>
                  {baselineRunLabel(run)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {baselineId ? (
          <div className="mt-4 rounded-lg border border-border bg-background p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">Selected baseline run</div>
              {selectedBaseline ? (
                <Badge tone={selectedBaseline.status === "complete" ? "green" : selectedBaseline.status === "running" ? "amber" : "red"}>
                  {selectedBaseline.status}
                </Badge>
              ) : baseline.isLoading ? (
                <Badge tone="neutral">Loading</Badge>
              ) : null}
            </div>
            {baseline.isLoading && !selectedBaseline ? (
              <div className="mt-2 text-sm text-muted-foreground">Loading baseline run details...</div>
            ) : selectedBaseline ? (
              <div className="mt-3 grid gap-3 text-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div className="min-w-0">
                  <div className="text-xs font-medium uppercase text-muted-foreground">Run identity</div>
                  <div className="mt-1 break-words font-medium [overflow-wrap:anywhere]">
                    {selectedBaseline.label} - {selectedBaseline.timestamp}
                  </div>
                  <div className="mt-1 text-muted-foreground">{selectedBaseline.source_row_count.toLocaleString()} source rows</div>
                  <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{selectedBaseline.id}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium uppercase text-muted-foreground">Source fingerprint</div>
                  <div className="mt-1 break-words font-medium [overflow-wrap:anywhere]">
                    {selectedBaseline.source_filename || selectedBaseline.source_file || "Unknown source"}
                  </div>
                  <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {selectedBaseline.source_file || "No source path recorded"}
                  </div>
                  <div className="csv-mono mt-1 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    SHA256 {selectedBaseline.source_sha256 || "Unavailable"}
                  </div>
                </div>
              </div>
            ) : baseline.error ? (
              <div className="mt-2 text-sm text-red-600">Could not load baseline details: {baseline.error.message}</div>
            ) : null}
          </div>
        ) : null}
      </Card>
      </section>

      <section id="snapshots" aria-label="Saved parameter snapshots" className="scroll-mt-24">
      <Card className="p-4">
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <History className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-semibold">Saved Parameter Snapshots</h2>
              <p className="mt-1 text-sm text-muted-foreground">Snapshots are written under outputs/config_snapshots/ before each save or restore.</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => snapshots.refetch()} disabled={snapshots.isFetching}>
            <RotateCcw className="h-4 w-4" />
            {snapshots.isFetching ? "Refreshing" : "Refresh"}
          </Button>
        </div>
        <div className="mt-4 grid gap-3">
          {(snapshots.data?.snapshots || []).slice(0, 6).map((snapshot) => (
            <SnapshotCard
              key={snapshot.id}
              snapshot={snapshot}
              restoring={restoreMutation.isPending}
              onRestore={() => restoreSnapshot(snapshot)}
            />
          ))}
          {!snapshots.isLoading && !(snapshots.data?.snapshots || []).length ? (
            <div className="border-t border-border pt-3 text-sm text-muted-foreground">No saved parameter snapshots yet.</div>
          ) : null}
          {snapshots.error ? <Badge tone="red">{snapshots.error.message}</Badge> : null}
        </div>
      </Card>
      </section>

      <section id="yaml-bundles" aria-label="Editable YAML bundles" className="scroll-mt-24">
      <Tabs.Root value={activeFile} onValueChange={setActiveFile}>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <FileCog className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div>
              <div className="font-semibold">Editable YAML bundles</div>
              <p className="mt-1 text-sm text-muted-foreground">Switch files, search setting metadata, and edit only the exposed audit-safe paths.</p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-[1fr_minmax(260px,360px)] lg:items-center">
            <Tabs.List className="flex flex-wrap gap-2">
              {Object.keys(config.data?.files || {}).map((file) => {
                const fileDirty = countChanges(original[file] || {}, draft[file] || {}).length > 0;
                return (
                  <Tabs.Trigger
                    key={file}
                    value={file}
                    className="inline-flex items-center gap-2 rounded-md border border-border bg-background px-4 py-2 text-sm font-medium data-[state=active]:border-primary data-[state=active]:text-primary"
                  >
                    {file.replace(".yml", "")}
                    {fileDirty ? <span className="h-2 w-2 rounded-full bg-amber-500" aria-label="Unsaved changes" /> : null}
                  </Tabs.Trigger>
                );
              })}
            </Tabs.List>
            <label className="grid gap-1 text-sm">
              <span className="text-xs font-medium text-muted-foreground">Search parameters</span>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <input
                  className="h-10 w-full rounded-md border border-border bg-background pl-9 pr-3"
                  placeholder="Search settings"
                  value={settingSearch}
                  onChange={(event) => setSettingSearch(event.target.value)}
                />
              </div>
            </label>
          </div>
        </div>
        {Object.keys(config.data?.files || {}).map((file) => (
          <Tabs.Content key={file} value={file} className="mt-5">
            <div className="grid gap-4">
              {file === activeFile && !visibleRows.length ? (
                <Card className="p-5 text-sm text-muted-foreground">No settings match the current search.</Card>
              ) : null}
              {file === activeFile
                ? Object.entries(groupedRows).map(([label, rows]) => (
                    <section key={label} className="grid gap-3">
                      <div>
                        <h2 className="text-lg font-semibold">{label}</h2>
                        <div className="mt-1 text-sm text-muted-foreground">{rows.length.toLocaleString()} setting{rows.length === 1 ? "" : "s"}</div>
                      </div>
                      {rows.map(({ path, value }) => (
                        <SettingCard
                          key={`${file}-${path}`}
                          fileName={file}
                          path={path}
                          value={value}
                          metadata={config.data?.files[file]?.metadata || {}}
                          baseline={baseline.data?.configs?.[file] ? getPath(baseline.data.configs[file] as Record<string, unknown>, path) : undefined}
                          originalValue={getPath(original[file] || {}, path)}
                          dirty={!deepEqual(getPath(original[file] || {}, path), value)}
                          onChange={(nextValue) => updateValue(file, path, nextValue)}
                        />
                      ))}
                    </section>
                  ))
                : null}
            </div>
          </Tabs.Content>
        ))}
      </Tabs.Root>
      </section>

      <Dialog.Root open={diffOpen} onOpenChange={setDiffOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/35" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[84vh] w-[min(96vw,1040px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-soft">
            <div className="border-b border-border bg-card p-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <Dialog.Title className="text-lg font-semibold">Pending Diff</Dialog.Title>
                  <Dialog.Description className="mt-1 max-w-3xl break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
                    Review every draft configuration edit before saving. Save writes a backup snapshot first, then updates the YAML files.
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button variant="ghost" size="icon" aria-label="Close diff">
                    <X className="h-4 w-4" />
                  </Button>
                </Dialog.Close>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Badge tone={changes.length ? "amber" : "green"}>
                  {changes.length.toLocaleString()} pending change{changes.length === 1 ? "" : "s"}
                </Badge>
                {Object.entries(changeCountsByFile).map(([file, count]) => (
                  <Badge key={file} tone="neutral">
                    {file.replace(".yml", "")}: {count.toLocaleString()}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="scrollbar-thin max-h-[calc(84vh-9rem)] overflow-auto p-5">
              {changes.length ? (
                <StatusPanel title="Save-readiness check" tone={errors.length ? "red" : "amber"} className="mb-4">
                  {errors.length
                    ? "Fix validation issues before saving these parameter edits."
                    : "These changes are staged only in the browser until you press Save."}
                </StatusPanel>
              ) : null}
              <div className="grid gap-3">
                {changes.map((change) => (
                  <PendingChangeCard key={`${change.file}-${change.path}`} change={change} />
                ))}
                {!changes.length ? <div className="text-sm text-muted-foreground">No pending changes.</div> : null}
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
