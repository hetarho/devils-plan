# REVIEW cohesion-261211
> st:converted@261211 | scope:packages/engine apps/web/src apps/server/src packages/contracts/src | at:740f886 | base:ARCH@13

## summary
- Each game engine is one file with labelled sections, so the cost is size rather than tangling. The Wall Go engine (`boundary.ts`, 1,299 lines) is the file agents read most across the recorded unit logs, and 9 of its last 13 named commits changed only its bot or AI-seat code.
- Adding a game that draws its own screen needs edits in six places in `PlayRoom.tsx` plus the screen list. The shared match renderer (`match-view.ts`, 2,231 lines) gains a block of code each time a game gets a custom board. The web imports the engine root, which pulls the Wall Go and Hidden Word engines into the first download.
- In the recorded runs, calibration knob searches (one value per edit-and-run) and per-run browser probes are the largest avoidable agent costs. The task brief is 28–38% of each top unit's input and is over the 40k-character budget in every top unit, because of the spec documents' structure.

## findings
- F1 [o] P3 packages/engine/src/games/market.ts:197: every number in a market view is formatted with `toLocaleString('ko-KR')`, 73 calls per view ← an 8-seat expert match spends 127 ms on views; a cached `Intl.NumberFormat` gives identical strings in 10 ms →T348
- F2 [o] P2 packages/engine/src/games/boundary.ts:613-876,997-1250: the heuristic bot and the AI-seat options share one 1,299-line file with the rules and the view ← it is the file agents read most across the unit logs (159 reads in 27 runs), and most of its changes touch only the bot or AI-seat code →T349
- F3 [o] P2 packages/engine/src/games/memory-hands.ts packages/engine/src/games/gradation.ts:91-98 packages/engine/src/games/equation-code.ts:87-94: the shared `ViewBoard`/`ViewCell` types live in one game and are copied into two more; an identical `at` helper is copied into seven game files ← a type change or a fix to the helper must find every copy →T350
- F4 [o] P3 packages/engine/src/games/shared/symmetry-rules.ts packages/engine/src/games/shared/symmetry-sets.ts packages/engine/src/games/shared/fence-puzzle.ts: about 1,670 lines in `shared/` serve exactly one game each ← agents looking for genuinely shared code read single-game modules →T351
- F5 [o] P2 packages/engine/src/games/word-compass.ts:58-153,316-324: the word-data edition registry (a module-level Map with its loaders) sits in the 1,204-line Hidden Word rules file ← 6 of the last 11 commits to that file were data/edition tasks that need none of the match rules →T352
- F6 [o] P2 apps/web/src/play/PlayRoom.tsx:6-27,41-112,167-298,301-328,341-354,396-494: each own-screen game is wired in six places (import, `lazy()`, callback, selector, placeholder chain, JSX branch) besides `games/index.ts` ← a past task missed this file (observe note on T307), and every new screen grows a 13-way ternary →T353
- F7 [o] P2 packages/engine/src/index.ts:15-56 apps/web/src/games/index.ts:1: the web and contracts import the engine root, which statically re-exports the Wall Go and Hidden Word engines and spot-layer data, so they ship in the main chunk (722.55 kB, 237.21 kB gzip; the build warns `INEFFECTIVE_DYNAMIC_IMPORT`) ← ARCH-6 allows the web only display helpers, and nothing checks it →T354
- F8 [o] P2 apps/web/src/match/match-view.ts:237-360,403-972: the Draw Limit cue and the 하나와 스물 and 외로운 숫자 boards (about 700 lines) live in the shared renderer ← 4 of its last 10 commits added a game block, and a task on one game reads the whole file →T355
- F9 [o] P3 apps/web/src/match/match-art.ts:277-440: 11 `gameId ===` branches choose per-game art in one shared file ← a single game's art task reads all of it; `games/word-compass/word-art.ts` already shows the per-game form →T356
- F10 [o] P2 packages/engine/calibration/simulate.ts:388-442: a calibration run measures one value, so agents tune a knob by editing a constant, running and reading, 10–25 turns per search ← 32 runs made 286 simulate calls, 114 of them edit+run, about 32M processed input tokens →T357
- F11 [?] P2 apps/web/src/play/PlayRoom.tsx:6-27: PlayRoom imports each game's selector from its model module, so all 12 model modules (about 21.8 kB gzip, estimated) ship in the main chunk ← deferred: builds on T353's screen entries
- F12 [?] P2 apps/web/src/games/boundary/wall-model.ts:9-66 apps/web/src/games/gem-exchange/gem-model.ts:12-100 apps/web/src/games/gradation/gradation-model.ts: web models re-declare view types that contracts already define and cast with `as unknown as` (about 900 lines across 12 model files, estimated) ← a view-field change has to be made twice and nothing checks the copy; deferred: overlaps T354 on packages/contracts/src/index.ts
- F13 [?] P3 packages/engine/src/games/hi-lo.ts packages/engine/test/golden: 하나와 스물, 홀드 비드 and 외로운 숫자 have no golden replay, so a refactor of them cannot be shown byte-identical; hi-lo.ts (1,444 lines) is the next split candidate after that ← deferred to a later run
- F14 [?] P2 playwright.config.ts:27-34 spec/tasks/done/T327.gradation-table-header.md: layout probes rebuild and restart the stack on every run (about 1.6 min) and the probe kit is scratch-only by T327's choice; T328 spent 32 turns (about 6.5M tokens) on probes and polling ← a committed probe on a running stack would reverse T327's choice; the owner decides
- F15 [?] P2 spec/ssot/GAMES.md spec/ssot/ARCH.md spec/STATE.md: briefs of the top units are 87–107k characters against the 40k budget. GAMES-23 and GAMES-16 pull 20–30k characters of GAMES decisions into layout tasks by canonical links, ARCH-14 brings in about 11k of ADMIN, DESIGN is always included in engine-only tasks, and the inbox (166 lines) adds 16–31k ← this is 28–38% of each top unit's input; the doc structure is the owner's call (gusta-doc-review, gusta-improve)
- F16 [x] P3 apps/web/src/match/styles/match.css: split into per-game partials ← weak evidence (23 reads in 10 runs), cascade-order risk, overlaps CSS theme work
- F17 [x] P3 apps/server/src/match/runtime.ts: split the match runtime ← a cohesive lifecycle hub with 4 game-specific branches; the server is not on the add-a-game path
- F18 [x] P3 packages/engine/src/games: a factory for the 25 engine-object wrappers ← each wrapper differs in result, catch-up and seat mapping; low gain per task
- F19 [x] P3 apps/web/src: React memoisation ← every store read uses a narrow selector and timers re-render small components; no hotspot found

