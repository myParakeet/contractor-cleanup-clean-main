"""Tests for pair-level auto-duplicate, review, and nonmatch decisions."""

import pandas as pd

from contractor_cleanup.decisions import add_decisions


def _prediction(**overrides):
    """Build one default candidate pair and override fields relevant to a test."""
    row = {
        "unique_id_l": "A",
        "unique_id_r": "B",
        "match_probability": 0.1,
        "name_norm_l": "acme heating",
        "name_norm_r": "acme heating",
        "address_norm_l": "1 main st austin TX 78701",
        "address_norm_r": "1 main st austin TX 78701",
        "full_address_norm_l": "1 main st austin tx 78701",
        "full_address_norm_r": "1 main st austin tx 78701",
        "street_number_norm_l": "1",
        "street_number_norm_r": "1",
        "street_name_norm_l": "main st",
        "street_name_norm_r": "main st",
        "postal5_l": "78701",
        "postal5_r": "78701",
        "phone_match_key_l": "",
        "phone_match_key_r": "",
        "phone_e164_l": "",
        "phone_e164_r": "",
        "phone_digits_l": "",
        "phone_digits_r": "",
        "website_registered_domain_l": "",
        "website_registered_domain_r": "",
        "state_norm_l": "TX",
        "state_norm_r": "TX",
    }
    row.update(overrides)
    return row


def test_exact_address_and_similar_name_auto_duplicates():
    # Same full address plus similar name is strong enough for automatic merge,
    # even when Splink's probability is low in this small synthetic example.
    predictions = pd.DataFrame(
        [
            {
                "unique_id_l": "A",
                "unique_id_r": "B",
                "match_probability": 0.2,
                "name_norm_l": "the water heater",
                "name_norm_r": "the water heater company",
                "address_norm_l": "808 calle plano camarillo CA 93012",
                "address_norm_r": "808 calle plano camarillo CA 93012",
                "full_address_norm_l": "808 calle plano camarillo ca 93012 usa",
                "full_address_norm_r": "808 calle plano camarillo ca 93012 usa",
                "street_number_norm_l": "808",
                "street_number_norm_r": "808",
                "street_name_norm_l": "calle plano",
                "street_name_norm_r": "calle plano",
                "postal5_l": "93012",
                "postal5_r": "93012",
                "phone_digits_l": "",
                "phone_digits_r": "",
                "website_registered_domain_l": "",
                "website_registered_domain_r": "",
                "state_norm_l": "CA",
                "state_norm_r": "CA",
            }
        ]
    )
    out = add_decisions(predictions, {"decision_policy": {}})
    assert out.loc[0, "decision"] == "auto_duplicate"
    assert bool(out.loc[0, "strong_locator_agreement"]) is True


def test_high_name_with_postal_conflict_goes_to_review():
    # A very similar name is not enough to auto-merge when ZIP/location evidence
    # conflicts. This protects multi-location or similarly named contractors.
    predictions = pd.DataFrame(
        [
            {
                "unique_id_l": "A",
                "unique_id_r": "B",
                "match_probability": 0.1,
                "name_norm_l": "acme heating",
                "name_norm_r": "acme heating",
                "address_norm_l": "1 main st austin TX 78701",
                "address_norm_r": "2 main st austin TX 78702",
                "full_address_norm_l": "1 main st austin tx 78701",
                "full_address_norm_r": "2 main st austin tx 78702",
                "street_number_norm_l": "1",
                "street_number_norm_r": "2",
                "street_name_norm_l": "main st",
                "street_name_norm_r": "main st",
                "postal5_l": "78701",
                "postal5_r": "78702",
                "phone_digits_l": "",
                "phone_digits_r": "",
                "website_registered_domain_l": "",
                "website_registered_domain_r": "",
                "state_norm_l": "TX",
                "state_norm_r": "TX",
            }
        ]
    )
    out = add_decisions(predictions, {"decision_policy": {}})
    assert out.loc[0, "decision"] == "review"
    assert bool(out.loc[0, "hard_conflict"]) is True


def test_missing_optional_columns_do_not_create_bad_lengths():
    predictions = pd.DataFrame(
        [
            {
                "unique_id_l": "A",
                "unique_id_r": "B",
                "match_probability": 0.8,
                "name_norm_l": "alpha heating",
                "name_norm_r": "alpha heating",
            }
        ]
    )

    out = add_decisions(predictions, {"decision_policy": {}})

    assert len(out) == 1
    assert out.loc[0, "decision"] == "review"
    assert out.loc[0, "decision_reason"] == "middle_or_high_splink_probability"


