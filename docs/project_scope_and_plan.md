# Project Scope and Planning Outline

> Reader note for new maintainers: this planning document explains why the
> project exists and what it aims to become. For "how do I run or safely change
> this today?", start with `../README.md` and `newbie_guide.md`.

Date: 2026-06-03

## Purpose

Build a Python-first, reproducible data-cleanup pipeline for DOE Energy Skilled
Recognized Contractors point-of-interest records. The pipeline should normalize
contractor records, identify duplicate contractor/location records at production
scale, produce a professional canonical output, and preserve enough evidence for
human review and audit.

The current CSV in `data/raw/current_dataset/` is a sample/schema source, not a
production-size assumption. The architecture should support hundreds of
thousands of records.

## Primary Outcome

The project should produce a run-stamped output package containing:

- `clean_contractors.csv`: one canonical record per accepted unique
  contractor/location.
- `source_to_canonical.csv`: every source row mapped to a canonical ID, review
  status, or non-merged unique record.
- `match_edges.csv`: pair-level evidence, blocking rules, Splink match weights,
  probabilities, and decisions.
- `review_queue.csv`: ambiguous pairs or clusters for human review.
- `cluster_summary.csv`: cluster-level status, member counts, conflicts, and
  survivor decisions.
- `splink_settings_resolved.json`: exact model settings used for the run.
- `splink_model_diagnostics/`: model charts and diagnostics retained for audit.
- `validation_report.md`: exact commands, inputs, checksums, row counts,
  validation samples, and limitations.

## In Scope

- Read-only ingestion from `data/raw/`.
- Schema profiling and input validation.
- Deterministic normalization of names, addresses, phones, websites,
  certification flags, and coordinate fields.
- Splink-first deduplication with DuckDB-backed candidate generation,
  comparisons, probabilistic scoring, and clustering.
- Blocking-rule design and recall validation.
- Threshold policy for auto-merge, human-review, and non-match decisions.
- Human-review queue generation.
- Canonical survivor construction from source-backed field selection.
- Traceability from output rows back to source file, source row, source DOE ID,
  and match evidence.
- Tests for normalization, Splink settings generation, blocking validation,
  clustering, survivor logic, and output schemas.
- Documentation for setup, commands, run artifacts, and validation results.

## Out Of Scope For The First Duplicate-Resolution Milestone

- Owning the geocoding/lat-long assignment process.
- Correcting or enriching source addresses through external APIs.
- Editing or overwriting any file under `data/raw/`.
- Building a web app for human review.
- Training a Dedupe active-learning model.
- Manual one-off spreadsheet cleanup as the primary workflow.
- Claiming validation beyond commands and samples actually exercised.

Geocoding should become a separate follow-on milestone because the sample data
already shows coordinate quality problems. Until that stage is controlled,
coordinates should be parsed, quality-flagged, and used cautiously in matching.

## Key Architecture Decisions

| Decision | Direction |
| --- | --- |
| Primary entity-resolution engine | Splink with DuckDB backend. |
| Supporting fuzzy library | RapidFuzz for tests, QA helpers, and small review utilities. |
| Data processing | Python with pandas, DuckDB, and Parquet-capable intermediates. |
| Configuration | Versioned config files under `config/`. |
| Source lineage | Required for every output row and pairwise decision. |
| Ambiguity handling | Separate human-review outputs from automatic decisions. |
| Stable canonical IDs | Registry-backed `canonical_id` values with run-local `run_cluster_id` and cluster fingerprints. |
| Final output | Canonical contractor/location records, not merely first-row survivors. |

## Proposed Repository Structure

```text
config/
  splink_current_dataset.yml
  survivor_rules.yml
docs/
  fuzzy_matching_tooling_recommendation.md
  project_scope_and_plan.md
outputs/
  YYYYMMDD_HHMMSS_current_dataset_dedupe/
src/
  contractor_cleanup/
    __init__.py
    cli.py
    ingest.py
    normalize.py
    splink_settings.py
    blocking_validation.py
    model.py
    clustering.py
    survivor.py
    outputs.py
    validation.py
tests/
  test_normalize.py
  test_splink_settings.py
  test_blocking_validation.py
  test_clustering.py
  test_survivor.py
  test_outputs.py
```

## Workstreams

### 1. Project Foundation

Goal: create a runnable, maintainable Python project skeleton.

Deliverables:

