# Documentation Coverage Audit

> Reader note for new maintainers: this is a historical documentation-audit
> note, not a first-run guide. Start with `../README.md` and `quickstart.md`.

This document explains the documentation pass started on 2026-06-04 in response
to the request that the project be made more newbie friendly.

## Audit Question

For each maintained project line, ask:

> Can someone with no coding background, no Python experience, and no Splink
> knowledge tell what this does, what it is for, when and how to change it, and
> what values are reasonable?

If the answer was no, this pass added one or more of these:

- inline comments next to editable config or code;
- module/function docstrings that explain the purpose of a block;
- beginner-facing docs and recipes;
- tests with comments explaining the business rule being protected.

## Files Covered

The line-by-line audit covers the maintained repository files reported by
`git ls-files`, plus newly added documentation files from this pass.

Generated outputs, raw inputs, Git internals, caches, and `__pycache__` files
are excluded from line-by-line editing. They are not a human-maintained source
surface. Raw files under `data/raw/` remain immutable, and generated files under
`outputs/` should be regenerated instead of hand-edited.

## Generated Audit File

The generated line audit from that audit run was written to:

`outputs/20260604_newbie_documentation_audit/line_audit.csv`

Each row records the file path, line number, line text, beginner-readiness
assessment, and the documentation coverage applied or relied on.

Because `outputs/` is ignored by Git, that CSV may not exist in a fresh clone.
