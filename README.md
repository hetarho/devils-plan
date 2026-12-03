# 두뇌게임 (devils-plan)

가족, 친구와 방을 만들고 함께 즐기는 두뇌게임입니다. 빌드 단계가 없는 Node.js 서버 하나가 정적 파일(`public/`)과 방 API(`/api/*`)를 함께 제공하고, 방은 프로세스 메모리에 저장합니다(`spec/ssot/ARCH.md` ARCH-1).

## 로컬 실행

```sh
npm ci            # three.js 설치 (public/vendor/* 는 node_modules 를 가리키는 심볼릭 링크입니다)
npm run dev       # http://localhost:4173
npm test
```

`HOST`, `PORT` 환경 변수로 주소를 바꿀 수 있습니다. 다른 기기에서 접속하려면 `HOST=0.0.0.0 npm run dev` 로 실행합니다.

## 배포 구조

cosimosi, postpilot 과 같은 AWS Lightsail VPS(`43.203.82.239`)를 함께 사용합니다.

```
브라우저 ─▶ devils-plan.haeram.me ─▶ 공용 Caddy (/srv/edge, 80/443, TLS)
                                     └─▶ edge 네트워크의 devils-plan-prod:8080
                                          └─ /srv/devils-plan-prod 의 web 컨테이너
                                             (ghcr.io/hetarho/devils-plan:<커밋 SHA>)
```

| 항목 | 위치 |
|---|---|
| 이미지 | `ghcr.io/hetarho/devils-plan:<sha>` (`:prod` 태그는 최근 main 빌드) |
| 서버 스택 | `/srv/devils-plan-prod` (`docker-compose.prod.yml`, `.env`) |
| 서버 `.env` | `API_UPSTREAM=devils-plan-prod`, `IMAGE_TAG=<sha>` (워크플로가 기록합니다) |
| Caddy 조각 | `/srv/edge/conf.d/devils-plan.caddy` (원본: `deploy/edge/conf.d/devils-plan.caddy`) |
| 도메인 변수 | `/srv/edge/.env` 의 `DEVILS_PLAN_DOMAIN_PROD` |

## 자동 배포 (GitHub Actions)

`.github/workflows/deploy.yml` 이 다음 순서로 동작합니다.

1. **test**: 모든 push 와 PR 에서 `npm ci && npm test` 를 실행합니다.
2. **build**: main 에 push 하면 이미지를 빌드해서 GHCR 에 `:<sha>` 와 `:prod` 태그로 올립니다.
3. **rollout**: SSH 로 서버에 접속해 `docker-compose.prod.yml` 을 복사하고, `.env` 의 `IMAGE_TAG` 를 새 SHA 로 바꾼 뒤 `pull` 과 `up -d` 를 실행합니다. 새 컨테이너가 60초 안에 healthy 상태가 되지 않으면 이전 `IMAGE_TAG` 로 되돌립니다. 마지막으로 2주보다 오래되고 어떤 컨테이너도 쓰지 않는 이미지를 정리합니다.
4. **Verify the public site**: repo variable `SITE_ORIGIN` 이 있을 때만 `${SITE_ORIGIN}/` 과 `/api/rooms` 를 확인합니다.

주의할 점은 다음과 같습니다.

- 방은 메모리에만 있으므로, **배포할 때마다 진행 중인 게임 방이 모두 사라집니다.**
- 그래서 `spec/**` 이나 `*.md` 만 바뀐 push 는 워크플로를 실행하지 않습니다.
- 같은 브랜치의 실행은 순서대로 하나씩 진행됩니다.

### 필요한 설정

| 종류 | 이름 | 값 |
|---|---|---|
| Environment `production` secret | `SSH_HOST` | `43.203.82.239` |
| Environment `production` secret | `SSH_USER` | `ubuntu` |
| Environment `production` secret | `SSH_KEY` | 전용 배포 키 `~/.ssh/devils-plan-deploy` 의 private key. 공개 키는 서버 `~/.ssh/authorized_keys` 에 `devils-plan-github-actions-deploy` 로 등록되어 있습니다. |
| Repo variable (선택) | `SITE_ORIGIN` | `https://devils-plan.haeram.me`. DNS 와 인증서가 준비된 뒤에 설정합니다. |

GHCR 로그인에는 워크플로의 `GITHUB_TOKEN` 을 쓰고, 서버의 docker 는 이미 `ghcr.io` 에 로그인되어 있습니다.

## 수동 작업

```sh
# 코드 변경 없이 다시 배포
gh workflow run deploy.yml -R hetarho/devils-plan --ref main

# 실행 상태 확인
gh run list -R hetarho/devils-plan -L 5
```

서버에서 직접 하는 작업은 `ssh -i <Lightsail 키> ubuntu@43.203.82.239` 로 접속한 뒤 `/srv/devils-plan-prod` 에서 실행합니다.

