# REVIEW picture-props-261205
> st:converted@261205 | scope:public/match-view.js public/match.css public/heavy-view.js public/roulette-view.js public/style.css public/tabletop.css public/play.css public/tournament-view.js public/assets/matches | at:fe4f995 | base:ARCH@3

## summary
- Draw the physical objects of the game screens from generated picture atlases where they are still CSS boxes, plain buttons or text.

## findings
- F1 [o] P3 public/match-view.js:411–472 public/match.css:435–436: The generic match screen has no way to pick an atlas frame for a control or cell, and its one picture path stretches on non-square controls and paints over the label ← seventeen games draw every physical object as a gradient button. →T042
- F2 [o] P3 games/matches/hidden-word.mjs:311–314: Hidden Word shows its six envelopes and the five words inside as gold buttons ← the owner's example, and the first screen of every Hidden Word game. →T042
- F3 [o] P3 games/matches/arena.mjs:291 games/matches/private-cards.mjs:445 games/matches/workbench-pieces.mjs:329 games/matches/workbench-fence.mjs:162 games/matches/workbench-tower.mjs:394 games/matches/private-info.mjs:212,215: The buzzer of six games is a coloured text button ← one picture rule covers all of them. →T042
- F4 [o] P3 public/heavy-view.js:80–89,123,129–131,172–178,193 public/tabletop.css:319–345: Heavy 13 draws its rocks as grey boxes, its colour chips as text pills, its stands as coloured bars and the first-player mark as a text badge ← the game is about stacking rocks and shows none. →T043
- F5 [o] P3 public/roulette-view.js:60,85–101,113–131 public/style.css:381–445: Russian Roulette draws its signal tiles as numbered CSS discs, its hub as a CSS disc, its five tools as text buttons and its credit coins as numbered circles ← the dial is the whole table. →T044
- F6 [o] P3 public/tabletop.css:139–154,162,204–218 public/tournament-view.js:31: Point Gomoku stones and bet chip are radial gradients, Wall Go pawns are flat colour boxes, and the tournament seat chip counts pieces in text only ← small CSS-only changes once a shared atlas exists. →T045
- F7 [o] P3 games/matches/economy-hit.mjs:335–375 games/matches/private-info.mjs:199–218,231–253: HIT, STAY shows my cards, the reveal place, the deck and the chips as text cells and buttons, and Coin Trace its piggy banks, coins and reset button ← the frames are already in the props atlas and the F1 rule table makes each a few lines. →T046
- F8 [?] P3 games/matches/private-duels.mjs:34,191–228,522–547 games/matches/workbench-tower.mjs:363–416 games/matches/workbench-pieces.mjs:452–473: Gradation cups and number cubes, Equation Tower blocks and stands, Magic tiles and Equation Code lamps are text cells ← held: this run's time is spent.
- F9 [?] P3 games/matches/workbench-pieces.mjs:715–812 games/matches/economy-hit.mjs:345–359: The vault room objects and the per-player hands on the HIT, STAY table can only get pictures by matching Korean label text on the client or by new per-card cells from the server ← owner decision: the second changes the view the server sends.
- F10 [?] P3 public/garden-view.js:373 public/garden-flat.js:51–56,70–73: The garden's tree and manholes are a text button and canvas circles ← held: what `game.feature` holds per manhole is unverified, and the flat board is rarely seen.
- F11 [?] P3 games/matches/private-cards.mjs:183–204,292,416–430: Memory Poker and Secret Code card faces are CSS ← owner decision: DESIGN-6 fixes these faces.
- F12 [x] P3 public/symmetry-view.js:39–43,187: Symmetry pieces are flat SVG polygons ← DESIGN-8 prescribes flat cut tiles; no change.
- F13 [x] P3 public/effects.js:15–22: A sprite shows nothing until its atlas loads ← the art lands in the same integration as the code, and the CSS-only pictures keep the old gradient underneath.

## notes
- The owner invoked gusta-self-improve directly on 261205 with this scope: many game objects are still CSS, for example Hidden Word draws envelopes as buttons; use picture resources as widely as possible and have Codex draw them. That invocation delegates bounded local adoption to this run. No standing policy exists, so the defaults apply: 60 minutes of execution from 16:45 KST, single command 15 minutes, no push, no pull request.
- Scout base fe4f995. Two read-only scouts split the generic match screen and the dedicated views. The coordinator checked the cited lines of F1–F6 in the session worktree before adopting.
- Atlas contract, as the existing gems, auction and fx atlases: 2048×2048 lossless RGBA WebP with a transparent background, four columns of 512 px cells, sixteen frames left to right then top to bottom, a JSON manifest `{"cell":512,"columns":4,"frames":[...]}` beside it, and frame numbers mirrored as named constants in the view. Values a player must read stay as text over the picture.
- Adoption of F1–F6: each changes only how the browser draws an object. Game state, moves, server views, accessible names, keyboard and drag behaviour and `npm test` coverage stay as they are. Each is one revert. Four units with disjoint files run in parallel; the art is drawn by Codex ImageGen from the frame lists in the tasks.
- DESIGN-5 keeps Wall Go pieces matte red and blue and DESIGN-9 keeps the board size and place; F6 changes only the pawn surface. DESIGN-7 legibility and no page scroll bound every unit.
- No decision yet says that physical objects are drawn from atlas frames. The owner's request is recorded here; raising it to a DESIGN decision is left as an inbox suggestion.
- F7 was held at first for time. T042 was submitted 25 minutes into the run, so the coordinator adopted F7 at 17:13 KST as one more unit that follows T042; the opened-bank boards and the per-player hands on the HIT, STAY table stay with F9.
