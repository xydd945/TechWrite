# Build a standalone Windows exe for the TechWriter license issuer.
# Requires: Python 3.10+ with tkinter, and PyInstaller (pip install pyinstaller).

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$icon = Join-Path $root "assets\techwriter.ico"

Push-Location $root
try {
    python -c "import PyInstaller" 2>$null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "PyInstaller not found; installing into the current Python..." -ForegroundColor Yellow
        python -m pip install --user pyinstaller
    }

    python -m PyInstaller `
        --noconfirm `
        --clean `
        --onefile `
        --runtime-tmpdir "runtime" `
        --windowed `
        --name "TechWriter-License-Issuer" `
        --icon $icon `
        --add-data "$icon;assets" `
        --distpath (Join-Path $root "dist") `
        --workpath (Join-Path $root "build") `
        --specpath $root `
        (Join-Path $root "license_issuer_gui.pyw")

    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller failed with exit code $LASTEXITCODE"
    }

    Copy-Item (Join-Path $root "README.md") (Join-Path $root "dist\README.md") -Force
    $exe = Join-Path $root "dist\TechWriter-License-Issuer.exe"
    New-Item -ItemType Directory -Force -Path (Join-Path $root "dist\runtime") | Out-Null
    $size = [math]::Round((Get-Item $exe).Length / 1MB, 1)
    Write-Host "Built: $exe ($size MB)" -ForegroundColor Green
} finally {
    Pop-Location
}
