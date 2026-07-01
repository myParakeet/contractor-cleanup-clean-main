"""Choose canonical publication rows and merge cluster-level attributes.

After clustering decides which source rows belong together, this module decides
which row supplies the public-facing name/address/phone/website values. The
source lineage columns still record every row that contributed to the cluster.
"""

from __future__ import annotations

from typing import Any

import pandas as pd

from contractor_cleanup.utils import clean_join


# Certification flags are merged across all rows in a cluster, not taken only
# from the chosen survivor row.
CERT_COLUMNS = [
    "is_cert_doe_home_energy_audit",
    "is_cert_doe_heat_pump_installation",
    "is_cert_doe_heat_pump_water_heater_installation",
]

# Defaults mirror `config/survivor_rules.yml` so tests and direct function calls
# behave sensibly even when a caller provides only part of the config.
DEFAULT_SURVIVOR_CONFIG: dict[str, Any] = {
    "preferred_country_order": ["USA", "US", "United States", "Canada"],
    "field_priority": {
        "name": {
            "prefer_non_blank": True,
            "prefer_not_all_caps": True,
            "prefer_longer": True,
        },
        "address": {
            "prefer_complete_components": True,
            "reject_placeholder_values": ["#VALUE!", "VALUE!"],
        },
        "phone": {
            "prefer_valid_phone": True,
        },
        "website": {
            "prefer_https": True,
            "prefer_registered_domain": True,
        },
    },
    "certification_merge_rule": "any_yes",
}


def _text(value: Any) -> str:
    return "" if value is None or pd.isna(value) else str(value).strip()


def _is_yes(value: Any) -> bool:
    return _text(value).casefold() == "yes"


def _merged_config(config: dict[str, Any] | None) -> dict[str, Any]:
    """Overlay user config on defaults without requiring every key every time."""
    merged = {
        "preferred_country_order": list(DEFAULT_SURVIVOR_CONFIG["preferred_country_order"]),
        "field_priority": {
            section: dict(values)
            for section, values in DEFAULT_SURVIVOR_CONFIG["field_priority"].items()
        },
        "certification_merge_rule": DEFAULT_SURVIVOR_CONFIG["certification_merge_rule"],
    }
    if not config:
        return merged
    if "preferred_country_order" in config:
        merged["preferred_country_order"] = config["preferred_country_order"]
    if "certification_merge_rule" in config:
        merged["certification_merge_rule"] = config["certification_merge_rule"]
    for section, values in config.get("field_priority", {}).items():
        merged["field_priority"].setdefault(section, {}).update(values or {})
    return merged


def _series(group: pd.DataFrame, column: str) -> pd.Series:
    if column in group.columns:
        return group[column]
    return pd.Series([""] * len(group), index=group.index)


def _clean_text_series(group: pd.DataFrame, column: str) -> pd.Series:
    return _series(group, column).fillna("").astype(str).str.strip()


def _not_placeholder(values: pd.Series, placeholders: list[str]) -> pd.Series:
    normalized_placeholders = {placeholder.casefold() for placeholder in placeholders}
    return ~values.str.casefold().isin(normalized_placeholders)


def _quality_scores(group: pd.DataFrame, config: dict[str, Any]) -> pd.Series:
    """Score rows by completeness and trustworthiness for survivor selection."""
    field_priority = config["field_priority"]
    placeholders = field_priority.get("address", {}).get("reject_placeholder_values", [])
    score = pd.Series(0, index=group.index, dtype="int64")

    if field_priority.get("address", {}).get("prefer_complete_components", True):
        # Each populated address component adds points. This rewards complete
        # rows but does not claim the address is verified.
        address_columns = [
            "Full_Address",
            "Street_Number",
            "Street_Name",
            "City_Locality",
            "State_Province",
            "Postal_Code",
        ]
        for column in address_columns:
            values = _clean_text_series(group, column)
            score += ((values != "") & _not_placeholder(values, placeholders)).astype(int) * 3

    name_values = _clean_text_series(group, "Name")
    name_rules = field_priority.get("name", {})
    if name_rules.get("prefer_non_blank", True):
        score += (name_values != "").astype(int) * 2
    if name_rules.get("prefer_not_all_caps", True):
        score += ((name_values != "") & ~name_values.str.isupper()).astype(int)

    phone_rules = field_priority.get("phone", {})
    if phone_rules.get("prefer_valid_phone", True):
        score += _series(group, "phone_valid").fillna(False).astype(bool).astype(int) * 3
    score += ((_clean_text_series(group, "phone_e164") != "") | (_clean_text_series(group, "Phone") != "")).astype(int) * 2

    website_rules = field_priority.get("website", {})
    website_values = _clean_text_series(group, "Website")
    score += (website_values != "").astype(int) * 2
    if website_rules.get("prefer_https", True):
        score += website_values.str.casefold().str.startswith("https://").astype(int)
    if website_rules.get("prefer_registered_domain", True):
        score += (_clean_text_series(group, "website_registered_domain") != "").astype(int)

    score += _series(group, "coord_valid").fillna(False).astype(bool).astype(int)

    country_order = [
        _text(country).casefold()
        for country in config.get("preferred_country_order", [])
        if _text(country)
    ]
    if country_order:
        country_rank = {country: len(country_order) - index for index, country in enumerate(country_order)}
        countries = _clean_text_series(group, "Country").str.casefold()
        score += countries.map(country_rank).fillna(0).astype(int)

    return score


