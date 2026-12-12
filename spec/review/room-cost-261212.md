# REVIEW room-cost-261212
> st:converted@261212 | scope:apps/server/src | at:23f4bc2 | base:ARCH@14

## summary
Reduce repeated room work without changing results, ordering, private fields or expiry policy. Separate disconnect failure policy from performance.

## findings
- F1 [o] P2 apps/server/src/match/runtime.ts:153–178,605–627: a quiz repeats cast.indexOf inside a seat scan and the live view looks up the same room player again ← the work repeats per recipient even though rooms/view.ts:18–56 already supplies grading data →T380
- F2 [o] P3 apps/server/src/rooms/lobby.ts:90–95,111–118: every room list reads two full store snapshots and then filters and maps ← rooms/ports.ts:29–40 copies the map for each read and the browser polls every 1200 ms →T381
- F3 [?] P1 apps/server/src/ws/hub.ts:378–381: bug: a throwing onAbsent skips release and connection removal on socket close ← ws/server.ts:57–60 invokes close outside the request failure path

## notes
- Local performance and code-quality delegation through 23:00 KST on 261212. Scout /root/quality at 23f4bc2e9ddf2aa307cb69ab228bbb221610fd83. Coordinator verified sources at 57a4dd1b. No active overlap. F1 keeps the match lifecycle together, unlike the rejected cohesion F17 split.
- Compare the same deterministic fixtures, register baseline and candidate counts and byte equality. No wall-time claim. `pnpm run --if-present typecheck` and focused suites per task. Revert per unit if counts or correctness fail. Shared gate `pnpm test`, E2E in CI.
- F3 is parked. modes/compose.ts:74–85 and match/runtime.ts:562–579 invoke an engine action on disconnect. A callback exception could reach the close listener. No incident was observed. ARCH-8 names timer, restore and view failures. Extending fault closure to an absence action would remove the room without a result. Confirm the intended disposition before altering failure behavior. Prefer guaranteed socket cleanup and isolating a failed room to keep the process alive. The alternative is to retain the room and log the error if the action is proven atomic.

- F1 approved for T380.seat-lookups (35 min). Reuse the grade inputs and hoist stable seat lookups within one view. Check with `pnpm exec vitest run apps/server/src/match/match.test.ts`. Evidence, target, exact paths and invariants are bound to T380.seat-lookups.
- F2 approved for T381.room-list-pass (30 min). Use one oldest-first snapshot for expiry and gathering the visible rooms. Check with `pnpm exec vitest run apps/server/src/rooms/lobby.test.ts apps/server/src/app.test.ts`. Evidence, target, exact paths and invariants are bound to T381.room-list-pass.
