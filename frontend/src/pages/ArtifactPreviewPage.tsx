import { Link, Navigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, ClipboardCopy, FileText, FolderOpen, Table2 } from "lucide-react";
import { ArtifactTable } from "../components/ArtifactTable";
import { Badge, Button, Card, MetricTile, PageHeader, Skeleton, StatusPanel, buttonClass } from "../components/ui";
import { getRunArtifacts, type RunArtifact } from "../lib/api";
import { artifactLaneFor, artifactLaneMeta, artifactTone, formatArtifactDate, formatBytes } from "../lib/artifactMeta";
import { RevealStatusMessage, useRevealPath } from "../lib/useRevealPath";

function laneMetricTone(tone: "green" | "amber" | "gray" | "neutral") {
  if (tone === "green") return "green" as const;
  if (tone === "amber") return "amber" as const;
  return "neutral" as const;
}

function ArtifactSiblingLink({ runId, artifact }: { runId: string; artifact: RunArtifact }) {
  const lane = artifactLaneMeta(artifactLaneFor(artifact));
  return (
    <Link
      to={`/runs/${runId}/artifacts/${encodeURIComponent(artifact.name)}`}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border px-4 py-3 text-sm transition hover:bg-accent"
    >
      <span className="min-w-0">
        <span className="csv-mono block break-words text-xs font-semibold [overflow-wrap:anywhere]">{artifact.name}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {artifact.row_count === null ? "n/a rows" : `${artifact.row_count.toLocaleString()} rows`} / {formatBytes(artifact.size_bytes) || "n/a"}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <Badge tone={lane.tone}>{lane.label}</Badge>
        <ArrowRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </span>
    </Link>
  );
}

export function ArtifactPreviewPage() {
  const { runId, artifactName } = useParams();
  if (!runId || !artifactName) return <Navigate to="/runs" replace />;
  const displayName = decodeURIComponent(artifactName);
  const { copyPath, reveal, revealStatus } = useRevealPath();
  const artifacts = useQuery({
    queryKey: ["run-artifacts", runId],
    queryFn: () => getRunArtifacts(runId),
    enabled: Boolean(runId)
  });
  const artifactMeta = artifacts.data?.artifacts.find((artifact) => artifact.name === displayName);
  const lane = artifactMeta ? artifactLaneMeta(artifactLaneFor(artifactMeta)) : null;
  const csvArtifacts = (artifacts.data?.artifacts || []).filter((artifact) => artifact.kind === "csv");
  const siblingArtifacts = csvArtifacts.filter((artifact) => artifact.name !== displayName).slice(0, 5);
  return (
    <div className="reveal-stagger grid gap-6">
      <PageHeader
        eyebrow="Artifact preview"
        title={displayName}
        description={artifactMeta?.description || "Read-only preview of a generated CSV artifact."}
        meta={
          <>
            <Badge tone="neutral">
              <Table2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              CSV table
            </Badge>
            {lane ? <Badge tone={lane.tone}>{lane.label}</Badge> : null}
            {artifactMeta ? <Badge tone={artifactTone(artifactMeta.kind)}>{artifactMeta.kind}</Badge> : null}
            <Badge tone="neutral" className="max-w-full min-w-0">
              <FileText className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              <span className="min-w-0 break-all">{runId}</span>
            </Badge>
          </>
        }
        actions={
          <Link to={`/runs/${runId}/overview`} className={buttonClass({ variant: "outline" })}>
            <ArrowLeft className="h-4 w-4" />
            Back to run overview
          </Link>
        }
      />
      <RevealStatusMessage status={revealStatus} />
      {artifacts.isLoading ? <Skeleton className="h-24" /> : null}
      {artifacts.error ? (
        <StatusPanel title="Inventory metadata unavailable" tone="amber">
          The CSV preview can still load from the rows endpoint. Artifact inventory lookup returned: {artifacts.error.message}
        </StatusPanel>
      ) : null}
      {!artifacts.isLoading && !artifacts.error && artifactMeta && lane ? (
        <div className="grid gap-3 md:grid-cols-4">
          <MetricTile label="Lane" value={lane.label} detail={lane.description} tone={laneMetricTone(lane.tone)} />
          <MetricTile
            label="Rows"
            value={artifactMeta.row_count === null ? "n/a" : artifactMeta.row_count.toLocaleString()}
            detail="Inventory row count"
          />
          <MetricTile label="Size" value={formatBytes(artifactMeta.size_bytes) || "n/a"} detail="Generated file size" />
          <MetricTile label="Modified" value={formatArtifactDate(artifactMeta.last_modified)} detail="Run folder timestamp" />
        </div>
      ) : null}
      {!artifacts.isLoading && !artifacts.error && artifactMeta ? (
        <Card className="overflow-hidden">
          <div className="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
            <div className="min-w-0">
              <div className="font-semibold">Artifact context</div>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                Keep this preview tied to the generated run folder. Use the adjacent CSVs when validating row-level output against matching evidence.
              </p>
              <div className="mt-4 grid gap-2 text-sm">
                <div className="font-mono text-[11px] uppercase text-muted-foreground">Generated artifact path</div>
                <div className="csv-mono min-w-0 break-words rounded-md border border-border bg-background p-3 text-xs [overflow-wrap:anywhere]">
                  {artifactMeta.path}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Open current artifact folder"
                  onClick={() => reveal(artifactMeta.path, "artifact folder")}
                >
                  <FolderOpen className="h-4 w-4" />
                  Open artifact folder
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Copy current artifact path"
                  onClick={() => copyPath(artifactMeta.path, "artifact path")}
                >
                  <ClipboardCopy className="h-4 w-4" />
                  Copy artifact path
                </Button>
              </div>
            </div>
            <div className="min-w-0 rounded-lg border border-border bg-background">
              <div className="flex items-start justify-between gap-3 p-4">
                <div>
                  <div className="font-semibold">Adjacent CSV previews</div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">Jump to another generated table without returning to overview.</p>
                </div>
                <Badge tone="neutral">{csvArtifacts.length.toLocaleString()} CSV</Badge>
              </div>
              {siblingArtifacts.length ? (
                siblingArtifacts.map((artifact) => <ArtifactSiblingLink key={artifact.path} runId={runId} artifact={artifact} />)
              ) : (
                <div className="border-t border-border px-4 py-3 text-sm text-muted-foreground">No other CSV artifacts were listed for this run.</div>
              )}
            </div>
          </div>
        </Card>
      ) : null}
      {!artifacts.isLoading && !artifacts.error && !artifactMeta ? (
        <StatusPanel title="Inventory metadata not found" tone="amber">
          No run inventory entry matched {displayName}. The CSV preview below is still read from the generated artifact rows endpoint.
        </StatusPanel>
      ) : null}
      <ArtifactTable
        runId={runId}
        artifactName={artifactName}
        filePath={artifactMeta?.path}
        title={displayName}
        showFileActions={false}
      />
    </div>
  );
}
