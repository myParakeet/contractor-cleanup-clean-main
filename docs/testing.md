# Testing Notes

Run tests from the project root:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

On macOS/Linux, use `.venv/bin/python -m pytest -q`. If the virtual
environment is active, `python -m pytest -q` is equivalent.

Current coverage includes:

- Text, address, phone, website, certification, and coordinate normalization.
- Splink blocking-rule SQL generation and identifier validation.
- Splink EM convergence/iteration settings and DuckDB thread setup.
- Decision gates, including missing optional columns and configurable review
  thresholds.
- Iterative clustering over long auto-merge chains.
- Canonical survivor construction using survivor config preferences.
- Empty input rejection, run-folder collision suffixing, config typo rejection,
  UI API safeguards, and CSV formula sanitization.
- Frontend component and page behavior through Vitest/jsdom when frontend files
  change.

Current gaps:

- Full end-to-end CLI tests over the sample CSV.
- Splink training failure paths with mocked Linker behavior.
- Performance/benchmark coverage for 100k-row synthetic inputs.
- Bit-for-bit Splink reproducibility across operating systems, CPUs, and
  dependency versions.
- CI currently runs Python tests on Windows with Python 3.11, then runs
  frontend tests and the frontend production build. No formatter or linter is
  configured yet.
