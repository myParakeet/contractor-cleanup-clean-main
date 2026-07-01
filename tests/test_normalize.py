"""Tests for turning messy raw values into stable matching helper fields."""

import pandas as pd

from contractor_cleanup.normalize import (
    normalize_dataframe,
    normalize_name,
    normalize_phone,
    normalize_street_name,
    normalize_website,
)


def test_normalize_name_removes_noise_and_legal_suffixes():
    assert normalize_name("ACME Energy, LLC - BPI Test Center") == "acme energy"


def test_normalize_name_folds_accents_and_retains_cjk_letters():
    assert normalize_name("Café Niño LLC") == "cafe nino"
    assert normalize_name("Straße HVAC") == "strasse hvac"
    assert normalize_name("北京 HVAC") != normalize_name("上海 HVAC")
    assert normalize_name("北京 HVAC")
    assert normalize_name("上海 HVAC")


def test_normalize_street_suffixes_are_stable():
    assert normalize_street_name("204 South Rosemead Boulevard") == "204 south rosemead blvd"


def test_phone_normalization_returns_digits_and_e164_for_valid_us_number():
    digits, e164, valid = normalize_phone("(626) 795-8880", "USA")
    assert digits == "6267958880"
    assert e164 == "+16267958880"
    assert valid is True


def test_website_normalization_extracts_registered_domain_without_network():
    host, registered, is_platform = normalize_website("https://www.airtechac.com/service")
    assert host == "airtechac.com"
    assert registered == "airtechac.com"
    assert is_platform is False


def test_normalize_dataframe_flags_coordinate_placeholders():
    # `#VALUE!` is a spreadsheet error, not a real coordinate. The pipeline
    # should keep the row but mark the coordinate as unusable.
    df = pd.DataFrame(
        [
            {
                "DOE Unique Number": "DOE_1",
                "Name": "Example Inc.",
                "Category": "hvac contractor",
                "Latitude": "#VALUE!",
                "Longitude": "-121.1",
                "Full_Address": "#VALUE!",
                "Street_Number": "10",
                "Street_Name": "Main Street",
                "Apartment": "",
                "City_Locality": "Sacramento",
                "State_Province": "CA",
                "Postal_Code": "95825",
                "Country": "USA",
                "Phone": "",
                "Website": "",
                "is_cert_doe_home_energy_audit": "Yes",
                "is_cert_doe_heat_pump_installation": "No",
                "is_cert_doe_heat_pump_water_heater_installation": "No",
                "Updated": "",
            }
        ]
    )
    out = normalize_dataframe(df)
    assert bool(out.loc[0, "lat_valid"]) is False
    assert out.loc[0, "lat_quality_note"] == "placeholder"
    assert bool(out.loc[0, "coord_valid"]) is False
    assert out.loc[0, "address_norm"] == "10 main st sacramento CA 95825"


def test_normalize_dataframe_adds_phone_match_key_from_e164():
    # Matching should use the cleaned E.164 phone when possible because it is
    # more consistent than whatever formatting appeared in the source CSV.
    df = pd.DataFrame(
        [
            {
                "DOE Unique Number": "DOE_1",
                "Name": "Example Inc.",
                "Category": "hvac contractor",
                "Latitude": "",
                "Longitude": "",
                "Full_Address": "",
                "Street_Number": "10",
                "Street_Name": "Main Street",
                "Apartment": "",
                "City_Locality": "Sacramento",
                "State_Province": "CA",
                "Postal_Code": "95825",
                "Country": "USA",
                "Phone": "1 (626) 795-8880",
                "Website": "",
                "is_cert_doe_home_energy_audit": "Yes",
                "is_cert_doe_heat_pump_installation": "No",
                "is_cert_doe_heat_pump_water_heater_installation": "No",
                "Updated": "",
            }
        ]
    )

    out = normalize_dataframe(df)

    assert out.loc[0, "phone_digits"] == "16267958880"
    assert out.loc[0, "phone_e164"] == "+16267958880"
    assert out.loc[0, "phone_match_key"] == "+16267958880"
