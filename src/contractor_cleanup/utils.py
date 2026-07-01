"""Shared file, config, and environment helpers.

This module holds the guardrails that make the pipeline easier to maintain:
config typo checks, run-folder creation, checksum helpers, and dependency
version reporting.
"""

from __future__ import annotations

import hashlib
import logging
import json
import re
import subprocess
from datetime import datetime
from importlib import metadata
from pathlib import Path
from typing import Any

import yaml

LOGGER = logging.getLogger(__name__)

# Splink 4.0's SettingsCreator accepts these link modes. This project uses
# `dedupe_only`; the other two are documented so config errors can be clear.
ALLOWED_SPLINK_LINK_TYPES = {"dedupe_only", "link_only", "link_and_dedupe"}

# Whitelists for YAML config keys. If a maintainer misspells a setting, the
# loader fails fast instead of silently ignoring the typo and using a default.
CONFIG_SCHEMAS: dict[str, dict[str, Any]] = {
    "splink_current_dataset.yml": {
        "top_level": {
            "link_type",
            "unique_id_column_name",
            "probability_two_random_records_match",
            "retain_intermediate_calculation_columns",
            "blocking_rules",
            "comparisons",
            "training",
            "decision_policy",
            "diagnostics",
            "runtime",
        },
        "nested": {
            "comparisons": {
                "name_jaro_winkler_thresholds",
                "address_jaro_winkler_thresholds",
                "city_jaro_winkler_thresholds",
            },
            "training": {
                "estimate_u_using_random_sampling",
                "max_random_pairs",
                "random_seed",
                "estimate_probability_two_random_records_match",
                "deterministic_matching_rules",
                "deterministic_recall",
                "em_convergence",
                "em_training_blocking_rules",
                "max_iterations",
            },
            "decision_policy": {
                "prediction_min_probability",
                "auto_match_probability",
                "review_match_probability",
                "deterministic_name_high",
                "deterministic_name_medium",
                "deterministic_address_high",
                "locator_review_name_min",
                "max_review_edges",
            },
            "diagnostics": {
                "write_dashboards",
                "max_dashboard_pairs",
            },
            "runtime": {
                "duckdb_threads",
            },
        },
    },
    "survivor_rules.yml": {
        "top_level": {
            "canonical_id_prefix",
            "preferred_country_order",
            "field_priority",
            "certification_merge_rule",
        },
        "nested": {
            "field_priority": {
                "name",
                "address",
                "phone",
                "website",
            },
        },
    },
    "known_examples.yml": {
        "top_level": {
            "known_match_groups",
            "known_review_or_noncollapse_notes",
        },
        "nested": {},
    },
}


def load_yaml(path: Path) -> dict[str, Any]:
    """Load YAML config and validate known project config files."""
    with path.open("r", encoding="utf-8") as handle:
        data = yaml.safe_load(handle) or {}
    if not isinstance(data, dict):
        raise ValueError(f"Expected a mapping in {path}")
    validate_config(path, data)
    return data


def _unknown_keys(actual: dict[str, Any], allowed: set[str]) -> list[str]:
    return sorted(set(actual) - allowed)


def _require_mapping(value: Any, key: str, path: Path) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"Config key {key!r} in {path} must be a mapping.")
    return value


def _validate_probability(value: Any, key: str, path: Path) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Config key {key!r} in {path} must be a JSON/YAML number, not a string.")
    probability = float(value)
    if not 0 <= probability <= 1:
        raise ValueError(f"Config key {key!r} in {path} must be between 0 and 1.")


def _validate_positive_fraction(value: Any, key: str, path: Path) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Config key {key!r} in {path} must be a JSON/YAML number, not a string.")
    parsed = float(value)
    if not 0 < parsed < 1:
        raise ValueError(f"Config key {key!r} in {path} must be greater than 0 and less than 1.")


