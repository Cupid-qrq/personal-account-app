param([switch]$SkipInstall, [switch]$Stage)
$ErrorActionPreference='Stop'
$ledgerRoot=Split-Path -Parent $PSScriptRoot
$ledgerTemp=Join-Path $ledgerRoot '.runtime\build-temp'
New-Item -ItemType Directory -Force -Path $ledgerTemp | Out-Null
$previousTemp=$env:TEMP
$previousTmp=$env:TMP
$env:TEMP=$ledgerTemp
$env:TMP=$ledgerTemp
Push-Location $ledgerRoot
try {
    $ledgerPython=Join-Path $ledgerRoot '.venv-desktop\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $ledgerPython)) { python -m venv .venv-desktop; if($LASTEXITCODE){throw 'Failed to create venv'} }
    if(-not $SkipInstall) {
        & $ledgerPython -m pip install -r requirements-desktop-lock.txt
        if($LASTEXITCODE){throw 'Desktop dependency installation failed'}
        npm ci --prefix frontend
        if($LASTEXITCODE){throw 'Frontend dependency installation failed'}
    }
    npm run build --prefix frontend
    if($LASTEXITCODE){throw 'Frontend build failed'}
    $distRoot = if ($Stage) { 'output/candidate' } else { 'release' }
    & $ledgerPython -m PyInstaller --noconfirm --distpath $distRoot --workpath output/build LedgerAtlas.spec
    if($LASTEXITCODE){throw 'Desktop packaging failed'}
    Write-Host "Desktop app: $ledgerRoot\$distRoot\LedgerAtlas\LedgerAtlas.exe"
} finally {
    Pop-Location
    $env:TEMP=$previousTemp
    $env:TMP=$previousTmp
}
