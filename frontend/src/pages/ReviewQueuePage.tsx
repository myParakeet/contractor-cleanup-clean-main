import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ClipboardCopy,
  Download,
  GitMerge,
  HelpCircle,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Split,
  Timer,
  TriangleAlert
} from "lucide-react";
import {
  deleteDecision,
  exportDecisions,
  finalizeRun,
  getRun,
  getReviewPairContext,
  getReviewQueue,
  saveDecision,
  type MergePreviewField,
  type ReviewDecision
} from "../lib/api";
import { asNumber, asText, cn, titleize } from "../lib/utils";
import { Badge, Button, Card, DecisionStamp, EmptyState, Gauge, ProgressMeter } from "../components/ui";
import { DiffText } from "../components/DiffText";
import { RevealStatusMessage, useRevealPath } from "../lib/useRevealPath";

type Action = ReviewDecision["reviewer_action"];

const actionLabels: Record<Action, string> = {
  merge: "Merge",
  separate: "Separate",
  needs_research: "Needs research",
  defer: "Defer"
};

const stampLabels: Record<Action, string> = {
  merge: "Merged",
  separate: "Separated",
  needs_research: "Research",
  defer: "Deferred"
};

const actionKeys: Record<Action, string> = {
  merge: "m",
  separate: "s",
  needs_research: "r",
  defer: "d"
};

const actionIcons = {
  merge: GitMerge,
  separate: Split,
  needs_research: HelpCircle,
  defer: Timer
};
const primaryActions: Action[] = ["merge", "separate"];
const secondaryActions: Action[] = ["needs_research", "defer"];
const reviewPairRowHeight = 96;

type VerdictKey = "strong" | "possible" | "weak" | "conflict";

/**
 * Translate the model's probability + a hard locator conflict into a plain,
 * actionable read so a reviewer knows at a glance what the system thinks and
 * which way to lean — the answer to "what should I do with this pair?".
 */
function verdictFor(probability: number, hardConflict: boolean): {
  key: VerdictKey;
  label: string;
  hint: string;
  toneText: string;
  dotClass: string;
  chipClass: string;
} {
  if (hardConflict) {
    return {
      key: "conflict",
      label: "Conflict",
      hint: "Locator fields disagree — Separate unless you can justify a merge in the note.",
      toneText: "text-danger",
      dotClass: "bg-danger",
      chipClass: "border-danger/30 bg-danger/10 text-danger"
    };
  }
  if (probability >= 92) {
    return {
      key: "strong",
      label: "Strong match",
      hint: "High-confidence duplicate. Merge unless a field below looks wrong.",
      toneText: "text-signal",
      dotClass: "bg-signal",
      chipClass: "border-signal/30 bg-signal/10 text-signal"
    };
  }
  if (probability >= 70) {
    return {
      key: "possible",
      label: "Possible match",
      hint: "Mixed evidence. Check the highlighted fields before deciding.",
      toneText: "text-defer",
      dotClass: "bg-defer",
      chipClass: "border-defer/30 bg-defer/10 text-defer"
    };
  }
  return {
    key: "weak",
    label: "Weak match",
    hint: "Little supporting evidence. Separate unless you recognise these records.",
    toneText: "text-muted-foreground",
    dotClass: "bg-muted-foreground/60",
    chipClass: "border-border bg-muted text-muted-foreground"
  };
}

/**
 * The four adjudication controls, styled as one consistent set: Merge and
 * Separate are the large primary pair; Needs research and Defer are the smaller
 * secondary pair. Selection, hard-conflict warning, and keyboard hint are all
 * driven by props — no per-call style overrides.
 */
function DecisionButton({
  action,
  selected,
  hardConflictMerge,
  disabled,
  prominent,
  onClick
}: {
  action: Action;
  selected: boolean;
  hardConflictMerge: boolean;
  disabled: boolean;
  prominent: boolean;
  onClick: () => void;
}) {
  const Icon = actionIcons[action];
  const tone =
    action === "merge"
      ? selected
        ? "border-merge bg-merge text-white"
        : "border-border bg-card text-foreground hover:border-merge"
      : action === "separate"
        ? selected
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-foreground hover:border-foreground"
        : selected
          ? "border-defer bg-defer text-white"
          : "border-border bg-card text-muted-foreground hover:border-foreground hover:text-foreground";
  const conflictTone = "border-amber-400 bg-card text-amber-700 hover:border-amber-500 dark:border-amber-700 dark:text-amber-300";
  return (
    <button
      type="button"
      aria-label={`Mark pair as ${actionLabels[action]}`}
      aria-keyshortcuts={actionKeys[action]}
      aria-pressed={selected}
      title={hardConflictMerge ? "Hard conflict: merge requires a note and confirmation." : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "group inline-flex items-center justify-center gap-2 rounded-lg border font-semibold transition-[transform,background-color,border-color] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50",
        prominent ? "h-14 text-[15px]" : "h-11 text-sm",
        hardConflictMerge && !selected ? conflictTone : tone
      )}
    >
      {hardConflictMerge && !selected ? (
        <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" />
      ) : (
        <Icon className="hidden h-4 w-4 shrink-0 sm:block" />
      )}
      <span className="leading-tight">
        {action === "needs_research" ? (
          <>
            <span className="sm:hidden">Research</span>
            <span className="hidden sm:inline">Needs research</span>
          </>
        ) : (
          actionLabels[action]
        )}
      </span>
      <kbd
        className={cn(
          "csv-mono rounded border px-1.5 text-[10px] font-medium uppercase",
          selected ? "border-white/40 text-white/80" : "border-border text-muted-foreground"
        )}
      >
        {actionKeys[action]}
      </kbd>
    </button>
  );
}

function pick(row: Record<string, unknown>, names: string[]) {
  for (const name of names) {
    const value = row[name];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return "";
}

function probability(value: unknown) {
  const number = asNumber(value);
  return number <= 1 ? Math.round(number * 100) : Math.round(number);
}

function probabilityChipClass(value: number) {
  if (value >= 92) return "border-signal/40 text-signal";
  if (value >= 70) return "border-defer/40 text-defer";
  return "border-border text-muted-foreground";
}

function probabilityFilterParam(value: string) {
  if (value === "") return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number / 100 : undefined;
}

function boolish(value: unknown) {
  return ["true", "1", "yes"].includes(asText(value).toLowerCase());
}

function savedReviewState(runId: string) {
  try {
    return JSON.parse(localStorage.getItem(`contractor-cleanup-review-state-${runId}`) || "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || "Unknown error");
}

function domId(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, "-");
}

function firstUndecidedIndex(rows: Record<string, unknown>[]) {
  return rows.findIndex((row) => !row.review_decision);
}

function parseFieldOverrides(decision?: ReviewDecision): Record<string, string> {
  const text = decision?.field_overrides_json?.trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed)
        .map(([column, value]) => [column, asText(value).trim()])
        .filter(([, value]) => value)
    );
  } catch {
    return {};
  }
}

function cleanFieldOverrides(overrides: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(overrides || {})
      .map(([column, value]) => [column, asText(value).trim()])
      .filter(([, value]) => value)
  );
}

function compactOverrideSummary(overrides: Record<string, string>) {
  const count = Object.keys(cleanFieldOverrides(overrides)).length;
  if (!count) return "";
  return `${count} field override${count === 1 ? "" : "s"}`;
}

function ExportDecisionStatus({
  result,
  error
}: {
  result?: { path: string; row_count: number };
  error: unknown;
}) {
  if (error) {
    return (
      <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
        <div className="font-medium">Could not prepare decisions CSV.</div>
        <div className="mt-1">{errorMessage(error)}</div>
      </Card>
    );
  }
  if (!result) return null;
  const empty = result.row_count === 0;
  return (
    <Card
      className={
        empty
          ? "border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
          : "p-4 text-sm"
      }
    >
      <div className="font-medium">{empty ? "Decisions CSV is header-only." : "Decisions CSV ready."}</div>
      <div className="mt-1">
        Prepared {result.row_count.toLocaleString()} saved decision{result.row_count === 1 ? "" : "s"} at{" "}
        <span className="csv-mono">{result.path}</span>.
      </div>
      <div className="mt-1 text-muted-foreground">
        This file is the handoff record for downstream apply/publish; this action only reveals where it is stored.
      </div>
    </Card>
  );
}