def test_locator_review_name_threshold_is_configurable():
    predictions = pd.DataFrame(
        [
            {
                "unique_id_l": "A",
                "unique_id_r": "B",
                "match_probability": 0.1,
                "name_norm_l": "alpha heating",
                "name_norm_r": "alpha cooling",
                "full_address_norm_l": "1 main st ca 90001",
                "full_address_norm_r": "1 main st ca 90001",
                "state_norm_l": "CA",
                "state_norm_r": "CA",
            }
        ]
    )

    out = add_decisions(
        predictions,
        {"decision_policy": {"deterministic_name_medium": 95, "locator_review_name_min": 95}},
    )

    assert out.loc[0, "decision"] == "nonmatch"


def test_high_probability_shared_phone_weak_name_goes_to_review_not_auto():
    # Shared phone can be real evidence, but a weak name and different address
    # should stay reviewable instead of disappearing into an automatic cluster.
    predictions = pd.DataFrame(
        [
            _prediction(
                match_probability=0.99,
                name_norm_l="residential ready",
                name_norm_r="summers plumbing heating and cooling",
                address_norm_l="720 e 4th st marion IN 46952",
                address_norm_r="614 e 4th st marion IN 46952",
                full_address_norm_l="720 e 4th st marion in 46952",
                full_address_norm_r="614 e 4th st marion in 46952",
                street_number_norm_l="720",
                street_number_norm_r="614",
                street_name_norm_l="e 4th st",
                street_name_norm_r="e 4th st",
                phone_match_key_l="+17656644328",
                phone_match_key_r="+17656644328",
                phone_e164_l="+17656644328",
                phone_e164_r="+17656644328",
                website_registered_domain_l="residentialready.com",
                website_registered_domain_r="summersphc.com",
                state_norm_l="IN",
                state_norm_r="IN",
                postal5_l="46952",
                postal5_r="46952",
            )
        ]
    )

    out = add_decisions(predictions, {"decision_policy": {}})

    assert bool(out.loc[0, "same_phone"]) is True
    assert out.loc[0, "decision"] == "review"
    assert out.loc[0, "decision_reason"] == "high_probability_with_risky_locator"


def test_same_phone_medium_name_without_address_conflict_can_auto_merge():
    predictions = pd.DataFrame(
        [
            _prediction(
                match_probability=0.4,
                name_norm_l="acme heating",
                name_norm_r="acme heating and air",
                address_norm_l="",
                address_norm_r="",
                full_address_norm_l="",
                full_address_norm_r="",
                street_number_norm_l="",
                street_number_norm_r="",
                street_name_norm_l="",
                street_name_norm_r="",
                phone_match_key_l="+15125550123",
                phone_match_key_r="+15125550123",
                phone_e164_l="+15125550123",
                phone_e164_r="+15125550123",
            )
        ]
    )

    out = add_decisions(predictions, {"decision_policy": {}})

    assert out.loc[0, "decision"] == "auto_duplicate"
    assert out.loc[0, "decision_reason"] == "same_phone_and_name_similarity"


def test_same_phone_uses_e164_when_raw_digits_differ():
    predictions = pd.DataFrame(
        [
            _prediction(
                match_probability=0.4,
                name_norm_l="acme heating",
                name_norm_r="acme heating",
                phone_match_key_l="+15089554776",
                phone_match_key_r="+15089554776",
                phone_e164_l="+15089554776",
                phone_e164_r="+15089554776",
                phone_digits_l="5089554776",
                phone_digits_r="15089554776",
            )
        ]
    )

    out = add_decisions(predictions, {"decision_policy": {}})

    assert bool(out.loc[0, "same_phone"]) is True


def test_high_probability_domain_zip_weak_name_goes_to_review_not_auto():
    predictions = pd.DataFrame(
        [
            _prediction(
                match_probability=0.99,
                name_norm_l="state agency training",
                name_norm_r="private contractor services",
                website_registered_domain_l="example.org",
                website_registered_domain_r="example.org",
                full_address_norm_l="",
                full_address_norm_r="",
                street_number_norm_l="",
                street_number_norm_r="",
                street_name_norm_l="",
                street_name_norm_r="",
                phone_match_key_l="",
                phone_match_key_r="",
            )
        ]
    )

    out = add_decisions(predictions, {"decision_policy": {}})

    assert bool(out.loc[0, "same_domain_zip"]) is True
    assert out.loc[0, "decision"] == "review"
    assert out.loc[0, "decision_reason"] == "high_probability_with_risky_locator"
