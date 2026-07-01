# Fuzzy Matching Tooling and Approach Recommendation

> Reader note for new maintainers: this is background on why Splink was chosen.
> For current editable settings and run commands, use `../README.md`,
> `newbie_guide.md`, and `configuration.md`.

Date: 2026-06-03

Implementation note: follow-up changes after the independent duplicate-quality
review made the shipped pipeline more conservative than some starting rules in
this recommendation. For current run behavior, prefer `docs/output_artifacts.md`
and `config/splink_current_dataset.yml`.

## Scope

This artifact evaluates Python fuzzy matching and entity-resolution tools for
the DOE Energy Skilled Recognized Contractors point-of-interest cleanup project.
It is focused on de-duplicating contractor/location records with the schema
represented by the sample CSV under:

`data/raw/current_dataset/2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv`

The source file is treated as read-only. The goal is to produce one professional
publication-ready output representing unique contractor point-of-interest
records, while keeping every automated decision traceable to source rows and
matching evidence.

Geocoding and lat/long assignment are intentionally out of scope for this
artifact. The current CSV contains coordinate errors such as literal `#VALUE!`
values, but the recommended fuzzy matching architecture should only consume
coordinates after they are normalized and quality-flagged in a separate step.

## Correction and Scale Assumption

This recommendation is for the full expected production problem, not just the
sample CSV currently present in `data/raw/current_dataset/`. The current file
was profiled only to understand available columns, data-quality issues, and
duplicate patterns. It must not be treated as evidence that the final pipeline
can be optimized for a few thousand records.

The architecture should be designed to work well for hundreds of thousands of
records, with a path to larger runs if more contractor sources are added.

## Executive Recommendation

Use a scalable, auditable Python entity-resolution pipeline built around:

- `Splink` with the DuckDB backend as the primary deduplication and
  entity-resolution engine.
- Project-owned normalization, blocking settings, comparison settings, threshold
  policy, survivor selection, and output schema code under `src/`.
- `pandas` and/or DuckDB for tabular loading, profiling, validation, and output
  shaping.
- `RapidFuzz` as a supporting library for unit-tested normalization checks,
  deterministic QA scores, and small review utilities, not as the main scalable
  matching engine.
- `phonenumbers`, `tldextract`, and address-normalization helpers for contact
  and locator fields.
- Human-review outputs for ambiguous pairs and clusters.

Do not build the production path around all-pairs RapidFuzz scoring,
`fuzzywuzzy`, or `thefuzz`. Those approaches are either too low-level for the
full scale, obsolete, or mostly wrappers around better tools.

Splink is the best starting point for the expected full dataset because it
provides the hard parts this project needs at scale: configurable blocking,
field-level fuzzy comparisons, probabilistic match weights, clustering,
DuckDB-backed execution, reproducible settings, and diagnostic outputs that can
be included in audit artifacts. The pipeline should still keep deterministic
business rules around Splink so the final publication output is explainable and
reviewable.

Dedupe should be evaluated later if the team commits to maintaining labeled
training data and an active-learning workflow. It is a capable entity-resolution
library, but it makes human labeling a central operational dependency.

## Sample Dataset Signals

I performed a read-only profile of the current CSV. The profile used Python's
standard `csv` module with `cp1252` decoding because the file contains bytes
that failed a strict UTF-8 read.

These findings describe the available sample. They are not a scale estimate for
the production dataset.

Observed shape:

| Metric | Value |
| --- | ---: |
| Rows | 4,176 |
| Columns | 19 |
| Unique DOE Unique Number values | 4,176 |
| Unique Name values | 3,913 |
| Unique Full_Address values | 4,100 |
| Blank Phone values | 1,683 |
| Blank Website values | 2,056 |
| Blank Apartment values | 3,452 |
| Rows with invalid/missing coordinates found in profile | 6 |

Simple normalized duplicate signals:

| Key | Duplicate groups | Rows in groups | Max group size |
| --- | ---: | ---: | ---: |
| Normalized name | 273 | 602 | 7 |
| Normalized name + ZIP5 | 230 | 489 | 5 |
| Normalized full address | 88 | 194 | 5 |
| Address components | 237 | 517 | 5 |
| Phone digits | 101 | 226 | 5 |
| Website domain | 174 | 440 | 32 |
| Rounded lat/lon, 5 decimals | 338 | 758 | 5 |