def _validate_positive_int(value: Any, key: str, path: Path) -> None:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"Config key {key!r} in {path} must be an integer.")
    parsed = value
    if parsed < 1:
        raise ValueError(f"Config key {key!r} in {path} must be at least 1.")


def _validate_numeric_range(value: Any, key: str, path: Path, *, minimum: float, maximum: float) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Config key {key!r} in {path} must be a JSON/YAML number, not a string.")
    parsed = float(value)
    if not minimum <= parsed <= maximum:
        raise ValueError(f"Config key {key!r} in {path} must be between {minimum:g} and {maximum:g}.")


def _validate_numeric_list_range(value: Any, key: str, path: Path, *, minimum: float, maximum: float) -> None:
    if not isinstance(value, list):
        raise ValueError(f"Config key {key!r} in {path} must be a list.")
    for index, item in enumerate(value):
        _validate_numeric_range(item, f"{key}[{index}]", path, minimum=minimum, maximum=maximum)


def validate_config(path: Path, data: dict[str, Any]) -> None:
    """Fail fast on config typos that would otherwise silently use defaults."""
    schema = CONFIG_SCHEMAS.get(path.name)
    if not schema:
        return

    unknown = _unknown_keys(data, schema["top_level"])
    if unknown:
        raise ValueError(f"Unknown top-level config keys in {path}: {unknown}")

    for section, allowed_keys in schema["nested"].items():
        if section not in data:
            continue
        section_data = _require_mapping(data[section], section, path)
        nested_unknown = _unknown_keys(section_data, allowed_keys)
        if nested_unknown:
            raise ValueError(f"Unknown config keys in {path} section {section!r}: {nested_unknown}")

    if path.name == "splink_current_dataset.yml":
        link_type = data.get("link_type", "dedupe_only")
        if link_type not in ALLOWED_SPLINK_LINK_TYPES:
            raise ValueError(
                "Config key 'link_type' in "
                f"{path} must be one of {sorted(ALLOWED_SPLINK_LINK_TYPES)}."
            )

        for key in [
            "probability_two_random_records_match",
            "training.deterministic_recall",
            "decision_policy.prediction_min_probability",
            "decision_policy.auto_match_probability",
            "decision_policy.review_match_probability",
        ]:
            container: dict[str, Any] = data
            leaf = key
            if "." in key:
                section, leaf = key.split(".", 1)
                container = data.get(section, {})
            if leaf in container:
                _validate_probability(container[leaf], key, path)

        if "em_convergence" in data.get("training", {}):
            _validate_positive_fraction(data["training"]["em_convergence"], "training.em_convergence", path)

        for key in [
            "training.max_random_pairs",
            "training.max_iterations",
            "decision_policy.max_review_edges",
            "diagnostics.max_dashboard_pairs",
            "runtime.duckdb_threads",
        ]:
            section, leaf = key.split(".", 1)
            container = data.get(section, {})
            if leaf in container:
                _validate_positive_int(container[leaf], key, path)

        for key in [
            "comparisons.name_jaro_winkler_thresholds",
            "comparisons.address_jaro_winkler_thresholds",
            "comparisons.city_jaro_winkler_thresholds",
        ]:
            section, leaf = key.split(".", 1)
            container = data.get(section, {})
            if leaf in container:
                _validate_numeric_list_range(container[leaf], key, path, minimum=0, maximum=1)

        for key in [
            "decision_policy.deterministic_name_high",
            "decision_policy.deterministic_name_medium",
            "decision_policy.deterministic_address_high",
            "decision_policy.locator_review_name_min",
        ]:
            section, leaf = key.split(".", 1)
            container = data.get(section, {})
            if leaf in container:
                _validate_numeric_range(container[leaf], key, path, minimum=0, maximum=100)

        for item in data.get("blocking_rules", []):
            if not isinstance(item, dict):
                raise ValueError(f"Each blocking rule in {path} must be a mapping.")
            if not isinstance(item.get("columns", []), list):
                raise ValueError(f"Each blocking rule in {path} must have a list of columns.")

    if path.name == "survivor_rules.yml":
        if "certification_merge_rule" in data and data["certification_merge_rule"] != "any_yes":
            raise ValueError("survivor_rules.yml currently supports certification_merge_rule: any_yes")
        prefix = str(data.get("canonical_id_prefix", "DOE_LOC"))
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", prefix):
            raise ValueError("canonical_id_prefix must start with a letter and contain only letters, digits, and underscores.")
        field_rules = data.get("field_priority", {})
        if field_rules:
            allowed_field_keys = {
                "name": {"prefer_non_blank", "prefer_not_all_caps", "prefer_longer"},
                "address": {"prefer_complete_components", "reject_placeholder_values"},
                "phone": {"prefer_valid_phone"},
                "website": {"prefer_https", "prefer_registered_domain"},
            }
            for section, values in field_rules.items():
                section_values = _require_mapping(values, f"field_priority.{section}", path)
                nested_unknown = _unknown_keys(section_values, allowed_field_keys.get(section, set()))
                if nested_unknown:
                    raise ValueError(
                        f"Unknown config keys in {path} section 'field_priority.{section}': {nested_unknown}"
                    )


