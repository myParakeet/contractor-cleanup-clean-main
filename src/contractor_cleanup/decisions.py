"""Apply deterministic duplicate/review decisions to Splink pair predictions.

Splink probabilities are useful evidence, but this project does not publish
records from probability alone. This module adds plain evidence columns and then
labels each pair as:

- `auto_duplicate`: safe enough to merge into a cluster automatically.
- `review`: plausible or risky enough for a person to inspect.
- `nonmatch`: not enough evidence to carry forward.
"""

from __future__ import annotations

from typing import Any

import pandas as pd
from rapidfuzz import fuzz, process


# Columns added to `match_edges.csv` so a reviewer can see why each pair was
# accepted, sent to review, or ignored.
DECISION_COLUMNS = [
    "name_similarity",
    "address_similarity",
    "same_full_address",
    "same_street_zip",
    "same_phone",
    "same_domain_zip",
    "strong_locator_agreement",
    "state_conflict",
    "postal_conflict",
    "address_conflict",
    "hard_conflict",
    "decision",
    "decision_reason",
]


def _text(value: Any) -> str:
    return "" if value is None or pd.isna(value) else str(value).strip()


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return _text(value).casefold() in {"true", "1", "yes"}


def _same_nonblank(left: Any, right: Any) -> bool:
    left_text = _text(left)
    right_text = _text(right)
    return bool(left_text and right_text and left_text == right_text)


def _series(df: pd.DataFrame, column: str) -> pd.Series:
    if column in df.columns:
        return df[column]
    return pd.Series([""] * len(df), index=df.index)


def _nonblank_text(series: pd.Series) -> pd.Series:
    return series.fillna("").astype(str).str.strip()


def _score_series(left: pd.Series, right: pd.Series) -> pd.Series:
    """Score text similarity from 0 to 100 using RapidFuzz WRatio."""
    left_text = _nonblank_text(left)
    right_text = _nonblank_text(right)
    scores = process.cpdist(left_text.tolist(), right_text.tolist(), scorer=fuzz.WRatio)
    return pd.Series(scores, index=left.index).round().astype(int)


def _same_phone_series(df: pd.DataFrame) -> pd.Series:
    """Detect shared phone evidence, preferring valid E.164 when available."""
    key_l = _nonblank_text(_series(df, "phone_match_key_l"))
    key_r = _nonblank_text(_series(df, "phone_match_key_r"))
    e164_l = _nonblank_text(_series(df, "phone_e164_l"))
    e164_r = _nonblank_text(_series(df, "phone_e164_r"))
    digits_l = _nonblank_text(_series(df, "phone_digits_l"))
    digits_r = _nonblank_text(_series(df, "phone_digits_r"))
    key_match = (key_l != "") & (key_r != "") & (key_l == key_r)
    e164_match = (e164_l != "") & (e164_r != "") & (e164_l == e164_r)
    digits_fallback_match = (
        (e164_l == "")
        | (e164_r == "")
    ) & (digits_l != "") & (digits_r != "") & (digits_l == digits_r)
    return key_match | e164_match | digits_fallback_match


def classify_match(row: pd.Series, policy: dict[str, Any]) -> tuple[str, str]:
    """Classify one pair; kept for readability and focused unit testing."""
    probability = float(row.get("match_probability") or 0.0)
    auto_probability = float(policy.get("auto_match_probability", 0.97))
    review_probability = float(policy.get("review_match_probability", 0.75))
    name_high = int(policy.get("deterministic_name_high", 90))
    name_medium = int(policy.get("deterministic_name_medium", 82))
    address_high = int(policy.get("deterministic_address_high", 92))
    locator_review_name_min = int(policy.get("locator_review_name_min", 70))

    name_score = int(row["name_similarity"])
    address_score = int(row["address_similarity"])
    strong_locator = bool(row["strong_locator_agreement"])
    address_conflict = bool(row.get("address_conflict", False))
    hard_conflict = bool(row["hard_conflict"])

    # The auto-duplicate gates below require both a strong locator signal and a
    # name/address score floor. This protects legitimate multi-location brands
    # from being collapsed just because one field happens to match.
    if row["same_full_address"] and name_score >= name_medium:
        return "auto_duplicate", "same_full_address_and_name_similarity"
    if row["same_street_zip"] and address_score >= address_high and (
        name_score >= name_medium
        or (name_score >= locator_review_name_min and (row["same_phone"] or row["same_domain_zip"]))
    ):
        return "auto_duplicate", "same_street_zip_and_address_similarity"
    if row["same_phone"] and name_score >= name_medium and not address_conflict:
        return "auto_duplicate", "same_phone_and_name_similarity"
    if row["same_domain_zip"] and name_score >= name_high and not hard_conflict:
        return "auto_duplicate", "same_domain_zip_and_name_similarity"

    # High Splink probability with locator evidence can still be risky when the
    # deterministic auto gates above did not pass, so it goes to human review.
    if probability >= auto_probability and strong_locator and not hard_conflict:
        return "review", "high_probability_with_risky_locator"
    if probability >= review_probability:
        return "review", "middle_or_high_splink_probability"
    if hard_conflict and name_score >= name_high:
        return "review", "high_name_similarity_with_locator_conflict"
    if strong_locator and name_score >= locator_review_name_min:
        return "review", "strong_locator_with_weaker_name_similarity"
    if name_score >= name_high and _same_nonblank(row.get("postal5_l"), row.get("postal5_r")):
        return "review", "high_name_similarity_same_zip"

    return "nonmatch", "below_thresholds"


