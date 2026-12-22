# REVIEW controls-261212
> st:converted@261212 | scope:apps/web/src | at:23f4bc2 | base:ARCH@14

## summary
Improve compact room lists, workspace fields, lobby feedback and the game setup touch target.

## findings
- F1 [o] P2 apps/web/src/screens/Rooms.tsx:267–310 and styles/style.css:448–461: a full 16-person room has 46 px for the occupancy, 51 px for admins ← unwrapped monospace digits can run into status or actions →T376
- F2 [o] P2 apps/web/src/themes/catalog.ts:39–46,64–71 and themes/workspace.css:54–67: terminal and editor field borders have low contrast on flat panels ← monochrome.css:15–38 uses the same dark stroke for controls and decoration →T377
- F3 [o] P2 apps/web/src/screens/Lobby.tsx:42–58,86–107: bug: a successful copy followed by rejection shows both the success label and a manual URL ← stale confirmation can mislead the host →T378
- F4 [o] P3 apps/web/src/styles/style.css:55,65,186 and screens/LevelSummary.tsx:168–184: the two-line summary aligns the button at the top of a taller space ← a clipped summary needs a usable details target →T379

## notes
- Local design and UX delegation through 23:00 KST on 261212. /root/visualaudit at 23f4bc2e9ddf2aa307cb69ab228bbb221610fd83. Orchestrator verified the cited rules and markup. No overlap with pending T238, T319 or other sessions. T379 follows T376 because both use the same sheet.
- Approval covers the exact task paths only. Require isolated reproduction before styling. Retain contracts, behavior and all CI checks. Verify actual theme tokens and styles, resolved fonts and fixed inputs. Record measurements for old and new. Revert each unit independently if its baseline fails.
- Run `pnpm run --if-present typecheck` with focused task checks. No local app E2E. Shared candidate runs `pnpm test` and the remote workflows own compatibility.

- F1 approved for T376.room-columns (25 min). Keep capacity, status, title, room code and actions distinct on narrow screens. Check with `pnpm exec vitest run --project web apps/web/src/screens/screens.test.ts`. Evidence, target, exact paths and invariants are bound to T376.room-columns.
- F2 approved for T377.form-contrast (30 min). Strengthen the field outline in terminal and editor forms while preserving the palettes. Check with `pnpm exec vitest run --project web apps/web/src/screens/screens.test.ts apps/web/src/ui/ui.test.ts`. Evidence, target, exact paths and invariants are bound to T377.form-contrast.
- F3 approved for T378.copy-state (25 min). Show one outcome for the latest copy attempt in the active room. Check with `pnpm exec vitest run --project web apps/web/src/screens/screens.test.ts`. Evidence, target, exact paths and invariants are bound to T378.copy-state.
- F4 approved for T379.details-hit-area (20 min). Enlarge the details button within the existing two-line picker space. Check with `pnpm exec vitest run --project web apps/web/src/screens/screens.test.ts`. Evidence, target, exact paths and invariants are bound to T379.details-hit-area.