def _choose_best(group: pd.DataFrame, config: dict[str, Any]) -> pd.Series:
    """Pick the highest-scoring row, using name length and source order as ties."""
    scored = group.copy()
    scored["_survivor_score"] = _quality_scores(scored, config)
    if config["field_priority"].get("name", {}).get("prefer_longer", True):
        scored["_name_len"] = scored["Name"].astype(str).str.len()
    else:
        scored["_name_len"] = 0
    scored["_source_row_number_sort"] = pd.to_numeric(scored["source_row_number"], errors="coerce").fillna(10**12)
    return scored.sort_values(
        ["_survivor_score", "_name_len", "_source_row_number_sort"],
        ascending=[False, False, True],
    ).iloc[0]


def _merge_cert(group: pd.DataFrame, column: str) -> str:
    """Return Yes when any source row in the cluster says Yes."""
    values = group.get(f"{column}_norm", group[column])
    return "Yes" if any(_is_yes(value) for value in values) else "No"


def build_clean_contractors(
    normalized_df: pd.DataFrame,
    source_to_canonical: pd.DataFrame,
    cluster_summary: pd.DataFrame,
    survivor_config: dict[str, Any] | None = None,
) -> pd.DataFrame:
    """Build the draft publication table, one row per canonical cluster."""
    config = _merged_config(survivor_config)
    joined = normalized_df.merge(
        source_to_canonical[
            ["unique_id", "canonical_id", "resolution_status", "has_review_candidate", "requires_review"]
        ],
        on="unique_id",
        how="left",
    )
    summary = cluster_summary.set_index("canonical_id")
    rows = []
    for canonical_id, group in joined.groupby("canonical_id", sort=False):
        best = _choose_best(group, config)
        summary_row = summary.loc[canonical_id]
        # Public fields come from the best survivor row; audit fields summarize
        # every source row that contributed to the canonical record.
        row = {
            "canonical_id": canonical_id,
            "publication_status": summary_row["resolution_status"],
            "has_review_candidate": bool(summary_row["has_review_candidate"]),
            "requires_review": bool(summary_row.get("requires_review", False)),
            "source_record_count": int(summary_row["cluster_size"]),
            "source_doe_unique_numbers": clean_join(group["DOE Unique Number"].tolist()),
            "source_row_numbers": clean_join(group["source_row_number"].tolist()),
            "Name": _text(best["Name"]),
            "Category": _text(best["Category"]),
            "Latitude": _text(best["Latitude"]),
            "Longitude": _text(best["Longitude"]),
            "Full_Address": _text(best["Full_Address"]),
            "Street_Number": _text(best["Street_Number"]),
            "Street_Name": _text(best["Street_Name"]),
            "Apartment": _text(best["Apartment"]),
            "City_Locality": _text(best["City_Locality"]),
            "State_Province": _text(best["State_Province"]),
            "Postal_Code": _text(best["Postal_Code"]),
            "Country": _text(best["Country"]),
            "Phone": _text(best["phone_e164"]) or _text(best["Phone"]),
            "Website": _text(best["Website"]),
            "Updated": _text(best["Updated"]),
            "alternate_phones": clean_join(group["Phone"].tolist()),
            "alternate_websites": clean_join(group["Website"].tolist()),
        }
        for column in CERT_COLUMNS:
            row[column] = _merge_cert(group, column)
        rows.append(row)
    return pd.DataFrame(rows)
