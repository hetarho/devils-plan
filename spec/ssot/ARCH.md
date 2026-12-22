# ARCH Game platform
> r19 | Runtime, serving, game source review, and verification

## decisions
- ARCH-1 [x] The legacy buildless site (server.mjs, public/, games/) ← replaced by the workspace (→~ARCH-6) and removed
- ARCH-2 [o] Product stage and support
  - product-stage: beta
  - supported-browsers: latest stable Chromium and latest stable Safari
  - supported-platforms: desktop and mobile where current Chromium runs, and macOS, iOS and iPadOS for current Safari
  - supported-app-versions: none ← the client is served on the web
  - excluded-support: other browsers and older browser versions
  - support-review: at launch
  - validation-baseline: measured 261212 from Playwright 1.65.1's browser manifest for CI on Ubuntu, Chromium 159.0.8154.6 and WebKit 27.2. Exact stable browser and OS versions on user devices remain unverified.
  - Design for the phone-sized touch screen first. Every screen appears and is playable by touch on a phone.
  - Serve on loopback by default. Link-sharing on another device uses the same server address reachable by both devices.
- ARCH-3 [o] Verify puzzle invariants, independent room participants and the solo and room flows with deterministic checks. `pnpm test` runs the typecheck, lint, format check and Vitest projects (→~ARCH-11).
  - prepare: `pnpm run --if-present setup`
  - task, before each done commit: `pnpm run --if-present typecheck`
  - Run the focused tests that cover the changed behavior and the task's acceptance.
  - batch, once on the final integration candidate before code push: `pnpm test`
  - No automated browser E2E before production (→=ARCH-2): none is written, listed at any stage, or run locally or in CI, and no session starts a browser test. From production a minimal set runs in CI only (→=ARCH-11) ← each push to `main` held the two browser suites for 15 to 35 minutes (measured 261215)
  - Observe a screen only where a task's acceptance names that observation.
  - CI runs `pnpm test` on pull requests and pushes to `main`, and it gates the deploy. Skip CI/CD on a push if every changed file matches `spec/**`, `**/*.md`, `.claude/**`, `.codex/**`, `.gusta-lock.json` or `botlab/**` ← documentation and these tools are outside the product build and test inputs
  - Pushes of other branches run no workflow. The integration gate runs `pnpm test` on its candidate before landing
- ARCH-4 [o] For every game derived from a reference, record verification evidence before implementing its rules.
  - Record the episode and time or a direct rules reference alongside each core mechanic. Mark which facts were observed in the footage, stated in the rules or subtitles, supplied by the owner, or established for this site.
  - Review footage for motion, visibility and timing when text sources leave those details unclear. Keep unresolved mechanics open. Request clarification before choosing an unresolved rule that changes play or the outcome, while continuing the independently confirmed work.
  - State the site's original puzzles, settings and scoring alongside the reference. Make any change to a referenced core mechanic explicit before implementation.
  - Write a browser acceptance scenario directly from the evidence and the owner's corrections. Follow it through input and outcome, in addition to checking internal scoring or generated data.
- ARCH-5 [o] Use the site design system for shared visual primitives. →! DESIGN
- ARCH-6 [o] The site is a TypeScript strict pnpm workspace at the repository root ← one language keeps each rule in one place for server, browser and bots
  | path | role | imports |
  |---|---|---|
  | packages/engine | game rules as pure functions over plain data | nothing |
  | packages/contracts | zod schemas and inferred types for messages and per-viewer views | engine |
  | apps/server | rooms, timers, persistence, HTTP and WebSocket | engine, contracts |
  | apps/web | the browser app | contracts; engine only for display helpers |
  | word-similarity | offline Python library that scores how strongly one Korean word evokes another, from versioned sources and a coefficient profile | nothing in this repository |
  - Node 24; pnpm pinned in packageManager, never npm or yarn installs; ESLint and Prettier
  - I/O (database, sockets, clock, randomness) lives in apps/server and is injected; engine and contracts never import it
  - word-similarity holds no game rule and can move to its own repository with its folder. Callers pass it the vocabulary, the target words, the source paths and the profile. Its coefficients are profile data, not code.
  - apps/server/word-data holds the Hidden Word side: the answer pool, presenter clues, broadcast clues, score editions and the build that calls word-similarity. At run time the server reads only the built edition files and runs no Python. →~GAMES-16