## notes
- Approval. The owner invoked gusta-self-improve directly on 261211 with a 4-hour budget (03:20–07:20 KST). They asked for code quality: cohesive, separated game engines; extensible web code; lower coupling, higher cohesion and performance; and lower agent token use, guided by GUSTA's recorded token use. That invocation delegates bounded local adoption to this run's coordinator (FORMAT autonomous improvement). The coordinator adopted F1–F10 because they are behaviour-preserving moves or additions with fast checks and a one-commit rollback. Integration is local to session branch `gusta-session-self-improve-cohesion-de776593` with no PR; landing follows SETTINGS land/push.
- Preserved contracts for every adopted finding: rules, views, wire, storage and RNG order unchanged; no engine version bump (ARCH-7); golden replays and the existing tests pass unchanged; the web keeps the same DOM, classes and sends; the bundle keeps lazy per-game chunks (ARCH-10).
- Evidence. Three read-only scouts ran on base 740f886.
  - Engine: per-view timing probe and `market.ts` probe; byte-identical views with a cached formatter.
  - Web/server: one `vite build` into a scratch folder; gzip and string search of `index-*.js`.
  - Token: 147 Claude unit logs (5,890 turns, 648M processed input) from `.git/gusta/v1/loops`, and the `vibe observe show` costliest units.
    - T328 21.7M processed input, T223 16.8M, T303 10.9M, T314 11.1M, T316 10.9M.
    - Most-read areas: the Wall Go engine (159 reads in 27 runs), `match-view.ts` with `match.css` (140 reads in 39 runs), and calibration files (173 reads in 18 runs).
    - Scripts and probes stayed in the session scratchpad.
- Considered and dropped without a finding:
  - Faster state cloning (measured 0.4–26 ms per whole match).
  - The Wall Go expert search (at most 36 ms per move; a line-for-line port).
  - hi-lo enumeration (11.6 ms per match).
  - Splitting `catalog.ts`/`levels.ts` (central tables by GAMES-21).
  - Splitting `GemGame.tsx` (one game).
