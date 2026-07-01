"""Tests for command-line failure behavior."""

from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys

import pandas as pd


def _env() -> dict[str, str]:
    env = os.environ.copy()
    src = Path(__file__).resolve().parents[1] / "src"
    env["PYTHONPATH"] = str(src) if not env.get("PYTHONPATH") else f"{src}{os.pathsep}{env['PYTHONPATH']}"
    return env


def test_python_module_propagates_finalize_failure_exit_code(tmp_path: Path):
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "contractor_cleanup",
            "finalize-run",
            "--run-dir",
            str(tmp_path / "missing_run"),
        ],
        cwd=Path(__file__).resolve().parents[1],
        env=_env(),
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode == 1
    assert "Run could not be finalized" in result.stderr


def test_limit_rows_rejects_zero_before_running_pipeline():
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "contractor_cleanup",
            "dedupe-current",
            "--limit-rows",
            "0",
        ],
        cwd=Path(__file__).resolve().parents[1],
        env=_env(),
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode == 2
    assert "must be greater than or equal to 1" in result.stderr


def test_missing_input_fails_before_creating_run_dir(tmp_path: Path):
    output_dir = tmp_path / "outputs"
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "contractor_cleanup",
            "dedupe-current",
            "--input",
            str(tmp_path / "missing.csv"),
            "--output-dir",
            str(output_dir),
        ],
        cwd=Path(__file__).resolve().parents[1],
        env=_env(),
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode == 1
    assert "Input CSV was not found" in result.stderr
    assert not output_dir.exists()


def test_ack_cluster_review_writes_audited_decision(tmp_path: Path):
    run_dir = tmp_path / "run_current_dataset_dedupe"
    run_dir.mkdir()
    pd.DataFrame(
        [
            {
                "run_cluster_id": "RUN_CLUSTER_000001",
                "requires_review": "True",
                "review_reasons": "low_name_auto_edge",
                "auto_review_reason_count": "0",
            }
        ]
    ).to_csv(run_dir / "cluster_summary.csv", index=False)

    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "contractor_cleanup",
            "ack-cluster-review",
            "--run-dir",
            str(run_dir),
            "--run-cluster-id",
            "RUN_CLUSTER_000001",
            "--reviewer-email",
            "analyst@example.com",
            "--note",
            "Reviewed match evidence and accept the automatic cluster.",
        ],
        cwd=Path(__file__).resolve().parents[1],
        env=_env(),
        text=True,
        capture_output=True,
        check=False,
    )

    assert result.returncode == 0
    decisions = pd.read_csv(run_dir / "cluster_review_decisions.csv", dtype=str, keep_default_na=False)
    assert decisions.loc[0, "run_cluster_id"] == "RUN_CLUSTER_000001"
    assert decisions.loc[0, "reviewer_action"] == "accept_cluster"
    assert decisions.loc[0, "review_reasons"] == "low_name_auto_edge"
