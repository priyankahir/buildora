<#
.SYNOPSIS
  Prepares the local PostgreSQL (native Windows install) for Buildora development.

.DESCRIPTION
  1. Creates backend/.env and backend/.env.test with random role passwords (only if missing).
  2. Creates the roles buildora_owner, buildora_app, buildora_system and the databases
     buildora_dev and buildora_test, using docker/postgres/init/01-roles-and-databases.sql.

  psql asks for the PostgreSQL superuser ("postgres") password. That password is never
  stored anywhere by this script. Safe to run more than once.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1
#>
param(
  [string]$PsqlPath = 'C:\Program Files\PostgreSQL\16\bin\psql.exe',
  [string]$SuperUser = 'postgres',
  [string]$DbHost = 'localhost',
  [int]$Port = 5432
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envDev = Join-Path $root 'backend\.env'
$envTest = Join-Path $root 'backend\.env.test'
$sqlFile = Join-Path $root 'docker\postgres\init\01-roles-and-databases.sql'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path $PsqlPath)) {
  $cmd = Get-Command psql -ErrorAction SilentlyContinue
  if ($null -eq $cmd) { throw "psql not found. Pass -PsqlPath 'C:\path\to\psql.exe'." }
  $PsqlPath = $cmd.Source
}

function New-Secret {
  $bytes = New-Object byte[] 24
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

# 32 random bytes as 64 hex characters (AES-256 key).
function New-HexKey {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function Get-RolePassword([string]$content, [string]$role) {
  $m = [regex]::Match($content, "postgresql://${role}:([^@\s]+)@")
  if (-not $m.Success) { throw "Could not find the $role password in backend/.env" }
  return [System.Uri]::UnescapeDataString($m.Groups[1].Value)
}

function New-EnvContent([string]$nodeEnv, [string]$database, [hashtable]$pw, [string]$logLevel, [string]$pretty) {
  $base = "postgresql://{0}:{1}@${DbHost}:${Port}/$database"
  return @(
    "NODE_ENV=$nodeEnv",
    'PORT=4000',
    "LOG_LEVEL=$logLevel",
    "LOG_PRETTY=$pretty",
    'TRUST_PROXY=0',
    ('DATABASE_URL=' + ($base -f 'buildora_app', $pw.app)),
    'DATABASE_POOL_MAX=10',
    ('MIGRATION_DATABASE_URL=' + ($base -f 'buildora_owner', $pw.owner)),
    ('SYSTEM_DATABASE_URL=' + ($base -f 'buildora_system', $pw.system)),
    'APP_ORIGIN=http://localhost:3000',
    ('JWT_ACCESS_SECRET=' + (New-Secret) + (New-Secret)),
    ('MFA_ENCRYPTION_KEY=' + (New-HexKey)),
    $(if ($nodeEnv -eq 'test') { 'COOKIE_SECURE=false' } else { 'COOKIE_SECURE=true' }),
    $(if ($nodeEnv -eq 'test') { 'EMAIL_TRANSPORT=memory' } else { 'EMAIL_TRANSPORT=file' }),
    '# REDIS_URL=redis://localhost:6379  (enable after installing Memurai)',
    ''
  ) -join "`n"
}

# 1. Environment files -----------------------------------------------------------
if (Test-Path $envDev) {
  Write-Host 'backend/.env exists - reusing its passwords.'
  $content = [System.IO.File]::ReadAllText($envDev)
  $pw = @{
    owner  = Get-RolePassword $content 'buildora_owner'
    app    = Get-RolePassword $content 'buildora_app'
    system = Get-RolePassword $content 'buildora_system'
  }
} else {
  $pw = @{ owner = New-Secret; app = New-Secret; system = New-Secret }
  [System.IO.File]::WriteAllText($envDev, (New-EnvContent 'development' 'buildora_dev' $pw 'info' 'true'), $utf8NoBom)
  Write-Host 'Created backend/.env with new random passwords.'
}

if (-not (Test-Path $envTest)) {
  [System.IO.File]::WriteAllText($envTest, (New-EnvContent 'test' 'buildora_test' $pw 'silent' 'false'), $utf8NoBom)
  Write-Host 'Created backend/.env.test.'
}

# 2. Roles and databases ---------------------------------------------------------
Write-Host ''
Write-Host "Connecting to PostgreSQL at ${DbHost}:${Port} as '$SuperUser'."
Write-Host 'Enter the PostgreSQL superuser password when asked (it is not saved).'
& $PsqlPath -h $DbHost -p $Port -U $SuperUser -d postgres -X -q `
  -v "owner_password=$($pw.owner)" `
  -v "app_password=$($pw.app)" `
  -v "system_password=$($pw.system)" `
  -f $sqlFile
if ($LASTEXITCODE -ne 0) { throw "psql failed with exit code $LASTEXITCODE" }

Write-Host ''
Write-Host 'Done. Roles buildora_owner / buildora_app / buildora_system and databases'
Write-Host 'buildora_dev / buildora_test are ready. Next: yarn dev'
