import { Link, Navigate, useParams } from "react-router-dom";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ClipboardCheck,
  ClipboardCopy,
  FileText,
  FolderOpen,
  GitBranch,
  RefreshCw,
  SearchX,
  ShieldCheck,
  Table2
} from "lucide-react";
import { finalizeRun, getRun, getRunArtifacts, shortHash, type RunArtifact } from "../lib/api";
import { focusedReviewSections, runSectionAliases, runSections } from "../lib/navigation";
import { ArtifactTable } from "../components/ArtifactTable";
import { Badge, Button, Card, KpiCard, MetricTile, PageHeader, Skeleton, StatusPanel, buttonClass } from "../components/ui";
import { StageStrip, type Stage } from "../components/StageStrip";
import { ReviewQueuePage } from "./ReviewQueuePage";
import { ReviewWorkbenchPage } from "./ReviewWorkbenchPage";
import { cn, openReviewCount, publicationResolvedCount } from "../lib/utils";
import { RevealStatusMessage, useRevealPath } from "../lib/useRevealPath";
import {
  artifactLaneFor,
  artifactLaneMeta,
  artifactLanes,
  artifactTone,
  formatArtifactDate,
  formatBytes,
  type ArtifactFilter
} from "../lib/artifactMeta";

function RunSectionTabs({
  runId,
  activeTab,
  reviewOpen,
  reviewCount
}: {
  runId: string;
  activeTab: string;
  reviewOpen: number;
  reviewCount: number;
}) {
  return (
    <nav aria-label="Run sections" className="scrollbar-thin flex max-w-full gap-2 overflow-x-auto pb-1">
      {runSections.map((item) => {
        const isActive = activeTab === item.key;
        const detail = item.key === "review" && reviewCount > 0 ? `${reviewOpen.toLocaleString()} open pairs` : item.detail;
        return (
          <Link
            key={item.key}
            to={`/runs/${runId}/${item.key}`}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "grid min-w-[10.5rem] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 rounded-lg border p-3 text-sm transition hover:border-foreground",
              isActive ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"
            )}
          >
            <item.icon className={cn("h-4 w-4", isActive ? "text-primary-foreground" : "text-muted-foreground")} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate font-semibold">
                {item.key === "review" && reviewCount > 0 ? "Pair review" : item.label}
              </span>
              <span className={cn("mt-0.5 block truncate text-xs", isActive ? "text-primary-foreground/75" : "text-muted-foreground")}>
                {detail}
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function RunSectionNotFound({ runId, requestedTab }: { runId: string; requestedTab: string }) {
  return (
    <div className="reveal-stagger grid gap-6">
      <PageHeader
        eyebrow="Run route recovery"
        title="Run section not found"
        description="This run exists in the URL, but the requested section is not one of the supported output or review views."
        meta={<Badge tone="amber">Unknown section</Badge>}
        actions={
          <Link to={`/runs/${runId}/overview`} className={buttonClass()}>
            Open overview
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        }
      />

      <StatusPanel
        tone="amber"
        title={
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Requested run section
          </span>
        }
      >
        <code className="csv-mono block min-w-0 break-words rounded-md border border-defer/30 bg-background/70 px-2 py-1 text-xs [overflow-wrap:anywhere]">
          /runs/{runId}/{requestedTab}
        </code>
      </StatusPanel>

      <section aria-label="Valid run sections" className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        {runSections.map((item) => (
          <Link
            key={item.key}
            to={`/runs/${runId}/${item.key}`}
            className="group grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground transition hover:border-foreground hover:bg-accent"
          >
            <span className="flex min-w-0 items-center gap-2 font-semibold">
              <item.icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">{item.label}</span>
            </span>
            <span className="min-w-0 break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
              {item.detail}
            </span>
          </Link>
        ))}
      </section>

      <Card className="p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="font-semibold">Need a different run?</div>
            <p className="mt-1 break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
              Use output history to pick another generated run folder or compare recent run evidence.
            </p>
          </div>
          <Link to="/runs" className={buttonClass({ variant: "outline" })}>
            Output history
          </Link>
        </div>
      </Card>
    </div>
  );
}

type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] }
  | { type: "table"; rows: string[][] }
  | { type: "code"; language: string; code: string };

function parseMarkdownTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isMarkdownTableSeparator(cells: string[]) {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isMarkdownBlockStart(line: string) {
  const trimmed = line.trim();
  return /^(#{1,3})\s+/.test(trimmed) || trimmed.startsWith("- ") || trimmed.startsWith("|") || trimmed.startsWith("```");
}

function parseSimpleMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length as 1 | 2 | 3, text: heading[2] });
      index += 1;
      continue;
    }

    if (trimmed.startsWith("|")) {
      const tableLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        tableLines.push(lines[index]);
        index += 1;
      }
      const rows = tableLines.map(parseMarkdownTableRow).filter((row) => row.some(Boolean));
      if (rows[1] && isMarkdownTableSeparator(rows[1])) rows.splice(1, 1);
      blocks.push({ type: "table", rows });
      continue;
    }

    if (trimmed.startsWith("- ")) {
      const items: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith("- ")) {
        items.push(lines[index].trim().slice(2));
        index += 1;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length && lines[index].trim() && !isMarkdownBlockStart(lines[index])) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ type: "paragraph", text: paragraphLines.join(" ") });
  }

  return blocks;
}

