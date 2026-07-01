# Share Handoff Procedure

Use this procedure when preparing a copy of the tool for someone else. Do not
zip the working folder directly: local `data/` and `outputs/` folders can hold
raw contractor records, review decisions, screenshots, and generated artifacts.

## Clean Git Artifact

From the project root, create a source-only archive from tracked files. The
root `.gitattributes` marks internal review artifacts with `export-ignore`, so
this path is preferred when the recipient does not need Git history:

```powershell
git archive --format=zip --output contractor-cleanup-source.zip HEAD
```

Before sending it, inspect the archive contents with an allowlist. This prints
any path that is not expected in a source-code handoff:

```powershell
tar -tf contractor-cleanup-source.zip | Where-Object {
  $_ -notmatch '^(\.github/|config/|data/reference/|docs/|frontend/|scripts/|src/|tests/)' -and
  $_ -notin @(
    '.gitattributes',
    '.gitignore',
    'pyproject.toml',
    'README.md',
    'requirements.txt',
    'run-smoke-test.ps1',
    'run-smoke-test.sh',
    'setup.ps1',
    'setup.sh',
    'Start Contractor Cleanup UI.cmd'
  )
}
```

The command should print no paths. If it prints anything, inspect the path
before sharing the archive. In particular, do not send archives containing
`data/raw/`, `outputs/`, `PROJECT_REVIEW.md`, `REMEDIATION_VERIFICATION.md`,
`AGENTS.md`, `PRE_SHARE_REVIEW.md`, or `REVIEW_FINDINGS.md`.

## History Check

If the recipient will receive a Git repository with history instead of a
source-only archive, scrub historical internal review artifacts first. The
public/shared repository must not be able to recover these paths:

- `docs/duplicate_quality_manual_labels_20260603.csv`
- `docs/duplicate_quality_assessment_20260603.md`
- `docs/independent_review_findings_20260603.md`

Verify the shared repository:

```powershell
$sensitivePaths = @(
  'docs/duplicate_quality_manual_labels_20260603.csv',
  'docs/duplicate_quality_assessment_20260603.md',
  'docs/independent_review_findings_20260603.md'
)
foreach ($path in $sensitivePaths) {
  $hits = git log --all --format='%H' -- $path
  if ($hits) {
    throw "History still contains $path"
  }
}
```

The loop should complete without throwing. If it throws, do not share the
history-bearing repository. Rewrite history with `git filter-repo` or create a
fresh `git init` repository from the reviewed source-only archive.

## Local Cleanup

Before making any handoff artifact, remove stale generated share bundles under
`outputs/` and verify screenshots are synthetic or non-sensitive. Generated run
folders can be recreated from raw inputs plus configuration and should not be
included in a source-code share.
