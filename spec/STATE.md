# STATE

## cfg
- level: mid
- lang: ko
- docs: en
- brief: domain
- always: ARCH DESIGN

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ARCH | 4 | 4 | - | 0 |
| DESIGN | 10 | 9 | DESIGN-7✎ DESIGN-11+ | 0 |
| GAMES | 26 | 26 | - | 0 |
| PLAY | 9 | 9 | - | 1 |

## review
| id | st |
|---|---|
| ui-motion-261204 | converted@261204 |
| play-sheet-261204 | converted@261204 |
| stage-fit-261204 | converted@261204 |
| picture-props-261205 | converted@261205 |
| safari-screens-261205 | converted@261205 |
| play-info-261206 | converted@261206 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T082 | Auction Bingo table that reads on a phone, with the round limit and the lot size on it | DESIGN | T068 T081 | todo | auction-table |
| T083 | Auction Bingo keeps the last round's prices on the lots and a record that reads | DESIGN | T082 | todo | auction-table |
| T084 | Auction Bingo bid tray, purse, seats and round track drawn as objects | DESIGN | T083 | todo | auction-table |
| T088 | Calibrate Rectangle Count, its exile variant and Spot the Difference bot levels | GAMES | T086 | todo | - |
| T089 | Calibrate Card Janggi and Color Link bot levels one on one | GAMES | T088 | todo | - |
| T091 | Calibrate Auction Bingo bot levels at a four-seat table, with the market and auction references | GAMES | T086 | todo | - |
| T092 | Calibrate Either Or bot levels with its votes, cube stage and Garden | GAMES | T088 T093 | todo | - |
| T093 | Calibrate Memory Poker and Secret Code bot levels | GAMES | T086 | todo | - |
| T094 | Calibrate Piggy Bank and Hidden Word bot levels at a four-seat table | GAMES | T086 | todo | - |
| T095 | Calibrate Gradation and Equation Signal bot levels | GAMES | T086 | todo | - |
| T096 | Calibrate Heavy 13 bot levels at a four-seat table | GAMES | T086 | todo | - |
| T097 | Calibrate Piece Puzzle and Symmetry Puzzle race bot levels | GAMES | T086 | todo | - |
| T098 | Calibrate Loop Fence and Equation Tower bot levels and close the all-game report | GAMES | T087 T089 T090 T091 T092 T094 T095 T096 T097 T104 | todo | - |
| T099 | Mystery Exchange prices, cash and orders that read on a phone | DESIGN GAMES | T064 T068 T072 | todo | market-floor |
| T100 | Mystery Exchange shows the selected stock's rule and the thresholds on the table | DESIGN GAMES | T099 | todo | market-floor |
| T101 | Mystery Exchange stocks, seal, cash and order controls drawn as objects | DESIGN | T100 | todo | market-floor |
| T102 | Wall Go walls that can be pressed, the turn order on the seats and the final result in view | DESIGN GAMES | T081 | todo | wall-board |
| T103 | Wall Go seat marks, pawn choices, walls and rubble drawn as objects | DESIGN | T102 | todo | wall-board |
| T104 | Calibrate Mystery Exchange bot levels at a four-seat table | GAMES | T091 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 9 | 9 | 0 | 0 | 0 | 0 | 2026-12-05T13:37:34.872Z | [history](work/safari.json) |
| hud | 2 | 19 | 11 | 8 | 3 | 0 | 0 | 2026-12-06T09:43:57.232Z | [history](work/hud.json) |

## next
- gusta-implement-task T091
- gusta-implement-task T088
- inspect work board for remaining tasks
