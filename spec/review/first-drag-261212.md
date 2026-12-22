# REVIEW first-drag-261212
> st:converted@261212 | scope:apps/web/src/styles tests/e2e/games | at:249ecb0 | base:ARCH@14

## summary
Keep the first deal in position when entering a game with reduced motion. The first Chromium run on the new artwork missed a private card drag.

## findings
- F1 [o] P2 apps/web/src/styles/effects.css:184–186: bug: applying a positive transition duration to every element under reduced motion starts width and flex transitions on game entry ← the first card and the target can move across the table between pointer sampling and the press →T399
- F2 [x] P3 tests/e2e/games/card-program.spec.ts:23–31 reads coordinates immediately after visibility checks ← the first slot can still be outside the temporary compact layout

## notes
- Follow-up within the 23:00 KST delegation. Base 249ecb0da8912d26bbedccac0cdd1ecaf7c27273. [Chromium failure](https://github.com/hetarho/devils-plan/actions/runs/48969273735/job/150616114636) at card-program.spec.ts:48. The room players opt into reduced motion at tests/e2e/players.ts:16.
- /root/trace found that the hand was sampled at (207,420) and the slot at (207,528) as the board changed from 225px to 379px. The press missed the card. Both atlases loaded first. The coordinator checked the frames and input events in 2-trace.trace:252–290 and 2-trace.network:41–42. /root/cards reproduced the first compact render with the play component and a pre-existing shell.
- F1 approved. The isolated mount kept a 1060px shell and 232px stage with flex-grow and width transitions instead of the final 1252px and 577px. Two reduced-motion drags sent no action. Both controls with normal motion passed. Zero transition duration restored all four actions. The coordinator checked the measurements in frames-current.jsonl. Limit the change to apps/web/src/styles/effects.css and reduced-motion entry. Preserve final layout and ordinary animation. Target exactly one correct action from the first frame, no moved slot on entry and no fixed waits. Run the focused checks in T399 and the unchanged E2E on CI. Allow 25 min.
- F2 declined. Waiting on settled coordinates in the test alone would leave a visible problem at entry. Retain all coverage and the original first drag.
