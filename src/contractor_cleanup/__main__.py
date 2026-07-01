"""Run the contractor cleanup CLI with ``python -m contractor_cleanup``.

This tiny file is what lets users run the package without remembering the
internal module path for the CLI.
"""

import sys

from contractor_cleanup.cli import main


if __name__ == "__main__":
    sys.exit(main())
