# REVIEW standings-261222
> st:converted@261222 | scope:apps/web/src/results apps/web/src/styles | at:ebeb0d3 | base:ARCH@19

## summary
Mark every winner and the player's own row in the final standings wherever the list is shown, and let the rows appear at once when motion is reduced.

## findings
- F1 [o] P2 apps/web/src/styles/effects.css:111 and apps/web/src/results/Results.tsx:20: bug: the winner's gold ring is keyed to `#standings li:first-child`, not to the rank ← in a shared win (공동 우승) the second winner is drawn like a loser →T502
- F2 [o] P2 apps/web/src/play/styles/table-materials.css:3,47–50: bug: the mark of my own row is nested under `:root[data-theme]:not([data-image-free]) #game:not(:has(.wall-table))` ← the result sheet is drawn outside `#game`, so on a narrow window, in Wall Go and in the terminal and editor themes my row carries no mark →T502
- F3 [o] P3 apps/web/src/styles/effects.css:106–110,173–178 and apps/web/src/styles/modes.css:112: with reduced motion the stagger delays of `#standings li`, `.tour-standings li` and `.tour-ranking li` stay while their duration is cut ← rows stay hidden and then pop in one by one →T502

## notes
- Yammy run dsnux5h1, owner request of 261222: raise the design completeness of the site for five hours, level ux. Base ebeb0d3c1efe209c950faf57900622d7904f5f9c. Candidate 1 of the run: one independent choice, the final standings.
- A read-only scout reported F1–F3. The coordinator read effects.css:106–111 and 173–178, Results.tsx:16–44, results-model.ts:99–161, table-materials.css:1–50 and Tournament.tsx:148–155,308–312. `ResultRow.rank` is already a competition rank and both models give 1 to every winner, but the list emits only `data-me`. Nothing was seen on a screen: no browser runs before production (ARCH-3), so how the sheet draws the rows is inferred from the selectors.
- Adopted locally under the direct gusta-self-improve invocation (FORMAT, autonomous improvement). Allowed: `data-rank` on each row, the ring keyed to rank 1, a mark for my row that does not depend on `#game`, the table or the image setting, and no delay under reduced motion. Kept: the `#standings` id, `data-me`, row text and order, the fold of per-game scores, the tournament lists' looks, every size, padding and font (T482 owns those), DESIGN-14 and DESIGN-16. Allow 40 minutes. Checks are in T502. The owner compares screens at selection: a three-seat game ending in a shared win at 390 px and 1280 px in the default and terminal themes.