function SimpleMarkdown({ markdown }: { markdown: string }) {
  const blocks = parseSimpleMarkdown(markdown);
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      {blocks.map((block, index) => {
        if (block.type === "heading" && block.level === 1) {
          return <h1 key={index} className="mt-2 break-words text-2xl font-semibold [overflow-wrap:anywhere]">{block.text}</h1>;
        }
        if (block.type === "heading" && block.level === 2) {
          return <h2 key={index} className="mt-4 break-words text-lg font-semibold [overflow-wrap:anywhere]">{block.text}</h2>;
        }
        if (block.type === "heading") {
          return <h3 key={index} className="mt-3 break-words font-semibold [overflow-wrap:anywhere]">{block.text}</h3>;
        }
        if (block.type === "list") {
          return (
            <ul key={index} className="grid min-w-0 list-disc gap-1 pl-5 text-muted-foreground">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="break-words [overflow-wrap:anywhere]">{item}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "table") {
          const [header, ...bodyRows] = block.rows;
          return (
            <div key={index} className="scrollbar-thin max-w-full overflow-x-auto rounded-lg border border-border">
              <table className="min-w-full text-left text-xs sm:text-sm" aria-label={`Validation table ${index + 1}`}>
                {header ? (
                  <thead className="bg-accent">
                    <tr>
                      {header.map((cell, cellIndex) => (
                        <th key={cellIndex} className="px-3 py-2 font-medium align-top">
                          <span className="block max-w-[26rem] break-words [overflow-wrap:anywhere]">{cell}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                ) : null}
                <tbody>
                  {bodyRows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-t border-border">
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex} className="px-3 py-2 align-top text-muted-foreground">
                          <span className="block max-w-[26rem] break-words [overflow-wrap:anywhere]">{cell}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === "code") {
          return (
            <pre key={index} className="csv-mono max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-accent p-3 text-xs leading-5 [overflow-wrap:anywhere]">
              <code>{block.code || block.language}</code>
            </pre>
          );
        }
        return <p key={index} className="min-w-0 break-words text-muted-foreground [overflow-wrap:anywhere]">{block.text}</p>;
      })}
    </div>
  );
}

function joinPath(base: string, filename: string) {
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${filename}`;
}

function runDetailErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || "Unknown error");
}

function RunArtifacts({ runId }: { runId: string }) {
  const artifacts = useQuery({
    queryKey: ["run-artifacts", runId],
    queryFn: () => getRunArtifacts(runId)
  });
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const [artifactFilter, setArtifactFilter] = useState<ArtifactFilter>("all");
  const rows = artifacts.data?.artifacts || [];
  const enrichedRows = useMemo(
    () => rows.map((artifact) => ({ artifact, lane: artifactLaneFor(artifact) })),
    [rows]
  );
  const filteredRows = useMemo(
    () => (artifactFilter === "all" ? enrichedRows : enrichedRows.filter((row) => row.lane === artifactFilter)),
    [artifactFilter, enrichedRows]
  );
  const laneStats = useMemo(
    () =>
      artifactLanes
        .map((lane) => {
          const laneRows = enrichedRows.filter((row) => row.lane === lane.key);
          return {
            ...lane,
            count: laneRows.length,
            rowCount: laneRows.reduce((total, row) => total + (row.artifact.row_count || 0), 0),
            sizeBytes: laneRows.reduce((total, row) => total + (row.artifact.size_bytes || 0), 0)
          };
        })
        .filter((lane) => lane.count > 0),
    [enrichedRows]
  );
  if (artifacts.isLoading) return <Skeleton className="h-48" />;
  if (artifacts.error) {
    return (
      <StatusPanel
        title={
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Artifact inventory unavailable
          </span>
        }
        tone="red"
        action={
          <Button variant="outline" onClick={() => void artifacts.refetch()}>
            <RefreshCw className="h-4 w-4" />
            Retry inventory
          </Button>
        }
      >
        <div className="grid gap-2">
          <p>The run summary loaded, but the generated-files inventory could not be read.</p>
          <div className="rounded-md border border-red-200 bg-white/60 p-2 font-mono text-xs leading-5 text-red-900 [overflow-wrap:anywhere] dark:border-red-800 dark:bg-black/20 dark:text-red-100">
            {runDetailErrorMessage(artifacts.error)}
          </div>
        </div>
      </StatusPanel>
    );
  }
  const csvCount = rows.filter((artifact) => artifact.kind === "csv").length;
  const rowTotal = rows.reduce((total, artifact) => total + (artifact.row_count || 0), 0);
  const sizeTotal = rows.reduce((total, artifact) => total + (artifact.size_bytes || 0), 0);
  const primaryArtifact =
    rows.find((artifact) => artifact.name === "final_unique_contractors.csv") ||
    rows.find((artifact) => artifact.name === "clean_contractors.csv") ||
    rows.find((artifact) => artifactLaneFor(artifact) === "handoff");
  const ArtifactPreviewLink = ({ artifact, label = "Preview" }: { artifact: RunArtifact; label?: string }) =>
    artifact.kind === "csv" ? (
      <Link
        to={`/runs/${runId}/artifacts/${encodeURIComponent(artifact.name)}`}
        className={buttonClass({ variant: "outline", size: "sm" })}
        aria-label={`Preview ${artifact.name}`}
      >
        <Table2 className="h-4 w-4" />
        {label}
      </Link>
    ) : null;
  const ArtifactFileButtons = ({ artifact, primary = false }: { artifact: RunArtifact; primary?: boolean }) => (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={primary ? "Open primary handoff folder" : `Open folder for ${artifact.name}`}
        onClick={() => reveal(artifact.path, "artifact folder")}
      >
        <FolderOpen className="h-4 w-4" />
        Open folder
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-label={primary ? "Copy primary handoff path" : `Copy path for ${artifact.name}`}
        onClick={() => copyPath(artifact.path, "artifact path")}
      >
        <ClipboardCopy className="h-4 w-4" />
        Copy path
      </Button>
    </>
  );
  const ArtifactActions = ({ artifact }: { artifact: RunArtifact }) => (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap gap-2">
        <ArtifactPreviewLink artifact={artifact} />
      </div>
      <details className="group min-w-0">
        <summary
          aria-label={`File actions for ${artifact.name}`}
          className={buttonClass({
            variant: "outline",
            size: "sm",
            className: "w-fit cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden"
          })}
        >
          <FolderOpen className="h-4 w-4" />
          File actions
        </summary>
        <div className="mt-2 hidden flex-wrap gap-2 rounded-md border border-border bg-card p-2 group-open:flex">
          <ArtifactFileButtons artifact={artifact} />
        </div>
      </details>
    </div>
  );
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border p-4">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="min-w-0">
            <h2 className="font-semibold">Generated artifacts</h2>
            <p className="mt-1 text-sm text-muted-foreground">Files written under this run folder. Source CSVs are not modified.</p>
          </div>
          <div className="grid gap-2 text-xs sm:grid-cols-4 lg:w-[560px]">
            <div className="rounded-md border border-border bg-background p-2">
              <div className="text-muted-foreground">Files</div>
              <div className="mt-1 font-semibold tabular-nums">{rows.length.toLocaleString()}</div>
            </div>
            <div className="rounded-md border border-border bg-background p-2">
              <div className="text-muted-foreground">CSV</div>
              <div className="mt-1 font-semibold tabular-nums">{csvCount.toLocaleString()}</div>
            </div>
            <div className="rounded-md border border-border bg-background p-2">
              <div className="text-muted-foreground">Rows indexed</div>
              <div className="mt-1 font-semibold tabular-nums">{rowTotal.toLocaleString()}</div>
            </div>
            <div className="rounded-md border border-border bg-background p-2">
              <div className="text-muted-foreground">Total size</div>
              <div className="mt-1 font-semibold tabular-nums">{formatBytes(sizeTotal) || "n/a"}</div>
            </div>
          </div>
        </div>
        {rows.length ? (
          <div className="mt-4 grid gap-3 xl:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="min-w-0">
              <div className="mb-2 font-mono text-[11px] uppercase text-muted-foreground">Artifact map</div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                <button
                  type="button"
                  aria-label="Show all generated artifacts"
                  aria-pressed={artifactFilter === "all"}
                  onClick={() => setArtifactFilter("all")}
                  className={cn(
                    "min-w-0 rounded-lg border p-3 text-left transition hover:border-foreground",
                    artifactFilter === "all" ? "border-primary bg-primary/5" : "border-border bg-background"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">All files</span>
                    <Badge tone="neutral">{rows.length.toLocaleString()}</Badge>
                  </div>
                  <div className="mt-1 text-xs leading-5 text-muted-foreground">Complete run folder inventory.</div>
                  <div className="mt-2 text-xs font-medium text-muted-foreground">
                    {csvCount.toLocaleString()} CSV / {formatBytes(sizeTotal) || "n/a"}
                  </div>
                </button>
                {laneStats.map((lane) => (
                  <button
                    key={lane.key}
                    type="button"
                    aria-label={`Filter artifact lane: ${lane.label}`}
                    aria-pressed={artifactFilter === lane.key}
                    onClick={() => setArtifactFilter(lane.key)}
                    className={cn(
                      "min-w-0 rounded-lg border p-3 text-left transition hover:border-foreground",
                      artifactFilter === lane.key ? "border-primary bg-primary/5" : "border-border bg-background"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{lane.label}</span>
                      <Badge tone={lane.tone}>{lane.count.toLocaleString()}</Badge>
                    </div>
                    <div className="mt-1 text-xs leading-5 text-muted-foreground">{lane.description}</div>
                    <div className="mt-2 text-xs font-medium text-muted-foreground">
                      {lane.rowCount.toLocaleString()} rows / {formatBytes(lane.sizeBytes) || "n/a"}
                    </div>
                  </button>
                ))}
              </div>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-background p-3">
              <div className="font-mono text-[11px] uppercase text-muted-foreground">Primary handoff</div>
              {primaryArtifact ? (
                <>
                  <div className="mt-2 break-words text-sm font-semibold [overflow-wrap:anywhere]">{primaryArtifact.name}</div>
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">{primaryArtifact.description}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge tone={artifactLaneMeta(artifactLaneFor(primaryArtifact)).tone}>
                      {artifactLaneMeta(artifactLaneFor(primaryArtifact)).label}
                    </Badge>
                    <Badge tone={artifactTone(primaryArtifact.kind)}>{primaryArtifact.kind}</Badge>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <ArtifactPreviewLink artifact={primaryArtifact} label="Preview handoff" />
                    <ArtifactFileButtons artifact={primaryArtifact} primary />
                  </div>
                </>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">No handoff artifact has been written yet.</p>
              )}
            </div>
          </div>
        ) : null}
      </div>
      <RevealStatusMessage status={revealStatus} className="m-4 mb-0" />
      {!rows.length ? (
        <div className="border-t border-border p-6">
          <div className="flex min-h-36 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/60 p-6 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-full border border-border text-muted-foreground">
              <SearchX className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="mt-4 font-semibold">No generated artifacts listed</div>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
              This run summary is available, but the artifact inventory returned an empty file list.
            </p>
          </div>
        </div>
      ) : null}
      {rows.length && !filteredRows.length ? (
        <div className="border-t border-border p-4">
          <StatusPanel
            title="No artifacts in the selected lane"
            tone="neutral"
            action={
              <Button variant="outline" onClick={() => setArtifactFilter("all")}>
                Show all artifacts
              </Button>
            }
          >
            Choose another artifact lane or return to the complete run folder inventory.
          </StatusPanel>
        </div>
      ) : null}
      {filteredRows.length ? (
        <div className="grid gap-3 p-4 lg:hidden">
          {filteredRows.map(({ artifact, lane }) => {
            const laneMeta = artifactLaneMeta(lane);
            return (
            <div key={artifact.path} className="grid min-w-0 gap-3 rounded-lg border border-border bg-background p-3">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="csv-mono break-words text-xs font-semibold [overflow-wrap:anywhere]">{artifact.name}</div>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{artifact.description}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <Badge tone={laneMeta.tone}>{laneMeta.label}</Badge>
                  <Badge tone={artifactTone(artifact.kind)}>{artifact.kind}</Badge>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-muted-foreground">Rows</div>
                  <div className="font-semibold">{artifact.row_count === null ? "n/a" : artifact.row_count.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Size</div>
                  <div className="font-semibold">{formatBytes(artifact.size_bytes) || "n/a"}</div>
                </div>
                <div className="col-span-2">
                  <div className="text-muted-foreground">Modified</div>
                  <div className="font-semibold">{formatArtifactDate(artifact.last_modified)}</div>
                </div>
              </div>
              <ArtifactActions artifact={artifact} />
            </div>
          );
          })}
        </div>
      ) : null}
      {filteredRows.length ? (
      <div className="scrollbar-thin hidden overflow-auto lg:block">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="bg-accent">
            <tr>
              <th className="px-4 py-3 font-medium">Artifact</th>
              <th className="px-4 py-3 font-medium">Lane</th>
              <th className="px-4 py-3 font-medium">Purpose</th>
              <th className="px-4 py-3 font-medium">Footprint</th>
              <th className="px-4 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map(({ artifact, lane }) => {
              const laneMeta = artifactLaneMeta(lane);
              return (
              <tr key={artifact.path} className="border-t border-border align-top">
                <td className="px-4 py-3">
                  <div className="csv-mono text-xs font-medium">{artifact.name}</div>
                  <Badge tone={artifactTone(artifact.kind)} className="mt-2">{artifact.kind}</Badge>
                </td>
                <td className="px-4 py-3">
                  <Badge tone={laneMeta.tone}>{laneMeta.label}</Badge>
                </td>
                <td className="max-w-xl px-4 py-3 text-muted-foreground">{artifact.description}</td>
                <td className="px-4 py-3">
                  <div className="font-medium tabular-nums">{artifact.row_count === null ? "n/a rows" : `${artifact.row_count.toLocaleString()} rows`}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{formatBytes(artifact.size_bytes) || "n/a size"}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{formatArtifactDate(artifact.last_modified)}</div>
                </td>
                <td className="px-4 py-3">
                  <ArtifactActions artifact={artifact} />
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      ) : null}
    </Card>
  );
}

export function RunDetailPage() {
  const { runId, tab } = useParams();
  const requestedTab = tab || "overview";
  const aliasTab = runSectionAliases[requestedTab];
  const activeTab = aliasTab || requestedTab;
  const hasValidTab = runSections.some((item) => item.key === activeTab);
  const queryClient = useQueryClient();
  const run = useQuery({ queryKey: ["run", runId], queryFn: () => getRun(runId || ""), enabled: Boolean(runId && hasValidTab) });
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const finalize = useMutation({
    mutationFn: () => finalizeRun(runId || ""),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["run-artifacts", runId] });
      queryClient.invalidateQueries({ queryKey: ["runs"] });
      void reveal(result.path, "final CSV folder");
    }
  });

  if (!runId) return <Navigate to="/runs" replace />;
  if (aliasTab) return <Navigate to={`/runs/${runId}/${aliasTab}`} replace />;
  if (!hasValidTab) return <RunSectionNotFound runId={runId} requestedTab={requestedTab} />;
  if (run.isLoading) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (run.error) return <Badge tone="red">{run.error.message}</Badge>;
  const summary = run.data;
  if (!summary) return null;
  const reviewOpen = openReviewCount(summary.review_count, summary.decision_counts);
  const reviewResolved = publicationResolvedCount(summary.decision_counts);
  const runIncomplete = summary.status !== "complete";
  const isSmoke = Boolean(summary.is_smoke || summary.limit_rows);
  const hasOpenReview = reviewOpen > 0;
  const hasWarnings = summary.warnings_count > 0;
  const notPublicationReady = runIncomplete || isSmoke || hasOpenReview || hasWarnings;
  const readinessTitle = runIncomplete
    ? "Run incomplete"
    : isSmoke
      ? "Smoke run is not publication-grade"
      : hasOpenReview
        ? "Open review work remains"
        : hasWarnings
          ? "Warnings need operator review"
          : "Review queue resolved";
  const focusedReview = activeTab === "review" || activeTab === "workbench";
  const focusedActive = focusedReviewSections.find((item) => item.key === activeTab) || focusedReviewSections[0];
  const FocusedActiveIcon = focusedActive.icon;
  const reviewStages: Stage[] = [
    { key: "source", label: "Source", state: "done" },
    { key: "process", label: "Process", state: "done" },
    { key: "adjudicate", label: "Adjudicate", state: "active" },
    { key: "finalize", label: "Finalize", state: reviewOpen > 0 ? "todo" : "active" }
  ];
  const readinessTone = runIncomplete ? "red" : notPublicationReady ? "amber" : "green";
  const finalizeDisabled = finalize.isPending || runIncomplete || isSmoke || hasOpenReview || hasWarnings;

  return (
    <div className={focusedReview ? "grid gap-3" : "reveal-stagger grid gap-6"}>
      {focusedReview ? (
        <div className="flex items-center justify-between gap-2 border-b border-border pb-2 text-sm md:hidden">
          <Link to="/runs" className="inline-flex shrink-0 items-center gap-1.5 font-medium text-muted-foreground">
            <ArrowLeft className="h-4 w-4" />
            Runs
          </Link>
          <span className="min-w-0 flex-1 break-words text-center font-medium [overflow-wrap:anywhere]" title={summary.label}>
            {summary.label}
          </span>
          <Badge tone={reviewOpen ? "amber" : "green"}>{reviewOpen.toLocaleString()} open</Badge>
        </div>
      ) : null}
      {focusedReview ? (
        <div className="hidden flex-wrap items-center justify-between gap-3 border-b border-border pb-2 text-sm md:flex">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <Link
              to="/runs"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 font-medium text-muted-foreground transition hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              Runs
            </Link>
            <Link
              to={`/runs/${runId}/${activeTab}`}
              className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-primary px-3 font-medium text-primary"
            >
              <FocusedActiveIcon className="h-4 w-4" />
              {focusedActive.label}
            </Link>
            <span className="min-w-0 break-words font-medium [overflow-wrap:anywhere]" title={summary.label}>
              {summary.label}
            </span>
            <Badge tone={reviewOpen ? "amber" : "green"}>{reviewOpen.toLocaleString()} open review</Badge>
            <StageStrip compact stages={reviewStages} className="hidden xl:flex" />
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 sm:justify-end">
            <nav aria-label="Review workbench navigation" className="scrollbar-thin hidden max-w-full gap-1 overflow-x-auto md:flex">
              {focusedReviewSections
                .filter((item) => item.key !== activeTab)
                .map((item) => (
                  <Link
                    key={item.key}
                    to={`/runs/${runId}/${item.key}`}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-sm font-medium text-muted-foreground hover:text-foreground"
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                ))}
            </nav>
            <details className="relative">
              <summary className="flex h-8 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-accent">
                <FolderOpen className="h-4 w-4" />
                Run
                <Badge tone={summary.status === "complete" ? "green" : summary.status === "running" ? "amber" : "red"}>
                  {summary.status}
                </Badge>
              </summary>
              <div className="absolute right-0 z-20 mt-2 grid w-[min(90vw,24rem)] gap-2 rounded-md border border-border bg-card p-3 text-sm shadow-soft">
                <div className="grid gap-1 text-muted-foreground">
                  <div className="min-w-0 break-words font-medium text-foreground [overflow-wrap:anywhere]" title={summary.source_file || ""}>
                    {summary.source_filename || summary.source_file || "Unknown source"}
                  </div>
                  <div className="csv-mono min-w-0 break-words [overflow-wrap:anywhere]">
                    {summary.source_file || "No source path recorded"}
                  </div>
                  <div className="csv-mono min-w-0 break-words [overflow-wrap:anywhere]">
                    {summary.source_sha256 || "Checksum unavailable"}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => reveal(summary.path, "run folder")}>
                    <FolderOpen className="h-4 w-4" />
                    Open folder
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => copyPath(summary.path, "run folder path")}>
                    <ClipboardCopy className="h-4 w-4" />
                    Copy path
                  </Button>
                </div>
              </div>
            </details>
          </div>
        </div>
      ) : (
        <PageHeader
          eyebrow="Run dossier"
          title={summary.label}
          description={summary.path}
          meta={
            <>
              <Badge tone={summary.status === "complete" ? "green" : summary.status === "running" ? "amber" : "red"}>
                {summary.status}
              </Badge>
              {isSmoke ? <Badge tone="amber">Smoke run</Badge> : null}
              <Badge tone={reviewOpen ? "amber" : "green"}>{reviewOpen.toLocaleString()} open review</Badge>
              <Badge tone={summary.warnings_count ? "red" : "green"}>{summary.warnings_count.toLocaleString()} warnings</Badge>
            </>
          }
          actions={
            <>
              <Button variant="outline" onClick={() => reveal(summary.path, "run folder")}>
                <FolderOpen className="h-4 w-4" />
                Open run folder
              </Button>
              <Button variant="outline" onClick={() => copyPath(summary.path, "run folder path")}>
                <ClipboardCopy className="h-4 w-4" />
                Copy run folder path
              </Button>
            </>
          }
        />
      )}
      <RevealStatusMessage status={revealStatus} />
      {finalize.error ? <Badge tone="red">{finalize.error.message}</Badge> : null}
      {finalize.data ? (
        <Card className="p-4 text-sm">
          <div className="font-semibold">Final unique CSV ready</div>
          <div className="mt-1 text-muted-foreground">
            Wrote {finalize.data.row_count.toLocaleString()} rows to{" "}
            <span className="csv-mono">{finalize.data.path}</span>.
          </div>
        </Card>
      ) : null}

      {!focusedReview ? (
        <RunSectionTabs runId={runId} activeTab={activeTab} reviewOpen={reviewOpen} reviewCount={summary.review_count} />
      ) : null}

      {!focusedReview ? (
        <>
          <div className="grid gap-4 md:grid-cols-4">
            <KpiCard label="Source rows" value={summary.source_row_count.toLocaleString()} />
            <KpiCard label="Draft rows" value={summary.clean_row_count.toLocaleString()} />
            <KpiCard label="Open review" value={reviewOpen.toLocaleString()} detail={`${reviewResolved.toLocaleString()} resolved`} tone={reviewOpen ? "amber" : "green"} />
            <KpiCard label="Warnings" value={summary.warnings_count.toLocaleString()} tone={summary.warnings_count ? "red" : "neutral"} />
          </div>

          <StatusPanel
            title={
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {readinessTitle}
              </span>
            }
            tone={readinessTone}
          >
            <div className="grid gap-1">
              {runIncomplete ? <p>This run is {summary.status}. Resolve the run error or rerun before using its artifacts for handoff.</p> : null}
              {isSmoke ? <p>This run used a row limit and cannot be finalized for publication. Run the full selected CSV first.</p> : null}
              {hasOpenReview ? <p>{reviewOpen.toLocaleString()} review pairs still need Merge or Separate decisions.</p> : null}
              {hasWarnings ? <p>{summary.warnings_count.toLocaleString()} warnings still need operator review.</p> : null}
              {!notPublicationReady ? <p>This run has no open Merge/Separate review work and no warnings recorded.</p> : null}
              <p>
                Saved decisions reduce open review work and are written to review_decisions.csv for an approved downstream apply/publish step.
                The clean_contractors.csv shown here remains the pipeline draft output.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {hasOpenReview ? (
                <Link to={`/runs/${runId}/workbench`} className={buttonClass()}>
                  <ClipboardCheck className="h-4 w-4" />
                  Open review workbench
                </Link>
              ) : null}
              {hasWarnings ? (
                <Button variant="outline" onClick={() => reveal(joinPath(summary.path, "validation_report.md"), "validation report folder")}>
                  <FolderOpen className="h-4 w-4" />
                  Open validation report
                </Button>
              ) : null}
              {!runIncomplete && notPublicationReady ? (
                <Link to={`/runs/${runId}/clean`} className={buttonClass({ variant: "outline" })}>
                  <Table2 className="h-4 w-4" />
                  Inspect clean draft
                </Link>
              ) : null}
              {!runIncomplete ? (
                <Button
                  variant={hasOpenReview ? "outline" : "primary"}
                  disabled={finalizeDisabled}
                  title={
                    isSmoke
                      ? "Smoke runs cannot be finalized"
                      : hasOpenReview
                        ? `${reviewOpen.toLocaleString()} review pairs still need a decision`
                        : hasWarnings
                          ? "Review validation warnings before finalizing"
                          : undefined
                  }
                  onClick={() => finalize.mutate()}
                >
                  <Table2 className="h-4 w-4" />
                  {finalize.isPending ? "Finalizing..." : "Finalize unique CSV"}
                </Button>
              ) : null}
              {!notPublicationReady ? (
                <Link to={`/runs/${runId}/clean`} className={buttonClass()}>
                  Inspect clean contractors
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : null}
            </div>
          </StatusPanel>

          <Card className="p-4">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                <FileText className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold">Source dataset</div>
                <p className="mt-1 text-sm text-muted-foreground">Raw input fingerprint carried through this run for audit traceability.</p>
              </div>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <MetricTile
                label="File"
                value={summary.source_filename || "Unknown"}
                detail={summary.source_file || "No source path recorded"}
              />
              <MetricTile label="SHA256" value={summary.source_sha256 || "Unavailable"} detail="Source fingerprint" />
              <MetricTile label="Encoding" value={summary.source_encoding || "Unknown"} detail={`${summary.source_row_count.toLocaleString()} source rows`} />
            </div>
          </Card>
        </>
      ) : null}

      {activeTab === "overview" ? (
        <div className="grid gap-4">
          <RunArtifacts runId={runId} />
          <Card className="p-5">
            <div className="mb-4 flex flex-col justify-between gap-3 border-b border-border pb-4 md:flex-row md:items-center">
              <div>
                <h2 className="font-semibold">Validation report</h2>
                <p className="mt-1 text-sm text-muted-foreground">Auditable command, counts, warnings, and limitations for this run.</p>
              </div>
              <Button variant="outline" onClick={() => reveal(joinPath(summary.path, "validation_report.md"), "report folder")}>
                <FolderOpen className="h-4 w-4" />
                Open report folder
              </Button>
              <Button variant="outline" onClick={() => copyPath(joinPath(summary.path, "validation_report.md"), "report path")}>
                <ClipboardCopy className="h-4 w-4" />
                Copy report path
              </Button>
            </div>
            <SimpleMarkdown markdown={summary.validation_report || "No validation_report.md was found for this run."} />
          </Card>
        </div>
      ) : null}
      {activeTab === "clean" ? (
        <ArtifactTable
          runId={runId}
          table="clean"
          title="clean_contractors.csv"
          filePath={joinPath(summary.path, "clean_contractors.csv")}
          openReviewCount={reviewOpen}
          resolvedReviewCount={reviewResolved}
          warningsCount={summary.warnings_count}
        />
      ) : null}
      {activeTab === "review" ? <ReviewQueuePage runId={runId} /> : null}
      {activeTab === "workbench" ? <ReviewWorkbenchPage runId={runId} /> : null}
      {activeTab === "clusters" ? (
        <div className="grid gap-4">
          <Card className="p-5">
            <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
              <div className="flex min-w-0 items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
                  <GitBranch className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-semibold">Cluster audit</h2>
                  <p className="mt-1 max-w-3xl break-words text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]">
                    Inspect canonical grouping evidence before using the clean contractor draft. Cluster rows connect source records,
                    scored edges, and downstream publication status.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => reveal(joinPath(summary.path, "cluster_summary.csv"), "cluster summary folder")}>
                  <FolderOpen className="h-4 w-4" />
                  Open cluster folder
                </Button>
                <Button variant="outline" onClick={() => copyPath(joinPath(summary.path, "cluster_summary.csv"), "cluster summary path")}>
                  <ClipboardCopy className="h-4 w-4" />
                  Copy cluster path
                </Button>
              </div>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <MetricTile label="Source rows" value={summary.source_row_count.toLocaleString()} detail={summary.source_filename || "Source CSV"} />
              <MetricTile label="Match edges" value={summary.match_edge_count.toLocaleString()} detail="Scored candidate links" />
              <MetricTile label="Auto duplicate edges" value={summary.auto_duplicate_edges.toLocaleString()} detail="Pipeline-classified duplicate links" />
            </div>
            <StatusPanel title="Use cluster rows as grouping evidence" tone="neutral" className="mt-4">
              The cluster table is an audit surface for canonical IDs and grouping status. Use it with match_edges.csv and review_decisions.csv
              when a final row needs source-record traceability.
            </StatusPanel>
          </Card>
          <ArtifactTable
            runId={runId}
            table="clusters"
            title="cluster_summary.csv"
            filePath={joinPath(summary.path, "cluster_summary.csv")}
            showFileActions={false}
          />
        </div>
      ) : null}
    </div>
  );
}
