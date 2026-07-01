"""Command-line entry points for profiling and de-duplicating contractor data.

This file is the pipeline's table of contents. `run_dedupe` calls each major
step in order: read input, normalize, run Splink, classify decisions, cluster,
choose survivor rows, write outputs, and write validation.
"""

from __future__ import annotations

import argparse
import logging
import shutil
import subprocess
import sys
from pathlib import Path

from contractor_cleanup.canonical_ids import load_canonical_registry
from contractor_cleanup.blocking_validation import validate_known_examples
from contractor_cleanup.clustering import build_clusters
from contractor_cleanup.decisions import add_decisions
from contractor_cleanup.finalize import FinalizationError, finalize_run, save_cluster_review_decision
from contractor_cleanup.ingest import profile_dataframe, read_source_csv
from contractor_cleanup.model import run_splink
from contractor_cleanup.normalize import normalize_dataframe
from contractor_cleanup.outputs import write_standard_outputs
from contractor_cleanup.paths import (
    DEFAULT_CURRENT_DATASET,
    DEFAULT_CANONICAL_REGISTRY,
    DEFAULT_KNOWN_EXAMPLES,
    DEFAULT_OUTPUTS_DIR,
    DEFAULT_SPLINK_CONFIG,
    DEFAULT_SURVIVOR_CONFIG,
    project_display_path,
)
from contractor_cleanup.survivor import build_clean_contractors
from contractor_cleanup.utils import load_yaml, make_run_dir, source_revision
from contractor_cleanup.validation import write_validation_report

LOGGER = logging.getLogger(__name__)


def positive_int(value: str) -> int:
    """Argparse type for counts where 0 silently changes pipeline meaning."""
    try:
        parsed = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("must be an integer greater than or equal to 1") from exc
    if parsed < 1:
        raise argparse.ArgumentTypeError("must be greater than or equal to 1")
    return parsed


def set_splink_log_level(level: int = logging.WARNING) -> None:
    logging.getLogger("splink").setLevel(level)
    for logger_name in logging.Logger.manager.loggerDict:
        if str(logger_name).startswith("splink."):
            logging.getLogger(str(logger_name)).setLevel(level)


def configure_logging(log_path: Path | None = None) -> None:
    """Log to the terminal and, for full runs, to `outputs/.../run.log`."""
    handlers: list[logging.Handler] = [logging.StreamHandler()]
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        handlers.append(logging.FileHandler(log_path, encoding="utf-8"))
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=handlers,
        force=True,
    )
    set_splink_log_level(logging.WARNING)


def build_parser() -> argparse.ArgumentParser:
    """Define commands a new maintainer can run from the project root."""
    parser = argparse.ArgumentParser(
        prog="contractor-cleanup",
        description="Normalize and de-duplicate DOE contractor point-of-interest records.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    profile_parser = subparsers.add_parser("profile", help="Profile the source CSV without matching.")
    profile_parser.add_argument("--input", type=Path, default=DEFAULT_CURRENT_DATASET, help="Source CSV to profile.")
    profile_parser.add_argument("--encoding", default=None, help="Optional CSV encoding override, such as cp1252.")

    dedupe_parser = subparsers.add_parser(
        "dedupe-current",
        help="Run the full normalization, matching, clustering, and output pipeline.",
    )
    dedupe_parser.add_argument("--input", type=Path, default=DEFAULT_CURRENT_DATASET, help="Source CSV to clean.")
    dedupe_parser.add_argument(
        "--splink-config",
        type=Path,
        default=DEFAULT_SPLINK_CONFIG,
        help="YAML file with blocking, comparison, training, and decision settings.",
    )
    dedupe_parser.add_argument(
        "--survivor-config",
        type=Path,
        default=DEFAULT_SURVIVOR_CONFIG,
        help="YAML file with canonical ID and survivor-row selection rules.",
    )
    dedupe_parser.add_argument(
        "--known-examples",
        type=Path,
        default=DEFAULT_KNOWN_EXAMPLES,
        help="YAML file with seed pairs/groups used in validation output.",
    )
    dedupe_parser.add_argument(
        "--canonical-registry",
        type=Path,
        default=DEFAULT_CANONICAL_REGISTRY,
        help="CSV registry for stable canonical IDs. Missing/empty registry creates proposed new IDs.",
    )
    dedupe_parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUTS_DIR, help="Base output folder.")
    dedupe_parser.add_argument("--encoding", default=None, help="Optional CSV encoding override, such as cp1252.")
    dedupe_parser.add_argument("--timestamp", default=None, help="Optional run timestamp for reproducibility.")
    dedupe_parser.add_argument(
        "--limit-rows",
        type=positive_int,
        default=None,
        help="Optional smoke-test limit. Do not use for publication runs.",
    )

    ui_parser = subparsers.add_parser("ui", help="Open the local desktop web UI.")
    ui_parser.add_argument("--port", type=int, default=7321, help="Localhost port for the UI server.")
    ui_parser.add_argument("--no-open", action="store_true", help="Start the server without opening a browser.")

    finalize_parser = subparsers.add_parser(
        "finalize-run",
        help="Apply saved review decisions and write final_unique_contractors.csv for one run.",
    )
    finalize_parser.add_argument(
        "--run-dir",
        type=Path,
        required=True,
        help="Completed run folder under outputs/.",
    )
    finalize_parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Optional final CSV path. Defaults to final_unique_contractors.csv inside the run folder.",
    )

    ack_cluster_parser = subparsers.add_parser(
        "ack-cluster-review",
        help="Record an audited acknowledgement for one cluster-level review reason.",
    )
    ack_cluster_parser.add_argument(
        "--run-dir",
        type=Path,
        required=True,
        help="Completed run folder under outputs/.",
    )
    ack_cluster_parser.add_argument(
        "--run-cluster-id",
        required=True,
        help="run_cluster_id from cluster_summary.csv to acknowledge.",
    )
    ack_cluster_parser.add_argument(
        "--reviewer-email",
        required=True,
        help="Reviewer identity to record in cluster_review_decisions.csv.",
    )
    ack_cluster_parser.add_argument(
        "--note",
        required=True,
        help="Audit note explaining why the cluster-level review reason is accepted.",
    )
    return parser


