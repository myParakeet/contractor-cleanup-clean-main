"""Tests for applying review decisions into final unique contractor outputs."""

import json
from pathlib import Path

import pandas as pd
import pytest

from contractor_cleanup.finalize import FinalizationError, finalize_run, save_cluster_review_decision


def _normalized_row(unique_id: str, doe: str, name: str) -> dict[str, object]:
    row_number = int(unique_id.split("_")[-1])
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
        "Phone": "555-0100",
        "Website": "https://example.com",
        "Updated": "",
        "phone_match_key": "+15550100",
        "phone_e164": "+15550100",
        "phone_valid": True,
        "coord_valid": True,
        "website_registered_domain": "example.com",
        "is_cert_doe_home_energy_audit": "Yes",
        "is_cert_doe_heat_pump_installation": "No",
        "is_cert_doe_heat_pump_water_heater_installation": "No",
        "is_cert_doe_home_energy_audit_norm": "Yes",
        "is_cert_doe_heat_pump_installation_norm": "No",
        "is_cert_doe_heat_pump_water_heater_installation_norm": "No",
    }


def _write_run(run_dir: Path, *, decision: str | None = "merge", auto_edge: bool = False) -> None:
    run_dir.mkdir(parents=True)
    normalized = pd.DataFrame(
        [
            _normalized_row("SRC_00000001", "DOE_1", "Acme Heating"),
            _normalized_row("SRC_00000002", "DOE_2", "Acme Heating Co"),
        ]
    )
    normalized.to_csv(run_dir / "normalized_input.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id": "SRC_00000001",
                "source_record_id": "SRC_00000001",
                "source_row_number": "1",
                "DOE Unique Number": "DOE_1",
                "Name": "Acme Heating",
                "canonical_id": "DOE_LOC_000001",
            },
            {
                "unique_id": "SRC_00000002",
                "source_record_id": "SRC_00000002",
                "source_row_number": "2",
                "DOE Unique Number": "DOE_2",
                "Name": "Acme Heating Co",
                "canonical_id": "DOE_LOC_000002",
            },
        ]
    ).to_csv(run_dir / "source_to_canonical.csv", index=False)
    pd.DataFrame(
        [
            {
                "run_cluster_id": "RUN_CLUSTER_000001",
                "requires_review": "True",
                "review_edge_count": "1",
                "auto_review_reason_count": "0",
                "review_reasons": "",
                "review_queue_truncated": "False",
                "truncated_review_edge_count": "0",
                "canonical_assignment_status": "proposed_new",
            }
        ]
    ).to_csv(run_dir / "cluster_summary.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "decision": "auto_duplicate" if auto_edge else "review",
                "decision_reason": "fixture",
            }
        ]
    ).to_csv(run_dir / "match_edges.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "decision_reason": "fixture",
            }
        ]
    ).to_csv(run_dir / "review_queue.csv", index=False)
    if decision is not None:
        pd.DataFrame(
            [
                {
                    "unique_id_l": "SRC_00000001",
                    "unique_id_r": "SRC_00000002",
                    "decision_reason": "fixture",
                    "reviewer_action": decision,
                    "reviewer_note": "same contractor",
                    "reviewer_email": "analyst@example.com",
                    "decided_at_iso": "2026-06-15T12:00:00Z",
                    "field_overrides_json": "",
                }
            ]
        ).to_csv(run_dir / "review_decisions.csv", index=False)


def _write_custom_review_run(
    run_dir: Path,
    *,
    source_rows: list[dict[str, object]],
    review_edges: list[tuple[str, str]],
    decisions: list[dict[str, object]],
) -> None:
    run_dir.mkdir(parents=True)
    normalized_rows: list[dict[str, object]] = []
    source_map_rows: list[dict[str, object]] = []
    for index, row_spec in enumerate(source_rows, start=1):
        unique_id = str(row_spec["unique_id"])
        doe = str(row_spec["doe"])
        name = str(row_spec["name"])
        row = _normalized_row(unique_id, doe, name)
        row.update(row_spec.get("values", {}))
        normalized_rows.append(row)
        source_map_rows.append(
            {
                "unique_id": unique_id,
                "source_record_id": unique_id,
                "source_row_number": str(index),
                "DOE Unique Number": doe,
                "Name": name,
                "canonical_id": f"DOE_LOC_{index:06d}",
            }
        )
    pd.DataFrame(normalized_rows).to_csv(run_dir / "normalized_input.csv", index=False)
    pd.DataFrame(source_map_rows).to_csv(run_dir / "source_to_canonical.csv", index=False)
    pd.DataFrame(
        [
            {
                "run_cluster_id": f"RUN_CLUSTER_{index:06d}",
                "requires_review": "True",
                "review_edge_count": str(len(review_edges)),
                "auto_review_reason_count": "0",
                "review_reasons": "",
                "review_queue_truncated": "False",
                "truncated_review_edge_count": "0",
                "canonical_assignment_status": "proposed_new",
            }
            for index, _ in enumerate(source_rows, start=1)
        ]
    ).to_csv(run_dir / "cluster_summary.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id_l": left,
                "unique_id_r": right,
                "decision": "review",
                "decision_reason": "fixture",
            }
            for left, right in review_edges
        ]
    ).to_csv(run_dir / "match_edges.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id_l": left,
                "unique_id_r": right,
                "decision_reason": "fixture",
            }
            for left, right in review_edges
        ]
    ).to_csv(run_dir / "review_queue.csv", index=False)
    decision_rows = []
    for decision in decisions:
        decision_rows.append(
            {
                "decision_reason": "fixture",
                "reviewer_action": "merge",
                "reviewer_note": "same contractor",
                "reviewer_email": "analyst@example.com",
                "decided_at_iso": "2026-06-15T12:00:00Z",
                "field_overrides_json": "",
            }
            | decision
        )
    pd.DataFrame(decision_rows).to_csv(run_dir / "review_decisions.csv", index=False)


