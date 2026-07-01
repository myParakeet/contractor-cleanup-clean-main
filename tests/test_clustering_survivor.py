"""Tests for clustering duplicates and choosing canonical publication rows."""

import pandas as pd

from contractor_cleanup.clustering import build_clusters
from contractor_cleanup.survivor import build_clean_contractors


def _row(unique_id, doe, name, phone=""):
    """Build a minimal normalized source row for cluster/survivor tests."""
    row_number = int(unique_id.split("_")[-1]) + 1
    return {
        "unique_id": unique_id,
        "source_record_id": unique_id,
        "source_row_number": row_number,
        "DOE Unique Number": doe,
        "Name": name,
        "Category": "hvac contractor",
        "Latitude": "38.0",
        "Longitude": "-121.0",
        "Full_Address": "10 Main St, Sacramento, CA, 95825, USA",
        "Street_Number": "10",
        "Street_Name": "Main St",
        "Apartment": "",
        "City_Locality": "Sacramento",
        "State_Province": "CA",
        "Postal_Code": "95825",
        "Country": "USA",
        "Phone": phone,
        "Website": "",
        "Updated": "",
        "phone_match_key": "",
        "phone_e164": "",
        "coord_valid": True,
        "website_registered_domain": "",
        "address_norm": "10 main st sacramento CA 95825",
        "is_cert_doe_home_energy_audit": "Yes",
        "is_cert_doe_heat_pump_installation": "No",
        "is_cert_doe_heat_pump_water_heater_installation": "No",
        "is_cert_doe_home_energy_audit_norm": "Yes",
        "is_cert_doe_heat_pump_installation_norm": "No",
        "is_cert_doe_heat_pump_water_heater_installation_norm": "No",
    }


def test_clusters_auto_edges_and_survivor_output():
    normalized = pd.DataFrame([_row("SRC_1", "DOE_1", "Acme Heating"), _row("SRC_2", "DOE_2", "ACME HEATING")])
    edges = pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_1",
                "unique_id_r": "SRC_2",
                "decision": "auto_duplicate",
                "match_probability": 0.99,
                "name_similarity": 100,
            }
        ]
    )
    clusters = build_clusters(normalized, edges)
    clean = build_clean_contractors(normalized, clusters.source_to_canonical, clusters.cluster_summary)

    assert len(clusters.source_to_canonical) == 2
    assert clusters.source_to_canonical["canonical_id"].nunique() == 1
    assert clusters.cluster_summary.loc[0, "resolution_status"] == "auto_merged"
    assert bool(clusters.cluster_summary.loc[0, "requires_review"]) is False
    assert len(clean) == 1
    assert clean.loc[0, "publication_status"] == "auto_merged"
    assert bool(clean.loc[0, "requires_review"]) is False
    assert clean.loc[0, "source_record_count"] == 2
    assert clean.loc[0, "is_cert_doe_home_energy_audit"] == "Yes"


def test_union_find_handles_long_auto_merge_chain():
    # This protects against recursion/chain bugs: A-B-C-D should become one
    # cluster even when only neighboring pairs are auto-duplicate edges.
    normalized = pd.DataFrame([_row(f"SRC_{index}", f"DOE_{index}", "Acme Heating") for index in range(1, 1205)])
    edges = pd.DataFrame(
        [
            {
                "unique_id_l": f"SRC_{index}",
                "unique_id_r": f"SRC_{index + 1}",
                "decision": "auto_duplicate",
                "match_probability": 0.99,
                "name_similarity": 100,
            }
            for index in range(1, 1204)
        ]
    )

    clusters = build_clusters(normalized, edges)

    assert clusters.source_to_canonical["canonical_id"].nunique() == 1
    assert clusters.source_to_canonical.loc[0, "cluster_root"] == "SRC_1"


def test_survivor_config_prefers_valid_phone_and_country_order():
    normalized = pd.DataFrame(
        [
            {
                **_row("SRC_1", "DOE_1", "ACME HEATING", phone="555"),
                "Country": "Canada",
                "phone_valid": True,
                "phone_e164": "+14165550123",
            },
            {
                **_row("SRC_2", "DOE_2", "Acme Heating", phone=""),
                "Country": "USA",
                "phone_valid": False,
                "phone_e164": "",
            },
        ]
    )
    edges = pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_1",
                "unique_id_r": "SRC_2",
                "decision": "auto_duplicate",
                "match_probability": 0.99,
                "name_similarity": 100,
            }
        ]
    )
    clusters = build_clusters(normalized, edges)

    clean = build_clean_contractors(
        normalized,
        clusters.source_to_canonical,
        clusters.cluster_summary,
        survivor_config={"preferred_country_order": ["Canada", "USA"]},
    )

    assert clean.loc[0, "Country"] == "Canada"
    assert clean.loc[0, "Phone"] == "+14165550123"


