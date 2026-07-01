"""Backend helpers for the local Contractor Cleanup web UI.

The UI is deliberately a wrapper around the existing pipeline. This module
knows how to discover source/config/output files, launch the canonical CLI, and
parse generated artifacts for display. It does not duplicate matching or
clustering logic.
"""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
import csv
import hashlib
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import threading
from typing import Any, Iterable, Iterator

import duckdb
import pandas as pd
from ruamel.yaml import YAML

from contractor_cleanup.finalize import finalize_run
from contractor_cleanup.ingest import REQUIRED_COLUMNS, profile_dataframe, read_source_csv
from contractor_cleanup.outputs import write_dataframe
from contractor_cleanup.paths import PROJECT_ROOT
from contractor_cleanup.survivor import build_clean_contractors
from contractor_cleanup.utils import file_sha256, load_yaml, validate_config


RUN_SUFFIX = "_current_dataset_dedupe"
UI_RUN_STATUS_DIR = ".ui_run_status"
CONFIG_FILENAMES = (
    "splink_current_dataset.yml",
    "survivor_rules.yml",
    "known_examples.yml",
)
REVIEW_DECISION_COLUMNS = [
    "unique_id_l",
    "unique_id_r",
    "decision_reason",
    "reviewer_action",
    "reviewer_note",
    "reviewer_email",
    "decided_at_iso",
    "field_overrides_json",
]
REVIEW_ACTIONS = {"merge", "separate", "needs_research", "defer"}
REVIEW_FIELD_OVERRIDE_COLUMNS = [
    {"column": "Name", "label": "Name"},
    {"column": "Category", "label": "Category"},
    {"column": "Full_Address", "label": "Full address"},
    {"column": "Street_Number", "label": "Street number"},
    {"column": "Street_Name", "label": "Street name"},
    {"column": "Apartment", "label": "Apartment"},
    {"column": "City_Locality", "label": "City"},
    {"column": "State_Province", "label": "State"},
    {"column": "Postal_Code", "label": "ZIP"},
    {"column": "Country", "label": "Country"},
    {"column": "Phone", "label": "Phone"},
    {"column": "Website", "label": "Website"},
    {"column": "Updated", "label": "Updated"},
]
REVIEW_FIELD_OVERRIDE_NAMES = {item["column"] for item in REVIEW_FIELD_OVERRIDE_COLUMNS}
REVIEW_CONFLICT_COLUMNS = {
    "hard_conflict",
    "address_conflict",
    "state_conflict",
    "postal_conflict",
    "phone_conflict",
    "website_conflict",
    "domain_conflict",
    "street_conflict",
}
REVIEW_CONFLICT_FLAG_DEFINITIONS = [
    {
        "column": "state_conflict",
        "label": "State conflict",
        "meaning": "Both rows have state values and the states differ.",
        "operator_action": "Review the pair manually. Separate unless other evidence proves the same contractor/location.",
    },
    {
        "column": "postal_conflict",
        "label": "ZIP conflict",
        "meaning": "Both rows have ZIP values and the ZIP values differ.",
        "operator_action": "Review manually. A merge needs strong supporting evidence such as the same phone or same registered domain.",
    },
    {
        "column": "address_conflict",
        "label": "Address conflict",
        "meaning": "The pair has a state conflict or ZIP conflict.",
        "operator_action": "Use the Pair review screen; do not bulk merge this evidence lane.",
    },
    {
        "column": "hard_conflict",
        "label": "Hard locator conflict",
        "meaning": "State differs, or ZIP differs without same-phone or same-domain support.",
        "operator_action": "Bulk merge is blocked. Pair-by-pair merge requires a reviewer note.",
    },
    {
        "column": "phone_conflict",
        "label": "Phone conflict",
        "meaning": "A future or custom run flagged incompatible phone evidence.",
        "operator_action": "Review manually before merging.",
    },
    {
        "column": "website_conflict",
        "label": "Website conflict",
        "meaning": "A future or custom run flagged incompatible website evidence.",
        "operator_action": "Review manually before merging.",
    },
    {
        "column": "domain_conflict",
        "label": "Domain conflict",
        "meaning": "A future or custom run flagged incompatible registered-domain evidence.",
        "operator_action": "Review manually before merging.",
    },
    {
        "column": "street_conflict",
        "label": "Street conflict",
        "meaning": "A future or custom run flagged incompatible street evidence.",
        "operator_action": "Review manually before merging.",
    },
]
REVIEW_BULK_LANES = [
    {
        "id": "strong_no_conflict",
        "label": "Strong probability, no locator conflict",
        "description": "Open pairs at or above 98% match probability with no conflict flags.",
        "suggested_action": "merge",
        "guardrail": "No hard, address, state, postal, phone, website, domain, or street conflict flags.",
    },
    {
        "id": "same_street_zip",
        "label": "Same street and ZIP",
        "description": "Open pairs at or above 95% match probability where street and ZIP evidence agree.",
        "suggested_action": "merge",
        "guardrail": "Requires same_street_zip and no conflict flags.",
    },
    {
        "id": "same_phone_or_domain",
        "label": "Shared phone or domain",
        "description": "Open pairs at or above 90% match probability with phone or website-domain support.",
        "suggested_action": "merge",
        "guardrail": "Requires same_phone or same_domain_zip and no conflict flags.",
    },
    {
        "id": "weak_no_conflict",
        "label": "Weak probability, no conflict",
        "description": "Open pairs below 80% match probability with no conflict flags.",
        "suggested_action": "separate",
        "guardrail": "Useful for clearing unlikely pairs after sampling the evidence.",
    },
    {
        "id": "strong_locator_weaker_name",
        "label": "Strong locator, weaker name",
        "description": "Pairs queued because locator evidence is strong but name similarity was weaker.",
        "suggested_action": "needs_research",
        "guardrail": "Best handled as a research lane unless the sampled names are clearly the same entity.",
    },
    {
        "id": "conflict_review",
        "label": "Locator conflicts",
        "description": "Open pairs with hard, address, state, postal, phone, website, domain, or street conflicts.",
        "suggested_action": "needs_research",
        "guardrail": "Bulk merge is blocked for this lane.",
    },
]
UI_ACTIVE_STATUSES = {"starting", "running", "cancel_requested"}
UI_TERMINAL_STATUSES = {"completed", "complete", "failed", "cancelled", "incomplete"}
ALLOWED_BLOCKING_COLUMNS = {
    "name_norm",
    "postal5",
    "street_number_norm",
    "street_name_norm",
    "phone_match_key",
    "website_registered_domain",
    "city_norm",
    "state_norm",
    "name_prefix",
}
ARTIFACT_DESCRIPTIONS = {
    "clean_contractors.csv": "Draft canonical contractor rows after automatic duplicate clusters are collapsed.",
    "final_unique_contractors.csv": "Final unique contractor rows after approved review decisions are applied.",
    "final_source_to_canonical.csv": "Traceability map from every source row to the final unique contractor row.",
    "finalization_report.md": "Auditable report for the review-decision apply step.",
    "review_queue.csv": "Pairs that need a human decision before they should be merged or separated.",
    "review_decisions.csv": "Reviewer decisions saved by the UI for this run.",
    "cluster_review_decisions.csv": "Reviewer acknowledgements for cluster-level review reasons.",
    "cluster_summary.csv": "One row per proposed canonical contractor cluster.",
    "match_edges.csv": "All candidate pairs scored and classified by the pipeline.",
    "source_to_canonical.csv": "Traceability map from every source row to its proposed canonical row.",
    "candidate_counts_by_blocking_rule.csv": "Candidate-pair counts produced by each blocking rule.",
    "known_example_validation.csv": "Seed-example checks for expected candidate and auto-duplicate pairs.",
    "validation_report.md": "Auditable run report with command, counts, warnings, and dependency versions.",
    "run.log": "Timestamped pipeline log for this run.",
    "input_profile.json": "Detected source shape, columns, encoding, and hash.",
    "splink_settings_resolved.json": "Resolved Splink settings used by the canonical pipeline.",
    "splink_current_dataset.yml": "Copy of the matching configuration used by this run.",
    "survivor_rules.yml": "Copy of the survivor-selection rules used by this run.",
    "known_examples.yml": "Copy of the known-example validation config used by this run.",
    "canonical_id_registry_proposals.csv": "Proposed canonical IDs generated for registry review.",
    "canonical_id_registry.csv": "Canonical ID registry copy used as input for this run.",
    "normalized_input.csv": "Normalized source rows written for audit and debugging.",
    "normalized_input.parquet": "Parquet copy of normalized source rows for efficient analysis.",
    "splink_model_diagnostics": "Optional Splink diagnostics folder when diagnostics are enabled.",
}
PREVIEWABLE_CSV_ARTIFACTS = {
    "candidate_counts_by_blocking_rule.csv",
    "canonical_id_registry.csv",
    "canonical_id_registry_proposals.csv",
    "clean_contractors.csv",
    "cluster_summary.csv",
    "final_source_to_canonical.csv",
    "final_unique_contractors.csv",
    "known_example_validation.csv",
    "match_edges.csv",
    "normalized_input.csv",
    "cluster_review_decisions.csv",
    "review_decisions.csv",
    "review_queue.csv",
    "source_to_canonical.csv",
}


_PATH_LOCKS_GUARD = threading.Lock()
_PATH_LOCKS: dict[str, threading.Lock] = {}


def _lock_for_path(path: Path) -> threading.Lock:
    key = str(path.resolve(strict=False))
    with _PATH_LOCKS_GUARD:
        lock = _PATH_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _PATH_LOCKS[key] = lock
        return lock


@contextmanager
def _locked_path(path: Path) -> Iterator[None]:
    lock = _lock_for_path(path)
    lock.acquire()
    try:
        yield
    finally:
        lock.release()


