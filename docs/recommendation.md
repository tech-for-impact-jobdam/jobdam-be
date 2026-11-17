# BE에서 recommendation 호출하기

`RecommendationClient.health()`가 recommendation의 고정 `/health` 경로를 호출합니다. 주소나 키는 요청자가 지정할 수 없습니다. 현재는 연결 확인만 제공하며 추천 로직·DB·ORM은 포함하지 않습니다.

| 환경 | RECOMMENDATION_BASE_URL | RECOMMENDATION_API_KEY |
|---|---|---|
| 로컬 BE → 공용 Dev | `https://jobdam-api-dev.duckdns.org/recommendation` | Nginx API 키 |
| EC2 BE → 내부 recommendation | `http://recommendation:8000` | 설정하지 않음 |
| 로컬 BE → 로컬 recommendation | `http://localhost:8000` | 빈 값 또는 미설정 |

키에 값이 있으면 `NODE_ENV`와 관계없이 `X-Dev-Api-Key`에 넣습니다. HTTPS와 64자리 소문자 16진수 키만 허용합니다. 들어온 FE 요청의 헤더를 자동 전달하지 않습니다. 타임아웃은 5초이고 리다이렉트는 거부합니다. 연결 실패·설정 오류·잘못된 응답은 비밀값이나 내부 주소를 포함하지 않는 503으로 반환합니다.

## 로컬 설정 (Windows)

AWS Parameter Store 읽기 권한이 있다면 다음 명령이 `.env`의 recommendation 항목만 설정하고 기존 다른 변수는 보존합니다.

```powershell
./scripts/setup-local-recommendation.ps1
pnpm start:dev
```

권한이 없다면 `.env.example`을 참고해 기존 `.env`에 두 변수를 추가하고 전달받은 키를 넣습니다. 기존 `.env`를 덮어쓰지 않습니다. 키 파일은 Git에서 제외되며 Docker 이미지에도 들어가지 않습니다.

로컬 production 실행도 동일한 `.env`를 사용합니다.

```powershell
pnpm build
pnpm start:prod
```

다른 터미널에서 확인합니다.

```powershell
Invoke-RestMethod http://localhost:4000/api/health/recommendation
```

정상이면 `{"status":"ok","service":"jobdam-be","recommendation":"ok"}`가 반환됩니다. 이 요청은 로컬 BE가 공개 Nginx에 키를 넣어 보내고, Nginx가 recommendation에 전달합니다.

EC2에는 infra Compose가 내부 주소만 주입합니다. 외부에서 Dev BE의 `/api/health/recommendation`을 직접 호출할 때는 Nginx API 키가 필요하지만, 그 BE에서 recommendation으로 가는 내부 요청에는 키가 필요 없습니다. `/api/health`는 기존처럼 BE 자체 상태만 확인합니다.
