param(
    [int]$PreferredPort = 7321,
    [int]$MaxPort = 7330,
    [switch]$NoOpen,
    [switch]$SetupOnly
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

$VenvPython = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$RawDatasetDir = Join-Path $ProjectRoot "data\raw\current_dataset"

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "== $Message" -ForegroundColor Cyan
}

function Test-PythonCommand {
    param(
        [string]$Exe,
        [string[]]$PythonArgs = @()
    )

    try {
        $CheckArgs = @($PythonArgs) + @(
            "-c",
            "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)"
        )
        & $Exe @CheckArgs *> $null
        return $LASTEXITCODE -eq 0
    }
    catch {
        return $false
    }
}

function Find-SystemPython {
    $Candidates = @(
        [pscustomobject]@{ Exe = "python"; Args = @() },
        [pscustomobject]@{ Exe = "py"; Args = @("-3.11") },
        [pscustomobject]@{ Exe = "py"; Args = @("-3") },
        [pscustomobject]@{ Exe = "py"; Args = @() }
    )

    foreach ($Candidate in $Candidates) {
        if (Test-PythonCommand -Exe $Candidate.Exe -PythonArgs $Candidate.Args) {
            return $Candidate
        }
    }

    return $null
}

function Invoke-Checked {
    param(
        [string]$Exe,
        [string[]]$CommandArgs,
        [string]$FailureMessage
    )

    & $Exe @CommandArgs
    if ($LASTEXITCODE -ne 0) {
        throw $FailureMessage
    }
}

function Ensure-Venv {
    if (Test-Path $VenvPython) {
        if (-not (Test-PythonCommand -Exe $VenvPython)) {
            throw "Existing .venv does not use Python 3.11 or newer. Rename or remove .venv, then double-click the launcher again."
        }
        return
    }

    Write-Step "Creating the project Python environment"
    $SystemPython = Find-SystemPython
    if ($null -eq $SystemPython) {
        Write-Host "Python 3.11 or newer was not found." -ForegroundColor Red
        Write-Host "Install Python from python.org and select Add Python to PATH, then double-click this launcher again."
        try {
            Start-Process "https://www.python.org/downloads/windows/"
        }
        catch {
            # Opening the browser is a convenience; the clear console message is the fallback.
        }
        throw "Python 3.11 or newer is required."
    }

    $PythonCommandText = (@($SystemPython.Exe) + @($SystemPython.Args)) -join " "
    Write-Host "Using $PythonCommandText"
    $VenvArgs = @($SystemPython.Args) + @("-m", "venv", ".venv")
    Invoke-Checked -Exe $SystemPython.Exe -CommandArgs $VenvArgs -FailureMessage "Unable to create .venv."
    if (-not (Test-Path $VenvPython)) {
        $PossiblePython = Get-ChildItem -Path (Join-Path $ProjectRoot ".venv") -Recurse -Filter "python.exe" -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($null -ne $PossiblePython) {
            throw "Created .venv, but the launcher expected $VenvPython and found $($PossiblePython.FullName). This project expects a Windows Python virtual environment."
        }
        throw "Created .venv, but $VenvPython was not found."
    }
}

function Test-ProjectInstall {
    if (-not (Test-Path $VenvPython)) {
        return $false
    }

    & $VenvPython -c "from contractor_cleanup.ui.server import run_ui; import fastapi, uvicorn" *> $null
    return $LASTEXITCODE -eq 0
}

function Install-Project {
    Write-Step "Installing project dependencies"
    $env:PIP_DISABLE_PIP_VERSION_CHECK = "1"
    Invoke-Checked -Exe $VenvPython -CommandArgs @("-m", "pip", "install", "-r", "requirements.txt") -FailureMessage "Unable to install requirements.txt."
    Invoke-Checked -Exe $VenvPython -CommandArgs @("-m", "pip", "install", "-e", ".") -FailureMessage "Unable to install the local contractor-cleanup package."
}

function Test-PortAvailable {
    param([int]$Port)

    $Listener = $null
    try {
        $Address = [System.Net.IPAddress]::Parse("127.0.0.1")
        $Listener = [System.Net.Sockets.TcpListener]::new($Address, $Port)
        $Listener.Start()
        return $true
    }
    catch {
        return $false
    }
    finally {
        if ($null -ne $Listener) {
            $Listener.Stop()
        }
    }
}

function Get-AvailablePort {
    param(
        [int]$StartPort,
        [int]$EndPort
    )

    for ($Port = $StartPort; $Port -le $EndPort; $Port++) {
        if (Test-PortAvailable -Port $Port) {
            return $Port
        }
    }

    throw "No available localhost port was found from $StartPort through $EndPort."
}

function Write-RawDatasetWarning {
    if (-not (Test-Path $RawDatasetDir)) {
        Write-Host ""
        Write-Host "Warning: data\raw\current_dataset does not exist yet." -ForegroundColor Yellow
        Write-Host "The UI will open, but runs stay disabled until the approved source CSV is placed there."
        return
    }

    $Csv = Get-ChildItem -Path $RawDatasetDir -Filter "*.csv" -File -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $Csv) {
        Write-Host ""
        Write-Host "Warning: no CSV was found under data\raw\current_dataset." -ForegroundColor Yellow
        Write-Host "The UI will open, but runs stay disabled until the approved source CSV is placed there."
    }
}

Write-Step "Preparing Contractor Cleanup UI"
Ensure-Venv
if (-not (Test-ProjectInstall)) {
    Install-Project
}
else {
    Write-Host "Project environment is ready."
}

Write-RawDatasetWarning

if ($SetupOnly) {
    Write-Host ""
    Write-Host "Setup check complete. UI launch skipped because -SetupOnly was supplied."
    exit 0
}

$Port = Get-AvailablePort -StartPort $PreferredPort -EndPort $MaxPort
$Url = "http://127.0.0.1:$Port"
$UiArgs = @("-m", "contractor_cleanup", "ui", "--port", [string]$Port)
if ($NoOpen) {
    $UiArgs += "--no-open"
}

Write-Step "Starting UI"
Write-Host "Opening $Url"
Write-Host "Keep this window open while using the UI. Close it to stop the local server."

Invoke-Checked -Exe $VenvPython -CommandArgs $UiArgs -FailureMessage "The UI server stopped with an error."
