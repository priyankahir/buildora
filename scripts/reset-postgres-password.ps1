<#
.SYNOPSIS
  Resets the password of the local PostgreSQL superuser ("postgres") when it is forgotten.

.DESCRIPTION
  Must be run as Administrator. Steps:
    1. Backs up pg_hba.conf (PostgreSQL's login rules file).
    2. Temporarily allows password-less login for "postgres" from THIS computer only
       (127.0.0.1 / ::1). Nothing on the network is opened.
    3. Restarts PostgreSQL, asks you for a new password (typed hidden, twice) and sets it.
    4. ALWAYS restores the original pg_hba.conf and restarts PostgreSQL again, even if a
       step fails, so the temporary rule never stays.

  Your databases and data are not touched. The new password is not saved anywhere.

.EXAMPLE
  Right-click PowerShell -> "Run as administrator", then:
  powershell -ExecutionPolicy Bypass -File "D:\VS PROGRAM\buildora\scripts\reset-postgres-password.ps1"
#>
param(
  [string]$ServiceName = 'postgresql-x64-16',
  [string]$PgRoot = 'C:\Program Files\PostgreSQL\16'
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  throw 'Please run this script in a PowerShell window opened with "Run as administrator".'
}

$hba = Join-Path $PgRoot 'data\pg_hba.conf'
$psql = Join-Path $PgRoot 'bin\psql.exe'
$pgIsReady = Join-Path $PgRoot 'bin\pg_isready.exe'
foreach ($p in @($hba, $psql, $pgIsReady)) {
  if (-not (Test-Path $p)) { throw "Not found: $p" }
}

function Read-NewPassword {
  while ($true) {
    $a = Read-Host -AsSecureString 'Choose a NEW password for user postgres (min 8 characters)'
    $b = Read-Host -AsSecureString 'Type the same password again'
    $pa = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($a))
    $pb = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($b))
    if ($pa -ne $pb) { Write-Host 'The two passwords did not match. Try again.' -ForegroundColor Yellow; continue }
    if ($pa.Length -lt 8) { Write-Host 'Too short. Use at least 8 characters.' -ForegroundColor Yellow; continue }
    return $pa
  }
}

function Restart-Postgres {
  Restart-Service -Name $ServiceName -Force
  for ($i = 0; $i -lt 30; $i++) {
    & $pgIsReady -h 127.0.0.1 -p 5432 -q
    if ($LASTEXITCODE -eq 0) { return }
    Start-Sleep -Seconds 1
  }
  throw 'PostgreSQL did not come back after restart.'
}

# Ask for the new password BEFORE changing anything.
$newPassword = Read-NewPassword

$backup = "$hba.buildora-backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $hba -Destination $backup
Write-Host "Backed up login rules to: $backup"

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
try {
  # Temporary rules: only the postgres user, only from this machine, nothing else.
  $temporary = @(
    '# TEMPORARY rules written by scripts/reset-postgres-password.ps1 - restored automatically',
    'host    all    postgres    127.0.0.1/32    trust',
    'host    all    postgres    ::1/128         trust',
    ''
  ) -join "`n"
  [System.IO.File]::WriteAllText($hba, $temporary, $utf8NoBom)
  Write-Host 'Restarting PostgreSQL with temporary rules...'
  Restart-Postgres

  $escaped = $newPassword.Replace("'", "''")
  # SQL is sent on standard input so the password never appears in a command line.
  # Force UTF-8 (no BOM) so non-ASCII password characters survive the pipe.
  $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
  $env:PGCLIENTENCODING = 'UTF8'
  "ALTER USER postgres WITH PASSWORD '$escaped';" |
    & $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -X -q -v ON_ERROR_STOP=1
  if ($LASTEXITCODE -ne 0) { throw "Setting the password failed (psql exit code $LASTEXITCODE)." }
  Write-Host 'New password set.' -ForegroundColor Green
}
finally {
  Copy-Item -LiteralPath $backup -Destination $hba -Force
  Write-Host 'Restored the original login rules. Restarting PostgreSQL...'
  Restart-Postgres
  $newPassword = $null
}

Write-Host ''
Write-Host 'Done. Now run the Buildora database setup and use the NEW password:' -ForegroundColor Green
Write-Host '  cd "D:\VS PROGRAM\buildora"'
Write-Host '  powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1'
