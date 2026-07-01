"""Read immutable source CSV inputs and attach audit lineage.

The raw files under `data/raw/` are never edited. This module reads the CSV,
checks that required columns exist, then adds lineage columns so every output
row can be traced back to a source row and input-file checksum.
"""

from __future__ import annotations

from dataclasses import dataclass
import logging
from pathlib import Path

import pandas as pd

from contractor_cleanup.paths import project_display_path
from contractor_cleanup.utils import file_sha256

LOGGER = logging.getLogger(__name__)

# Conservative safety caps. Raise them only after testing memory/runtime on a
# representative machine and recording that validation in docs or a run report.
MAX_INPUT_ROWS = 1_000_000
MAX_INPUT_COLUMNS = 250
MAX_FIELD_CHARS = 10_000


class InputValidationError(ValueError):
    """Raised when a source input violates pipeline safety or schema rules."""


# Columns the current DOE CSV must contain. If the form changes, update this
# list, normalization, outputs, and tests together.
REQUIRED_COLUMNS = [
    "DOE Unique Number",
    "Name",
    "Category",
    "Latitude",
    "Longitude",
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
]


@dataclass(frozen=True)
class InputMetadata:
    source_file: str
    input_file_sha256: str
    encoding: str
    row_count: int
    column_count: int


def read_source_csv(path: Path, encoding: str | None = None) -> tuple[pd.DataFrame, InputMetadata]:
    """Read the source CSV without changing it and attach row lineage."""
    encodings = [encoding] if encoding else ["utf-8-sig", "cp1252"]
    last_error: Exception | None = None
    df: pd.DataFrame | None = None
    used_encoding = encodings[0]

    # Try UTF-8 first, then cp1252 because exported spreadsheets often contain
    # Windows smart quotes or similar characters.
    for candidate in encodings:
        try:
            df = pd.read_csv(path, dtype=str, keep_default_na=False, encoding=candidate)
            used_encoding = candidate
            if candidate != encodings[0]:
                LOGGER.warning("Read %s with fallback encoding %s.", project_display_path(path), candidate)
            break
        except UnicodeDecodeError as exc:
            last_error = exc

    if df is None:
        raise UnicodeDecodeError(
            "unknown",
            b"",
            0,
            1,
            f"Unable to read {path} with {encodings}: {last_error}",
        )

    # Trim accidental spaces from headers before checking the schema.
    df = df.rename(columns={column: column.strip() for column in df.columns})
    if df.empty:
        raise InputValidationError(f"Input file {path} contains no rows.")
    if len(df) > MAX_INPUT_ROWS:
        raise InputValidationError(f"Input file {path} has {len(df)} rows; configured cap is {MAX_INPUT_ROWS}.")
    if len(df.columns) > MAX_INPUT_COLUMNS:
        raise InputValidationError(
            f"Input file {path} has {len(df.columns)} columns; configured cap is {MAX_INPUT_COLUMNS}."
        )
    longest_field = int(
        df.astype(str).map(len).max().max()
    )
    if longest_field > MAX_FIELD_CHARS:
        raise InputValidationError(
            f"Input file {path} contains a field with {longest_field} characters; "
            f"configured cap is {MAX_FIELD_CHARS}."
        )

    missing = [column for column in REQUIRED_COLUMNS if column not in df.columns]
    if missing:
        raise InputValidationError(f"Input is missing required columns: {missing}")

    raw_row_count = len(df)
    raw_column_count = len(df.columns)
    input_hash = file_sha256(path)
    source_file = project_display_path(path)

    df = df.copy()
    # Source row number starts at 2 because CSV row 1 is the header row.
    df.insert(0, "source_record_id", [f"SRC_{i:08d}" for i in range(1, len(df) + 1)])
    df.insert(1, "source_row_number", list(range(2, len(df) + 2)))
    df.insert(2, "source_file", source_file)
    df.insert(3, "input_file_sha256", input_hash)
    df.insert(4, "unique_id", df["source_record_id"])

    metadata = InputMetadata(
        source_file=source_file,
        input_file_sha256=input_hash,
        encoding=used_encoding,
        row_count=raw_row_count,
        column_count=raw_column_count,
    )
    return df, metadata


def profile_dataframe(df: pd.DataFrame) -> dict[str, object]:
    """Return simple counts used by `profile` and validation reports."""
    raw_columns = [column for column in REQUIRED_COLUMNS if column in df.columns]
    blank_counts = {
        column: int((df[column].astype(str).str.strip() == "").sum()) for column in raw_columns
    }
    unique_counts = {column: int(df[column].nunique(dropna=False)) for column in raw_columns}
    return {
        "row_count": int(len(df)),
        "column_count": int(len(raw_columns)),
        "pipeline_column_count": int(len(df.columns)),
        "blank_counts": blank_counts,
        "unique_counts": unique_counts,
    }
