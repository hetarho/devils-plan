# REPORT 261203-fullplay
> mode:autopilot | host:local | from:2026-12-03T12:20:00Z | to:2026-12-03T12:34:51Z | push:main

## done

Removed the prior question-form substitutes from the runtime and source. The room server checks that each of the 28 titles has exactly one way to start. The two observation games use their own answer controls. The five already playable tabletop games and the 21 converted games use game actions, including direct board placement and hidden viewer-specific state as applicable.

| Game | Current play | Standalone decision |
|---|---|---|
| Either Or | Ten secret votes and four match stages, with linked team, pieces, priority, terrain, cards and score effects | New round arrangements and site-only finish |
| Count the Rectangles | Team selection, exclusive buzzer, wrong-call lockout and two-correct team victory | Solo practice available and a maximum number of generated boards |
| Memory Poker | Observe cards, place two hidden markers, score with community cards and climb the opponent ladder | Seeded ladder, original deck order and draw cap |
| Secret Vault | Discover compartments, assemble a rotated block key, unlock the door and navigate the guarded path | Original board and local result |
| Mystery Stock Market | Orders at published session prices, private cash and holdings, changing quotes and research | Authored securities, private reserves, seals and lengths of 8, 12 or 24 sessions |
| Piece Puzzle | Rotate, place and remove eight connected pieces, with private puzzle boards and a shared race | New silhouettes and a 15-minute session cap |
| Spot the Difference | Original photographed props, curtain interval, five marks and three rounds | New scenes, original props and shared placement grid |
| Secret Code | Claim the buzzer, assemble four hidden rack slots and lock them to resolve | Original cards and clues |
| Gem Black Market | Sequential swaps, active-seat private hand, bids and final scoring | Authored deck and settlement for unfinished ties |
| Loop Fence | Drag between intersections, mark excluded edges and seal a valid loop | Original boards and a 15-minute session cap |
| Piggy Bank | Put coins in a bank, transfer it, make a claim and challenge | Original short room schedules and a cap of 36 passes |
| Divine Test | Move numbered blocks on a 7×7 grid with one fixed start, requiring equal lines | Original starting position and optional starter blocks on easy |
| Auction Bingo | Secret name placements and denomination-sensitive bids, with won shapes placed on a private card | Authored cards and site-length cap |
| Symmetrical Puzzle | Rotate, join and place original colored sets in a mirrored arrangement | Original tile geometries and a 15-minute session cap |
| Hidden Word | Choose a private envelope, use similarity and make guesses against opponents | Curated Korean topic dictionary |
| Tower of Equations | Shared stacks, target floors and value, secret bids, moves and finishes | Original targets and online round cap |
| HIT, STAY | Hidden cards, exposed card, betting, hit or stay, showdown and pot | Rotating ante, authored limits and site-length cap |
| Gradation | Privately assemble cups, reveal and challenge in turn | Authored cup values and tied-duel cap |
| Card Janggi | Program cards face down, move pieces on a shared board and capture or reach the enemy camp | Original animal cards, move patterns and board |
| Color Link | Place colored ends, issue a challenge, draw disjoint routes and choose the next lead | Original 7×7 layouts, six or eight colors and a minimum of six cells |
| Equation Traffic Lights | Compose a private equation and exchange signals when guessing | Original equations, capped draws and rematches |

Reference checks used the supplied episode comparison and the published [episode 12 captions](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E12.en.html) and [finale transcript](https://www.transcripts.foreverdreaming.org/viewtopic.php?p=385991). See also the [28-game broadcast comparison](261203-tabletop.md).

## decided

- Live adoption uses the previous one-game lobby. Require two occupied seats for games whose play depends on an actual opponent. Other games can be practiced alone. Computer seats are explicitly added by the host.
- Use original boards, symbols, rules adaptations and art. The change-game atlas is a downsampled ImageGen sprite sheet of sixteen overhead photographed miniature objects on a warm ivory background.
- The Gusta runner was unable to dispatch with unset agents. The separately owned implementation lanes and final checks ran through the current Codex session.

## parked

- Published game layouts, show art, and season-wide elimination or rewards are outside the standalone site designs. The table above lists rules adapted to the room.

## checks

- 44 automated tests pass. The suite covers all 28 lobby starts, blocks the former answer route for the 21 converted games, and runs full-capacity bot finishes for those 21 games at normal and hard.
- Desktop and mobile Chromium verified the live lobby, board actions, private and shared information, and gameplay endings in representative rounds. A separate browser or browser context verified competitor state for multiplayer actions.

| Units | Browser acceptance |
|---|---|
| Economy | Stock order and private holdings, gem exchange, coin drag and concealed bid, two private hands and open cards, first linked vote and cube stage |
| Workbench | Two-session private pieces, rotation and dragging, symmetry, mobile numeric blocks, fence dragging and keyboard marking, vault discovery, tower bid and flip |
| Private match | Poker marker, private slots and exclusive buzzer, bank transfer and challenge, word envelope, concealed cups, sealed equations and feedback |
| Arena | Exclusive buzzer and next speaker, covered props and invisible opponent marker, planned cards and pawn movement, declared and solved color route |

## next

- Verify the deployment at the pushed SHA.
