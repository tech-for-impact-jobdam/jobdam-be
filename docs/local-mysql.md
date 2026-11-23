# 로컬 MySQL 실행

BE 저장소의 `compose.local.yaml`은 개발자 PC에 MySQL 서버 하나만 실행한다. 공용 Dev와 같은 MySQL `8.0.46`, InnoDB, utf8mb4, `utf8mb4_unicode_ci`를 사용한다.

Compose는 MySQL 서버만 띄운다. 앱 DB(`jobdam`)·계정은 `scripts/setup-local-db.ps1`이, 테이블과 기준 데이터는 Drizzle 마이그레이션(`pnpm db:migrate`: 빌드 후 `dist/db/migrate.js` 실행, Dev 이미지와 같은 코드)이 만든다. NestJS는 Compose에 포함되지 않으며 PC에서 따로 실행한다. 도구 선택·계정 권한·마이그레이션 규칙은 [DB 결정 기록](database.md)을 따른다.

## 전체 실행 순서

```powershell
./scripts/setup-local-mysql.ps1   # 최초 1회: .env.mysql.local (포트, root 비밀번호)
pnpm db:up
./scripts/setup-local-db.ps1      # jobdam DB, jobdam_app·jobdam_migrator 계정, .env DB 변수
pnpm db:migrate                   # 테이블 22개 + 기준 데이터
pnpm start:dev
Invoke-RestMethod http://localhost:4000/api/health/db
```

`setup-local-db.ps1`은 몇 번 실행해도 된다. 계정 비밀번호는 `.env.mysql.local`의 `LOCAL_MYSQL_APP_PASSWORD`, `LOCAL_MYSQL_MIGRATOR_PASSWORD`에 한 번 생성한 뒤 재사용하고 콘솔에 출력하지 않는다. BE `.env`에는 없거나 비어 있는 `DB_*` 변수만 채우고 기존 값은 바꾸지 않는다. `pnpm db:setup`으로도 실행할 수 있다.

DB 없이도 `pnpm start:dev`, `/api/health`, `/api/health/recommendation`은 그대로 동작한다. 이때 `/api/health/db`만 503을 반환한다.

## 처음 실행할 때

Docker Desktop을 Linux 컨테이너 모드로 실행하고 BE 저장소에서 다음 명령을 실행한다.

```powershell
./scripts/setup-local-mysql.ps1
pnpm db:up
pnpm db:status
```

첫 명령은 `.env.mysql.local`에 포트와 로컬 전용 root 비밀번호를 생성한다. 비밀번호는 PC에서 난수로 만들며 콘솔에 출력하지 않는다. 파일이 이미 있으면 덮어쓰지 않는다. Dev의 root 비밀번호·Parameter Store·AWS 계정은 사용하지 않는다. 기존 NestJS `.env`도 수정하지 않는다.

Windows 설정 스크립트 대신 `.env.mysql.example`을 `.env.mysql.local`로 복사하고 빈 비밀번호를 직접 채워도 된다. `.env.mysql.local`은 Git과 Docker 이미지에서 제외한다.

`pnpm db:up`은 다음 명령의 단축형이다. 이미지 다운로드와 최초 초기화가 끝나면 컨테이너가 healthy 상태가 된다. DB 실행만을 위해 Node 패키지를 설치하거나 BE 이미지를 빌드할 필요는 없으며 Docker 명령을 직접 사용해도 된다.

```powershell
docker compose --env-file .env.mysql.local -f compose.local.yaml up -d --wait --wait-timeout 180 mysql
```

## 접속 정보

| 항목 | 값 |
|---|---|
| 호스트 | `127.0.0.1` |
| 호스트 포트 | `3307`, `.env.mysql.local`에서 변경 가능 |
| 앱 DB 이름 | `jobdam` (utf8mb4, `utf8mb4_unicode_ci`) |
| 앱 계정 | `jobdam_app`: `jobdam.*`에 SELECT/INSERT/UPDATE/DELETE. 비밀번호는 `LOCAL_MYSQL_APP_PASSWORD` |
| 마이그레이션 계정 | `jobdam_migrator`: `jobdam.*` 전체 권한(DDL). 비밀번호는 `LOCAL_MYSQL_MIGRATOR_PASSWORD` |
| 관리자 | `root`: 로컬 관리·확인용. 비밀번호는 `LOCAL_MYSQL_ROOT_PASSWORD` |
| 컨테이너 내부 포트 | `3306` |

