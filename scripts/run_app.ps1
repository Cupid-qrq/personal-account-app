param([switch]$SkipInstall, [switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$ledgerRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ledgerRoot
try {
    if (-not (Test-Path '.venv-desktop\Scripts\python.exe')) {
        python -m venv .venv-desktop
        if ($LASTEXITCODE) { throw 'Python environment creation failed.' }
    }
    $ledgerPython = Join-Path $ledgerRoot '.venv-desktop\Scripts\python.exe'
    if (-not $SkipInstall) {
        & $ledgerPython -m pip install -r requirements-desktop-lock.txt
        if ($LASTEXITCODE) { throw 'Python dependency installation failed.' }
        npm ci --prefix frontend
        if ($LASTEXITCODE) { throw 'Frontend dependency installation failed.' }
    }
    if (-not $SkipBuild) {
        npm run build --prefix frontend
        if ($LASTEXITCODE) { throw 'Frontend build failed.' }
    }
    & $ledgerPython desktop.py
    if ($LASTEXITCODE) { throw 'Ledger Atlas failed to start.' }
} finally {
    Pop-Location
}
