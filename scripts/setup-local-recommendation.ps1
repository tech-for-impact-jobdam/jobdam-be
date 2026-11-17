param([string]$Profile = 'jobdam')
$ErrorActionPreference = 'Stop'
$repoDirectory = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $repoDirectory '.env'

$apiKey = (& aws ssm get-parameter --profile $Profile --region ap-southeast-2 `
    --name /jobdam/dev/nginx/api-key --with-decryption --query Parameter.Value --output text)
if ($LASTEXITCODE -ne 0 -or $apiKey -cnotmatch '^[0-9a-f]{64}$') {
    throw 'API 키를 읽지 못했습니다. AWS 로그인과 Parameter 읽기 권한을 확인하세요.'
}
$lines = if (Test-Path -LiteralPath $envFile) { [IO.File]::ReadAllLines($envFile) } else { @() }
$lines = @($lines | Where-Object { $_ -notmatch '^\s*(?:export\s+)?(?:RECOMMENDATION_BASE_URL|RECOMMENDATION_API_KEY)\s*=' })
$lines += 'RECOMMENDATION_BASE_URL=https://jobdam-api-dev.duckdns.org/recommendation'
$lines += "RECOMMENDATION_API_KEY=$apiKey"
[IO.File]::WriteAllLines($envFile, $lines, [Text.UTF8Encoding]::new($false))
$apiKey = $null
Write-Output '.env recommendation 설정 완료. 기존 다른 변수는 보존했고 API 키는 출력하지 않았습니다.'
