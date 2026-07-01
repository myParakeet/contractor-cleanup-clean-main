"""Run Splink training, prediction, clustering, and model diagnostics."""

from __future__ import annotations

from dataclasses import dataclass, field
import logging
from pathlib import Path
from typing import Any

import pandas as pd
import duckdb
from splink import Linker
from splink.internals.duckdb.database_api import DuckDBAPI

from contractor_cleanup.paths import project_display_path
from contractor_cleanup.splink_settings import build_settings, training_blocking_rules

LOGGER = logging.getLogger(__name__)


def _set_splink_log_level(level: int = logging.WARNING) -> None:
    logging.getLogger("splink").setLevel(level)
    for logger_name in logging.Logger.manager.loggerDict:
        if str(logger_name).startswith("splink."):
            logging.getLogger(str(logger_name)).setLevel(level)


@dataclass
class SplinkRunResult:
    predictions: pd.DataFrame
    clusters: pd.DataFrame
    candidate_counts_by_rule: pd.DataFrame
    training_steps_attempted: int = 0
    training_steps_succeeded: int = 0
    warnings: list[str] = field(default_factory=list)


def _candidate_counts(predictions: pd.DataFrame, config: dict[str, Any]) -> pd.DataFrame:
    names = [item.get("name", str(index)) for index, item in enumerate(config.get("blocking_rules", []))]
    if "match_key" not in predictions.columns:
        return pd.DataFrame(columns=["match_key", "blocking_rule", "candidate_pairs"])

    counts = predictions.groupby("match_key", dropna=False).size().reset_index(name="candidate_pairs")
    counts["match_key_int"] = counts["match_key"].astype(str).str.extract(r"(\d+)").fillna("-1").astype(int)
    counts["blocking_rule"] = counts["match_key_int"].map(
        lambda value: names[value] if 0 <= value < len(names) else f"rule_{value}"
    )
    return counts[["match_key", "blocking_rule", "candidate_pairs"]]


def run_splink(
    normalized_df: pd.DataFrame,
    config: dict[str, Any],
    run_dir: Path,
) -> SplinkRunResult:
    warnings: list[str] = []
    training_steps_attempted = 0
    training_steps_succeeded = 0
    diagnostics_dir = run_dir / "splink_model_diagnostics"
    diagnostics_dir.mkdir(parents=True, exist_ok=True)

    settings = build_settings(config)
    db_path = diagnostics_dir / "splink.duckdb"
    duckdb_threads = int(config.get("runtime", {}).get("duckdb_threads", 1))
    LOGGER.info("Creating Splink linker backed by %s.", project_display_path(db_path))
    LOGGER.info("Setting DuckDB threads to %s for this run.", duckdb_threads)
    duckdb_connection = duckdb.connect(str(db_path))
    duckdb_connection.execute(f"SET threads = {duckdb_threads}")
    linker = Linker(
        normalized_df,
        settings,
        DuckDBAPI(duckdb_connection),
        set_up_basic_logging=True,
        validate_settings=True,
    )
    _set_splink_log_level(logging.WARNING)

    training = config.get("training", {})
    if training.get("estimate_u_using_random_sampling", True):
        training_steps_attempted += 1
        max_pairs = float(training.get("max_random_pairs", 1000000))
        if max_pairs <= 1000000:
            warnings.append(
                "Splink u-probability sampling used max_random_pairs="
                f"{int(max_pairs)}. This is suitable for baseline runs but should be "
                "raised and revalidated for large production runs."
            )
        try:
            linker.training.estimate_u_using_random_sampling(
                max_pairs=max_pairs,
                seed=int(training.get("random_seed", 42)),
            )
            training_steps_succeeded += 1
        except Exception as exc:
            warnings.append(f"Splink u-probability random sampling failed: {exc}")

    if training.get("estimate_probability_two_random_records_match", True):
        rules = training.get("deterministic_matching_rules", [])
        if rules:
            training_steps_attempted += 1
            try:
                linker.training.estimate_probability_two_random_records_match(
                    deterministic_matching_rules=rules,
                    recall=float(training.get("deterministic_recall", 0.7)),
                )
                training_steps_succeeded += 1
            except Exception as exc:
                warnings.append(
                    "Splink probability_two_random_records_match estimation failed: "
                    f"{exc}"
                )

    for rule in training_blocking_rules(config):
        training_steps_attempted += 1
        try:
            linker.training.estimate_parameters_using_expectation_maximisation(rule)
            training_steps_succeeded += 1
        except Exception as exc:
            warnings.append(f"Splink EM training failed for {rule}: {exc}")

    if training_steps_attempted and training_steps_succeeded < training_steps_attempted:
        warning_text = "; ".join(warnings) if warnings else "no detailed Splink warning was captured"
        if training_steps_succeeded == 0:
            raise RuntimeError(f"All {training_steps_attempted} Splink training steps failed: {warning_text}")
        raise RuntimeError(
            "Splink training did not complete reproducibly: "
            f"{training_steps_succeeded}/{training_steps_attempted} steps succeeded. {warning_text}"
        )
    LOGGER.info(
        "Splink training completed: %s/%s steps succeeded.",
        training_steps_succeeded,
        training_steps_attempted,
    )

    model_json_path = run_dir / "splink_settings_resolved.json"
    try:
        linker.misc.save_model_to_json(str(model_json_path), overwrite=True)
    except Exception as exc:
        warnings.append(f"Saving Splink model JSON failed: {exc}")

    threshold = config.get("decision_policy", {}).get("prediction_min_probability", 0.0)
    LOGGER.info("Predicting candidate pair probabilities at threshold %s.", threshold)
    predictions_sdf = linker.inference.predict(threshold_match_probability=float(threshold))
    predictions = predictions_sdf.as_pandas_dataframe()

    auto_threshold = float(config.get("decision_policy", {}).get("auto_match_probability", 0.97))
    try:
        clusters_sdf = linker.clustering.cluster_pairwise_predictions_at_threshold(
            predictions_sdf,
            threshold_match_probability=auto_threshold,
        )
        clusters = clusters_sdf.as_pandas_dataframe()
    except Exception as exc:
        warnings.append(f"Splink clustering failed; cluster logic will use decisions only: {exc}")
        clusters = pd.DataFrame()

    diagnostics = config.get("diagnostics", {})
    if diagnostics.get("write_dashboards", False) and len(predictions) <= int(
        diagnostics.get("max_dashboard_pairs", 50000)
    ):
        try:
            linker.visualisations.comparison_viewer_dashboard(
                predictions_sdf,
                str(diagnostics_dir / "comparison_viewer.html"),
                overwrite=True,
            )
            if not clusters.empty:
                linker.visualisations.cluster_studio_dashboard(
                    predictions_sdf,
                    clusters_sdf,
                    str(diagnostics_dir / "cluster_studio.html"),
                    overwrite=True,
                )
        except Exception as exc:
            warnings.append(f"Splink dashboard generation failed: {exc}")

    return SplinkRunResult(
        predictions=predictions,
        clusters=clusters,
        candidate_counts_by_rule=_candidate_counts(predictions, config),
        training_steps_attempted=training_steps_attempted,
        training_steps_succeeded=training_steps_succeeded,
        warnings=warnings,
    )
