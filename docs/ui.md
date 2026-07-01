# Web UI

The web UI is a local FastAPI and React wrapper around the existing
`contractor-cleanup` CLI. It helps operators pick a source CSV, run the pipeline,
inspect generated artifacts, tune YAML config, save human review decisions, and
create the final unique-contractor CSV after review is complete.
It does not reimplement matching, clustering, survivor selection, or raw-data
ingest logic.

## Run The UI

On Windows, double-click this file from the project root:

```text
Start Contractor Cleanup UI.cmd
```

The launcher creates `.venv/` and installs dependencies on first launch, starts
the local server, then opens the browser. Keep the console window open while
using the UI; closing it stops the server.

From a configured project environment, the command-line fallback is:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ui --port 7321
```

Open:

```text
http://127.0.0.1:7321
```

Use `--no-open` if you want to start the server without opening a browser:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ui --port 7321 --no-open
```

The server binds to `127.0.0.1`, so it is local to the machine that starts it.
The checked-in production build is served from
`src/contractor_cleanup/ui/static/`.

On macOS/Linux, use `.venv/bin/python -m contractor_cleanup ui --port 7321`.
If the virtual environment is active, `contractor-cleanup ui --port 7321` is the
same command.

## Operator Workflow

1. Put CSV source files under `data/raw/current_dataset/`.
2. On Windows, double-click `Start Contractor Cleanup UI.cmd`. On macOS/Linux,
   start the UI with the `.venv` Python command above.
3. Use the Run page to choose a source CSV. The UI shows row count, encoding,
   SHA256, required-column status, and the exact CLI command it will launch.
4. Run a smoke test before a full dataset run.
5. Review run artifacts and validation warnings from the Run Detail page.
6. Resolve ambiguous pairs from the Review workbench or the detailed Pair
   review queue. Decisions are written to
   `outputs/<run_id>/review_decisions.csv`.
7. Click **Finalize unique CSV** from the run detail page after every review
   pair has a Merge or Separate decision and any cluster-level review reasons
   have been acknowledged in `cluster_review_decisions.csv`. The UI writes
   `outputs/<run_id>/final_unique_contractors.csv`.

The UI never edits files under `data/raw/`. Review decisions are recorded for an
explicit apply/publish step; they do not silently rewrite `clean_contractors.csv`.

## Review Workbench And Bulk Decisions

The Run Detail page includes a **Workbench** tab before the detailed Pair review
tab. The Workbench reads `review_queue.csv`, `review_decisions.csv`, and
`cluster_summary.csv` for the selected run and shows:

- Open review pairs, saved decisions, bulk-ready merge candidates, review
  clusters, multi-row clusters, and largest cluster size.
- Criteria lanes for strong no-conflict matches, same street/ZIP matches,
  shared phone/domain matches, weak no-conflict pairs, strong locator/weaker
  name research, and locator conflicts.
- Open review reason distribution, cluster status distribution, largest
  clusters, and a sampled pair table for the selected lane.

Bulk actions are API-backed. Preview calls
`POST /api/runs/<run_id>/review-workbench/bulk-preview`; apply calls
`POST /api/runs/<run_id>/review-workbench/bulk-apply`. Apply writes rows to the
same `review_decisions.csv` used by one-by-one Pair review decisions.

Bulk apply guardrails:

- Reviewer email is required.
- Needs research and Defer decisions require a reviewer note.
- Bulk Merge is rejected for any row with conflict flags.
- The apply request includes the previewed row count. If the open matching
  count changed after preview, the API returns HTTP 409 and no decisions are
  written.

Conflict flags are plain Boolean columns produced during pair scoring:

- `state_conflict`: both rows have state values and they differ.
- `postal_conflict`: both rows have ZIP values and they differ.
- `address_conflict`: the pair has a state or ZIP conflict.
- `hard_conflict`: state differs, or ZIP differs without same-phone or
  same-domain support. Bulk Merge is blocked for this evidence.

When a lane has conflict flags, use the detailed Pair review screen. Separate
is usually the conservative decision unless the row evidence proves the same
contractor/location. Pair-by-pair Merge is still available for hard-conflict
pairs, but it requires a reviewer note.

