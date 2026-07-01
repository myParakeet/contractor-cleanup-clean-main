"""Create final unique contractor outputs from a completed run.

The main pipeline deliberately writes a draft clean file and keeps human review
decisions separate. This module is the explicit apply step: it reads one run
folder, applies approved Merge/Separate decisions from `review_decisions.csv`,
and writes a new publication-oriented CSV without mutating the draft artifacts.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

import pandas as pd

from contractor_cleanup.clustering import UnionFind
from contractor_cleanup.outputs import write_dataframe
from contractor_cleanup.survivor import build_clean_contractors
from contractor_cleanup.utils import clean_join


FINAL_CONTRACTORS_FILENAME = "final_unique_contractors.csv"
FINAL_SOURCE_MAP_FILENAME = "final_source_to_canonical.csv"
FINAL_REPORT_FILENAME = "finalization_report.md"
PUBLICATION_ACTIONS = {"merge", "separate"}
CLUSTER_REVIEW_ACTIONS = {"accept_cluster"}
BOOL_COLUMNS = {"phone_valid", "coord_valid"}
REVIEW_FIELD_OVERRIDE_COLUMNS = {
    "Name",
    "Category",
    "Full_Address",
    "Street_Number",
    "Street_Name",
    "Apartment",
    "City_Locality",
    "State_Province",
    "Postal_Code",
    "Country",
    "Phone",
    "Website",
    "Updated",
}
CLUSTER_REVIEW_DECISION_COLUMNS = [
    "run_cluster_id",
    "reviewer_action",
    "review_reasons",
    "reviewer_note",
    "reviewer_email",
    "decided_at_iso",
]


class FinalizationError(ValueError):
    """Raised when a run cannot be finalized without losing review intent."""


@dataclass(frozen=True)
class FinalizationResult:
    path: Path
    row_count: int
    source_row_count: int
    review_queue_count: int
    review_decision_count: int
    cluster_review_decision_count: int
    merge_decision_count: int
    separate_decision_count: int
    field_override_count: int
    source_map_path: Path
    report_path: Path
    warnings: list[str]

    def as_dict(self) -> dict[str, Any]:
        return {
            "path": str(self.path),
            "row_count": self.row_count,
            "source_row_count": self.source_row_count,
            "review_queue_count": self.review_queue_count,
            "review_decision_count": self.review_decision_count,
            "cluster_review_decision_count": self.cluster_review_decision_count,
            "merge_decision_count": self.merge_decision_count,
            "separate_decision_count": self.separate_decision_count,
            "field_override_count": self.field_override_count,
            "source_map_path": str(self.source_map_path),
            "report_path": str(self.report_path),
            "warnings": self.warnings,
        }


def edge_id(left: Any, right: Any) -> str:
    return f"{str(left).strip()}__{str(right).strip()}"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _read_csv(path: Path, *, required: bool = True) -> pd.DataFrame:
    if not path.exists():
        if required:
            raise FinalizationError(f"Required run artifact was not found: {path}")
        return pd.DataFrame()
    return pd.read_csv(path, dtype=str, keep_default_na=False)


def _coerce_normalized_types(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    for column in BOOL_COLUMNS & set(out.columns):
        out[column] = out[column].map(lambda value: str(value).strip().casefold() in {"true", "1", "yes"})
    return out


def _read_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        with path.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
    except json.JSONDecodeError as exc:
        raise FinalizationError(f"{path.name} is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise FinalizationError(f"{path.name} must contain a JSON object.")
    return payload


def _validate_columns(df: pd.DataFrame, path: Path, columns: set[str]) -> None:
    missing = sorted(columns - set(df.columns))
    if missing:
        raise FinalizationError(f"{path.name} is missing required columns: {missing}")


def _decision_map(decisions: pd.DataFrame) -> dict[str, dict[str, str]]:
    if decisions.empty:
        return {}
    _validate_columns(
        decisions,
        Path("review_decisions.csv"),
        {"unique_id_l", "unique_id_r", "reviewer_action"},
    )
    mapped: dict[str, dict[str, str]] = {}
    for _, row in decisions.iterrows():
        mapped[edge_id(row["unique_id_l"], row["unique_id_r"])] = {
            column: str(row.get(column, "")).strip()
            for column in decisions.columns
        }
    return mapped


def _parse_field_overrides(value: Any) -> dict[str, str]:
    text = str(value or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        raise FinalizationError(f"review_decisions.csv has invalid field_overrides_json: {exc.msg}") from exc
    if not isinstance(parsed, dict):
        raise FinalizationError("review_decisions.csv field_overrides_json must be a JSON object.")
    clean: dict[str, str] = {}
    for column, raw_value in parsed.items():
        column_name = str(column).strip()
        if column_name not in REVIEW_FIELD_OVERRIDE_COLUMNS:
            raise FinalizationError(f"review_decisions.csv has unknown field override column: {column_name}")
        text_value = str(raw_value or "").strip()
        if text_value:
            clean[column_name] = text_value
    return clean


def _apply_review_field_overrides(
    final_clean: pd.DataFrame,
    final_source: pd.DataFrame,
    decisions_by_edge: dict[str, dict[str, str]],
) -> tuple[pd.DataFrame, int]:
    out = final_clean.copy()
    out["review_field_override_count"] = 0
    out["review_field_overrides_json"] = ""
    if not decisions_by_edge:
        return out, 0
    _validate_columns(final_source, Path("final_source_to_canonical.csv"), {"unique_id", "canonical_id"})
    source_to_canonical = {
        str(row["unique_id"]).strip(): str(row["canonical_id"]).strip()
        for _, row in final_source.iterrows()
    }
    overrides_by_canonical: dict[str, dict[str, str]] = {}
    for current_edge, decision in decisions_by_edge.items():
        if decision.get("reviewer_action", "").casefold() != "merge":
            continue
        field_overrides = _parse_field_overrides(decision.get("field_overrides_json", ""))
        if not field_overrides:
            continue
        left = decision.get("unique_id_l", "").strip()
        right = decision.get("unique_id_r", "").strip()
        left_canonical = source_to_canonical.get(left, "")
        right_canonical = source_to_canonical.get(right, "")
        if not left_canonical or not right_canonical:
            raise FinalizationError(f"Review field override references unknown source IDs: {current_edge}")
        if left_canonical != right_canonical:
            raise FinalizationError(
                f"Review field override is attached to a pair that did not finalize into one row: {current_edge}"
            )
        cluster_overrides = overrides_by_canonical.setdefault(left_canonical, {})
        for column, value in field_overrides.items():
            existing = cluster_overrides.get(column)
            if existing is not None and existing != value:
                raise FinalizationError(
                    "Conflicting review field overrides target the same final row. "
                    f"Canonical ID {left_canonical}, column {column}."
                )
            cluster_overrides[column] = value

    total_overrides = 0
    if not overrides_by_canonical:
        return out, total_overrides
    if "canonical_id" not in out.columns:
        raise FinalizationError("Final clean output is missing canonical_id.")
    for canonical_id, field_overrides in overrides_by_canonical.items():
        row_mask = out["canonical_id"].astype(str) == canonical_id
        if not row_mask.any():
            raise FinalizationError(f"Review field override target was not found in final output: {canonical_id}")
        for column, value in field_overrides.items():
            if column not in out.columns:
                out[column] = ""
            out.loc[row_mask, column] = value
            total_overrides += 1
        out.loc[row_mask, "review_field_override_count"] = len(field_overrides)
        out.loc[row_mask, "review_field_overrides_json"] = json.dumps(
            field_overrides,
            sort_keys=True,
            ensure_ascii=False,
        )
    return out, total_overrides


def _review_rows(review_queue: pd.DataFrame) -> list[dict[str, str]]:
    if review_queue.empty:
        return []
    _validate_columns(review_queue, Path("review_queue.csv"), {"unique_id_l", "unique_id_r"})
    return [
        {column: str(row.get(column, "")).strip() for column in review_queue.columns}
        for _, row in review_queue.iterrows()
    ]


def _validate_review_completion(
    review_queue: pd.DataFrame,
    decisions: pd.DataFrame,
) -> tuple[dict[str, dict[str, str]], list[dict[str, str]]]:
    review_rows = _review_rows(review_queue)
    decisions_by_edge = _decision_map(decisions)
    review_edge_ids = {edge_id(row["unique_id_l"], row["unique_id_r"]) for row in review_rows}
    missing = [edge for edge in review_edge_ids if edge not in decisions_by_edge]
    non_publication = [
        edge
        for edge in review_edge_ids
        if edge in decisions_by_edge
        and decisions_by_edge[edge].get("reviewer_action", "").strip().casefold() not in PUBLICATION_ACTIONS
    ]
    unknown = sorted(set(decisions_by_edge) - review_edge_ids)
    if missing or non_publication or unknown:
        details = []
        if missing:
            details.append(f"{len(missing)} review pairs have no saved decision")
        if non_publication:
            details.append(f"{len(non_publication)} review pairs are deferred or need research")
        if unknown:
            details.append(f"{len(unknown)} saved decisions do not match review_queue.csv")
        examples = sorted(missing + non_publication + unknown)[:5]
        raise FinalizationError("; ".join(details) + f". Example edge IDs: {examples}")
    return decisions_by_edge, review_rows


def _cluster_review_decision_map(decisions: pd.DataFrame) -> dict[str, dict[str, str]]:
    if decisions.empty:
        return {}
    _validate_columns(
        decisions,
        Path("cluster_review_decisions.csv"),
        {"run_cluster_id", "reviewer_action", "reviewer_note", "reviewer_email"},
    )
    mapped: dict[str, dict[str, str]] = {}
    for _, row in decisions.iterrows():
        run_cluster_id = str(row.get("run_cluster_id", "")).strip()
        action = str(row.get("reviewer_action", "")).strip().casefold()
        note = str(row.get("reviewer_note", "")).strip()
        reviewer = str(row.get("reviewer_email", "")).strip()
        if not run_cluster_id:
            raise FinalizationError("cluster_review_decisions.csv has a blank run_cluster_id.")
        if action not in CLUSTER_REVIEW_ACTIONS:
            raise FinalizationError(
                "cluster_review_decisions.csv reviewer_action must be one of "
                f"{sorted(CLUSTER_REVIEW_ACTIONS)}."
            )
        if not reviewer:
            raise FinalizationError("cluster_review_decisions.csv reviewer_email is required.")
        if not note:
            raise FinalizationError("cluster_review_decisions.csv reviewer_note is required.")
        mapped[run_cluster_id] = {column: str(row.get(column, "")).strip() for column in decisions.columns}
    return mapped


def _truthy(value: Any) -> bool:
    return str(value or "").strip().casefold() in {"1", "true", "yes", "y"}


def _int_value(value: Any) -> int:
    try:
        return int(float(str(value or "0").strip() or "0"))
    except ValueError:
        return 0


def _cluster_review_reasons(row: pd.Series) -> list[str]:
    reasons: list[str] = []
    review_reasons = str(row.get("review_reasons", "")).strip()
    if review_reasons:
        reasons.append(review_reasons)
    if _int_value(row.get("auto_review_reason_count", 0)) > 0 and not review_reasons:
        reasons.append("auto_edge_review_reason")
    if _truthy(row.get("review_queue_truncated", "")) or _int_value(row.get("truncated_review_edge_count", 0)) > 0:
        reasons.append("review_queue_truncated")
    assignment_status = str(row.get("canonical_assignment_status", "")).strip()
    if assignment_status in {"review_merge_existing_ids", "review_split_existing_id"}:
        reasons.append(assignment_status)
    return _ordered_unique(reasons)


def _validate_no_unresolved_draft_cluster_review(
    cluster_summary: pd.DataFrame,
    cluster_review_decisions: pd.DataFrame,
) -> dict[str, dict[str, str]]:
    """Block finalization when draft cluster review intent is not in review_queue."""
    _validate_columns(cluster_summary, Path("cluster_summary.csv"), {"run_cluster_id", "requires_review"})
    decisions_by_cluster = _cluster_review_decision_map(cluster_review_decisions)
    known_clusters = {str(value).strip() for value in cluster_summary["run_cluster_id"]}
    unknown_decisions = sorted(set(decisions_by_cluster) - known_clusters)
    if unknown_decisions:
        raise FinalizationError(
            "cluster_review_decisions.csv references run_cluster_id values not present in cluster_summary.csv. "
            f"Examples: {unknown_decisions[:5]}"
        )
    unresolved: dict[str, str] = {}
    for _, row in cluster_summary.iterrows():
        if not _truthy(row.get("requires_review", "")):
            continue
        reasons = _cluster_review_reasons(row)
        if reasons:
            run_cluster_id = str(row.get("run_cluster_id", "")).strip()
            if run_cluster_id not in decisions_by_cluster:
                unresolved[run_cluster_id] = " | ".join(reasons)
    if unresolved:
        examples = [f"{cluster}: {reason}" for cluster, reason in sorted(unresolved.items())[:5]]
        raise FinalizationError(
            "Draft clusters still have unresolved cluster-level review reasons that are not "
            "resolved by cluster_review_decisions.csv. Resolve those clusters before finalization. "
            f"Examples: {examples}"
        )
    return decisions_by_cluster


def _validate_not_smoke_run(run_dir: Path) -> None:
    profile = _read_json(run_dir / "input_profile.json")
    if _truthy(profile.get("is_smoke", "")) or _int_value(profile.get("limit_rows", 0)) > 0:
        limit = profile.get("limit_rows", "")
        suffix = f" ({limit} rows)" if limit else ""
        raise FinalizationError(f"Smoke runs cannot be finalized for publication{suffix}. Run the full source CSV first.")


def save_cluster_review_decision(
    run_dir: Path,
    run_cluster_id: str,
    *,
    reviewer_email: str,
    note: str,
    decided_at: str | None = None,
) -> Path:
    """Write or replace an audited acknowledgement for one cluster-level review reason."""
    clean_cluster_id = str(run_cluster_id).strip()
    reviewer = str(reviewer_email or "").strip()
    clean_note = str(note or "").strip()
    if not clean_cluster_id:
        raise FinalizationError("run_cluster_id is required.")
    if not reviewer:
        raise FinalizationError("reviewer_email is required.")
    if not clean_note:
        raise FinalizationError("reviewer_note is required.")

    run_dir = run_dir.resolve()
    cluster_summary = _read_csv(run_dir / "cluster_summary.csv", required=True)
    _validate_columns(cluster_summary, run_dir / "cluster_summary.csv", {"run_cluster_id"})
    matches = cluster_summary[cluster_summary["run_cluster_id"].astype(str) == clean_cluster_id]
    if matches.empty:
        raise FinalizationError(f"Unknown run_cluster_id in cluster_summary.csv: {clean_cluster_id}")
    reasons = _cluster_review_reasons(matches.iloc[0])

    path = run_dir / "cluster_review_decisions.csv"
    current = _read_csv(path, required=False)
    if current.empty:
        current = pd.DataFrame(columns=CLUSTER_REVIEW_DECISION_COLUMNS)
    else:
        _validate_columns(current, path, {"run_cluster_id", "reviewer_action", "reviewer_note", "reviewer_email"})
        for column in CLUSTER_REVIEW_DECISION_COLUMNS:
            if column not in current.columns:
                current[column] = ""
        current = current[CLUSTER_REVIEW_DECISION_COLUMNS].copy()
        current = current[current["run_cluster_id"].astype(str) != clean_cluster_id]

    row = {
        "run_cluster_id": clean_cluster_id,
        "reviewer_action": "accept_cluster",
        "review_reasons": " | ".join(reasons),
        "reviewer_note": clean_note,
        "reviewer_email": reviewer,
        "decided_at_iso": decided_at or _utc_now_iso(),
    }
    out = pd.concat([current, pd.DataFrame([row])], ignore_index=True)
    out = out.sort_values("run_cluster_id", kind="mergesort")
    write_dataframe(path, out[CLUSTER_REVIEW_DECISION_COLUMNS])
    return path


def _ordered_unique(values: list[Any]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        text = str(value).strip()
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return out


def _first_canonical_id(members: list[str], original_source: pd.DataFrame, fallback: str) -> str:
    if original_source.empty or "unique_id" not in original_source.columns or "canonical_id" not in original_source.columns:
        return fallback
    source = original_source.drop_duplicates("unique_id").set_index("unique_id", drop=False)
    candidates = [
        str(source.loc[member, "canonical_id"]).strip()
        for member in members
        if member in source.index and str(source.loc[member, "canonical_id"]).strip()
    ]
    return _ordered_unique(candidates)[0] if candidates else fallback


def _merged_from_canonical_ids(members: list[str], original_source: pd.DataFrame) -> str:
    if original_source.empty or "unique_id" not in original_source.columns or "canonical_id" not in original_source.columns:
        return ""
    source = original_source.drop_duplicates("unique_id").set_index("unique_id", drop=False)
    return clean_join(
        [
            str(source.loc[member, "canonical_id"]).strip()
            for member in members
            if member in source.index and str(source.loc[member, "canonical_id"]).strip()
        ]
    )


def _build_final_clusters(
    normalized: pd.DataFrame,
    match_edges: pd.DataFrame,
    review_rows: list[dict[str, str]],
    decisions_by_edge: dict[str, dict[str, str]],
    original_source_to_canonical: pd.DataFrame,
) -> tuple[pd.DataFrame, pd.DataFrame, list[str]]:
    ids = normalized["unique_id"].astype(str).tolist()
    known_ids = set(ids)
    uf = UnionFind(ids)
    warnings: list[str] = []

    if not match_edges.empty:
        _validate_columns(match_edges, Path("match_edges.csv"), {"unique_id_l", "unique_id_r", "decision"})
        auto_edges = match_edges[match_edges["decision"].astype(str) == "auto_duplicate"]
        for _, edge in auto_edges.iterrows():
            left = str(edge["unique_id_l"]).strip()
            right = str(edge["unique_id_r"]).strip()
            if left in known_ids and right in known_ids:
                uf.union(left, right)
            else:
                warnings.append(f"Skipped auto edge with unknown source IDs: {edge_id(left, right)}")

    merge_edges: list[tuple[str, str]] = []
    separate_edges: list[tuple[str, str]] = []
    for row in review_rows:
        left = row["unique_id_l"]
        right = row["unique_id_r"]
        action = decisions_by_edge[edge_id(left, right)]["reviewer_action"].casefold()
        if left not in known_ids or right not in known_ids:
            raise FinalizationError(f"Review decision references unknown source IDs: {edge_id(left, right)}")
        if action == "merge":
            merge_edges.append((left, right))
            uf.union(left, right)
        elif action == "separate":
            separate_edges.append((left, right))

    conflicts = [edge_id(left, right) for left, right in separate_edges if uf.find(left) == uf.find(right)]
    if conflicts:
        raise FinalizationError(
            "Separate decisions conflict with automatic or reviewer-approved merge chains. "
            f"Example edge IDs: {conflicts[:5]}"
        )

    root_by_id = {unique_id: uf.find(unique_id) for unique_id in ids}
    roots = sorted(set(root_by_id.values()), key=lambda root: ids.index(root))
    members_by_root = {
        root: [unique_id for unique_id in ids if root_by_id[unique_id] == root]
        for root in roots
    }
    root_to_final_cluster = {
        root: f"FINAL_CLUSTER_{index:06d}" for index, root in enumerate(roots, start=1)
    }
    root_to_canonical: dict[str, str] = {}
    used_canonical_ids: set[str] = set()
    for index, root in enumerate(roots, start=1):
        candidate = _first_canonical_id(
            members_by_root[root],
            original_source_to_canonical,
            fallback=f"FINAL_LOC_{index:06d}",
        )
        if candidate in used_canonical_ids:
            raise FinalizationError(f"Final clusters would reuse canonical_id {candidate}; inspect source_to_canonical.csv.")
        used_canonical_ids.add(candidate)
        root_to_canonical[root] = candidate

    source = normalized[["unique_id", "source_record_id", "source_row_number", "DOE Unique Number", "Name"]].copy()
    if not original_source_to_canonical.empty and {"unique_id", "canonical_id"}.issubset(original_source_to_canonical.columns):
        original_lookup = original_source_to_canonical.drop_duplicates("unique_id").set_index("unique_id")
        source["draft_canonical_id"] = source["unique_id"].map(original_lookup["canonical_id"].to_dict()).fillna("")
    if not original_source_to_canonical.empty and {"unique_id", "run_cluster_id"}.issubset(original_source_to_canonical.columns):
        original_lookup = original_source_to_canonical.drop_duplicates("unique_id").set_index("unique_id")
        source["draft_run_cluster_id"] = source["unique_id"].map(original_lookup["run_cluster_id"].to_dict()).fillna("")
    source["cluster_root"] = source["unique_id"].map(root_by_id)
    source["run_cluster_id"] = source["cluster_root"].map(root_to_final_cluster)
    source["canonical_id"] = source["cluster_root"].map(root_to_canonical)
    source["cluster_size"] = source["cluster_root"].map(lambda root: len(members_by_root[str(root)]))
    source["resolution_status"] = source["cluster_size"].map(lambda size: "final_merged" if int(size) > 1 else "final_unique")
    source["has_review_candidate"] = False
    source["requires_review"] = False

    review_merge_count_by_root: Counter[str] = Counter()
    for left, right in merge_edges:
        review_merge_count_by_root[uf.find(left)] += 1

    cluster_rows = []
    for root in roots:
        members = members_by_root[root]
        source_group = source[source["unique_id"].astype(str).isin(members)]
        cluster_size = len(members)
        cluster_rows.append(
            {
                "run_cluster_id": root_to_final_cluster[root],
                "cluster_root": root,
                "cluster_size": cluster_size,
                "resolution_status": "final_merged" if cluster_size > 1 else "final_unique",
                "has_review_candidate": False,
                "requires_review": False,
                "review_edge_count": 0,
                "auto_review_reason_count": 0,
                "review_reasons": "",
                "source_doe_unique_numbers": clean_join(source_group["DOE Unique Number"].tolist()),
                "source_row_numbers": clean_join(source_group["source_row_number"].tolist()),
                "canonical_id": root_to_canonical[root],
                "merged_from_canonical_ids": _merged_from_canonical_ids(members, original_source_to_canonical),
                "review_merge_edge_count": review_merge_count_by_root[root],
            }
        )
    return source, pd.DataFrame(cluster_rows), warnings


def _write_report(
    path: Path,
    *,
    run_dir: Path,
    result_path: Path,
    source_map_path: Path,
    normalized_count: int,
    final_count: int,
    review_queue_count: int,
    action_counts: Counter[str],
    cluster_review_decision_count: int,
    field_override_count: int,
    finalized_at: str,
    warnings: list[str],
) -> None:
    lines = [
        "# Finalization Report",
        "",
        "This report describes the explicit review-decision apply step for one completed run.",
        "",
        "## Inputs",
        "",
        f"- Run folder: `{run_dir}`",
        "- Draft source rows: `normalized_input.csv`",
        "- Automatic match evidence: `match_edges.csv`",
        "- Human review decisions: `review_decisions.csv`",
        "- Cluster-level review acknowledgements: `cluster_review_decisions.csv`",
        "",
        "## Outputs",
        "",
        f"- Final unique contractors CSV: `{result_path.name}`",
        f"- Final source map CSV: `{source_map_path.name}`",
        f"- Finalized at: `{finalized_at}`",
        "",
        "## Counts",
        "",
        "| Metric | Value |",
        "| --- | ---: |",
        f"| source rows | {normalized_count} |",
        f"| final unique contractor rows | {final_count} |",
        f"| review_queue rows checked | {review_queue_count} |",
        f"| merge decisions applied | {action_counts.get('merge', 0)} |",
        f"| separate decisions honored | {action_counts.get('separate', 0)} |",
        f"| cluster review acknowledgements checked | {cluster_review_decision_count} |",
        f"| review field overrides applied | {field_override_count} |",
        "",
        "## Validation",
        "",
        "- Every review_queue row had a saved Merge or Separate decision.",
        "- Any cluster-level review reason in cluster_summary.csv had an audited accept_cluster acknowledgement.",
        "- Separate decisions were checked against automatic and reviewer-approved merge chains.",
        "- Field-level Merge overrides were parsed from review_decisions.csv and applied to the final output.",
        "- The original draft clean output was not modified.",
    ]
    if warnings:
        lines.extend(["", "## Warnings", ""])
        lines.extend(f"- {warning}" for warning in warnings)
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def finalize_run(
    run_dir: Path,
    *,
    output_path: Path | None = None,
    survivor_config: dict[str, Any] | None = None,
    finalized_at: str | None = None,
) -> FinalizationResult:
    """Apply saved review decisions and write final unique contractor outputs."""
    run_dir = run_dir.resolve()
    normalized = _coerce_normalized_types(_read_csv(run_dir / "normalized_input.csv"))
    _validate_columns(
        normalized,
        run_dir / "normalized_input.csv",
        {"unique_id", "source_record_id", "source_row_number", "DOE Unique Number", "Name"},
    )
    match_edges = _read_csv(run_dir / "match_edges.csv", required=False)
    review_queue = _read_csv(run_dir / "review_queue.csv", required=False)
    decisions = _read_csv(run_dir / "review_decisions.csv", required=False)
    original_source = _read_csv(run_dir / "source_to_canonical.csv", required=False)
    original_cluster_summary = _read_csv(run_dir / "cluster_summary.csv", required=True)
    cluster_review_decisions = _read_csv(run_dir / "cluster_review_decisions.csv", required=False)
    if original_cluster_summary.empty and not normalized.empty:
        raise FinalizationError("cluster_summary.csv is empty; finalization requires draft cluster review state.")

    _validate_not_smoke_run(run_dir)
    decisions_by_edge, review_rows = _validate_review_completion(review_queue, decisions)
    cluster_decisions_by_id = _validate_no_unresolved_draft_cluster_review(
        original_cluster_summary,
        cluster_review_decisions,
    )
    final_source, final_cluster_summary, warnings = _build_final_clusters(
        normalized,
        match_edges,
        review_rows,
        decisions_by_edge,
        original_source,
    )
    final_clean = build_clean_contractors(
        normalized,
        final_source,
        final_cluster_summary,
        survivor_config=survivor_config,
    )
    metadata = final_cluster_summary[
        ["canonical_id", "merged_from_canonical_ids", "review_merge_edge_count"]
    ].copy()
    final_clean = final_clean.merge(metadata, on="canonical_id", how="left")
    final_clean, field_override_count = _apply_review_field_overrides(final_clean, final_source, decisions_by_edge)
    finalized_at = finalized_at or _utc_now_iso()
    final_clean["finalized_at_iso"] = finalized_at

    output_path = (output_path or run_dir / FINAL_CONTRACTORS_FILENAME).resolve()
    source_map_path = run_dir / FINAL_SOURCE_MAP_FILENAME
    report_path = run_dir / FINAL_REPORT_FILENAME
    write_dataframe(output_path, final_clean)
    write_dataframe(source_map_path, final_source)

    action_counts = Counter(
        decision.get("reviewer_action", "").casefold()
        for decision in decisions_by_edge.values()
        if decision.get("reviewer_action")
    )
    _write_report(
        report_path,
        run_dir=run_dir,
        result_path=output_path,
        source_map_path=source_map_path,
        normalized_count=len(normalized),
        final_count=len(final_clean),
        review_queue_count=len(review_rows),
        action_counts=action_counts,
        cluster_review_decision_count=len(cluster_decisions_by_id),
        field_override_count=field_override_count,
        finalized_at=finalized_at,
        warnings=warnings,
    )
    return FinalizationResult(
        path=output_path,
        row_count=len(final_clean),
        source_row_count=len(normalized),
        review_queue_count=len(review_rows),
        review_decision_count=len(decisions_by_edge),
        cluster_review_decision_count=len(cluster_decisions_by_id),
        merge_decision_count=action_counts.get("merge", 0),
        separate_decision_count=action_counts.get("separate", 0),
        field_override_count=field_override_count,
        source_map_path=source_map_path,
        report_path=report_path,
        warnings=warnings,
    )
