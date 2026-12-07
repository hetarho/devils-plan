# REVIEW live-information-261207
> st:converted@261207 | scope:public/app.js public/match-view.js public/play.css public/garden-view.js games/matches | at:0d3572e | base:ARCH@4

## summary
- The catalogue has 27 playable games. The audit rendered 283 engine-generated states across 35 game and seat-count configurations, using Chromium at 390×664, 844×390 and 1280×800. The compact-layout fitting code can hide a surface the player needs to read, even when it keeps the controls on screen.
- DESIGN-7 already calls for current decision facts to stay on the table. The largest gaps are a timed puzzle or reference surface being folded while its clock, answer control or buzzer remains visible.

## findings
- F1 [o] P2 public/match-view.js:184–190,454–491,965–976: the renderer classifies status by caption text and gives noninteractive surfaces to the folding algorithm unless their model explicitly sets `keep` ← a surface can be required reading while accepting zero clicks. Give game view models an explicit way to keep required information in view throughout the relevant phase. →T119
- F2 [o] P2 games/matches/arena.mjs:289–301 games/matches/economy-either.mjs:553–574: Rectangle Count moves the puzzle into its chip on a landscape phone during the race, including inside Either Or. The answer entry was below the view in both games after buzzing ← players need the puzzle and target while counting and answering. →T120
- F3 [o] P2 games/matches/private-cards.mjs:160–204: Memory Poker folds the three shared cards when the player chooses their two positions on both phone sizes and sends the live ladder to game information ← the shared cards determine which hand to make, and the ladder sometimes informs a choice of opponent. →T121
- F4 [o] P2 games/matches/private-cards.mjs:431–447: Secret Code folds the clue cards during deduction, at both phone sizes and in a desktop state at 1280×800 ← the visible deck alone cannot identify a valid four-card set. →T121
- F5 [o] P2 games/matches/arena.mjs:454–466: Spot the Difference folds the original scene during timed observation at 844×390 ← seeing the scene during the timed observation is the task. →T120
- F6 [o] P2 games/matches/private-duels.mjs:188–233 games/matches/arena.mjs:797–825: Gradation folds the remaining cup colours while choosing a cup and the showdown tray when the result appears. Card Janggi folds the board during card programming and can fold the upcoming card order during play ← these facts support the next selection or move. →T122 →T123
- F7 [o] P2 games/matches/arena.mjs:1215–1235 games/matches/private-duels.mjs:564–574: Color Link folds the connection grid at the start of route proof. Equation Signal folds earlier colour signals and the player's assembly slots while answer controls remain on screen ← both players need the prior clues or geometry to complete the active task. →T122 →T123
- F8 [o] P2 games/matches/workbench-tower.mjs:388–407 games/matches/economy-either.mjs:553–574: Equation Tower places announced move limits and points together in the game information seat row. Either Or can put the running points used in votes behind game information or a chip ← the next bid or choice uses the current comparison. →T124
- F9 [o] P3 games/matches/economy-hit.mjs:345–393 public/match-view.js:430–444: HIT, STAY keeps the table, limit and cards visible, but the bet amount and confirmation were partly clipped in a four-seat final-betting state at 390×664 ← reading the numbers should still leave room to submit a legal bet. →T125

- F10 [o] P2 public/match.css: adding the Hidden Word gauge and seats after T108 can fold the first stage of answers at 390×664 with twelve hints, and the setter’s own word can fold in a long stage ← the short-table acceptance requires the earlier answers, and the setter uses their word for hints. Keep these facts in view with the compact phone arrangement. →T126

## notes
- Scope. One catalogue entry per game, with additional 3-seat exile and 6-seat team Rectangle Count, 8-seat Memory Poker, 8-seat Auction Bingo, 9-seat Gem Black Market, 12-seat Mystery Exchange, 6-seat Hidden Word, and 16-seat Either Or. Either Or includes its vote, cube, rectangle, Garden and poker states. This is a phase-sampling sweep. It does not enumerate every possible move history, name length or timer boundary.
- Evidence. The audit started rooms through the local API and used the engines' legal moves and advancement to collect room views. Chromium rendered the unmodified client with those views using the same room renderer. The checks inspected closed information panels, actual folded surfaces, controls outside their visible viewport, and both inline and dialog layouts. Sample IDs distinguish the cited states for reproduction. Native mobile keyboards and device-specific Safari behavior were outside this run.
- T105–T110 already cover the two affected game lanes. Piggy Bank hid the table, deposit announcement and answer under doubt in the tested phases. Hidden Word hid current scores, earlier information or the player's secret word in tested phases, and its entry could be below the viewport. Representative samples were Piggy Bank 98–103 and Hidden Word 136–142.
- T116–T118 already cover room score placement, final ranking order and the public timer. The audit leaves those decisions with their existing tasks. Existing archive-only sections, such as full move histories and past final results, remain suitable for game information where the same live fact is on the table.