- ARCH-7 [o] Each game's engine is deterministic over serializable state
  - state is JSON-serializable plain data, the seeded RNG state included; no clock, Math.random or I/O inside the engine; the caller passes `now`
  - create(options, seed) → state; act(state, seat, action, now) → next state or a rejection reason; advance(state, now) → next state and the next deadline; view(state, viewer) → that seat's or a spectator's view
  - each game exports an engine version, raised on any change to its rules or views ← golden records and later replays pin a version
  - the seeded RNG reproduces the sequence the golden records were made with, so a seed replays the same game →=ARCH-11
- ARCH-8 [o] The server is authoritative and pushes views over WebSocket ← removes the 400 ms polling
  - HTTP (Hono) under /api for health, the room list and room creation; one WebSocket at /ws per open app; every message is validated with packages/contracts
  - after each accepted action or time step the server sends every connected viewer its whole new view; a connecting or reconnecting client receives its current view, never deltas ← a view is 0.5–2 KB gzip (measured 261207)
  - each room keeps one timer at its next deadline; bots and countdowns advance from it, never from client requests
  - identity: a random device ID in localStorage (key `brain-games-device`), a random tab ID in sessionStorage sent with `hello`, plus a per-seat token issued at join →!PLAY-13
  - a tab keeps its tab ID only across a reload of itself; any other page load (new, duplicated or restored tab) makes a new one ← a duplicated tab copies sessionStorage
  - one connection holds a seat at a time: a `hello` with the holder's device and tab ID takes the seat over and the earlier connection receives `seatHeld`; any other tab ID receives `seatHeld` while the holder stays connected →!PLAY-13
  - liveness: the app sends `ping` at a fixed interval and at once when the tab is shown again or the network comes back; the server answers `pong`, also before `hello`; with no server message within the reply window the app drops that socket, ignores its late messages and reconnects →!PLAY-15 ← browsers cannot see the server's protocol pings, and a half-open socket stays open without views
  - a request that fails outside the room rules is logged and refused to its sender; it never ends the process ← one room's fault would otherwise drop every room's connections
  - a room whose own step fails outside the room rules — its timer, its restore at boot, or building a view, the view sent again after a refused request included — is logged and removed without a result, and everyone in it hears `closed` with the reason `fault` and returns to the room list with `게임을 이어갈 수 없어 방을 닫았어요`. The process, the boot and every other room go on ← a stored game whose score edition is gone, or an engine fault, would otherwise stop the boot or freeze its players (owner 261210)
  - the web app that fails to draw the room screen leaves that room and returns to the room list with `화면을 그리지 못해 방에서 나왔어요`; any other screen that fails shows `화면을 그리지 못했어요` with a reload button, never a blank page
  - the server sends its build version on connect; a web build with another version reloads at its next screen change →!PLAY-14
  - limits: at most 200 rooms; IDs of 1–16 characters; a room is removed 12 hours after its last change
- ARCH-9 [o] Rooms, and later records, persist in PostgreSQL ← a relational base for records and ratings later
  - PostgreSQL 17 container on the same VPS, memory capped at 128 MB; before its first deploy the VPS's free memory is checked, and if it does not fit, work stops for the owner to raise the plan
  - each room's state is written after every change (one JSON row per room) and restored at server boot with its timer re-armed, so a deploy keeps rooms in play
  - schema and queries through Drizzle ORM; generated SQL migrations are committed and applied before the new server takes traffic
  - daily pg_dump kept 7 days on the VPS; no player data leaves the VPS
- ARCH-10 [o] The web app uses React 19 with Vite, Zustand, Tailwind v4 beside the ported design-system CSS, Motion, three.js through react-three-fiber and drei, and Base UI ← the server sends whole views, which fits state-to-screen rendering, and these are the most mature 3D and animation integrations →!ARCH-5
  - three.js loads only on screens that draw 3D
  - keep site.webmanifest's install metadata; no service worker ← a cached shell would fight the version reload, and offline play is out of scope