def run_profile(args: argparse.Namespace) -> int:
    """Read the source file and print basic shape information only."""
    configure_logging()
    df, metadata = read_source_csv(args.input, encoding=args.encoding)
    profile = profile_dataframe(df)
    LOGGER.info("Source file: %s", metadata.source_file)
    LOGGER.info("Encoding: %s", metadata.encoding)
    LOGGER.info("SHA256: %s", metadata.input_file_sha256)
    LOGGER.info("Rows: %s", profile["row_count"])
    LOGGER.info("Columns: %s", profile["column_count"])
    return 0


def run_dedupe(args: argparse.Namespace) -> int:
    """Run the full cleanup workflow and write a self-contained output folder."""
    command = subprocess.list2cmdline(["python", "-m", "contractor_cleanup", *sys.argv[1:]])

    # Load config before creating a run folder so typos do not leave orphans.
    configure_logging()
    try:
        splink_config = load_yaml(args.splink_config)
        survivor_config = load_yaml(args.survivor_config)
        known_examples_config = load_yaml(args.known_examples)
        canonical_registry = load_canonical_registry(args.canonical_registry)
        if not args.input.exists():
            raise FileNotFoundError(f"Input CSV was not found: {args.input}")
        raw_df, metadata = read_source_csv(args.input, encoding=args.encoding)
    except (FileNotFoundError, UnicodeError, ValueError) as exc:
        LOGGER.error("Run could not start: %s", exc)
        return 1
    if args.limit_rows:
        # `--limit-rows` is for fast smoke tests. The metadata keeps the source
        # checksum from the full file so the run remains traceable to the input.
        raw_df = raw_df.head(args.limit_rows).copy()
        metadata = metadata.__class__(
            source_file=metadata.source_file,
            input_file_sha256=metadata.input_file_sha256,
            encoding=metadata.encoding,
            row_count=len(raw_df),
            column_count=metadata.column_count,
        )

    run_dir = make_run_dir(args.output_dir, "current_dataset_dedupe", timestamp=args.timestamp)
    configure_logging(run_dir / "run.log")
    LOGGER.info("Run directory: %s", project_display_path(run_dir))

    # Copy config into the run folder so future reviewers can see exactly which
    # knobs were used, even if `config/` changes later.
    shutil.copy2(args.splink_config, run_dir / "splink_current_dataset.yml")
    shutil.copy2(args.survivor_config, run_dir / "survivor_rules.yml")
    shutil.copy2(args.known_examples, run_dir / "known_examples.yml")
    if args.canonical_registry.exists():
        shutil.copy2(args.canonical_registry, run_dir / "canonical_id_registry.csv")

    profile = profile_dataframe(raw_df)
    profile.update(
        {
            "source_file": metadata.source_file,
            "input_file_sha256": metadata.input_file_sha256,
            "encoding": metadata.encoding,
            "limit_rows": args.limit_rows,
            "is_smoke": args.limit_rows is not None,
            **source_revision(),
        }
    )
    LOGGER.info("Normalizing %s source rows.", len(raw_df))
    normalized = normalize_dataframe(raw_df)
    LOGGER.info("Running Splink matching.")
    splink_result = run_splink(normalized, splink_config, run_dir)
    LOGGER.info("Classifying %s candidate pairs.", len(splink_result.predictions))
    match_edges = add_decisions(splink_result.predictions, splink_config)

    # Automatic clusters are built only from `auto_duplicate` edges. Review
    # edges are preserved separately so a person can decide them later.
    max_review_edges = int(splink_config.get("decision_policy", {}).get("max_review_edges", 100000))
    clusters = build_clusters(
        normalized,
        match_edges,
        canonical_id_prefix=survivor_config.get("canonical_id_prefix", "DOE_LOC"),
        max_review_edges=max_review_edges,
        canonical_registry=canonical_registry,
    )
    clean_contractors = build_clean_contractors(
        normalized,
        clusters.source_to_canonical,
        clusters.cluster_summary,
        survivor_config=survivor_config,
    )
    known_results = validate_known_examples(match_edges, known_examples_config)

    write_standard_outputs(
        run_dir=run_dir,
        normalized=normalized,
        match_edges=match_edges,
        clean_contractors=clean_contractors,
        source_to_canonical=clusters.source_to_canonical,
        cluster_summary=clusters.cluster_summary,
        review_queue=clusters.review_queue,
        candidate_counts=splink_result.candidate_counts_by_rule,
        known_example_results=known_results,
        canonical_registry_proposals=clusters.canonical_registry_proposals,
        profile=profile,
    )
    warnings = list(splink_result.warnings)
    warnings.extend(clusters.warnings)
    if canonical_registry.empty:
        warnings.append(
            "No active canonical ID registry entries were loaded; canonical IDs in this run are proposals."
        )
    if args.encoding is None and metadata.encoding == "cp1252":
        warnings.append("Input was read with fallback encoding cp1252 after utf-8-sig failed.")
    if args.limit_rows:
        warnings.append(
            f"This run used --limit-rows {args.limit_rows}; it is a smoke test, not a publication run."
        )

    write_validation_report(
        run_dir=run_dir,
        command=command,
        metadata=metadata,
        normalized=normalized,
        match_edges=match_edges,
        clean_contractors=clean_contractors,
        source_to_canonical=clusters.source_to_canonical,
        cluster_summary=clusters.cluster_summary,
        review_queue=clusters.review_queue,
        candidate_counts=splink_result.candidate_counts_by_rule,
        canonical_registry_proposals=clusters.canonical_registry_proposals,
        known_examples=known_results,
        splink_config=splink_config,
        canonical_registry_path=args.canonical_registry,
        warnings=warnings,
        training_steps_attempted=splink_result.training_steps_attempted,
        training_steps_succeeded=splink_result.training_steps_succeeded,
    )

    LOGGER.info("Run complete: %s", project_display_path(run_dir))
    LOGGER.info("Clean output: %s", project_display_path(run_dir / "clean_contractors.csv"))
    LOGGER.info("Review queue: %s", project_display_path(run_dir / "review_queue.csv"))
    LOGGER.info("Validation report: %s", project_display_path(run_dir / "validation_report.md"))
    return 0


