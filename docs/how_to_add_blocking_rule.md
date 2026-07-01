# How To Add A Blocking Rule

Blocking rules decide which pairs Splink is allowed to score. A missing
blocking rule can cause false negatives; an overly broad rule can create too
many candidate pairs.

1. Confirm the normalized fields already exist in `normalize.py` and are kept
in `ADDITIONAL_COLUMNS_TO_RETAIN` in `splink_settings.py`.

2. Add a rule to `config/splink_current_dataset.yml`:

```yaml
blocking_rules:
  - name: phone
    columns: ["phone_match_key"]
    description: "Same normalized phone number where present, preferring E.164 and falling back to raw digits."
```

3. Use only normalized helper columns with plain identifier names. Config load
rejects arbitrary SQL fragments in `columns`.

4. Run a smoke test and inspect `candidate_counts_by_blocking_rule.csv`.

5. Check whether the rule finds expected seed examples in
`known_example_validation.csv`.

6. If the rule creates too many pairs, narrow it by adding another column such
as `postal5`, `city_norm`, or `state_norm`.

7. Add or update a focused test in `tests/test_splink_settings.py` when the rule
depends on new helper fields.