function FinalizationStatus({
  result,
  error
}: {
  result?: { path: string; row_count: number; field_override_count?: number };
  error: unknown;
}) {
  if (error) {
    return (
      <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
        <div className="font-medium">Could not finalize unique CSV.</div>
        <div className="mt-1">{errorMessage(error)}</div>
      </Card>
    );
  }
  if (!result) return null;
  return (
    <Card className="p-4 text-sm">
      <div className="font-medium">Final unique CSV ready.</div>
      <div className="mt-1">
        Wrote {result.row_count.toLocaleString()} rows at <span className="csv-mono">{result.path}</span>.
      </div>
      {result.field_override_count ? (
        <div className="mt-1 text-muted-foreground">
          Applied {result.field_override_count.toLocaleString()} reviewed field override
          {result.field_override_count === 1 ? "" : "s"}.
        </div>
      ) : null}
    </Card>
  );
}

function ReviewSafetyLimitNotice({
  allRowsTruncated,
  filteredRowsTruncated,
  unfilteredTotal,
  loadedTotal,
  filteredTotal,
  visibleTotal
}: {
  allRowsTruncated: boolean;
  filteredRowsTruncated: boolean;
  unfilteredTotal: number;
  loadedTotal: number;
  filteredTotal: number;
  visibleTotal: number;
}) {
  if (!allRowsTruncated && !filteredRowsTruncated) return null;
  return (
    <Card className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
      {allRowsTruncated
        ? `This run has ${unfilteredTotal.toLocaleString()} review pairs, so the review queue is shown in a safety-limited browser window of ${loadedTotal.toLocaleString()} pairs. Counts on this page are loaded-window counts. Revealing review_decisions.csv from this browser view requires confirmation; use the generated run-folder CSVs for large-queue handoff review.`
        : `This filter matches ${filteredTotal.toLocaleString()} pairs, so the review queue is shown in a safety-limited browser window of ${visibleTotal.toLocaleString()} pairs. Refine filters before relying on visible counts.`}
    </Card>
  );
}

type EvidenceItem = {
  state: "good" | "missing" | "warn" | "conflict";
  text: string;
  support?: boolean;
  quiet?: boolean;
};

function EvidenceChips({ items }: { items: EvidenceItem[] }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 2xl:grid-cols-4">
      {items.map((item) => (
        <div key={item.text} className="flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1.5 text-xs">
          {item.state === "conflict" || item.state === "warn" ? <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" /> : null}
          <span className="min-w-0 truncate" title={item.text}>{item.text}</span>
        </div>
      ))}
    </div>
  );
}

function Evidence({ row }: { row: Record<string, unknown> }) {
  const nameSimilarity = asNumber(row.name_similarity, 0);
  const addressSimilarity = asNumber(row.address_similarity, 0);
  const items: EvidenceItem[] = [
    {
      state: boolish(row.same_full_address) ? "good" : "missing",
      text: boolish(row.same_full_address) ? "Address match" : "Address missing/different",
      support: boolish(row.same_full_address)
    },
    {
      state: boolish(row.same_street_zip) ? "good" : "missing",
      text: boolish(row.same_street_zip) ? "Street/ZIP match" : "Street/ZIP mismatch",
      support: boolish(row.same_street_zip)
    },
    {
      state: boolish(row.same_phone) ? "good" : "missing",
      text: boolish(row.same_phone) ? "Phone match" : "Phone missing/different",
      support: boolish(row.same_phone)
    },
    {
      state: boolish(row.same_domain_zip) ? "good" : "missing",
      text: boolish(row.same_domain_zip) ? "Website/ZIP match" : "Website/ZIP mismatch",
      support: boolish(row.same_domain_zip)
    },
    {
      state: boolish(row.address_conflict) ? "conflict" : "good",
      text: boolish(row.address_conflict) ? "State/ZIP conflict" : "State/ZIP clear",
      quiet: !boolish(row.address_conflict)
    },
    {
      state: boolish(row.hard_conflict) ? "conflict" : "good",
      text: boolish(row.hard_conflict) ? "Hard locator conflict" : "Locator clear",
      quiet: !boolish(row.hard_conflict)
    },
    {
      state: nameSimilarity >= 90 ? "good" : nameSimilarity >= 70 ? "warn" : "conflict",
      text: nameSimilarity >= 90 ? `Name ${nameSimilarity}/100` : `Name score ${nameSimilarity}/100`,
      support: nameSimilarity >= 90
    },
    {
      state: addressSimilarity >= 92 ? "good" : addressSimilarity > 0 ? "warn" : "missing",
      text: addressSimilarity > 0 ? `Address score ${addressSimilarity}/100` : "No address score",
      support: addressSimilarity >= 92
    }
  ];
  const attentionItems = items.filter((item) => item.state === "conflict" || item.state === "warn" || (item.state === "missing" && !item.quiet));
  const supportItems = items.filter((item) => item.support && item.state === "good");
  const keyItems = (attentionItems.length ? [...attentionItems, ...supportItems] : supportItems).slice(0, 4);
  const visibleItems = keyItems.length ? keyItems : items.filter((item) => !item.quiet).slice(0, 4);
  return (
    <div className="grid gap-2">
      <EvidenceChips items={visibleItems} />
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-muted-foreground">All evidence</summary>
        <div className="mt-2">
          <EvidenceChips items={items} />
        </div>
      </details>
    </div>
  );
}

type ReviewSide = "l" | "r";

type SideValues = {
  id: unknown;
  name: unknown;
  address: unknown;
  city: unknown;
  state: unknown;
  zip: unknown;
  phone: unknown;
  website: unknown;
  source: unknown;
  updated: unknown;
};

function sideValues(row: Record<string, unknown>, side: ReviewSide): SideValues {
  const suffix = `_${side}`;
  return {
    id: pick(row, [`DOE Unique Number${suffix}`, `source_record_id${suffix}`, `unique_id${suffix}`]),
    name: pick(row, [`Name${suffix}`, `name${suffix}`, `name_raw_norm${suffix}`]),
    address: pick(row, [`Full_Address${suffix}`, `address_norm${suffix}`, `full_address_norm${suffix}`]),
    city: pick(row, [`City_Locality${suffix}`, `city_norm${suffix}`]),
    state: pick(row, [`State_Province${suffix}`, `state_norm${suffix}`]),
    zip: pick(row, [`Postal_Code${suffix}`, `postal5${suffix}`]),
    phone: pick(row, [`Phone${suffix}`, `phone_e164${suffix}`, `phone_match_key${suffix}`]),
    website: pick(row, [`Website${suffix}`, `website_registered_domain${suffix}`]),
    source: pick(row, [`source_row_number${suffix}`]),
    updated: pick(row, [`Updated${suffix}`])
  };
}

const comparisonFields: { key: keyof SideValues; label: string; diff: boolean }[] = [
  { key: "name", label: "Name", diff: true },
  { key: "address", label: "Address", diff: true },
  { key: "city", label: "City", diff: false },
  { key: "state", label: "State", diff: false },
  { key: "zip", label: "ZIP", diff: false },
  { key: "phone", label: "Phone", diff: true },
  { key: "website", label: "Website", diff: true },
  { key: "updated", label: "Updated", diff: false }
];

function comparable(value: unknown) {
  return asText(value).trim();
}

