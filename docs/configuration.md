# Configuration Reference

The pipeline treats YAML config files as the reproducible tuning surface.
Unknown top-level keys and unknown known section keys now fail during load, so a
misspelled setting does not silently fall back to a default.

## `config/splink_current_dataset.yml`

`link_type`
: Splink linkage mode. Current value is `dedupe_only` because this project
matches records within one source file. Plain language: "look for duplicates
inside this one CSV." Other Splink modes are for different project shapes:
`link_only` compares records across different datasets, `link_and_dedupe`
compares across datasets and deduplicates within them. Do not change this unless
the input design changes.

`unique_id_column_name`
: Row identifier passed to Splink. Keep this as `unique_id` unless the ingest
lineage columns change.

`probability_two_random_records_match`
: Prior probability that two random records are duplicates. Valid range is
`0` through `1`; lower values make the model more conservative before evidence
is applied. `0.0001` means "about 1 in 10,000 random row pairs are duplicates"
before Splink looks at field evidence. Usually leave this alone because the
training step can estimate it. Change it only after labeled review examples show
the model is globally too cautious or too aggressive.

`retain_intermediate_calculation_columns`
: When `true`, Splink keeps `gamma_*` and `bf_*` evidence columns in
`match_edges.csv`. Keep enabled for audit and threshold tuning.

`blocking_rules`
: List of guarded candidate-generation rules. Each item has `name`, `columns`,
and `description`. Columns must be normalized helper fields such as
`name_norm`, `postal5`, or `phone_match_key`; arbitrary SQL is rejected. A
blocking rule is not a merge rule. It only says which pairs are worth scoring.
If a true duplicate pair never appears in `match_edges.csv`, blocking is the
first place to inspect.

`comparisons.name_jaro_winkler_thresholds`
: Similarity levels for normalized contractor names. Higher thresholds are
stricter. These levels influence Splink evidence, not direct auto-merge gates.
Jaro-Winkler scores run from 0 to 1. For the current defaults, `0.97` means
nearly identical names, `0.92` allows small spelling or punctuation differences,
and `0.86` is a looser level that needs other evidence. Lowering thresholds can
increase possible matches and review work; raising them can miss duplicates.

`comparisons.address_jaro_winkler_thresholds`
: Similarity levels for normalized address strings.

`comparisons.city_jaro_winkler_thresholds`
: Similarity levels for normalized city names.

`training.estimate_u_using_random_sampling`
: Enables random sampling for u-probability estimates.

`training.max_random_pairs`
: Number of random pairs used for u-probability sampling. Increase for larger
production runs, then compare candidate counts and warnings.

`training.random_seed`
: Seed used by Splink u-probability random sampling. Keep fixed for
reproducible baseline runs. Splink 4.0.16 does not expose a separate EM seed.

`training.em_convergence`
: EM convergence threshold passed to Splink. Smaller values can run more
iterations and may slightly change learned probabilities.

`training.max_iterations`
: Maximum EM iterations passed to Splink.

`training.estimate_probability_two_random_records_match`
: Enables Splink estimation of the global duplicate prior from deterministic
rules.

`training.deterministic_matching_rules`
: SQL rules that should have high duplicate recall for estimating the global
prior. These are not publication decisions by themselves. In plain language, the
current rules use "same nonblank normalized phone" and "same nonblank normalized
address plus same normalized name" as obvious examples for Splink training.

`training.deterministic_recall`
: Estimated recall of the deterministic rules. Valid range is `0` through `1`.
`0.7` means "we believe the deterministic training rules find about 70% of true
duplicates." Raise or lower only with labeled examples.

`training.em_training_blocking_rules`
: Column lists used to train comparison parameters with expectation
maximization.

`decision_policy.prediction_min_probability`
: Minimum Splink probability retained in `match_edges.csv`. Defaults to `0.0`
when absent.

`decision_policy.auto_match_probability`
: Probability gate for high-confidence pairs. High probability plus locator
evidence now sends risky low-name pairs to review unless they also satisfy a
specific deterministic auto-merge rule.

`decision_policy.review_match_probability`
: Probability gate for sending a pair to `review_queue.csv`.

`decision_policy.deterministic_name_high`
: Name similarity score used by high-confidence deterministic gates.
This is a RapidFuzz score from 0 to 100, not a Splink probability.

`decision_policy.deterministic_name_medium`
: Name similarity score used by address-based and same-phone auto-merge gates.
Lowering this can merge more pairs automatically; raising it pushes more pairs
to review or nonmatch.

`decision_policy.deterministic_address_high`
: Address similarity score used with same street and ZIP evidence.

`decision_policy.locator_review_name_min`
: Lower name-similarity floor for review when locator evidence is strong but
the name is weaker.

`decision_policy.max_review_edges`
: Maximum number of review edges written to the review queue, sorted by match
probability and name similarity.

`diagnostics.write_dashboards`
: Enables Splink HTML dashboards when the candidate-pair count is below the
configured cap. Dashboards help tuning but can be large/slow, so this is off by
default.

`diagnostics.max_dashboard_pairs`
: Safety cap for dashboard generation.

`runtime.duckdb_threads`
: DuckDB thread count for the Splink run. Keep `1` for publication/baseline
runs because multi-thread floating-point aggregation can produce small
non-deterministic differences. Raise only for exploratory performance testing.

## `config/survivor_rules.yml`

`canonical_id_prefix`
: Prefix for stable canonical ID proposals, for example `DOE_LOC_000001`.
Durable IDs are managed by `data/reference/canonical_id_registry.csv`; run-local
debug IDs use `run_cluster_id`.

`preferred_country_order`
: Earlier countries receive a higher survivor score when choosing the canonical
publication row from a duplicate cluster.

`field_priority.name.prefer_non_blank`
: Adds survivor score to rows with a nonblank name.

`field_priority.name.prefer_not_all_caps`
: Adds survivor score to names that are not all uppercase.

`field_priority.name.prefer_longer`
: Tie-breaker behavior; longer names are sorted ahead after survivor score.

`field_priority.address.prefer_complete_components`
: Adds score for populated address components.

`field_priority.address.reject_placeholder_values`
: Values such as `#VALUE!` do not count as useful address content.

`field_priority.phone.prefer_valid_phone`
: Adds score when `phone_valid` is true and prefers `phone_e164` in output.

`field_priority.website.prefer_https`
: Adds score for HTTPS website values.

`field_priority.website.prefer_registered_domain`
: Adds score when website normalization produced a registered domain.

`certification_merge_rule`
: Currently supports `any_yes`: if any source row in the cluster has `Yes` for
a certification flag, the canonical row has `Yes`.

## `config/known_examples.yml`

`known_match_groups`
: Optional seed groups whose source IDs are expected to be generated as
candidate pairs. These are smoke checks, not a complete benchmark. The public
repository keeps this empty; add local reviewer-approved examples before using
this as validation evidence.

`known_review_or_noncollapse_notes`
: Human-readable policy notes for examples that should not be blindly merged.
