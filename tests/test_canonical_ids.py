"""Tests for durable canonical ID assignment."""

import pandas as pd

from contractor_cleanup.canonical_ids import assign_canonical_ids, cluster_fingerprint


def _cluster(run_cluster_id: str, members: str) -> dict[str, object]:
    return {
        "run_cluster_id": run_cluster_id,
        "cluster_size": len([item for item in members.split("|") if item.strip()]),
        "resolution_status": "auto_unique",
        "requires_review": False,
        "source_doe_unique_numbers": members,
    }


def _source(unique_id: str, run_cluster_id: str, doe: str) -> dict[str, str]:
    return {
        "unique_id": unique_id,
        "run_cluster_id": run_cluster_id,
        "DOE Unique Number": doe,
    }


def test_new_canonical_ids_do_not_reuse_retired_registry_ids():
    registry = pd.DataFrame(
        [
            {
                "canonical_id": "DOE_LOC_000003",
                "anchor_doe_unique_number": "DOE_A",
                "member_doe_unique_numbers": "DOE_A",
                "cluster_fingerprint": "sha256:active",
                "status": "active",
                "replacement_canonical_id": "",
                "notes": "",
            },
            {
                "canonical_id": "DOE_LOC_000005",
                "anchor_doe_unique_number": "DOE_R",
                "member_doe_unique_numbers": "DOE_R",
                "cluster_fingerprint": "sha256:retired",
                "status": "retired",
                "replacement_canonical_id": "",
                "notes": "",
            },
        ]
    )
    result = assign_canonical_ids(
        pd.DataFrame([_cluster("RUN_CLUSTER_000001", "DOE_1"), _cluster("RUN_CLUSTER_000002", "DOE_2")]),
        pd.DataFrame([_source("SRC_1", "RUN_CLUSTER_000001", "DOE_1"), _source("SRC_2", "RUN_CLUSTER_000002", "DOE_2")]),
        canonical_id_prefix="DOE_LOC",
        registry=registry,
    )

    assert set(result.cluster_summary["canonical_id"]) == {"DOE_LOC_000006", "DOE_LOC_000007"}
    assert "DOE_LOC_000005" not in set(result.registry_proposals["canonical_id"])


def test_review_merge_registry_proposal_is_not_active_and_is_deduped():
    registry = pd.DataFrame(
        [
            {
                "canonical_id": "DOE_LOC_000001",
                "anchor_doe_unique_number": "DOE_1",
                "member_doe_unique_numbers": "DOE_1",
                "cluster_fingerprint": "",
                "status": "active",
                "replacement_canonical_id": "",
                "notes": "",
            },
            {
                "canonical_id": "DOE_LOC_000002",
                "anchor_doe_unique_number": "DOE_2",
                "member_doe_unique_numbers": "DOE_2",
                "cluster_fingerprint": "",
                "status": "active",
                "replacement_canonical_id": "",
                "notes": "",
            },
        ]
    )
    result = assign_canonical_ids(
        pd.DataFrame([_cluster("RUN_CLUSTER_000001", "DOE_1 | DOE_2")]),
        pd.DataFrame(
            [
                _source("SRC_1", "RUN_CLUSTER_000001", "DOE_1"),
                _source("SRC_2", "RUN_CLUSTER_000001", "DOE_2"),
            ]
        ),
        canonical_id_prefix="DOE_LOC",
        registry=registry,
    )

    assert result.cluster_summary.loc[0, "canonical_assignment_status"] == "review_merge_existing_ids"
    assert result.registry_proposals["canonical_id"].tolist() == ["DOE_LOC_000001"]
    assert result.registry_proposals.loc[0, "status"] == "needs_review"


def test_duplicate_active_fingerprints_are_deterministic_and_warn():
    duplicate_fingerprint = cluster_fingerprint(["DOE_1"])
    registry = pd.DataFrame(
        [
            {
                "canonical_id": "DOE_LOC_000010",
                "anchor_doe_unique_number": "DOE_A",
                "member_doe_unique_numbers": "DOE_A",
                "cluster_fingerprint": duplicate_fingerprint,
                "status": "active",
                "replacement_canonical_id": "",
                "notes": "",
            },
            {
                "canonical_id": "DOE_LOC_000002",
                "anchor_doe_unique_number": "DOE_B",
                "member_doe_unique_numbers": "DOE_B",
                "cluster_fingerprint": duplicate_fingerprint,
                "status": "active",
                "replacement_canonical_id": "",
                "notes": "",
            },
        ]
    )
    result = assign_canonical_ids(
        pd.DataFrame([_cluster("RUN_CLUSTER_000001", "DOE_1")]),
        pd.DataFrame([_source("SRC_1", "RUN_CLUSTER_000001", "DOE_1")]),
        canonical_id_prefix="DOE_LOC",
        registry=registry,
    )

    assert result.cluster_summary.loc[0, "canonical_id"] == "DOE_LOC_000002"
    assert result.warnings == [
        f"Active canonical registry has duplicate cluster_fingerprint {duplicate_fingerprint}; "
        "using DOE_LOC_000002 and ignoring DOE_LOC_000010."
    ]
