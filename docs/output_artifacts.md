# Output Artifacts Guide

Each pipeline run creates one folder under `outputs/`. The folder is designed to
be self-contained: it contains the cleaned records, source mappings, review
queues, model settings, and validation report for that run.

## Publication-Oriented Files

### `clean_contractors.csv`

Draft canonical contractor/location records. Each row represents one automatic
cluster or one automatically unique source row.

Important columns:

- `canonical_id`: stable public ID reused from the registry or proposed for
  registry approval.
- `publication_status`: `auto_unique`, `auto_merged`, or `needs_review`.
- `has_review_candidate`: `True` when this canonical row has at least one
  unresolved review edge involving one of its source records.
- `requires_review`: `True` when the row should not be published without human
  review. This includes direct review candidates and clusters touched by risky
  automatic evidence.
- `source_record_count`: number of source rows represented by the canonical row.
- `source_doe_unique_numbers`: source DOE IDs included in the canonical row.
- `source_row_numbers`: raw CSV row numbers included in the canonical row.
- Contractor fields such as `Name`, `Full_Address`, `Phone`, `Website`, and
  certification columns.
- `alternate_phones` and `alternate_websites`: source values preserved for
  audit.

Detailed ID assignment evidence such as `run_cluster_id`,
`cluster_fingerprint`, and `canonical_assignment_status` lives in
`source_to_canonical.csv` and `cluster_summary.csv`, not in the publication
draft.

Use this file as the draft clean output, but do not publish rows with
`publication_status = needs_review` or `requires_review = True` until a reviewer
has resolved them.

CSV files are guarded for Excel formula injection. Formula-like cells beginning
with `=`, `@`, tab, carriage return, or nonnumeric `+`/`-` text are prefixed
with an apostrophe in CSV output. Numeric values such as negative longitudes and
E.164 phone numbers are preserved for machine use.

### `final_unique_contractors.csv`

Final unique contractor/location records after the explicit finalization step
applies `review_decisions.csv`.

Create it from the UI with **Finalize unique CSV**, or from the command line:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup finalize-run --run-dir outputs\<run_id>
```

The finalizer starts from `normalized_input.csv`, applies automatic duplicate
edges from `match_edges.csv`, then applies only reviewer-approved `merge`
decisions from `review_decisions.csv`. Reviewer `separate` decisions are checked
against the resulting merge chains. The command fails rather than writing a
final file when any review queue pair is missing a decision, is marked
`defer`/`needs_research`, conflicts with a merge chain, or when cluster-level
review reasons are not acknowledged in `cluster_review_decisions.csv`.

Important final-only columns:

- `publication_status`: `final_unique` or `final_merged`.
- `merged_from_canonical_ids`: draft canonical IDs represented by the final row.
- `review_merge_edge_count`: number of human-approved review merges applied to
  this final row.
- `review_field_override_count`: number of field-level values explicitly chosen
  by a reviewer for this final row.
- `review_field_overrides_json`: JSON object of reviewer-selected final values
  applied during finalization.
- `finalized_at_iso`: timestamp for the finalization step.

This file is the single unique-contractor CSV intended for handoff after review
is complete. It does not replace or mutate `clean_contractors.csv`.

### `final_source_to_canonical.csv`

One row per input row after finalization. This is the final traceability map
from every source row to the final canonical contractor row. It preserves
`draft_canonical_id` and `draft_run_cluster_id` when the original run artifacts
contain them, so reviewers can compare the draft and final grouping.

### `finalization_report.md`

Plain-language receipt for the finalization step. It records the run folder,
final output path, source-row count, final-row count, number of review decisions
applied, and the checks that passed.

### `review_queue.csv`

Pairs that should be reviewed by a person. These are not automatically merged.

Useful evidence columns include:

- `match_probability`
- `name_similarity`
- `address_similarity`
- `strong_locator_agreement`
- `hard_conflict`
- `decision_reason`
- left/right source IDs, names, addresses, phone values, and website values

Recommended review actions:

- `merge`: reviewer confirms the rows are the same contractor/location.
- `separate`: reviewer confirms they should remain separate.
- `needs_research`: reviewer cannot decide from available evidence.
- `defer`: reviewer intentionally leaves it unresolved.

Confirmed decisions are saved in `review_decisions.csv` and applied by the
explicit finalization step.

`review_decisions.csv` may include `field_overrides_json` for Merge decisions.
The UI writes this when a reviewer chooses the final merged value for fields
such as `Name`, `Postal_Code`, `Phone`, or `Website`. The finalizer applies
these values to `final_unique_contractors.csv`; it does not mutate
`clean_contractors.csv` or any raw input.

### `cluster_review_decisions.csv`

Audited acknowledgements for cluster-level review reasons that do not always
have a one-to-one pair in `review_queue.csv`, such as risky automatic cluster
evidence, truncated review queues, or registry merge/split review states.

Create or update one acknowledgement from the command line:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ack-cluster-review --run-dir outputs\<run_id> --run-cluster-id RUN_CLUSTER_000001 --reviewer-email reviewer@example.com --note "Reviewed cluster evidence and accept the automatic cluster as-is."
```

Important columns:

- `run_cluster_id`: cluster from `cluster_summary.csv`.
- `reviewer_action`: currently `accept_cluster`.
- `review_reasons`: reason labels copied from `cluster_summary.csv` at the time
  of acknowledgement.