def write_json(path: Path, data: Any) -> None:
    """Write stable, readable JSON for audit artifacts."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, sort_keys=True, default=str)
        handle.write("\n")


def file_sha256(path: Path) -> str:
    """Return a file checksum so outputs can prove which input they used."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def make_run_dir(base_dir: Path, label: str, timestamp: str | None = None) -> Path:
    """Create a new run folder without overwriting an existing run."""
    run_stamp = timestamp or datetime.now().strftime("%Y%m%d_%H%M%S")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", run_stamp):
        raise ValueError(
            "Run timestamp must start with a letter or digit and contain only letters, digits, underscore, dot, or dash."
        )
    base_name = f"{run_stamp}_{label}"
    for suffix in ["", *[f"_{index:02d}" for index in range(2, 100)]]:
        run_dir = base_dir / f"{base_name}{suffix}"
        try:
            run_dir.mkdir(parents=True, exist_ok=False)
            if suffix:
                LOGGER.warning("Run directory already existed; using %s instead.", run_dir)
            return run_dir
        except FileExistsError:
            continue
    raise FileExistsError(f"Unable to create a unique run directory for {base_dir / base_name}")


def clean_join(values: list[Any], separator: str = " | ") -> str:
    """Join unique nonblank values while preserving first-seen order."""
    seen: set[str] = set()
    output: list[str] = []
    for value in values:
        text = "" if value is None else str(value).strip()
        if text and text not in seen:
            seen.add(text)
            output.append(text)
    return separator.join(output)


def package_versions() -> dict[str, str]:
    """Collect dependency versions for the validation report."""
    packages = [
        "contractor-cleanup",
        "duckdb",
        "pandas",
        "phonenumbers",
        "pyarrow",
        "rapidfuzz",
        "splink",
        "tldextract",
        "PyYAML",
    ]
    versions: dict[str, str] = {}
    for distribution in packages:
        try:
            versions[distribution] = metadata.version(distribution)
        except metadata.PackageNotFoundError:
            versions[distribution] = "not installed"
    return versions


def source_revision(root: Path | None = None) -> dict[str, str]:
    """Return Git revision metadata when this checkout has Git available."""
    repo_root = root or Path(__file__).resolve().parents[2]

    def run_git(*args: str) -> str:
        try:
            return subprocess.check_output(
                ["git", *args],
                cwd=repo_root,
                text=True,
                stderr=subprocess.DEVNULL,
            ).strip()
        except (subprocess.CalledProcessError, FileNotFoundError):
            return ""

    commit = run_git("rev-parse", "HEAD") or "unknown"
    dirty = "unknown" if commit == "unknown" else str(bool(run_git("status", "--porcelain"))).lower()
    return {"git_commit": commit, "git_dirty": dirty}