Interpretation:

- The sample contains enough duplicate signals to justify a real dedupe
  pipeline.
- Name-only and domain-only matches are unsafe because many contractors have
  multiple legitimate locations.
- Address and phone evidence are highly valuable but incomplete.
- Some duplicate groups differ by punctuation, capitalization, URL form, country
  suffix, abbreviations, or added descriptors such as "BPI Test Center".
- Some records share a name and ZIP but have different street addresses. Those
  should often become human-review cases or separate locations, not automatic
  merges.

## Tooling Deep Dive

### RapidFuzz

Recommendation: use as a supporting fuzzy scoring library, not as the primary
production entity-resolution engine.

RapidFuzz is a fast Python/C++ string matching library with an MIT license,
optimized scorers, pure-Python fallbacks, and APIs compatible with common
FuzzyWuzzy-style workflows. It includes scorers such as `ratio`,
`partial_ratio`, `token_sort_ratio`, `token_set_ratio`, `WRatio`, edit-distance
metrics, Jaro, and Jaro-Winkler. Its `process.cdist` API can compute pairwise
similarities efficiently and supports workers for scorers that release the GIL.

Best fit for this project:

- Unit tests for normalization behavior.
- Contractor names with extra descriptors:
  `token_set_ratio` and `WRatio`.
- Street names and address strings:
  `token_sort_ratio`, `ratio`, or Jaro-Winkler depending on normalized field.
- Small-batch review tools where an analyst wants "nearest names" or "nearest
  addresses".
- QA checks that compare Splink decisions with deterministic string scores.
- Clear testability:
  expected score behavior can be unit-tested directly.

Main caution:

- RapidFuzz is a scorer, not an entity-resolution system. At hundreds of
  thousands of records, using it as the central matching engine would require
  the project to implement and maintain scalable blocking, pair generation,
  model weighting, clustering, and diagnostics itself. Splink is a better fit
  for those responsibilities.

### TheFuzz

Recommendation: avoid for new code unless compatibility with old examples is
important.

TheFuzz is the renamed successor-style package for FuzzyWuzzy-style APIs and
depends on RapidFuzz. It is MIT licensed and familiar to many Python users.
However, it is mostly a convenience wrapper for this use case. Using RapidFuzz
directly gives more explicit control, broader access to scorers, and one fewer
conceptual layer.

### FuzzyWuzzy

Recommendation: avoid.

FuzzyWuzzy is the older package behind many fuzzy matching tutorials. The GitHub
repository is archived and licensed GPL-2.0. It has also been superseded in
practice by TheFuzz and RapidFuzz. It is not a good choice for a new
government-facing, reproducible data-cleanup pipeline.

### Python Record Linkage Toolkit (`recordlinkage`)

Recommendation: useful reference or optional helper, but not the primary
production engine for the expected full dataset.

The `recordlinkage` package provides indexing/blocking, sorted-neighborhood
candidate generation, comparison features, and classification helpers for
record linkage. Its API lines up well with pandas and can produce feature
vectors for record pairs.

Best fit for this project:

- If the team wants an off-the-shelf candidate-pair framework.
- If sorted-neighborhood indexing becomes useful for misspelled contractor
  names.
- If a future maintainer prefers standard record-linkage vocabulary and APIs.

Main cautions:

- It still requires project-specific matching thresholds, cluster logic, and
  survivor selection.
- Its pandas-centered workflows are less attractive than Splink's DuckDB-backed
  execution for hundreds of thousands of records.

### Splink

Recommendation: use as the primary production entity-resolution engine.

Splink is a modern probabilistic record-linkage/entity-resolution library using
the Fellegi-Sunter model. It supports DuckDB locally, larger backends, fuzzy
comparison logic, term-frequency adjustments, unsupervised EM training,
clustering, and interactive diagnostic charts.

Best fit for this project:

- Large-scale dedupe beyond the current sample CSV.
- Multiple input sources with no reliable unique identifiers.
- Hundreds of thousands of records where candidate-pair control is central.
- A need for field-level comparison evidence, probabilistic match weights, and
  model diagnostics.
- A need to run locally with DuckDB while preserving a path to larger backends.
- A team that needs reproducible settings and auditable review outputs.

