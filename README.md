# 두뇌게임 (devils-plan)

가족, 친구와 방을 만들고 함께 즐기는 두뇌게임입니다. 빌드 단계가 없는 Node.js 서버 하나가 정적 파일(`public/`)과 방 API(`/api/*`)를 함께 제공하고, 방은 프로세스 메모리에 저장합니다(`spec/ssot/ARCH.md` ARCH-1).

## 로컬 실행

```sh
pnpm install --frozen-lockfile  # three.js 설치 (public/vendor/* 는 node_modules 를 가리키는 심볼릭 링크입니다)
pnpm dev         # http://localhost:4173
pnpm test
```

`HOST`, `PORT` 환경 변수로 주소를 바꿀 수 있습니다. 다른 기기에서 접속하려면 `HOST=0.0.0.0 pnpm dev` 로 실행합니다.

## 배포 구조

cosimosi, postpilot 과 같은 AWS Lightsail VPS(`43.203.82.239`)를 함께 사용합니다.

```
브라우저 ─▶ devils-plan.haeram.me (Cloudflare Worker)
              ├─ /, /app.js, /vendor/* ─▶ 정적 자산 (dist/)
              └─ /api/* ─▶ api.devils-plan.haeram.me ─▶ 공용 Caddy
                              └─▶ edge 네트워크의 devils-plan-prod:8080
                                   (/srv/devils-plan-prod 의 web 컨테이너)
```

| 항목 | 위치 |
|---|---|
| FE | Cloudflare Workers Builds (GitHub `main`, `wrangler.jsonc`) |
| 이미지 | `ghcr.io/hetarho/devils-plan:<sha>` (`:prod` 태그는 최근 main 빌드) |
| 서버 스택 | `/srv/devils-plan-prod` (`docker-compose.prod.yml`, `.env`) |
| 서버 `.env` | `API_UPSTREAM=devils-plan-prod`, `IMAGE_TAG=<sha>` (워크플로가 기록합니다) |
| Caddy 조각 | `/srv/edge/conf.d/devils-plan.caddy` (원본: `deploy/edge/conf.d/devils-plan.caddy`) |
| API 도메인 변수 | `/srv/edge/.env` 의 `DEVILS_PLAN_API_DOMAIN_PROD` |

## 자동 배포 (GitHub Actions)

`.github/workflows/deploy.yml` 이 다음 순서로 동작합니다.

1. **test**: 배포 대상 push 와 모든 PR 에서 `pnpm install --frozen-lockfile && pnpm test` 를 실행합니다. 출시 전까지 Playwright e2e 는 배포 조건에서 빠져 `.github/workflows/e2e.yml`(E2E)이 Chromium 과 WebKit 을 따로, 동시에 돌립니다. e2e 가 실패해도 배포는 진행됩니다.
2. **build**: main 에 push 하면 이미지를 빌드해서 GHCR 에 `:<sha>` 와 `:prod` 태그로 올립니다.
3. **rollout**: SSH 로 서버에 접속해 `docker-compose.prod.yml` 을 복사하고, `.env` 의 `IMAGE_TAG` 를 새 SHA 로 바꾼 뒤 `pull` 과 `up -d` 를 실행합니다. 새 컨테이너가 60초 안에 healthy 상태가 되지 않으면 이전 `IMAGE_TAG` 로 되돌립니다. 마지막으로 2주보다 오래되고 어떤 컨테이너도 쓰지 않는 이미지를 정리합니다.
4. **Verify the public site**: repo variable `SITE_ORIGIN` 이 있을 때만 `${SITE_ORIGIN}/` 과 `/api/rooms` 를 확인합니다.

주의할 점은 다음과 같습니다.

- 방은 메모리에만 있으므로, **배포할 때마다 진행 중인 게임 방이 모두 사라집니다.**
- `spec/**`, `*.md`, `worker.js`, `wrangler.jsonc`만 바뀐 push는 VPS 워크플로를 실행하지 않습니다.
- 같은 브랜치의 실행은 순서대로 하나씩 진행됩니다.

### 필요한 설정

| 종류 | 이름 | 값 |
|---|---|---|
| Environment `production` secret | `SSH_HOST` | `43.203.82.239` |
| Environment `production` secret | `SSH_USER` | `ubuntu` |
| Environment `production` secret | `SSH_KEY` | 전용 배포 키 `~/.ssh/devils-plan-deploy` 의 private key. 공개 키는 서버 `~/.ssh/authorized_keys` 에 `devils-plan-github-actions-deploy` 로 등록되어 있습니다. |
| Repo variable (선택) | `SITE_ORIGIN` | `https://devils-plan.haeram.me`. FE와 API의 공개 HTTPS 응답이 확인된 뒤에 설정합니다. |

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

## VPS API와 공용 Caddy

Cloudflare DNS에 `api.devils-plan` A 레코드를 `43.203.82.239`로 추가하고 **DNS only**로 설정합니다. 공용 Caddy는 모든 프로젝트가 함께 사용합니다. 운영 서버의 `/srv/edge/.env`에 `DEVILS_PLAN_API_DOMAIN_PROD=api.devils-plan.haeram.me`를 설정하고, 저장소의 `deploy/edge/conf.d/devils-plan.caddy`를 서버의 `/srv/edge/conf.d/`에 복사합니다. 기존 파일은 먼저 백업합니다.

