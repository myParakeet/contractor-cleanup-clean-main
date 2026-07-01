"""Create run-specific validation reports with exact exercised workflows.

Validation reports must be precise about what was actually run. They are not a
promise that thresholds are final; they are a reproducible receipt for one run.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd

from contractor_cleanup.ingest import InputMetadata
from contractor_cleanup.paths import project_display_path
from contractor_cleanup.utils import package_versions, source_revision


def _table_counts(title: str, rows: dict[str, Any]) -> list[str]:
    """Format a small metric dictionary as a Markdown table."""
    lines = [f"## {title}", "", "| Metric | Value |", "| --- | ---: |"]
    for key, value in rows.items():
        lines.append(f"| {key} | {value} |")
    lines.append("")
    return lines


def _markdown_dataframe(df: pd.DataFrame) -> str:
    """Render a DataFrame as simple Markdown for the run report."""
    if df.empty:
        return ""
    columns = list(df.columns)
    lines = [
        "| " + " | ".join(columns) + " |",
        "| " + " | ".join("---" for _ in columns) + " |",
    ]
    for _, row in df.iterrows():
        values = [str(row[column]).replace("\n", " ").replace("|", "\\|") for column in columns]
        lines.append("| " + " | ".join(values) + " |")
    return "\n".join(lines)


def _safe_code_block_text(value: str) -> str:
    """Prevent a command containing ``` from breaking the Markdown report."""
    return value.replace("```", "` ` `")


def _series(df: pd.DataFrame, column: str, dtype: object = object) -> pd.Series:
    if column in df.columns:
        return df[column]
    return pd.Series(dtype=dtype)


def write_validation_report(
    run_dir: Path,
    command: str,
    metadata: InputMetadata,
    normalized: pd.DataFrame,
    match_edges: pd.DataFrame,
    clean_contractors: pd.DataFrame,
    source_to_canonical: pd.DataFrame,
    cluster_summary: pd.DataFrame,
    review_queue: pd.DataFrame,
    candidate_counts: pd.DataFrame,
    canonical_registry_proposals: pd.DataFrame | None = None,
    known_examples: pd.DataFrame | None = None,
    splink_config: dict[str, Any] | None = None,
    canonical_registry_path: Path | None = None,
    warnings: list[str] | None = None,
    training_steps_attempted: int = 0,
    training_steps_succeeded: int = 0,
) -> None:
    """Write counts, warnings, examples, and dependency versions for one run."""
    warnings = warnings or []
    known_examples = known_examples if known_examples is not None else pd.DataFrame()
    splink_config = splink_config or {}
    training_config = splink_config.get("training", {})
    runtime_config = splink_config.get("runtime", {})
    versions = package_versions()
    revision = source_revision()
    lines: list[str] = [
        "# Validation Report",
        "",
        "This report describes only the workflow exercised in this run. It does",
        "not claim that thresholds are final or that all future data has been",
        "validated.",
        "",
        "## Command",
        "",
        "```powershell",
        _safe_code_block_text(command),
        "```",
        "",
        "## Input",
        "",
        f"- Source file: `{metadata.source_file}`",
        f"- Encoding used: `{metadata.encoding}`",
        f"- SHA256: `{metadata.input_file_sha256}`",
        f"- Source rows: {metadata.row_count}",
        "",
    ]
    lines.extend(
        _table_counts(
            "Output Counts",
                {
                    "normalized_input rows": len(normalized),
                    "match_edges rows": len(match_edges),
                    "auto_duplicate edges": int((_series(match_edges, "decision") == "auto_duplicate").sum()),
                    "review edges": len(review_queue),
                    "clean_contractors rows": len(clean_contractors),
                    "source_to_canonical rows": len(source_to_canonical),
                    "cluster_summary rows": len(cluster_summary),
                    "clusters with review candidates": int(_series(cluster_summary, "has_review_candidate", bool).sum()),
                    "clusters requiring review": int(_series(cluster_summary, "requires_review", bool).sum()),
                },
            )
        )

    lines.extend(
        _table_counts(
            "Splink Training",
            {
                "training steps attempted": training_steps_attempted,
                "training steps succeeded": training_steps_succeeded,
            },
        )
    )
    lines.extend(
        _table_counts(
            "Splink Reproducibility",
            {
                "git_commit": revision["git_commit"],
                "git_dirty": revision["git_dirty"],
                "splink version": versions.get("splink", ""),
                "duckdb version": versions.get("duckdb", ""),
                "u_sampling_seed": training_config.get("random_seed", 42),
                "em_convergence": training_config.get("em_convergence", 0.0001),
                "max_iterations": training_config.get("max_iterations", 25),
                "duckdb_threads": runtime_config.get("duckdb_threads", 1),
            },
        )
    )

    lines.append("## Blocking Rule Candidate Counts")
    lines.append("")
    if candidate_counts.empty:
        lines.append("No candidate counts were produced.")
    else:
        lines.append(_markdown_dataframe(candidate_counts))
    lines.append("")

    canonical_registry_proposals = (
        canonical_registry_proposals
        if canonical_registry_proposals is not None
        else pd.DataFrame()
    )
    lines.extend(
        _table_counts(
            "Canonical ID Assignment",
            {
                "registry path": project_display_path(canonical_registry_path) if canonical_registry_path else "",
                "registry proposal rows": len(canonical_registry_proposals),
                "proposed new IDs": int(
                    (_series(canonical_registry_proposals, "notes").astype(str).str.contains("proposed_new")).sum()
                )
                if not canonical_registry_proposals.empty
                else 0,
            },
        )
    )

    lines.append("## Seed Example Validation")
    lines.append("")
    if known_examples.empty:
        lines.append("No known examples were configured.")
    else:
        lines.append(_markdown_dataframe(known_examples))
    lines.append("")

    lines.append("## Warnings and Limitations")
    lines.append("")
    if warnings:
        for warning in warnings:
            lines.append(f"- {warning}")
    else:
        lines.append("- No runtime warnings were recorded by the pipeline.")
    lines.extend(
        [
            "- Coordinates were parsed and quality-flagged but geocoding was not performed.",
            "- Human-review rows are not automatically merged into canonical clusters.",
            "- Thresholds are starting values and should be tuned on the full dataset.",
            "",
            "## Dependency Versions",
            "",
            "| Package | Version |",
            "| --- | --- |",
        ]
    )
    for package, version in versions.items():
        lines.append(f"| {package} | {version} |")
    lines.append("")

    with (run_dir / "validation_report.md").open("w", encoding="utf-8") as handle:
        handle.write("\n".join(lines))