Main cautions:

- Probabilistic parameters are auditable, but they require careful explanation
  in validation reports.
- Address columns can be highly correlated, so model design requires care.
- Blocking rules must be tested for recall. A match missed by every blocking
  rule cannot be recovered by later scoring.
- Splink should be wrapped in project-owned configuration, validation, review,
  and survivor-selection logic rather than treated as a one-command black box.

### Dedupe

Recommendation: evaluate after the first Splink-based baseline if the team can
support durable labeling.

Dedupe is a machine-learning entity-resolution library with active learning. It
can learn matching and blocking from human-labeled examples and returns clusters
with confidence scores.

Best fit for this project if the labeling workflow matures:

- The team has a durable labeling workflow.
- There are many difficult edge cases where hand-tuned rules plateau.
- Future runs can reuse and refresh labeled training data.

Main cautions:

- Requires human training labels to get the most value.
- Adds model artifacts and operational complexity.
- Less straightforward to operate if the team does not yet have a labeled
  review workflow.

### Jellyfish

Recommendation: optional only.

Jellyfish provides string comparison and phonetic algorithms such as
Jaro-Winkler, Levenshtein, Soundex, and Metaphone. RapidFuzz already covers the
main string scorers needed here, so Jellyfish should only be added if phonetic
matching proves useful in review.

### Support Libraries

Recommended support tools:

- `phonenumbers`: normalize valid phone numbers to E.164 where possible and
  keep a digits-only fallback for malformed US-style values.
- `tldextract`: extract robust website domains instead of using ad hoc URL
  splitting.
- `usaddress`: parse and normalize US addresses where component fields are
  missing or inconsistent.
- `libpostal` bindings such as `pypostal` or `oxidize-postal`: consider only if
  international address normalization becomes important and the installation
  burden is acceptable.

## Recommended Architecture

### 1. Ingest and Preserve Lineage

Create a run-stamped output folder:

`outputs/YYYYMMDD_HHMMSS_current_dataset_dedupe/`

Every input row should receive:

- `source_file`
- `source_row_number`
- `source_doe_unique_number`
- `input_file_sha256`

Do not overwrite source files. Preserve original field values alongside
normalized fields in intermediate outputs.

### 2. Normalize Fields Deterministically

Create normalized columns before fuzzy scoring:

| Field family | Recommended normalized fields |
| --- | --- |
| Name | `name_norm`, `name_tokens`, `name_without_legal_suffix`, `name_acronym` |
| Address | `street_number_norm`, `street_name_norm`, `unit_norm`, `city_norm`, `state_norm`, `postal5`, `country_norm`, `address_norm` |
| Phone | `phone_e164`, `phone_digits`, `phone_valid_flag` |
| Website | `website_domain`, `website_registered_domain`, `website_url_norm` |
| Coordinates | `lat_num`, `lon_num`, `coord_valid_flag`, `coord_quality_note` |
| Certifications | normalized booleans for each certification flag |

Normalization should be config-driven where practical:

- Street suffix map: `street -> st`, `avenue -> ave`, `boulevard -> blvd`.
- Unit designators: `suite`, `ste`, `apt`, `#`.
- Legal suffix handling: `inc`, `llc`, `corp`, `corporation`, `company`.
- Known noise descriptors: `bpi test center`, `primary location`, etc.

Do not delete meaningful tokens globally without evidence. For example, "HVAC",
"Energy", and "Training" may distinguish entities.

### 3. Configure Splink Settings

Keep the Splink settings file under version control, for example:

`config/splink_current_dataset.yml`

The settings should include:

- `unique_id_column_name`: a generated stable source-row ID, not a business
  field that may change.
- `link_type`: `dedupe_only` for a single file, or `link_and_dedupe` if future
  raw sources are combined.
- Blocking rules with comments explaining expected recall and risk.
- Comparison levels for name, address, phone, website, and coordinates.
- Term-frequency adjustments for fields where common values create false
  positives, especially contractor names, city, state, and website domain.
- Thresholds or match-weight cutoffs for auto-merge and review queue creation.

The project should export the realized settings into each run folder so an
analyst can reproduce the exact match model used for a publication output.

### 4. Generate Candidate Pairs With Multiple Blocking Rules

