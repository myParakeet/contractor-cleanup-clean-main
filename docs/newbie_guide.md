# New Maintainer Guide

This guide is for someone who has never used Python, Splink, or fuzzy matching.
It explains the project in plain language and points to the files that are safe
to edit first.

## The Short Version

The project cleans a contractor/location CSV without changing the raw input.
It creates helper fields, asks Splink to score likely duplicate pairs, applies
extra safety rules, and writes CSVs that a human can audit.

Use this order when learning the project:

1. Read `README.md`.
2. Follow `docs/quickstart.md` to place the raw CSV, install dependencies, and
   run the first smoke test.
3. Open the newest `outputs/smoke_test_current_dataset_dedupe*/README.txt`.
4. Read `validation_report.md`, `clean_contractors.csv`, and `review_queue.csv`.
5. Read `config/splink_current_dataset.yml` before changing matching behavior.

Most command examples assume either the project virtual environment is active or
the command is run through `.venv`'s Python. If `contractor-cleanup` is not
recognized, use `python -m contractor_cleanup ...` with the `.venv` Python shown
in `docs/quickstart.md`.

## Words This Project Uses

`raw input`
: The original CSV or Excel file under `data/raw/`. Do not edit these files.

`normalization`
: Turning messy source values into consistent helper values. For example,
`Boulevard` becomes `blvd`, phone numbers become digits/E.164, and placeholder
values like `#VALUE!` become blanks for matching.

`blocking rule`
: A rule that decides which pairs Splink is allowed to score. Without blocking,
a large dataset would require comparing every row to every other row.

`candidate pair`
: Two rows that passed at least one blocking rule and were scored by Splink.

`Jaro-Winkler threshold`
: A text-similarity cutoff between 0 and 1. `1.0` means exact text. Values like
`0.97`, `0.92`, and `0.86` represent strict, medium, and looser similarity
levels.

`match probability`
: Splink's estimated probability that a candidate pair is a duplicate. This
project does not auto-merge from probability alone.

`auto_duplicate`
: A pair the pipeline considers safe enough to merge automatically.

`review`
: A pair that may be a duplicate but needs a person to decide.

`nonmatch`
: A scored pair that did not have enough evidence to use.

`cluster`
: A group of source rows connected by automatic duplicate decisions.

`canonical_id`
: Stable public ID for a contractor/location, managed through
`data/reference/canonical_id_registry.csv`.

`run_cluster_id`
: Temporary ID for one run's cluster. It helps debugging but should not be used
as a public stable ID.

`survivor row`
: The best source row chosen to supply the published name/address/phone/website
for a cluster.

## Which Files Should I Edit?

Start with config:

- `config/splink_current_dataset.yml`: matching, Splink training, and decision
  thresholds.
- `config/survivor_rules.yml`: how to choose the best public row from a
  duplicate cluster.
- `config/known_examples.yml`: smoke-check examples that should keep working.
- `data/reference/canonical_id_registry.csv`: approved stable canonical IDs.

Then update docs and tests:

- `docs/how_to_tune_thresholds.md`: workflow for threshold changes.
- `docs/how_to_add_blocking_rule.md`: workflow for new candidate-generation
  rules.
- `tests/`: proof that the behavior you changed still works.

Edit Python only when config cannot express the change:

- `src/contractor_cleanup/normalize.py`: create or change helper fields.
- `src/contractor_cleanup/splink_settings.py`: change how config becomes
  Splink settings.
- `src/contractor_cleanup/decisions.py`: change auto/review/nonmatch policy.
- `src/contractor_cleanup/clustering.py`: change how automatic duplicate pairs
  become clusters.
- `src/contractor_cleanup/survivor.py`: change how a canonical output row is
  chosen.

Do not hand-edit generated output files under `outputs/`; rerun the pipeline.
Do not edit source inputs under `data/raw/`.

## How To Change One Threshold Safely

1. Run a smoke test before the change.
2. Change one setting in `config/splink_current_dataset.yml`.
3. Run a second smoke test with a new timestamp.
4. Compare `validation_report.md` counts.
5. Sort `match_edges.csv` by `decision`, `decision_reason`,
   `match_probability`, `name_similarity`, and `address_similarity`.
6. Inspect `review_queue.csv`.
7. Keep the change only if it improves the specific problem without creating
   unsafe auto-merges or an unmanageable review queue.

## How To Know Whether Documentation Is Enough

For each line someone might edit, ask:

> Can a person with no coding background, no Python experience, and no Splink
> knowledge tell what this does, what it is for, when to change it, and what
> values are reasonable?

If the answer is no, add one of these:

- an inline comment beside the setting or rule;
- a clearer function/module docstring;
- a recipe under `docs/`;
- a test name/comment that states the business rule being protected.

Generated files, cache files, and raw source data should be explained as file
types, not commented line by line.
