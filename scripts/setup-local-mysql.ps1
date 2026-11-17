param([ValidateRange(1024, 65535)][int]$Port = 3307)
$ErrorActionPreference = 'Stop'
$envFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env.mysql.local'
if (Test-Path -LiteralPath $envFile) {
    Write-Output '.env.mysql.local이 이미 있습니다. 기존 비밀번호와 설정을 유지합니다.'
    exit 0
}
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $rng.GetBytes($bytes)
} finally {
    $rng.Dispose()
}
$password = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
$content = @(
    '# Local MySQL only. Do not commit or reuse for shared Dev.'
    "LOCAL_MYSQL_PORT=$Port"
    "LOCAL_MYSQL_ROOT_PASSWORD=$password"
)
[IO.File]::WriteAllLines($envFile, $content, [Text.UTF8Encoding]::new($false))
$password = $null
Write-Output '.env.mysql.local 생성 완료. 로컬 전용 비밀번호는 파일에만 저장했습니다.'
