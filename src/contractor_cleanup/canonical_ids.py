"""Assign stable canonical IDs from a registry and cluster fingerprints.

Stable public IDs cannot be derived safely from run order or current cluster
membership alone. This module treats `canonical_id` as managed state: existing
IDs come from a registry, while new clusters receive proposed IDs that a
maintainer can approve and add to that registry.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import re
from pathlib import Path
from typing import Any

import pandas as pd


REGISTRY_COLUMNS = [
    "canonical_id",
    "anchor_doe_unique_number",
    "member_doe_unique_numbers",
    "cluster_fingerprint",
    "status",
    "replacement_canonical_id",
    "notes",
]

ASSIGNMENT_COLUMNS = [
    "canonical_id",
    "cluster_fingerprint",
    "anchor_doe_unique_number",
    "canonical_assignment_status",
    "prior_canonical_ids",
    "assignment_reason",
]


@dataclass(frozen=True)
class CanonicalAssignmentResult:
    cluster_summary: pd.DataFrame
    source_to_canonical: pd.DataFrame
    registry_proposals: pd.DataFrame
    warnings: list[str]


def cluster_fingerprint(member_doe_unique_numbers: list[Any]) -> str:
    """Hash sorted source DOE IDs so a cluster can be compared across runs."""
    members = sorted({str(value).strip() for value in member_doe_unique_numbers if str(value).strip()})
    joined = "\n".join(members)
    return "sha256:" + hashlib.sha256(joined.encode("utf-8")).hexdigest()[:16]


def _split_members(value: Any) -> list[str]:
    text = "" if value is None or pd.isna(value) else str(value)
    return [part.strip() for part in text.split("|") if part.strip()]


def _id_number(canonical_id: str) -> int | None:
    match = re.search(r"_(\d+)$", str(canonical_id))
    return int(match.group(1)) if match else None


def _next_id(prefix: str, existing_ids: set[str], offset: int) -> str:
    existing_numbers = [
        number
        for number in (_id_number(value) for value in existing_ids)
        if number is not None
    ]
    next_number = (max(existing_numbers) if existing_numbers else 0) + offset
    return f"{prefix}_{next_number:06d}"


def _id_sort_key(canonical_id: str) -> tuple[int, str]:
    number = _id_number(canonical_id)
    return (number if number is not None else 10**12, canonical_id)


def _proposal_status(assignment_status: str) -> str:
    if assignment_status in {"review_merge_existing_ids", "review_split_existing_id"}:
        return "needs_review"
    return "proposed"


def _dedupe_registry_proposals(rows: list[dict[str, str]]) -> pd.DataFrame:
    by_id: dict[str, dict[str, str]] = {}
    rank = {"active": 0, "proposed": 1, "needs_review": 2}
    for row in rows:
        canonical_id = str(row.get("canonical_id", "")).strip()
        if not canonical_id:
            continue
        existing = by_id.get(canonical_id)
        if existing is None:
            by_id[canonical_id] = dict(row)
            continue
        members = sorted(set(_split_members(existing.get("member_doe_unique_numbers", ""))) | set(_split_members(row.get("member_doe_unique_numbers", ""))))
        notes = [item for item in [existing.get("notes", ""), row.get("notes", "")] if item]
        existing["member_doe_unique_numbers"] = " | ".join(members)
        existing["notes"] = " | ".join(dict.fromkeys(notes))
        if rank.get(row.get("status", "proposed"), 1) > rank.get(existing.get("status", "proposed"), 1):
            existing["status"] = row["status"]
    return pd.DataFrame(list(by_id.values()), columns=REGISTRY_COLUMNS)


def load_canonical_registry(path: Path | None) -> pd.DataFrame:
    """Load an optional stable-ID registry, returning an empty registry if absent."""
    if path is None or not path.exists():
        return pd.DataFrame(columns=REGISTRY_COLUMNS)
    registry = pd.read_csv(path, dtype=str, keep_default_na=False)
    missing = [column for column in REGISTRY_COLUMNS if column not in registry.columns]
    if missing:
        raise ValueError(f"Canonical registry {path} is missing columns: {missing}")
    return registry[REGISTRY_COLUMNS].copy()


def assign_canonical_ids(
    cluster_summary: pd.DataFrame,
    source_to_canonical: pd.DataFrame,
    canonical_id_prefix: str,
    registry: pd.DataFrame | None = None,
) -> CanonicalAssignmentResult:
    """Assign durable IDs and create registry proposals for unregistered clusters."""
    registry = registry.copy() if registry is not None else pd.DataFrame(columns=REGISTRY_COLUMNS)
    active_registry = registry[registry.get("status", "active").fillna("active").eq("active")].copy()
    if not active_registry.empty:
        active_registry = active_registry.sort_values(
            ["canonical_id", "cluster_fingerprint", "anchor_doe_unique_number"],
            kind="mergesort",
        )

    member_to_ids: dict[str, set[str]] = {}
    fingerprint_to_id: dict[str, str] = {}
    canonical_anchor: dict[str, str] = {}
    warnings: list[str] = []
    existing_ids = {
        str(value).strip()
        for value in registry.get("canonical_id", pd.Series(dtype=str)).astype(str)
        if str(value).strip()
    }
    for _, row in active_registry.iterrows():
        canonical_id = str(row["canonical_id"]).strip()
        canonical_anchor[canonical_id] = str(row.get("anchor_doe_unique_number", "")).strip()
        fingerprint = str(row.get("cluster_fingerprint", "")).strip()
        if fingerprint:
            existing = fingerprint_to_id.get(fingerprint)
            if existing and existing != canonical_id:
                warnings.append(
                    "Active canonical registry has duplicate cluster_fingerprint "
                    f"{fingerprint}; using {existing} and ignoring {canonical_id}."
                )
            else:
                fingerprint_to_id[fingerprint] = canonical_id
        for member in _split_members(row.get("member_doe_unique_numbers", "")):
            member_to_ids.setdefault(member, set()).add(canonical_id)

    assignments: dict[str, dict[str, str]] = {}
    proposals: list[dict[str, str]] = []
    new_id_count = 0
    cluster_inputs: list[dict[str, Any]] = []

    for _, row in cluster_summary.iterrows():
        run_cluster_id = str(row["run_cluster_id"])
        members = _split_members(row.get("source_doe_unique_numbers", ""))
        anchor = sorted(members)[0] if members else ""
        fingerprint = cluster_fingerprint(members)
        prior_ids = sorted({prior for member in members for prior in member_to_ids.get(member, set())})
        cluster_inputs.append(
            {
                "run_cluster_id": run_cluster_id,
                "members": members,
                "anchor": anchor,
                "fingerprint": fingerprint,
                "prior_ids": prior_ids,
            }
        )

    prior_id_to_clusters: dict[str, list[dict[str, Any]]] = {}
    for item in cluster_inputs:
        for prior_id in item["prior_ids"]:
            prior_id_to_clusters.setdefault(prior_id, []).append(item)

    split_keeper: dict[str, str] = {}
    for prior_id, clusters in prior_id_to_clusters.items():
        if len(clusters) <= 1:
            continue
        anchor = canonical_anchor.get(prior_id, "")
        containing_anchor = [item for item in clusters if anchor and anchor in item["members"]]
        candidates = containing_anchor or clusters
        keeper = sorted(
            candidates,
            key=lambda item: (-len(item["members"]), item["anchor"], item["run_cluster_id"]),
        )[0]
        split_keeper[prior_id] = keeper["run_cluster_id"]

    for item in cluster_inputs:
        run_cluster_id = item["run_cluster_id"]
        members = item["members"]
        anchor = item["anchor"]
        fingerprint = item["fingerprint"]
        prior_ids = item["prior_ids"]

        if fingerprint in fingerprint_to_id:
            canonical_id = fingerprint_to_id[fingerprint]
            status = "existing_exact"
            reason = "cluster_fingerprint_found_in_registry"
        elif len(prior_ids) == 1:
            prior_id = prior_ids[0]
            if prior_id in split_keeper and split_keeper[prior_id] != run_cluster_id:
                new_id_count += 1
                canonical_id = _next_id(canonical_id_prefix, existing_ids, new_id_count)
                status = "review_split_existing_id"
                reason = "prior_canonical_id_appears_in_multiple_run_clusters"
                warnings.append(f"Run cluster {run_cluster_id} split from prior canonical ID {prior_id}")
            else:
                canonical_id = prior_id
                status = (
                    "review_split_existing_id"
                    if prior_id in split_keeper
                    else "existing_membership_changed"
                )
                reason = (
                    "prior_canonical_id_split_keeper_requires_review"
                    if prior_id in split_keeper
                    else "one_prior_canonical_id_found_for_cluster_members"
                )
        elif len(prior_ids) > 1:
            canonical_id = sorted(prior_ids, key=_id_sort_key)[0]
            status = "review_merge_existing_ids"
            reason = "multiple_prior_canonical_ids_found_for_cluster_members"
            warnings.append(
                f"Run cluster {run_cluster_id} combines prior canonical IDs: {' | '.join(prior_ids)}"
            )
        else:
            new_id_count += 1
            canonical_id = _next_id(canonical_id_prefix, existing_ids, new_id_count)
            status = "proposed_new"
            reason = "no_registry_match_found"

        assignments[run_cluster_id] = {
            "canonical_id": canonical_id,
            "cluster_fingerprint": fingerprint,
            "anchor_doe_unique_number": anchor,
            "canonical_assignment_status": status,
            "prior_canonical_ids": " | ".join(prior_ids),
            "assignment_reason": reason,
        }
        proposals.append(
            {
                "canonical_id": canonical_id,
                "anchor_doe_unique_number": anchor,
                "member_doe_unique_numbers": " | ".join(sorted(members)),
                "cluster_fingerprint": fingerprint,
                "status": _proposal_status(status),
                "replacement_canonical_id": "",
                "notes": f"Proposed by current run; assignment_status={status}",
            }
        )

    assigned_summary = cluster_summary.copy()
    for column in ASSIGNMENT_COLUMNS:
        assigned_summary[column] = assigned_summary["run_cluster_id"].map(
            lambda value, col=column: assignments[str(value)][col]
        )
    assigned_summary["requires_review"] = assigned_summary["requires_review"] | assigned_summary[
        "canonical_assignment_status"
    ].isin({"review_merge_existing_ids", "review_split_existing_id"})
    assigned_summary.loc[
        assigned_summary["canonical_assignment_status"].isin(
            {"review_merge_existing_ids", "review_split_existing_id"}
        ),
        "resolution_status",
    ] = "needs_review"

    assigned_source = source_to_canonical.copy()
    for column in ASSIGNMENT_COLUMNS:
        assigned_source[column] = assigned_source["run_cluster_id"].map(
            lambda value, col=column: assignments[str(value)][col]
        )
    status_by_run_cluster = assigned_summary.set_index("run_cluster_id")["resolution_status"].to_dict()
    requires_review_by_run_cluster = assigned_summary.set_index("run_cluster_id")["requires_review"].to_dict()
    assigned_source["resolution_status"] = assigned_source["run_cluster_id"].map(status_by_run_cluster)
    assigned_source["requires_review"] = assigned_source["run_cluster_id"].map(requires_review_by_run_cluster)

    return CanonicalAssignmentResult(
        cluster_summary=assigned_summary,
        source_to_canonical=assigned_source,
        registry_proposals=_dedupe_registry_proposals(proposals),
        warnings=warnings,
    )