def add_decisions(predictions: pd.DataFrame, config: dict[str, Any]) -> pd.DataFrame:
    """Add decision and evidence columns to every Splink candidate pair."""
    if predictions.empty:
        out = predictions.copy()
        for column in DECISION_COLUMNS:
            out[column] = []
        return out

    out = predictions.copy()
    out["name_similarity"] = _score_series(_series(out, "name_norm_l"), _series(out, "name_norm_r"))
    out["address_similarity"] = _score_series(_series(out, "address_norm_l"), _series(out, "address_norm_r"))

    # Locator agreement columns are deliberately plain: reviewers can understand
    # these faster than raw Splink evidence columns.
    out["same_full_address"] = [
        _same_nonblank(left, right)
        for left, right in zip(_series(out, "full_address_norm_l"), _series(out, "full_address_norm_r"))
    ]
    out["same_street_zip"] = [
        _same_nonblank(num_l, num_r)
        and _same_nonblank(street_l, street_r)
        and _same_nonblank(zip_l, zip_r)
        for num_l, num_r, street_l, street_r, zip_l, zip_r in zip(
            _series(out, "street_number_norm_l"),
            _series(out, "street_number_norm_r"),
            _series(out, "street_name_norm_l"),
            _series(out, "street_name_norm_r"),
            _series(out, "postal5_l"),
            _series(out, "postal5_r"),
        )
    ]
    out["same_phone"] = _same_phone_series(out)
    domain_l = _nonblank_text(_series(out, "website_registered_domain_l"))
    domain_r = _nonblank_text(_series(out, "website_registered_domain_r"))
    zip_l = _nonblank_text(_series(out, "postal5_l"))
    zip_r = _nonblank_text(_series(out, "postal5_r"))
    platform_l = _series(out, "website_is_platform_domain_l").map(_bool)
    platform_r = _series(out, "website_is_platform_domain_r").map(_bool)
    out["same_domain_zip"] = (domain_l != "") & (domain_l == domain_r) & (zip_l != "") & (zip_l == zip_r) & ~(
        platform_l | platform_r
    )
    out["strong_locator_agreement"] = (
        out["same_full_address"] | out["same_street_zip"] | out["same_phone"] | out["same_domain_zip"]
    )
    state_l = _nonblank_text(_series(out, "state_norm_l"))
    state_r = _nonblank_text(_series(out, "state_norm_r"))
    out["state_conflict"] = (state_l != "") & (state_r != "") & (state_l != state_r)
    out["postal_conflict"] = (zip_l != "") & (zip_r != "") & (zip_l != zip_r)
    out["address_conflict"] = out["state_conflict"] | out["postal_conflict"]
    # A hard conflict means location evidence disagrees strongly enough that a
    # high name score should not auto-merge the pair.
    out["hard_conflict"] = out["state_conflict"] | (
        out["postal_conflict"] & ~out["same_phone"] & ~out["same_domain_zip"]
    )

    policy = config.get("decision_policy", {})
    probability = pd.to_numeric(_series(out, "match_probability"), errors="coerce").fillna(0.0)
    auto_probability = float(policy.get("auto_match_probability", 0.97))
    review_probability = float(policy.get("review_match_probability", 0.75))
    name_high = int(policy.get("deterministic_name_high", 90))
    name_medium = int(policy.get("deterministic_name_medium", 82))
    address_high = int(policy.get("deterministic_address_high", 92))
    locator_review_name_min = int(policy.get("locator_review_name_min", 70))

    out["decision"] = "nonmatch"
    out["decision_reason"] = "below_thresholds"

    def set_pending(mask: pd.Series, decision: str, reason: str) -> None:
        """Apply the first matching rule and leave earlier decisions untouched."""
        pending_mask = mask & (out["decision"] == "nonmatch")
        out.loc[pending_mask, "decision"] = decision
        out.loc[pending_mask, "decision_reason"] = reason

    set_pending(
        out["same_full_address"] & (out["name_similarity"] >= name_medium),
        "auto_duplicate",
        "same_full_address_and_name_similarity",
    )
    set_pending(
        out["same_street_zip"]
        & (out["address_similarity"] >= address_high)
        & (
            (out["name_similarity"] >= name_medium)
            | (
                (out["name_similarity"] >= locator_review_name_min)
                & (out["same_phone"] | out["same_domain_zip"])
            )
        ),
        "auto_duplicate",
        "same_street_zip_and_address_similarity",
    )
    set_pending(
        out["same_phone"] & (out["name_similarity"] >= name_medium) & ~out["address_conflict"],
        "auto_duplicate",
        "same_phone_and_name_similarity",
    )
    set_pending(
        out["same_domain_zip"] & (out["name_similarity"] >= name_high) & ~out["hard_conflict"],
        "auto_duplicate",
        "same_domain_zip_and_name_similarity",
    )
    set_pending(
        (probability >= auto_probability) & out["strong_locator_agreement"] & ~out["hard_conflict"],
        "review",
        "high_probability_with_risky_locator",
    )
    set_pending(
        probability >= review_probability,
        "review",
        "middle_or_high_splink_probability",
    )
    set_pending(
        out["hard_conflict"] & (out["name_similarity"] >= name_high),
        "review",
        "high_name_similarity_with_locator_conflict",
    )
    set_pending(
        out["strong_locator_agreement"] & (out["name_similarity"] >= locator_review_name_min),
        "review",
        "strong_locator_with_weaker_name_similarity",
    )
    set_pending(
        (out["name_similarity"] >= name_high) & (zip_l != "") & (zip_l == zip_r),
        "review",
        "high_name_similarity_same_zip",
    )
    return out
