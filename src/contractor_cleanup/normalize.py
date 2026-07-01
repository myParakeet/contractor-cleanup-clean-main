"""Normalize raw contractor fields into stable matching features.

Normalization means "turn messy human-entered text into consistent comparison
fields." The original columns are preserved; these helper fields only make fuzzy
matching more reproducible. When adding a new rule, document both what problem
it fixes and what real values it might accidentally erase.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

import pandas as pd
import phonenumbers
import tldextract


# Values that mean "no real data here." Treating them as blanks prevents
# placeholders like `#VALUE!` from looking like meaningful shared evidence.
TEXT_PLACEHOLDERS = {"", "#value!", "value!", "nan", "none", "null"}

# Legal suffixes rarely help identify whether two contractor rows describe the
# same place. Removing them makes "Acme LLC" and "Acme" comparable.
LEGAL_SUFFIXES = {
    "inc",
    "incorporated",
    "llc",
    "l l c",
    "corp",
    "corporation",
    "co",
    "company",
    "ltd",
    "limited",
}
# Project-specific wording that appears in names but is not part of the company
# identity. Add to this list only when review examples show the phrase is noise.
NOISE_PHRASES = {
    "bpi test center",
    "primary location",
}
# Street suffix normalization makes "Boulevard" and "Blvd." compare equally.
STREET_SUFFIXES = {
    "street": "st",
    "st.": "st",
    "avenue": "ave",
    "ave.": "ave",
    "boulevard": "blvd",
    "blvd.": "blvd",
    "road": "rd",
    "rd.": "rd",
    "drive": "dr",
    "dr.": "dr",
    "lane": "ln",
    "ln.": "ln",
    "court": "ct",
    "ct.": "ct",
    "circle": "cir",
    "cir.": "cir",
    "highway": "hwy",
    "hwy.": "hwy",
}
# Broad social/media domains are weak evidence. Sharing facebook.com is not the
# same as sharing a contractor-owned website.
PLATFORM_DOMAINS = {
    "facebook.com",
    "instagram.com",
    "linkedin.com",
    "x.com",
    "twitter.com",
    "youtube.com",
}

# Keep tldextract offline so runs do not depend on a live suffix-list download.
_DOMAIN_EXTRACTOR = tldextract.TLDExtract(suffix_list_urls=())


def as_text(value: Any) -> str:
    return "" if value is None else str(value).replace("\xa0", " ").strip()


def is_placeholder(value: Any) -> bool:
    return as_text(value).casefold() in TEXT_PLACEHOLDERS


def normalize_text(value: Any) -> str:
    """Lowercase text, remove punctuation noise, and collapse repeated spaces."""
    text = as_text(value).casefold()
    if text in TEXT_PLACEHOLDERS:
        return ""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(character for character in text if not unicodedata.combining(character))
    text = unicodedata.normalize("NFKC", text)
    text = re.sub(r"&", " and ", text)
    text = "".join(character if character.isalnum() else " " for character in text)
    return re.sub(r"\s+", " ", text).strip()


def normalize_name(value: Any) -> str:
    """Create the contractor-name field used by matching rules."""
    text = normalize_text(value)
    for phrase in NOISE_PHRASES:
        text = re.sub(rf"\b{re.escape(phrase)}\b", " ", text)
    tokens = [token for token in text.split() if token not in LEGAL_SUFFIXES]
    return re.sub(r"\s+", " ", " ".join(tokens)).strip()


def normalize_street_name(value: Any) -> str:
    """Normalize street names without changing the original address columns."""
    tokens = normalize_text(value).split()
    return " ".join(STREET_SUFFIXES.get(token, token) for token in tokens)


def normalize_unit(value: Any) -> str:
    """Normalize apartment/suite text so unit labels do not block comparison."""
    text = normalize_text(value)
    text = re.sub(r"\b(apartment|apt|suite|ste|unit|number|no)\b", "", text)
    return re.sub(r"\s+", " ", text).strip()


def normalize_postal5(value: Any) -> str:
    """Use the first five ZIP/postal digits for US-style ZIP matching."""
    digits = re.sub(r"\D+", "", as_text(value))
    return digits[:5]


def normalize_country(value: Any) -> str:
    """Standardize common country spellings used by survivor preferences."""
    text = normalize_text(value)
    if text in {"us", "usa", "u s a", "united states", "united states of america"}:
        return "USA"
    if text in {"ca", "can", "canada"}:
        return "Canada"
    return as_text(value)


def normalize_yes_no(value: Any) -> str:
    """Convert common yes/no spellings to the publication values `Yes`/`No`."""
    text = normalize_text(value)
    if text in {"yes", "y", "true", "1"}:
        return "Yes"
    if text in {"no", "n", "false", "0"}:
        return "No"
    return ""


def normalize_phone(value: Any, country: str = "US") -> tuple[str, str, bool]:
    """Return raw digits, E.164 phone text, and whether parsing found a valid number.

    E.164 is the international phone format such as `+16267958880`. Matching
    prefers it because it removes formatting differences and country-code
    ambiguity. Raw digits are retained as a fallback and for audit.
    """
    raw = as_text(value)
    digits = re.sub(r"\D+", "", raw)
    if not digits:
        return "", "", False

    normalized_country = normalize_country(country)
    region = "US" if normalized_country == "USA" else "CA" if normalized_country == "Canada" else None
    try:
        parsed = phonenumbers.parse(raw, region)
        valid = phonenumbers.is_valid_number(parsed)
        if valid:
            return digits, phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164), True
    except phonenumbers.NumberParseException:
        pass
    return digits, "", False


def normalize_website(value: Any) -> tuple[str, str, bool]:
    """Return host, registered domain, and whether the domain is a broad platform."""
    raw = as_text(value)
    if not raw or is_placeholder(raw):
        return "", "", False
    text = raw.casefold()
    text = re.sub(r"^https?://", "", text)
    text = re.sub(r"^www\.", "", text)
    host = text.split("/")[0].split("?")[0].strip()
    extracted = _DOMAIN_EXTRACTOR(host)
    registered = ".".join(part for part in [extracted.domain, extracted.suffix] if part)
    domain = registered or host
    return host, domain, domain in PLATFORM_DOMAINS


def parse_float(value: Any) -> tuple[float | None, bool, str]:
    """Parse coordinates while preserving why a value could not be used."""
    raw = as_text(value)
    if not raw:
        return None, False, "missing"
    if is_placeholder(raw):
        return None, False, "placeholder"
    try:
        return float(raw), True, ""
    except ValueError:
        return None, False, "invalid"


def make_address_norm(row: pd.Series) -> str:
    """Combine normalized address pieces into one comparison string."""
    parts = [
        row.get("street_number_norm", ""),
        row.get("street_name_norm", ""),
        row.get("unit_norm", ""),
        row.get("city_norm", ""),
        row.get("state_norm", ""),
        row.get("postal5", ""),
    ]
    return " ".join(str(part) for part in parts if str(part).strip())


def normalize_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    """Add deterministic helper columns used by blocking, scoring, and outputs."""
    out = df.copy()

    # Name fields: full normalized name plus a short prefix used by one blocking
    # rule to catch small spelling variants inside the same ZIP.
    out["name_norm"] = out["Name"].map(normalize_name)
    out["name_raw_norm"] = out["Name"].map(normalize_text)
    out["name_prefix"] = out["name_norm"].str[:8]
    out["category_norm"] = out["Category"].map(normalize_text)
    out["street_number_norm"] = out["Street_Number"].map(normalize_text)
    out["street_name_norm"] = out["Street_Name"].map(normalize_street_name)
    out["unit_norm"] = out["Apartment"].map(normalize_unit)
    out["city_norm"] = out["City_Locality"].map(normalize_text)
    out["state_norm"] = out["State_Province"].map(normalize_text).str.upper()
    out["postal5"] = out["Postal_Code"].map(normalize_postal5)
    out["country_norm"] = out["Country"].map(normalize_country)
    out["full_address_norm"] = out["Full_Address"].map(normalize_text)
    out["address_norm"] = out.apply(make_address_norm, axis=1)

    # Phone fields: keep every useful representation so decisions can prefer a
    # valid E.164 match but still show raw digits when parsing failed.
    phone_values = out.apply(lambda row: normalize_phone(row["Phone"], row["Country"]), axis=1)
    out["phone_digits"] = [item[0] for item in phone_values]
    out["phone_e164"] = [item[1] for item in phone_values]
    out["phone_valid"] = [item[2] for item in phone_values]
    out["phone_match_key"] = [
        phone_e164 or phone_digits
        for phone_digits, phone_e164 in zip(out["phone_digits"], out["phone_e164"])
    ]

    # Website fields: compare on registered domains, then flag broad platforms
    # so a shared Facebook/LinkedIn domain does not become strong evidence.
    website_values = out["Website"].map(normalize_website)
    out["website_domain"] = [item[0] for item in website_values]
    out["website_registered_domain"] = [item[1] for item in website_values]
    out["website_is_platform_domain"] = [item[2] for item in website_values]

    # Coordinates are parsed and quality-flagged only. This pipeline does not
    # geocode or decide duplicates from latitude/longitude.
    lat_values = out["Latitude"].map(parse_float)
    lon_values = out["Longitude"].map(parse_float)
    out["lat_num"] = [item[0] for item in lat_values]
    out["lat_valid"] = [item[1] for item in lat_values]
    out["lat_quality_note"] = [item[2] for item in lat_values]
    out["lon_num"] = [item[0] for item in lon_values]
    out["lon_valid"] = [item[1] for item in lon_values]
    out["lon_quality_note"] = [item[2] for item in lon_values]
    out["coord_valid"] = out["lat_valid"] & out["lon_valid"]

    cert_columns = [
        "is_cert_doe_home_energy_audit",
        "is_cert_doe_heat_pump_installation",
        "is_cert_doe_heat_pump_water_heater_installation",
    ]
    # Certification flags are normalized so later cluster merging can safely use
    # "any source row says Yes" without worrying about `Y`, `true`, or blanks.
    for column in cert_columns:
        out[f"{column}_norm"] = out[column].map(normalize_yes_no)

    return out