```sh
cd /srv/devils-plan-prod
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f --tail 100 web

# 특정 커밋으로 롤백: .env 의 IMAGE_TAG 를 바꾼 뒤 pull 과 up 을 실행합니다
sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=<되돌릴 SHA>/' .env
docker compose -f docker-compose.prod.yml pull web
docker compose -f docker-compose.prod.yml up -d web
```

롤백한 뒤 main 에 다시 push 하면 워크플로가 그 커밋으로 다시 배포합니다.

## 공용 Caddy 와 도메인

공용 Caddy(`/srv/edge`)는 서버의 모든 프로젝트가 함께 쓰므로 워크플로가 건드리지 않고, 사람이 직접 반영합니다. 조각 파일 하나가 잘못되면 모든 프로젝트의 TLS 가 함께 내려가므로, 바꾸기 전에 반드시 전체 설정을 검증합니다.

```sh
# 저장소의 deploy/edge/conf.d/devils-plan.caddy 를 바꿨다면, 로컬에서 서버로 먼저 복사합니다:
#   scp -i <Lightsail 키> deploy/edge/conf.d/devils-plan.caddy ubuntu@43.203.82.239:/srv/edge/conf.d/
cd /srv/edge
# 도메인을 바꿀 때는 .env 의 DEVILS_PLAN_DOMAIN_PROD 한 줄만 고칩니다 (먼저 .env 를 백업합니다)
docker run --rm -v /srv/edge/Caddyfile:/etc/caddy/Caddyfile:ro \
  -v /srv/edge/conf.d:/etc/caddy/conf.d:ro --env-file /srv/edge/.env \
  caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose up -d   # .env 를 바꿨다면 재생성이 필요합니다. 이때 다른 프로젝트도 몇 초 끊깁니다
```

**현재 상태:** `DEVILS_PLAN_DOMAIN_PROD=devils-plan.haeram.me` 로 설정되어 있지만, haeram.me DNS(Cloudflare)에 레코드가 없어서 인증서가 아직 발급되지 않았습니다. 레코드를 추가하면 Caddy 가 자동으로 다시 시도합니다. 바로 발급받으려면 `/srv/edge` 에서 `docker compose restart caddy` 를 실행합니다.

## FE 를 Cloudflare 로 분리하는 계획 (미적용)

형제 프로젝트는 FE 를 Cloudflare Workers(정적 자산, Workers Builds Git 연동)에, API 를 VPS 의 `api.*.haeram.me` 에 둡니다. devils-plan 은 프론트엔드가 `fetch("/api/rooms")` 처럼 같은 출처로 API 를 호출하므로, Worker 가 정적 파일을 서빙하고 `/api/*` 만 VPS 로 전달하는 방식을 추천합니다. 이렇게 하면 CORS 가 필요 없고 `app.js`, `server.mjs` 도 고치지 않아도 됩니다.

```
브라우저 ─▶ devils-plan.haeram.me (Cloudflare Worker)
              ├─ /, /app.js, /vendor/... ─▶ Worker 정적 자산 (dist/)
              └─ /api/* ─▶ fetch ─▶ api.devils-plan.haeram.me (VPS, 위의 배포 구조)
```

진행 순서는 다음과 같습니다.

1. **VPS 도메인 변경**: `/srv/edge/.env` 의 `DEVILS_PLAN_DOMAIN_PROD` 를 `api.devils-plan.haeram.me` 로 바꾸고, 위의 절차대로 검증한 뒤 Caddy 를 재생성합니다.
2. **DNS**: `api.devils-plan` A 레코드를 `43.203.82.239` 로 추가합니다. 프록시는 끈 상태(DNS only)로 둡니다. 기존 `api.*` 레코드와 같습니다.
3. **저장소에 추가할 파일**
   - `wrangler.jsonc`: `name: "devils-plan"`, `main: "worker.js"`, `assets: { directory: "./dist", binding: "ASSETS", run_worker_first: ["/api/*"] }`
   - `worker.js`: `/api/*` 요청을 메서드, 헤더, 본문을 유지한 채 `https://api.devils-plan.haeram.me` 로 넘기고, 나머지는 `env.ASSETS.fetch(request)` 로 처리합니다.
   - `dist/` 를 `.gitignore` 에 추가합니다.
4. **Cloudflare 대시보드**: Workers & Pages 에서 이 저장소를 import 합니다.
   - production 브랜치: `main`
   - build 명령: `npm ci && rm -rf dist && cp -rL public dist`. `public/vendor` 의 심볼릭 링크를 실제 파일로 복사하기 위해 `-L` 이 필요합니다.
   - deploy 명령: `npx wrangler deploy`
   - 커스텀 도메인 `devils-plan.haeram.me` 를 연결합니다. DNS 레코드는 Cloudflare 가 자동으로 만듭니다.
5. **정리**: repo variable `SITE_ORIGIN` 을 설정해서 배포 후 확인을 켭니다. `server.mjs` 가 `public/` 의 `puzzles.js`, `catalog.js`, `pieces.js` 를 import 하므로, `public/**` 을 VPS 배포 트리거에서 빼면 안 됩니다.