def run_finalize(args: argparse.Namespace) -> int:
    """Apply review decisions from an existing run and write final artifacts."""
    configure_logging()
    run_dir = args.run_dir
    survivor_config_path = run_dir / "survivor_rules.yml"
    survivor_config = load_yaml(survivor_config_path) if survivor_config_path.exists() else {}
    try:
        result = finalize_run(
            run_dir,
            output_path=args.output,
            survivor_config=survivor_config,
        )
    except FinalizationError as exc:
        LOGGER.error("Run could not be finalized: %s", exc)
        return 1
    LOGGER.info("Final unique contractors: %s", project_display_path(result.path))
    LOGGER.info("Final source map: %s", project_display_path(result.source_map_path))
    LOGGER.info("Finalization report: %s", project_display_path(result.report_path))
    LOGGER.info("Final rows: %s", result.row_count)
    return 0


def run_ack_cluster_review(args: argparse.Namespace) -> int:
    """Record an audited cluster-level review acknowledgement."""
    configure_logging()
    try:
        path = save_cluster_review_decision(
            args.run_dir,
            args.run_cluster_id,
            reviewer_email=args.reviewer_email,
            note=args.note,
        )
    except FinalizationError as exc:
        LOGGER.error("Cluster review acknowledgement was not saved: %s", exc)
        return 1
    LOGGER.info("Cluster review acknowledgement saved: %s", project_display_path(path))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "profile":
        return run_profile(args)
    if args.command == "dedupe-current":
        return run_dedupe(args)
    if args.command == "finalize-run":
        return run_finalize(args)
    if args.command == "ack-cluster-review":
        return run_ack_cluster_review(args)
    if args.command == "ui":
        from contractor_cleanup.ui.server import run_ui

        return run_ui(port=args.port, no_open=args.no_open)
    parser.error(f"Unknown command: {args.command}")
    return 2