def _temp_sibling(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    return path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    temp_path = _temp_sibling(path)
    try:
        with temp_path.open("w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, sort_keys=True)
            handle.write("\n")
        os.replace(temp_path, path)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def _atomic_dump_yaml(yaml: YAML, path: Path, document: Any) -> None:
    temp_path = _temp_sibling(path)
    try:
        with temp_path.open("w", encoding="utf-8") as handle:
            yaml.dump(document, handle)
        os.replace(temp_path, path)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def _atomic_copy2(source_path: Path, target_path: Path) -> None:
    temp_path = _temp_sibling(target_path)
    try:
        shutil.copy2(source_path, temp_path)
        os.replace(temp_path, target_path)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def slugify_label(value: str | None) -> str:
    """Return a CLI-safe timestamp label accepted by make_run_dir."""
    text = (value or "").strip()
    if not text:
        text = datetime.now().strftime("%Y%m%d_%H%M%S")
    text = re.sub(r"[^A-Za-z0-9_.-]+", "_", text).strip("._-")
    if not text:
        text = datetime.now().strftime("%Y%m%d_%H%M%S")
    if not re.match(r"^[A-Za-z0-9]", text):
        text = f"run_{text}"
    return text[:80]


def python_subprocess_env() -> dict[str, str]:
    """Ensure `python -m contractor_cleanup` works from temp project roots."""
    env = os.environ.copy()
    src_root = Path(__file__).resolve().parents[2]
    existing = env.get("PYTHONPATH")
    env["PYTHONPATH"] = str(src_root) if not existing else f"{src_root}{os.pathsep}{existing}"
    return env


def edge_id(left: Any, right: Any) -> str:
    return f"{left}__{right}"


def split_edge_id(value: str) -> tuple[str, str]:
    if "__" not in value:
        raise ValueError("edge_id must use the form unique_id_l__unique_id_r")
    left, right = value.split("__", 1)
    if not left or not right:
        raise ValueError("edge_id must contain both source IDs")
    return left, right


def to_plain(value: Any) -> Any:
    """Convert ruamel containers and pandas scalars into JSON-safe objects."""
    if isinstance(value, dict):
        return {str(key): to_plain(item) for key, item in value.items()}
    if isinstance(value, list):
        return [to_plain(item) for item in value]
    if not isinstance(value, (tuple, str, bytes)):
        try:
            if pd.isna(value):
                return ""
        except (TypeError, ValueError):
            pass
    return value


def json_rows(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    output: list[dict[str, Any]] = []
    for row in rows:
        output.append({str(key): "" if value is None else value for key, value in row.items()})
    return output


@dataclass(frozen=True)
class UiPaths:
    """Project paths used by the UI.

    Tests can build an app against a temporary project root while production
    uses the package's PROJECT_ROOT.
    """

    root: Path

    @classmethod
    def from_root(cls, root: Path | str | None = None) -> "UiPaths":
        return cls(Path(root or PROJECT_ROOT).resolve())

    @property
    def current_dataset_dir(self) -> Path:
        return self.root / "data" / "raw" / "current_dataset"

    @property
    def default_source(self) -> Path:
        return self.current_dataset_dir / (
            "2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - "
            "Points of Interest.csv"
        )

    @property
    def outputs_dir(self) -> Path:
        return self.root / "outputs"

    @property
    def config_dir(self) -> Path:
        return self.root / "config"

    @property
    def canonical_registry(self) -> Path:
        return self.root / "data" / "reference" / "canonical_id_registry.csv"

    def config_path(self, filename: str) -> Path:
        if filename not in CONFIG_FILENAMES:
            raise KeyError(f"Unknown config file: {filename}")
        return self.config_dir / filename

    def source_candidates(self) -> list[Path]:
        if not self.current_dataset_dir.exists():
            return []
        return sorted(self.current_dataset_dir.glob("*.csv"))

    def selected_source(self) -> Path:
        candidates = self.source_candidates()
        if self.default_source.exists():
            return self.default_source
        if len(candidates) == 1:
            return candidates[0]
        return self.default_source

    def source_from_request(self, source_path: str | None = None) -> Path:
        if not source_path:
            return self.selected_source()
        requested = Path(source_path).resolve()
        allowed = {candidate.resolve() for candidate in self.source_candidates()}
        if requested not in allowed:
            raise ValueError("Source dataset must be one of the CSV files under data/raw/current_dataset/.")
        return requested

    def run_dir(self, run_id: str) -> Path:
        path = self.run_path(run_id)
        if not path.is_dir():
            raise FileNotFoundError(run_id)
        return path

    def run_path(self, run_id: str) -> Path:
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", run_id):
            raise FileNotFoundError(run_id)
        if not run_id.endswith(RUN_SUFFIX):
            raise FileNotFoundError(run_id)
        path = (self.outputs_dir / run_id).resolve()
        outputs_root = self.outputs_dir.resolve()
        if outputs_root not in path.parents and path != outputs_root:
            raise FileNotFoundError(run_id)
        return path


class BulkReviewConflictError(ValueError):
    """Raised when a bulk review apply no longer matches the previewed count."""


class RunStateConflictError(ValueError):
    """Raised when a write action targets an active or incomplete run."""


def source_info(paths: UiPaths) -> dict[str, Any]:
    lineage_columns = {"source_record_id", "source_row_number", "source_file", "input_file_sha256", "unique_id"}

    def raw_columns(columns: Iterable[str]) -> list[str]:
        return [str(column).strip() for column in columns if str(column).strip() and str(column).strip() not in lineage_columns]

    def header_columns(candidate: Path) -> list[str]:
        for encoding in ["utf-8-sig", "cp1252"]:
            try:
                header = pd.read_csv(candidate, dtype=str, keep_default_na=False, encoding=encoding, nrows=0)
                return raw_columns(header.columns)
            except UnicodeDecodeError:
                continue
            except Exception:
                return []
        return []

    def format_status(columns: Iterable[str] | None = None, error: str | None = None) -> dict[str, Any]:
        observed = raw_columns(columns if columns is not None else [])
        missing = [column for column in REQUIRED_COLUMNS if column not in observed]
        extra = [column for column in observed if column not in REQUIRED_COLUMNS]
        valid = not missing and not error
        if valid and extra:
            message = f"Required DOE contractor columns are present; {len(extra)} extra columns will be preserved."
        elif valid:
            message = "Matches expected DOE contractor CSV format."
        elif missing:
            message = f"Missing {len(missing)} required DOE contractor columns."
        else:
            message = error or "Unable to verify source CSV format."
        return {
            "valid": valid,
            "status": "valid" if valid else "invalid",
            "message": message,
            "required_columns": REQUIRED_COLUMNS,
            "expected_column_count": len(REQUIRED_COLUMNS),
            "missing_required_columns": missing,
            "extra_columns": extra,
        }

    path = paths.selected_source()
    candidates = [str(item) for item in paths.source_candidates()]
    candidate_details: list[dict[str, Any]] = []
    for candidate in paths.source_candidates():
        detail: dict[str, Any] = {
            "path": str(candidate),
            "last_modified": datetime.fromtimestamp(candidate.stat().st_mtime).isoformat(timespec="seconds"),
        }
        try:
            candidate_df, candidate_metadata = read_source_csv(candidate)
            detail.update(
                {
                    "exists": True,
                    "sha256": candidate_metadata.input_file_sha256,
                    "encoding": candidate_metadata.encoding,
                    "row_count": candidate_metadata.row_count,
                    "column_count": candidate_metadata.column_count,
                    "format": format_status(candidate_df.columns),
                    "error": None,
                }
            )
        except Exception as exc:  # pragma: no cover - defensive metadata for malformed candidates
            columns = header_columns(candidate)
            detail.update(
                {
                    "exists": True,
                    "sha256": file_sha256(candidate),
                    "encoding": None,
                    "row_count": None,
                    "column_count": None,
                    "format": format_status(columns, error=str(exc)),
                    "error": str(exc),
                }
            )
        candidate_details.append(detail)
    if not path.exists():
        return {
            "path": str(path),
            "directory": str(paths.current_dataset_dir),
            "exists": False,
            "candidates": candidates,
            "candidate_details": candidate_details,
            "sha256": None,
            "encoding": None,
            "row_count": None,
            "column_count": None,
            "last_modified": None,
            "format": format_status(error="No source CSV was found under data/raw/current_dataset/."),
            "error": "No source CSV was found under data/raw/current_dataset/.",
        }
    try:
        df, metadata = read_source_csv(path)
        return {
            "path": str(path),
            "directory": str(paths.current_dataset_dir),
            "exists": True,
            "candidates": candidates,
            "candidate_details": candidate_details,
            "sha256": metadata.input_file_sha256,
            "encoding": metadata.encoding,
            "row_count": metadata.row_count,
            "column_count": metadata.column_count,
            "last_modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds"),
            "format": format_status(df.columns),
            "error": None,
        }
    except Exception as exc:  # pragma: no cover - exercised through API tests
        columns = header_columns(path)
        return {
            "path": str(path),
            "directory": str(paths.current_dataset_dir),
            "exists": True,
            "candidates": candidates,
            "candidate_details": candidate_details,
            "sha256": file_sha256(path),
            "encoding": None,
            "row_count": None,
            "column_count": None,
            "last_modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds"),
            "format": format_status(columns, error=str(exc)),
            "error": str(exc),
        }


def profile_source(paths: UiPaths, encoding: str | None = None) -> dict[str, Any]:
    path = paths.selected_source()
    df, metadata = read_source_csv(path, encoding=encoding)
    profile = profile_dataframe(df)
    return {
        "source": {
            "path": str(path),
            "sha256": metadata.input_file_sha256,
            "encoding": metadata.encoding,
        },
        "profile": profile,
    }


def _metadata(
    label: str,
    why: str,
    *,
    description: str | None = None,
    units: str | None = None,
    valid_range: str | None = None,
    default: Any = None,
    effect: str | None = None,
) -> dict[str, Any]:
    return {
        "label": label,
        "description": description or why,
        "units": units,
        "valid_range": valid_range,
        "default_value": default,
        "why_it_matters": why,
        "effect": effect,
    }


CONFIG_METADATA: dict[str, dict[str, dict[str, Any]]] = {
    "splink_current_dataset.yml": {
        "probability_two_random_records_match": _metadata(
            "Random-pair duplicate base rate",
            "This is Splink's base rate before it looks at name, address, phone, or website evidence.",
            valid_range="0 to 1",
            default=0.0001,
            effect="Higher makes the model start less skeptical. Lower makes it start more skeptical.",
        ),
        "blocking_rules": _metadata(
            "Candidate-pair blocking rules",
            "Blocking rules decide which row pairs Splink is allowed to score.",
            default=[],
            effect="Broader rules can catch more duplicates but create more candidate pairs.",
        ),
        "comparisons.name_jaro_winkler_thresholds": _metadata(
            "Name similarity levels",
            "Jaro-Winkler scores tell Splink how similar two contractor names must be.",
            units="0 to 1 similarity",
            default=[0.97, 0.92, 0.86],
            effect="Higher reduces fuzzy name matches. Lower increases candidates and review work.",
        ),
        "comparisons.address_jaro_winkler_thresholds": _metadata(
            "Address similarity levels",
            "These levels control how similar two normalized addresses must be for Splink evidence.",
            units="0 to 1 similarity",
            default=[0.98, 0.92, 0.86],
            effect="Higher is stricter. Lower tolerates more address variation.",
        ),
        "comparisons.city_jaro_winkler_thresholds": _metadata(
            "City similarity levels",
            "These levels control how similar two normalized city names must be.",
            units="0 to 1 similarity",
            default=[0.95, 0.88],
            effect="Higher is stricter. Lower tolerates more city spelling variation.",
        ),
        "training.max_random_pairs": _metadata(
            "Random training-pair cap",
            "Maximum random pairs sampled for chance-agreement estimates.",
            units="pairs",
            valid_range="integer >= 1",
            default=1000000,
            effect="Higher can stabilize training on larger runs but takes longer.",
        ),
        "training.random_seed": _metadata(
            "Training random seed",
            "Keep the random seed fixed so reruns are reproducible.",
            default=42,
        ),
        "training.deterministic_recall": _metadata(
            "Deterministic training recall",
            "Estimated share of all true duplicates that deterministic training rules would find.",
            valid_range="0 to 1",
            default=0.7,
            effect="Raise only with evidence that obvious rules catch more true duplicates.",
        ),
        "decision_policy.auto_match_probability": _metadata(
            "Auto-merge confidence threshold",
            "Pairs at or above this Splink probability can still go to review if they are risky.",
            valid_range="0 to 1",
            default=0.97,
            effect="Higher means fewer automatic merges. Lower means more automatic merges and more risk.",
        ),
        "decision_policy.review_match_probability": _metadata(
            "Review queue confidence threshold",
            "Pairs at or above this Splink probability enter review unless an auto rule accepted them.",
            valid_range="0 to 1",
            default=0.75,
            effect="Higher means fewer pairs to review and more missed-duplicate risk. Lower means more review work.",
        ),
        "decision_policy.deterministic_name_high": _metadata(
            "High name-similarity gate",
            "RapidFuzz name score used when website/domain evidence is present or conflicts need review.",
            units="0 to 100",
            default=90,
        ),
        "decision_policy.deterministic_name_medium": _metadata(
            "Medium name-similarity gate",
            "Used when stronger locator evidence exists, such as same full address or same phone.",
            units="0 to 100",
            default=82,
        ),
        "decision_policy.deterministic_address_high": _metadata(
            "High address-similarity gate",
            "Used with same street number, same street name, and same ZIP before auto-merging.",
            units="0 to 100",
            default=92,
        ),
        "decision_policy.locator_review_name_min": _metadata(
            "Locator review name floor",
            "Lowest name score allowed into review when locator evidence is strong but names are weaker.",
            units="0 to 100",
            default=70,
            effect="Lowering increases review volume.",
        ),
        "decision_policy.max_review_edges": _metadata(
            "Review queue safety cap",
            "Safety cap so a bad tuning run does not create an unmanageable review file.",
            units="pairs",
            default=100000,
        ),
    },
    "survivor_rules.yml": {
        "canonical_id_prefix": _metadata(
            "Canonical ID prefix",
            "Prefix used when generating canonical IDs such as DOE_LOC_000001.",
            valid_range="Starts with a letter; letters, digits, underscores only",
            default="DOE_LOC",
        ),
        "preferred_country_order": _metadata(
            "Preferred country order",
            "Country preference used as a tie-breaker when two rows are otherwise similar.",
            default=["USA", "US", "United States", "Canada"],
        ),
        "field_priority": _metadata(
            "Survivor field priorities",
            "Field priorities decide which source row becomes the survivor row.",
            default={},
        ),
        "certification_merge_rule": _metadata(
            "Certification merge rule",
            "any_yes means if any source row says Yes for a certification flag, the canonical row says Yes.",
            default="any_yes",
        ),
    },
    "known_examples.yml": {
        "known_match_groups": _metadata(
            "Known match groups",
            "These source records should at least appear as candidate pairs in match_edges.csv.",
            default=[],
        ),
        "known_review_or_noncollapse_notes": _metadata(
            "Review caution notes",
            "Notes for cases that should make a maintainer cautious.",
            default=[],
        ),
    },
}


def _human_label(path: str) -> str:
    leaf = path.split(".")[-1].replace("_", " ").strip()
    return leaf[:1].upper() + leaf[1:]


def _flatten(value: Any, prefix: str = "") -> dict[str, Any]:
    if isinstance(value, dict):
        output: dict[str, Any] = {}
        for key, item in value.items():
            child = f"{prefix}.{key}" if prefix else str(key)
            output.update(_flatten(item, child))
        return output
    return {prefix: value}


def _annotate_metadata(filename: str, values: dict[str, Any]) -> dict[str, Any]:
    metadata = dict(CONFIG_METADATA.get(filename, {}))
    for path, value in _flatten(values).items():
        metadata.setdefault(
            path,
            _metadata(
                _human_label(path),
                "This setting is part of the reproducible pipeline configuration.",
                default=value,
            ),
        )
        metadata[path]["current_value"] = value
    return metadata


def load_config_bundle(paths: UiPaths) -> dict[str, Any]:
    yaml = YAML(typ="safe")
    files: dict[str, Any] = {}
    for filename in CONFIG_FILENAMES:
        path = paths.config_path(filename)
        with path.open("r", encoding="utf-8") as handle:
            values = yaml.load(handle) or {}
        values = to_plain(values)
        files[filename] = {
            "path": str(path),
            "values": values,
            "metadata": _annotate_metadata(filename, values),
        }
    return {"files": files}


def _recursive_update(target: Any, incoming: Any) -> Any:
    if isinstance(target, dict) and isinstance(incoming, dict):
        for key, value in incoming.items():
            if key in target:
                target[key] = _recursive_update(target[key], value)
            else:
                target[key] = value
        return target
    return incoming


def _diff(before: Any, after: Any, prefix: str = "") -> list[dict[str, Any]]:
    if isinstance(before, dict) and isinstance(after, dict):
        keys = sorted(set(before) | set(after))
        rows: list[dict[str, Any]] = []
        for key in keys:
            child = f"{prefix}.{key}" if prefix else str(key)
            rows.extend(_diff(before.get(key), after.get(key), child))
        return rows
    if before != after:
        return [{"path": prefix, "before": before, "after": after}]
    return []


def _validate_ui_config(filename: str, data: dict[str, Any], path: Path) -> None:
    validate_config(path, data)
    if filename == "splink_current_dataset.yml":
        policy = data.get("decision_policy", {})
        auto = float(policy.get("auto_match_probability", 0.97))
        review = float(policy.get("review_match_probability", 0.75))
        if auto <= review:
            raise ValueError("auto_match_probability must be greater than review_match_probability.")
        for rule in data.get("blocking_rules", []):
            unknown = sorted(set(rule.get("columns", [])) - ALLOWED_BLOCKING_COLUMNS)
            if unknown:
                raise ValueError(f"Blocking rule {rule.get('name', '')!r} uses unsupported columns: {unknown}")
            extra = sorted(set(rule) - {"name", "columns", "description"})
            if extra:
                raise ValueError(f"Blocking rule {rule.get('name', '')!r} has unknown keys: {extra}")


def _snapshot_configs(paths: UiPaths) -> str:
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    base_dir = paths.outputs_dir / "config_snapshots"
    for suffix in ["", *[f"_{index:02d}" for index in range(2, 100)]]:
        snapshot_dir = base_dir / f"{timestamp}{suffix}"
        if not snapshot_dir.exists():
            snapshot_dir.mkdir(parents=True, exist_ok=False)
            break
    else:
        raise FileExistsError("Unable to create a unique config snapshot folder.")
    for filename in CONFIG_FILENAMES:
        shutil.copy2(paths.config_path(filename), snapshot_dir / filename)
    manifest = {
        "created_at_iso": utc_now_iso(),
        "source": "contractor-cleanup UI config save",
        "files": list(CONFIG_FILENAMES),
    }
    with (snapshot_dir / "snapshot_manifest.json").open("w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2, sort_keys=True)
        handle.write("\n")
    return str(snapshot_dir)


def _config_lock_path(paths: UiPaths) -> Path:
    return paths.config_dir / ".ui_config.lock"


def _snapshot_root(paths: UiPaths) -> Path:
    return paths.outputs_dir / "config_snapshots"


def _snapshot_dir(paths: UiPaths, snapshot_id: str) -> Path:
    if not re.fullmatch(r"[0-9]{8}_[0-9]{6}(?:_[0-9]{2})?", snapshot_id):
        raise FileNotFoundError(snapshot_id)
    root = _snapshot_root(paths).resolve()
    path = (root / snapshot_id).resolve()
    if root not in path.parents:
        raise FileNotFoundError(snapshot_id)
    if not path.is_dir():
        raise FileNotFoundError(snapshot_id)
    return path


def _read_snapshot_manifest(snapshot_dir: Path) -> dict[str, Any]:
    manifest_path = snapshot_dir / "snapshot_manifest.json"
    if not manifest_path.exists():
        return {}
    try:
        with manifest_path.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
        return payload if isinstance(payload, dict) else {}
    except json.JSONDecodeError:
        return {"error": "Snapshot manifest is not valid JSON."}


def _snapshot_summary(snapshot_dir: Path) -> dict[str, Any]:
    manifest = _read_snapshot_manifest(snapshot_dir)
    files: list[dict[str, Any]] = []
    for filename in CONFIG_FILENAMES:
        path = snapshot_dir / filename
        files.append(
            {
                "name": filename,
                "exists": path.exists(),
                "size_bytes": path.stat().st_size if path.exists() else None,
                "last_modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds")
                if path.exists()
                else None,
            }
        )
    return {
        "id": snapshot_dir.name,
        "path": str(snapshot_dir),
        "created_at_iso": manifest.get("created_at_iso"),
        "source": manifest.get("source", ""),
        "files": files,
        "complete": all(item["exists"] for item in files),
        "manifest": manifest,
    }


def list_config_snapshots(paths: UiPaths) -> dict[str, Any]:
    root = _snapshot_root(paths)
    if not root.exists():
        return {"snapshots": []}
    snapshots = [
        _snapshot_summary(path)
        for path in root.iterdir()
        if path.is_dir() and re.fullmatch(r"[0-9]{8}_[0-9]{6}(?:_[0-9]{2})?", path.name)
    ]
    snapshots.sort(key=lambda item: item["id"], reverse=True)
    return {"snapshots": snapshots}


def restore_config_snapshot(paths: UiPaths, snapshot_id: str) -> dict[str, Any]:
    with _locked_path(_config_lock_path(paths)):
        snapshot_dir = _snapshot_dir(paths, snapshot_id)
        yaml = YAML()
        yaml.preserve_quotes = True
        staged: list[tuple[str, Path]] = []
        for filename in CONFIG_FILENAMES:
            source_path = snapshot_dir / filename
            if not source_path.exists():
                raise ValueError(f"Snapshot {snapshot_id} is missing {filename}.")
            with source_path.open("r", encoding="utf-8") as handle:
                document = yaml.load(handle) or {}
            if not isinstance(document, dict):
                raise ValueError(f"Snapshot {filename} must contain a YAML mapping.")
            _validate_ui_config(filename, to_plain(document), source_path)
            staged.append((filename, source_path))

        backup_path = _snapshot_configs(paths)
        for filename, source_path in staged:
            _atomic_copy2(source_path, paths.config_path(filename))
        return {
            "snapshot": _snapshot_summary(snapshot_dir),
            "restored_files": [filename for filename, _ in staged],
            "backup_path": backup_path,
            "config": load_config_bundle(paths),
        }


def save_config_bundle(paths: UiPaths, files: dict[str, Any]) -> dict[str, Any]:
    with _locked_path(_config_lock_path(paths)):
        unknown_files = sorted(set(files) - set(CONFIG_FILENAMES))
        if unknown_files:
            raise ValueError(f"Unknown config files: {unknown_files}")

        yaml = YAML()
        yaml.preserve_quotes = True
        all_diffs: list[dict[str, Any]] = []
        updated: dict[str, Any] = {}
        staged: list[tuple[Path, Any]] = []
        for filename, incoming in files.items():
            path = paths.config_path(filename)
            if not isinstance(incoming, dict):
                raise ValueError(f"{filename} update must be a mapping.")
            with path.open("r", encoding="utf-8") as handle:
                document = yaml.load(handle) or {}
            before = to_plain(document)
            candidate = to_plain(_recursive_update(document, incoming))
            _validate_ui_config(filename, candidate, path)
            all_diffs.extend({"file": filename, **item} for item in _diff(before, candidate))
            updated[filename] = candidate
            staged.append((path, document))
        backup_path = _snapshot_configs(paths) if all_diffs else None
        for path, document in staged:
            _atomic_dump_yaml(yaml, path, document)
        return {"diff": all_diffs, "files": updated, "backup_path": backup_path}


def _quote_identifier(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _csv_columns(path: Path) -> list[str]:
    if not path.exists():
        return []
    with path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.reader(handle)
        return next(reader, [])


def _read_csv_page(
    path: Path,
    *,
    page: int = 1,
    page_size: int = 100,
    sort_by: str | None = None,
    sort_dir: str = "asc",
    q: str | None = None,
    extra_where: list[str] | None = None,
    extra_params: list[Any] | None = None,
) -> dict[str, Any]:
    if not path.exists():
        return {"rows": [], "columns": [], "total": 0, "page": page, "page_size": page_size}
    page = max(int(page), 1)
    page_size = min(max(int(page_size), 1), 5000)
    offset = (page - 1) * page_size
    columns = _csv_columns(path)
    where: list[str] = []
    params: list[Any] = [str(path)]
    if q:
        searchable = [
            f"lower(coalesce({_quote_identifier(column)}, '')) like ?"
            for column in columns
        ]
        if searchable:
            where.append("(" + " or ".join(searchable) + ")")
            params.extend([f"%{q.casefold()}%"] * len(searchable))
    if extra_where:
        where.extend(extra_where)
        params.extend(extra_params or [])
    where_sql = f" where {' and '.join(where)}" if where else ""
    order_sql = ""
    if sort_by and sort_by in columns:
        direction = "desc" if sort_dir.casefold() == "desc" else "asc"
        order_sql = f" order by {_quote_identifier(sort_by)} {direction}"
    con = duckdb.connect(database=":memory:")
    try:
        table_expr = "read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)"
        total = con.execute(f"select count(*) from {table_expr}{where_sql}", params).fetchone()[0]
        row_params = [*params, page_size, offset]
        result = con.execute(
            f"select * from {table_expr}{where_sql}{order_sql} limit ? offset ?",
            row_params,
        )
        result_columns = [description[0] for description in result.description]
        rows = [
            {column: value for column, value in zip(result_columns, row)}
            for row in result.fetchall()
        ]
    finally:
        con.close()
    return {
        "rows": json_rows(rows),
        "columns": columns,
        "total": int(total),
        "page": page,
        "page_size": page_size,
    }


def _count_csv(path: Path) -> int:
    if not path.exists():
        return 0
    con = duckdb.connect(database=":memory:")
    try:
        return int(
            con.execute(
                "select count(*) from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)",
                [str(path)],
            ).fetchone()[0]
        )
    finally:
        con.close()


def _decision_counts(path: Path) -> dict[str, int]:
    if not path.exists() or "decision" not in _csv_columns(path):
        return {}
    con = duckdb.connect(database=":memory:")
    try:
        rows = con.execute(
            """
            select decision, count(*) as count
            from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)
            group by decision
            """,
            [str(path)],
        ).fetchall()
    finally:
        con.close()
    return {str(decision): int(count) for decision, count in rows}


def _review_action_counts(decisions: dict[str, dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for decision in decisions.values():
        action = str(decision.get("reviewer_action") or "")
        if action:
            counts[action] = counts.get(action, 0) + 1
    return counts


def _read_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def _run_status_path(outputs_dir: Path, run_id: str) -> Path:
    return outputs_dir / UI_RUN_STATUS_DIR / f"{run_id}.json"


def _run_process_log_path(outputs_dir: Path, run_id: str) -> Path:
    return outputs_dir / UI_RUN_STATUS_DIR / f"{run_id}.process.log"


def _read_ui_run_status(run_dir: Path) -> dict[str, Any]:
    return _read_json(_run_status_path(run_dir.parent, run_dir.name))


def _run_has_complete_artifacts(run_dir: Path) -> bool:
    return (run_dir / "validation_report.md").exists() and (run_dir / "clean_contractors.csv").exists()


def _ui_status_is_terminal(status: dict[str, Any]) -> bool:
    return (
        str(status.get("status") or "") in UI_TERMINAL_STATUSES
        or status.get("returncode") is not None
        or bool(status.get("ended_at_iso"))
        or str(status.get("status") or "") == "failed"
    )


def _ui_status_is_active(status: dict[str, Any]) -> bool:
    return str(status.get("status") or "") in UI_ACTIVE_STATUSES and not _ui_status_is_terminal(status)


def _ensure_completed_run(run_dir: Path) -> None:
    status = _read_ui_run_status(run_dir)
    if _ui_status_is_active(status):
        raise RunStateConflictError("This run is still active. Wait for it to complete before saving decisions or finalizing.")
    if status.get("status") in {"failed", "cancelled"} or (status.get("returncode") not in (None, 0)):
        raise RunStateConflictError("This run did not complete successfully. Rerun it before saving decisions or finalizing.")
    if not _run_has_complete_artifacts(run_dir):
        raise RunStateConflictError("This run is incomplete. Required draft artifacts are missing.")


def _write_ui_run_status(outputs_dir: Path, run_id: str, **updates: Any) -> dict[str, Any]:
    path = _run_status_path(outputs_dir, run_id)
    with _locked_path(path):
        payload = _read_json(path)
        payload.update(updates)
        payload["run_id"] = run_id
        payload["updated_at_iso"] = utc_now_iso()
        _atomic_write_json(path, payload)
    return payload


def _tail_text(path: Path, max_chars: int = 4000) -> str:
    if not path.exists():
        return ""
    with path.open("rb") as handle:
        handle.seek(0, os.SEEK_END)
        size = handle.tell()
        handle.seek(max(size - max_chars, 0))
        return handle.read().decode("utf-8", errors="replace")


def _read_run_configs(run_dir: Path) -> dict[str, Any]:
    yaml = YAML(typ="safe")
    configs: dict[str, Any] = {}
    for filename in CONFIG_FILENAMES:
        path = run_dir / filename
        if path.exists():
            with path.open("r", encoding="utf-8") as handle:
                configs[filename] = to_plain(yaml.load(handle) or {})
    return configs


def _validation_text(run_dir: Path) -> str:
    path = run_dir / "validation_report.md"
    return path.read_text(encoding="utf-8") if path.exists() else ""


def _extract_command(markdown: str) -> str:
    match = re.search(r"## Command\s+```[^\n]*\n(.*?)\n```", markdown, re.S)
    return match.group(1).strip() if match else ""


def _extract_report_field(markdown: str, label: str) -> str:
    match = re.search(rf"^- {re.escape(label)}:\s+`?([^`\n]+)`?", markdown, re.M)
    return match.group(1).strip() if match else ""


def _extract_warnings(markdown: str) -> list[str]:
    match = re.search(r"## Warnings and Limitations\s+(.*?)(?:\n## |\Z)", markdown, re.S)
    if not match:
        return []
    warnings: list[str] = []
    for line in match.group(1).splitlines():
        if line.startswith("- "):
            text = line[2:].strip()
            if text:
                warnings.append(text)
    return warnings


def _parse_run_label(run_id: str) -> str:
    return run_id.removesuffix(RUN_SUFFIX)


def _run_display_metadata(run_dir: Path) -> dict[str, str]:
    stem = _parse_run_label(run_dir.name)
    match = re.fullmatch(r"(\d{8}(?:_\d{6})?)(?:_(.+))?", stem)
    if match:
        return {
            "timestamp": match.group(1),
            "label": match.group(2) or stem,
        }
    return {
        "timestamp": datetime.fromtimestamp(run_dir.stat().st_mtime).strftime("%Y%m%d_%H%M%S"),
        "label": stem,
    }


def summarize_run(run_dir: Path, running: bool = False) -> dict[str, Any]:
    display = _run_display_metadata(run_dir)
    profile = _read_json(run_dir / "input_profile.json")
    match_counts = _decision_counts(run_dir / "match_edges.csv")
    clean_count = _count_csv(run_dir / "clean_contractors.csv")
    review_count = _count_csv(run_dir / "review_queue.csv")
    source_rows = int(profile.get("row_count") or 0)
    auto_edges = int(match_counts.get("auto_duplicate", 0))
    match_total = sum(match_counts.values())
    validation = _validation_text(run_dir)
    warnings = _extract_warnings(validation)
    decisions = read_review_decisions(run_dir)
    review_action_counts = _review_action_counts(decisions)
    complete = _run_has_complete_artifacts(run_dir)
    ui_status = _read_ui_run_status(run_dir)
    source_file = str(profile.get("source_file") or _extract_report_field(validation, "Source file"))
    source_sha256 = str(profile.get("input_file_sha256") or _extract_report_field(validation, "SHA256"))
    source_encoding = str(profile.get("encoding") or _extract_report_field(validation, "Encoding used"))
    limit_rows = profile.get("limit_rows", ui_status.get("limit_rows"))
    is_smoke = bool(profile.get("is_smoke")) or bool(limit_rows)
    if running:
        status = "running"
    elif ui_status.get("status") == "cancelled" or ui_status.get("cancel_requested"):
        status = "cancelled"
    elif ui_status.get("status") == "failed" or (ui_status.get("returncode") not in (None, 0)):
        status = "failed"
    elif complete:
        status = "complete"
    else:
        status = "incomplete"
    return {
        "id": run_dir.name,
        "path": str(run_dir),
        "timestamp": display["timestamp"],
        "label": display["label"],
        "status": status,
        "source_file": source_file,
        "source_filename": Path(source_file).name if source_file else "",
        "source_sha256": source_sha256,
        "source_encoding": source_encoding,
        "limit_rows": limit_rows,
        "is_smoke": is_smoke,
        "source_row_count": source_rows,
        "source_column_count": int(profile.get("column_count") or 0),
        "clean_row_count": clean_count,
        "review_count": review_count,
        "auto_duplicate_edges": auto_edges,
        "match_edge_count": match_total,
        "auto_merge_percent": round((auto_edges / match_total) * 100, 1) if match_total else 0.0,
        "review_percent": round((review_count / max(source_rows, 1)) * 100, 1) if source_rows else 0.0,
        "warnings_count": len(warnings),
        "warnings": warnings,
        "review_decisions_count": len(decisions),
        "last_modified": datetime.fromtimestamp(run_dir.stat().st_mtime).isoformat(timespec="seconds"),
        "validation_report": validation,
        "command": _extract_command(validation),
        "ui_status": ui_status,
        "configs": _read_run_configs(run_dir),
        "files": {
            "clean_contractors": clean_count,
            "review_queue": review_count,
            "cluster_summary": _count_csv(run_dir / "cluster_summary.csv"),
            "source_to_canonical": _count_csv(run_dir / "source_to_canonical.csv"),
            "match_edges": match_total,
        },
        "decision_counts": review_action_counts,
        "match_decision_counts": match_counts,
    }


def list_runs(paths: UiPaths, running_ids: set[str] | None = None) -> list[dict[str, Any]]:
    running_ids = running_ids or set()
    if not paths.outputs_dir.exists():
        return []
    runs = [
        summarize_run(path, running=path.name in running_ids)
        for path in paths.outputs_dir.iterdir()
        if path.is_dir() and path.name.endswith(RUN_SUFFIX)
    ]
    return sorted(runs, key=lambda item: item["last_modified"], reverse=True)


def read_table(
    run_dir: Path,
    filename: str,
    *,
    page: int,
    page_size: int,
    sort_by: str | None = None,
    sort_dir: str = "asc",
    q: str | None = None,
) -> dict[str, Any]:
    return _read_csv_page(
        run_dir / filename,
        page=page,
        page_size=page_size,
        sort_by=sort_by,
        sort_dir=sort_dir,
        q=q,
    )


def read_artifact_csv(
    run_dir: Path,
    filename: str,
    *,
    page: int,
    page_size: int,
    sort_by: str | None = None,
    sort_dir: str = "asc",
    q: str | None = None,
) -> dict[str, Any]:
    if filename not in PREVIEWABLE_CSV_ARTIFACTS:
        raise ValueError(f"{filename} is not a previewable CSV artifact.")
    return read_table(
        run_dir,
        filename,
        page=page,
        page_size=page_size,
        sort_by=sort_by,
        sort_dir=sort_dir,
        q=q,
    )


def _bool_filter(column: str, expected: bool) -> tuple[str, str]:
    value = "true" if expected else "false"
    return f"lower(coalesce({_quote_identifier(column)}, '')) in (?, ?)", value


def read_review_queue(
    run_dir: Path,
    *,
    page: int,
    page_size: int,
    sort_by: str | None = None,
    sort_dir: str = "desc",
    q: str | None = None,
    decision_reason: str | None = None,
    probability_min: float | None = None,
    probability_max: float | None = None,
    hard_conflict: bool | None = None,
    has_phone: bool | None = None,
    zip_code: str | None = None,
    status: str | None = None,
) -> dict[str, Any]:
    path = run_dir / "review_queue.csv"
    columns = _csv_columns(path)
    where: list[str] = []
    params: list[Any] = []
    if decision_reason:
        where.append("decision_reason = ?")
        params.append(decision_reason)
    if probability_min is not None and "match_probability" in columns:
        where.append("try_cast(match_probability as double) >= ?")
        params.append(float(probability_min))
    if probability_max is not None and "match_probability" in columns:
        where.append("try_cast(match_probability as double) <= ?")
        params.append(float(probability_max))
    if hard_conflict is not None and "hard_conflict" in columns:
        value = "true" if hard_conflict else "false"
        where.append("lower(coalesce(hard_conflict, '')) in (?, ?)")
        params.extend([value, "1" if hard_conflict else "0"])
    if has_phone is not None:
        phone_columns = [column for column in ["Phone_l", "Phone_r", "phone_match_key_l", "phone_match_key_r"] if column in columns]
        if phone_columns:
            expr = " or ".join(f"coalesce({_quote_identifier(column)}, '') <> ''" for column in phone_columns)
            where.append(f"({expr})" if has_phone else f"not ({expr})")
    if zip_code:
        zip_columns = [column for column in ["postal5_l", "postal5_r", "Postal_Code_l", "Postal_Code_r"] if column in columns]
        if zip_columns:
            where.append("(" + " or ".join(f"{_quote_identifier(column)} = ?" for column in zip_columns) + ")")
            params.extend([zip_code] * len(zip_columns))
    decisions = read_review_decisions(run_dir)
    if status in {"decided", "undecided"}:
        if decisions:
            decided_ids = list(decisions)
            placeholders = ", ".join("?" for _ in decided_ids)
            expr = "unique_id_l || '__' || unique_id_r"
            operator = "in" if status == "decided" else "not in"
            where.append(f"({expr}) {operator} ({placeholders})")
            params.extend(decided_ids)
        elif status == "decided":
            where.append("1 = 0")
    page_data = _read_csv_page(
        path,
        page=page,
        page_size=page_size,
        sort_by=sort_by,
        sort_dir=sort_dir,
        q=q,
        extra_where=where,
        extra_params=params,
    )
    for row in page_data["rows"]:
        current_edge_id = edge_id(row.get("unique_id_l", ""), row.get("unique_id_r", ""))
        row["edge_id"] = current_edge_id
        row["review_decision"] = decisions.get(current_edge_id)
    page_data["decisions"] = decisions
    return page_data


def read_cluster(run_dir: Path, canonical_id: str) -> dict[str, Any]:
    source_path = run_dir / "source_to_canonical.csv"
    edge_path = run_dir / "match_edges.csv"
    source = pd.read_csv(source_path, dtype=str, keep_default_na=False) if source_path.exists() else pd.DataFrame()
    if source.empty or "canonical_id" not in source.columns:
        return {"canonical_id": canonical_id, "source_rows": [], "edges": []}
    members = source[source["canonical_id"].astype(str) == canonical_id].copy()
    ids = set(members.get("unique_id", pd.Series(dtype=str)).astype(str))
    edges = pd.DataFrame()
    if edge_path.exists() and ids:
        all_edges = pd.read_csv(edge_path, dtype=str, keep_default_na=False)
        if {"unique_id_l", "unique_id_r"}.issubset(all_edges.columns):
            edges = all_edges[
                all_edges["unique_id_l"].astype(str).isin(ids)
                & all_edges["unique_id_r"].astype(str).isin(ids)
            ].copy()
    return {
        "canonical_id": canonical_id,
        "source_rows": json_rows(members.to_dict(orient="records")),
        "edges": json_rows(edges.to_dict(orient="records")),
    }


def _duckdb_records(con: duckdb.DuckDBPyConnection, sql: str, params: list[Any]) -> list[dict[str, Any]]:
    result = con.execute(sql, params)
    columns = [column[0] for column in result.description or []]
    return json_rows(dict(zip(columns, row)) for row in result.fetchall())


def read_pair_context(run_dir: Path, edge: str) -> dict[str, Any]:
    left, right = split_edge_id(edge)
    source_path = run_dir / "source_to_canonical.csv"
    edge_path = run_dir / "match_edges.csv"
    source_columns = set(_csv_columns(source_path))
    if not {"canonical_id", "unique_id"}.issubset(source_columns):
        return {"edge_id": edge, "canonical_ids": [], "source_rows": [], "edges": [], "merge_preview": _pair_merge_preview(run_dir, left, right)}
    con = duckdb.connect(database=":memory:")
    try:
        canonical_rows = con.execute(
            """
            select distinct canonical_id
            from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)
            where unique_id in (?, ?) and coalesce(canonical_id, '') <> ''
            order by canonical_id
            """,
            [str(source_path), left, right],
        ).fetchall()
        canonical_ids = [str(row[0]) for row in canonical_rows if row and row[0]]
        if not canonical_ids:
            return {
                "edge_id": edge,
                "canonical_ids": [],
                "source_rows": [],
                "edges": [],
                "merge_preview": _pair_merge_preview(run_dir, left, right),
            }

        canonical_placeholders = ", ".join("?" for _ in canonical_ids)
        source_rows = _duckdb_records(
            con,
            f"""
            select *
            from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)
            where canonical_id in ({canonical_placeholders})
            limit 100
            """,
            [str(source_path), *canonical_ids],
        )
        related_rows = con.execute(
            f"""
            select distinct unique_id
            from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)
            where canonical_id in ({canonical_placeholders})
            limit 500
            """,
            [str(source_path), *canonical_ids],
        ).fetchall()
        related_ids = [str(row[0]) for row in related_rows if row and row[0]]

        edges: list[dict[str, Any]] = []
        edge_columns = set(_csv_columns(edge_path))
        if related_ids and {"unique_id_l", "unique_id_r"}.issubset(edge_columns):
            id_placeholders = ", ".join("?" for _ in related_ids)
            edges = _duckdb_records(
                con,
                f"""
                select *
                from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)
                where unique_id_l in ({id_placeholders}) or unique_id_r in ({id_placeholders})
                limit 100
                """,
                [str(edge_path), *related_ids, *related_ids],
            )
    finally:
        con.close()
    return {
        "edge_id": edge,
        "canonical_ids": canonical_ids,
        "source_rows": source_rows,
        "edges": edges,
        "merge_preview": _pair_merge_preview(run_dir, left, right),
    }


def _review_queue_dataframe(run_dir: Path) -> pd.DataFrame:
    path = run_dir / "review_queue.csv"
    if not path.exists():
        return pd.DataFrame()
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    if {"unique_id_l", "unique_id_r"}.issubset(df.columns):
        df["edge_id"] = df["unique_id_l"].astype(str) + "__" + df["unique_id_r"].astype(str)
    else:
        df["edge_id"] = ""
    return df


def _blank_series(df: pd.DataFrame, value: Any = "") -> pd.Series:
    return pd.Series([value] * len(df), index=df.index)


def _text_series(df: pd.DataFrame, column: str) -> pd.Series:
    if column not in df.columns:
        return _blank_series(df)
    return df[column].astype(str).str.strip()


def _truthy_series(df: pd.DataFrame, column: str) -> pd.Series:
    return _text_series(df, column).str.casefold().isin({"1", "true", "yes", "y"})


def _probability_series(df: pd.DataFrame) -> pd.Series:
    if "match_probability" not in df.columns:
        return pd.Series([0.0] * len(df), index=df.index)
    values = pd.to_numeric(df["match_probability"], errors="coerce").fillna(0.0)
    return values.where(values <= 1.0, values / 100.0)


def _probability_percent(value: Any) -> float:
    number = pd.to_numeric(pd.Series([value]), errors="coerce").fillna(0.0).iloc[0]
    probability = float(number if number <= 1.0 else number / 100.0)
    return round(probability * 100.0, 1)


def _review_conflict_columns(df: pd.DataFrame) -> list[str]:
    return [
        column
        for column in df.columns
        if column.casefold() in REVIEW_CONFLICT_COLUMNS or column.casefold().endswith("_conflict")
    ]


def _review_conflict_mask(df: pd.DataFrame) -> pd.Series:
    mask = pd.Series([False] * len(df), index=df.index)
    for column in _review_conflict_columns(df):
        mask = mask | _truthy_series(df, column)
    return mask


def _review_lane_definition(lane_id: str) -> dict[str, Any]:
    for lane in REVIEW_BULK_LANES:
        if lane["id"] == lane_id:
            return lane
    raise ValueError(f"Unknown review lane: {lane_id}")


def _review_lane_mask(df: pd.DataFrame, lane_id: str) -> pd.Series:
    _review_lane_definition(lane_id)
    if df.empty:
        return pd.Series(dtype=bool)
    probability = _probability_series(df)
    conflicts = _review_conflict_mask(df)
    no_conflicts = ~conflicts
    if lane_id == "strong_no_conflict":
        return (probability >= 0.98) & no_conflicts
    if lane_id == "same_street_zip":
        return (probability >= 0.95) & _truthy_series(df, "same_street_zip") & no_conflicts
    if lane_id == "same_phone_or_domain":
        locator = _truthy_series(df, "same_phone") | _truthy_series(df, "same_domain_zip")
        return (probability >= 0.90) & locator & no_conflicts
    if lane_id == "weak_no_conflict":
        return (probability < 0.80) & no_conflicts
    if lane_id == "strong_locator_weaker_name":
        reason = _text_series(df, "decision_reason").str.casefold()
        return (reason == "strong_locator_with_weaker_name_similarity") & no_conflicts
    if lane_id == "conflict_review":
        return conflicts
    raise ValueError(f"Unknown review lane: {lane_id}")


def _open_review_mask(df: pd.DataFrame, decisions: dict[str, dict[str, Any]]) -> pd.Series:
    if df.empty:
        return pd.Series(dtype=bool)
    return ~df["edge_id"].astype(str).isin(decisions.keys())


def _matching_review_rows(
    run_dir: Path,
    lane_id: str,
    *,
    decisions: dict[str, dict[str, Any]] | None = None,
    only_open: bool = True,
) -> pd.DataFrame:
    df = _review_queue_dataframe(run_dir)
    if df.empty:
        _review_lane_definition(lane_id)
        return df
    selected = _review_lane_mask(df, lane_id)
    if only_open:
        selected = selected & _open_review_mask(df, decisions if decisions is not None else read_review_decisions(run_dir))
    return df[selected].copy()


def _review_value_counts(df: pd.DataFrame, column: str, limit: int = 12) -> list[dict[str, Any]]:
    if df.empty or column not in df.columns:
        return []
    values = df[column].astype(str).str.strip()
    values = values[values != ""]
    counts = values.value_counts().head(limit)
    return [{"value": str(value), "count": int(count)} for value, count in counts.items()]


def _row_pick(row: pd.Series, *names: str) -> str:
    for name in names:
        value = row.get(name, "")
        if str(value or "").strip():
            return str(value)
    return ""


def _ordered_unique(values: Iterable[Any]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        text = str(value or "").strip()
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return out


def _city_state_zip(row: pd.Series, side: str) -> str:
    city = _row_pick(row, f"City_Locality_{side}", f"city_{side}", f"city_norm_{side}")
    state = _row_pick(row, f"State_Province_{side}", f"state_{side}", f"state_norm_{side}")
    postal = _row_pick(row, f"Postal_Code_{side}", f"postal5_{side}", f"postal_code_{side}")
    return ", ".join(part for part in [city, state, postal] if part)


def _review_row_preview(row: pd.Series) -> dict[str, Any]:
    conflicts = [
        str(column)
        for column, value in row.items()
        if (
            str(column).casefold() in REVIEW_CONFLICT_COLUMNS
            or str(column).casefold().endswith("_conflict")
        )
        and _truthy_text(value)
    ]
    return {
        "edge_id": _row_pick(row, "edge_id"),
        "unique_id_l": _row_pick(row, "unique_id_l"),
        "unique_id_r": _row_pick(row, "unique_id_r"),
        "name_l": _row_pick(row, "Name_l", "name_l"),
        "name_r": _row_pick(row, "Name_r", "name_r"),
        "address_l": _row_pick(row, "Full_Address_l", "address_l", "address_norm_l"),
        "address_r": _row_pick(row, "Full_Address_r", "address_r", "address_norm_r"),
        "location_l": _city_state_zip(row, "l"),
        "location_r": _city_state_zip(row, "r"),
        "phone_l": _row_pick(row, "Phone_l", "phone_e164_l", "phone_match_key_l"),
        "phone_r": _row_pick(row, "Phone_r", "phone_e164_r", "phone_match_key_r"),
        "website_l": _row_pick(row, "Website_l", "website_registered_domain_l"),
        "website_r": _row_pick(row, "Website_r", "website_registered_domain_r"),
        "decision_reason": _row_pick(row, "decision_reason"),
        "match_probability_percent": _probability_percent(row.get("match_probability", "")),
        "same_street_zip": _truthy_text(row.get("same_street_zip")),
        "same_phone": _truthy_text(row.get("same_phone")),
        "same_domain_zip": _truthy_text(row.get("same_domain_zip")),
        "same_full_address": _truthy_text(row.get("same_full_address")),
        "conflicts": conflicts,
    }


def _edge_set_hash(rows: pd.DataFrame) -> str:
    edge_ids = sorted(str(_row_pick(row, "edge_id")) for _, row in rows.iterrows() if _row_pick(row, "edge_id"))
    return hashlib.sha256("\n".join(edge_ids).encode("utf-8")).hexdigest()


def _sanitize_field_overrides(field_overrides: dict[str, Any] | None) -> dict[str, str]:
    clean: dict[str, str] = {}
    for column, value in (field_overrides or {}).items():
        column_name = str(column).strip()
        if column_name not in REVIEW_FIELD_OVERRIDE_NAMES:
            raise ValueError(f"Unknown merge field override: {column_name}")
        text = str(value or "").strip()
        if text:
            clean[column_name] = text
    return clean


def _field_overrides_json(field_overrides: dict[str, Any] | None) -> str:
    clean = _sanitize_field_overrides(field_overrides)
    return json.dumps(clean, sort_keys=True, ensure_ascii=False) if clean else ""


def _field_overrides_from_json(value: Any) -> dict[str, str]:
    text = str(value or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return {}
    return _sanitize_field_overrides(parsed if isinstance(parsed, dict) else {})


def _candidate_value(row: pd.Series, column: str) -> str:
    if column == "Phone":
        return _row_pick(row, "phone_e164", "Phone")
    return _row_pick(row, column)


def _pair_merge_preview(run_dir: Path, left: str, right: str) -> dict[str, Any]:
    normalized_path = run_dir / "normalized_input.csv"
    source_path = run_dir / "source_to_canonical.csv"
    if not normalized_path.exists():
        return {"fields": [], "source_count": 0, "note": "normalized_input.csv was not found."}
    normalized = pd.read_csv(normalized_path, dtype=str, keep_default_na=False)
    if normalized.empty or "unique_id" not in normalized.columns:
        return {"fields": [], "source_count": 0, "note": "normalized_input.csv has no source rows."}
    normalized_ids = normalized["unique_id"].astype(str)
    member_ids: list[str] = []
    canonical_ids: list[str] = []
    if source_path.exists():
        source_map = pd.read_csv(source_path, dtype=str, keep_default_na=False)
        if {"unique_id", "canonical_id"}.issubset(source_map.columns):
            pair_canonicals = source_map[source_map["unique_id"].astype(str).isin([left, right])]["canonical_id"].astype(str)
            canonical_ids = _ordered_unique([value for value in pair_canonicals.tolist() if value])
            if canonical_ids:
                member_ids = source_map[source_map["canonical_id"].astype(str).isin(canonical_ids)]["unique_id"].astype(str).tolist()
    if not member_ids:
        member_ids = [left, right]
    normalized_id_set = set(normalized_ids)
    member_ids = [value for value in _ordered_unique(member_ids) if value in normalized_id_set]
    group = normalized[normalized_ids.isin(member_ids)].copy()
    if group.empty:
        return {"fields": [], "source_count": 0, "note": "No normalized rows matched this pair."}
    temp_source = pd.DataFrame(
        {
            "unique_id": group["unique_id"].astype(str),
            "canonical_id": "MERGE_PREVIEW",
            "resolution_status": "final_merged",
            "has_review_candidate": False,
            "requires_review": False,
        }
    )
    temp_cluster = pd.DataFrame(
        [
            {
                "canonical_id": "MERGE_PREVIEW",
                "resolution_status": "final_merged",
                "has_review_candidate": False,
                "requires_review": False,
                "cluster_size": len(group),
            }
        ]
    )
    survivor_config_path = run_dir / "survivor_rules.yml"
    survivor_config = load_yaml(survivor_config_path) if survivor_config_path.exists() else {}
    try:
        default_row = build_clean_contractors(
            group,
            temp_source,
            temp_cluster,
            survivor_config=survivor_config,
        ).iloc[0].to_dict()
    except Exception as exc:  # pragma: no cover - defensive UI preview only
        return {"fields": [], "source_count": len(group), "note": f"Unable to build merge preview: {exc}"}

    fields: list[dict[str, Any]] = []
    for item in REVIEW_FIELD_OVERRIDE_COLUMNS:
        column = item["column"]
        candidates: list[dict[str, str]] = []
        seen_values: set[str] = set()
        for _, source_row in group.iterrows():
            value = _candidate_value(source_row, column)
            if not value or value in seen_values:
                continue
            seen_values.add(value)
            candidates.append(
                {
                    "unique_id": _row_pick(source_row, "unique_id"),
                    "source_row_number": _row_pick(source_row, "source_row_number"),
                    "doe_unique_number": _row_pick(source_row, "DOE Unique Number"),
                    "value": value,
                }
            )
        default_value = str(default_row.get(column, "") or "")
        differing_values = {candidate["value"] for candidate in candidates}
        if len(differing_values) > 1 or (default_value and default_value not in differing_values):
            fields.append(
                {
                    **item,
                    "default_value": default_value,
                    "candidates": candidates,
                }
            )
    return {
        "fields": fields,
        "source_count": int(len(group)),
        "canonical_ids": canonical_ids,
        "note": "Default values come from the same survivor rules used by finalization.",
    }


def _cluster_workload(run_dir: Path) -> dict[str, Any]:
    path = run_dir / "cluster_summary.csv"
    if not path.exists():
        return {
            "total_clusters": 0,
            "review_clusters": 0,
            "multi_record_clusters": 0,
            "largest_cluster_size": 0,
            "status_counts": [],
            "largest_clusters": [],
        }
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    if df.empty:
        return {
            "total_clusters": 0,
            "review_clusters": 0,
            "multi_record_clusters": 0,
            "largest_cluster_size": 0,
            "status_counts": [],
            "largest_clusters": [],
        }
    sizes = pd.to_numeric(df["cluster_size"], errors="coerce").fillna(1) if "cluster_size" in df.columns else _blank_series(df, 1)
    if "resolution_status" in df.columns:
        status = df["resolution_status"].astype(str).str.strip().replace("", "unknown")
    elif "publication_status" in df.columns:
        status = df["publication_status"].astype(str).str.strip().replace("", "unknown")
    elif "requires_review" in df.columns:
        status = _truthy_series(df, "requires_review").map({True: "needs_review", False: "ready"})
    else:
        status = _blank_series(df, "unknown")
    status_frame = pd.DataFrame({"status": status})
    largest = df.assign(_cluster_size=sizes.astype(int)).sort_values("_cluster_size", ascending=False).head(8)
    largest_clusters = [
        {
            "canonical_id": _row_pick(row, "canonical_id"),
            "name": _row_pick(row, "Name", "name", "name_norm"),
            "cluster_size": int(row.get("_cluster_size") or 1),
            "status": str(status.loc[index]) if index in status.index else "unknown",
            "requires_review": _truthy_text(row.get("requires_review")),
        }
        for index, row in largest.iterrows()
    ]
    review_clusters = int(_truthy_series(df, "requires_review").sum()) if "requires_review" in df.columns else int(
        status.astype(str).str.contains("review", case=False, na=False).sum()
    )
    return {
        "total_clusters": int(len(df)),
        "review_clusters": review_clusters,
        "multi_record_clusters": int((sizes.astype(int) > 1).sum()),
        "largest_cluster_size": int(sizes.max()) if len(sizes) else 0,
        "status_counts": _review_value_counts(status_frame, "status"),
        "largest_clusters": largest_clusters,
    }


def review_workbench_summary(run_dir: Path, *, running: bool = False) -> dict[str, Any]:
    queue = _review_queue_dataframe(run_dir)
    decisions = read_review_decisions(run_dir)
    open_mask = _open_review_mask(queue, decisions) if not queue.empty else pd.Series(dtype=bool)
    open_queue = queue[open_mask].copy() if not queue.empty else queue
    bulk_ready_mask = pd.Series([False] * len(queue), index=queue.index) if not queue.empty else pd.Series(dtype=bool)
    lanes: list[dict[str, Any]] = []
    for lane in REVIEW_BULK_LANES:
        lane_mask = _review_lane_mask(queue, lane["id"]) if not queue.empty else pd.Series(dtype=bool)
        lane_open = queue[lane_mask & open_mask].copy() if not queue.empty else queue
        probabilities = _probability_series(lane_open)
        conflict_count = int(_review_conflict_mask(lane_open).sum()) if not lane_open.empty else 0
        if lane["suggested_action"] == "merge" and not queue.empty:
            bulk_ready_mask = bulk_ready_mask | (lane_mask & open_mask)
        lanes.append(
            {
                **lane,
                "total_count": int(lane_mask.sum()) if not queue.empty else 0,
                "open_count": int(len(lane_open)),
                "decided_count": int(lane_mask.sum() - len(lane_open)) if not queue.empty else 0,
                "conflict_count": conflict_count,
                "probability_min_percent": round(float(probabilities.min()) * 100.0, 1) if len(probabilities) else None,
                "probability_max_percent": round(float(probabilities.max()) * 100.0, 1) if len(probabilities) else None,
                "sample": [_review_row_preview(row) for _, row in lane_open.head(8).iterrows()],
            }
        )
    return {
        "run_id": run_dir.name,
        "summary": summarize_run(run_dir, running=running),
        "review_total": int(len(queue)),
        "review_open": int(open_mask.sum()) if len(open_mask) else 0,
        "review_decided": int((~open_mask).sum()) if len(open_mask) else 0,
        "saved_decisions": int(len(decisions)),
        "bulk_ready_open": int(bulk_ready_mask.sum()) if len(bulk_ready_mask) else 0,
        "lanes": lanes,
        "conflict_flags": REVIEW_CONFLICT_FLAG_DEFINITIONS,
        "reason_counts": _review_value_counts(queue, "decision_reason"),
        "open_reason_counts": _review_value_counts(open_queue, "decision_reason"),
        "cluster_workload": _cluster_workload(run_dir),
    }


def _validate_bulk_review_request(
    *,
    lane_id: str,
    action: str,
    note: str,
    reviewer_email: str,
    selected_rows: pd.DataFrame,
    require_reviewer: bool,
    require_note: bool,
) -> tuple[str, str, int]:
    _review_lane_definition(lane_id)
    if action not in REVIEW_ACTIONS:
        raise ValueError(f"reviewer_action must be one of {sorted(REVIEW_ACTIONS)}")
    reviewer = reviewer_email.strip()
    if require_reviewer and not reviewer:
        raise ValueError("reviewer_email is required for bulk review decisions.")
    clean_note = note.strip()
    if require_note and action in {"defer", "needs_research"} and not clean_note:
        raise ValueError(f"reviewer_note is required when action is {action}.")
    conflict_count = int(_review_conflict_mask(selected_rows).sum()) if not selected_rows.empty else 0
    if action == "merge" and (lane_id == "conflict_review" or conflict_count):
        raise ValueError("Bulk merge is blocked for rows with conflict flags. Use the review queue for pair-by-pair merges.")
    return reviewer, clean_note, conflict_count


def preview_bulk_review_decisions(
    run_dir: Path,
    *,
    lane_id: str,
    action: str,
    note: str = "",
    reviewer_email: str = "",
    limit: int = 25,
) -> dict[str, Any]:
    lane = _review_lane_definition(lane_id)
    rows = _matching_review_rows(run_dir, lane_id, only_open=True)
    _, clean_note, conflict_count = _validate_bulk_review_request(
        lane_id=lane_id,
        action=action,
        note=note,
        reviewer_email=reviewer_email,
        selected_rows=rows,
        require_reviewer=False,
        require_note=False,
    )
    limit = min(max(int(limit), 1), 100)
    return {
        "run_id": run_dir.name,
        "lane": lane,
        "action": action,
        "note_required": action in {"defer", "needs_research"},
        "reviewer_required": True,
        "count": int(len(rows)),
        "expected_count": int(len(rows)),
        "expected_hash": _edge_set_hash(rows),
        "conflict_count": conflict_count,
        "note": clean_note,
        "sample": [_review_row_preview(row) for _, row in rows.head(limit).iterrows()],
    }


def apply_bulk_review_decisions(
    run_dir: Path,
    *,
    lane_id: str,
    action: str,
    note: str = "",
    reviewer_email: str = "",
    expected_count: int | None = None,
    expected_hash: str | None = None,
) -> dict[str, Any]:
    lane = _review_lane_definition(lane_id)
    _ensure_completed_run(run_dir)
    path = run_dir / "review_decisions.csv"
    with _locked_path(path):
        decisions = read_review_decisions(run_dir)
        rows = _matching_review_rows(run_dir, lane_id, decisions=decisions, only_open=True)
        if expected_count is not None and int(expected_count) != int(len(rows)):
            raise BulkReviewConflictError(
                "Bulk review selection changed since preview. Refresh the preview before applying decisions."
            )
        live_hash = _edge_set_hash(rows)
        if not expected_hash or str(expected_hash).strip() != live_hash:
            raise BulkReviewConflictError(
                "Bulk review selection membership changed since preview. Refresh the preview before applying decisions."
            )
        reviewer, clean_note, conflict_count = _validate_bulk_review_request(
            lane_id=lane_id,
            action=action,
            note=note,
            reviewer_email=reviewer_email,
            selected_rows=rows,
            require_reviewer=True,
            require_note=True,
        )
        decided_at = utc_now_iso()
        written: list[dict[str, Any]] = []
        for _, row in rows.iterrows():
            current_edge_id = _row_pick(row, "edge_id")
            if not current_edge_id:
                continue
            decision = {
                "unique_id_l": _row_pick(row, "unique_id_l"),
                "unique_id_r": _row_pick(row, "unique_id_r"),
                "decision_reason": _row_pick(row, "decision_reason"),
                "reviewer_action": action,
                "reviewer_note": clean_note,
                "reviewer_email": reviewer,
                "decided_at_iso": decided_at,
            }
            decisions[current_edge_id] = decision
            written.append(_review_row_preview(row))
        _write_review_decisions_csv(path, decisions)
    return {
        "run_id": run_dir.name,
        "lane": lane,
        "action": action,
        "applied_count": int(len(written)),
        "conflict_count": conflict_count,
        "path": str(path),
        "sample": written[:25],
    }


def read_review_decisions(run_dir: Path) -> dict[str, dict[str, Any]]:
    path = run_dir / "review_decisions.csv"
    if not path.exists():
        return {}
    df = pd.read_csv(path, dtype=str, keep_default_na=False)
    decisions: dict[str, dict[str, Any]] = {}
    for _, row in df.iterrows():
        item = {column: row.get(column, "") for column in REVIEW_DECISION_COLUMNS}
        decisions[edge_id(item["unique_id_l"], item["unique_id_r"])] = item
    return decisions


def _write_review_decisions_csv(path: Path, decisions: dict[str, dict[str, Any]]) -> None:
    df = pd.DataFrame(list(decisions.values()), columns=REVIEW_DECISION_COLUMNS)
    temp_path = _temp_sibling(path)
    try:
        write_dataframe(temp_path, df)
        os.replace(temp_path, path)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def _review_edge_details(run_dir: Path, left: str, right: str) -> dict[str, str]:
    path = run_dir / "review_queue.csv"
    if not path.exists():
        raise ValueError("review_queue.csv was not found for this run.")
    columns = set(_csv_columns(path))
    select_columns = ["decision_reason"]
    if "hard_conflict" in columns:
        select_columns.append("hard_conflict")
    con = duckdb.connect(database=":memory:")
    try:
        row = con.execute(
            f"""
            select {", ".join(select_columns)}
            from read_csv_auto(?, header=true, all_varchar=true, ignore_errors=true)
            where unique_id_l = ? and unique_id_r = ?
            limit 1
            """,
            [str(path), left, right],
        ).fetchone()
        if not row:
            raise ValueError("Review decisions can only be saved for pairs present in review_queue.csv.")
        return {column: str(row[index] or "") for index, column in enumerate(select_columns)}
    finally:
        con.close()


def _truthy_text(value: Any) -> bool:
    return str(value or "").strip().lower() in {"1", "true", "yes", "y"}


def save_review_decision(
    run_dir: Path,
    edge: str,
    *,
    action: str,
    note: str = "",
    reviewer_email: str = "",
    field_overrides: dict[str, Any] | None = None,
) -> dict[str, Any]:
    _ensure_completed_run(run_dir)
    if action not in REVIEW_ACTIONS:
        raise ValueError(f"reviewer_action must be one of {sorted(REVIEW_ACTIONS)}")
    reviewer = reviewer_email.strip()
    if not reviewer:
        raise ValueError("reviewer_email is required for review decisions.")
    left, right = split_edge_id(edge)
    path = run_dir / "review_decisions.csv"
    with _locked_path(path):
        decisions = read_review_decisions(run_dir)
        edge_details = _review_edge_details(run_dir, left, right)
        clean_note = note.strip()
        note_required = action in {"defer", "needs_research"} or (
            action == "merge" and _truthy_text(edge_details.get("hard_conflict"))
        )
        if note_required and not clean_note:
            if action == "merge":
                raise ValueError("reviewer_note is required to merge a hard-conflict pair.")
            raise ValueError(f"reviewer_note is required when action is {action}.")
        clean_overrides = _sanitize_field_overrides(field_overrides)
        if clean_overrides and action != "merge":
            raise ValueError("field_overrides can only be saved with a Merge decision.")
        decision = {
            "unique_id_l": left,
            "unique_id_r": right,
            "decision_reason": edge_details.get("decision_reason", ""),
            "reviewer_action": action,
            "reviewer_note": clean_note,
            "reviewer_email": reviewer,
            "decided_at_iso": utc_now_iso(),
            "field_overrides_json": _field_overrides_json(clean_overrides),
        }
        decisions[edge] = decision
        _write_review_decisions_csv(path, decisions)
    return {"edge_id": edge, "decision": decision, "path": str(path)}


def delete_review_decision(run_dir: Path, edge: str) -> dict[str, Any]:
    _ensure_completed_run(run_dir)
    path = run_dir / "review_decisions.csv"
    with _locked_path(path):
        decisions = read_review_decisions(run_dir)
        removed = decisions.pop(edge, None) is not None
        _write_review_decisions_csv(path, decisions)
    return {"edge_id": edge, "removed": removed, "path": str(path)}


def export_review_decisions(run_dir: Path) -> dict[str, Any]:
    _ensure_completed_run(run_dir)
    path = run_dir / "review_decisions.csv"
    with _locked_path(path):
        if not path.exists():
            _write_review_decisions_csv(path, {})
    return {"path": str(path), "row_count": _count_csv(path)}


def finalize_unique_contractors(run_dir: Path) -> dict[str, Any]:
    """Apply review decisions and write final publication-oriented artifacts."""
    _ensure_completed_run(run_dir)
    survivor_config_path = run_dir / "survivor_rules.yml"
    survivor_config = load_yaml(survivor_config_path) if survivor_config_path.exists() else {}
    path = run_dir / "final_unique_contractors.csv"
    with _locked_path(path):
        result = finalize_run(run_dir, survivor_config=survivor_config)
    return result.as_dict()


def list_run_artifacts(run_dir: Path) -> dict[str, Any]:
    """Return top-level artifacts written for a run without reading raw inputs."""
    artifacts: list[dict[str, Any]] = []
    if not run_dir.exists():
        return {"run_id": run_dir.name, "artifacts": artifacts}
    for path in sorted(run_dir.iterdir(), key=lambda item: item.name.lower()):
        stat = path.stat()
        row_count = _count_csv(path) if path.is_file() and path.suffix.lower() == ".csv" else None
        artifacts.append(
            {
                "name": path.name,
                "path": str(path),
                "kind": "directory" if path.is_dir() else path.suffix.lower().lstrip(".") or "file",
                "size_bytes": stat.st_size if path.is_file() else None,
                "row_count": row_count,
                "last_modified": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                "description": ARTIFACT_DESCRIPTIONS.get(path.name, "Generated run artifact."),
            }
        )
    return {"run_id": run_dir.name, "artifacts": artifacts}


class RunManager:
    """Launch and track contractor-cleanup CLI subprocesses."""

    def __init__(self, paths: UiPaths) -> None:
        self.paths = paths
        self.processes: dict[str, subprocess.Popen[Any]] = {}

    def _record_finished_process(self, run_id: str, process: subprocess.Popen[Any]) -> None:
        returncode = process.poll()
        if returncode is None:
            return
        current = _read_json(_run_status_path(self.paths.outputs_dir, run_id))
        status = "cancelled" if current.get("cancel_requested") else "completed" if returncode == 0 else "failed"
        process_log = _run_process_log_path(self.paths.outputs_dir, run_id)
        updates: dict[str, Any] = {
            "status": status,
            "returncode": returncode,
            "ended_at_iso": utc_now_iso(),
        }
        if process_log.exists():
            updates["process_log"] = str(process_log)
            if returncode:
                tail = _tail_text(process_log)
                if tail.strip():
                    updates["process_log_tail"] = tail
        _write_ui_run_status(
            self.paths.outputs_dir,
            run_id,
            **updates,
        )

    def running_ids(self) -> set[str]:
        running: set[str] = set()
        for run_id, process in list(self.processes.items()):
            if process.poll() is None:
                running.add(run_id)
            else:
                self._record_finished_process(run_id, process)
        status_dir = self.paths.outputs_dir / UI_RUN_STATUS_DIR
        if status_dir.exists():
            for path in status_dir.glob("*.json"):
                run_id = path.stem
                if not run_id.endswith(RUN_SUFFIX) or run_id in self.processes:
                    continue
                status = _read_json(path)
                run_dir = self.paths.outputs_dir / run_id
                if _ui_status_is_active(status) and not _run_has_complete_artifacts(run_dir):
                    running.add(run_id)
        return running

    def _unique_timestamp(self, label: str) -> str:
        base = slugify_label(label)
        for suffix in ["", *[f"_{index:02d}" for index in range(2, 100)]]:
            timestamp = f"{base}{suffix}"
            if not (self.paths.outputs_dir / f"{timestamp}{RUN_SUFFIX}").exists():
                return timestamp
        raise FileExistsError(f"Unable to find a unique run label for {label!r}")

    def _build_command(
        self,
        *,
        source: Path,
        timestamp: str,
        limit_rows: int | None = None,
        encoding: str | None = None,
    ) -> list[str]:
        command = [
            sys.executable,
            "-m",
            "contractor_cleanup",
            "dedupe-current",
            "--input",
            str(source),
            "--splink-config",
            str(self.paths.config_path("splink_current_dataset.yml")),
            "--survivor-config",
            str(self.paths.config_path("survivor_rules.yml")),
            "--known-examples",
            str(self.paths.config_path("known_examples.yml")),
            "--canonical-registry",
            str(self.paths.canonical_registry),
            "--output-dir",
            str(self.paths.outputs_dir),
            "--timestamp",
            timestamp,
        ]
        if limit_rows:
            command.extend(["--limit-rows", str(limit_rows)])
        if encoding:
            command.extend(["--encoding", encoding])
        return command

    def preview_run(
        self,
        *,
        label: str,
        limit_rows: int | None = None,
        encoding: str | None = None,
        source_path: str | None = None,
    ) -> dict[str, Any]:
        source = self.paths.source_from_request(source_path)
        if not source.exists():
            raise FileNotFoundError("No source CSV was found under data/raw/current_dataset/.")
        self.paths.outputs_dir.mkdir(parents=True, exist_ok=True)
        requested_timestamp = slugify_label(label)
        timestamp = self._unique_timestamp(label)
        run_id = f"{timestamp}{RUN_SUFFIX}"
        command = self._build_command(source=source, timestamp=timestamp, limit_rows=limit_rows, encoding=encoding)
        return {
            "run_id": run_id,
            "timestamp": timestamp,
            "requested_timestamp": requested_timestamp,
            "label_adjusted": timestamp != requested_timestamp,
            "source_path": str(source),
            "command": subprocess.list2cmdline(command),
        }

    def start_run(
        self,
        *,
        label: str,
        limit_rows: int | None = None,
        encoding: str | None = None,
        source_path: str | None = None,
    ) -> dict[str, Any]:
        source = self.paths.source_from_request(source_path)
        if not source.exists():
            raise FileNotFoundError("No source CSV was found under data/raw/current_dataset/.")
        try:
            read_source_csv(source, encoding=encoding)
        except Exception as exc:
            raise ValueError(f"Source CSV does not match the expected DOE contractor format: {exc}") from exc
        self.paths.outputs_dir.mkdir(parents=True, exist_ok=True)
        timestamp = self._unique_timestamp(label)
        run_id = f"{timestamp}{RUN_SUFFIX}"
        command = self._build_command(source=source, timestamp=timestamp, limit_rows=limit_rows, encoding=encoding)
        command_text = subprocess.list2cmdline(command)
        process_log = _run_process_log_path(self.paths.outputs_dir, run_id)
        process_log.parent.mkdir(parents=True, exist_ok=True)
        _write_ui_run_status(
            self.paths.outputs_dir,
            run_id,
            status="starting",
            label=label,
            limit_rows=limit_rows,
            encoding=encoding,
            command=command_text,
            process_log=str(process_log),
            started_at_iso=utc_now_iso(),
        )
        with process_log.open("ab") as capture:
            capture.write(f"Command: {command_text}\n\n".encode("utf-8"))
            capture.flush()
            process = subprocess.Popen(
                command,
                cwd=self.paths.root,
                env=python_subprocess_env(),
                stdout=capture,
                stderr=subprocess.STDOUT,
            )
        self.processes[run_id] = process
        _write_ui_run_status(self.paths.outputs_dir, run_id, status="running", pid=getattr(process, "pid", None))
        return {
            "run_id": run_id,
            "ws_url": f"/api/runs/{run_id}/log",
            "command": command_text,
        }

    def cancel_run(self, run_id: str) -> bool:
        process = self.processes.get(run_id)
        if process is None or process.poll() is not None:
            return False
        _write_ui_run_status(
            self.paths.outputs_dir,
            run_id,
            status="cancel_requested",
            cancel_requested=True,
            cancel_requested_at_iso=utc_now_iso(),
        )
        process.terminate()
        return True

    async def stream_log(self, run_id: str):
        run_dir = self.paths.run_path(run_id)
        log_path = run_dir / "run.log"
        process = self.processes.get(run_id)
        process_log_path = _run_process_log_path(self.paths.outputs_dir, run_id)
        outputs_root = self.paths.outputs_dir.resolve()
        positions: dict[Path, int] = {}

        def contained_log_path(path: Path) -> Path | None:
            candidate = path.resolve(strict=False)
            if candidate == outputs_root or outputs_root in candidate.parents:
                return candidate
            return None

        def current_log_path() -> Path:
            if log_path.exists():
                return log_path
            status = _read_json(_run_status_path(self.paths.outputs_dir, run_id))
            recorded_process_log = status.get("process_log")
            if recorded_process_log:
                contained = contained_log_path(Path(str(recorded_process_log)))
                if contained is not None:
                    return contained
            return process_log_path

        def recovered_stream_done() -> bool:
            status = _read_json(_run_status_path(self.paths.outputs_dir, run_id))
            if _run_has_complete_artifacts(run_dir) or _ui_status_is_terminal(status):
                return True
            if process is None:
                return not _ui_status_is_active(status)
            return process.poll() is not None

        while True:
            stream_path = current_log_path()
            if stream_path.exists():
                with stream_path.open("r", encoding="utf-8", errors="replace") as handle:
                    handle.seek(positions.get(stream_path, 0))
                    for line in handle:
                        yield {"type": "line", "line": line.rstrip("\n")}
                    positions[stream_path] = handle.tell()
            if recovered_stream_done():
                break
            await asyncio.sleep(0.1)
        if run_dir.exists():
            if process is not None:
                self._record_finished_process(run_id, process)
            summary = summarize_run(run_dir, running=False)
            yield {
                "type": "complete",
                "status": "completed" if summary.get("status") == "complete" else summary.get("status", "failed"),
                "summary": summary,
            }
        else:
            if process is not None:
                self._record_finished_process(run_id, process)
            ui_status = _write_ui_run_status(
                self.paths.outputs_dir,
                run_id,
                status="failed",
                ended_at_iso=utc_now_iso(),
                error="Run folder was not created.",
            )
            error = str(ui_status.get("error") or "Run folder was not created.")
            yield {
                "type": "complete",
                "status": "failed",
                "summary": {
                    "id": run_id,
                    "path": str(run_dir),
                    "timestamp": "",
                    "label": _parse_run_label(run_id),
                    "status": "failed",
                    "error": error,
                    "source_file": "",
                    "source_filename": "",
                    "source_sha256": "",
                    "source_encoding": "",
                    "source_row_count": 0,
                    "source_column_count": 0,
                    "clean_row_count": 0,
                    "review_count": 0,
                    "auto_duplicate_edges": 0,
                    "match_edge_count": 0,
                    "auto_merge_percent": 0.0,
                    "review_percent": 0.0,
                    "warnings_count": 1,
                    "warnings": [error],
                    "review_decisions_count": 0,
                    "last_modified": ui_status.get("updated_at_iso", utc_now_iso()),
                    "validation_report": "",
                    "command": ui_status.get("command", ""),
                    "ui_status": ui_status,
                    "configs": {},
                    "files": {
                        "clean_contractors": 0,
                        "review_queue": 0,
                        "cluster_summary": 0,
                        "source_to_canonical": 0,
                        "match_edges": 0,
                    },
                    "decision_counts": {},
                },
            }


def reveal_in_folder(path_value: str, allowed_root: Path | None = None) -> dict[str, Any]:
    path = Path(path_value).resolve()
    if not path.exists():
        raise FileNotFoundError(str(path))
    if allowed_root is not None:
        root = allowed_root.resolve()
        if path != root and root not in path.parents:
            raise ValueError("Reveal path must be inside the project folder.")
    target = path if path.is_dir() else path.parent
    system = platform.system()
    if system == "Windows":
        os.startfile(str(target))  # type: ignore[attr-defined]
    elif system == "Darwin":
        subprocess.Popen(["open", str(target)])
    else:
        subprocess.Popen(["xdg-open", str(target)])
    return {"path": str(path), "revealed": str(target)}
