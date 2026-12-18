param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [switch]$RequireSigned
)

$ErrorActionPreference = "Stop"

$dir = Join-Path ([IO.Path]::GetTempPath()) ("stirling-nsis-" + [Guid]::NewGuid().ToString("N"))
Write-Host "Installing $Installer into $dir"
$install = Start-Process -FilePath $Installer -ArgumentList @("/S", "/D=$dir") -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "Installer exited $($install.ExitCode)" }

$uninstaller = Join-Path $dir "uninstall.exe"
try {
  if (-not (Test-Path -LiteralPath $uninstaller)) { throw "No uninstall.exe in $dir" }
  $binaries = @(Get-ChildItem -LiteralPath $dir -Recurse -File |
    Where-Object { $_.Extension -in @(".dll", ".exe") })
  if ($binaries.Count -lt 2) { throw "Expected the app and its uninstaller in $dir, found $($binaries.Count) binaries" }

  $unsigned = @()
  foreach ($file in $binaries) {
    $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
    if ($signature.Status -ne "Valid") { $unsigned += $file.FullName }
  }
  Write-Host "$($binaries.Count) binaries installed, $($unsigned.Count) without a valid signature"

  if ($RequireSigned -and $unsigned.Count -gt 0) {
    foreach ($file in $unsigned) { Write-Host "[ERROR] Not signed: $file" }
    throw "The installer ships unsigned binaries"
  }
} finally {
  if (Test-Path -LiteralPath $uninstaller) {
    $uninstall = Start-Process -FilePath $uninstaller -ArgumentList @("/S", "_?=$dir") -Wait -PassThru
    Write-Host "Uninstaller exited $($uninstall.ExitCode)"
  }
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
}
