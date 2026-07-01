param(
    # Optional Python command/path. Use this when `python` is not the desired
    # interpreter, for example `.\setup.ps1 -Python py`.
    [string]$Python = "python"
)

$ErrorActionPreference = "Stop"

# Always run from the project root, even if the user starts the script elsewhere.
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

Write-Host "Checking Python..."
& $Python -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)"

Write-Host "Creating virtual environment in .venv..."
& $Python -m venv .venv

Write-Host "Installing pinned requirements and local package..."
# Use the new virtual environment's Python for every install step.
& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt
& .\.venv\Scripts\python.exe -m pip install -e ".[dev]"

Write-Host ""
Write-Host "Setup complete. Run .\run-smoke-test.ps1 next."