function compactWebsite(value: unknown) {
  const text = asText(value).trim();
  if (!text) return "";
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${host}${path === "/" ? "" : path}`;
  } catch {
    return text
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
      .replace(/^www\./i, "")
      .split(/[?#]/, 1)[0]
      .replace(/\/+$/, "");
  }
}

function comparisonDisplayValue(field: keyof SideValues, value: unknown) {
  return field === "website" ? compactWebsite(value) : asText(value);
}

function PairComparison({ row }: { row: Record<string, unknown> }) {
  const left = sideValues(row, "l");
  const right = sideValues(row, "r");
  const hasChanged = (field: (typeof comparisonFields)[number]) =>
    comparable(comparisonDisplayValue(field.key, left[field.key])) !== comparable(comparisonDisplayValue(field.key, right[field.key]));
  const changedFields = comparisonFields.filter(hasChanged);
  const matchingFields = comparisonFields.filter((field) => !hasChanged(field));
  const displayedFields = changedFields.length ? changedFields : comparisonFields;
  return (
    <div role="region" aria-label="Pair comparison" className="overflow-hidden rounded-md border border-border">
      <div className="grid grid-cols-2 gap-2 border-b border-border bg-accent p-2 sm:p-3 md:grid-cols-[90px_minmax(0,1fr)_minmax(0,1fr)] 2xl:grid-cols-[120px_1fr_1fr]">
        <div className="hidden text-xs font-semibold uppercase text-muted-foreground md:block">Field</div>
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase text-muted-foreground">Left {asText(left.id)}</div>
          <div className="text-xs text-muted-foreground">Source row {asText(left.source) || "unknown"}</div>
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase text-muted-foreground">Right {asText(right.id)}</div>
          <div className="text-xs text-muted-foreground">Source row {asText(right.source) || "unknown"}</div>
        </div>
      </div>
      <div className="sr-only">
        {changedFields.length
          ? `Differences visible in ${changedFields.map((field) => field.label).join(", ")}.`
          : "No display-field differences detected."}
      </div>
      <div className="divide-y divide-border">
        {displayedFields.map((field) => {
          const leftValue = left[field.key];
          const rightValue = right[field.key];
          const leftDisplay = comparisonDisplayValue(field.key, leftValue);
          const rightDisplay = comparisonDisplayValue(field.key, rightValue);
          const changed = hasChanged(field);
          const leftBlank = !leftDisplay;
          const rightBlank = !rightDisplay;
          return (
            <div
              key={field.key}
              className={cn(
                "grid grid-cols-2 gap-2 px-2 py-2 text-sm sm:px-3 md:grid-cols-[90px_minmax(0,1fr)_minmax(0,1fr)] 2xl:grid-cols-[120px_1fr_1fr]",
                changed && "bg-accent/45"
              )}
            >
              <div className="col-span-2 font-medium text-muted-foreground md:col-span-1">{field.label}</div>
              <div
                className={cn(
                  "min-w-0 break-words rounded-md border border-transparent px-2 py-1 [overflow-wrap:anywhere]",
                  changed && "border-border bg-card/80",
                  leftBlank && "text-muted-foreground"
                )}
                title={asText(leftValue)}
              >
                {field.diff ? <DiffText left={leftDisplay} right={rightDisplay} side="left" /> : leftDisplay || "Missing"}
              </div>
              <div
                className={cn(
                  "min-w-0 break-words rounded-md border border-transparent px-2 py-1 [overflow-wrap:anywhere]",
                  changed && "border-border bg-card/80",
                  rightBlank && "text-muted-foreground"
                )}
                title={asText(rightValue)}
              >
                {field.diff ? <DiffText left={leftDisplay} right={rightDisplay} side="right" /> : rightDisplay || "Missing"}
              </div>
            </div>
          );
        })}
        {changedFields.length && matchingFields.length ? (
          <details className="bg-background/70 px-3 py-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium">
              {matchingFields.length} matching {matchingFields.length === 1 ? "field" : "fields"} collapsed
            </summary>
            <div className="mt-2 flex flex-wrap gap-1">
              {matchingFields.map((field) => (
                <span key={field.key} className="rounded border border-border bg-card px-2 py-0.5">
                  {field.label}
                </span>
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </div>
  );
}

function mergePreviewChoiceLabel(candidate: { source_row_number: string; doe_unique_number: string; unique_id: string }) {
  const parts = [
    candidate.source_row_number ? `Row ${candidate.source_row_number}` : "",
    candidate.doe_unique_number || candidate.unique_id
  ].filter(Boolean);
  return parts.join(" / ");
}

function updateOverrideValue(draft: Record<string, string>, field: MergePreviewField, value: string) {
  const next = { ...draft };
  const text = value.trim();
  if (!text || text === asText(field.default_value).trim()) {
    delete next[field.column];
  } else {
    next[field.column] = text;
  }
  return next;
}

function updateCustomOverrideValue(draft: Record<string, string>, field: MergePreviewField, value: string) {
  const next = { ...draft };
  if (!value.trim()) {
    delete next[field.column];
  } else {
    next[field.column] = value;
  }
  return next;
}

function MergeOutcomeEditor({
  runId,
  edgeId,
  draft,
  onChange,
  disabled
}: {
  runId: string;
  edgeId: string;
  draft: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  disabled: boolean;
}) {
  const context = useQuery({
    queryKey: ["pair-context", runId, edgeId],
    queryFn: () => getReviewPairContext(runId, edgeId),
    enabled: Boolean(edgeId)
  });
  const preview = context.data?.merge_preview;
  const fields = preview?.fields || [];
  const overrideCount = Object.keys(cleanFieldOverrides(draft)).length;

  return (
    <section className="grid gap-2 rounded-md border border-border bg-background p-3" aria-label="Merged result">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Merged result</h3>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Default values come from survivor rules; overrides are saved with Merge.
          </div>
        </div>
        <div className="flex items-center gap-2">
          {overrideCount ? <Badge tone="amber">{compactOverrideSummary(draft)}</Badge> : <Badge tone="gray">Default values</Badge>}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || !overrideCount}
            onClick={() => onChange({})}
          >
            <RotateCcw className="h-4 w-4" />
            Clear overrides
          </Button>
        </div>
      </div>

      {context.isLoading ? <div className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Loading merged result...</div> : null}
      {context.error ? (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
          Could not load merged result preview: {context.error.message}
        </div>
      ) : null}
      {!context.isLoading && !context.error && !fields.length ? (
        <div className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
          No conflicting publication values were found for this pair. Merge will use the survivor-rule default row.
        </div>
      ) : null}

      {fields.length ? (
        <div className="grid gap-2">
          {fields.map((field) => {
            const rawOverrideValue = asText(draft[field.column]);
            const overrideValue = rawOverrideValue.trim();
            const defaultValue = asText(field.default_value).trim();
            const activeValue = overrideValue || defaultValue;
            const customId = `merge-result-${domId(edgeId)}-${domId(field.column)}`;
            return (
              <div
                key={field.column}
                className={cn(
                  "grid gap-3 rounded-md border p-3 text-sm lg:grid-cols-[minmax(120px,0.24fr)_minmax(0,0.76fr)]",
                  overrideValue ? "border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/35" : "border-border bg-card"
                )}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="font-semibold">{field.label}</div>
                    {overrideValue ? <Badge tone="amber">Override</Badge> : null}
                  </div>
                  <div className={cn("mt-1 break-words text-sm [overflow-wrap:anywhere]", !activeValue && "text-muted-foreground")}>
                    {activeValue || "Missing"}
                  </div>
                </div>
                <div className="grid min-w-0 gap-2">
                  <div className="flex min-w-0 flex-wrap gap-2">
                    <Button
                      type="button"
                      variant={overrideValue ? "outline" : "secondary"}
                      size="sm"
                      disabled={disabled}
                      onClick={() => onChange(updateOverrideValue(draft, field, defaultValue))}
                      aria-label={`Use default ${field.label}: ${defaultValue || "Missing"}`}
                      title={defaultValue || "Missing"}
                    >
                      <RotateCcw className="h-4 w-4" />
                      Default
                    </Button>
                    {(field.candidates || []).map((candidate) => {
                      const choiceLabel = mergePreviewChoiceLabel(candidate);
                      return (
                        <Button
                          key={`${field.column}-${candidate.unique_id}-${candidate.value}`}
                          type="button"
                          variant={overrideValue === candidate.value ? "signal" : "outline"}
                          size="sm"
                          disabled={disabled}
                          onClick={() => onChange(updateOverrideValue(draft, field, candidate.value))}
                          aria-label={`Use ${field.label} from ${choiceLabel}: ${candidate.value}`}
                          title={candidate.value}
                          className="max-w-full"
                        >
                          <span className="min-w-0 truncate">{choiceLabel}</span>
                        </Button>
                      );
                    })}
                  </div>
                  <label className="grid gap-1" htmlFor={customId}>
                    <span className="text-xs font-medium text-muted-foreground">Custom value</span>
                    <input
                      id={customId}
                      className="h-10 min-w-0 rounded-md border border-border bg-background px-3"
                      value={rawOverrideValue}
                      disabled={disabled}
                      placeholder={defaultValue || "Type corrected value"}
                      onChange={(event) => onChange(updateCustomOverrideValue(draft, field, event.target.value))}
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function PairContext({ runId, edgeId, enabled = true }: { runId: string; edgeId: string; enabled?: boolean }) {
  const context = useQuery({
    queryKey: ["pair-context", runId, edgeId],
    queryFn: () => getReviewPairContext(runId, edgeId),
    enabled: Boolean(edgeId && enabled)
  });
  if (!enabled) return null;
  if (context.isLoading) return <div className="mt-2 text-sm text-muted-foreground">Loading cluster context...</div>;
  if (context.error) return <div className="mt-2 text-sm text-red-600">{context.error.message}</div>;
  const canonicalIds = context.data?.canonical_ids || [];
  const rows = context.data?.source_rows || [];
  const edges = context.data?.edges || [];
  return (
    <div className="mt-3 grid gap-3 text-sm">
      <div className="text-muted-foreground">
        Canonical IDs: {canonicalIds.length ? canonicalIds.join(", ") : "No cluster context found"}
      </div>
      {rows.length ? (
        <div className="grid gap-2">
          <div className="font-medium">Related source rows</div>
          <div className="grid gap-2">
            {rows.slice(0, 8).map((row) => (
              <div key={asText(row.unique_id)} className="rounded-md bg-accent p-2">
                <div className="font-medium">{asText(row.Name) || asText(row["DOE Unique Number"]) || asText(row.unique_id)}</div>
                <div className="csv-mono text-xs text-muted-foreground">
                  {asText(row.unique_id)}{" -> "}{asText(row.canonical_id)}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {edges.length ? (
        <div className="grid gap-2">
          <div className="font-medium">Related scored edges</div>
          <div className="grid gap-2">
            {edges.slice(0, 8).map((edge, index) => (
              <div key={`${asText(edge.unique_id_l)}-${asText(edge.unique_id_r)}-${index}`} className="rounded-md bg-accent p-2">
                <div className="csv-mono text-xs">
                  {asText(edge.unique_id_l)} / {asText(edge.unique_id_r)}
                </div>
                <div className="text-muted-foreground">
                  {titleize(asText(edge.decision))} - {titleize(asText(edge.decision_reason))} - {probability(edge.match_probability)}%
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PairContextDisclosure({ runId, edgeId }: { runId: string; edgeId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="rounded-md border border-border p-3"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer text-sm font-medium">Show other source rows in either cluster</summary>
      {open ? <PairContext runId={runId} edgeId={edgeId} enabled={open} /> : null}
    </details>
  );
}

export function ReviewQueuePage({ runId }: { runId: string }) {
  const queryClient = useQueryClient();
  const initialReviewState = useMemo(() => savedReviewState(runId), [runId]);
  const idPrefix = useMemo(() => `review-${domId(runId)}`, [runId]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [q, setQ] = useState(initialReviewState.q || "");
  const [reason, setReason] = useState(initialReviewState.reason || "");
  const [status, setStatus] = useState(initialReviewState.status || "all");
  const [hardConflict, setHardConflict] = useState(initialReviewState.hardConflict || "");
  const [zipCode, setZipCode] = useState(initialReviewState.zipCode || "");
  const [probabilityMin, setProbabilityMin] = useState(initialReviewState.probabilityMin || "");
  const [probabilityMax, setProbabilityMax] = useState(initialReviewState.probabilityMax || "");
  const [phoneEvidence, setPhoneEvidence] = useState(initialReviewState.phoneEvidence || "");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [fieldOverrideDrafts, setFieldOverrideDrafts] = useState<Record<string, Record<string, string>>>({});
  const [noteDetailsOpen, setNoteDetailsOpen] = useState(false);
  const [reviewer, setReviewer] = useState(() => localStorage.getItem("contractor-cleanup-reviewer") || "");
  const [decisionError, setDecisionError] = useState("");
  const [focusTarget, setFocusTarget] = useState<"reviewer" | "note" | null>(null);
  const [toast, setToast] = useState<{ edgeId: string; action: Action } | null>(null);
  const [stamp, setStamp] = useState<{ action: Action; fire: number }>({ action: "merge", fire: 0 });
  const parentRef = useRef<HTMLDivElement | null>(null);
  const reviewerInputRef = useRef<HTMLInputElement | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const restoredSelectionRef = useRef<string | null>(null);
  const focusSelectedAtTopRef = useRef<number | null>(null);
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const data = useQuery({
    queryKey: ["review", runId, q, reason, status, hardConflict, zipCode, probabilityMin, probabilityMax, phoneEvidence],
    queryFn: () =>
      getReviewQueue(runId, {
        page: 1,
        page_size: 5000,
        q,
        decision_reason: reason,
        status: status === "all" ? undefined : status,
        hard_conflict: hardConflict === "" ? undefined : hardConflict === "true",
        zip_code: zipCode,
        probability_min: probabilityFilterParam(probabilityMin),
        probability_max: probabilityFilterParam(probabilityMax),
        has_phone: phoneEvidence === "" ? undefined : phoneEvidence === "true"
      })
  });
  const allRows = useQuery({
    queryKey: ["review-counts", runId],
    queryFn: () => getReviewQueue(runId, { page: 1, page_size: 5000 })
  });
  const runSummary = useQuery({
    queryKey: ["run", runId],
    queryFn: () => getRun(runId)
  });
  const rows = data.data?.rows || [];
  const counterRows = allRows.data?.rows || rows;
  const filteredTotal = data.data?.total ?? rows.length;
  const unfilteredTotal = allRows.data?.total ?? counterRows.length;
  const filteredRowsTruncated = filteredTotal > rows.length;
  const allRowsTruncated = unfilteredTotal > counterRows.length;
  const selectionScope = `${runId}|${q}|${reason}|${status}|${hardConflict}|${zipCode}|${probabilityMin}|${probabilityMax}|${phoneEvidence}`;
  const reasons = useMemo(() => Array.from(new Set(counterRows.map((row) => asText(row.decision_reason)).filter(Boolean))).sort(), [counterRows]);
  const current = (rows[Math.min(selectedIndex, Math.max(rows.length - 1, 0))] || {}) as Record<string, unknown>;
  const currentEdgeId = asText(current.edge_id);
  const note = currentEdgeId ? noteDrafts[currentEdgeId] || "" : "";
  const currentHardConflict = boolish(current.hard_conflict);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => reviewPairRowHeight,
    overscan: 12
  });
  const nextUndecidedIndex = (startIndex: number, justDecidedEdgeId?: string) => {
    if (!rows.length) return 0;
    for (let offset = 0; offset < rows.length; offset += 1) {
      const index = (startIndex + offset) % rows.length;
      const row = rows[index];
      const edgeId = asText(row.edge_id);
      if (edgeId !== justDecidedEdgeId && !row.review_decision) return index;
    }
    return Math.min(startIndex, rows.length - 1);
  };

  const decideMutation = useMutation({
    mutationFn: ({
      edgeId,
      action,
      noteValue,
      reviewerEmail,
      fieldOverrides
    }: {
      edgeId: string;
      action: Action;
      noteValue: string;
      reviewerEmail: string;
      fieldOverrides: Record<string, string>;
    }) =>
      saveDecision(runId, edgeId, {
        action,
        note: noteValue,
        reviewer_email: reviewerEmail,
        field_overrides: fieldOverrides
      }),
    onSuccess: (_, variables) => {
      setToast({ edgeId: variables.edgeId, action: variables.action });
      setStamp((currentStamp) => ({ action: variables.action, fire: currentStamp.fire + 1 }));
      setNoteDrafts((currentDrafts) => {
        const next = { ...currentDrafts };
        delete next[variables.edgeId];
        return next;
      });
      setFieldOverrideDrafts((currentDrafts) => {
        const next = { ...currentDrafts };
        delete next[variables.edgeId];
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ["review"] });
      queryClient.invalidateQueries({ queryKey: ["review-counts", runId] });
      queryClient.invalidateQueries({ queryKey: ["run", runId] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      setNoteDetailsOpen(false);
      setSelectedIndex((index) => nextUndecidedIndex(index + 1, variables.edgeId));
    },
    onError: (error) => {
      setToast(null);
      setDecisionError(`Decision was not saved: ${errorMessage(error)}`);
      setNoteDetailsOpen(true);
    }
  });
  const undoMutation = useMutation({
    mutationFn: (edgeId: string) => deleteDecision(runId, edgeId),
    onSuccess: () => {
      setToast(null);
      queryClient.invalidateQueries({ queryKey: ["review"] });
      queryClient.invalidateQueries({ queryKey: ["review-counts", runId] });
      queryClient.invalidateQueries({ queryKey: ["run", runId] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
    },
    onError: (error) => {
      setDecisionError(`Decision was not removed: ${errorMessage(error)}`);
      setNoteDetailsOpen(true);
    }
  });
  const exportMutation = useMutation({
    mutationFn: () => exportDecisions(runId),
    onSuccess: (result) => {
      void reveal(result.path, "decisions CSV folder");
    }
  });
  const finalizeMutation = useMutation({
    mutationFn: () => finalizeRun(runId),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["run", runId] });
      queryClient.invalidateQueries({ queryKey: ["run-artifacts", runId] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      void reveal(result.path, "final CSV folder");
    }
  });

  const decide = (action: Action) => {
    if (!current || decideMutation.isPending) return;
    const existing = current.review_decision as ReviewDecision | undefined;
    const edgeId = asText(current.edge_id);
    const effectiveNote = note.trim();
    const effectiveReviewer = reviewer.trim();
    const hasOverrideDraft = Object.prototype.hasOwnProperty.call(fieldOverrideDrafts, edgeId);
    const fieldOverrides =
      action === "merge"
        ? cleanFieldOverrides(hasOverrideDraft ? fieldOverrideDrafts[edgeId] : parseFieldOverrides(existing))
        : {};
    const noteRequired = action === "defer" || action === "needs_research" || (action === "merge" && currentHardConflict);
    if (!effectiveReviewer) {
      setDecisionError("Enter a reviewer name or email before saving a decision.");
      setNoteDetailsOpen(true);
      setFocusTarget("reviewer");
      return;
    }
    if (noteRequired && !effectiveNote) {
      setNoteDetailsOpen(true);
      setDecisionError(
        action === "merge"
          ? "Add a note explaining why this hard-conflict pair should be merged."
          : `Add a note explaining why this pair is marked ${actionLabels[action]}.`
      );
      setFocusTarget("note");
      return;
    }
    if (existing && !window.confirm(`Overwrite the existing ${actionLabels[existing.reviewer_action]} decision for this pair?`)) {
      return;
    }
    if (action === "merge" && currentHardConflict && !window.confirm("This pair has a hard conflict. Save a Merge decision anyway?")) {
      return;
    }
    setDecisionError("");
    decideMutation.mutate({
      edgeId,
      action,
      noteValue: effectiveNote,
      reviewerEmail: effectiveReviewer,
      fieldOverrides
    });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    localStorage.setItem("contractor-cleanup-reviewer", reviewer);
    if (reviewer.trim()) setDecisionError("");
  }, [reviewer]);

  useEffect(() => {
    if (!focusTarget) return;
    const element = focusTarget === "reviewer" ? reviewerInputRef.current : noteTextareaRef.current;
    if (!element) return;
    const timer = window.setTimeout(() => {
      element.focus();
      element.scrollIntoView?.({ block: "nearest" });
      setFocusTarget(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusTarget, noteDetailsOpen]);

  useEffect(() => {
    localStorage.setItem(
      `contractor-cleanup-review-state-${runId}`,
      JSON.stringify({
        q,
        reason,
        status,
        hardConflict,
        zipCode,
        probabilityMin,
        probabilityMax,
        phoneEvidence,
        selectedEdgeId: rows.length ? asText(current.edge_id) : initialReviewState.selectedEdgeId || ""
      })
    );
  }, [
    current.edge_id,
    hardConflict,
    initialReviewState.selectedEdgeId,
    phoneEvidence,
    probabilityMax,
    probabilityMin,
    q,
    reason,
    rows.length,
    runId,
    status,
    zipCode
  ]);

  useEffect(() => {
    if (!rows.length) {
      setSelectedIndex(0);
      return;
    }
    if (restoredSelectionRef.current !== selectionScope) {
      restoredSelectionRef.current = selectionScope;
      const pendingIndex = firstUndecidedIndex(rows);
      const savedEdgeId = initialReviewState.selectedEdgeId;
      const savedIndex = savedEdgeId ? rows.findIndex((row) => asText(row.edge_id) === savedEdgeId) : -1;
      if (savedIndex >= 0 && (!rows[savedIndex].review_decision || pendingIndex < 0)) {
        focusSelectedAtTopRef.current = savedIndex > 0 ? savedIndex : null;
        setSelectedIndex(savedIndex);
        return;
      }
      const nextIndex = pendingIndex >= 0 ? pendingIndex : 0;
      focusSelectedAtTopRef.current = nextIndex > 0 ? nextIndex : null;
      setSelectedIndex(nextIndex);
      return;
    }
    setSelectedIndex((index) => Math.min(index, rows.length - 1));
  }, [initialReviewState.selectedEdgeId, rows, selectionScope]);

  useEffect(() => {
    if (!rows.length) return;
    const focusIndex = focusSelectedAtTopRef.current;
    const alignAtTop = focusIndex === selectedIndex;
    virtualizer.scrollToIndex(selectedIndex, { align: alignAtTop ? "start" : "auto" });
    if (alignAtTop) {
      window.setTimeout(() => {
        if (parentRef.current) parentRef.current.scrollTop = selectedIndex * reviewPairRowHeight;
      }, 0);
      focusSelectedAtTopRef.current = null;
    }
  }, [rows.length, selectedIndex, virtualizer]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select")) return;
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((index) => Math.min(index + 1, rows.length - 1));
      }
      if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((index) => Math.max(index - 1, 0));
      }
      const actionByKey: Record<string, Action> = { m: "merge", s: "separate", r: "needs_research", d: "defer" };
      if (actionByKey[event.key] && rows.length > 0) {
        event.preventDefault();
        decide(actionByKey[event.key]);
      }
      if (event.key === "u") {
        const currentDecision = current.review_decision as ReviewDecision | undefined;
        const edgeId = currentDecision ? asText(current.edge_id) : toast?.edgeId || "";
        if (edgeId) {
          event.preventDefault();
          undoMutation.mutate(edgeId);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, decide, rows.length, toast?.edgeId, undoMutation]);

  const pending = rows.filter((row) => !row.review_decision).length;
  const publicationResolved = counterRows.filter((row) => {
    const decision = row.review_decision as ReviewDecision | undefined;
    return decision?.reviewer_action === "merge" || decision?.reviewer_action === "separate";
  }).length;
  const actionCounts = counterRows.reduce<Record<string, number>>((counts, row) => {
    const action = (row.review_decision as ReviewDecision | undefined)?.reviewer_action;
    if (action) counts[action] = (counts[action] || 0) + 1;
    return counts;
  }, {});
  const parked = (actionCounts.needs_research || 0) + (actionCounts.defer || 0);
  const summaryDecisionCounts = runSummary.data?.decision_counts || {};
  const summaryResolved = (summaryDecisionCounts.merge || 0) + (summaryDecisionCounts.separate || 0);
  const openPublicationReview =
    typeof runSummary.data?.review_count === "number"
      ? Math.max(runSummary.data.review_count - summaryResolved, 0)
      : Math.max(counterRows.length - publicationResolved, 0);
  const progressResolved = typeof runSummary.data?.review_count === "number" ? summaryResolved : publicationResolved;
  const progressParked =
    typeof runSummary.data?.review_count === "number"
      ? (summaryDecisionCounts.needs_research || 0) + (summaryDecisionCounts.defer || 0)
      : parked;
  const progressTotal = typeof runSummary.data?.review_count === "number" ? runSummary.data.review_count : counterRows.length;
  const runStatusKnown = typeof runSummary.data?.status === "string" && runSummary.data.status.length > 0;
  const runIncomplete = runStatusKnown && runSummary.data?.status !== "complete";
  const smokeRun = Boolean(runSummary.data?.is_smoke || runSummary.data?.limit_rows);
  const runWarnings = typeof runSummary.data?.warnings_count === "number" && runSummary.data.warnings_count > 0;
  const finalizeBlockReason = runSummary.isLoading
    ? "Checking run status"
    : runSummary.error
      ? "Could not check run status"
      : runIncomplete
        ? "Run incomplete"
        : smokeRun
          ? "Smoke run is not publication-grade"
          : openPublicationReview > 0
            ? `${openPublicationReview.toLocaleString()} review pairs still need Merge or Separate`
            : runWarnings
              ? "Warnings need operator review"
              : "";
  const finalizeDisabled = finalizeMutation.isPending || Boolean(finalizeBlockReason);
  const hasActiveFilters = Boolean(q || reason || status !== "all" || hardConflict || zipCode || probabilityMin || probabilityMax || phoneEvidence);
  const clearFilters = () => {
    setQ("");
    setReason("");
    setStatus("all");
    setHardConflict("");
    setZipCode("");
    setProbabilityMin("");
    setProbabilityMax("");
    setPhoneEvidence("");
  };

  const exportWithWarning = () => {
    if (allRowsTruncated) {
      if (
        !window.confirm(
          `This review queue has ${unfilteredTotal.toLocaleString()} pairs, but only ${counterRows.length.toLocaleString()} are loaded in the browser safety window. Counts on this page are loaded-window counts. Reveal the current review_decisions.csv handoff file anyway?`
        )
      ) {
        return;
      }
      exportMutation.mutate();
      return;
    }
    const notPublicationResolved = counterRows.filter((row) => {
      const decision = row.review_decision as ReviewDecision | undefined;
      return !decision || decision.reviewer_action === "defer" || decision.reviewer_action === "needs_research";
    }).length;
    if (
      notPublicationResolved > 0 &&
      !window.confirm(
        `${notPublicationResolved} review pairs are still undecided, deferred, or marked needs research. Export decisions anyway?`
      )
    ) {
      return;
    }
    exportMutation.mutate();
  };

  if (data.isLoading) {
    return <Card className="h-[640px] p-5">Loading review queue...</Card>;
  }

  if (data.error) {
    return (
      <Card className="border-red-200 bg-red-50 p-5 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
        <div className="font-semibold">Could not load review queue.</div>
        <div className="mt-1 text-sm">{errorMessage(data.error)}</div>
        <Button variant="outline" className="mt-4" onClick={() => data.refetch()}>
          Retry
        </Button>
      </Card>
    );
  }

  if (!rows.length) {
    return (
      <div className="grid gap-4">
        <EmptyState
          title={hasActiveFilters ? "No review pairs match the filters" : "No review pairs found"}
          body={
            hasActiveFilters
              ? "Clear the current filters to return to the review queue."
              : "This run has no review_queue.csv rows for the current filters."
          }
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {hasActiveFilters ? (
                <Button variant="outline" onClick={clearFilters}>
                  Reset filters
                </Button>
              ) : null}
              <Button onClick={exportWithWarning} disabled={allRows.isLoading || exportMutation.isPending}>
                {exportMutation.isPending ? "Preparing CSV" : "Reveal decisions CSV"}
              </Button>
              <Button variant="outline" onClick={() => finalizeMutation.mutate()} disabled={finalizeDisabled} title={finalizeBlockReason || undefined}>
                {finalizeMutation.isPending ? "Finalizing" : "Finalize unique CSV"}
              </Button>
            </div>
          }
        />
        <RevealStatusMessage status={revealStatus} />
        <ExportDecisionStatus result={exportMutation.data} error={exportMutation.error} />
        <FinalizationStatus result={finalizeMutation.data} error={finalizeMutation.error} />
        <ReviewSafetyLimitNotice
          allRowsTruncated={allRowsTruncated}
          filteredRowsTruncated={filteredRowsTruncated}
          unfilteredTotal={unfilteredTotal}
          loadedTotal={counterRows.length}
          filteredTotal={filteredTotal}
          visibleTotal={rows.length}
        />
      </div>
    );
  }

  const pendingPublication = openPublicationReview;
  const virtualItems = virtualizer.getVirtualItems();
  const visibleItems = virtualItems.length
    ? virtualItems
    : rows.slice(0, 50).map((_, index) => ({
        index,
        start: index * reviewPairRowHeight
  }));
  const currentDecision = current.review_decision as ReviewDecision | undefined;
  const reviewerError = decisionError.startsWith("Enter a reviewer");
  const noteError = decisionError.startsWith("Add a note");
  const auditPanelOpen = noteDetailsOpen || reviewerError || Boolean(note) || noteError;
  const currentProbability = probability(current.match_probability);
  const verdict = verdictFor(currentProbability, currentHardConflict);
  const savedFieldOverrides = parseFieldOverrides(currentDecision);
  const hasFieldOverrideDraft = Object.prototype.hasOwnProperty.call(fieldOverrideDrafts, currentEdgeId);
  const currentFieldOverrides = currentEdgeId
    ? hasFieldOverrideDraft
      ? fieldOverrideDrafts[currentEdgeId] || {}
      : savedFieldOverrides
    : {};
  const setCurrentFieldOverrides = (nextOverrides: Record<string, string>) => {
    if (!currentEdgeId) return;
    const draftNext = Object.fromEntries(
      Object.entries(nextOverrides)
        .map(([column, value]) => [column, asText(value)])
        .filter(([, value]) => value.trim())
    );
    setFieldOverrideDrafts((currentDrafts) => {
      const next = { ...currentDrafts };
      if (Object.keys(draftNext).length || Object.keys(savedFieldOverrides).length) {
        next[currentEdgeId] = draftNext;
      } else {
        delete next[currentEdgeId];
      }
      return next;
    });
  };

  return (
    <div className="reveal-stagger grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3 text-sm sm:items-center">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
          <ProgressMeter
            className="min-w-[200px] flex-1"
            resolved={progressResolved}
            parked={progressParked}
            total={progressTotal}
          />
          <div className="flex flex-wrap items-center gap-2">
            {rows.length !== counterRows.length ? <Badge tone="amber">{rows.length.toLocaleString()} filtered</Badge> : null}
            {filteredRowsTruncated ? (
              <Badge tone="amber">{rows.length.toLocaleString()} of {filteredTotal.toLocaleString()} loaded</Badge>
            ) : null}
            {allRowsTruncated ? (
              <Badge tone="amber">{counterRows.length.toLocaleString()} of {unfilteredTotal.toLocaleString()} loaded</Badge>
            ) : null}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center justify-start gap-2 sm:w-auto xl:justify-end">
          <Button variant="outline" size="sm" disabled={!pending} onClick={() => setSelectedIndex(nextUndecidedIndex(selectedIndex + 1))}>
            Next undecided
          </Button>
          {hasActiveFilters ? (
            <Button variant="outline" size="sm" className="px-2 sm:px-3" onClick={clearFilters}>
              <RotateCcw className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">Reset filters</span>
            </Button>
          ) : null}
          <details className="relative">
            <summary className="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-2 font-medium hover:bg-accent sm:px-3">
              <Download className="h-4 w-4" />
              <span className="sr-only sm:not-sr-only">{pendingPublication > 0 ? "Files" : "Handoff"}</span>
            </summary>
            <div className="absolute right-0 z-20 mt-2 grid w-72 gap-2 rounded-md border border-border bg-card p-3 shadow-soft">
              {exportMutation.data?.path ? (
                <Button variant="outline" size="sm" onClick={() => copyPath(exportMutation.data.path, "decisions CSV path")}>
                  <ClipboardCopy className="h-4 w-4" />
                  Copy decisions path
                </Button>
              ) : null}
              <Button size="sm" onClick={exportWithWarning} disabled={exportMutation.isPending}>
                <Download className="h-4 w-4" />
                {exportMutation.isPending ? "Preparing CSV" : "Reveal decisions CSV"}
              </Button>
              <Button variant="outline" size="sm" onClick={() => finalizeMutation.mutate()} disabled={finalizeDisabled} title={finalizeBlockReason || undefined}>
                <Download className="h-4 w-4" />
                {finalizeMutation.isPending ? "Finalizing" : "Finalize unique CSV"}
              </Button>
            </div>
          </details>
        </div>
      </div>
      <RevealStatusMessage status={revealStatus} />
      <ExportDecisionStatus result={exportMutation.data} error={exportMutation.error} />
      <FinalizationStatus result={finalizeMutation.data} error={finalizeMutation.error} />

      <ReviewSafetyLimitNotice
        allRowsTruncated={allRowsTruncated}
        filteredRowsTruncated={filteredRowsTruncated}
        unfilteredTotal={unfilteredTotal}
        loadedTotal={counterRows.length}
        filteredTotal={filteredTotal}
        visibleTotal={rows.length}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(240px,0.62fr)_minmax(0,1.9fr)]">
        <Card className="order-2 overflow-hidden lg:order-1">
          <div className="border-b border-border p-3">
            <details className="rounded-md border border-border bg-background">
              <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-medium">
                <span className="inline-flex items-center gap-2">
                  <Search className="h-4 w-4" />
                  Find/filter pairs
                </span>
                {hasActiveFilters ? <Badge tone="amber">Active</Badge> : null}
              </summary>
              <div className="grid gap-2 border-t border-border p-3">
                <div className="grid gap-1 text-sm">
                  <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-search`}>
                    Search
                  </label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <input
                      id={`${idPrefix}-search`}
                      className="h-10 w-full rounded-md border border-border bg-background pl-9 pr-3"
                      placeholder="Filter names, ZIPs, phones"
                      value={q}
                      onChange={(event) => setQ(event.target.value)}
                    />
                  </div>
                </div>
                <details className="rounded-md border border-border bg-card" open={(hasActiveFilters && !q) || undefined}>
                  <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-medium">
                    <span className="inline-flex items-center gap-2">
                      <SlidersHorizontal className="h-4 w-4" />
                      More filters
                    </span>
                    {hasActiveFilters ? <Badge tone="amber">Active</Badge> : null}
                  </summary>
                  <div className="grid gap-2 border-t border-border p-3 md:grid-cols-2 xl:grid-cols-1">
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-reason`}>
                        Reason
                      </label>
                      <select
                        id={`${idPrefix}-reason`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      >
                        <option value="">All reasons</option>
                        {reasons.map((item) => (
                          <option key={item} value={item}>
                            {titleize(item)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-status`}>
                        Decision status
                      </label>
                      <select
                        id={`${idPrefix}-status`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        value={status}
                        onChange={(event) => setStatus(event.target.value)}
                      >
                        <option value="all">Undecided and decided</option>
                        <option value="undecided">Undecided only</option>
                        <option value="decided">Decided only</option>
                      </select>
                    </div>
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-hard-conflict`}>
                        Conflict
                      </label>
                      <select
                        id={`${idPrefix}-hard-conflict`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        value={hardConflict}
                        onChange={(event) => setHardConflict(event.target.value)}
                      >
                        <option value="">Any conflict state</option>
                        <option value="true">Shows hard conflict</option>
                        <option value="false">No hard conflict</option>
                      </select>
                    </div>
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-zip`}>
                        ZIP
                      </label>
                      <input
                        id={`${idPrefix}-zip`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        placeholder="ZIP"
                        value={zipCode}
                        onChange={(event) => setZipCode(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-probability-min`}>
                        Probability min
                      </label>
                      <input
                        id={`${idPrefix}-probability-min`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        inputMode="numeric"
                        min="0"
                        max="100"
                        placeholder="0"
                        type="number"
                        value={probabilityMin}
                        onChange={(event) => setProbabilityMin(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-probability-max`}>
                        Probability max
                      </label>
                      <input
                        id={`${idPrefix}-probability-max`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        inputMode="numeric"
                        min="0"
                        max="100"
                        placeholder="100"
                        type="number"
                        value={probabilityMax}
                        onChange={(event) => setProbabilityMax(event.target.value)}
                      />
                    </div>
                    <div className="grid gap-1 text-sm">
                      <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-phone-evidence`}>
                        Phone field
                      </label>
                      <select
                        id={`${idPrefix}-phone-evidence`}
                        className="h-10 rounded-md border border-border bg-background px-3"
                        value={phoneEvidence}
                        onChange={(event) => setPhoneEvidence(event.target.value)}
                      >
                        <option value="">Any phone state</option>
                        <option value="true">Any phone present</option>
                        <option value="false">No phone present</option>
                      </select>
                    </div>
                  </div>
                </details>
              </div>
            </details>
          </div>
          <div ref={parentRef} className="scrollbar-thin h-[340px] overflow-auto lg:h-[calc(100vh-330px)] lg:min-h-[430px]">
            <div style={{ height: `${Math.max(virtualizer.getTotalSize(), rows.length * reviewPairRowHeight)}px`, position: "relative" }}>
              {visibleItems.map((item) => {
                const row = rows[item.index];
                const edgeId = asText(row.edge_id);
                const decided = row.review_decision as ReviewDecision | undefined;
                const selected = item.index === selectedIndex;
                return (
                  <div
                    key={edgeId}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedIndex(item.index)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") setSelectedIndex(item.index);
                    }}
                    className={cn(
                      "absolute left-0 top-0 w-full border-b border-border p-3 text-left transition",
                      selected ? "bg-accent shadow-[inset_3px_0_0_hsl(var(--signal))]" : "bg-card hover:bg-accent/60",
                      decided && !selected && "opacity-55 hover:opacity-100"
                    )}
                    style={{ transform: `translateY(${item.start}px)` }}
                    aria-current={selected ? "true" : undefined}
                    aria-selected={selected ? "true" : undefined}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">Pair {item.index + 1}</span>
                          <span
                            className={cn(
                              "csv-mono rounded border bg-background px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
                              probabilityChipClass(probability(row.match_probability))
                            )}
                          >
                            {probability(row.match_probability)}%
                          </span>
                        </div>
                        {boolish(row.hard_conflict) ? (
                          <TriangleAlert
                            className="h-4 w-4 shrink-0 text-amber-600"
                            aria-label="Hard conflict"
                          />
                        ) : null}
                      </div>
                      <div className="mt-1 truncate text-sm font-medium">
                        {asText(pick(row, ["Name_l", "name_norm_l"])) || "Left row"} /{" "}
                        {asText(pick(row, ["Name_r", "name_norm_r"])) || "Right row"}
                      </div>
                      {decided ? (
                        <div className="mt-2 inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
                          Decided: {actionLabels[decided.reviewer_action]}
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Card>

        <Card className="relative order-1 overflow-hidden lg:order-2">
          <DecisionStamp label={stampLabels[stamp.action]} action={stamp.action} fireKey={stamp.fire} />
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-border px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <Gauge value={currentProbability} size={84} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold", verdict.chipClass)}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", verdict.dotClass)} />
                    {verdict.label}
                  </span>
                  <span className="csv-mono text-sm font-semibold tabular-nums">{currentProbability}%</span>
                  <span className="text-xs text-muted-foreground">match probability</span>
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground">{verdict.hint}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="text-xs text-muted-foreground">
                Pair {selectedIndex + 1} of {rows.length}
              </span>
              {currentDecision ? <Badge tone="green">Saved: {actionLabels[currentDecision.reviewer_action]}</Badge> : null}
              {currentDecision ? (
                <button
                  type="button"
                  className="inline-flex h-8 shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline disabled:opacity-50"
                  disabled={undoMutation.isPending}
                  onClick={() => undoMutation.mutate(currentEdgeId)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Undo
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid gap-3 p-4">
            <PairComparison row={current} />

            <MergeOutcomeEditor
              runId={runId}
              edgeId={currentEdgeId}
              draft={currentFieldOverrides}
              onChange={setCurrentFieldOverrides}
              disabled={decideMutation.isPending}
            />

            {currentDecision ? (
              <details className="order-4 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 md:order-none dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                <summary className="cursor-pointer font-medium">Saved decision details</summary>
                <div className="mt-2 grid gap-1 xl:grid-cols-3">
                  <div>Reviewer: {currentDecision.reviewer_email || "Not recorded"}</div>
                  <div>Saved: {currentDecision.decided_at_iso || "Unknown"}</div>
                  <div>Note: {currentDecision.reviewer_note || "None"}</div>
                </div>
                {Object.keys(parseFieldOverrides(currentDecision)).length ? (
                  <div className="mt-2 border-t border-emerald-200 pt-2 dark:border-emerald-800">
                    Output overrides: {compactOverrideSummary(parseFieldOverrides(currentDecision))}
                  </div>
                ) : null}
              </details>
            ) : null}
            <section className="order-2 grid gap-2 md:order-none">
              <h3 className="text-sm font-semibold">Evidence</h3>
              <Evidence row={current} />
            </section>

            <section className="order-3 grid gap-2 border-t border-border pt-3 md:order-none" aria-label="Decision controls">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Your decision</h3>
                <span className="hidden font-mono text-[11px] uppercase text-muted-foreground sm:block">
                  Keys M · S · R · D
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {primaryActions.map((action) => (
                  <DecisionButton
                    key={action}
                    action={action}
                    prominent
                    selected={(current.review_decision as ReviewDecision | undefined)?.reviewer_action === action}
                    hardConflictMerge={currentHardConflict && action === "merge"}
                    disabled={decideMutation.isPending}
                    onClick={() => decide(action)}
                  />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {secondaryActions.map((action) => (
                  <DecisionButton
                    key={action}
                    action={action}
                    prominent={false}
                    selected={(current.review_decision as ReviewDecision | undefined)?.reviewer_action === action}
                    hardConflictMerge={false}
                    disabled={decideMutation.isPending}
                    onClick={() => decide(action)}
                  />
                ))}
              </div>
            </section>
            <section className="order-4 grid gap-1.5 md:order-none md:gap-2" aria-label="Audit details">
              <details
                className={cn(
                  "rounded-md border border-border p-2 md:p-3",
                  (reviewerError || noteError) && "border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950"
                )}
                open={auditPanelOpen}
                onToggle={(event) => setNoteDetailsOpen((event.currentTarget as HTMLDetailsElement).open)}
              >
                <summary className="cursor-pointer text-sm font-medium">Audit details</summary>
                <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(190px,0.42fr)_minmax(0,1fr)]">
                  <div className="grid min-w-0 gap-1 text-sm">
                    <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-reviewer`}>
                      Reviewer
                    </label>
                    <input
                      ref={reviewerInputRef}
                      id={`${idPrefix}-reviewer`}
                      className={cn(
                        "h-10 rounded-md border border-border bg-background px-3",
                        reviewerError && "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100",
                        reviewer.trim() && "bg-muted/40 text-muted-foreground"
                      )}
                      placeholder="name or email"
                      aria-describedby={reviewerError ? `${idPrefix}-decision-error` : undefined}
                      aria-invalid={reviewerError || undefined}
                      aria-required="true"
                      value={reviewer}
                      onChange={(event) => setReviewer(event.target.value)}
                    />
                  </div>
                  <div className="grid gap-2">
                    {noteError ? (
                      <div className="text-sm font-medium text-red-700 dark:text-red-200">{decisionError}</div>
                    ) : null}
                    <label className="text-xs font-medium text-muted-foreground" htmlFor={`${idPrefix}-note`}>
                      Decision note
                    </label>
                    <textarea
                      ref={noteTextareaRef}
                      id={`${idPrefix}-note`}
                      aria-label="Decision note"
                      aria-describedby={noteError ? `${idPrefix}-decision-error` : undefined}
                      aria-invalid={noteError || undefined}
                      aria-required={noteError || undefined}
                      className={cn(
                        "min-h-24 rounded-md border border-border bg-background p-3",
                        noteError && "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100"
                      )}
                      placeholder="Required for Defer, Needs research, and hard-conflict Merge decisions."
                      value={note}
                      onChange={(event) => {
                        const value = event.target.value;
                        if (!currentEdgeId) return;
                        setNoteDrafts((currentDrafts) => ({ ...currentDrafts, [currentEdgeId]: value }));
                        if (value.trim() && noteError) setDecisionError("");
                      }}
                    />
                    <span className="text-xs text-muted-foreground">
                      Required for Defer, Needs research, and hard-conflict Merge.
                    </span>
                  </div>
                </div>
              </details>
              {decisionError ? (
                <div
                  id={`${idPrefix}-decision-error`}
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
                >
                  {decisionError}
                </div>
              ) : null}
            </section>

            <div className="order-6 grid gap-2 md:order-none 2xl:grid-cols-2">
              <details className="rounded-md border border-border p-3">
                <summary className="cursor-pointer text-sm font-medium">Advanced (Splink internals)</summary>
                <div className="csv-mono mt-3 grid max-h-56 gap-1 overflow-auto text-xs">
                  {Object.entries(current)
                    .filter(([key]) => key.startsWith("gamma_") || key.startsWith("bf_") || ["match_key", "match_weight"].includes(key))
                    .map(([key, value]) => (
                      <div key={key} className="grid grid-cols-[220px_1fr] gap-2">
                        <span className="text-muted-foreground">{key}</span>
                        <span>{asText(value)}</span>
                      </div>
                    ))}
                </div>
              </details>

              <PairContextDisclosure runId={runId} edgeId={currentEdgeId} />
            </div>
          </div>
        </Card>
      </div>

      {toast ? (
        <Card
          role="status"
          aria-live="polite"
          className="fixed inset-x-4 bottom-4 z-50 flex items-center justify-between gap-3 p-3 shadow-soft sm:left-auto sm:right-5 sm:w-auto"
        >
          <div className="min-w-0 text-sm">Saved: {actionLabels[toast.action]}</div>
          <Button variant="outline" size="sm" disabled={undoMutation.isPending} onClick={() => undoMutation.mutate(toast.edgeId)}>
            Undo
          </Button>
        </Card>
      ) : null}

    </div>
  );
}
