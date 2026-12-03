# BE에서 recommendation 호출하기

BE가 DB에서 매칭 대상·필수조건·경력 데이터를 조회한 뒤 recommendation의 `/matching/check`와 `/matching/optimize`를 호출합니다. recommendation은 계산만 담당하고, BE가 `matching_run`, `matching_candidate`, `matching_run_candidate`, `matching_result`에 실행 이력과 결과를 저장합니다. `GET /api/health/recommendation`은 별도로 연결 상태만 확인합니다.

| 환경 | RECOMMENDATION_BASE_URL | RECOMMENDATION_API_KEY |
|---|---|---|
| 로컬 BE → 공용 Dev | `https://jobdam-api-dev.duckdns.org/recommendation` | Nginx API 키 |
| EC2 BE → 내부 recommendation | `http://recommendation:8000` | 설정하지 않음 |
| 로컬 BE → 로컬 recommendation | `http://localhost:8000` | 빈 값 또는 미설정 |

## 매칭 실행 모드

`MATCHING_API_MODE`가 `db`일 때만 기관 매칭 API가 실제 DB 조회·recommendation 호출·결과 저장 흐름을 사용합니다. 미설정 또는 다른 값이면 기존 임시 목 응답을 반환하므로, FE 연결 전에는 목 응답을 유지할 수 있습니다.

실제 매칭 흐름은 다음과 같습니다.

1. BE가 선택된 시니어·일자리와 필수조건을 DB에서 읽습니다.
2. 주소·근무시간·근무요일을 기준으로 `commute_estimate` 캐시를 조회합니다.
3. 캐시가 없으면 Kakao 주소 검색 후 시니어가 허용한 대중교통·자동차 길찾기를 호출하고, 가장 짧은 성공 경로를 정규화해 저장합니다.
4. BE가 통근 결과를 포함한 요청을 recommendation에 전달합니다.
5. recommendation이 필수조건 검사 또는 용량을 고려한 최적 배치를 수행합니다.
6. BE가 후보·결과를 현재 `matching_run`에 귀속해 저장하고 API 응답을 반환합니다.

## 통근 환경변수

| 변수 | 용도 |
|---|---|
| `KAKAO_REST_API_KEY` | Kakao Local/Routing REST API 인증 키 |
| `KAKAO_MOBILITY_REST_API_KEY` | Kakao Mobility 자동차 길찾기 REST API 인증 키 |
| `COMMUTE_CACHE_HASH_SALT` | 주소를 캐시 키로 만들 때 사용하는 서버 전용 salt |
| `COMMUTE_CACHE_TTL_SECONDS` | 통근 결과 캐시 유효시간. 기본 86400초 |
| `COMMUTE_PROVIDER_VERSION` | 결과 재사용 기준에 포함되는 제공자 버전. 기본 `kakao-rest-v1` |
| `COMMUTE_MOBILITY_PROVIDER_VERSION` | 자동차 결과 재사용 기준에 포함되는 제공자 버전. 기본 `kakao-mobility-v1` |

Kakao 원문 응답이나 주소 자체는 DB에 저장하지 않고, 좌표·경로 응답은 BE 메모리 또는 `commute_estimate`의 정규화된 필드로만 사용합니다. 실제 운영에서는 Kakao 키와 salt를 배포 환경의 secret으로 주입합니다.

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