3306에서 이미 실행 중인 MySQL과 충돌할 가능성을 줄이기 위해 호스트 포트를 3307로 정했다. PC의 루프백 주소에만 연결하므로 다른 PC에서 이 포트로 접근하도록 열지 않는다. 로컬 접속 도구에서 root 로그인을 허용하지만 공용 Dev의 관리자 계정 설정과는 별개다.

컨테이너에 포함된 MySQL 클라이언트를 쓰려면 다음 명령을 실행하고 비밀번호 입력 창에서 값을 입력한다. 비밀번호를 명령어에 직접 붙이지 않는다.

```powershell
docker compose --env-file .env.mysql.local -f compose.local.yaml exec mysql mysql -u root -p
```

접속 후 서버 설정을 확인하는 SQL이다.

```sql
SELECT VERSION(), @@default_storage_engine, @@character_set_server, @@collation_server;
SHOW DATABASES;
```

## 종료와 데이터 유지

```powershell
pnpm db:down
pnpm db:up
```

종료해도 `jobdam-be-local_mysql_data`라는 Docker 볼륨에 데이터가 남는다. 컨테이너를 다시 만들어도 같은 볼륨을 사용한다. 볼륨은 Git 저장소에 포함되지 않으며 백업을 대신하지 않는다.

일반 종료에서는 볼륨 삭제 옵션을 사용하지 않는다. `down -v`나 Docker Desktop에서 볼륨을 삭제하면 로컬 DB 데이터가 사라진다.

비밀번호는 데이터 디렉터리가 비어 있는 최초 초기화 때 적용된다. 이미 DB를 만든 뒤 환경변수만 바꿔도 MySQL 계정 비밀번호는 바뀌지 않는다. 기존 비밀번호 파일을 유지하고, 변경이 필요하면 MySQL 계정 변경과 파일 변경을 함께 진행한다. [MySQL 공식 이미지 안내](https://hub.docker.com/_/mysql)

## 로컬과 공용 Dev의 구분

| 구분 | 로컬 | 공용 Dev |
|---|---|---|
| 설정 파일 | BE 레포 `compose.local.yaml` | infra 레포 `compose.dev.yaml` |
| 실행 장소 | 각자 PC의 Docker Desktop | EC2 |
| 프로젝트 | `jobdam-be-local` | `jobdam-dev` |
| 데이터 볼륨 | `jobdam-be-local_mysql_data` | `jobdam-dev-mysql-data` |
| BE가 사용할 주소 | PC에서 실행하는 BE라면 `127.0.0.1:3307` | `db:3306` |
| 비밀번호 | 각 PC의 `.env.mysql.local` | AWS Parameter Store |

두 환경은 데이터와 비밀번호를 공유하지 않는다. 로컬 Compose를 수정하거나 실행해도 Dev 설정에 자동 반영되지 않는다. 이 파일은 로컬 개발용이므로 Dev EC2에서 실행하지 않는다.

`/api/health`는 Dev 배포 검사용이라 DB 연결 여부를 검사하지 않는다. DB 연결은 `/api/health/db`로 확인한다. Dev에 앱 DB·계정과 마이그레이션을 반영하는 절차는 [DB 결정 기록](database.md#7-dev-적용-시-할-일)에 정리했다.

## 처음부터 다시 만들기 (로컬)

로컬 `jobdam` DB만 지우고 다시 적용한다. 볼륨은 그대로 둔다.

```powershell
docker compose --env-file .env.mysql.local -f compose.local.yaml exec mysql mysql -u root -p -e "DROP DATABASE jobdam"
./scripts/setup-local-db.ps1
pnpm db:migrate                   # Migrations applied: 2
pnpm db:migrate                   # 다시 실행하면 Migrations applied: 0
```
