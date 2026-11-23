$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$mysqlEnvFile = Join-Path $root '.env.mysql.local'
$beEnvFile = Join-Path $root '.env'
$composeFile = Join-Path $root 'compose.local.yaml'
$utf8 = [Text.UTF8Encoding]::new($false)

if (-not (Test-Path -LiteralPath $mysqlEnvFile)) {
    Write-Output '.env.mysql.local이 없습니다. 먼저 ./scripts/setup-local-mysql.ps1 을 실행하세요.'
    exit 1
}

function Read-EnvFile([string]$path) {
    $values = @{}
    if (Test-Path -LiteralPath $path) {
        foreach ($line in [IO.File]::ReadAllLines($path, $utf8)) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
                $values[$Matches[1]] = $Matches[2].Trim()
            }
        }
    }
    return $values
}

# Appends only keys that are missing (or empty) and never rewrites existing lines.
function Add-EnvValues([string]$path, [string]$header, [Collections.Specialized.OrderedDictionary]$pairs) {
    $current = Read-EnvFile $path
    $lines = New-Object Collections.Generic.List[string]
    $replaceEmpty = New-Object Collections.Generic.List[string]
    foreach ($key in $pairs.Keys) {
        if (-not $current.ContainsKey($key)) {
            $lines.Add("$key=$($pairs[$key])")
        } elseif ($current[$key] -eq '') {
            $replaceEmpty.Add($key)
        }
    }
    $text = ''
    if (Test-Path -LiteralPath $path) { $text = [IO.File]::ReadAllText($path, $utf8) }
    # Keep the file's own line ending style (CRLF or LF) for anything we add.
    $nl = if ($text.Contains("`r`n")) { "`r`n" } elseif ($text.Contains("`n")) { "`n" } else { [Environment]::NewLine }
    foreach ($key in $replaceEmpty) {
        # Fill keys copied from an example file with an empty value. Only spaces
        # and tabs are matched, so the line's own ending and following lines stay.
        $text = [regex]::Replace($text, "(?m)^([ \t]*$key[ \t]*=)[ \t]*(?=\r?$)", { param($m) $m.Groups[1].Value + $pairs[$key] })
    }
    if ($lines.Count -gt 0) {
        if ($text.Length -gt 0 -and -not $text.EndsWith("`n")) { $text += $nl }
        if ($header) { $text += $header + $nl }
        $text += ($lines -join $nl) + $nl
    }
    if ($lines.Count -gt 0 -or $replaceEmpty.Count -gt 0) {
        [IO.File]::WriteAllText($path, $text, $utf8)
    }
    return ($lines.Count + $replaceEmpty.Count)
}

function New-Password {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

# 1. Account passwords live in .env.mysql.local; reuse existing values.
$mysqlEnv = Read-EnvFile $mysqlEnvFile
$generated = [ordered]@{}
foreach ($key in 'LOCAL_MYSQL_APP_PASSWORD', 'LOCAL_MYSQL_MIGRATOR_PASSWORD') {
    if (-not $mysqlEnv[$key]) { $generated[$key] = New-Password }
}
if ($generated.Count -gt 0) {
    [void](Add-EnvValues $mysqlEnvFile '' $generated)
    $mysqlEnv = Read-EnvFile $mysqlEnvFile
    Write-Output ".env.mysql.local에 앱 DB 계정 비밀번호 $($generated.Count)개를 생성해 저장했습니다."
} else {
    Write-Output '.env.mysql.local의 기존 앱 DB 계정 비밀번호를 재사용합니다.'
}
$generated = $null
$port = if ($mysqlEnv['LOCAL_MYSQL_PORT']) { $mysqlEnv['LOCAL_MYSQL_PORT'] } else { '3307' }
foreach ($key in 'LOCAL_MYSQL_APP_PASSWORD', 'LOCAL_MYSQL_MIGRATOR_PASSWORD') {
    if ($mysqlEnv[$key] -notmatch '^[0-9A-Za-z]{16,}$') {
        Write-Output "$key 값은 영문·숫자 16자 이상이어야 합니다. .env.mysql.local을 확인하세요."
        exit 1
    }
}

# 2. Create the app DB and accounts inside the running container as root.
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Output 'docker 명령을 찾을 수 없습니다. Docker Desktop을 설치·실행한 뒤 다시 시도하세요.'
    exit 1
}
$composeArgs = @('compose', '--env-file', $mysqlEnvFile, '-f', $composeFile)
$running = & docker @composeArgs ps --status running -q mysql
if ($LASTEXITCODE -ne 0 -or -not $running) {
    Write-Output 'MySQL 컨테이너가 실행 중이 아닙니다. 먼저 pnpm db:up 을 실행하세요.'
    exit 1
}

