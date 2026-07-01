# Parameter Tuning Infographic

Use this visual when explaining how operators can tune matching parameters and
predict the effect on pipeline outputs.

![Parameter tuning infographic](parameter_tuning_infographic.svg)

## Where Parameters Live

Operators change tuning parameters in YAML files under `config/`:

- `config/splink_current_dataset.yml`: matching behavior. Edit
  `blocking_rules`, `comparisons`, `training`, and `decision_policy`.
- `config/survivor_rules.yml`: canonical output behavior. Edit
  `canonical_id_prefix`, `field_priority`, and `certification_merge_rule`.

Do not change source files under `data/raw/` when tuning the pipeline.

## Recommended Operator Workflow

Commands below use the Windows virtual-environment Python. On macOS/Linux, use
`.venv/bin/python -m contractor_cleanup ...`. If the virtual environment is
active, `contractor-cleanup ...` is equivalent.

1. Run a named baseline smoke test:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp tune_smoke
```

2. Edit one parameter family in `config/splink_current_dataset.yml` or
   `config/survivor_rules.yml`.
3. Re-run with a new timestamp:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp tune_smoke_v2
```

4. Compare `validation_report.md`, `candidate_counts_by_blocking_rule.csv`,
   `match_edges.csv`, `review_queue.csv`, and `clean_contractors.csv`.
5. Keep a short note with the command, changed keys, and observed count or
   sample-row differences.

Do not treat a smoke test as publication validation. Use it to decide whether a
parameter change is worth testing on the full sample.