def test_finalize_applies_review_merge_and_writes_unique_contractors(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")

    result = finalize_run(run_dir, finalized_at="2026-06-15T12:00:00Z")

    final = pd.read_csv(result.path, dtype=str, keep_default_na=False)
    source_map = pd.read_csv(result.source_map_path, dtype=str, keep_default_na=False)
    assert result.row_count == 1
    assert len(final) == 1
    assert final.loc[0, "canonical_id"] == "DOE_LOC_000001"
    assert final.loc[0, "publication_status"] == "final_merged"
    assert final.loc[0, "source_record_count"] == "2"
    assert final.loc[0, "merged_from_canonical_ids"] == "DOE_LOC_000001 | DOE_LOC_000002"
    assert final.loc[0, "review_merge_edge_count"] == "1"
    assert source_map["canonical_id"].nunique() == 1
    assert result.report_path.exists()


def test_finalize_applies_review_merge_field_overrides(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    decisions_path = run_dir / "review_decisions.csv"
    decisions = pd.read_csv(decisions_path, dtype=str, keep_default_na=False)
    decisions.loc[0, "field_overrides_json"] = json.dumps(
        {
            "Name": "Acme Heating",
            "Postal_Code": "95826",
            "Phone": "+15559990000",
        },
        sort_keys=True,
    )
    decisions.to_csv(decisions_path, index=False)

    result = finalize_run(run_dir, finalized_at="2026-06-15T12:00:00Z")

    final = pd.read_csv(result.path, dtype=str, keep_default_na=False)
    assert result.field_override_count == 3
    assert final.loc[0, "Name"] == "Acme Heating"
    assert final.loc[0, "Postal_Code"] == "95826"
    assert final.loc[0, "Phone"] == "+15559990000"
    assert final.loc[0, "review_field_override_count"] == "3"
    assert json.loads(final.loc[0, "review_field_overrides_json"]) == {
        "Name": "Acme Heating",
        "Phone": "+15559990000",
        "Postal_Code": "95826",
    }
    assert "review field overrides applied | 3" in result.report_path.read_text(encoding="utf-8")


def test_finalize_rejects_invalid_field_override_column(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    decisions_path = run_dir / "review_decisions.csv"
    decisions = pd.read_csv(decisions_path, dtype=str, keep_default_na=False)
    decisions.loc[0, "field_overrides_json"] = json.dumps({"Not_A_Publication_Field": "x"})
    decisions.to_csv(decisions_path, index=False)

    with pytest.raises(FinalizationError, match="unknown field override column"):
        finalize_run(run_dir)


def test_finalize_rejects_invalid_field_override_json(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    decisions_path = run_dir / "review_decisions.csv"
    decisions = pd.read_csv(decisions_path, dtype=str, keep_default_na=False)
    decisions.loc[0, "field_overrides_json"] = '{"Name": "Acme Heating"'
    decisions.to_csv(decisions_path, index=False)

    with pytest.raises(FinalizationError, match="invalid field_overrides_json"):
        finalize_run(run_dir)


def test_finalize_rejects_conflicting_field_overrides_in_merge_chain(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_custom_review_run(
        run_dir,
        source_rows=[
            {"unique_id": "SRC_00000001", "doe": "DOE_1", "name": "Acme Heating"},
            {"unique_id": "SRC_00000002", "doe": "DOE_2", "name": "Acme Heating Co"},
            {"unique_id": "SRC_00000003", "doe": "DOE_3", "name": "Acme Heating Company"},
        ],
        review_edges=[
            ("SRC_00000001", "SRC_00000002"),
            ("SRC_00000002", "SRC_00000003"),
        ],
        decisions=[
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "field_overrides_json": json.dumps({"Name": "Acme Heating"}),
            },
            {
                "unique_id_l": "SRC_00000002",
                "unique_id_r": "SRC_00000003",
                "field_overrides_json": json.dumps({"Name": "Acme Heating Company"}),
            },
        ],
    )

    with pytest.raises(FinalizationError, match="Conflicting review field overrides"):
        finalize_run(run_dir)


def test_finalize_applies_field_overrides_to_the_correct_final_clusters(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_custom_review_run(
        run_dir,
        source_rows=[
            {"unique_id": "SRC_00000001", "doe": "DOE_1", "name": "Acme Heating"},
            {"unique_id": "SRC_00000002", "doe": "DOE_2", "name": "Acme Heating Co"},
            {"unique_id": "SRC_00000003", "doe": "DOE_3", "name": "Beta Solar"},
            {"unique_id": "SRC_00000004", "doe": "DOE_4", "name": "Beta Solar Inc"},
        ],
        review_edges=[
            ("SRC_00000001", "SRC_00000002"),
            ("SRC_00000003", "SRC_00000004"),
        ],
        decisions=[
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "field_overrides_json": json.dumps({"Name": "Acme Heating Final", "Postal_Code": "95826"}),
            },
            {
                "unique_id_l": "SRC_00000003",
                "unique_id_r": "SRC_00000004",
                "field_overrides_json": json.dumps({"Name": "Beta Solar Final", "Postal_Code": "95827"}),
            },
        ],
    )

    result = finalize_run(run_dir, finalized_at="2026-06-15T12:00:00Z")

    final = pd.read_csv(result.path, dtype=str, keep_default_na=False).set_index("canonical_id")
    assert result.row_count == 2
    assert result.field_override_count == 4
    assert final.loc["DOE_LOC_000001", "Name"] == "Acme Heating Final"
    assert final.loc["DOE_LOC_000001", "Postal_Code"] == "95826"
    assert final.loc["DOE_LOC_000003", "Name"] == "Beta Solar Final"
    assert final.loc["DOE_LOC_000003", "Postal_Code"] == "95827"
    assert final.loc["DOE_LOC_000001", "review_field_override_count"] == "2"
    assert final.loc["DOE_LOC_000003", "review_field_override_count"] == "2"


def test_finalize_requires_publication_decisions_for_all_review_pairs(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision=None)

    with pytest.raises(FinalizationError, match="no saved decision"):
        finalize_run(run_dir)


def test_finalize_blocks_unresolved_cluster_level_review_reason(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    pd.DataFrame(
        [
            {
                "run_cluster_id": "RUN_CLUSTER_000001",
                "requires_review": "True",
                "review_edge_count": "1",
                "auto_review_reason_count": "0",
                "review_reasons": "mixed_domains_phones_addresses",
                "review_queue_truncated": "False",
                "truncated_review_edge_count": "0",
            }
        ]
    ).to_csv(run_dir / "cluster_summary.csv", index=False)

    with pytest.raises(FinalizationError, match="unresolved cluster-level review reasons"):
        finalize_run(run_dir)


def test_finalize_accepts_audited_cluster_level_review_decision(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    pd.DataFrame(
        [
            {
                "run_cluster_id": "RUN_CLUSTER_000001",
                "requires_review": "True",
                "review_edge_count": "1",
                "auto_review_reason_count": "0",
                "review_reasons": "mixed_domains_phones_addresses",
                "review_queue_truncated": "False",
                "truncated_review_edge_count": "0",
            }
        ]
    ).to_csv(run_dir / "cluster_summary.csv", index=False)

    decision_path = save_cluster_review_decision(
        run_dir,
        "RUN_CLUSTER_000001",
        reviewer_email="analyst@example.com",
        note="Reviewed cluster evidence and accept the automatic cluster as-is.",
        decided_at="2026-06-15T12:00:00Z",
    )
    result = finalize_run(run_dir, finalized_at="2026-06-15T12:00:00Z")

    decisions = pd.read_csv(decision_path, dtype=str, keep_default_na=False)
    assert decisions.loc[0, "reviewer_action"] == "accept_cluster"
    assert decisions.loc[0, "review_reasons"] == "mixed_domains_phones_addresses"
    assert result.cluster_review_decision_count == 1
    assert "cluster review acknowledgements checked | 1" in result.report_path.read_text(encoding="utf-8")


def test_finalize_requires_cluster_summary(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    (run_dir / "cluster_summary.csv").unlink()

    with pytest.raises(FinalizationError, match="cluster_summary.csv"):
        finalize_run(run_dir)


def test_finalize_rejects_match_edges_without_decision_column(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "decision_reason": "fixture",
            }
        ]
    ).to_csv(run_dir / "match_edges.csv", index=False)

    with pytest.raises(FinalizationError, match="decision"):
        finalize_run(run_dir)


def test_finalize_blocks_smoke_run(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="merge")
    (run_dir / "input_profile.json").write_text(
        '{"row_count": 1, "limit_rows": 1, "is_smoke": true}\n',
        encoding="utf-8",
    )

    with pytest.raises(FinalizationError, match="Smoke runs cannot be finalized"):
        finalize_run(run_dir)


def test_finalize_rejects_separate_decision_inside_merge_chain(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    _write_run(run_dir, decision="separate", auto_edge=True)

    with pytest.raises(FinalizationError, match="Separate decisions conflict"):
        finalize_run(run_dir)