Do not compare every row to every other row. At hundreds of thousands of rows,
an all-pairs comparison is operationally infeasible. Splink should generate
candidate pairs through multiple blocking rules, and the pipeline should record
which rule or rules produced each candidate pair.

Recommended initial blocking rules. The shipped baseline currently implements
the first six rows in `config/splink_current_dataset.yml`; the last two remain
future options until they are implemented and validated:

| Blocking rule | Why it helps |
| --- | --- |
| `name_norm + postal5` | Captures obvious duplicate submissions in same ZIP. |
| `street_number_norm + street_name_norm + postal5` | Captures renamed entities at the same location. |
| `phone_match_key` where phone is present | Strong contact evidence; prefers valid E.164 and falls back to raw digits. |
| `website_registered_domain + postal5` | Allows same website at same area without collapsing national chains. |
| `website_registered_domain + city_norm + state_norm` | Catches missing/variant ZIP values. |
| `postal5 + first 6-10 chars of name_norm` | Finds small name spelling differences. |
| `state_norm + sorted neighborhood on name_norm` | Finds name variants missed by exact blocking. |
| `rounded lat/lon + name prefix` after coordinate cleanup | Useful only after geocoding quality is fixed. |

Important rule: never use domain-only or name-only blocking as automatic merge
evidence. Domain-only groups include legitimate multi-location brands and broad
platform domains such as Facebook.

Blocking recall must be measured. Create a labeled or curated set of known
matches, then verify that every proposed blocking strategy finds them. A true
duplicate that is missed by all blocking rules will never reach the comparison
stage.

### 5. Score Candidate Pairs With Splink Comparison Levels

For each candidate pair, Splink should produce field-level comparison evidence,
match weights, and an overall match probability. The pipeline should retain
these fields in `match_edges.csv` and `review_queue.csv`.

Recommended comparison families:

| Feature | Method |
| --- | --- |
| Name | Exact match, high Jaro-Winkler/Jaro similarity, token-normalized match, lower fuzzy match, disagreement. |
| Street/address | Exact street number + street name + ZIP5, exact street name + ZIP5, fuzzy street name with exact ZIP5, disagreement. |
| Unit/apartment | Exact unit when both present, missing one side, conflict when both present and different. |
| City/state/postal | Exact ZIP5, same city/state, city spelling similarity, hard state conflict. |
| Phone | Exact normalized phone if both present; missingness should not equal disagreement. |
| Website | Exact registered domain, same domain plus same ZIP/city, platform domain warning. |
| Coordinates | Distance bands only after coordinate quality is controlled. |
| Certifications | Weak context only; certification overlap should not drive a merge by itself. |

RapidFuzz can still be useful outside the main Splink model for QA columns,
manual-review search helpers, and targeted tests. It should not be the only
source of production match probability.

### 6. Use Decision Bands Plus Required Evidence

Use Splink match probability or match weight plus required evidence gates.
Thresholds below are starting points for calibration, not permanent claims.

Recommended starting bands:

| Decision | Starting rule |
| --- | --- |
| Auto-duplicate | High-confidence deterministic evidence, such as medium/high name similarity plus exact/near address, same normalized phone without address conflict, or same registered domain/ZIP with high name similarity. |
| Human review | Middle probability band, for example 0.75 to 0.97, or any high-probability pair with conflict flags. |
| Non-match | Low probability, for example < 0.75, unless a deterministic exact rule overrides it. |

Recommended deterministic auto-duplicate rules. The shipped baseline implements
the first four rows through `src/contractor_cleanup/decisions.py`; coordinate
rules remain future work because geocoding quality is not controlled yet:

- Exact normalized full address plus strong name similarity.
- Exact address components plus moderate-to-strong name similarity.
- Exact phone plus strong name similarity plus same city/state or postal5.
- Same registered domain plus same postal5 plus strong name similarity.
- Close valid coordinates plus strong name similarity plus same postal5 or
  city/state, after the coordinate process is controlled.

Recommended hard non-match rules:

- Same name/domain but clearly different street, city, and postal code should not
  auto-merge.
- Same registered domain alone should not auto-merge.
- Same name alone should not auto-merge.
- Same rounded coordinate alone should not auto-merge until the geocoding
  process is controlled.

### 7. Cluster Carefully

