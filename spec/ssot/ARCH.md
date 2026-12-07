# ARCH Local game prototype
> r6 | Runtime, rebuild and cutover, serving, game source review, and verification

## decisions
- ARCH-1 [o] The legacy site (server.mjs, public/, games/) uses native browser modules and a Node.js HTTP server, shares rules between solo play and the room server, and stores active rooms in process memory. It stays in force until the cutover. →!ARCH-13
  - Legacy code takes only play-blocking fixes and the tasks planned before r5; new work goes to the workspace (→~ARCH-6) ← the port copies one fixed behaviour
- ARCH-2 [o] Serve the prototype on loopback by default. Support current Chromium and current Safari on macOS, iOS and iPadOS, at desktop and mobile viewport sizes. Design for the phone-sized touch screen first: every screen appears and is playable by touch on a phone. Link-sharing on another device uses the same server address reachable by both devices.
- ARCH-3 [o] Verify puzzle invariants, independent room participants, and browser completion of the solo and room flows. `pnpm test` runs the legacy node tests and, once the workspace exists, its typecheck, lint, format check and Vitest projects. The e2e scripts run Playwright once it exists (→~ARCH-11).
  - prepare: `pnpm run --if-present setup`
  - task, before each done commit: `pnpm run --if-present typecheck`
  - Run the focused tests that cover the changed behavior and the task's acceptance. For new Playwright specs, check discovery at the task stage and hand browser execution to the final integration gate.
  - batch, once on the final integration candidate before code push: `pnpm test` `pnpm run --if-present e2e`
  - CI, on every push and pull request that changes code: `pnpm test` `pnpm run --if-present e2e:ci`

- ARCH-4 [o] For every game derived from a reference, record verification evidence before implementing its rules.
  - Record the episode and time or a direct rules reference alongside each core mechanic. Mark which facts were observed in the footage, stated in the rules or subtitles, supplied by the owner, or established for this site.
  - Review footage for motion, visibility and timing when text sources leave those details unclear. Keep unresolved mechanics open. Request clarification before choosing an unresolved rule that changes play or the outcome, while continuing the independently confirmed work.
  - State the site's original puzzles, settings and scoring alongside the reference. Make any change to a referenced core mechanic explicit before implementation.
  - Write a browser acceptance scenario directly from the evidence and the owner's corrections. Follow it through input and outcome, in addition to checking internal scoring or generated data.
- ARCH-5 [o] Use the site design system for shared visual primitives. →! DESIGN
- ARCH-6 [o] The rebuild is a TypeScript strict pnpm workspace at the repository root, beside the legacy files until the cutover ← one language keeps each rule in one place for server, browser and bots
  | path | role | imports |
  |---|---|---|
  | packages/engine | game rules as pure functions over plain data | nothing |
  | packages/contracts | zod schemas and inferred types for messages and per-viewer views | engine |
  | apps/server | rooms, timers, persistence, HTTP and WebSocket | engine, contracts |
  | apps/web | the browser app | contracts; engine only for display helpers |
  - Node 24; pnpm pinned in packageManager, never npm or yarn installs; ESLint and Prettier
  - I/O (database, sockets, clock, randomness) lives in apps/server and is injected; engine and contracts never import it
- ARCH-7 [o] Each game's engine is deterministic over serializable state
  - state is JSON-serializable plain data, the seeded RNG state included; no clock, Math.random or I/O inside the engine; the caller passes `now`
  - create(options, seed) → state; act(state, seat, action, now) → next state or a rejection reason; advance(state, now) → next state and the next deadline; view(state, viewer) → that seat's or a spectator's view
  - each game exports an engine version, raised on any change to its rules or views ← golden records and later replays pin a version
  - the RNG reproduces the legacy `randomSource` sequence for the same seed →!ARCH-13
- ARCH-8 [o] The server is authoritative and pushes views over WebSocket ← removes the 400 ms polling
  - HTTP (Hono) under /api for health, the room list and room creation; one WebSocket at /ws per open app; every message is validated with packages/contracts
  - after each accepted action or time step the server sends every connected viewer its whole new view; a connecting or reconnecting client receives its current view, never deltas ← a view is 0.5–2 KB gzip (measured 261207)
  - each room keeps one timer at its next deadline; bots and countdowns advance from it, never from client requests
  - identity: a random device ID in localStorage plus a per-seat token issued at join →!PLAY-13
  - the server sends its build version on connect; a web build with another version reloads at its next screen change →!PLAY-14
  - limits as the legacy server: at most 200 rooms; IDs of 1–16 characters; a room is removed 12 hours after its last change
