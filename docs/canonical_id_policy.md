# Canonical ID Policy

This project treats `canonical_id` as a durable publication identifier, not as a
number that can be safely regenerated from row order.

## Policy

1. `canonical_id` is an opaque stable ID such as `DOE_LOC_000001`.
2. `run_cluster_id` is the per-run debug ID for a cluster, such as
   `RUN_CLUSTER_000001`.
3. `cluster_fingerprint` is a deterministic hash of the sorted source
   `DOE Unique Number` values in a run cluster. It is for audit/change detection,
   not for public use.
4. Stable IDs come from `data/reference/canonical_id_registry.csv`.
5. A normal dedupe run writes `canonical_id_registry_proposals.csv`; a maintainer
   should review that file before updating the registry.

## Assignment Rules

1. If a run cluster has the same fingerprint as an active registry row, reuse
   that registry `canonical_id`.
2. If a run cluster contains source DOE IDs from exactly one prior canonical ID,
   reuse that ID and mark the assignment as `existing_membership_changed`.
3. If a run cluster combines source DOE IDs from multiple prior canonical IDs,
   keep the lowest/oldest prior ID as the tentative survivor and mark the
   cluster `needs_review`.
4. If one prior canonical ID appears across multiple run clusters, keep the
   prior ID on the cluster containing the registry anchor DOE ID, or the largest
   overlap if no anchor is available. Mark all split clusters `needs_review`;
   split-off clusters receive proposed new IDs.
5. If no registry match exists, assign the next proposed ID for review and
   registry approval.

## First Baseline

The checked-in registry is intentionally empty except for headers. The first
approved full baseline should be created by:

1. Running the full pipeline.
2. Reviewing `clean_contractors.csv`, `review_queue.csv`, and
   `canonical_id_registry_proposals.csv`.
3. Copying approved proposal rows into `data/reference/canonical_id_registry.csv`.
4. Committing the registry update with the run's validation report.

Until the registry is populated, `canonical_id` values in run outputs are
proposals, not stable public IDs.

## Why Not Use A Hash As The Public ID?

A hash of cluster members changes when matching thresholds split or merge a
cluster. That makes it useful as evidence, but poor as a public identifier. A
registry preserves IDs across expected tuning changes while still showing when
membership changed.
