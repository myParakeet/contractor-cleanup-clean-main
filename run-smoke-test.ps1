$ErrorActionPreference = "Stop"

# Always run from the project root so relative config/data/output paths work.
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

# Prefer the project virtual environment created by setup.ps1, but fall back to
# `python` so the script still helps during first-time troubleshooting.
$Python = ".\.venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    $Python = "python"
}

# A smoke test uses only the first 500 rows. It is fast and useful for checking
# that code/config changes run, but it is not publication validation.
$Timestamp = "smoke_test"
& $Python -m contractor_cleanup dedupe-current --limit-rows 500 --timestamp $Timestamp

# If the timestamp already existed, the pipeline may create an `_02` folder.
# Open the newest matching folder for convenience.
$RunDir = Get-ChildItem -Directory outputs -Filter "${Timestamp}_current_dataset_dedupe*" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if ($RunDir) {
    Write-Host ""
    Write-Host "Opening smoke-test output folder: $($RunDir.FullName)"
    Invoke-Item $RunDir.FullName
}
