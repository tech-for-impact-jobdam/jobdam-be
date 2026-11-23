# Dev BE 배포

`GET /api/health`는 HTTP 200과 `{"status":"ok","service":"jobdam-be"}`를 반환한다. DB 조회·ORM·스키마는 포함하지 않는다. 기본 포트는 4000이며 `PORT`로 변경할 수 있다. 기존 루트 GET 응답도 유지한다.

## 로컬 실행

Windows PowerShell에서 다음 명령으로 설치·빌드·실행할 수 있다. Node.js 24와 pnpm 10.28.2를 기준으로 배포 이미지를 만든다.

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm start:prod
```

다른 터미널에서 응답을 확인한다.

```powershell
Invoke-RestMethod http://localhost:4000/api/health
```

개발용 `pnpm start:dev`는 기존 설정대로 `.env` 파일을 읽는다. Observe는 `OBSERVE_APP_KEY`와 `OBSERVE_APP_SECRET`을 모두 설정했을 때 활성화된다. 더미 API는 MySQL이나 Observe 계정 없이 실행된다.

MySQL 서버만 로컬에서 준비하려면 [로컬 MySQL 실행 안내](local-mysql.md)를 따른다. `compose.local.yaml`은 PC 전용이며 공용 Dev 배포에는 사용하지 않는다.

## 배포

GitHub Actions의 `Deploy BE to dev`에서 `Run workflow`를 누르고 `Branch`에 배포할 브랜치(main 또는 feature)를 선택해 수동 실행한다. main에 병합하기 전에도 feature 브랜치를 공용 Dev에서 테스트할 수 있다. `deploy`는 `true`로 두고 실행한다.

배포할 변경을 먼저 커밋하고 GitHub에 푸시한다. 브랜치 선택 배포를 지원하기 전에 만든 feature 브랜치는 최신 main의 변경을 가져와 푸시해야 한다. 선택한 브랜치에 남은 이전 workflow가 main 전용 조건을 가지고 있으면 배포 job이 건너뛰어진다.

테스트·빌드와 이미지 HTTP 검사를 통과하면 선택한 커밋의 이미지를 ECR에 SHA 태그로 업로드한다. SSM이 EC2의 `/opt/jobdam/scripts/deploy-be.sh`를 실행해 BE 컨테이너만 교체한다. 실행 기록의 브랜치와 커밋, `Deploy image to EC2` 단계의 성공 여부를 확인한다.

공용 Dev BE는 하나이므로 마지막 성공 배포가 팀 전체에 적용된다. 테스트 전에 팀원에게 사용할 브랜치를 알리고, main 버전으로 복귀하려면 같은 workflow에서 main을 선택해 다시 배포한다. feature별 서버나 DB가 새로 생기는 것은 아니며 MySQL 데이터와 recommendation 배포 버전은 유지한다. DB 마이그레이션은 이 BE 이미지의 `node dist/db/migrate.js`로 실행한다. Dev 배포에 넣는 작업은 infra 레포에서 진행하며, 순서와 주의 사항은 [DB 결정 기록의 Dev 적용 절](database.md#7-dev-적용-시-할-일)에 정리했다.

필요한 Repository secrets는 `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `ECR_REGISTRY`, `EC2_INSTANCE_ID`다. 키에는 해당 ECR 저장소 업로드와 대상 EC2의 SSM 명령 실행·결과 조회 권한이 필요하다.

`deploy=false`는 이미지 업로드만 수행한다. 최초 infra 구성 전에 사용한다. 이후에는 기본값 `true`로 실행한다. ECR 커밋 태그는 덮어쓰지 않으며 재실행 시 이미 있는 태그를 사용한다.

Dev의 BE에는 공개 포트를 연결하지 않는다. Next.js 서버가 `http://backend:4000/api/health`로 요청한다. MySQL의 내부 주소는 `db:3306`이다. 앱 DB 계정이 주입되기 전에는 `/api/health/db`가 503을 반환하며, 이것은 정상이다.

자세한 네트워크·DB 보관·배포 절차는 [infra 연결 문서](https://github.com/tech-for-impact-jobdam/jobdam-infra/blob/main/docs/dev-runtime.md)를 따른다.
