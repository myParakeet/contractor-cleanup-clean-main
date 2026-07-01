# DOE Contractor Cleanup Pipeline

This project cleans and de-duplicates DOE Energy Skilled Recognized Contractors
point-of-interest records. It is designed for handoff: source files stay
read-only, matching behavior is configured, and every output row can be traced
back to source rows and match evidence.

The current CSV in `data/raw/current_dataset/` is treated as a sample/schema
source. The code is organized for larger datasets, but the shipped validation
has only been run on the current sample and smoke-test subsets so far.

## Prerequisites

- Python 3.11 or newer.
- PowerShell on Windows, or a POSIX shell on macOS/Linux.
- Internet access for the first dependency install unless the wheels are
  already cached locally.
- Node.js 20 or newer only if you need to rebuild or test the React frontend.

On Windows, install Python from [python.org](https://www.python.org/downloads/)
and select **Add Python to PATH** during setup. After installing, open a new
PowerShell window and run:

```powershell
python --version
```

The command should print Python 3.11 or newer.

If this is your first time with the project, use
[QuickStart](docs/quickstart.md) for the fastest setup path, then read
[New Maintainer Guide](docs/newbie_guide.md). The maintainer guide defines the
matching words used in the code and explains which files are safe to edit first.

## What The Tool Does

The pipeline runs these steps:

1. Read the raw CSV without editing it.
2. Add source lineage: file path, source row number, source DOE ID, and input
   checksum.
3. Normalize names, addresses, phones, websites, certification flags, and
   coordinate fields.
4. Use Splink with DuckDB to generate candidate duplicate pairs and match
   probabilities.
5. Apply plain-language decision rules so scores are not used by themselves.
6. Build automatic duplicate clusters.
7. Create canonical contractor/location records.
8. Write review queues and validation reports.

Coordinates are parsed and quality-flagged, but this tool does not geocode. A
separate geocoding step should own lat/long generation later.

## Quick Start

The source CSV is not tracked in Git. Before running the smoke test, get the
current dataset through the approved team data-sharing channel and place it at:

```text
data/raw/current_dataset/2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv
```

Keep `data/raw/` read-only. The Excel form template is reference material for
schema/question wording and is not required by the current CLI smoke test.

On Windows, double-click this file from the project root:

```text
Start Contractor Cleanup UI.cmd
```

The first launch creates `.venv/`, installs dependencies, starts the local UI,
and opens the browser. Keep the console window open while using the UI; closing
it stops the local server. If Python 3.11+ is not installed, the launcher shows
a message and opens the Python download page.

The UI will still open if the raw CSV is missing, but runs stay disabled until a
CSV exists under `data/raw/current_dataset/`.

Command-line setup remains available for maintainers. From the project root on
Windows:

```powershell
.\setup.ps1
.\run-smoke-test.ps1
```

On macOS/Linux:

```bash
./setup.sh
./run-smoke-test.sh
```

The setup scripts create `.venv/`, install the pinned `requirements.txt`, then
install the local package. The smoke-test script runs 500 rows and opens or
prints the run folder.

For a shorter teammate-facing walkthrough, including UI startup and what to
open after the smoke test, see [docs/quickstart.md](docs/quickstart.md).

Manual setup is also supported:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
```

## Main Commands

Profile the source file:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup profile
```

Run the full sample pipeline:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current
```

After every review pair has a Merge or Separate decision, write the final
unique-contractor CSV for a completed run:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup finalize-run --run-dir outputs\<run_id>
```

This creates `final_unique_contractors.csv` in the run folder. The command
fails instead of guessing when review pairs are undecided, deferred, marked
needs research, contradicted by a merge chain, or when cluster-level review
reasons in `cluster_summary.csv` have not been acknowledged.

If `finalize-run` reports a cluster-level review reason, inspect that cluster
in `cluster_summary.csv`, `source_to_canonical.csv`, and `match_edges.csv`.
When the reviewer accepts the automatic cluster as publication-ready, record an
audited acknowledgement:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ack-cluster-review --run-dir outputs\<run_id> --run-cluster-id RUN_CLUSTER_000001 --reviewer-email reviewer@example.com --note "Reviewed cluster evidence and accept the automatic cluster as-is."
```

This writes `cluster_review_decisions.csv`, which `finalize-run` checks before
writing publication outputs.

Run a small smoke test:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp smoke_test
```

Smoke-test outputs are useful for development, but they are not publication
validation.

If the virtual environment is active, the console script is also available:

```powershell
contractor-cleanup dedupe-current --limit-rows 500 --timestamp smoke_test
```

If `contractor-cleanup` is not recognized, either activate the virtual
environment first:

```powershell
.\.venv\Scripts\Activate.ps1
```

or use the virtual-environment Python form shown above. On macOS/Linux, activate
with `source .venv/bin/activate`.

If you re-use the same `--timestamp`, the pipeline now creates an auto-suffixed
folder such as `smoke_test_current_dataset_dedupe_02` instead of overwriting the
previous run.

## Web UI

A local browser UI is available for first-run guidance, source-dataset
selection, parameter editing, launching CLI runs, browsing run artifacts, and
saving review decisions. Its Review workbench groups large review queues into
auditable criteria lanes, previews guarded bulk decisions, and writes the same
`review_decisions.csv` used by the detailed pair-review screen. It can also
apply completed Merge/Separate decisions to create `final_unique_contractors.csv`.
On Windows, use the double-click launcher:

```text
Start Contractor Cleanup UI.cmd
```

The launcher bootstraps the project environment if needed. If port 7321 is in
use, it automatically tries the next free localhost port through 7330.

Command-line fallback:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ui --port 7321
```

On macOS/Linux:

```bash
.venv/bin/python -m contractor_cleanup ui --port 7321
```

Start the UI from the same project environment used for setup. If you activate
the virtual environment first, `contractor-cleanup ui --port 7321` is equivalent.

The UI runs only on `127.0.0.1`, serves the built React app and FastAPI API from
one port, and wraps the existing CLI rather than changing pipeline behavior.
Runs are launched with the current Python interpreter as
`python -m contractor_cleanup ...`, not by resolving a global executable from
`PATH`.

The repository includes the current production frontend build under
`src/contractor_cleanup/ui/static/`, so a normal Python setup is enough to run
the UI. Rebuild the frontend only after changing files under `frontend/`:

```powershell
cd frontend
npm ci
npm run build
cd ..
```

The UI only lists CSV inputs under `data/raw/current_dataset/`. It validates the
selected CSV against the CLI's required DOE contractor columns, shows the exact
CLI command before launch, streams run logs, and saves review decisions as
`review_decisions.csv` inside the selected run folder. Review decisions are
applied only when an operator clicks **Finalize unique CSV** or runs
`finalize-run`. The UI does not edit `data/raw/`, and it does not mutate the
draft `clean_contractors.csv`. Bulk review apply requires reviewer identity,
requires notes for research/defer actions, blocks conflict-row merges, and
rejects stale preview counts.

See [docs/ui.md](docs/ui.md) for operator workflow, development commands, and
troubleshooting.

## First Run Workflow

1. Run `.\.venv\Scripts\python.exe -m contractor_cleanup profile` and confirm
   the row/column counts match the source file you intended to use.
2. Run `.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp smoke_test`.
3. Open the newest `outputs/smoke_test_current_dataset_dedupe*/README.txt`.
4. Review `validation_report.md`, especially warnings, training step counts,
   candidate counts, and seed-example validation.
5. Inspect `clean_contractors.csv` and `review_queue.csv`.
6. Run the full sample only after the smoke test looks reasonable:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current
```

## Inputs

Raw inputs live under `data/raw/` and must not be edited:

- Required for the current pipeline:
  `data/raw/current_dataset/2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv`
- Reference-only for current CLI runs:
  `data/raw/form_template/TEMPLATE V2.1_EnergySkilled GradEmployers-(Feb 2026)_(Mitsubishi 2-3-2026).xlsx`

`data/raw/` is intentionally ignored by Git. After cloning the repository, a
new maintainer must get the raw files through an approved team data-sharing
channel and place them at those paths before running the full pipeline.

The current pipeline uses the CSV. The form template is preserved for future
schema/question wording reference.

## Outputs

Every run creates a stamped folder under `outputs/`, for example:

```text
outputs/20260603_sample_baseline_current_dataset_dedupe/
```

Important files:

- `clean_contractors.csv`: draft canonical contractor/location records.
- `final_unique_contractors.csv`: final unique contractor rows after approved
  review decisions are applied.
- `final_source_to_canonical.csv`: every source row mapped to its final
  canonical row.
- `finalization_report.md`: auditable counts and checks from the finalization
  step.
- `source_to_canonical.csv`: every source row mapped to a canonical ID.
- `canonical_id_registry_proposals.csv`: proposed stable-ID registry updates
  for this run.
- `match_edges.csv`: pair-level match evidence and decisions.
- `review_queue.csv`: ambiguous records that need human review.
- `cluster_review_decisions.csv`: audited acknowledgements for cluster-level
  review reasons that do not have a pair in `review_queue.csv`.
- `cluster_summary.csv`: one row per automatic cluster.
- `validation_report.md`: exact command, counts, seed-example checks, warnings,
  and limitations.
- `run.log`: timestamped logs for the run.
- `README.txt`: quick guide for which run-folder files to open first.
- `splink_settings_resolved.json`: model settings used in the run.
- `splink_model_diagnostics/`: technical Splink files, including
  `splink.duckdb`.

See [output_artifacts.md](docs/output_artifacts.md) for a file-by-file guide.

Rows marked `publication_status = needs_review` or `requires_review = True`
should not be published until a person resolves the review evidence.
After review is resolved, use `final_unique_contractors.csv` as the single
unique-contractor output.

Canonical IDs are registry-backed. Until
`data/reference/canonical_id_registry.csv` is populated from an approved
baseline, new `DOE_LOC_*` values are proposals. See
[canonical_id_policy.md](docs/canonical_id_policy.md).

## How Matching Works In Plain Language

Matching is not based on company name alone. That would collapse legitimate
multi-location contractors.

The tool looks for candidate pairs using guarded blocking rules such as:

- same normalized name and ZIP
- same street locator and ZIP
- same normalized phone number, preferring valid E.164 formatting
- same website domain and ZIP
- same website domain, city, and state
- same name prefix and ZIP

Splink scores those pairs using field-level evidence. The pipeline then applies
decision gates:

- Auto-merge only when the score and locator evidence are strong enough.
- Treat shared phone, website, or address as strong evidence, but not proof by
  itself when names or locations conflict.
- Send uncertain or conflicting pairs to review.
- Leave low-evidence pairs unmerged.

The result is a conservative draft: likely duplicates are merged, risky cases
are surfaced, and every choice has evidence.

## Configuration

Primary configuration files:

- `config/splink_current_dataset.yml`: blocking rules, Splink comparison
  thresholds, training settings, and decision thresholds.
- `config/survivor_rules.yml`: canonical ID prefix and field-selection
  preferences.
- `config/known_examples.yml`: seed examples used by validation.

Change config values instead of editing code when tuning thresholds.

See [configuration.md](docs/configuration.md) for the per-key reference and
the supported values.

## Tests

Run:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

On macOS/Linux, use `.venv/bin/python -m pytest -q`. If the virtual
environment is active, `python -m pytest -q` is equivalent.

The tests cover normalization, decision gates, Splink blocking-rule generation,
clustering, canonical survivor construction, input safeguards, config
validation, UI API safeguards, and CSV output sanitization.

If you change frontend files, also run:

```powershell
cd frontend
npm test
npm run build
cd ..
```

See [testing.md](docs/testing.md) for coverage notes and gaps.

## Maintenance Recipes

- [New maintainer guide](docs/newbie_guide.md)
- [QuickStart](docs/quickstart.md)
- [Documentation coverage audit](docs/documentation_coverage_audit.md)
- [Canonical ID policy](docs/canonical_id_policy.md)
- [How to tune thresholds](docs/how_to_tune_thresholds.md)
- [Parameter tuning infographic](docs/parameter_tuning_infographic.md)
- [How to add a blocking rule](docs/how_to_add_blocking_rule.md)
- [How to debug a missing match](docs/how_to_debug_missing_match.md)

## Handoff Notes

- Start with `docs/project_scope_and_plan.md` for the project roadmap.
- Read `docs/fuzzy_matching_tooling_recommendation.md` for why Splink is the
  primary matching engine.
- Review `validation_report.md` in each run folder before using outputs.
- Human-review decisions should be saved as structured data before being folded
  into future runs.
- Stable public IDs require reviewing and updating
  `data/reference/canonical_id_registry.csv` from run proposals.
- For the full production dataset, tune `max_random_pairs`, review candidate
  counts, and validate blocking recall before publishing.
- For source-code sharing, follow `docs/share_handoff.md`; do not zip a working
  folder that contains local `data/` or `outputs/`.
- Dependency versions are pinned in both `requirements.txt` and
  `pyproject.toml`.

## Troubleshooting

- `python is not recognized`: install Python 3.11+ and make sure **Add Python to
  PATH** was selected, then open a new terminal.
- `pip not found`: run pip through Python, for example
  `python -m pip install -r requirements.txt`.
- `running scripts is disabled`: in PowerShell, run
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then retry
  `.\setup.ps1`.
- `No matching distribution found`: confirm the Python version is 3.11+ and
  retry from a terminal with internet access.
- `Access denied`: close CSV files that are open in Excel and avoid running
  setup from a protected system folder.
- Splink warnings during a smoke test: read `validation_report.md`; small
  samples may not contain enough examples for every model level. A run now
  fails if any enabled training step fails.

## Known Limitations

- The current thresholds are baseline values, not final production policy.
- The full sample is 4,176 rows; no 100k-row benchmark has been run yet.
- Geocoding is out of scope; coordinate values are only parsed and flagged.
- Review decisions are saved by the web UI as CSV and applied only through the
  explicit `finalize-run` / **Finalize unique CSV** step.
- `--limit-rows` changes the rows processed, but the input SHA-256 remains the
  checksum of the full source file.
- If UTF-8 CSV reading fails, the loader falls back to `cp1252` and records a
  log warning.
- Splink EM does not expose a seed in Splink 4.0.16. Baseline runs pin
  Splink/DuckDB versions, seed random u-sampling, set explicit EM controls, and
  use single-thread DuckDB for practical reproducibility. This is not a
  bit-for-bit guarantee across different environments.
- Stable canonical IDs depend on the registry workflow; proposed IDs are not
  publication-stable until accepted into `data/reference/canonical_id_registry.csv`.
