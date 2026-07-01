"""Central project paths and default input/config locations.

Keeping these defaults in one file lets the CLI, tests, and future scripts agree
on where raw inputs, config files, and generated outputs live.
"""

from pathlib import Path


# `paths.py` lives in `src/contractor_cleanup/`, so two parents up is the
# project root folder that contains README.md, config/, data/, and outputs/.
PROJECT_ROOT = Path(__file__).resolve().parents[2]

# Default read-only CSV input. The path is split across strings only to keep the
# long file name readable in code.
DEFAULT_CURRENT_DATASET = PROJECT_ROOT / (
    "data/raw/current_dataset/"
    "2026-2-17 FULL UPLOAD FILE - DOE Energy Skilled Recognized Contractors - "
    "Points of Interest.csv"
)

# Default editable config files.
DEFAULT_SPLINK_CONFIG = PROJECT_ROOT / "config/splink_current_dataset.yml"
DEFAULT_SURVIVOR_CONFIG = PROJECT_ROOT / "config/survivor_rules.yml"
DEFAULT_KNOWN_EXAMPLES = PROJECT_ROOT / "config/known_examples.yml"
DEFAULT_CANONICAL_REGISTRY = PROJECT_ROOT / "data/reference/canonical_id_registry.csv"

# Generated run folders are created under this directory.
DEFAULT_OUTPUTS_DIR = PROJECT_ROOT / "outputs"


def project_display_path(path: Path | str) -> str:
    """Return a project-relative path when possible, otherwise the given path."""
    candidate = Path(path)
    try:
        return str(candidate.resolve().relative_to(PROJECT_ROOT))
    except (OSError, ValueError):
        return str(candidate)
