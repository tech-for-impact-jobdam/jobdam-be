# DB 결정 기록

jobdam-be의 DB 도구·계정·마이그레이션 규칙을 정리한다. 로컬 실행 방법은 [로컬 DB 안내](local-mysql.md)를 본다.

## 1. 도구

| 항목 | 결정 |
|---|---|
| DB | MySQL 8.0.46, InnoDB, utf8mb4 / `utf8mb4_unicode_ci` (공용 Dev와 같은 설정) |
| ORM | [Drizzle ORM](https://orm.drizzle.team) + `mysql2` 드라이버 |
| 마이그레이션 | `drizzle-kit` (`generate` → 검토 → `migrate`) |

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
| `jobdam_migrator` | `jobdam.*`에 `ALL PRIVILEGES` (DDL 포함) | 마이그레이션 명령에서만 사용 |

런타임 계정과 마이그레이션 계정을 나눠 앱 코드의 실수나 SQL 주입이 스키마 변경·삭제로 이어지지 않게 한다. Dev에서도 같은 구조를 쓸 수 있도록 로컬부터 나눴다. 로컬 계정은 `scripts/setup-local-db.ps1`이 만든다.

## 3. 연결 변수

`DATABASE_URL` 대신 개별 변수를 쓴다. Dev Compose가 이미 `DB_HOST`, `DB_PORT`를 주입하고 있고, 비밀번호만 따로 비밀 저장소에서 넣기 쉽기 때문이다.

| 변수 | 읽는 곳 | 로컬 값 | Dev 값 |
|---|---|---|---|
| `DB_HOST` | 앱, drizzle-kit | `127.0.0.1` | `db` |
| `DB_PORT` | 앱, drizzle-kit | `3307` | `3306` |
| `DB_NAME` | 앱, drizzle-kit | `jobdam` | 미정 |
| `DB_USER` / `DB_PASSWORD` | 앱만 | `jobdam_app` / `.env.mysql.local` | 미정 |
| `DB_MIGRATION_USER` / `DB_MIGRATION_PASSWORD` | drizzle-kit만 | `jobdam_migrator` / `.env.mysql.local` | 미정 |

- 앱(`src/db/database.config.ts`)은 `DB_MIGRATION_*`를 읽지 않는다.
- `DB_HOST`, `DB_NAME`, `DB_USER` 중 하나라도 없으면 앱은 그대로 뜨고 `GET /api/health/db`만 503을 반환한다. 이때 모든 쿼리는 접속을 시도하지 않고 `Database is not configured` 오류로 실패한다(드라이버 기본값인 `localhost:3306`으로 붙지 않는다). 부팅 중에는 DB에 쿼리하지 않는다.
- DB 변수는 부팅 때 한 번 읽는다. 값을 바꾸면 앱을 다시 시작한다.
- 종료 신호(SIGTERM·SIGINT, 예: `docker stop`)를 받으면 pool을 닫고 정상 종료한다(`app.enableShutdownHooks()`).
- `drizzle.config.ts`는 `.env`가 있으면 읽는다. 이미 설정된 환경변수가 우선한다.
- 앱은 DATETIME을 UTC로 읽고 쓴다(`timezone: 'Z'`). MySQL 컨테이너의 시계(UTC)로 채워지는 `CURRENT_TIMESTAMP`와 맞추기 위해서다.

## 4. 마이그레이션 규칙

```powershell
# 1) src/db/schema.ts 수정
pnpm db:generate --name <설명>   # drizzle/NNNN_<설명>.sql 생성
# 2) 생성된 SQL을 직접 읽고 검토 (의도하지 않은 DROP·이름 변경이 없는지)
pnpm db:migrate                  # jobdam_migrator로 적용
```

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
| 기준 데이터 | 마이그레이션 (`drizzle/0001_reference_data.sql`) | 앱 동작에 필요한 고정 코드: 프로필 문항 23, 하위 항목 85, 보기 55, 근무지역 5 |
| 개발·테스트 seed | 아직 없음 | 화면 확인용 샘플 계정·시니어·일자리 |

기준 데이터를 바꾸거나 추가할 때도 새 마이그레이션으로 한다. seed를 만들 때는 마이그레이션과 분리하고, 반복 실행해도 안전하게(이미 있으면 건너뜀) 작성하며, 실제 개인정보를 쓰지 않는다.

## 6. 아직 정하지 않은 것

- Dev에서 마이그레이션을 언제·누가·어떤 권한으로 실행할지 (배포 workflow 단계 / 수동, `jobdam_migrator` 비밀번호 보관 위치)
- Dev의 `DB_NAME`, `DB_USER`, `DB_PASSWORD` 주입 방식 (infra Compose, Parameter Store)
- Dev DB 백업·복원 방법과 주기
- DB 변경(마이그레이션 PR) 검토 담당자
