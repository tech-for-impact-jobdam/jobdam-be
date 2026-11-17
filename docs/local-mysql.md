# 로컬 MySQL 실행

BE 저장소의 `compose.local.yaml`은 개발자 PC에 MySQL 서버 하나만 실행한다. 공용 Dev와 같은 MySQL `8.0.46`, InnoDB, utf8mb4, `utf8mb4_unicode_ci`를 사용한다.

업무용 DB·테이블·앱 계정·ORM·마이그레이션은 만들지 않는다. MySQL 자체 시스템 DB만 초기화한다. NestJS도 자동 실행하거나 DB에 연결하지 않는다.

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
| 사용자 | `root`, 현재는 로컬 관리·확인용 |
| 비밀번호 | `.env.mysql.local`의 `LOCAL_MYSQL_ROOT_PASSWORD` |
| 기본 DB 이름 | 아직 없음. 접속 도구에서 비워 둔다 |
| 컨테이너 내부 포트 | `3306` |

3306에서 이미 실행 중인 MySQL과 충돌할 가능성을 줄이기 위해 호스트 포트를 3307로 정했다. PC의 루프백 주소에만 연결하므로 다른 PC에서 이 포트로 접근하도록 열지 않는다. 로컬 접속 도구에서 root 로그인을 허용하지만 공용 Dev의 관리자 계정 설정과는 별개다.

컨테이너에 포함된 MySQL 클라이언트를 쓰려면 다음 명령을 실행하고 비밀번호 입력 창에서 값을 입력한다. 비밀번호를 명령어에 직접 붙이지 않는다.

```powershell
docker compose --env-file .env.mysql.local -f compose.local.yaml exec mysql mysql -u root -p
```

접속 후 서버 설정만 확인하는 SQL이다. 테이블은 만들지 않는다.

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

ORM과 DB 명세를 정한 뒤에는 BE 팀이 앱 DB·계정과 마이그레이션을 추가한다. 그때 NestJS의 연결 설정도 함께 작성한다. 지금의 더미 `/api/health` 응답은 DB 연결 여부를 검사하지 않는다.