Use Splink clustering at the chosen threshold, then apply project-owned cluster
consistency checks. The cluster output should be treated as a candidate
canonical grouping, not as the final publication record.

Send the whole cluster to review if:

- A cluster contains an internal hard conflict.
- A transitive chain causes weak evidence, for example A matches B and B matches
  C but A conflicts with C.
- A cluster mixes multiple street addresses without clear evidence that they are
  one contractor location.
- A cluster contains a national or regional brand with multiple legitimate
  service locations.

### 8. Select the Survivor Record

The final professional output should not simply keep the first row. It should
construct a canonical row with source-backed field selection.

Recommended survivor logic:

- Canonical ID: stable generated ID such as `DOE_LOC_000001` plus a source
  mapping table, not a reused source `DOE Unique Number`.
- Name: choose the most complete, professional-cased name from the cluster;
  avoid all-caps unless all inputs are all-caps.
- Address: choose the most complete parsed address with valid city/state/postal
  and no `#VALUE!` placeholders.
- Phone: choose a valid normalized phone; if multiple valid phones conflict,
  keep the preferred one and list alternates in audit output.
- Website: choose the cleanest HTTPS URL or registered-domain URL; preserve
  alternate URLs.
- Certifications: merge boolean flags with OR logic so the canonical record
  preserves all certifications represented by source rows.
- Updated: preserve source values but do not invent a freshness date.
- Source lineage: include all source DOE IDs and row numbers in the mapping
  output.

## Recommended Outputs

Each run should produce at least:

| Output | Purpose |
| --- | --- |
| `clean_contractors.csv` | One canonical row per accepted unique contractor/location. |
| `source_to_canonical.csv` | Maps every input row to a canonical ID or review status. |
| `match_edges.csv` | Pairwise candidate scores, blocking rules, and decisions. |
| `review_queue.csv` | Human-review pairs or clusters with evidence columns. |
| `cluster_summary.csv` | One row per cluster with counts, decisions, and conflict flags. |
| `splink_settings_resolved.json` | Exact Splink settings used for the run. |
| `splink_model_diagnostics/` | Splink charts or model outputs used during validation. |
| `validation_report.md` | Exact commands, input checksum, row counts, thresholds, sampled checks, and known limitations. |

The publication-ready file should be `clean_contractors.csv`, but it should not
be the only artifact. Audit outputs are necessary to defend the dedupe choices.

## Best Practices For This Project

1. Match contractor locations, not just companies.

   "Goettl Air Conditioning and Plumbing" at seven different addresses should
   generally remain seven point-of-interest records. A domain or brand name is
   not enough to collapse locations.

2. Prefer multiple evidence signals over one name similarity score.

   A high name similarity score with different addresses may be a
   multi-location contractor. A lower name similarity score at the exact same
   address may be a real duplicate.

3. Keep thresholds in configuration.

   Store Splink settings, thresholds, blocking rules, token cleanup rules, and
   survivor rules in versioned config files such as
   `config/splink_current_dataset.yml` and `config/survivor_rules.yml`.

4. Make missing data explicit.

   Missing phone or website should reduce confidence but should not count as
   disagreement.

5. Separate automatic merges from review.

   The pipeline should be able to run end to end without human input, but it
   should produce a review queue rather than forcing uncertain records into the
   final merge.

6. Sample auto-decisions.

   Review a random sample of auto-duplicates and auto-nonmatches after every
   threshold change. Record the sample size and observed issues in the validation
   report.

7. Save human labels.

   Human decisions should be saved as durable data, not just applied manually.
   They can later calibrate Splink thresholds, evaluate blocking recall, or
   train Dedupe if the project adopts an active-learning workflow.

8. Treat geocoding as a separate controlled stage.

   Once the team owns geocoding, coordinate distance can become strong evidence.
   Until then, coordinates should be quality-flagged and used carefully.

## Proposed Initial Dependency Set

For the first implementation:

```text
pandas
duckdb
splink
pyarrow
rapidfuzz
phonenumbers
tldextract
pyyaml
pytest
```

Optional after initial pipeline:

```text
usaddress
pandera
recordlinkage
dedupe
```

Dependency rationale:

- `splink` does the scalable entity-resolution work.
- `duckdb` provides the local analytical backend and supports scalable
  candidate-pair processing.