- ARCH-11 [o] Workspace tests
  - Vitest projects: engine (rules, and the golden records recorded from the first site as fixtures that each game reproduces), contracts, server integration (rooms, timers, snapshot and restore, reconnect) against in-process PGlite
  - Playwright E2E drives the built web against a real server, with several browser contexts for multi-seat play. It is a production-stage check: from production a minimal set runs in CI only, on Chromium and WebKit ← WebKit stands in for Safari (→~ARCH-2)
  - Before production the existing specs under `tests/e2e` stay in the repository unrun, and no new spec is written (→=ARCH-3)
  - Before production a game's ARCH-4 browser acceptance is checked through focused deterministic tests of its rules, views and web model. It may become a Playwright spec at production
- ARCH-12 [o] Production serves web and server from the Seoul VPS; Cloudflare is DNS only with the proxy off ← measured 261207 from a Korean network: through Cloudflare (served from LAX) about 300 ms per API request, direct to the VPS about 5 ms
  - containers: static (the built web), api (apps/server), db (PostgreSQL); the shared edge Caddy routes `/api/*` and `/ws` to api and everything else to static, on one origin
  - on pushes to `main` covered by →=ARCH-3, the deployment workflow runs checks → images → migrate and roll out api and wait for its health check → roll out static; a push that leaves apps/server and packages/ untouched never restarts api
  - outside the workflow, by hand: the edge Caddy fragment and its domain variable in /srv/edge, and the DNS records
  - a scheduled workflow checks the health endpoint every 30 minutes and a failed run notifies the owner through GitHub; logs stay in Docker on the VPS; no external error tracking
- ARCH-13 [x] Build the workspace beside the legacy site and switch the domain once ← done: the domain serves the workspace and the legacy site is removed
- ARCH-14 [o] Secrets and paid external calls stay in apps/server ← the repository and the web bundle are public →!ADMIN
  - api reads `ADMIN_PASSWORD_HASH`, `ADMIN_TOKEN_SECRET` and `OPENROUTER_API_KEY` from its environment; deploy/next/compose.yml passes each from the VPS `.env` when set. None is committed, logged or sent to a client
  - the admin password exists only as a salted scrypt hash: a committed default that `ADMIN_PASSWORD_HASH` replaces. Admin login runs over the WebSocket after `hello`, with failed attempts limited
  - admin status is an HMAC token bound to the device ID, kept in localStorage `brain-games-admin` beside the device ID and sent with `hello`; a connection whose token checks out is admin until it logs out →!ARCH-8
  - OpenRouter, its decision API and its chat completions API alike, is called only from apps/server, through one injected decision client with a timeout; engines stay pure and synchronous and expose the legal options, the AI question with its option texts and shortlist, and the built-in move →=ARCH-6 →=ARCH-7 →~ADMIN-8
  - Exception: the research scripts in word-similarity/pilot may call a language model, only when a person runs them, with the key from the environment and a spending cap. The site, the library's scoring code, tests and CI never run them ← labelling training pairs is offline work, not a part of any match
  - without `OPENROUTER_API_KEY` the server starts and serves every room; each decision reports a missing key
  - tests and CI use a fake decision client or an injected `fetch` and never call a real OpenRouter API

- ARCH-15 [o] Pictures of the web app are listed, built and checked from files in the repository →~DESIGN-19 →~DESIGN-20
  - `apps/web/art/inventory.json` lists every image under apps/web/public with each place it is drawn: the frame, its shown pixels, the largest and smallest CSS size, whether it is whole, sliced, texture or scene, and a verdict of `ok` or `fix`. A change that adds, removes or resizes a picture updates it.
  - Sliced frames, called kits, are built by `apps/web/art/build_ui_kits.py` from committed corner, edge, middle and ornament pictures. It writes one lossless or high-quality WebP per kit, the manifest `apps/web/public/assets/ui/ui-kits.json` and the CSS variables that draw each kit with `border-image`.
  - The build is an offline Python tool using Pillow. The site, tests and CI never run it; its outputs are committed ← no new dependency for the app
  - New art is drawn with Codex image generation, with no lettering inside it →=DESIGN-11. Raster art ships as WebP with transparency; a flat sign may be SVG.
  - A web unit test reads the image files, the inventory and the kit manifest and fails on an unlisted image, a missing file, too few pixels, a too small corner or a sliced surface without a kit. Entries marked `fix` are reported and do not fail it, until the last one is gone.
  - Every image stays behind `--theme-asset-image`, so an image-free theme requests none →!DESIGN-14

