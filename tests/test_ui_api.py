"""Tests for the local FastAPI UI wrapper.

The fixtures create a tiny project tree so these tests do not depend on local
raw inputs and do not run the matching pipeline.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import shutil
import sys
import time

from fastapi.testclient import TestClient
import pandas as pd
import pytest
from starlette.websockets import WebSocketDisconnect

from contractor_cleanup.ingest import REQUIRED_COLUMNS
from contractor_cleanup.ui.api import create_app


def _source_row(doe: str, name: str) -> dict[str, str]:
    return {column: "" for column in REQUIRED_COLUMNS} | {
        "DOE Unique Number": doe,
        "Name": name,
        "Category": "hvac contractor",
        "Full_Address": "10 Main St, Sacramento, CA 95825",
        "Street_Number": "10",
        "Street_Name": "Main St",
        "City_Locality": "Sacramento",
        "State_Province": "CA",
        "Postal_Code": "95825",
        "Country": "USA",
        "Phone": "555-0100",
        "Website": "https://example.com",
    }


def _normalized_row(unique_id: str, doe: str, name: str) -> dict[str, object]:
    row_number = int(unique_id.removeprefix("SRC_"))
    return _source_row(doe, name) | {
        "unique_id": unique_id,
        "source_record_id": unique_id,
        "source_row_number": str(row_number),
        "phone_match_key": "+15550100",
        "phone_e164": "+15550100",
        "phone_valid": True,
        "coord_valid": True,
        "website_registered_domain": "example.com",
        "address_norm": "10 main st sacramento ca 95825",
        "is_cert_doe_home_energy_audit": "Yes",
        "is_cert_doe_heat_pump_installation": "No",
        "is_cert_doe_heat_pump_water_heater_installation": "No",
        "is_cert_doe_home_energy_audit_norm": "Yes",
        "is_cert_doe_heat_pump_installation_norm": "No",
        "is_cert_doe_heat_pump_water_heater_installation_norm": "No",
    }


@pytest.fixture()
def ui_project(tmp_path: Path) -> Path:
    root = tmp_path
    (root / "config").mkdir()
    source_config = Path(__file__).resolve().parents[1] / "config"
    for filename in ["splink_current_dataset.yml", "survivor_rules.yml", "known_examples.yml"]:
        shutil.copy2(source_config / filename, root / "config" / filename)

    source_dir = root / "data" / "raw" / "current_dataset"
    source_dir.mkdir(parents=True)
    source = source_dir / "tiny.csv"
    pd.DataFrame([_source_row("DOE_1", "Acme Heating"), _source_row("DOE_2", "Acme Heating Co")]).to_csv(
        source,
        index=False,
    )
    registry_dir = root / "data" / "reference"
    registry_dir.mkdir(parents=True)
    (registry_dir / "canonical_id_registry.csv").write_text(
        "canonical_id,anchor_doe_unique_number,member_doe_unique_numbers,cluster_fingerprint,status,replacement_canonical_id,notes\n",
        encoding="utf-8",
    )

    run_dir = root / "outputs" / "test_run_current_dataset_dedupe"
    run_dir.mkdir(parents=True)
    (run_dir / "input_profile.json").write_text('{"row_count": 2, "column_count": 19}\n', encoding="utf-8")
    pd.DataFrame(
        [
            _normalized_row("SRC_00000001", "DOE_1", "Acme Heating"),
            _normalized_row("SRC_00000002", "DOE_2", "Acme Heating Co"),
        ]
    ).to_csv(run_dir / "normalized_input.csv", index=False)
    pd.DataFrame(
        [
            {"canonical_id": "DOE_LOC_000001", "Name": "Acme Heating", "publication_status": "needs_review"},
            {"canonical_id": "DOE_LOC_000002", "Name": "Acme Heating Co", "publication_status": "needs_review"},
        ]
    ).to_csv(run_dir / "clean_contractors.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "DOE Unique Number_l": "DOE_1",
                "DOE Unique Number_r": "DOE_2",
                "Name_l": "Acme Heating",
                "Name_r": "Acme Heating Co",
                "Full_Address_l": "10 Main St",
                "Full_Address_r": "10 Main Street",
                "City_Locality_l": "Sacramento",
                "City_Locality_r": "Sacramento",
                "State_Province_l": "CA",
                "State_Province_r": "CA",
                "Postal_Code_l": "95825",
                "Postal_Code_r": "95825",
                "Phone_l": "555-0100",
                "Phone_r": "+1 555-0100",
                "Website_l": "example.com",
                "Website_r": "example.com",
                "source_row_number_l": "2",
                "source_row_number_r": "3",
                "match_probability": "0.82",
                "name_similarity": "94",
                "address_similarity": "96",
                "same_full_address": "false",
                "same_street_zip": "true",
                "same_phone": "true",
                "same_domain_zip": "true",
                "address_conflict": "false",
                "state_conflict": "false",
                "hard_conflict": "false",
                "decision": "review",
                "decision_reason": "strong_locator_with_weaker_name_similarity",
            }
        ]
    ).to_csv(run_dir / "review_queue.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id_l": "SRC_00000001",
                "unique_id_r": "SRC_00000002",
                "decision": "review",
                "decision_reason": "strong_locator_with_weaker_name_similarity",
            },
            {
                "unique_id_l": "SRC_00000003",
                "unique_id_r": "SRC_00000004",
                "decision": "auto_duplicate",
                "decision_reason": "same_phone_and_name_similarity",
            },
        ]
    ).to_csv(run_dir / "match_edges.csv", index=False)
    pd.DataFrame(
        [
            {
                "canonical_id": "DOE_LOC_000001",
                "run_cluster_id": "RUN_CLUSTER_000001",
                "cluster_size": "1",
                "requires_review": "True",
            },
            {
                "canonical_id": "DOE_LOC_000002",
                "run_cluster_id": "RUN_CLUSTER_000002",
                "cluster_size": "1",
                "requires_review": "True",
            },
        ]
    ).to_csv(run_dir / "cluster_summary.csv", index=False)
    pd.DataFrame(
        [
            {
                "unique_id": "SRC_00000001",
                "source_record_id": "SRC_00000001",
                "source_row_number": "2",
                "DOE Unique Number": "DOE_1",
                "Name": "Acme Heating",
                "canonical_id": "DOE_LOC_000001",
            },
            {
                "unique_id": "SRC_00000002",
                "source_record_id": "SRC_00000002",
                "source_row_number": "3",
                "DOE Unique Number": "DOE_2",
                "Name": "Acme Heating Co",
                "canonical_id": "DOE_LOC_000002",
            },
        ]
    ).to_csv(run_dir / "source_to_canonical.csv", index=False)
    (run_dir / "validation_report.md").write_text(
        "\n".join(
            [
                "# Validation Report",
                "",
                "## Input",
                "",
                "- Source file: `data/raw/current_dataset/tiny.csv`",
                "- Encoding used: `utf-8`",
                "- SHA256: `abc123fixture`",
                "- Source rows: 2",
                "",
                "## Command",
                "",
                "```powershell",
                "contractor-cleanup dedupe-current --timestamp test_run",
                "```",
                "",
                "## Warnings and Limitations",
                "",
                "- Tiny fixture warning.",
                "",
            ]
        ),
        encoding="utf-8",
    )
    (run_dir / "run.log").write_text("INFO fixture log\n", encoding="utf-8")
    for filename in ["splink_current_dataset.yml", "survivor_rules.yml", "known_examples.yml"]:
        shutil.copy2(root / "config" / filename, run_dir / filename)
    return root


@pytest.fixture()
def client(ui_project: Path) -> TestClient:
    return TestClient(create_app(project_root=ui_project))


def test_health_and_source_profile(client: TestClient):
    assert client.get("/api/health").json()["status"] == "ok"

    source = client.get("/api/source").json()
    assert source["exists"] is True
    assert source["row_count"] == 2
    assert source["format"]["valid"] is True
    assert source["format"]["expected_column_count"] == len(REQUIRED_COLUMNS)
    assert source["format"]["missing_required_columns"] == []
    assert source["candidate_details"][0]["row_count"] == 2
    assert source["candidate_details"][0]["format"]["message"].startswith("Matches expected DOE contractor CSV format")

    profile = client.post("/api/source/profile").json()
    assert profile["profile"]["row_count"] == 2
    assert "contractor_cleanup profile" in profile["command"]


def test_source_candidate_reports_format_issues(client: TestClient, ui_project: Path):
    bad_source = ui_project / "data" / "raw" / "current_dataset" / "bad_shape.csv"
    pd.DataFrame([{"Name": "Missing required columns"}]).to_csv(bad_source, index=False)

    source = client.get("/api/source").json()
    bad_detail = next(item for item in source["candidate_details"] if item["path"] == str(bad_source))

    assert bad_detail["format"]["valid"] is False
    assert "DOE Unique Number" in bad_detail["format"]["missing_required_columns"]
    assert bad_detail["format"]["message"].startswith("Missing")
    assert bad_detail["error"]


def test_config_get_put_and_validation(client: TestClient):
    config = client.get("/api/config").json()
    assert "splink_current_dataset.yml" in config["files"]
    original_review_threshold = config["files"]["splink_current_dataset.yml"]["values"]["decision_policy"][
        "review_match_probability"
    ]

    response = client.put(
        "/api/config",
        json={
            "files": {
                "splink_current_dataset.yml": {
                    "decision_policy": {
                        "review_match_probability": 0.8,
                    }
                }
            }
        },
    )
    assert response.status_code == 200
    saved = response.json()
    assert saved["diff"]
    backup_path = Path(saved["backup_path"])
    assert backup_path.exists()
    assert (backup_path / "splink_current_dataset.yml").exists()

    snapshots = client.get("/api/config/snapshots").json()
    snapshot_ids = [snapshot["id"] for snapshot in snapshots["snapshots"]]
    assert backup_path.name in snapshot_ids

    changed_config = client.get("/api/config").json()
    assert changed_config["files"]["splink_current_dataset.yml"]["values"]["decision_policy"][
        "review_match_probability"
    ] == 0.8

    restored = client.post(f"/api/config/snapshots/{backup_path.name}/restore").json()
    assert restored["restored_files"] == [
        "splink_current_dataset.yml",
        "survivor_rules.yml",
        "known_examples.yml",
    ]
    assert Path(restored["backup_path"]).exists()
    assert restored["config"]["files"]["splink_current_dataset.yml"]["values"]["decision_policy"][
        "review_match_probability"
    ] == original_review_threshold

    assert client.post("/api/config/snapshots/not_a_snapshot/restore").status_code == 404

    invalid = client.put(
        "/api/config",
        json={
            "files": {
                "splink_current_dataset.yml": {
                    "decision_policy": {
                        "review_match_probability": 0.99,
                        "auto_match_probability": 0.9,
                    }
                }
            }
        },
    )
    assert invalid.status_code == 422

    invalid_score = client.put(
        "/api/config",
        json={
            "files": {
                "splink_current_dataset.yml": {
                    "decision_policy": {
                        "deterministic_name_high": 150,
                    }
                }
            }
        },
    )
    assert invalid_score.status_code == 422

    invalid_similarity = client.put(
        "/api/config",
        json={
            "files": {
                "splink_current_dataset.yml": {
                    "comparisons": {
                        "name_jaro_winkler_thresholds": [0.97, 1.2],
                    }
                }
            }
        },
    )
    assert invalid_similarity.status_code == 422

    string_similarity = client.put(
        "/api/config",
        json={
            "files": {
                "splink_current_dataset.yml": {
                    "comparisons": {
                        "name_jaro_winkler_thresholds": ["0.97", "0.92"],
                    }
                }
            }
        },
    )
    assert string_similarity.status_code == 422
    assert "must be a JSON/YAML number" in string_similarity.json()["detail"]


def test_write_endpoints_reject_nonlocal_host_and_origin(ui_project: Path):
    client = TestClient(create_app(project_root=ui_project))

    bad_host = client.put(
        "/api/config",
        headers={"host": "evil.example"},
        json={"files": {}},
    )
    assert bad_host.status_code == 400

    bad_origin = client.put(
        "/api/config",
        headers={"origin": "https://evil.example"},
        json={"files": {}},
    )
    assert bad_origin.status_code == 403

    local_origin = client.put(
        "/api/config",
        headers={"origin": "http://127.0.0.1:7321"},
        json={"files": {}},
    )
    assert local_origin.status_code == 200


def test_run_artifact_endpoints(client: TestClient, ui_project: Path):
    runs = client.get("/api/runs").json()
    assert runs[0]["id"] == "test_run_current_dataset_dedupe"
    assert runs[0]["review_count"] == 1

    detail = client.get("/api/runs/test_run_current_dataset_dedupe").json()
    assert detail["warnings_count"] == 1
    assert detail["configs"]["survivor_rules.yml"]["canonical_id_prefix"] == "DOE_LOC"
    assert detail["source_filename"] == "tiny.csv"
    assert detail["source_sha256"] == "abc123fixture"
    assert detail["source_encoding"] == "utf-8"
    assert detail["decision_counts"] == {}
    assert detail["match_decision_counts"]["review"] == 1
    assert detail["match_decision_counts"]["auto_duplicate"] == 1

    artifacts = client.get("/api/runs/test_run_current_dataset_dedupe/artifacts").json()
    artifact_by_name = {artifact["name"]: artifact for artifact in artifacts["artifacts"]}
    assert artifact_by_name["clean_contractors.csv"]["row_count"] == 2
    assert artifact_by_name["validation_report.md"]["description"].startswith("Auditable run report")

    match_edge_rows = client.get("/api/runs/test_run_current_dataset_dedupe/artifacts/match_edges.csv/rows?page_size=1").json()
    assert match_edge_rows["total"] == 2
    assert match_edge_rows["rows"][0]["decision"] == "review"
    assert client.get("/api/runs/test_run_current_dataset_dedupe/artifacts/validation_report.md/rows").status_code == 404

    clean = client.get("/api/runs/test_run_current_dataset_dedupe/clean?page_size=1").json()
    assert clean["total"] == 2
    assert clean["rows"][0]["Name"] == "Acme Heating"

    review = client.get("/api/runs/test_run_current_dataset_dedupe/review-queue").json()
    assert review["total"] == 1
    assert review["rows"][0]["edge_id"] == "SRC_00000001__SRC_00000002"

    context = client.get(
        "/api/runs/test_run_current_dataset_dedupe/review-queue/SRC_00000001__SRC_00000002/context"
    ).json()
    assert context["canonical_ids"] == ["DOE_LOC_000001", "DOE_LOC_000002"]
    assert context["source_rows"][0]["unique_id"] == "SRC_00000001"
    assert context["edges"][0]["decision"] == "review"
    assert context["merge_preview"]["source_count"] == 2
    name_preview = next(field for field in context["merge_preview"]["fields"] if field["column"] == "Name")
    assert name_preview["default_value"] == "Acme Heating Co"
    assert {candidate["value"] for candidate in name_preview["candidates"]} == {"Acme Heating", "Acme Heating Co"}

    clusters = client.get("/api/runs/test_run_current_dataset_dedupe/clusters").json()
    assert clusters["total"] == 2

    cluster = client.get("/api/runs/test_run_current_dataset_dedupe/cluster/DOE_LOC_000001").json()
    assert cluster["source_rows"][0]["unique_id"] == "SRC_00000001"

    (ui_project / "outputs" / "config_snapshots").mkdir(exist_ok=True)
    assert client.get("/api/runs/config_snapshots").status_code == 404


def test_review_decision_lifecycle(client: TestClient, ui_project: Path):
    edge_id = "SRC_00000001__SRC_00000002"
    invalid = client.put(
        "/api/review-decisions/test_run_current_dataset_dedupe/SRC_404__SRC_405",
        json={"action": "merge", "note": "not in queue", "reviewer_email": "analyst@example.com"},
    )
    assert invalid.status_code == 422

    missing_reviewer = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={"action": "merge", "note": "same shop"},
    )
    assert missing_reviewer.status_code == 422
    assert "reviewer_email is required" in missing_reviewer.json()["detail"]

    missing_note = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={"action": "needs_research", "reviewer_email": "analyst@example.com"},
    )
    assert missing_note.status_code == 422
    assert "reviewer_note is required" in missing_note.json()["detail"]

    invalid_override_action = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={
            "action": "separate",
            "reviewer_email": "analyst@example.com",
            "field_overrides": {"Postal_Code": "95826"},
        },
    )
    assert invalid_override_action.status_code == 422
    assert "field_overrides can only be saved with a Merge decision" in invalid_override_action.json()["detail"]

    saved = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={
            "action": "merge",
            "note": "same shop",
            "reviewer_email": "analyst@example.com",
            "field_overrides": {"Postal_Code": "95826", "Name": "Acme Heating"},
        },
    )
    assert saved.status_code == 200
    assert json.loads(saved.json()["decision"]["field_overrides_json"]) == {
        "Name": "Acme Heating",
        "Postal_Code": "95826",
    }

    decisions = client.get("/api/review-decisions/test_run_current_dataset_dedupe").json()
    assert decisions["count"] == 1
    assert decisions["decisions"][edge_id]["reviewer_action"] == "merge"

    detail = client.get("/api/runs/test_run_current_dataset_dedupe").json()
    assert detail["decision_counts"] == {"merge": 1}
    assert detail["match_decision_counts"]["review"] == 1

    exported = client.post("/api/review-decisions/test_run_current_dataset_dedupe/export").json()
    assert exported["row_count"] == 1

    finalized = client.post("/api/runs/test_run_current_dataset_dedupe/finalize").json()
    assert finalized["row_count"] == 1
    final_path = ui_project / "outputs" / "test_run_current_dataset_dedupe" / "final_unique_contractors.csv"
    final = pd.read_csv(final_path, dtype=str, keep_default_na=False)
    assert final.loc[0, "publication_status"] == "final_merged"
    assert final.loc[0, "source_record_count"] == "2"
    assert final.loc[0, "Postal_Code"] == "95826"
    assert final.loc[0, "review_field_override_count"] == "2"
    assert finalized["field_override_count"] == 2

    deleted = client.delete(f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}").json()
    assert deleted["removed"] is True


def test_review_decision_overwrite_to_separate_clears_field_overrides(client: TestClient):
    edge_id = "SRC_00000001__SRC_00000002"
    merge = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={
            "action": "merge",
            "reviewer_email": "analyst@example.com",
            "field_overrides": {"Name": "Acme Heating Corrected"},
        },
    )
    assert merge.status_code == 200
    assert json.loads(merge.json()["decision"]["field_overrides_json"]) == {"Name": "Acme Heating Corrected"}

    separate = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={"action": "separate", "reviewer_email": "analyst@example.com"},
    )

    assert separate.status_code == 200
    assert separate.json()["decision"]["reviewer_action"] == "separate"
    assert separate.json()["decision"]["field_overrides_json"] == ""


def test_review_decision_csv_sanitizes_formula_notes(client: TestClient, ui_project: Path):
    edge_id = "SRC_00000001__SRC_00000002"
    response = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={
            "action": "merge",
            "note": "=HYPERLINK(\"http://example.test\")",
            "reviewer_email": "analyst@example.com",
        },
    )

    assert response.status_code == 200
    decisions_path = ui_project / "outputs" / "test_run_current_dataset_dedupe" / "review_decisions.csv"
    decisions = pd.read_csv(decisions_path, dtype=str, keep_default_na=False)
    assert decisions.loc[0, "reviewer_note"].startswith("'=HYPERLINK")


def test_state_changing_review_routes_reject_running_run(client: TestClient, ui_project: Path):
    status_dir = ui_project / "outputs" / ".ui_run_status"
    status_dir.mkdir(exist_ok=True)
    (status_dir / "test_run_current_dataset_dedupe.json").write_text('{"status": "running"}\n', encoding="utf-8")
    edge_id = "SRC_00000001__SRC_00000002"

    save = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={"action": "merge", "reviewer_email": "analyst@example.com"},
    )
    finalize = client.post("/api/runs/test_run_current_dataset_dedupe/finalize")

    assert save.status_code == 409
    assert finalize.status_code == 409


def test_review_workbench_bulk_preview_and_apply(client: TestClient, ui_project: Path):
    run_id = "test_run_current_dataset_dedupe"
    review_path = ui_project / "outputs" / run_id / "review_queue.csv"
    review_queue = pd.read_csv(review_path, dtype=str, keep_default_na=False)
    base = review_queue.iloc[0].to_dict()
    extra_rows = [
        base
        | {
            "unique_id_l": "SRC_00000003",
            "unique_id_r": "SRC_00000004",
            "Name_l": "Bright HVAC",
            "Name_r": "Bright HVAC LLC",
            "match_probability": "0.93",
            "same_street_zip": "false",
            "same_phone": "true",
            "same_domain_zip": "true",
            "hard_conflict": "false",
            "decision_reason": "same_phone_and_name_similarity",
        },
        base
        | {
            "unique_id_l": "SRC_00000005",
            "unique_id_r": "SRC_00000006",
            "Name_l": "Capital Heating",
            "Name_r": "Capital Heating Inc",
            "match_probability": "0.96",
            "same_street_zip": "true",
            "same_phone": "false",
            "same_domain_zip": "false",
            "hard_conflict": "false",
            "decision_reason": "same_street_zip_and_name_similarity",
        },
        base
        | {
            "unique_id_l": "SRC_00000007",
            "unique_id_r": "SRC_00000008",
            "Name_l": "Conflict One",
            "Name_r": "Conflict Two",
            "match_probability": "0.99",
            "same_street_zip": "false",
            "same_phone": "true",
            "same_domain_zip": "false",
            "hard_conflict": "true",
            "decision_reason": "hard_conflict",
        },
        base
        | {
            "unique_id_l": "SRC_00000009",
            "unique_id_r": "SRC_00000010",
            "Name_l": "Weak A",
            "Name_r": "Weak B",
            "match_probability": "0.70",
            "same_street_zip": "false",
            "same_phone": "false",
            "same_domain_zip": "false",
            "hard_conflict": "false",
            "decision_reason": "weak_probability",
        },
    ]
    pd.concat([review_queue, pd.DataFrame(extra_rows)], ignore_index=True).to_csv(review_path, index=False)

    summary = client.get(f"/api/runs/{run_id}/review-workbench").json()
    lanes = {lane["id"]: lane for lane in summary["lanes"]}
    assert summary["review_open"] == 5
    assert summary["bulk_ready_open"] == 2
    assert summary["cluster_workload"]["review_clusters"] == 2
    assert {flag["column"] for flag in summary["conflict_flags"]} >= {
        "state_conflict",
        "postal_conflict",
        "address_conflict",
        "hard_conflict",
    }
    assert lanes["same_phone_or_domain"]["open_count"] == 1
    assert lanes["same_street_zip"]["open_count"] == 1
    assert lanes["strong_locator_weaker_name"]["open_count"] == 1
    assert lanes["conflict_review"]["open_count"] == 1
    assert lanes["weak_no_conflict"]["open_count"] == 1

    preview = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-preview",
        json={"lane_id": "same_phone_or_domain", "action": "merge", "limit": 5},
    )
    assert preview.status_code == 200
    preview_json = preview.json()
    assert preview_json["count"] == 1
    assert preview_json["sample"][0]["edge_id"] == "SRC_00000003__SRC_00000004"

    missing_reviewer = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-apply",
        json={
            "lane_id": "same_phone_or_domain",
            "action": "merge",
            "expected_count": 1,
            "expected_hash": preview_json["expected_hash"],
        },
    )
    assert missing_reviewer.status_code == 422
    assert "reviewer_email is required" in missing_reviewer.json()["detail"]

    missing_preview_count = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-apply",
        json={"lane_id": "same_phone_or_domain", "action": "merge", "reviewer_email": "analyst@example.com"},
    )
    assert missing_preview_count.status_code == 422
    assert "expected_count from bulk preview is required" in missing_preview_count.json()["detail"]

    stale = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-apply",
        json={
            "lane_id": "same_phone_or_domain",
            "action": "merge",
            "reviewer_email": "analyst@example.com",
            "expected_count": 2,
            "expected_hash": preview_json["expected_hash"],
        },
    )
    assert stale.status_code == 409

    stale_same_count = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-apply",
        json={
            "lane_id": "same_phone_or_domain",
            "action": "merge",
            "reviewer_email": "analyst@example.com",
            "expected_count": preview_json["expected_count"],
            "expected_hash": "not-the-previewed-hash",
        },
    )
    assert stale_same_count.status_code == 409

    applied = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-apply",
        json={
            "lane_id": "same_phone_or_domain",
            "action": "merge",
            "reviewer_email": "analyst@example.com",
            "expected_count": preview_json["expected_count"],
            "expected_hash": preview_json["expected_hash"],
        },
    )
    assert applied.status_code == 200
    assert applied.json()["applied_count"] == 1

    decisions = client.get(f"/api/review-decisions/{run_id}").json()
    assert decisions["count"] == 1
    assert decisions["decisions"]["SRC_00000003__SRC_00000004"]["reviewer_action"] == "merge"

    conflict_merge = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-preview",
        json={"lane_id": "conflict_review", "action": "merge"},
    )
    assert conflict_merge.status_code == 422
    assert "Bulk merge is blocked" in conflict_merge.json()["detail"]

    research_preview = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-preview",
        json={"lane_id": "strong_locator_weaker_name", "action": "needs_research"},
    ).json()
    missing_note = client.post(
        f"/api/runs/{run_id}/review-workbench/bulk-apply",
        json={
            "lane_id": "strong_locator_weaker_name",
            "action": "needs_research",
            "reviewer_email": "analyst@example.com",
            "expected_count": research_preview["expected_count"],
            "expected_hash": research_preview["expected_hash"],
        },
    )
    assert missing_note.status_code == 422
    assert "reviewer_note is required" in missing_note.json()["detail"]


def test_review_decision_hard_conflict_merge_requires_note(client: TestClient, ui_project: Path):
    review_path = ui_project / "outputs" / "test_run_current_dataset_dedupe" / "review_queue.csv"
    review_queue = pd.read_csv(review_path, dtype=str, keep_default_na=False)
    review_queue.loc[0, "hard_conflict"] = "true"
    review_queue.to_csv(review_path, index=False)

    edge_id = "SRC_00000001__SRC_00000002"
    missing_note = client.put(
        f"/api/review-decisions/test_run_current_dataset_dedupe/{edge_id}",
        json={"action": "merge", "reviewer_email": "analyst@example.com"},
    )

    assert missing_note.status_code == 422
    assert "hard-conflict" in missing_note.json()["detail"]


def test_concurrent_review_decision_writes_keep_both_edges(ui_project: Path):
    review_path = ui_project / "outputs" / "test_run_current_dataset_dedupe" / "review_queue.csv"
    review_queue = pd.read_csv(review_path, dtype=str, keep_default_na=False)
    second = review_queue.iloc[0].copy()
    second["unique_id_l"] = "SRC_00000003"
    second["unique_id_r"] = "SRC_00000004"
    second["decision_reason"] = "same_phone_and_name_similarity"
    pd.concat([review_queue, pd.DataFrame([second])], ignore_index=True).to_csv(review_path, index=False)

    def save(edge: str, action: str) -> int:
        with TestClient(create_app(project_root=ui_project)) as threaded_client:
            response = threaded_client.put(
                f"/api/review-decisions/test_run_current_dataset_dedupe/{edge}",
                json={"action": action, "reviewer_email": "analyst@example.com"},
            )
            return response.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(
            pool.map(
                lambda item: save(*item),
                [
                    ("SRC_00000001__SRC_00000002", "merge"),
                    ("SRC_00000003__SRC_00000004", "separate"),
                ],
            )
        )

    assert statuses == [200, 200]
    with TestClient(create_app(project_root=ui_project)) as check_client:
        decisions = check_client.get("/api/review-decisions/test_run_current_dataset_dedupe").json()
    assert decisions["count"] == 2
    assert decisions["decisions"]["SRC_00000001__SRC_00000002"]["reviewer_action"] == "merge"
    assert decisions["decisions"]["SRC_00000003__SRC_00000004"]["reviewer_action"] == "separate"


def test_compare_runs_reveal_not_found_and_websocket(client: TestClient, ui_project: Path):
    compare = client.get(
        "/api/runs/compare?left_id=test_run_current_dataset_dedupe&right_id=test_run_current_dataset_dedupe"
    ).json()
    assert compare["deltas"]["review_count"] == 0

    assert client.post("/api/reveal", json={"path": "Z:/not/a/real/path"}).status_code == 404
    outside_project = ui_project.parent / f"{ui_project.name}_outside_reveal.txt"
    outside_project.write_text("outside", encoding="utf-8")
    assert client.post("/api/reveal", json={"path": str(outside_project)}).status_code == 422

    with client.websocket_connect("/api/runs/test_run_current_dataset_dedupe/log") as websocket:
        message = websocket.receive_json()
        assert message["type"] == "line"
        complete = websocket.receive_json()
        assert complete["type"] == "complete"


def test_websocket_rejects_nonlocal_origin_and_invalid_run_id(client: TestClient):
    with pytest.raises(WebSocketDisconnect) as bad_origin:
        with client.websocket_connect(
            "/api/runs/test_run_current_dataset_dedupe/log",
            headers={"origin": "https://attacker.example"},
        ):
            pass
    assert bad_origin.value.code == 1008

    with pytest.raises(WebSocketDisconnect) as bad_run:
        with client.websocket_connect("/api/runs/not_a_valid_run/log"):
            pass
    assert bad_run.value.code == 1008


def test_websocket_ignores_process_log_path_outside_outputs(ui_project: Path):
    run_id = "outside_log_current_dataset_dedupe"
    run_dir = ui_project / "outputs" / run_id
    run_dir.mkdir(parents=True)
    pd.DataFrame([{"canonical_id": "DOE_LOC_000001", "Name": "Outside Log Fixture"}]).to_csv(
        run_dir / "clean_contractors.csv",
        index=False,
    )
    (run_dir / "validation_report.md").write_text("# Validation Report\n", encoding="utf-8")
    outside_log = ui_project.parent / "outside-process.log"
    outside_log.write_text("SECRET outside log line\n", encoding="utf-8")
    status_dir = ui_project / "outputs" / ".ui_run_status"
    status_dir.mkdir(exist_ok=True)
    (status_dir / f"{run_id}.json").write_text(
        json.dumps({"status": "completed", "process_log": str(outside_log)}) + "\n",
        encoding="utf-8",
    )
    client = TestClient(create_app(project_root=ui_project))

    with client.websocket_connect(f"/api/runs/{run_id}/log", headers={"origin": "http://127.0.0.1:7321"}) as websocket:
        message = websocket.receive_json()

    assert message["type"] == "complete"


def test_failed_run_status_metadata_is_not_listed_as_run(ui_project: Path):
    failed_run = ui_project / "outputs" / "failed_run_current_dataset_dedupe"
    failed_run.mkdir()
    (failed_run / "run.log").write_text("ERROR fixture failure\n", encoding="utf-8")
    status_dir = ui_project / "outputs" / ".ui_run_status"
    status_dir.mkdir()
    (status_dir / "failed_run_current_dataset_dedupe.json").write_text(
        '{"status": "failed", "returncode": 1}\n',
        encoding="utf-8",
    )
    client = TestClient(create_app(project_root=ui_project))

    runs = client.get("/api/runs").json()
    ids = {run["id"] for run in runs}
    assert ".ui_run_status" not in ids
    failed = next(run for run in runs if run["id"] == "failed_run_current_dataset_dedupe")
    assert failed["status"] == "failed"

    with client.websocket_connect("/api/runs/failed_run_current_dataset_dedupe/log") as websocket:
        assert websocket.receive_json()["type"] == "line"
        complete = websocket.receive_json()
        assert complete["type"] == "complete"
        assert complete["status"] == "failed"


def test_failed_ui_status_overrides_complete_artifacts(client: TestClient, ui_project: Path):
    status_dir = ui_project / "outputs" / ".ui_run_status"
    status_dir.mkdir(exist_ok=True)
    (status_dir / "test_run_current_dataset_dedupe.json").write_text(
        '{"status": "failed", "returncode": 1, "error": "CLI failed after writing partial artifacts."}\n',
        encoding="utf-8",
    )

    detail = client.get("/api/runs/test_run_current_dataset_dedupe").json()
    assert detail["status"] == "failed"


def test_recovered_running_status_tails_log_until_artifacts_complete(ui_project: Path):
    run_id = "recovered_active_current_dataset_dedupe"
    run_dir = ui_project / "outputs" / run_id
    run_dir.mkdir(parents=True)
    (run_dir / "input_profile.json").write_text(
        '{"row_count": 2, "column_count": 19, "source_file": "data/raw/current_dataset/tiny.csv"}\n',
        encoding="utf-8",
    )
    (run_dir / "run.log").write_text("INFO recovered line\n", encoding="utf-8")
    status_dir = ui_project / "outputs" / ".ui_run_status"
    status_dir.mkdir(exist_ok=True)
    process_log = status_dir / f"{run_id}.process.log"
    process_log.write_text("Command: recovered fixture\n", encoding="utf-8")
    (status_dir / f"{run_id}.json").write_text(
        json.dumps({"status": "running", "process_log": str(process_log), "pid": 999999}) + "\n",
        encoding="utf-8",
    )
    client = TestClient(create_app(project_root=ui_project))

    detail = client.get(f"/api/runs/{run_id}").json()
    assert detail["status"] == "running"

    def read_stream() -> list[dict[str, object]]:
        with client.websocket_connect(f"/api/runs/{run_id}/log") as websocket:
            return [websocket.receive_json(), websocket.receive_json()]

    with ThreadPoolExecutor(max_workers=1) as executor:
        future = executor.submit(read_stream)
        time.sleep(0.3)
        pd.DataFrame([{"canonical_id": "DOE_LOC_000001", "Name": "Recovered Heating"}]).to_csv(
            run_dir / "clean_contractors.csv",
            index=False,
        )
        (run_dir / "validation_report.md").write_text(
            "\n".join(
                [
                    "# Validation Report",
                    "",
                    "## Command",
                    "",
                    "```powershell",
                    "contractor-cleanup dedupe-current --timestamp recovered_active",
                    "```",
                    "",
                ]
            ),
            encoding="utf-8",
        )
        messages = future.result(timeout=5)

    assert messages[0] == {"type": "line", "line": "INFO recovered line"}
    assert messages[1]["type"] == "complete"
    assert messages[1]["status"] == "completed"
    assert messages[1]["summary"]["status"] == "complete"


def test_start_and_cancel_run_are_wrapped(client: TestClient, ui_project: Path, monkeypatch: pytest.MonkeyPatch):
    class FakeProcess:
        returncode = None

        def poll(self):
            return None

        def terminate(self):
            self.returncode = -15

    launched: dict[str, object] = {}

    def fake_popen(command, **kwargs):
        launched["command"] = command
        launched["cwd"] = kwargs.get("cwd")
        return FakeProcess()

    monkeypatch.setattr("contractor_cleanup.ui.services.subprocess.Popen", fake_popen)

    original_source_path = client.get("/api/source").json()["path"]
    alternate_source = ui_project / "data" / "raw" / "current_dataset" / "zz_selected_source.csv"
    pd.DataFrame([_source_row("DOE_3", "Selected Source Heating")]).to_csv(alternate_source, index=False)

    started = client.post(
        "/api/runs",
        json={"label": "api_test", "limit_rows": 500, "source_path": str(alternate_source)},
    ).json()
    assert started["run_id"] == "api_test_current_dataset_dedupe"
    assert "--limit-rows 500" in started["command"]
    assert str(alternate_source) in started["command"]
    assert original_source_path not in started["command"]
    assert launched["command"][:3] == [sys.executable, "-m", "contractor_cleanup"]
    assert "--input" in launched["command"]
    assert str(alternate_source) in launched["command"]
    status_path = ui_project / "outputs" / ".ui_run_status" / "api_test_current_dataset_dedupe.json"
    status = json.loads(status_path.read_text(encoding="utf-8"))
    process_log = Path(status["process_log"])
    assert process_log.exists()
    assert "contractor_cleanup dedupe-current" in process_log.read_text(encoding="utf-8")

    invalid_source = client.post("/api/runs", json={"label": "bad_source", "source_path": "C:/not/raw/input.csv"})
    assert invalid_source.status_code == 422

    traversal_source = client.post(
        "/api/runs",
        json={
            "label": "bad_traversal",
            "source_path": str(ui_project / "data" / "raw" / "current_dataset" / ".." / "outside.csv"),
        },
    )
    assert traversal_source.status_code == 422

    bad_shape = ui_project / "data" / "raw" / "current_dataset" / "bad_shape.csv"
    pd.DataFrame([{"Name": "Missing required columns"}]).to_csv(bad_shape, index=False)
    invalid_shape = client.post("/api/runs", json={"label": "bad_shape", "source_path": str(bad_shape)})
    assert invalid_shape.status_code == 422
    assert "expected DOE contractor format" in invalid_shape.json()["detail"]

    cancelled = client.post("/api/runs/api_test_current_dataset_dedupe/cancel").json()
    assert cancelled["cancelled"] is True


def test_run_preview_uses_full_command_and_unique_label(client: TestClient, ui_project: Path):
    existing = ui_project / "outputs" / "api_test_current_dataset_dedupe"
    existing.mkdir(parents=True)
    source_path = client.get("/api/source").json()["path"]

    preview = client.post(
        "/api/runs/preview",
        json={"label": "api_test", "limit_rows": 500, "source_path": source_path},
    ).json()

    assert preview["run_id"] == "api_test_02_current_dataset_dedupe"
    assert preview["timestamp"] == "api_test_02"
    assert preview["requested_timestamp"] == "api_test"
    assert preview["label_adjusted"] is True
    assert str(ui_project / "config" / "splink_current_dataset.yml") in preview["command"]
    assert str(ui_project / "config" / "survivor_rules.yml") in preview["command"]
    assert str(ui_project / "config" / "known_examples.yml") in preview["command"]
    assert str(ui_project / "outputs") in preview["command"]
    assert "--limit-rows 500" in preview["command"]
    assert str(source_path) in preview["command"]


def test_early_run_failure_without_run_folder_returns_safe_summary(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    class FailedProcess:
        pid = 12345

        def poll(self):
            return 1

    monkeypatch.setattr("contractor_cleanup.ui.services.subprocess.Popen", lambda *args, **kwargs: FailedProcess())

    source_path = client.get("/api/source").json()["path"]
    started = client.post("/api/runs", json={"label": "early_fail", "source_path": source_path}).json()

    with client.websocket_connect(f"/api/runs/{started['run_id']}/log") as websocket:
        messages = []
        for _ in range(5):
            message = websocket.receive_json()
            messages.append(message)
            if message["type"] == "complete":
                break
    complete = next(message for message in messages if message["type"] == "complete")

    assert complete["type"] == "complete"
    assert complete["status"] == "failed"
    summary = complete["summary"]
    assert summary["id"] == "early_fail_current_dataset_dedupe"
    assert summary["source_row_count"] == 0
    assert summary["review_count"] == 0
    assert summary["error"] == "Run folder was not created."
    assert summary["ui_status"]["process_log"].endswith("early_fail_current_dataset_dedupe.process.log")
    assert "contractor_cleanup dedupe-current" in summary["ui_status"]["process_log_tail"]


def test_start_run_missing_source_returns_404(tmp_path: Path):
    (tmp_path / "config").mkdir()
    source_config = Path(__file__).resolve().parents[1] / "config"
    for filename in ["splink_current_dataset.yml", "survivor_rules.yml", "known_examples.yml"]:
        shutil.copy2(source_config / filename, tmp_path / "config" / filename)
    client = TestClient(create_app(project_root=tmp_path))

    assert client.post("/api/runs", json={"label": "missing"}).status_code == 404
