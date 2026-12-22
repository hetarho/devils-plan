# REPORT 261211-cohesion
> mode:autopilot | host:ihaelam-ui-MacBookPro | from:2026-12-10T18:20:13Z | to:- | push:main

## done
- review/cohesion-261211: 3 read-only scouts (engine, web/server, recorded token cost) on base 740f886; F1–F13, F20, F21 adopted, F14/F15 left [?] for the owner, F16–F19 rejected
- task T348: completed · claude/sonnet@medium (256052d4) — market view numbers through one cached `Intl.NumberFormat('ko-KR')`
- task T349: completed · claude/sonnet@high (fac8221b) — Wall Go engine split into boundary/{board,bot,rules,ai-seat}.ts; boundary.ts 1,299 → 143 lines
- lane engine-shared T350 T351: completed · codex/gpt-6.1-terra@medium (5f991e69) — `ViewBoard`/`ViewCell` and `at` defined once; symmetry and fence-puzzle modules moved into their games' folders
- task T352: completed · codex/gpt-6.1-terra@high (7ee3f455) — Hidden Word word-data edition registry in word-compass/words.ts
- task T353: completed · claude/sonnet@high (9aff94a5) — one `screen.tsx` entry per own-screen game; PlayRoom.tsx 496 → 173 lines
- task T354: completed · codex/gpt-6.1-terra@high (fe5aef37) — `@archive/engine/display` entry for the web and contracts, lint-enforced
- task T355: completed · codex/gpt-6.1-terra@high (81194236) — 하나와 스물, 외로운 숫자 and Draw Limit code out of match-view.ts (2,231 → 1,506 lines)
- task T356: completed · claude/sonnet@medium (50ac9326) — per-game art rules out of match-art.ts (440 → 252 lines)
- task T357: completed · claude/sonnet@high (cd36c839) — `pnpm calibrate:sweep` measures several values of one knob per command and restores the file
- lane web-screens-2 T358 T359: completed · claude/sonnet@medium, claude/sonnet@high (18e8978a) — screen-entry contract hardened; per-game selectors in select.ts so game models leave the first download
- task T360: completed · codex/gpt-6.1-terra@medium (2690d970) — golden replays for 하나와 스물, 홀드 비드 and 외로운 숫자
- task T361: completed · claude/sonnet@high (e31ba1d6) — hi-lo.ts split into hi-lo/{cards,model,bot,view}.ts (1,439 → 825 lines) under T360's golden replay
- task T362: completed · claude/sonnet@medium (c0ced15e) — lint forbids the engine root in contracts and engine subpaths other than display in the web; hold-bid screen imports its selector module
- landing 1: T348–T362 landed and pushed as d513b3b9 through the joint gate (05:32 KST)
- task T363: completed · claude/sonnet@high (a5ba5e52) — Wall Go, Gem Black Market and Gradation web models derive their view types from contracts (163 mirrored lines removed). It took 4 worker rounds: each review found one more field where the contract and the web type differ, and the last round compared every field
- landing 2: T363 and this report landed and pushed as f5532c17 (05:49 KST)
- task T364: completed · claude/sonnet@high (5451a58b) — Symmetric, Hold-bid and Auction Mosaic web models derive from the contract view types too. Their 11 drifting fields were found in one pass and kept as web types. Only observation-model.ts still casts `as unknown as`. The worker overwrote its impl notes while filling the result, and the coordinator restored the contract text from 0acd4104
- task T365: completed · claude/sonnet@high (d1163d1c) — Hidden Word views and shared types moved to word-compass/{view,model}.ts; word-compass.ts 1,114 → 614 lines (1,204 at the start of the run)

## decided
- 261210 decided review/cohesion-261211 T348 T357: which scout findings to adopt → F1–F10 as T348–T357. They are behaviour-preserving moves and additions with fast checks and a one-commit rollback (alt: fewer, larger tasks | only engine or only web) — the owner's direct invocation delegated bounded local adoption; wide touches in T349–T354 are mechanical per-file edits
- 261210 decided T354: a type-only engine-root import in spot-diff/spot-model.ts was outside the touches → allow a second file-level lint exception beside SpotGame.tsx (alt: widen touches | drop the lint rule) — type-only, no bundle cost, spot-diff belongs to T238/T319
- second to fourth waves (F11, F13, F20, then T362 for F21, T363 for F12, and T364/T365 to finish F12 and F5): the first wave integrated well inside the budget. F13 only adds the golden fixtures ARCH-11 already requires of every game; F20 and F21 come from the independent deep reviews of T353 and of T354/T358/T359
- execution: the headless runner (`work run --autopilot`) did implementation and review so that GUSTA records each run's tokens. The coordinator added deep native reviews where the runner's reviews were too short (see checks)

## parked
- review/cohesion-261211 F14: a committed layout probe on a running stack. T328 spent 32 turns, about 6.5M processed input, on per-run rebuild probes. This would reverse T327's scratch-only choice; the owner decides (gusta-improve candidate)
- review/cohesion-261211 F15: task briefs of the costliest units are 87–107k characters against the 40k budget, 28–38% of each unit's input:
  - GAMES-23 and GAMES-16 pull 20–30k of GAMES decisions into layout tasks by canonical links
  - ARCH-14 brings in about 11k of ADMIN
  - DESIGN is always included in engine-only tasks
  - the inbox (166 lines) adds 16–31k

  The doc structure is the owner's call (gusta-doc-review, gusta-improve, or cfg `always` per domain)