- ARCH-16 [o] Text sizes and the room for words are shared CSS variables, checked from files in the repository →~DESIGN-21 →~DESIGN-22
  - `apps/web/src/styles/design-system.css` defines the steps `--type-tight`, `--type-note` and `--type-body` and the larger ones above them. A `font-size` or `font` uses a step, or a `max()` or `clamp()` whose lower limit is a step. `em`, `%` and container units stand only inside such a limit ← a size taken from the parent multiplies down unseen
  - A table that is zoomed exposes its factor as `--stage-zoom`, and its steps are divided by it.
  - Each kit declares in its `kit.json` the inset at which words may start on each side, measured from its art. `build_ui_kits.py` writes it to `ui-kits.json` and to the variables `--inset-<kit>-top`, `-right`, `-bottom` and `-left`. A box drawn with a kit takes its padding from them, plus the size variables of the ornaments it carries. →=ARCH-15
  - A web unit test reads the CSS and fails on a text size below its limit, a kit box whose padding is smaller than its insets and ornaments, and a fixed height smaller than its lines of text. It computes from declared values and starts no browser ← ARCH-3 allows no browser test before production
  - Existing violations are listed one by one in `apps/web/art/text-debt.json`. A new one fails the test, a repaired one must leave the list, and the list ends empty and is removed.

## chg
- r19 261222 ARCH-16+ shared text steps and kit insets as CSS variables, with a unit test over the CSS and a shrinking list of existing violations.
- r18 261222 ARCH-15+ picture inventory, offline kit build with manifest and CSS variables, Codex-drawn art and the unit test over them.
- r17 261215 ARCH-3✎ ARCH-11✎ Playwright on Chromium and WebKit in CI on every push to `main` until launch, new specs checked for discovery at the task stage → no automated browser E2E before production, a minimal set in CI only from production; existing specs stay unrun and no new spec is written.
- r16 261213 ARCH-14✎ OpenRouter only from apps/server → also from hand-run research scripts in word-similarity/pilot, with an environment key and a spending cap.
- r15 261213 ARCH-6✎ four workspace packages → also word-similarity, an offline Python library with no dependency on the game, called by the Hidden Word build in apps/server/word-data.
- r14 261212 ARCH-2✎ unspecified stage→beta with unchanged browsers and review at launch. ARCH-3✎ ARCH-12✎ skip docs-only pushes→also skip tooling-only and mixed docs/tooling pushes. ARCH-11✎ Chromium in batch→CI only until launch.
- r13 261210 ARCH-8✎ a failing request is refused and the process goes on → also a room whose timer, boot restore or view fails closes alone with `closed` reason `fault` and the app returns to the room list; a room screen that fails to draw leaves its room, any other screen offers a reload.
- r12 261210 ARCH-3✎ CI on every push and pull request → on every push to `main` and every pull request; other branch pushes run no workflow.
- r11 261208 ARCH-14✎ the decision API only, engines expose legal options and the built-in move → the decision API and chat completions behind one injected client, engines also expose the AI question, option texts and shortlist; tests may inject `fetch`, still never a real API.
- r10 261208 ARCH-14+ server-only secrets (admin password hash, admin token secret, OpenRouter key), admin token in `hello`, decision API only behind an injected server client; tests use a fake.
- r9 261208 ARCH-8✎ device ID key `brain-games-id`→`brain-games-device`; any held seat → `seatHeld` became same device and tab ID takes the seat over; added a tab ID in `hello`, app-level `ping`/`pong` liveness, and a failing request no longer ends the process.
- r8 261208 ARCH-3✎ batch `pnpm test` and local e2e before push → `pnpm test` only; until launch e2e runs only in CI and its result is read after the push to main.
- r7 261208 ARCH-1- legacy buildless site removed. ARCH-13- side-by-side build and one domain switch done. ARCH-3✎ CI `pnpm test` and e2e:ci both on every push → `pnpm test` gates the deploy, e2e:ci in its own workflow until launch. ARCH-6✎ ARCH-7✎ ARCH-8✎ ARCH-11✎ ARCH-12✎ legacy and cutover wording dropped; golden records stay as fixtures.
