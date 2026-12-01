# DB 결정 기록

jobdam-be의 DB 도구·계정·마이그레이션 규칙을 정리한다. 로컬 실행 방법은 [로컬 DB 안내](local-mysql.md)를 본다.

## 1. 도구

| 항목 | 결정 |
|---|---|
| DB | MySQL 8.0.46, InnoDB, utf8mb4 / `utf8mb4_unicode_ci` (공용 Dev와 같은 설정) |
| ORM | [Drizzle ORM](https://orm.drizzle.team) + `mysql2` 드라이버 |
| 마이그레이션 | `drizzle-kit generate`로 SQL 생성 → 검토 → `src/db/migrate.ts`(drizzle-orm migrator)로 적용 |

선택 이유

- 스키마를 TypeScript(`src/db/schema.ts`)로 정의하고 쿼리 결과 타입을 그대로 얻는다. 별도 코드 생성 단계나 런타임 엔진이 없다.
- SQL에 가까운 API라 기존 SQL 명세(인덱스·FK·CHECK 이름, 생성 컬럼)를 그대로 옮길 수 있다.
- 마이그레이션이 평범한 SQL 파일이라 리뷰가 쉽고, 필요하면 직접 수정·작성할 수 있다(`generate --custom`).
- ESM·NestJS 12와 별도 어댑터 없이 쓸 수 있다. NestJS에는 `DatabaseModule`이 `DRIZZLE` 토큰으로 인스턴스를 제공한다.

알려진 제약

- Drizzle은 테이블·컬럼 COMMENT를 표현하지 못한다. 원본 명세의 COMMENT는 `schema.ts`의 TS 주석으로 옮겼고 DB에는 남지 않는다.
- drizzle-orm의 `datetime`에는 `.onUpdateNow()`가 없어서 `schema.ts`의 `updatedAt()` 헬퍼가 drizzle-kit이 읽는 `hasOnUpdateNow` 표시를 직접 붙인다. drizzle 버전을 올릴 때 생성되는 SQL에 `ON UPDATE CURRENT_TIMESTAMP`가 그대로 있는지 확인한다.

## 2. DB와 계정

| 이름 | 권한 | 용도 |
|---|---|---|
| DB `jobdam` | `DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci` | 앱 데이터 |
| `jobdam_app` | `jobdam.*`에 `SELECT, INSERT, UPDATE, DELETE` | BE 런타임. 테이블 구조를 바꿀 수 없다 |
| `jobdam_migrator` | `jobdam.*`에 `ALL PRIVILEGES` (DDL 포함) | 마이그레이션 스크립트에서만 사용 |

런타임 계정과 마이그레이션 계정을 나눠 앱 코드의 실수나 SQL 주입이 스키마 변경·삭제로 이어지지 않게 한다. Dev에서도 같은 구조를 쓸 수 있도록 로컬부터 나눴다. 로컬 계정은 `scripts/setup-local-db.ps1`이, Dev 계정은 infra 레포의 1회성 bootstrap 스크립트가 만든다(7절).

## 3. 연결 변수

`DATABASE_URL` 대신 개별 변수를 쓴다. Dev Compose가 이미 `DB_HOST`, `DB_PORT`를 주입하고 있고, 비밀번호만 따로 비밀 저장소에서 넣기 쉽기 때문이다.

| 변수 | 읽는 곳 | 로컬 값 | Dev 값 |
|---|---|---|---|
| `DB_HOST` | 앱, 마이그레이션 | `127.0.0.1` | `db` |
| `DB_PORT` | 앱, 마이그레이션 | `3307` | `3306` |
| `DB_NAME` | 앱, 마이그레이션 | `jobdam` | `jobdam` |
| `DB_USER` | 앱만 | `jobdam_app` | `jobdam_app` (backend) |
| `DB_PASSWORD` / `DB_PASSWORD_FILE` | 앱만 | `DB_PASSWORD` (`.env.mysql.local` 값) | `DB_PASSWORD_FILE=/run/secrets/mysql_app_password` |
| `DB_MIGRATION_USER` | 마이그레이션만 | `jobdam_migrator` | `jobdam_migrator` (`migrate` 서비스만) |
| `DB_MIGRATION_PASSWORD` / `DB_MIGRATION_PASSWORD_FILE` | 마이그레이션만 | `DB_MIGRATION_PASSWORD` | `DB_MIGRATION_PASSWORD_FILE=/run/secrets/mysql_migrator_password` |

- 앱(`src/db/database.config.ts`)은 `DB_MIGRATION_*`를 읽지 않는다.
- **비밀번호 파일**: `<이름>_FILE`이 있으면 그 파일 내용(끝 개행 제거)을 비밀번호로 쓰고, 없으면 `<이름>`을 쓴다. 둘 다 있으면 파일이 우선한다. Dev Compose secret(`/run/secrets/...`)을 그대로 넣기 위한 방식이며 로컬은 기존처럼 `.env` 값을 쓴다.
  - 앱: `DB_PASSWORD_FILE`을 읽지 못하면 DB 설정이 없는 것으로 보고 그대로 뜬다. `/api/health/db`만 503이다. 파일 경로나 오류는 로그·응답에 남기지 않는다.
  - 마이그레이션: `DB_MIGRATION_PASSWORD_FILE`을 읽지 못하면 실패(종료 코드 1)한다.
- `DB_HOST`, `DB_NAME`, `DB_USER` 중 하나라도 없으면 앱은 그대로 뜨고 `GET /api/health/db`만 503을 반환한다. 이때 모든 쿼리는 접속을 시도하지 않고 `Database is not configured` 오류로 실패한다(드라이버 기본값인 `localhost:3306`으로 붙지 않는다). 부팅 중에는 DB에 쿼리하지 않는다.
- DB 변수는 부팅 때 한 번 읽는다. 값을 바꾸면 앱을 다시 시작한다.
- 종료 신호(SIGTERM·SIGINT, 예: `docker stop`)를 받으면 pool을 닫고 정상 종료한다(`app.enableShutdownHooks()`).
- `drizzle.config.ts`(`db:generate`, `db:studio`, 보조 `db:migrate:kit`)는 `.env`가 있으면 읽는다. 이미 설정된 환경변수가 우선한다. `_FILE` 변수는 읽지 않는다.
- 앱은 DATETIME을 UTC로 읽고 쓴다(`timezone: 'Z'`). MySQL 컨테이너의 시계(UTC)로 채워지는 `CURRENT_TIMESTAMP`와 맞추기 위해서다.

## 4. 마이그레이션 규칙

```powershell
# 1) src/db/schema.ts 수정
pnpm db:generate --name <설명>   # drizzle/NNNN_<설명>.sql 생성
# 2) 생성된 SQL을 직접 읽고 검토 (의도하지 않은 DROP·이름 변경이 없는지)
pnpm db:migrate                  # 빌드 후 jobdam_migrator로 적용
```

`pnpm db:migrate`는 `nest build && node --env-file-if-exists=.env dist/db/migrate.js`다. Dev는 같은 BE 이미지에서 `node dist/db/migrate.js`를 실행하므로 **로컬과 Dev가 같은 코드로 마이그레이션한다.** 이미지에는 `/app/drizzle`이 들어 있고, 스크립트는 실행 위치와 관계없이 자기 위치 기준 `../../drizzle`을 읽는다.

| 결과 | 출력 | 종료 코드 |
|---|---|---|
| 새 파일 적용 | `Migrations applied: N` | 0 |
| 이미 최신 | `Migrations applied: 0` | 0 |
| 설정 누락, 비밀번호 파일 없음, 접속·인증 실패, SQL 오류 | `Migration failed: <코드: 요약>` | 1 |
| 120초 초과 | `Migration failed: timed out after 120s ...` | 1 |

- 단일 연결(`connectTimeout` 5초)로 실행하고 끝나면 연결을 닫는다. 오류 출력에는 비밀번호·접속 문자열을 넣지 않는다.
- 접속한 뒤 실패하면 "일부 적용됐을 수 있음"을 함께 출력한다(아래 DDL 자동 커밋).
- `drizzle-kit migrate`는 `pnpm db:migrate:kit`으로 남겨 두지만 기본 경로가 아니다.

- **`drizzle-kit push`나 자동 스키마 동기화는 쓰지 않는다.** `db:push` 스크립트도 두지 않는다. 모든 변경은 마이그레이션 파일로 남긴다.
- **한 번 공유(push)된 마이그레이션 파일은 수정·삭제하지 않는다.** 잘못된 부분은 새 마이그레이션으로 보정한다. 공유 전 로컬 파일은 검토하면서 고쳐도 된다(예: `0000_init.sql`은 FK보다 인덱스를 먼저 만들도록 순서를 조정했다).
- `drizzle/meta/`의 스냅샷·저널도 함께 커밋한다. 다음 `generate`가 이 기록과 비교한다.
- 열 삭제·이름 변경은 한 번에 하지 않는다. **추가 → 데이터 이관 → 코드 전환 → 삭제** 순서로 여러 마이그레이션·배포에 나눠, 배포 중인 이전 버전 앱이 깨지지 않게 한다.
- 데이터를 바꾸는 SQL이 필요하면 `pnpm db:generate --custom --name <설명>`으로 빈 파일을 만들고 문장 사이에 `--> statement-breakpoint`를 넣는다.
- MySQL은 DDL마다 자동 커밋하므로 마이그레이션 도중 실패하면 일부만 적용될 수 있다. 실패하면 상태를 확인한 뒤 보정 마이그레이션을 만든다. 로컬은 `jobdam` DB를 지우고 처음부터 다시 적용해도 된다.
- 적용 기록은 `jobdam.__drizzle_migrations` 테이블에 남는다. 이미 적용된 파일은 다시 실행하지 않는다.

## 5. 기준 데이터와 seed

| 구분 | 위치 | 내용 |
|---|---|---|
| 기준 데이터 | 마이그레이션 (`drizzle/0001_reference_data.sql`, 이후 변경은 `0002`~) | 앱 동작에 필요한 고정 코드: 프로필 문항 23, 하위 항목 85, 보기 55, 근무지역 5 |
| 개발·테스트 seed | `src/db/seed-dev-accounts.ts` | 로그인용 계정 30개와 역할별 프로필·필수 동의 |

`JOBDAM_DEPLOY_ENV`가 `local` 또는 `dev`인 환경에서 마이그레이션은 새 SQL이 0건이어도 빠진 로그인용 계정을 채운다. 가입 미리보기 번호는 계정을 만들지 않는다. 공용 dev에서는 `migrate`와 `backend`에 `JOBDAM_DEPLOY_ENV=dev`를 전달하고, 요청 키를 검증하는 `backend`에만 `DEV_API_KEY_SHA256_FILE`을 연결한다.

기준 데이터를 바꾸거나 추가할 때도 새 마이그레이션으로 한다. 예: `0002`에서 통근 어려움 문항(`COMMUTE_CONSTRAINT`)을 내용 입력 없는 예/아니오 문항으로 바꿨다(예 = 비대면 근무만 가능). seed를 만들 때는 마이그레이션과 분리하고, 반복 실행해도 안전하게(이미 있으면 건너뜀) 작성하며, 실제 개인정보를 쓰지 않는다.

## 6. 결정과 남은 것

결정 (Dev 적용 계획, 7절)

- Dev 마이그레이션은 BE 배포(`deploy-be.sh`) 안에서 새 이미지 pull 직후, backend 교체 전에 일회성 `migrate` 서비스로 `jobdam_migrator`가 실행한다.
- 비밀번호 원본은 Parameter Store SecureString, EC2에는 사본 파일, 컨테이너에는 Compose secret 파일로 넣는다(`DB_PASSWORD_FILE`, `DB_MIGRATION_PASSWORD_FILE`).
- Dev 백업은 마이그레이션 직전 `mysqldump` 1회(최근 10개 보관). 복원은 수동 절차로만 한다.

아직 정하지 않은 것

- 정기 백업(cron)과 외부 저장(S3), 비밀번호 회전
- DB 변경(마이그레이션 PR) 검토 담당자

## 7. Dev 적용 시 할 일

infra 레포(`jobdam-infra`)에서 진행한다. 여기에는 BE 입장에서 알아야 할 내용만 요약한다. 자세한 절차는 infra `docs/dev-runtime.md`를 따른다.

**전제**: 이 BE 변경(`dist/db/migrate.js`, `/app/drizzle`, `_FILE` 지원)이 들어간 이미지가 main에 배포돼 있어야 한다. 이전 이미지에는 마이그레이션 스크립트가 없다.

| 항목 | 값 |
|---|---|
| DB | `jobdam` (`utf8mb4` / `utf8mb4_unicode_ci`) |
| 앱 계정 | `jobdam_app`@`%`: `jobdam.*`에 `SELECT, INSERT, UPDATE, DELETE` |
| 마이그레이션 계정 | `jobdam_migrator`@`%`: `jobdam.*`에 `ALL PRIVILEGES` |
| 비밀번호 원본 | Parameter Store SecureString `/jobdam/dev/mysql/app-password`, `/jobdam/dev/mysql/migrator-password` (64자리 hex) |
| EC2 사본 | `/opt/jobdam/secrets/mysql-app-password`, `/opt/jobdam/secrets/mysql-migrator-password` |

`@'%'`인 이유: `database` 네트워크는 외부와 분리된(`internal`) 네트워크이고 3306은 공개되지 않으며 컨테이너 IP가 고정이 아니다. root는 기존대로 `localhost` 전용이다.

어떤 값이 어느 컨테이너에 들어가는가

| 컨테이너 | 환경변수 | secret |
|---|---|---|
| `backend` (상시) | `DB_HOST=db`, `DB_PORT=3306`, `DB_NAME=jobdam`, `DB_USER=jobdam_app`, `DB_PASSWORD_FILE=/run/secrets/mysql_app_password` | `mysql_app_password` |
| `migrate` (일회성, `profiles: [migrate]`) | `DB_HOST`, `DB_PORT`, `DB_NAME=jobdam`, `DB_MIGRATION_USER=jobdam_migrator`, `DB_MIGRATION_PASSWORD_FILE=/run/secrets/mysql_migrator_password` | `mysql_migrator_password` |

마이그레이션 계정 정보는 `backend`에 넣지 않는다.

배포 순서 (`deploy-be.sh`)

1. 새 BE 이미지 pull
2. (앱 계정이 설정된 경우) root로 `mysqldump --single-transaction jobdam` → `/opt/jobdam/backups/`
3. `docker compose run --rm --no-deps migrate` → `node dist/db/migrate.js`
4. **마이그레이션이 실패(종료 코드 1)하면 backend를 교체하지 않고 배포를 중단한다.** 기존 backend가 계속 동작한다. 스키마가 일부 적용됐을 수 있으므로 백업 파일 경로를 확인하고 상태를 점검한다.
5. 성공하면 backend 교체 → `/api/health/db`가 200·`"db":"ok"`인지 확인

주의

- **이미지 롤백은 스키마를 되돌리지 않는다.** 이전 이미지로 돌아가도 이미 적용된 마이그레이션은 그대로다. 그래서 4절의 "추가 → 이관 → 전환 → 삭제" 순서를 지켜 이전 버전 앱이 새 스키마에서도 동작하게 한다.
- 실패 시 자동 복원은 하지 않는다. 필요하면 백업 파일로 수동 복원한다(`mysql jobdam < dump.sql`, 절차는 infra 문서).
- 앱 계정이 아직 주입되지 않은 동안 Dev `/api/health/db`는 503이 정상이다. 기존 `/api/health`와 배포 검사에는 영향이 없다.

확인

- `GET /api/health/db` → `{"status":"ok","service":"jobdam-be","db":"ok"}`
- `jobdam` 테이블 29개(28 + `__drizzle_migrations`), 기준 데이터 23/85/55/5
- 적용한 BE 커밋 SHA와 `__drizzle_migrations` 마지막 행을 배포 기록에 남긴다.

## 8. 스키마 변경 이력

| 마이그레이션 | 내용 |
|---|---|
| `0000_init` | 테이블 22개 (jobdam_schema.sql 기준) |
| `0001_reference_data` | 프로필 문항·하위 항목·보기·근무지역 기준 데이터 |
| `0002_assignment_status_and_profile_changes` | `job_assignment.status`를 6개(DRAFT, PENDING_APPROVAL, PROPOSED, ACCEPTED, REJECTED, CANCELED)로 확장, `proposed_at` NULL 허용 · `phone_verification`에 `role`(SENIOR/ORG_STAFF/BUSINESS), `auth_type`(LOGIN/SIGNUP) 추가 · `senior_profile.senior_selection`(선발 점수, INT, 기관 입력) 추가 · `business_profile.approval_status` 삭제 · `profile_field.is_initial` 삭제 · 통근 어려움 문항을 예/아니오로 변경 |
| `0007_assignment_reject_reason` | `job_assignment.reject_reason`을 거절 사유 코드(WORK_CONTENT, COMMUTE, SCHEDULE, PERFORMANCE, NO_LONGER_WILLING, OTHER, VARCHAR(30) + CHECK)로 변경 · 기타 사유 직접 입력용 `reject_reason_note`(VARCHAR(255)) 추가 · 기존 자유 입력 값은 `OTHER` + note로 이관 |
| `0010_assignment_response_deadline` | `job_assignment.response_deadline`(DATETIME)과 `(status, response_deadline)` 인덱스 추가 |
| `0011_matching_structure` | `recruitment`, `commute_estimate`, `matching_candidate`, `matching_run_senior`, `matching_run_job`, `matching_run_candidate` 추가 · `matching_run`에 `recruitment_id`, `operation`, `parent_run_id` 추가 · `matching_result`에 `matching_candidate_id`, `outcome` 추가 및 관련 CHECK/FK 반영 |

`0011_matching_structure`는 현재 코드와 개발 seed에 매칭 실행·결과 데이터 생성 경로가 없는 상태를 전제로 기존 `matching_run`·`matching_result` 행이 없는 DB에 적용한다. 기존 운영 DB에 해당 행이 있다면 모집·operation·outcome을 먼저 사업 데이터에 맞게 매핑한 뒤 migration을 적용한다.

일자리 남은 정원은 `capacity - occupied_count - 진행 중 배정 수`로 계산한다. 진행 중 배정은 `job_assignment.status`가 `PENDING_APPROVAL`, `PROPOSED`, `ACCEPTED`인 행이다(`src/db/enums.ts`의 `CAPACITY_HOLDING_ASSIGNMENT_STATUSES`). 시니어당 진행 중 배정 1건 제한(`active_senior_id`)도 같은 세 상태를 대상으로 한다.
