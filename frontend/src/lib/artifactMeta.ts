import type { RunArtifact } from "./api";

export function formatBytes(value: number | null) {
  if (value === null) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

const artifactDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit"
});

export function formatArtifactDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return artifactDateFormatter.format(date);
}

export function artifactTone(kind: string) {
  if (kind === "csv") return "green" as const;
  if (kind === "markdown" || kind === "md") return "neutral" as const;
  return "gray" as const;
}

export type ArtifactLaneKey = "handoff" | "review" | "audit" | "configuration" | "diagnostics" | "other";
export type ArtifactFilter = ArtifactLaneKey | "all";
export type ArtifactLaneMeta = {
  key: ArtifactLaneKey;
  label: string;
  description: string;
  tone: "green" | "amber" | "gray" | "neutral";
};

export const artifactLanes: ArtifactLaneMeta[] = [
  {
    key: "handoff",
    label: "Handoff",
    description: "Draft, final, and registry files used outside this run.",
    tone: "green"
  },
  {
    key: "review",
    label: "Review",
    description: "Human-review queue and saved decisions.",
    tone: "amber"
  },
  {
    key: "audit",
    label: "Audit",
    description: "Traceability, normalized rows, clusters, and scores.",
    tone: "neutral"
  },
  {
    key: "configuration",
    label: "Config",
    description: "Matching, survivor, examples, and registry inputs.",
    tone: "gray"
  },
  {
    key: "diagnostics",
    label: "Diagnostics",
    description: "Validation reports, logs, and model diagnostics.",
    tone: "gray"
  },
  {
    key: "other",
    label: "Other",
    description: "Additional files written by the run.",
    tone: "gray"
  }
];

export function artifactLaneFor(artifact: Pick<RunArtifact, "name" | "kind">): ArtifactLaneKey {
  const name = artifact.name.toLowerCase();
  if (
    name === "clean_contractors.csv" ||
    name === "final_unique_contractors.csv" ||
    name === "final_source_to_canonical.csv" ||
    name === "canonical_id_registry_proposals.csv"
  ) {
    return "handoff";
  }
  if (name === "review_queue.csv" || name === "review_decisions.csv") return "review";
  if (
    name === "normalized_input.csv" ||
    name === "normalized_input.parquet" ||
    name === "match_edges.csv" ||
    name === "source_to_canonical.csv" ||
    name === "cluster_summary.csv" ||
    name === "candidate_counts_by_blocking_rule.csv" ||
    name === "known_example_validation.csv" ||
    name === "input_profile.json"
  ) {
    return "audit";
  }
  if (
    name.endsWith(".yml") ||
    name.endsWith(".yaml") ||
    name === "splink_settings_resolved.json" ||
    name === "canonical_id_registry.csv"
  ) {
    return "configuration";
  }
  if (name === "run.log" || name.endsWith("_report.md") || name === "validation_report.md" || artifact.kind === "directory") {
    return "diagnostics";
  }
  return "other";
}

export function artifactLaneMeta(key: ArtifactLaneKey) {
  return artifactLanes.find((lane) => lane.key === key) || artifactLanes[artifactLanes.length - 1];
}
