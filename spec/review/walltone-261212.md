# REVIEW walltone-261212
> st:converted@261212 | scope:apps/web | at:2b795a0 | base:ARCH@14

## summary
Use Wall Go 2 materials across the illustrated game tables. Fill the gaps in the playable objects of 13 of the 31 games.

## findings
- F1 [o] P3 apps/web/src/play/styles/tabletop.css:120–155,270–317,536 and tables.css:3–11, match/styles/match.css:2–8,57–64,1667–1681, games/garden/garden.css:4–10 and games/spot-diff/spot.css:2–5 use unrelated brown, purple, grey or flat backgrounds across tables ← one shared material lets the game art stand out →T393
- F2 [o] P3 apps/web/src/match/styles/match.css:156–169,209–239,320–366,430–465,873–876 draws the Card Janggi pieces and cards, Memory Poker and Secret Code stock and backs in CSS ← boards and props atlases already supply their materials →T394
- F3 [o] P3 apps/web/src/match/styles/match.css:43–54,471–505,877–918 draws the paper, pieces, rails and equation blocks as solid shapes or gradients ← distinct printed and cut materials would separate objects from the empty spaces →T395
- F4 [o] P3 apps/web/src/match/match-art.ts:219–252 has no artwork for the room and vault stages in packages/engine/src/games/vault.ts:430–451,475–523,574–583 ← new location pictures must preserve the reveal order →T396
- F5 [o] P3 apps/web/src/match/match-art.ts:219–252 omits those vault states and the vote, captain and token controls in packages/engine/src/games/branch-choice.ts:1208–1225,1320–1331,1344–1361 ← the view already distinguishes actions without changing the server →T397
- F6 [o] P3 apps/web/src/games/symmetric/SymmetricGame.tsx:363–394,492–499 and symmetric.css:91–108 give the tiles a gradient and the buzzer a plain button ← surface grain and a buzzer picture can follow the exact polygons →T398

## notes
- Scoped delegation through 23:00 KST on 261212. The owner requested the Wall Go 2 look and resources for all CSS-only games. Catalog boundary is Wall Go 2. Boundary-classic is the season 2 variant. DESIGN r18 covers this request.
- Base 2b795a0c6901e4f237465fbfee4601b595ea157f. Read-only scouts /root/table_scout supplied F1–3 and F6, /root/props_scout supplied F2–6 and the catalog split. The coordinator checked the cited declarations, game data, frame lists and renderer. No open PRs or conflicting active tasks. T238 and T319 remain outside scope. Preserve all existing spot files, game rules, public and hidden state, messages, controls and checks.
- Approved for the task paths below. Stop and return a finding if a server contract, puzzle hint or hit target would change. Revert each independent presentation change on a failed check. New art stays outside the pre-existing matches atlases.
- Task check for each unit is `pnpm run --if-present typecheck` plus the focused checks in its task. Compare the named CSS-only cases at the base with decoded resources on the same fixtures. Target all 13 game gaps and the shared table across 31. Preserve geometry, readable text, existing gameplay art, theme switching and reduced effects. Use isolated component fixtures for deterministic visual checks, with no app E2E scripts locally. The integration candidate runs `pnpm test` once. CI owns browser compatibility.
- F1 approved for T393 (40 min). Unify the default table and its seating and action areas across the catalog while keeping the Wall Go 2 reference intact. Use the exact touches, before and after criteria and commands in T393.table-materials.
- F2 approved for T394 (40 min). Use the existing Wall Go 2 pawn and printed card pictures in three games, including poker inside Either Or. Use the exact touches, before and after criteria and commands in T394.printed-cards.
- F3 approved for T395 (55 min). Apply real paper, cut tile, inset and rail materials to the seven grid and equation games, including embedded boards. Use the exact touches, before and after criteria and commands in T395.puzzle-materials.
- F4 approved for T396 (40 min). Create a small original atlas of the room, vault and revealed objects in the material and lighting of the Wall Go 2 table. Use the exact touches, before and after criteria and commands in T396.vault-pictures.
- F5 approved for T397 (45 min). Show the correct room object or revealed prop and illustrate Either Or ballots, representatives and tokens without changing a single move. Use the exact touches, before and after criteria and commands in T397.room-actions.
- F6 approved for T398 (35 min). Keep the free tabletop and exact geometry of Symmetry Puzzle while bringing its pieces and buzzer into the illustrated set. Use the exact touches, before and after criteria and commands in T398.symmetric-art.
