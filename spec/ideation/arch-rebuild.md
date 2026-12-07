# IDEATION arch-rebuild
> st:ready@261207 | stage:1 | Rebuild the whole product on a TypeScript stack and serve both halves from the Seoul VPS

## vision
- Problem: the buildless vanilla JS prototype (ARCH-1 came from "decide it yourself", not from an owner choice) now holds 27 rule-heavy games: about 16.5k lines of engines, 9.1k lines of browser JS, 4.5k lines of CSS and 8.5k lines of tests. The server shares rules by importing public/*.js. Rooms live in process memory, so every push to main drops every room in play (inbox F19). Clients poll every 400 ms in a game.
- Measured 261207 from a Korean network: Cloudflare serves devils-plan.haeram.me from LAX while cloudflare.com is served from ICN. /api through the Worker takes about 300 ms per warm request (spikes near 700 ms), direct to the Seoul Lightsail VPS about 5 ms; cached static files from Cloudflare about 190 ms.
- Value: one typed codebase where server, browser, bots and calibration share the same game rules; pushed realtime updates; rooms that survive a deploy; low latency for Korean players; a base for records and ratings later.

## explored
- [o] TypeScript strict in a pnpm monorepo: packages/engine (pure rules; state is plain serializable data, the seeded RNG state included; (state, action, now) → state), packages/contracts (zod message and view types), apps/web, apps/server ← one language keeps each rule in one place for server, browser hints, bots and simulations; same layout as the owner's other product (haeram-soccor)
- [o] apps/web: React 19, Vite, Zustand, Tailwind v4 with board and card CSS, Motion, three.js through react-three-fiber and drei, Base UI, vite-plugin-pwa ← the server sends a whole per-seat view, which fits React's state-to-screen model; the most mature 3D and animation integrations; the owner knows React and agents are most fluent in it
- [x] Svelte 5, Vue 3 or SolidJS ← smaller 3D and animation ecosystems and a different stack from the owner's other products; agents often mix old Svelte syntax into Svelte 5
- [o] apps/server: Node, Hono, ws (WebSocket) and PostgreSQL. The server advances time itself with timers (bots, countdowns); room state is snapshotted to the database and restored at boot so a deploy keeps rooms; a reconnecting client receives its whole view again ← removes the polling cost and the deploy-drops-rooms problem
- [x] Go backend ← the owner does not know Go, and the rules would exist twice (Go on the server, TS for browser hints)
- [x] Cloudflare Durable Objects and D1 ← Korean networks reach the zone through LAX, so every room message would detour abroad
- [x] SSE or WebSocket through the existing Worker ← the same LAX detour
- [o] Deploy: web and server both on the Seoul VPS. A static container serves the built web and an api container runs the server; the shared edge Caddy routes / to static and /api and /ws to api; one workflow deploys api first, then static; a static-only deploy never restarts api; Cloudflare stays DNS only with the proxy off ← fastest for Korean players, one origin (no CORS), no web/server version skew from two pipelines
- [o] Tests: Vitest for engine and contracts; Playwright with Chromium and WebKit and several browser contexts for multi-player scenarios ← automates the browser acceptance that ARCH-3 and ARCH-4 ask for; WebKit approximates Safari (ARCH-2)
- [o] Migration: build side by side and switch once. The live site keeps running. Port each engine and compare it with the old engine on the same seeds and actions; golden records (seed, actions, expected results) generated from the old engines become fixtures. Switch the domain after all 27 games are ported ← the old engines are deterministic, so regressions are caught mechanically
- [x] Switch game by game ← two servers at once and a lobby split between them
- [x] Delete and rewrite in place ← the site would be down during the rewrite
- [o] Order: finish T106–T125 on the current code, freeze it, then rewrite ARCH and the SSOT as the first rebuild step and create tasks from T126 ← the base of the running tasks (ARCH@4) never moves under them, and the port copies one fixed behaviour. Freeze exceptions: bugs that block play, and the cutover notice
- [x] Start the foundation now in parallel, with ARCH decisions scoped to the new workspace ← the owner changes the SSOT only after the remaining tasks are done
- [o] Port the current DESIGN, PLAY and GAMES decisions as they are; improvements are planned after the switch ← clear scope and a simple equivalence check
- [x] Redesign screens during the port ← widens scope and needs wireframes first
- [o] Exception to the equal port: an anonymous device ID (no sign-up) brings a player back to their room and seat on the same device after the tab is closed or discarded ← today the seat is kept per tab in sessionStorage
- [o] Practice rooms keep running on the server ← equal port
- [x] Offline practice in the browser ← a later plan; it needs bot computation on the phone and a second execution path
- [o] Cutover: announce it on the old site and switch at a quiet hour; rooms in play are dropped, as on any deploy today. Keep the old stack for one week so reverting DNS brings it back, then delete the old code, worker.js and wrangler.jsonc
- [o] When the server and app versions differ, the app reloads at the next screen change
- [o] The saved nickname carries over (same origin; read the existing storage key)
- [o] Operations: PostgreSQL as a container on the same VPS with a daily backup; server logs, a health check and a down alert; no external error tracking ← no new cost, and no player data leaves the VPS
- [o] Capacity as today: up to 200 rooms of up to 16 seats on one VPS
- [o] Records, replays and sharing are planned in ideation/match-records and are not tasked with the rebuild. The rebuild keeps what they will need: an engine version per match and the seed and action log the room snapshots already hold ← owner, 261207
- [x] Web push notifications (my turn, invitations) in the rebuild ← a later plan
- [x] Social login, ratings and rankings in the rebuild ← a later plan (candidates: Better Auth for login, OpenSkill for ratings)

## shape
- flow: finish T106–T125 → freeze the current code → /gusta-sketch arch-rebuild resumes at stage 4: rewrite ARCH and the deploy decisions → tasks from T126: monorepo and contracts → engine port per game with golden records → server (rooms, timers, snapshots, reconnect) → web (shell, then the games) → Playwright suite → VPS containers and workflow → announced cutover → one stable week → remove the old code
- v1: the whole current product on the new stack and deploy, device-ID rejoin, rooms that survive a deploy / not: records, replays, sharing, ratings, rankings, social login, notifications, offline practice, screen redesign

## views
- -

## prototype
- -

## domains
- [o] ARCH: replace ARCH-1 (stack, shared rules, room storage), ARCH-2 (serving and deploy: Seoul VPS, containers, Caddy routes, Cloudflare DNS only) and ARCH-3 (verification commands and stages for Vitest and Playwright); keep ARCH-4 and ARCH-5; add the migration and cutover decisions (side by side, golden records, freeze, announced cutover, rollback week)
- [o] PLAY: device-ID rejoin to the same room and seat after the tab is closed; reload on a version change

## open
- Memory left on the Lightsail plan for PostgreSQL next to the other products on the VPS
- How the cutover notice appears on the old site, and how long before the switch
- Which ARCH decisions STATE cfg `always` carries after the rewrite
- Whether the deploy decisions stay in ARCH or move to their own domain
