#!/usr/bin/env sh
set -eu

# Always run from the project root so relative config/data/output paths work.
cd "$(dirname "$0")"

# Prefer the project virtual environment created by setup.sh, but fall back to
# SYSTEM_PYTHON or python3 for first-time troubleshooting.
PYTHON=".venv/bin/python"
if [ ! -x "$PYTHON" ]; then
  PYTHON="${SYSTEM_PYTHON:-python3}"
fi

# A smoke test uses only the first 500 rows. It is fast and useful for checking
# that code/config changes run, but it is not publication validation.
TIMESTAMP="smoke_test"
"$PYTHON" -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp "$TIMESTAMP"

echo
echo "Smoke-test outputs were written under outputs/${TIMESTAMP}_current_dataset_dedupe*."