- T363 limits: the contract schema and the web type disagree on 7+ fields of the three pilot views. Examples: Gradation `help` is required in the schema and optional on the web; Wall Go `size` is `z.literal(7)`, and `round` infers `number` against the web's `1 | 2`; `turn` comes from the loose match view, not the game schema. The web kept its types. Which side is right is a contract question for the owner. T364 found 11 more such fields in Symmetric, Hold-bid and Auction Mosaic, for example `help`/`rules` required in the schema, `phase` an enum, and the hold-bid seat `rank`/`budgetMs` absent on the web

## checks
- per unit, on each merged candidate: `pnpm test` (typecheck, lint, format check, Vitest engine/contracts/server/web including golden replays) passed before every integration. Two first integrations (T349, T355) failed `format:check` and were fixed and re-reviewed. After that the group's task-stage check became `pnpm run --if-present typecheck && pnpm run format:check && pnpm run lint`
- measured effects:
  - market views 465.9 ms → 36.4 ms per match, with all 675 seat and spectator views JSON-identical across seeds 1, 7 and 42 (T348 probe)
  - web first download (main plus preloaded chunks) 263.96 → 224.24 kB gzip (−39.7 kB); main chunk 237.21 → 189.28 kB gzip; Wall Go/Hidden Word engines and all model modules out of the main chunk; 0 `INEFFECTIVE_DYNAMIC_IMPORT` warnings (deep review build at 71b0d957)
  - line counts an agent reads for one game: boundary.ts 1,299 → 143, hi-lo.ts 1,439 → 825, word-compass.ts 1,204 → 614, match-view.ts 2,231 → 1,506, PlayRoom.tsx 496 → 173, match-art.ts 440 → 252, engine shared/ (non-test) 4,069 → 2,415
  - `pnpm calibrate:sweep` printed the same figures as simulate for the current hold-bid value and left `git status` clean (T357)
- recorded token use of this group (`.git/gusta/v1/observe.jsonl`): 35 runs for T348–T361 used 27.5M processed input, workers 18.3M and reviewers 9.2M. All 52 runs for T348–T365 used 38.5M, workers 28.0M and reviewers 10.6M, and 5 runs have no figure. T363 alone took five worker rounds, 6.3M. For T348–T361, worker runs 0.8–2.1M each, against a 3.5M median for the 123 earlier unit and worker runs. The tasks differ, so this is context, not a controlled comparison
- independent review: the runner's reviewers took 18–27 s on most units, and one ran nothing because its checkout had no node_modules. The coordinator ran two deep native reviews:
  - T353: approved; 13 screens equivalent, same chunks, 4 P3 → T358
  - T354/T358/T359: approved; tsc, web/contracts Vitest and eslint pass; bundle measured; 3 P3 → T362

  Engine refactors rely on the golden replays inside `pnpm test`
- joint gate (landing 1): `pnpm test` passed on candidate d513b3b9 in 91 s; landed and pushed to main. Three integration-stage agent checks (T353 browser play, T354 server project, T355 final gate) were handed off as not-run: the server project ran inside the gate's `pnpm test`, and browser play is the E2E workflow's
- CI/CD on d513b3b9 (run 48641255098): success, deploy included
- E2E on d513b3b9 (run 48641255115): chromium success; webkit cancelled by the next push
- joint gate (landing 2): `pnpm test` passed on f5532c17 in 84 s; CI/CD 48644354879 success (test, build, rollout); E2E 48644355190 success (chromium, webkit)
- agent acceptance: not applicable (no screen or rule change; no computer-use criterion in any task)
- joint gate (landing 3, T364/T365 and this report): `pnpm test` passed on 18971850 in 86 s; landed and pushed to main
- CI/CD on 18971850 (run 48649826364): success (test, build, rollout)
- E2E on 18971850 (run 48649826381): chromium success; webkit 37/39 at first. spot-diff (`data-phase` stayed `observe`) and circuit (click on 공개 확인 timed out at 3 s) failed. Neither touches this landing's files (three web models, contracts, word-compass). spot-diff also failed on webkit in 4 E2E runs on 12-10 before this session. The failed-job rerun (attempt 2) passed 39/39 on webkit, so both are flaky, not regressions
- the runner's reviews of T363–T365 again took 18 s each. T364 changes types only (typecheck covers it), and T365 is code motion under the Hidden Word golden replay

## next
- the webkit E2E for spot-diff fails often (5 of the last 8 completed runs). A task to stabilise its phase wait is the next candidate (inbox suggest)
- F12 is done except observation-model.ts. Whether the contract schema or the web types are right for the 18 drifting fields is the owner's call; F14/F15 also wait for the owner
- `pnpm calibrate:sweep` is new: the next calibration task (T319) can measure whether it cuts the edit-and-run turns
- does any acceptance criterion in T348–T365 miss a scenario you care about, or expect the wrong thing?
