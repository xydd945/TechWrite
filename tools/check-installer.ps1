# Both the preview and the old installer have the product version of the app.
# Verify the launcher identity too, including when resuming a release.
param(
  [Parameter(Mandatory)][string]$Path,
  [Parameter(Mandatory)][string]$Version
)
$ErrorActionPreference = 'Stop'
$info = (Get-Item -LiteralPath $Path).VersionInfo
if ($info.InternalName -ne 'DigWriter.CardSetup' -or $info.FileVersion -ne $Version) {
  throw "Expected DigWriter card installer $Version at $Path. Rebuild with tools\build-inno.ps1."
}
