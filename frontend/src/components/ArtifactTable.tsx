import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type VisibilityState
} from "@tanstack/react-table";
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Columns3,
  FolderOpen,
  ListChecks,
  RefreshCw,
  Search,
  SearchX,
  Table2
} from "lucide-react";
import { getArtifactRows, getTable } from "../lib/api";
import { RevealStatusMessage, useRevealPath } from "../lib/useRevealPath";
import { asText, cn } from "../lib/utils";
import { Badge, Button, Card, StatusPanel, buttonClass } from "./ui";

const safetyColumns = new Set(["publication_status", "requires_review", "has_review_candidate"]);

function safetyTone(value: string) {
  const normalized = value.toLowerCase();
  if (normalized === "false" || normalized === "ready" || normalized === "publishable") return "green" as const;
  if (normalized === "true" || normalized.includes("review")) return "amber" as const;
  return "gray" as const;
}

function tableErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error || "Unknown row-loading error");
}

export function ArtifactTable({
  runId,
  table,
  artifactName,
  filePath,
  title,
  openReviewCount,
  resolvedReviewCount,
  warningsCount,
  showFileActions = true
}: {
  runId: string;
  table?: "clean" | "clusters";
  artifactName?: string;
  filePath?: string;
  title: string;
  openReviewCount?: number;
  resolvedReviewCount?: number;
  warningsCount?: number;
  showFileActions?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const isCleanTable = table === "clean" || artifactName === "clean_contractors.csv";
  const data = useQuery({
    queryKey: ["table", runId, table || artifactName, page, q, sortBy, sortDir],
    queryFn: () =>
      artifactName
        ? getArtifactRows(runId, artifactName, { page, page_size: 100, q, sort_by: sortBy, sort_dir: sortDir })
        : getTable(runId, table || "clean", { page, page_size: 100, q, sort_by: sortBy, sort_dir: sortDir })
  });
  const columns = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    return (data.data?.columns || []).map((column) => ({
      id: column,
      accessorKey: column,
      header: column,
      cell: (info) => {
        const value = asText(info.getValue());
        if (isCleanTable && safetyColumns.has(column)) {
          return <Badge tone={safetyTone(value)}>{value || "blank"}</Badge>;
        }
        return <span className="block max-w-[340px] whitespace-pre-wrap break-words leading-5 [overflow-wrap:anywhere]">{value}</span>;
      }
    }));
  }, [data.data?.columns, isCleanTable]);
  const tableInstance = useReactTable({
    data: data.data?.rows || [],
    columns,
    state: { columnVisibility: visibility },
    onColumnVisibilityChange: setVisibility,
    getCoreRowModel: getCoreRowModel()
  });
  const total = data.data?.total || 0;
  const maxPage = Math.max(Math.ceil(total / 100), 1);
  const visibleRows = data.data?.rows.length || 0;
  const rowStart = total ? (page - 1) * 100 + 1 : 0;
  const rowEnd = total ? Math.min((page - 1) * 100 + visibleRows, total) : 0;
  const visibleColumnCount = tableInstance.getVisibleLeafColumns().length;
  const openReviews = Number(openReviewCount || 0);
  const resolvedReviews = Number(resolvedReviewCount || 0);
  const warnings = Number(warningsCount || 0);
  const fileLabel = isCleanTable ? "draft file" : "artifact file";
  const openFileLabel = isCleanTable ? "draft file folder" : "artifact file folder";
  const showPathActions = Boolean(showFileActions && filePath);
  const showHeaderActions = showPathActions || isCleanTable;
  const hasQuery = q.trim().length > 0;
  const rowError = data.isError ? tableErrorMessage(data.error) : "";

  return (
    <Card className="overflow-hidden">
      <div className="grid gap-4 border-b border-border p-4">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-start">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-background">
              <Table2 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="break-words font-semibold [overflow-wrap:anywhere]">{title}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Badge tone="neutral">{data.isLoading ? "Loading rows" : `${total.toLocaleString()} rows`}</Badge>
                <Badge tone="neutral">{visibleColumnCount.toLocaleString()} visible columns</Badge>
                {q ? <Badge tone="amber">Filtered</Badge> : null}
                {sortBy ? <Badge tone="neutral">Sorted by {sortBy}</Badge> : null}
              </div>
            </div>
          </div>
          {showHeaderActions ? (
            <div className="flex flex-wrap gap-2">
              {showPathActions && filePath ? (
                <>
                  <Button variant="outline" onClick={() => reveal(filePath, openFileLabel)}>
                    <FolderOpen className="h-4 w-4" />
                    Open {isCleanTable ? "draft" : "artifact"} folder
                  </Button>
                  <Button variant="outline" onClick={() => copyPath(filePath, `${fileLabel} path`)}>
                    <ClipboardCopy className="h-4 w-4" />
                    Copy {isCleanTable ? "draft" : "artifact"} path
                  </Button>
                </>
              ) : null}
              {isCleanTable ? (
                <Link to={`/runs/${runId}/review`} className={buttonClass({ variant: "outline" })}>
                  <ListChecks className="h-4 w-4" />
                  Open review queue
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="grid gap-2 lg:grid-cols-[minmax(220px,1fr)_auto] lg:items-center">
          <div className="flex min-w-0 flex-wrap gap-2">
            {isCleanTable ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setPage(1);
                    setQ("needs_review");
                  }}
                >
                  Search needs_review
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setPage(1);
                    setQ("");
                  }}
                >
                  Clear
                </Button>
              </>
            ) : null}
          </div>
          <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(180px,1fr)_auto]">
            <label className="relative min-w-0">
              <span className="sr-only">Search table</span>
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <input
                aria-label="Search table"
                className="h-10 w-full min-w-0 rounded-md border border-border bg-background pl-9 pr-3"
                placeholder="Search table"
                value={q}
                onChange={(event) => {
                  setPage(1);
                  setQ(event.target.value);
                }}
              />
            </label>
            <details className="relative">
              <summary className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-sm">
                <Columns3 className="h-4 w-4" />
                Columns
              </summary>
              <div className="absolute right-0 z-20 mt-2 max-h-80 w-72 overflow-auto rounded-md border border-border bg-card p-3 shadow-soft">
                {tableInstance.getAllLeafColumns().map((column) => (
                  <label key={column.id} className="flex min-w-0 items-start gap-2 py-1 text-sm">
                    <input type="checkbox" checked={column.getIsVisible()} onChange={column.getToggleVisibilityHandler()} />
                    <span className="min-w-0 break-words [overflow-wrap:anywhere]">{column.id}</span>
                  </label>
                ))}
              </div>
            </details>
          </div>
        </div>
      </div>
      <RevealStatusMessage status={revealStatus} className="m-4 mb-0" />
      {isCleanTable ? (
        <div className="border-b border-border p-4">
          <StatusPanel title="Draft only - do not publish this file as-is." tone="amber">
            {openReviews > 0 ? `${openReviews.toLocaleString()} review pairs still need Merge or Separate decisions. ` : ""}
            {resolvedReviews > 0 ? `${resolvedReviews.toLocaleString()} pairs have Merge/Separate decisions recorded in review_decisions.csv. ` : ""}
            {warnings > 0 ? `${warnings.toLocaleString()} warnings still need operator review. ` : ""}
            Rows marked needs_review are draft rows. Reviewer decisions are recorded in review_decisions.csv so the approved downstream step can apply them deliberately.
          </StatusPanel>
        </div>
      ) : null}
      {data.isError ? (
        <div className="border-b border-border p-4">
          <StatusPanel
            title={
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                Table rows unavailable
              </span>
            }
            tone="red"
            action={
              <Button variant="outline" onClick={() => void data.refetch()}>
                <RefreshCw className="h-4 w-4" />
                Retry rows
              </Button>
            }
          >
            <div className="grid gap-2">
              <p>The generated artifact exists, but the row preview endpoint did not return table data.</p>
              <div className="rounded-md border border-red-200 bg-white/60 p-2 font-mono text-xs leading-5 text-red-900 [overflow-wrap:anywhere] dark:border-red-800 dark:bg-black/20 dark:text-red-100">
                {rowError}
              </div>
            </div>
          </StatusPanel>
        </div>
      ) : !data.isLoading && !data.data?.rows.length ? (
        <div className="border-b border-border p-6">
          <div className="flex min-h-44 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/60 p-6 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-full border border-border text-muted-foreground">
              <SearchX className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="mt-4 font-display text-xl font-semibold">{hasQuery ? "No matching rows" : "No rows"}</div>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
              {hasQuery
                ? `No rows matched "${q}". Clear the search to return to the full artifact preview.`
                : "The row preview endpoint returned an empty generated table."}
            </p>
            {hasQuery ? (
              <Button
                variant="outline"
                className="mt-5"
                onClick={() => {
                  setPage(1);
                  setQ("");
                }}
              >
                Clear search
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="scrollbar-thin overflow-auto">
          <table className="w-full min-w-[980px] border-collapse text-sm">
            <thead className="bg-accent text-left">
              {tableInstance.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header, index) => (
                    <th
                      key={header.id}
                      className={cn(
                        "border-b border-border px-3 py-2 font-medium",
                        index === 0 && "sticky left-0 z-10 min-w-[160px] bg-accent shadow-[1px_0_0_hsl(var(--border))]"
                      )}
                      aria-sort={sortBy === header.column.id ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    >
                      <button
                        type="button"
                        aria-label={`Sort by ${header.column.id}${sortBy === header.column.id ? ` ${sortDir}` : ""}`}
                        onClick={() => {
                          setSortBy(header.column.id);
                          setSortDir((current) => (sortBy === header.column.id && current === "asc" ? "desc" : "asc"));
                        }}
                        className="inline-flex min-w-0 items-start gap-1.5 text-left"
                      >
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </span>
                        <ArrowUpDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {tableInstance.getRowModel().rows.map((row) => (
                <tr key={row.id} className="group border-b border-border hover:bg-accent/60">
                  {row.getVisibleCells().map((cell, index) => (
                    <td
                      key={cell.id}
                      className={cn(
                        "px-3 py-2 align-top",
                        index === 0 && "sticky left-0 z-[1] min-w-[160px] bg-card shadow-[1px_0_0_hsl(var(--border))] group-hover:bg-accent"
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-col justify-between gap-3 border-t border-border p-3 text-sm sm:flex-row sm:items-center">
        <span>
          Page {page} of {maxPage}
          {total ? <span className="text-muted-foreground"> · Rows {rowStart.toLocaleString()}-{rowEnd.toLocaleString()} of {total.toLocaleString()}</span> : null}
        </span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
            <ChevronLeft className="h-4 w-4" />
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={page >= maxPage} onClick={() => setPage((value) => value + 1)}>
            Next
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Card>
  );
}
