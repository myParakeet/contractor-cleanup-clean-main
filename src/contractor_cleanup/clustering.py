"""Build canonical clusters from automatic duplicate match edges.

Only pairs labeled `auto_duplicate` are collapsed into clusters. Pairs labeled
`review` are carried into the review queue and can mark related clusters as not
ready for publication.
"""

from __future__ import annotations

from dataclasses import dataclass

import pandas as pd

from contractor_cleanup.canonical_ids import assign_canonical_ids


@dataclass
class ClusterOutputs:
    source_to_canonical: pd.DataFrame
    cluster_summary: pd.DataFrame
    review_queue: pd.DataFrame
    canonical_registry_proposals: pd.DataFrame
    warnings: list[str]


class UnionFind:
    """Small data structure for joining duplicate chains into one cluster.

    Example: if A matches B and B matches C, UnionFind puts A, B, and C in the
    same cluster even if A and C were never directly scored as a pair.
    """
    def __init__(self, values: list[str]) -> None:
        self.parent = {value: value for value in values}
        self.order = {value: index for index, value in enumerate(values)}

    def find(self, value: str) -> str:
        root = value
        while self.parent[root] != root:
            root = self.parent[root]
        while self.parent[value] != value:
            parent = self.parent[value]
            self.parent[value] = root
            value = parent
        return root

    def union(self, left: str, right: str) -> None:
        root_left = self.find(left)
        root_right = self.find(right)
        if root_left == root_right:
            return
        keeper, other = sorted(
            [root_left, root_right],
            key=lambda value: self.order[value],
        )
        self.parent[other] = keeper


def _bool_series(df: pd.DataFrame, column: str) -> pd.Series:
    if column not in df.columns:
        return pd.Series([False] * len(df), index=df.index)
    return df[column].fillna(False).map(lambda value: str(value).casefold() in {"true", "1", "yes"})


def _number_series(df: pd.DataFrame, column: str, default: float = 0.0) -> pd.Series:
    if column not in df.columns:
        return pd.Series([default] * len(df), index=df.index)
    return pd.to_numeric(df[column], errors="coerce").fillna(default)


def _nonblank_values(group: pd.DataFrame, column: str) -> set[str]:
    if column not in group.columns:
        return set()
    return {
        str(value).strip().casefold()
        for value in group[column].fillna("")
        if str(value).strip()
    }


def _auto_edge_review_reasons(auto_edges: pd.DataFrame) -> pd.Series:
    """Flag auto edges that technically merged but still deserve cluster review."""
    if auto_edges.empty:
        return pd.Series(dtype=object)

    name_similarity = _number_series(auto_edges, "name_similarity")
    address_similarity = _number_series(auto_edges, "address_similarity", default=100.0)
    same_full_address = _bool_series(auto_edges, "same_full_address")
    same_street_zip = _bool_series(auto_edges, "same_street_zip")
    same_phone = _bool_series(auto_edges, "same_phone")
    same_domain_zip = _bool_series(auto_edges, "same_domain_zip")
    state_conflict = _bool_series(auto_edges, "state_conflict")
    postal_conflict = _bool_series(auto_edges, "postal_conflict")

    reasons = []
    for index in auto_edges.index:
        edge_reasons = []
        if name_similarity.loc[index] < 70:
            edge_reasons.append("low_name_auto_edge")
        if (
            (same_phone.loc[index] or same_domain_zip.loc[index])
            and name_similarity.loc[index] < 82
            and (
                state_conflict.loc[index]
                or postal_conflict.loc[index]
                or (
                    address_similarity.loc[index] < 70
                    and not same_full_address.loc[index]
                    and not same_street_zip.loc[index]
                )
            )
        ):
            edge_reasons.append("weak_name_phone_or_domain_with_conflict")
        reasons.append(" | ".join(edge_reasons))
    return pd.Series(reasons, index=auto_edges.index)


def _sort_review_edges(review_edges: pd.DataFrame) -> pd.DataFrame:
    """Sort review edges deterministically before writing or truncating."""
    out = review_edges.copy()
    sort_columns = []
    ascending = []
    for column in ["match_probability", "name_similarity"]:
        if column in out.columns:
            out[f"_{column}_sort"] = pd.to_numeric(out[column], errors="coerce").fillna(-1)
            sort_columns.append(f"_{column}_sort")
            ascending.append(False)
    for column in ["unique_id_l", "unique_id_r"]:
        if column in out.columns:
            out[f"_{column}_sort"] = out[column].astype(str)
            sort_columns.append(f"_{column}_sort")
            ascending.append(True)
    if sort_columns:
        out = out.sort_values(sort_columns, ascending=ascending, kind="mergesort")
        out = out.drop(columns=[column for column in out.columns if column.endswith("_sort")])
    return out


def _cluster_profile_review_reasons(group: pd.DataFrame) -> list[str]:
    """Flag clusters whose combined profile looks too mixed to publish blindly."""
    domains = _nonblank_values(group, "website_registered_domain")
    phones = _nonblank_values(group, "phone_match_key") or _nonblank_values(group, "phone_e164")
    streets = _nonblank_values(group, "address_norm")
    if len(group) > 2 and len(domains) > 1 and len(phones) > 1 and len(streets) > 1:
        return ["mixed_domains_phones_addresses"]
    return []


