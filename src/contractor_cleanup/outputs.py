"""Write audit, review, and publication artifacts for each pipeline run."""

from __future__ import annotations

import re
from pathlib import Path

import pandas as pd

from contractor_cleanup.utils import write_json

# Spreadsheet programs may execute cells that start with these characters as
# formulas. We prefix risky text with an apostrophe when writing CSVs so review
# files are safer to open in Excel.
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
NUMERIC_TEXT_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?$")


def _sanitize_csv_cell(value: object) -> object:
    """Prevent formula-like text from being interpreted as spreadsheet code."""
    if value is None or pd.isna(value):
        return value
    text = str(value)
    if text.startswith(FORMULA_PREFIXES):
        if text[:1] in {"+", "-"} and NUMERIC_TEXT_RE.fullmatch(text):
            return value
        return "'" + text
    return value


def write_dataframe(path: Path, df: pd.DataFrame) -> None:
    """Write a CSV with formula-safety applied to text columns."""
    path.parent.mkdir(parents=True, exist_ok=True)
    safe_df = df.copy()
    for column in safe_df.columns:
        if pd.api.types.is_object_dtype(safe_df[column]) or pd.api.types.is_string_dtype(safe_df[column]):
            safe_df[column] = safe_df[column].map(_sanitize_csv_cell)
    safe_df.to_csv(path, index=False, encoding="utf-8", lineterminator="\n")


def write_run_readme(run_dir: Path) -> None:
    """Create the small README placed inside every run folder."""
    text = "\n".join(
        [
            "DOE Contractor Cleanup Run",
            "",
            "Open clean_contractors.csv first for the draft canonical contractor records.",
            "Open review_queue.csv for pairs that require human review before merging.",
            "Open validation_report.md for the exact command, row counts, warnings, and seed-example checks.",
            "canonical_id_registry_proposals.csv lists stable-ID registry updates proposed by this run.",
            "Files named normalized_input, match_edges, source_to_canonical, and cluster_summary are audit artifacts.",
            "splink_model_diagnostics/ contains technical Splink debugging files and is not a publication folder.",
            "",
        ]
    )
    with (run_dir / "README.txt").open("w", encoding="utf-8") as handle:
        handle.write(text)


def write_standard_outputs(
    run_dir: Path,
    normalized: pd.DataFrame,
    match_edges: pd.DataFrame,
    clean_contractors: pd.DataFrame,
    source_to_canonical: pd.DataFrame,
    cluster_summary: pd.DataFrame,
    review_queue: pd.DataFrame,
    candidate_counts: pd.DataFrame,
    known_example_results: pd.DataFrame,
    canonical_registry_proposals: pd.DataFrame,
    profile: dict[str, object],
) -> None:
    """Write every standard output file for a pipeline run."""
    write_dataframe(run_dir / "normalized_input.csv", normalized)
    normalized.to_parquet(run_dir / "normalized_input.parquet", index=False)
    write_dataframe(run_dir / "match_edges.csv", match_edges)
    write_dataframe(run_dir / "clean_contractors.csv", clean_contractors)
    write_dataframe(run_dir / "source_to_canonical.csv", source_to_canonical)
    write_dataframe(run_dir / "cluster_summary.csv", cluster_summary)
    write_dataframe(run_dir / "review_queue.csv", review_queue)
    write_dataframe(run_dir / "candidate_counts_by_blocking_rule.csv", candidate_counts)
    write_dataframe(run_dir / "known_example_validation.csv", known_example_results)
    write_dataframe(run_dir / "canonical_id_registry_proposals.csv", canonical_registry_proposals)
    write_json(run_dir / "input_profile.json", profile)
    write_run_readme(run_dir)