| Game | States checked | Observation |
|---|---|---|
| 양자택일 | Votes, cube, rectangles, Garden, poker and token, 4 and 16 seats | Scores moved to game information and sometimes to a chip. The nested rectangle board folded at 844×390. Answer fields in the cube and rectangle stages could land below the viewport. |
| 큐브 세기 | Answer, wrong-answer lock, countdown and result | The cube, answer entry and personal retry state are presented in the play view. |
| 네모 세기 | Individual, exile and team, buzz and answer | The active puzzle can fold before buzzing at 844×390. In a timed guess, the entry could start below the viewport. |
| 기억 포커 | Mode vote, observation, mark, reveal, 4 and 8 seats | The three shared cards fold during card selection at 390×664 and 844×390. The ladder moves to game information. |
| 무거운 13 | Select, reveal and place | Stand totals and actionable pieces stayed on the table in the sampled phases. Round placement history was in game information. |
| 생활동 비밀금고 | Room, key, vault, reach and curse | The active surfaces did not move behind a chip in the checked phases. |
| 미스터리 거래소 | Early and late trading, 4 and 12 seats | The selected stock's rule and live trading data are on the table. Full rules, asset ranking and order history are in game information. |
| 러시안 룰렛 | Turn and result | The ring and actions remained visible. The covered seat-order record and history are supplemental to the ring. |
| 피스 퍼즐 | Assembly and result | The working surface stayed visible. Finish order was in game information. |
| 달라진 그림 찾기 | Observation, curtain, selection and review | The memory board itself folded during timed observation at 844×390. |
| 비밀 코드 | Deduction, lock and result | Clue cards folded during deduction on both phone sizes and in a desktop sample. |
| 보석 암시장 | Auction, exchanges and round settlements, 4 and 9 seats | The live table remained visible. The deck catalogue and exchange history were in game information. |
| 울타리 치기 | Draw and result | The clue grid stayed on the board. Finish order was in game information. |
| 돼지 저금통 | Deposit, claim, doubt, reset and challenge | Table, announced count and the answer under doubt entered chips or moved below the viewport. T105–T107 cover the lane. |
| 신의 시험 | Trial, reward and result | The board was present during the trial. At 844×390 the reward state folded the board. |
| 경매 빙고 | Naming, sealed bids and settlement, 4 and 8 seats | The active lots and bid data stayed on the table. The full auction record was in game information. |
| 대칭 퍼즐 | Bench and result | The bench, colour tabs and controls stayed in the live view. |
| 벽바둑 2 | Placement, move, wall and result | The board and current action stayed on the table. Public countdown visibility is covered by T118. |
| 히든 워드 | Envelope, setup, hints, guessing and reveal, 4 and 6 seats | Scores were in game information. Some states put the secret word or a reveal behind a chip, or the entry below the viewport. T108–T110 cover the lane. |
| 만국기 | Observation, flag selection and round result | The flag sequence, answer grid and private draft were in the play view. |
| 수식의 탑 | Bid, declaration and build | The tower and action controls remained visible. Seat scores and declared move limits shared the game information panel. |
| 포인트 오목 | Target, bid and result | The board, marked points and own bids remained visible in the checked phases. |
| HIT, STAY | Turn-up, betting, drawing and settlement | Live cards and limit stayed on the table. The bet control was partly clipped in one upright phone state. |
| 그라데이션 | Cup arrangement, choice and reveal | Remaining cup colours and live showdown data moved behind chips at 844×390. |
| 카드 장기 | Card program, move and between games | The planning board and upcoming cards could be folded while their related action was available. |
| 컬러 링크 | Place, proof and lead choice | At the start of proof the connection board was behind a chip while the colour choices were on screen. |
| 수식 신호등 | Secret equation and repeated guesses | Earlier signals were folded on both phone sizes during guessing. Assembly slots and the owner's own equation could also fold. |

- Representative evidence. At 844×390 sample 25 folded the Rectangle Count grid at the buzzer, 33 folded Memory Poker's three cards, 66 folded the Spot the Difference observation scene, 81 folded Secret Code's clue cards, 178 folded Gradation's remaining colours, 194 folded Color Link's proof grid, and 201 folded Equation Signal's rows and assembly slots. Opening the chips in 33, 66, 81, 178, 194 and 201 revealed the named surfaces.