def test_low_name_auto_edge_marks_cluster_needs_review():
    # Even if an edge is marked auto_duplicate, cluster-level safety checks can
    # still block publication when the merged records look suspicious together.
    normalized = pd.DataFrame(
        [
            _row("SRC_1", "DOE_1", "Northside Energy Services", phone="765-664-4328"),
            _row("SRC_2", "DOE_2", "Southside Plumbing", phone="765-664-4328"),
        ]
    )
    normalized.loc[0, "phone_match_key"] = "+17656644328"
    normalized.loc[1, "phone_match_key"] = "+17656644328"
    normalized.loc[0, "website_registered_domain"] = "northside.example"
    normalized.loc[1, "website_registered_domain"] = "southside.example"
    normalized.loc[0, "address_norm"] = "720 e 4th st marion IN 46952"
    normalized.loc[1, "address_norm"] = "614 e 4th st marion IN 46952"
    edges = pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_1",
                "unique_id_r": "SRC_2",
                "decision": "auto_duplicate",
                "match_probability": 0.99,
                "name_similarity": 45,
                "address_similarity": 65,
                "same_phone": True,
                "same_domain_zip": False,
                "same_full_address": False,
                "same_street_zip": False,
                "postal_conflict": False,
                "state_conflict": False,
            }
        ]
    )

    clusters = build_clusters(normalized, edges)
    clean = build_clean_contractors(normalized, clusters.source_to_canonical, clusters.cluster_summary)

    assert clusters.cluster_summary.loc[0, "resolution_status"] == "needs_review"
    assert bool(clusters.cluster_summary.loc[0, "requires_review"]) is True
    assert "low_name_auto_edge" in clusters.cluster_summary.loc[0, "review_reasons"]
    assert clean.loc[0, "publication_status"] == "needs_review"
    assert bool(clean.loc[0, "requires_review"]) is True


def test_review_edge_marks_unmerged_rows_as_needing_review():
    normalized = pd.DataFrame(
        [
            _row("SRC_1", "DOE_1", "Acme Heating"),
            _row("SRC_2", "DOE_2", "Acme Heating Company"),
        ]
    )
    edges = pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_1",
                "unique_id_r": "SRC_2",
                "decision": "review",
                "match_probability": 0.91,
                "name_similarity": 88,
            }
        ]
    )

    clusters = build_clusters(normalized, edges)

    assert clusters.source_to_canonical["canonical_id"].nunique() == 2
    assert set(clusters.cluster_summary["resolution_status"]) == {"needs_review"}
    assert clusters.cluster_summary["requires_review"].all()


def test_review_queue_truncation_preserves_full_review_status():
    normalized = pd.DataFrame(
        [
            _row("SRC_1", "DOE_1", "Acme Heating"),
            _row("SRC_2", "DOE_2", "Acme Heating Company"),
            _row("SRC_3", "DOE_3", "Acme HVAC"),
        ]
    )
    edges = pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_1",
                "unique_id_r": "SRC_2",
                "decision": "review",
                "match_probability": 0.91,
                "name_similarity": 88,
            },
            {
                "unique_id_l": "SRC_2",
                "unique_id_r": "SRC_3",
                "decision": "review",
                "match_probability": 0.89,
                "name_similarity": 84,
            },
        ]
    )

    clusters = build_clusters(normalized, edges, max_review_edges=1)

    assert len(clusters.review_queue) == 1
    assert clusters.cluster_summary["requires_review"].all()
    assert clusters.cluster_summary["review_queue_truncated"].all()
    assert set(clusters.cluster_summary["truncated_review_edge_count"]) == {1}
    assert any("Review queue was truncated" in warning for warning in clusters.warnings)


def test_registry_reuses_exact_canonical_id_and_marks_split_for_review():
    normalized = pd.DataFrame(
        [
            _row("SRC_1", "DOE_1", "Acme Heating"),
            _row("SRC_2", "DOE_2", "Acme Heating"),
        ]
    )
    registry = pd.DataFrame(
        [
            {
                "canonical_id": "DOE_LOC_000100",
                "anchor_doe_unique_number": "DOE_1",
                "member_doe_unique_numbers": "DOE_1 | DOE_2",
                "cluster_fingerprint": "",
                "status": "active",
                "replacement_canonical_id": "",
                "notes": "",
            }
        ]
    )

    clusters = build_clusters(normalized, pd.DataFrame(), canonical_registry=registry)

    assert set(clusters.cluster_summary["canonical_assignment_status"]) == {
        "review_split_existing_id"
    }
    assert "DOE_LOC_000100" in set(clusters.cluster_summary["canonical_id"])
    assert clusters.cluster_summary["requires_review"].all()