```sh
cd /srv/edge
docker compose exec -T -e DEVILS_PLAN_API_DOMAIN_PROD=api.devils-plan.haeram.me caddy \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
# 검증이 성공하면 실행 중인 Caddy에 반영합니다.
docker compose exec -T -e DEVILS_PLAN_API_DOMAIN_PROD=api.devils-plan.haeram.me caddy \
  caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
curl --fail --show-error https://api.devils-plan.haeram.me/api/rooms
```

## 도메인 전환 (새 스택)

`devils-plan.haeram.me` 를 VPS의 새 스택(`deploy/next`)이 직접 서비스하게 바꿉니다(ARCH-12, ARCH-13). Cloudflare는 DNS만 맡고 프록시는 끕니다. 새 스택은 `/api/*` 와 `/ws` 를 api 컨테이너로, 나머지를 static 컨테이너로 보내는 한 출처입니다. 전환 전에 안내하지 않으며, 옛 사이트에 열려 있던 방은 전환하는 순간 끝납니다. 옛 스택(`devils-plan-prod`, Worker)은 주인이 전환된 사이트를 확인할 때까지 그대로 둡니다.

전환 전에 새 스택이 VPS에서 돌고 있어야 합니다(`/srv/devils-plan-next` 에서 `deploy.yml` 이 올린 api, static, db).

1. **Caddy 조각**: `/srv/edge/.env` 에 `DEVILS_PLAN_DOMAIN_PROD=devils-plan.haeram.me` 를 추가합니다(`DEVILS_PLAN_API_DOMAIN_PROD` 는 그대로 둡니다). 기존 `/srv/edge/conf.d/devils-plan.caddy` 를 백업한 뒤 저장소의 `deploy/edge/conf.d/devils-plan.caddy` 로 바꾸고, 위 "VPS API와 공용 Caddy" 의 `caddy validate`, `caddy reload` 에 두 변수를 모두 넘겨 반영합니다.
2. **DNS**: Cloudflare에서 `devils-plan` 의 Worker 커스텀 도메인(Workers & Pages → 해당 Worker → Settings → Domains & Routes)을 지우고, `devils-plan` A 레코드를 `43.203.82.239` 로 **DNS only(프록시 끔)** 로 만듭니다. 인증서는 Caddy가 처음 요청에서 발급하므로 1분쯤 걸릴 수 있습니다.
3. **확인**: 아래 스크립트가 페이지, `/api/health`, WebSocket(`/ws` 의 `welcome`)과 이 호스트에서 잰 API 응답 시간의 중앙값을 보고합니다. 하나라도 실패하면 종료 코드 1입니다.

   ```sh
   node scripts/check-site.mjs https://devils-plan.haeram.me
   ```

4. 확인되면 repo variable `HEALTH_ORIGIN` 을 `https://devils-plan.haeram.me` 로 바꾸고, 옛 `SITE_ORIGIN` 은 지웁니다(옛 사이트에는 `/api/health` 가 없습니다).

**되돌리기**: `devils-plan` A 레코드를 지우고 Worker 커스텀 도메인을 다시 붙입니다(`npx wrangler deploy` 가 `wrangler.jsonc` 의 도메인 설정을 다시 적용합니다). 옛 스택은 그대로 있고 `api.devils-plan` 조각이 남아 있으므로 Worker가 곧바로 다시 서비스합니다. 새 스택에서 진행 중이던 방은 이 시점에 끝납니다. 주인이 전환된 사이트를 확인한 뒤에는 옛 코드, `worker.js`, `wrangler.jsonc`, 옛 이미지를 지웁니다(ARCH-13).

## FE 배포 (Cloudflare Workers)

Cloudflare Workers Builds에서 GitHub의 `hetarho/devils-plan`을 연결합니다. 운영 브랜치는 `main`이고 저장소 루트에서 빌드합니다.

- 빌드 명령은 `npm ci && rm -rf dist && cp -rL public dist`입니다. `-L`은 `public/vendor`의 Three.js 심볼릭 링크를 실제 파일로 복사합니다.
- 배포 명령은 `npx wrangler deploy`입니다. `wrangler.jsonc`의 커스텀 도메인 설정을 읽어 Cloudflare가 FE의 DNS와 인증서를 관리합니다.
- Worker는 브라우저의 동일 출처 `/api/*` 요청을 VPS로 전달합니다. `server.mjs`가 `public/` 안의 게임 설정을 import하므로 `public/**` 변경은 VPS도 배포해야 합니다.

FE와 API를 연결한 후 아래를 확인하고 GitHub 저장소 변수 `SITE_ORIGIN`을 설정합니다.

```sh
curl --fail --show-error --output /dev/null https://devils-plan.haeram.me/
curl --fail --show-error https://devils-plan.haeram.me/api/rooms
```
