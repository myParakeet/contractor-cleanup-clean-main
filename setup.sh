#!/usr/bin/env sh
set -eu

# Always run from the project root, even if the user starts the script elsewhere.
cd "$(dirname "$0")"

# Allow `PYTHON=/path/to/python ./setup.sh`; otherwise use python3.
PYTHON="${PYTHON:-python3}"

echo "Checking Python..."
"$PYTHON" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)'

echo "Creating virtual environment in .venv..."
"$PYTHON" -m venv .venv

echo "Installing pinned requirements and local package..."
# Use the new virtual environment's Python for every install step.
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m pip install -e ".[dev]"

echo
echo "Setup complete. Run ./run-smoke-test.sh next."
