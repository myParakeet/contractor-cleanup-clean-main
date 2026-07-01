# QuickStart

Use this guide when a teammate needs to clone the project and open the local UI
with as little terminal work as possible.

## 1. Confirm Prerequisites

- Python 3.11 or newer.
- PowerShell on Windows, or a POSIX shell on macOS/Linux.
- Internet access for the first dependency install.
- Node.js 20 or newer only if changing or testing files under `frontend/`.

On Windows, the double-click launcher checks Python for you. To check manually:

```powershell
python --version
```

The command should print Python 3.11 or newer.

## 2. Add The Raw CSV

Raw files are intentionally not tracked by Git. Get the current DOE contractor
CSV through the approved team data-sharing channel, then place it here:

```text
data/raw/current_dataset/2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv
```

Do not edit files under `data/raw/`. The form-template Excel file belongs under
`data/raw/form_template/` when you need schema/question wording reference, but
the current smoke test and full pipeline use the CSV above.

## 3. Open The UI On Windows

Double-click this file from the project root:

```text
Start Contractor Cleanup UI.cmd
```

The first launch creates `.venv/`, installs dependencies, starts the local UI,
and opens the browser. Keep the console window open while using the UI; closing
it stops the local server.

If Python 3.11+ is missing, the launcher shows a message and opens the Python
download page. Install Python, select "Add Python to PATH", then double-click
the launcher again.

The launcher opens the UI even when the raw CSV is missing, but the Run button
stays disabled until a valid CSV is placed under `data/raw/current_dataset/`.

## 4. Optional Smoke Test

Use the UI's Run page to start a 500-row smoke run. Select smoke-test mode or
set the row limit to 500 before launching.

This is a quick environment check, not publication validation.

Open the newest folder matching:

```text
outputs/<run_label>_current_dataset_dedupe*/
```

Read these first:

- `README.txt`
- `validation_report.md`
- `clean_contractors.csv`
- `review_queue.csv`

After a full run's review queue is resolved with Merge or Separate decisions,
use **Finalize unique CSV** in the UI or run:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup finalize-run --run-dir outputs\<run_id>
```

The final single-file contractor output is
`outputs/<run_id>/final_unique_contractors.csv`.

If finalization reports unresolved cluster-level review reasons, inspect the
cluster evidence and record an audited acknowledgement before retrying:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ack-cluster-review --run-dir outputs\<run_id> --run-cluster-id RUN_CLUSTER_000001 --reviewer-email reviewer@example.com --note "Reviewed cluster evidence and accept the automatic cluster as-is."
```

For large review queues, start from the run's **Workbench** tab. It groups open
pairs into auditable criteria lanes, previews bulk decisions, and writes the
same `review_decisions.csv` used by the detailed Pair review tab. Bulk apply
requires reviewer email, blocks conflict-row merges, and rejects stale preview
counts.

## 5. Command-Line Fallback

The double-click launcher is the normal Windows path. These commands remain
available for maintainers and for macOS/Linux users.

On macOS/Linux, install with:

```bash
./setup.sh
```

The setup script creates `.venv/`, installs `requirements.txt`, and installs the
local package plus test dependencies.

On Windows, manual setup is:

```powershell
.\setup.ps1
```

Run a smoke test from the command line:

On Windows:

```powershell
.\run-smoke-test.ps1
```

On macOS/Linux:

```bash
./run-smoke-test.sh
```

## 6. Start The UI From A Terminal

On Windows:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup ui --port 7321
```

On macOS/Linux:

```bash
.venv/bin/python -m contractor_cleanup ui --port 7321
```

Open:

```text
http://127.0.0.1:7321
```

If you activate the virtual environment first, you can use
`contractor-cleanup ui --port 7321` instead.

## 7. Run The Full Current Dataset

Run this only after the smoke-test report looks reasonable.

On Windows:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current
```

On macOS/Linux:

```bash
.venv/bin/python -m contractor_cleanup dedupe-current
```

Review the run folder's `validation_report.md` before using any outputs.

## 8. Validate Changes

For Python-only changes:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

For frontend changes:

```powershell
cd frontend
npm ci
npm test
npm run build
cd ..
```

Document the exact commands and dataset size you actually exercised when
sharing validation results.

## Common Issues

- `python is not recognized`: install Python 3.11+ and select "Add Python to
  PATH", then double-click `Start Contractor Cleanup UI.cmd` again.
- `running scripts is disabled`: in PowerShell, run
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then retry
  `.\setup.ps1`.
- `contractor-cleanup is not recognized`: activate `.venv/` first or use the
  `python -m contractor_cleanup ...` commands above.
- `Run button disabled` in the UI: confirm the raw CSV exists under
  `data/raw/current_dataset/` and has the required DOE contractor columns.
