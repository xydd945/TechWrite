# Verification only. The certificate identifier is public. This command
# never loads a PFX, requests access to a signing key or changes Windows trust.
param(
  [Parameter(Mandatory)][string[]]$Path,
  [Parameter(Mandatory)][ValidatePattern('^[A-Fa-f0-9]{40}$')][string]$PublisherThumbprint
)
$ErrorActionPreference='Stop'
foreach ($file in $Path) {
  $item=Get-Item -LiteralPath $file -ErrorAction Stop
  if($item.PSIsContainer -or $item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
    throw 'Select a regular executable file'
  }
  $signature=Get-AuthenticodeSignature -LiteralPath $item.FullName
  if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate) {
    throw "No trusted Authenticode signature on $($item.Name) ($($signature.Status))"
  }
  if ($signature.SignerCertificate.Thumbprint -ne $PublisherThumbprint) {
    throw "Unexpected signer for $($item.Name)"
  }
  Write-Output "Verified publisher and Authenticode signature on $($item.Name)"
}