def build_clusters(
    normalized_df: pd.DataFrame,
    match_edges: pd.DataFrame,
    canonical_id_prefix: str = "DOE_LOC",
    max_review_edges: int = 100000,
    canonical_registry: pd.DataFrame | None = None,
) -> ClusterOutputs:
    """Assign every source row to a canonical cluster and create review outputs."""
    ids = normalized_df["unique_id"].astype(str).tolist()
    uf = UnionFind(ids)

    # Only auto-duplicate edges merge rows. Review edges stay separate so a
    # person can resolve them without hidden automatic collapse.
    auto_edges = (
        match_edges[match_edges["decision"] == "auto_duplicate"]
        if "decision" in match_edges.columns
        else match_edges.copy()
    )
    for _, edge in auto_edges.iterrows():
        uf.union(str(edge["unique_id_l"]), str(edge["unique_id_r"]))

    # The earliest source row in a cluster becomes the run-local root. Durable
    # public canonical IDs are assigned later from the optional registry.
    row_to_root = {unique_id: uf.find(unique_id) for unique_id in ids}
    root_order = sorted(set(row_to_root.values()), key=lambda root: ids.index(root))
    root_to_run_cluster = {
        root: f"RUN_CLUSTER_{index:06d}" for index, root in enumerate(root_order, start=1)
    }

    source_to_canonical = normalized_df[
        ["unique_id", "source_record_id", "source_row_number", "DOE Unique Number", "Name"]
    ].copy()
    source_to_canonical["cluster_root"] = source_to_canonical["unique_id"].map(row_to_root)
    source_to_canonical["run_cluster_id"] = source_to_canonical["cluster_root"].map(root_to_run_cluster)
    cluster_sizes = source_to_canonical.groupby("cluster_root").size().to_dict()
    source_to_canonical["cluster_size"] = source_to_canonical["cluster_root"].map(cluster_sizes)
    warnings: list[str] = []

    risky_auto_reasons = _auto_edge_review_reasons(auto_edges)
    edge_review_reasons_by_root: dict[str, list[str]] = {}
    if not risky_auto_reasons.empty:
        risky_auto_edges = auto_edges[risky_auto_reasons != ""]
        for edge_index, edge in risky_auto_edges.iterrows():
            root = row_to_root.get(str(edge["unique_id_l"]), str(edge["unique_id_l"]))
            edge_review_reasons_by_root.setdefault(root, []).append(str(risky_auto_reasons.loc[edge_index]))

    # Keep the full review-edge set for cluster readiness. The exported queue
    # may be capped for usability, but truncation must not hide review intent.
    review_edges = (
        match_edges[match_edges["decision"] == "review"].copy()
        if "decision" in match_edges.columns
        else match_edges.copy()
    )
    full_review_edges = review_edges
    review_queue_truncated = False
    truncated_review_edge_count = 0
    if not review_edges.empty:
        full_review_edges = _sort_review_edges(review_edges)
        if len(full_review_edges) > max_review_edges:
            review_queue_truncated = True
            truncated_review_edge_count = int(len(full_review_edges) - max_review_edges)
            warnings.append(
                "Review queue was truncated by decision_policy.max_review_edges: "
                f"{truncated_review_edge_count} review edge(s) were not written to review_queue.csv. "
                "Affected clusters remain marked needs_review and finalize-run will refuse publication."
            )
        review_edges = full_review_edges.head(max_review_edges).copy()
        touched = set(full_review_edges["unique_id_l"].astype(str)) | set(full_review_edges["unique_id_r"].astype(str))
    else:
        touched = set()
    source_to_canonical["has_review_candidate"] = source_to_canonical["unique_id"].isin(touched)

    cluster_rows = []
    for root, group in source_to_canonical.groupby("cluster_root", sort=False):
        member_ids = set(group["unique_id"].astype(str))
        cluster_review_edges = 0
        if not full_review_edges.empty:
            cluster_review_edges = int(
                (
                    full_review_edges["unique_id_l"].astype(str).isin(member_ids)
                    | full_review_edges["unique_id_r"].astype(str).isin(member_ids)
                ).sum()
            )
        profile_group = normalized_df[normalized_df["unique_id"].astype(str).isin(member_ids)]
        review_reasons = sorted(set(edge_review_reasons_by_root.get(root, []) + _cluster_profile_review_reasons(profile_group)))
        requires_review = cluster_review_edges > 0 or bool(review_reasons)
        # Publication status is conservative: anything touched by unresolved
        # review evidence becomes `needs_review`.
        resolution_status = (
            "needs_review"
            if requires_review
            else "auto_merged"
            if len(group) > 1
            else "auto_unique"
        )
        cluster_rows.append(
            {
                "run_cluster_id": root_to_run_cluster[root],
                "cluster_root": root,
                "cluster_size": int(len(group)),
                "resolution_status": resolution_status,
                "has_review_candidate": cluster_review_edges > 0,
                "requires_review": requires_review,
                "review_edge_count": cluster_review_edges,
                "review_queue_truncated": review_queue_truncated and cluster_review_edges > 0,
                "truncated_review_edge_count": truncated_review_edge_count if cluster_review_edges > 0 else 0,
                "auto_review_reason_count": len(edge_review_reasons_by_root.get(root, [])),
                "review_reasons": " | ".join(review_reasons),
                "source_doe_unique_numbers": " | ".join(group["DOE Unique Number"].astype(str)),
                "source_row_numbers": " | ".join(group["source_row_number"].astype(str)),
            }
        )

    cluster_summary = pd.DataFrame(cluster_rows)
    assignment = assign_canonical_ids(
        cluster_summary,
        source_to_canonical,
        canonical_id_prefix=canonical_id_prefix,
        registry=canonical_registry,
    )
    return ClusterOutputs(
        source_to_canonical=assignment.source_to_canonical,
        cluster_summary=assignment.cluster_summary,
        review_queue=review_edges,
        canonical_registry_proposals=assignment.registry_proposals,
        warnings=[*warnings, *assignment.warnings],
    )