- ARCH-9 [o] Rooms, and later records, persist in PostgreSQL ← a relational base for records and ratings later
  - PostgreSQL 17 container on the same VPS, memory capped at 128 MB; before its first deploy the VPS's free memory is checked, and if it does not fit, work stops for the owner to raise the plan
  - each room's state is written after every change (one JSON row per room) and restored at server boot with its timer re-armed, so a deploy keeps rooms in play
  - schema and queries through Drizzle ORM; generated SQL migrations are committed and applied before the new server takes traffic
  - daily pg_dump kept 7 days on the VPS; no player data leaves the VPS
- ARCH-10 [o] The web app uses React 19 with Vite, Zustand, Tailwind v4 beside the ported design-system CSS, Motion, three.js through react-three-fiber and drei, and Base UI ← the server sends whole views, which fits state-to-screen rendering, and these are the most mature 3D and animation integrations →!ARCH-5
  - three.js loads only on screens that draw 3D
  - keep site.webmanifest's install metadata; no service worker ← a cached shell would fight the version reload, and offline play is out of scope
- ARCH-11 [o] Workspace tests
  - Vitest projects: engine (rules and golden records), contracts, server integration (rooms, timers, snapshot and restore, reconnect) against in-process PGlite
  - Playwright drives the built web against a real server, with several browser contexts for multi-seat play: Chromium in batch, Chromium and WebKit in CI ← WebKit stands in for Safari (→~ARCH-2)
  - a game's ARCH-4 browser acceptance becomes a Playwright spec when its web port lands
- ARCH-12 [o] Production serves web and server from the Seoul VPS; Cloudflare is DNS only with the proxy off ← measured 261207 from a Korean network: through Cloudflare (served from LAX) about 300 ms per API request, direct to the VPS about 5 ms
  - containers: static (the built web), api (apps/server), db (PostgreSQL); the shared edge Caddy routes `/api/*` and `/ws` to api and everything else to static, on one origin
  - one workflow on push to main: checks → images → migrate and roll out api and wait for its health check → roll out static; a push that leaves apps/server and packages/ untouched never restarts api
  - outside the workflow, by hand: the edge Caddy fragment in /srv/edge and the DNS records
  - a scheduled workflow checks the health endpoint every 30 minutes and a failed run notifies the owner through GitHub; logs stay in Docker on the VPS; no external error tracking
- ARCH-13 [o] Build the workspace side by side and switch the domain once ← the legacy engines are deterministic, so regressions are caught mechanically
  - golden records generated from the legacy engines (seed, actions, and per step the acceptance, each viewer's visible values and the results) are fixtures; a game's port is done when it reproduces them
  - port the current PLAY, GAMES and DESIGN decisions as they are; redesigns come after the cutover
  - a game's web port starts after the legacy tasks that change that game's screens
  - the web app reads the legacy `brain-games-id` storage key, so a saved ID carries over on the same origin
  - switch when every game reproduces its golden records and the Playwright suite passes; no advance notice ← no outside players yet; rooms open at the switch end
  - after the owner confirms the switched site, remove the legacy code, worker.js, wrangler.jsonc and the legacy image

## chg
- r6 261207 ARCH-3✎ full suite on every task → focused checks on each task and full suites at final integration.
- r5 261207 ARCH-1✎ whole site buildless → legacy site until the cutover. ARCH-3✎ `npm test` → `pnpm test` plus Playwright e2e. ARCH-6+ ARCH-7+ ARCH-8+ ARCH-9+ ARCH-10+ ARCH-11+ ARCH-12+ ARCH-13+ TypeScript rebuild, Seoul VPS serving, cutover.
- r4 261205 ARCH-2✎ current Chromium for design review → current Chromium and current Safari (macOS, iOS, iPadOS), phone-sized touch screen first.
- r3 261204 ARCH-3✎ task and batch stages only → task, batch and CI stages.
- r2 261203 Establish source-backed game acceptance and a shared design system.
- r1 261203 initial