- `pyproject.toml` with dependencies and console/script entry point.
- Source package under `src/contractor_cleanup/`.
- Test package under `tests/`.
- Initial config files under `config/`.
- `README.md` or run documentation with setup commands.

Acceptance criteria:

- A new maintainer can install dependencies from the project root.
- `pytest` runs.
- A CLI command prints help.
- No raw data files are modified.

### 2. Ingestion and Profiling

Goal: load raw inputs reproducibly and capture source lineage.

Deliverables:

- Input reader that handles encoding explicitly.
- Source-row IDs and input checksums.
- Basic schema validation for required columns.
- Profiling summary for row counts, blanks, invalid coordinates, and value
  distributions.

Acceptance criteria:

- Every input row has a stable source ID.
- The pipeline fails clearly if required columns are missing.
- Profiling output is written into the run folder.

### 3. Normalization

Goal: produce deterministic normalized fields used by Splink and survivor logic.

Deliverables:

- Normalized contractor name fields.
- Normalized address component fields.
- Phone normalization with valid/invalid flags.
- Website/domain normalization.
- Certification boolean normalization.
- Coordinate parsing and quality flags.
- Unit tests for representative edge cases.

Acceptance criteria:

- Normalization rules are documented or config-backed.
- Tests cover punctuation, casing, legal suffixes, phone formats, URL variants,
  missing values, and known sample oddities.
- Original values are preserved in intermediate data.

### 4. Splink Model Configuration

Goal: define scalable entity-resolution settings.

Deliverables:

- Splink settings config for `dedupe_only`.
- Blocking rules designed for contractor/location records.
- Comparison levels for name, address, unit, city/state/postal, phone, website,
  and coordinate quality.
- Term-frequency adjustments where useful.
- Export of resolved settings into each run folder.

Acceptance criteria:

- Candidate-pair counts are reported by blocking rule.
- Blocking rules avoid all-pairs comparison.
- Settings can be reproduced exactly from config plus normalized input.

### 5. Blocking Recall and Calibration Set

Goal: make sure likely duplicates are not missed before scoring.

Deliverables:

- A small curated known-match set from the sample data.
- Blocking validation script/report.
- Initial known-nonmatch examples, especially same brand/domain at different
  physical locations.

Acceptance criteria:

- All curated known matches are produced by at least one blocking rule.
- Known multi-location examples are not treated as automatic duplicate clusters.
- Validation report lists the exact curated examples used.

### 6. Matching, Clustering, and Decision Policy

Goal: run Splink, classify decisions, and produce auditable clusters.

Deliverables:

- Splink model runner.
- Match edge export with probabilities, weights, comparison-level evidence, and
  blocking rule lineage.
- Threshold policy for auto-duplicate, review, and non-match bands.
- Cluster construction at selected threshold.
- Cluster conflict checks.

Acceptance criteria:

- Every auto-merged cluster has source-backed evidence.
- Ambiguous or internally conflicting clusters are routed to review.
- Thresholds are config-driven and captured in the run folder.

### 7. Survivor and Canonical Output

Goal: produce the professional unique contractor/location file.

Deliverables:

- Canonical ID generation.
- Survivor/field-selection rules.
- Certification merge rules.
- Alternate phone/website/source evidence preservation in audit outputs.
- Final `clean_contractors.csv`.

Acceptance criteria:

- Canonical output contains one row per accepted unique contractor/location.
- Every source row maps to exactly one canonical ID or review status.
- Field choices are explainable from source values.

### 8. Review Queue Workflow

Goal: make human review actionable and reusable.

Deliverables:

- `review_queue.csv` with evidence columns and recommended action fields.
- Review status vocabulary, for example `merge`, `separate`, `needs_research`,
  `defer`.
- Optional `review_decisions.csv` input contract for future reruns.

Acceptance criteria:

- Reviewers can decide from the row evidence without opening raw files for most
  cases.
- Human decisions can be fed back into future runs.
- Review outputs distinguish pair-level and cluster-level ambiguity.

### 9. Validation and Handoff

Goal: make the run defensible and repeatable.

Deliverables:

- `validation_report.md` per run.
- Test coverage for key logic.
- Documentation of setup, commands, outputs, and known limitations.
- Sampled manual QA results.

Acceptance criteria:

- Validation report lists exact commands and input checksums.
- Validation claims do not exceed tested workflows.
- Tests pass before publishing outputs.

## Milestone Plan

### Milestone 0: Confirm Scope and Decisions

Questions to settle:

- What is the expected full dataset source format and maximum likely row count?
- Is the output representing unique companies, unique physical locations, or
  unique contractor/location service points? Current recommendation assumes
  contractor/location records.
- Who will approve review-queue decisions?
- What fields must appear in the publication-ready output?

Exit criteria:

- Scope and output contract approved.
- Open decisions documented.

### Milestone 1: Runnable Skeleton

Build:

- Python package skeleton.
- Dependency setup.
- CLI stub.
- Test harness.
- Initial configs.

Exit criteria:

- `pytest` passes.
- CLI can create an empty run folder and print config paths.

### Milestone 2: Normalize and Profile

Build:

- Read-only ingestion.
- Source lineage.
- Normalized columns.
- Profiling outputs.

Exit criteria:

- Normalized intermediate output is generated.
- Tests cover normalization edge cases.
- Validation report captures row count, checksum, and profile summary.

### Milestone 3: Splink Baseline

Build:

- Initial Splink settings.
- Blocking rules.
- Candidate-pair reporting.
- Match edge export.
- Cluster export.

Exit criteria:

- Known sample duplicates appear in candidate pairs.
- Same-brand multi-location examples do not auto-collapse without locator
  evidence.
- Splink settings are saved in the run folder.

### Milestone 4: Decision Policy and Outputs

Build:

- Auto/review/nonmatch thresholds.
- Cluster consistency checks.
- Canonical survivor logic.
- Clean output and mapping files.

Exit criteria:

- Every source row is represented in `source_to_canonical.csv`.
- Review queue contains ambiguous clusters and high-risk cases.
- Clean output has expected schema.

### Milestone 5: Validation and Tuning

Build:

- Curated known-match and known-nonmatch validation examples.
- Random sample QA workflow.
- Threshold adjustment notes.
- Final validation report template.

Exit criteria:

- Validation report is complete for the sample run.
- The team has a documented process for tuning on the full dataset.

### Milestone 6: Full Dataset Dry Run

Build:

- Run against the larger/full dataset once available.
- Measure runtime, memory, candidate-pair counts, review volume, and output
  counts.
- Tune blocking and thresholds based on measured results.

Exit criteria:

- Full-dataset run completes within agreed operational limits.
- Review queue size is manageable or explicitly triaged.
- Validation report clearly distinguishes automated results from review-needed
  records.

## Initial Validation Examples

Use local reviewer-approved seed examples only. They are not a complete
benchmark, and the public repository intentionally does not include real
contractor examples.

Likely duplicate cluster patterns to detect:

- Same contractor/location with small spelling or legal-suffix differences.
- Same contractor/location with equivalent URLs or phone formats.
- Same training/provider location with abbreviated and expanded names.

Likely non-collapse or review examples:

- Same national/regional brand or website domain across multiple physical
  locations.
- Same contractor name and ZIP with materially different street addresses.
- Domain-only matches involving broad domains such as `facebook.com`.

## Risks and Mitigations

| Risk | Mitigation |
| --- | --- |
| Blocking misses true duplicates. | Maintain curated known-match set and report blocking recall. |
| Domain/name-only matches collapse legitimate multi-location contractors. | Require locator evidence for auto-merge and route conflicts to review. |
| Coordinates are unreliable. | Quality-flag coordinates and keep geocoding as separate milestone. |
| Review queue is too large. | Tune thresholds, add stronger blocking/comparison levels, and prioritize high-impact clusters. |
| Splink model is treated as a black box. | Export settings, match weights, comparison levels, diagnostics, and validation samples. |
| Survivor logic hides conflicting source values. | Preserve alternates and conflicts in audit outputs. |
| Full dataset exceeds local resources. | Use DuckDB/Parquet, monitor candidate counts, and keep a path to larger Splink backends. |

## Open Decisions

- Final publication schema and field names.
- Whether canonical IDs should be stable across reruns and how to assign them.
- Whether human-reviewed decisions should override future model scores.
- Acceptable auto-merge precision target.
- Acceptable review queue size for the full dataset.
- Whether to include Canadian and other non-US address normalization in the MVP.
- Whether geocoding should use an internal service, commercial API, or open
  geocoder in a later milestone.

## Near-Term Next Steps

1. Approve or revise the scope boundary, especially contractor/location versus
   company-level dedupe.
2. Define the canonical output schema.
3. Create the Python project skeleton.
4. Implement ingestion, normalization, and profiling.
5. Build a curated validation set from the sample.
6. Implement the first Splink baseline and inspect candidate-pair counts.