The detailed Pair review screen also shows a **Merged result** panel. This panel
uses the same survivor rules as finalization to show which value would be written
for fields such as `Name`, `Full_Address`, `Postal_Code`, `Phone`, and `Website`.
For typo-style conflicts, the reviewer can keep the survivor-rule default, choose
one of the source-row values, or enter a corrected value before saving Merge.
Those choices are stored in `review_decisions.csv` as `field_overrides_json` and
are applied only when `final_unique_contractors.csv` is created.

The panel is pair-focused. If later Merge decisions chain more rows into the
same final contractor cluster, finalization still recomputes non-overridden
fields over the full final cluster; only fields explicitly overridden in the
saved Merge decision are pinned. The panel is intended for differing values, so
it will not expose a field when both source rows have the same typo.

The preview count is a stale-write lock. For example, if Preview says 354
rows, Apply will only write if the server still finds exactly 354 matching open
rows at apply time. If another reviewer saved decisions, the operator changed
criteria, or the run artifacts changed, the API stops without writing and the
lane must be previewed again.

Use the Pair review tab for any lane sample that looks mixed, surprising, or
conflict-heavy. Use Finalize only after review pairs intended for publication
are resolved with Merge or Separate decisions.

## What The UI Writes

- Pipeline runs write under `outputs/<label>_current_dataset_dedupe/`.
- UI run status and failed-process logs write under `outputs/.ui_run_status/`.
- Config saves update YAML files under `config/` after writing rollback
  snapshots under `outputs/config_snapshots/<timestamp>/`.
- Review decisions write only to `review_decisions.csv` in the selected run
  folder.
- Cluster-level review acknowledgements write only to
  `cluster_review_decisions.csv` when created from the CLI.
- Finalization writes `final_unique_contractors.csv`,
  `final_source_to_canonical.csv`, and `finalization_report.md` in the selected
  run folder.

Config and review-decision writes are serialized and atomically replaced. The
API rejects review decisions for pairs that are not present in the selected
run's `review_queue.csv`, requires reviewer identity, and requires notes for
Defer, Needs research, and hard-conflict Merge actions. Bulk review writes add
the stale-count and conflict-merge protections described above.

The finalization API fails if any review queue pair is missing a saved decision,
is marked Defer or Needs research, has a Separate decision that conflicts with
automatic or reviewer-approved merge chains, or has unresolved cluster-level
review reasons in `cluster_summary.csv`. It also fails if saved field-level
Merge overrides contain invalid columns or conflicting values for the same
final row.

## Rebuild Or Develop The Frontend

Node.js 20 or newer is required only when rebuilding or testing frontend files.

Run the frontend tests:

```powershell
cd frontend
npm ci
npm test
cd ..
```

Run the Vite development server:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ui --port 7321 --no-open
cd frontend
npm run dev
```

Open:

```text
http://127.0.0.1:5173
```

Vite proxies `/api` and WebSocket log traffic to FastAPI on port `7321`.

Build the production UI after frontend changes:

```powershell
cd frontend
npm run build
cd ..
```

The build writes static files to `src/contractor_cleanup/ui/static/`, which are
packaged with the Python project.

## Validation Commands

Before sharing a UI change, run:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
cd frontend
npm test
npm run build
cd ..
```

For a full handoff check, also run a smoke pipeline:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp smoke_test
```

Document any validation report you rely on with the exact commands and the
dataset size actually exercised.

## Troubleshooting

- Blank page: run `cd frontend; npm run build`, then restart the UI.
- Port already in use: start with a different port, for example
  `.\.venv\Scripts\python.exe -m contractor_cleanup ui --port 7330`.
- Run button disabled: the selected CSV is missing required DOE contractor
  columns or no source CSV exists under `data/raw/current_dataset/`.
- Config save rejected: fix the inline validation error, or restore a snapshot
  from the Parameters page.
- Windows firewall prompt: the server is bound to `127.0.0.1`; allow local
  access if Windows asks.
