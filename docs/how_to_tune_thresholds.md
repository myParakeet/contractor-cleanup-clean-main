# How To Tune Thresholds

Use this workflow when changing decision thresholds in
`config/splink_current_dataset.yml`.

For a visual overview of how each parameter family affects output files, see
[parameter_tuning_infographic.md](parameter_tuning_infographic.md).

Commands below use the Windows virtual-environment Python. On macOS/Linux, use
`.venv/bin/python -m contractor_cleanup ...`. If the virtual environment is
active, `contractor-cleanup ...` is equivalent.

1. Create a named smoke run:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp tune_smoke
```

2. Read `validation_report.md`. Check Splink training step counts, runtime
warnings, candidate counts by blocking rule, and seed-example validation.

3. Inspect `match_edges.csv`. Sort by `decision`, `decision_reason`,
`match_probability`, `name_similarity`, and `address_similarity`.

4. Adjust only one threshold family at a time:

- `auto_match_probability`: controls when high-probability risky locator pairs
  are forced into review unless a deterministic auto-merge rule also passes.
- `review_match_probability`: changes how many uncertain pairs enter review.
- `deterministic_name_high` and `deterministic_name_medium`: affect
  deterministic auto-merge/review gates. `deterministic_name_medium` is the
  same-phone auto-merge floor when there is no address conflict.
- `locator_review_name_min`: controls weak-name review when locator evidence is
  strong.

5. Re-run with a new timestamp and compare:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp tune_smoke_v2
```

6. Compare both pair and cluster safety counts:

- auto-duplicate edges;
- review edges;
- auto-duplicate edges with `name_similarity < 70`;
- clusters with `publication_status = needs_review`;
- seed-example candidate and auto counts.

7. Keep a short note with the command, changed keys, and observed row-count
differences. Do not publish a full run until seed examples, sampled review
rows, and sampled `needs_review` clusters look reasonable.
