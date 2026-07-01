"""Build Splink settings from the project YAML configuration.

This module is the bridge between the plain-language YAML files and Splink's
Python API. New maintainers should tune `config/splink_current_dataset.yml`
first; edit this file only when the project needs a new kind of comparison,
blocking rule shape, or retained evidence column.
"""

from __future__ import annotations

import re
from typing import Any

from splink import SettingsCreator
from splink.blocking_rule_library import CustomRule
from splink.comparison_library import ExactMatch, JaroWinklerAtThresholds

IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


# Splink normally returns pair scores and its own comparison evidence. We keep
# these source and normalized columns too so `match_edges.csv` can explain each
# decision without requiring a person to reopen the raw CSV.
ADDITIONAL_COLUMNS_TO_RETAIN = [
    "source_record_id",
    "source_row_number",
    "source_file",
    "input_file_sha256",
    "DOE Unique Number",
    "Name",
    "Category",
    "Full_Address",
    "Street_Number",
    "Street_Name",
    "Apartment",
    "City_Locality",
    "State_Province",
    "Postal_Code",
    "Country",
    "Phone",
    "Website",
    "is_cert_doe_home_energy_audit",
    "is_cert_doe_heat_pump_installation",
    "is_cert_doe_heat_pump_water_heater_installation",
    "Updated",
    "phone_match_key",
    "phone_e164",
    "phone_valid",
    "full_address_norm",
    "name_prefix",
    "category_norm",
    "website_is_platform_domain",
    "lat_num",
    "lon_num",
    "coord_valid",
]


def non_empty_equality_rule(columns: list[str]) -> str:
    """Create a safe "left column equals right column and both are filled" rule.

    A blocking rule with blank values would generate misleading candidates, such
    as every row with a missing phone matching every other row with a missing
    phone. The identifier check keeps YAML config from becoming arbitrary SQL.
    """
    invalid = [column for column in columns if not IDENTIFIER_RE.fullmatch(column)]
    if invalid:
        raise ValueError(f"Blocking-rule columns must be plain identifiers; invalid values: {invalid}")
    equality = " and ".join(f"l.{column} = r.{column}" for column in columns)
    guards = " and ".join(
        f"l.{column} is not null and r.{column} is not null "
        f"and l.{column} <> '' and r.{column} <> ''"
        for column in columns
    )
    return f"{equality} and {guards}"


def build_blocking_rules(config: dict[str, Any]) -> list[CustomRule]:
    """Turn YAML blocking-rule column lists into Splink CustomRule objects."""
    rules = []
    for item in config.get("blocking_rules", []):
        columns = item.get("columns", [])
        if not columns:
            continue
        rules.append(CustomRule(non_empty_equality_rule(columns), sql_dialect="duckdb"))
    return rules


def build_comparisons(config: dict[str, Any]) -> list[Any]:
    """Build the field-by-field evidence Splink uses to score candidate pairs.

    ExactMatch means "these normalized fields either match or they do not."
    JaroWinklerAtThresholds means "give different evidence levels for text that
    is nearly identical, somewhat similar, or loosely similar." The threshold
    values themselves live in YAML so a non-programmer can tune them.
    """
    comparison_config = config.get("comparisons", {})
    name_thresholds = comparison_config.get("name_jaro_winkler_thresholds", [0.97, 0.92, 0.86])
    address_thresholds = comparison_config.get("address_jaro_winkler_thresholds", [0.98, 0.92, 0.86])
    city_thresholds = comparison_config.get("city_jaro_winkler_thresholds", [0.95, 0.88])

    return [
        JaroWinklerAtThresholds("name_norm", name_thresholds),
        JaroWinklerAtThresholds("address_norm", address_thresholds),
        ExactMatch("street_number_norm"),
        JaroWinklerAtThresholds("street_name_norm", [0.97, 0.9]),
        ExactMatch("unit_norm"),
        JaroWinklerAtThresholds("city_norm", city_thresholds),
        ExactMatch("state_norm"),
        ExactMatch("postal5"),
        ExactMatch("phone_match_key"),
        ExactMatch("website_registered_domain"),
    ]


def build_settings(config: dict[str, Any]) -> SettingsCreator:
    """Assemble the complete Splink settings object for the current run."""
    training = config.get("training", {})
    return SettingsCreator(
        link_type=config.get("link_type", "dedupe_only"),
        unique_id_column_name=config.get("unique_id_column_name", "unique_id"),
        probability_two_random_records_match=float(
            config.get("probability_two_random_records_match", 0.0001)
        ),
        em_convergence=float(training.get("em_convergence", 0.0001)),
        max_iterations=int(training.get("max_iterations", 25)),
        blocking_rules_to_generate_predictions=build_blocking_rules(config),
        comparisons=build_comparisons(config),
        retain_matching_columns=True,
        retain_intermediate_calculation_columns=bool(
            config.get("retain_intermediate_calculation_columns", True)
        ),
        additional_columns_to_retain=ADDITIONAL_COLUMNS_TO_RETAIN,
    )


def training_blocking_rules(config: dict[str, Any]) -> list[CustomRule]:
    """Build broader blocking rules used only for Splink parameter training."""
    rules = []
    for columns in config.get("training", {}).get("em_training_blocking_rules", []):
        if columns:
            rules.append(CustomRule(non_empty_equality_rule(columns), sql_dialect="duckdb"))
    return rules
