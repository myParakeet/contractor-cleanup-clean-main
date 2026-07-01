"""Validate configured seed examples against generated match edges.

These checks answer one narrow question: did configured example records appear
among the generated candidate pairs and automatic duplicate pairs? They are
smoke checks, not a complete labeled evaluation set.
"""

from __future__ import annotations

from itertools import combinations
from typing import Any

import pandas as pd


def _pair_set(edges: pd.DataFrame, left_col: str, right_col: str) -> set[frozenset[str]]:
    """Represent pairs without caring which record Splink placed left/right."""
    if edges.empty or left_col not in edges.columns or right_col not in edges.columns:
        return set()
    return {
        frozenset([str(left), str(right)])
        for left, right in zip(edges[left_col], edges[right_col])
        if str(left) and str(right)
    }


def validate_known_examples(match_edges: pd.DataFrame, examples_config: dict[str, Any]) -> pd.DataFrame:
    """Summarize whether known example groups were found in match outputs."""
    missing_columns = [
        column
        for column in ["DOE Unique Number_l", "DOE Unique Number_r", "decision"]
        if column not in match_edges.columns
    ]
    candidate_pairs = _pair_set(match_edges, "DOE Unique Number_l", "DOE Unique Number_r")
    auto_pairs = _pair_set(
        match_edges[match_edges.get("decision", "") == "auto_duplicate"],
        "DOE Unique Number_l",
        "DOE Unique Number_r",
    )

    rows = []
    for group in examples_config.get("known_match_groups", []):
        source_ids = [str(value) for value in group.get("source_doe_unique_numbers", [])]
        expected_pairs = [frozenset(pair) for pair in combinations(source_ids, 2)]
        found_pairs = [pair for pair in expected_pairs if pair in candidate_pairs]
        found_auto_pairs = [pair for pair in expected_pairs if pair in auto_pairs]
        rows.append(
            {
                "example_name": group.get("name", ""),
                "source_doe_unique_numbers": " | ".join(source_ids),
                "expected_pair_count": len(expected_pairs),
                "candidate_pair_count_found": len(found_pairs),
                "auto_pair_count_found": len(found_auto_pairs),
                "all_candidate_pairs_found": len(found_pairs) == len(expected_pairs),
                "any_candidate_pair_found": len(found_pairs) > 0,
                "validation_note": (
                    f"Missing match edge columns: {missing_columns}" if missing_columns else ""
                ),
            }
        )
    return pd.DataFrame(rows)
