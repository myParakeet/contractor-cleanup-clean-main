"""Tests for input safeguards, run folders, config validation, and CSV output."""

from pathlib import Path

import pandas as pd
import pytest

from contractor_cleanup.ingest import REQUIRED_COLUMNS, read_source_csv
from contractor_cleanup.outputs import write_dataframe
from contractor_cleanup.paths import PROJECT_ROOT, project_display_path
from contractor_cleanup.utils import load_yaml, make_run_dir
from contractor_cleanup.validation import write_validation_report


def _minimal_input_row() -> dict[str, str]:
    """Create the smallest valid source row for ingest tests."""
    return {column: "" for column in REQUIRED_COLUMNS} | {
        "DOE Unique Number": "DOE_1",
        "Name": "Example Heating",
        "Category": "hvac contractor",
    }


def test_read_source_csv_rejects_empty_input(tmp_path: Path):
    path = tmp_path / "empty.csv"
    pd.DataFrame(columns=REQUIRED_COLUMNS).to_csv(path, index=False)

    with pytest.raises(ValueError, match="contains no rows"):
        read_source_csv(path)


def test_read_source_csv_uses_relative_project_path_for_default_raw_input(tmp_path: Path):
    path = tmp_path / "input.csv"
    pd.DataFrame([_minimal_input_row()]).to_csv(path, index=False)

    df, metadata = read_source_csv(path)

    assert len(df) == 1
    assert metadata.source_file == str(path)


def test_project_display_path_relativizes_project_paths(tmp_path: Path):
    project_path = PROJECT_ROOT / "outputs" / "example.csv"

    assert project_display_path(project_path) == str(Path("outputs") / "example.csv")
    assert project_display_path(tmp_path / "external.csv") == str(tmp_path / "external.csv")


def test_make_run_dir_auto_suffixes_existing_timestamp(tmp_path: Path):
    first = make_run_dir(tmp_path, "current_dataset_dedupe", timestamp="smoke_test")
    second = make_run_dir(tmp_path, "current_dataset_dedupe", timestamp="smoke_test")

    assert first.name == "smoke_test_current_dataset_dedupe"
    assert second.name == "smoke_test_current_dataset_dedupe_02"


def test_make_run_dir_rejects_pathlike_timestamp(tmp_path: Path):
    with pytest.raises(ValueError, match="Run timestamp"):
        make_run_dir(tmp_path, "current_dataset_dedupe", timestamp="../outside")


def test_write_dataframe_sanitizes_excel_formula_cells(tmp_path: Path):
    # Reviewers often open CSVs in Excel, so formula-like text must be escaped
    # without damaging legitimate numeric values such as longitudes and phones.
    output = tmp_path / "out.csv"
    write_dataframe(
        output,
        pd.DataFrame(
            [
                {
                    "Name": "=cmd",
                    "Suspicious": "+cmd",
                    "Longitude": "-121.0",
                    "Phone": "+16267958880",
                }
            ]
        ),
    )

    text = output.read_text(encoding="utf-8")

    assert "'=cmd" in text
    assert "'+cmd" in text
    assert "-121.0" in text
    assert "'-121.0" not in text
    assert "+16267958880" in text
    assert "'+16267958880" not in text


def test_load_yaml_rejects_unknown_config_keys(tmp_path: Path):
    config = tmp_path / "splink_current_dataset.yml"
    config.write_text("auto_match_probabilty: 0.9\n", encoding="utf-8")

    with pytest.raises(ValueError, match="Unknown top-level config keys"):
        load_yaml(config)


def test_load_yaml_rejects_unknown_splink_link_type(tmp_path: Path):
    config = tmp_path / "splink_current_dataset.yml"
    config.write_text("link_type: self_link\n", encoding="utf-8")

    with pytest.raises(ValueError, match="link_type"):
        load_yaml(config)


def test_load_yaml_accepts_reproducibility_controls(tmp_path: Path):
    config = tmp_path / "splink_current_dataset.yml"
    config.write_text(
        "\n".join(
            [
                "training:",
                "  em_convergence: 0.0001",
                "  max_iterations: 25",
                "runtime:",
                "  duckdb_threads: 1",
                "",
            ]
        ),
        encoding="utf-8",
    )

    loaded = load_yaml(config)

    assert loaded["runtime"]["duckdb_threads"] == 1


def test_load_yaml_rejects_invalid_duckdb_thread_count(tmp_path: Path):
    config = tmp_path / "splink_current_dataset.yml"
    config.write_text("runtime:\n  duckdb_threads: 0\n", encoding="utf-8")

    with pytest.raises(ValueError, match="duckdb_threads"):
        load_yaml(config)


def test_validation_report_escapes_command_fences(tmp_path: Path):
    metadata = type(
        "Metadata",
        (),
        {
            "source_file": "data/raw/input.csv",
            "encoding": "utf-8-sig",
            "input_file_sha256": "abc",
            "row_count": 1,
        },
    )()

    write_validation_report(
        run_dir=tmp_path,
        command="python -m contractor_cleanup ```",
        metadata=metadata,
        normalized=pd.DataFrame(),
        match_edges=pd.DataFrame(),
        clean_contractors=pd.DataFrame(),
        source_to_canonical=pd.DataFrame(),
        cluster_summary=pd.DataFrame(),
        review_queue=pd.DataFrame(),
        candidate_counts=pd.DataFrame(),
        known_examples=pd.DataFrame(),
        splink_config={
            "training": {"random_seed": 99, "em_convergence": 0.002, "max_iterations": 7},
            "runtime": {"duckdb_threads": 1},
        },
        canonical_registry_path=PROJECT_ROOT / "data" / "reference" / "canonical_id_registry.csv",
        warnings=[],
    )

    text = (tmp_path / "validation_report.md").read_text(encoding="utf-8")

    assert "python -m contractor_cleanup ` ` `" in text
    assert "Splink Reproducibility" in text
    assert "| u_sampling_seed | 99 |" in text
    assert "| max_iterations | 7 |" in text
    assert f"| registry path | {Path('data') / 'reference' / 'canonical_id_registry.csv'} |" in text
