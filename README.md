# 두뇌게임 (devils-plan)

가족, 친구와 방을 만들고 함께 즐기는 두뇌게임입니다. TypeScript pnpm 워크스페이스이고, 서버가 방과 타이머를 맡아 WebSocket 으로 화면 전체를 보냅니다(`spec/ssot/ARCH.md` ARCH-6, ARCH-8).

| 경로 | 역할 |
|---|---|
| `packages/engine` | 게임 규칙(순수 함수) |
| `packages/contracts` | 메시지와 화면의 zod 스키마 |
| `apps/server` | 방, 타이머, PostgreSQL 저장, HTTP·WebSocket |
| `apps/web` | 브라우저 앱(React + Vite) |

## 로컬 실행

```sh
pnpm install --frozen-lockfile
pnpm --filter @archive/server dev   # http://127.0.0.1:8787 (DATABASE_URL 이 없으면 방을 DB 에 저장하지 않습니다)
pnpm --filter @archive/web dev      # http://localhost:5173, /api 와 /ws 는 위 서버로 전달됩니다
pnpm test
pnpm e2e                            # Playwright (Chromium), 빌드된 웹과 서버를 띄워 확인합니다
```

## 배포 구조

cosimosi, postpilot 과 같은 AWS Lightsail VPS(`43.203.82.239`)를 함께 사용합니다. Cloudflare 는 DNS 만 맡고 프록시는 끕니다(ARCH-12).

```
브라우저 ─▶ devils-plan.haeram.me ─▶ 공용 Caddy (/srv/edge)
              ├─ /api/*, /ws ─▶ edge 네트워크의 devils-plan-next-api:8080
              └─ 그 밖 ───────▶ edge 네트워크의 devils-plan-next-static:8080
                                 (/srv/devils-plan-next 의 api, static, db 컨테이너)
```

| 항목 | 위치 |
|---|---|
| 이미지 | `ghcr.io/hetarho/devils-plan-api:<sha>`, `ghcr.io/hetarho/devils-plan-static:<sha>` |
| 서버 스택 | `/srv/devils-plan-next` (`deploy/next/compose.yml`, `rollout.sh`, `.env`) |
| Caddy 조각 | `/srv/edge/conf.d/devils-plan.caddy` (원본: `deploy/edge/conf.d/devils-plan.caddy`, 손으로 복사) |
| 도메인 변수 | `/srv/edge/.env` 의 `DEVILS_PLAN_DOMAIN_PROD` |

## 자동 배포 (GitHub Actions)

`.github/workflows/deploy.yml` 이 다음 순서로 동작합니다.

1. **test**: 배포 대상 push 와 모든 PR 에서 `pnpm install --frozen-lockfile && pnpm test` 를 실행합니다. 출시 전까지 Playwright e2e 는 배포 조건에서 빠져 `.github/workflows/e2e.yml`(E2E)이 Chromium 과 WebKit 을 따로, 동시에 돌립니다. e2e 가 실패해도 배포는 진행됩니다.
2. **build**: main 에 push 하면 api 와 static 이미지를 GHCR 에 올립니다. api 이미지는 `apps/server` 나 `packages/` 를 마지막으로 바꾼 커밋 SHA 로 태그하고, 그 태그가 이미 있으면 다시 빌드하지 않습니다.
3. **rollout**: SSH 로 서버에 접속해 `deploy/next/rollout.sh` 를 실행합니다. 메모리 확인, db, 마이그레이션, api 와 `/api/health` 확인, static 순서이고 실패하면 이전 태그로 되돌립니다.
4. **Verify the site**: repo variable `NEXT_SITE_ORIGIN` 이 있을 때만 `${NEXT_SITE_ORIGIN}/` 과 `/api/health` 를 확인합니다.

주의할 점은 다음과 같습니다.

- `spec/**` 와 `*.md` 만 바뀐 push 는 워크플로를 실행하지 않습니다.
- `apps/server` 와 `packages/` 를 건드리지 않은 push 는 api 를 다시 시작하지 않습니다.
- 같은 브랜치의 실행은 순서대로 하나씩 진행됩니다.
- 방은 PostgreSQL 에 저장되므로 배포해도 진행 중인 방이 이어집니다(ARCH-9).

### 필요한 설정

| 종류 | 이름 | 값 |
|---|---|---|
| Environment `production` secret | `SSH_HOST` | `43.203.82.239` |
| Environment `production` secret | `SSH_USER` | `ubuntu` |
| Environment `production` secret | `SSH_KEY` | 전용 배포 키 `~/.ssh/devils-plan-deploy` 의 private key. 공개 키는 서버 `~/.ssh/authorized_keys` 에 `devils-plan-github-actions-deploy` 로 등록되어 있습니다. |
| Repo variable (선택) | `NEXT_SITE_ORIGIN` | `https://devils-plan.haeram.me` |
| Repo variable (선택) | `HEALTH_ORIGIN` | `https://devils-plan.haeram.me` (30분마다 `/api/health` 확인) |

GHCR 로그인에는 워크플로의 `GITHUB_TOKEN` 을 쓰고, 서버의 docker 는 이미 `ghcr.io` 에 로그인되어 있습니다.

## 수동 작업

```sh
# 코드 변경 없이 다시 배포
gh workflow run deploy.yml -R hetarho/devils-plan --ref main

# 배포한 사이트 확인 (페이지, 상태, WebSocket, API 응답 시간)
node scripts/check-site.mjs https://devils-plan.haeram.me
```

서버에서 직접 하는 작업은 `ssh -i <Lightsail 키> ubuntu@43.203.82.239` 로 접속한 뒤 `/srv/devils-plan-next` 에서 실행합니다.

```sh
cd /srv/devils-plan-next
docker compose -f compose.yml ps
docker compose -f compose.yml logs -f --tail 100 api

# 특정 커밋으로 롤백: 되돌릴 api 와 static 태그로 rollout.sh 를 실행합니다
sh rollout.sh <api SHA> <static SHA>
```

롤백한 뒤 main 에 다시 push 하면 워크플로가 그 커밋으로 다시 배포합니다.