- `reviewer_note`, `reviewer_email`, `decided_at_iso`: audit trail required by
  finalization.

## Audit Files

### `source_to_canonical.csv`

One row per input row. This is the fastest way to answer: "Where did this source
record go?"

Important columns:

- `unique_id`: pipeline source-row ID.
- `source_record_id`: same source-row ID, retained for readability.
- `source_row_number`: raw CSV row number.
- `DOE Unique Number`: source DOE ID.
- `canonical_id`: stable public ID reused from the registry or proposed for
  registry approval.
- `run_cluster_id`: per-run cluster ID. This may change between runs.
- `cluster_fingerprint`: deterministic hash of the source DOE IDs in the
  cluster.
- `canonical_assignment_status`: registry assignment status.
- `cluster_size`: number of source rows in the automatic cluster.
- `resolution_status`: `auto_unique`, `auto_merged`, or `needs_review`.
- `has_review_candidate`: whether this row appears in unresolved review pairs.
- `requires_review`: whether the full cluster must be reviewed before
  publication.

### `match_edges.csv`

Pair-level evidence from Splink plus deterministic decision columns.

Important columns:

- `unique_id_l`, `unique_id_r`: left and right source-row IDs.
- `match_probability`, `match_weight`: Splink scores.
- `match_key`: blocking rule that produced the pair.
- `gamma_*` and `bf_*`: Splink comparison evidence.
- `name_similarity`, `address_similarity`: RapidFuzz QA scores.
- `same_full_address`, `same_street_zip`, `same_phone`, `same_domain_zip`:
  plain evidence gates.
- `address_conflict`: `True` when state or ZIP evidence conflicts.
- `decision`: `auto_duplicate`, `review`, or `nonmatch`.
- `decision_reason`: why the pipeline assigned the decision.

This file can be large on full data. Keep it for audit.

### `cluster_summary.csv`

One row per automatic canonical cluster. Use it to scan cluster sizes and review
touchpoints.

Important review-safety columns:

- `run_cluster_id`: per-run cluster ID for debugging.
- `canonical_id`: stable public ID reused from the registry or proposed for
  approval.
- `cluster_fingerprint`: deterministic hash of the source DOE IDs in the
  cluster.
- `canonical_assignment_status`: registry assignment status such as
  `existing_exact`, `existing_membership_changed`, `proposed_new`,
  `review_merge_existing_ids`, or `review_split_existing_id`.
- `resolution_status`: final cluster status for the draft clean output.
- `requires_review`: `True` when the cluster must be reviewed before
  publication.
- `review_edge_count`: number of unresolved review edges touching the cluster.
- `auto_review_reason_count`: number of risky automatic edges detected during
  cluster safety checks.
- `review_reasons`: compact reason labels such as `low_name_auto_edge` or
  `mixed_domains_phones_addresses`.

### `candidate_counts_by_blocking_rule.csv`

Counts candidate pairs generated by each blocking rule. This is important for
scale and recall tuning. A blocking rule that creates too many pairs can make a
full run slow; a blocking strategy that misses known duplicates can make the
model blind to real matches.

### `known_example_validation.csv`

Checks whether seed examples from `config/known_examples.yml` were found in the
candidate pairs and auto-duplicate edges.

These examples are smoke checks, not a complete benchmark.

### `canonical_id_registry_proposals.csv`

Proposed updates for `data/reference/canonical_id_registry.csv`. Review this
file after a full baseline run before accepting new public IDs.

Important columns:

- `canonical_id`: existing or proposed stable public ID.
- `anchor_doe_unique_number`: source DOE ID used as the preferred anchor for
  split decisions.
- `member_doe_unique_numbers`: sorted source DOE IDs represented by the cluster.
- `cluster_fingerprint`: hash of the member set for audit.
- `status`: proposed registry row status, usually `active`.
- `notes`: why the current run proposed the row.

## Reproducibility Files

### `normalized_input.csv` and `normalized_input.parquet`

The source data after lineage and deterministic normalization have been added.
Original field values are preserved.

Phone matching uses `phone_match_key`, which prefers valid E.164 phone values
and falls back to raw digits only when E.164 is unavailable.

### `input_profile.json`

Row counts, blank counts, and uniqueness counts for the input used in the run.

### `README.txt`

Short plain-text guide written into each run folder. It tells a new reviewer to
open `clean_contractors.csv` first, then `review_queue.csv`, then
`validation_report.md`.

### `run.log`

Timestamped log file for the run, including input loading, normalization,
Splink execution, decision classification, and final output paths.

### `splink_settings_resolved.json`

The Splink model settings as saved after initialization/training. Keep this file
with the outputs so the run can be explained later.

### `splink_current_dataset.yml`, `survivor_rules.yml`, `known_examples.yml`

Copies of the configuration files used in the run.

### `splink_model_diagnostics/splink.duckdb`

DuckDB database created by Splink during the run. This is useful for debugging
and reproducibility, but it may be large on full data. It is kept inside the run
package for auditors, but outside the run-folder root so reviewers can focus on
CSV outputs and `validation_report.md` first.

Older historical runs may have `splink.duckdb` directly in the run-folder root.
New runs write it under `splink_model_diagnostics/`.

### `validation_report.md`

Plain-language run report. It lists:

- exact command
- input path, encoding, checksum, and row count
- output row counts
- Splink training steps attempted and succeeded
- candidate counts by blocking rule
- seed-example validation
- warnings and limitations
- dependency versions
