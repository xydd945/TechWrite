# TechWriter local code signing.
# Creates a self-signed code-signing certificate once, trusts it for the current
# user, then signs the built executable(s). A CA-issued certificate is still
# required to avoid SmartScreen warnings on other machines.

param(
    [string[]]$Targets = @()
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$signDir = Join-Path $root 'src-tauri\target\signing'
$pfxPath = Join-Path $signDir 'tech-writer-local.pfx'
$cerPath = Join-Path $signDir 'tech-writer-local.cer'
$passwordPath = Join-Path $signDir 'password.txt'
$subject = 'CN=TechWriter (Local)'

New-Item -ItemType Directory -Force -Path $signDir | Out-Null

function New-LocalSigningCertificate {
    $bytes = New-Object byte[] 24
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $password = [Convert]::ToBase64String($bytes)

    $rsa = [System.Security.Cryptography.RSA]::Create(3072)
    $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
        $subject,
        $rsa,
        [System.Security.Cryptography.HashAlgorithmName]::SHA256,
        [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
    )
    $request.CertificateExtensions.Add(
        [System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true)
    )
    $request.CertificateExtensions.Add(
        [System.Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new(
            [System.Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature, $true
        )
    )
    $oids = New-Object System.Security.Cryptography.OidCollection
    $oids.Add([System.Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3')) | Out-Null
    $request.CertificateExtensions.Add(
        [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids, $false)
    )

    $cert = $request.CreateSelfSigned(
        [DateTimeOffset]::Now.AddDays(-1),
        [DateTimeOffset]::Now.AddYears(5)
    )
    [IO.File]::WriteAllBytes($pfxPath, $cert.Export(
        [System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $password
    ))
    [IO.File]::WriteAllBytes($cerPath, $cert.Export(
        [System.Security.Cryptography.X509Certificates.X509ContentType]::Cert
    ))
    Set-Content -Path $passwordPath -Value $password -NoNewline -Encoding ASCII
    Write-Host "Created local signing certificate: $subject"
}

function Ensure-Trusted {
    $publicCert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($cerPath)
    foreach ($storeName in @('Root', 'TrustedPublisher')) {
        $store = New-Object System.Security.Cryptography.X509Certificates.X509Store($storeName, 'CurrentUser')
        $store.Open('ReadWrite')
        try {
            $existing = $store.Certificates | Where-Object { $_.Thumbprint -eq $publicCert.Thumbprint }
            if (-not $existing) {
                $store.Add($publicCert)
                Write-Host "Trusted certificate in CurrentUser\$storeName"
            }
        } finally {
            $store.Close()
        }
    }
}

function Find-SignTool {
    $candidates = @()
    $kits = 'C:\Program Files (x86)\Windows Kits\10\bin'
    if (Test-Path $kits) {
        $candidates = Get-ChildItem -Path $kits -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\' } |
            Sort-Object FullName -Descending
    }
    $fromPath = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($fromPath) { return $fromPath.Source }
    if ($candidates.Count -gt 0) { return $candidates[0].FullName }
    throw 'signtool.exe not found. Install the Windows SDK or add signtool to PATH.'
}

if (-not (Test-Path $pfxPath) -or -not (Test-Path $cerPath) -or -not (Test-Path $passwordPath)) {
    New-LocalSigningCertificate
}
Ensure-Trusted

$password = Get-Content -Path $passwordPath -Raw
$signtool = Find-SignTool

if (-not $Targets -or $Targets.Count -eq 0) {
    $Targets = @(
        (Join-Path $root 'src-tauri\target\debug\tech-writer.exe'),
        (Join-Path $root 'src-tauri\target\release\tech-writer.exe')
    )
}

$signed = 0
foreach ($target in $Targets) {
    if (-not (Test-Path $target)) { continue }
    Write-Host "Signing $target"
    & $signtool sign /fd SHA256 /f $pfxPath /p $password /td SHA256 /tr 'http://timestamp.digicert.com' $target | Out-Host
    if ($LASTEXITCODE -ne 0) {
        Write-Warning 'Timestamped signing failed; retrying without timestamp.'
        & $signtool sign /fd SHA256 /f $pfxPath /p $password $target | Out-Host
    }
    if ($LASTEXITCODE -ne 0) { throw "Signing failed: $target" }
    $status = Get-AuthenticodeSignature -FilePath $target
    Write-Host ("  {0}: {1}" -f $status.Status, $status.StatusMessage)
    $signed++
}

if ($signed -eq 0) { throw 'No executable found to sign.' }
Write-Host "Signed $signed executable(s)."