- `pyarrow` supports Parquet intermediate outputs for larger runs.
- `rapidfuzz` supports deterministic QA scoring, review helpers, and unit-tested
  fuzzy normalization behavior.
- `phonenumbers` and `tldextract` reduce false negatives in contact fields.
- `pyyaml` supports explicit reproducible configuration.
- `pytest` supports normalization, scoring, clustering, and schema tests.
- `pandera` can add dataframe schema validation after output schemas settle.

## Suggested Implementation Modules

```text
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
config/
  splink_current_dataset.yml
  survivor_rules.yml
tests/
  test_normalize.py
  test_splink_settings.py
  test_blocking_validation.py
  test_clustering.py
  test_outputs.py
```

Suggested CLI:

```powershell
.\.venv\Scripts\python.exe -m contractor_cleanup dedupe-current `
  --input "data/raw/current_dataset/2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv" `
  --splink-config config/splink_current_dataset.yml `
  --survivor-config config/survivor_rules.yml `
  --output-dir outputs
```

## Validation Plan

The first validation report should only claim what it actually tests.

Minimum validation for the first implementation:

- File checksum and row count match the input used.
- All input rows appear exactly once in `source_to_canonical.csv`.
- No `data/raw/` file is modified.
- Output schemas contain required columns.
- Splink settings and dependency versions are saved in the run folder.
- Candidate-pair counts are reported by blocking rule.
- A curated local known-match set is found by at least one blocking rule.
- Known duplicate examples are detected, including locally approved examples of:
  - same contractor/location with small spelling or legal-suffix differences;
  - same contractor/location with equivalent URLs or phone formats;
  - same training/provider location with abbreviated and expanded names.
- Known non-collapse examples remain separate or go to review:
  - Same brand/domain at different physical locations.
  - Same name and ZIP but materially different street addresses.
- A random sample of auto-duplicates and review cases is manually inspected.
- A random sample of high-probability nonmatches is manually inspected after
  threshold changes.

## Local Profiling Commands Used For This Artifact

These commands were run read-only from the project root.

```powershell
Get-ChildItem -Force
rg --files
```

Dataset shape and samples:

```powershell
$path = 'data\raw\current_dataset\2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - Points of Interest.csv'
$rows = Import-Csv -LiteralPath $path
"Rows=$($rows.Count)"
"Columns=$(@($rows[0].PSObject.Properties.Name).Count)"
$rows[0].PSObject.Properties.Name
Import-Csv -LiteralPath $path | Select-Object -First 3 | Format-List
```

The duplicate-signal counts were produced with a short read-only Python profile
using `csv.DictReader`, `cp1252` decoding, regex normalization, duplicate-key
counts, and safe coordinate parsing. No source data was modified.

## Sources Consulted

- RapidFuzz documentation: https://rapidfuzz.github.io/RapidFuzz/
- RapidFuzz process API: https://rapidfuzz.github.io/RapidFuzz/Usage/process.html
- RapidFuzz GitHub README/license notes: https://github.com/rapidfuzz/RapidFuzz
- TheFuzz PyPI: https://pypi.org/project/thefuzz/
- FuzzyWuzzy GitHub archive/license notes: https://github.com/seatgeek/fuzzywuzzy
- Python Record Linkage Toolkit documentation: https://recordlinkage.readthedocs.io/
- Record Linkage indexing reference: https://recordlinkage.readthedocs.io/en/stable/ref-index.html
- Record Linkage comparing reference: https://recordlinkage.readthedocs.io/en/latest/ref-compare.html
- Splink PyPI: https://pypi.org/project/splink/
- Splink documentation: https://moj-analytical-services.github.io/splink/
- Splink blocking guidance: https://moj-analytical-services.github.io/splink/topic_guides/blocking/model_training.html
- Dedupe documentation: https://docs.dedupe.io/
- Dedupe variable definitions: https://docs.dedupe.io/en/latest/Variable-definition.html
- Jellyfish documentation: https://jellyfish.jpt.sh/
- `phonenumbers` PyPI: https://pypi.org/pypi/phonenumbers
- `tldextract` PyPI: https://pypi.org/project/tldextract/
- `usaddress` PyPI: https://pypi.org/project/usaddress/
- `pypostal` GitHub: https://github.com/openvenues/pypostal