# Passwords reach the container as environment variables and mysql reads SQL from
# stdin, so they never appear on a command line. Values are validated alphanumeric.
$sqlScript = @'
set -eu
printf "%s\n" \
  "CREATE DATABASE IF NOT EXISTS jobdam DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" \
  "CREATE USER IF NOT EXISTS 'jobdam_app'@'%' IDENTIFIED BY '${JOBDAM_APP_PASSWORD}';" \
  "ALTER USER 'jobdam_app'@'%' IDENTIFIED BY '${JOBDAM_APP_PASSWORD}';" \
  "GRANT SELECT, INSERT, UPDATE, DELETE ON jobdam.* TO 'jobdam_app'@'%';" \
  "CREATE USER IF NOT EXISTS 'jobdam_migrator'@'%' IDENTIFIED BY '${JOBDAM_MIGRATOR_PASSWORD}';" \
  "ALTER USER 'jobdam_migrator'@'%' IDENTIFIED BY '${JOBDAM_MIGRATOR_PASSWORD}';" \
  "GRANT ALL PRIVILEGES ON jobdam.* TO 'jobdam_migrator'@'%';" \
  | MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=SOCKET -u root
'@ -replace "`r", ''

$env:JOBDAM_APP_PASSWORD = $mysqlEnv['LOCAL_MYSQL_APP_PASSWORD']
$env:JOBDAM_MIGRATOR_PASSWORD = $mysqlEnv['LOCAL_MYSQL_MIGRATOR_PASSWORD']
try {
    # Windows PowerShell 5 mangles embedded quotes in native arguments, so the
    # script travels base64-encoded (it contains no secrets, only variable names).
    $encoded = [Convert]::ToBase64String($utf8.GetBytes($sqlScript))
    & docker @composeArgs exec -T -e JOBDAM_APP_PASSWORD -e JOBDAM_MIGRATOR_PASSWORD mysql sh -c "echo $encoded | base64 -d | sh"
    if ($LASTEXITCODE -ne 0) {
        Write-Output 'jobdam DB·계정 생성에 실패했습니다.'
        exit 1
    }
} finally {
    Remove-Item Env:JOBDAM_APP_PASSWORD, Env:JOBDAM_MIGRATOR_PASSWORD -ErrorAction SilentlyContinue
}
Write-Output 'jobdam DB와 jobdam_app(읽기·쓰기), jobdam_migrator(DDL) 계정을 준비했습니다.'

# 3. Add missing DB variables to the BE .env without touching other settings.
$beValues = [ordered]@{
    DB_HOST               = '127.0.0.1'
    DB_PORT               = $port
    DB_NAME               = 'jobdam'
    DB_USER               = 'jobdam_app'
    DB_PASSWORD           = $mysqlEnv['LOCAL_MYSQL_APP_PASSWORD']
    DB_MIGRATION_USER     = 'jobdam_migrator'
    DB_MIGRATION_PASSWORD = $mysqlEnv['LOCAL_MYSQL_MIGRATOR_PASSWORD']
}
$added = Add-EnvValues $beEnvFile '# Local MySQL (scripts/setup-local-db.ps1)' $beValues
$mysqlEnv = $null
$beValues = $null
if ($added -gt 0) {
    Write-Output ".env에 DB 변수 $($added)개를 추가했습니다. 기존 값은 그대로 두었습니다."
} else {
    Write-Output '.env에 DB 변수가 이미 있습니다. 변경하지 않았습니다.'
}
