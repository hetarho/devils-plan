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
| T062 | HIT, STAY sends what a drawn table needs | ARCH | - | todo | hit-table |
| T063 | HIT, STAY table drawn as objects with the limit in front | ARCH | T062 | todo | hit-table |
| T064 | HIT, STAY names the winner and reacts to hand events | ARCH | T063 | todo | hit-table |
| T065 | Russian Roulette ring that stays put, with the game's numbers and the costs at hand | ARCH | - | todo | roulette-ring |
| T066 | Russian Roulette ring that shows whose turn it is, the order, the last action and the outcome | ARCH | T065 | todo | roulette-ring |
| T067 | Gem Black Market shows the card values, the scoring rule and the exchange order on the table | DESIGN | - | todo | gems-market |
| T068 | Gem Black Market keeps what I saw where I saw it and shows why each seat scored | DESIGN | T067 | todo | gems-market |
| T080 | Point Gomoku board that keeps its size, with the bid at hand | DESIGN | T061 T066 | todo | gomoku-board |
| T081 | Point Gomoku seats, marked points and outcomes drawn on the table | DESIGN | T080 | todo | gomoku-board |
| T082 | Auction Bingo table that reads on a phone, with the round limit and the lot size on it | DESIGN | T068 T081 | todo | auction-table |
| T083 | Auction Bingo keeps the last round's prices on the lots and a record that reads | DESIGN | T082 | todo | auction-table |
| T084 | Auction Bingo bid tray, purse, seats and round track drawn as objects | DESIGN | T083 | todo | auction-table |
| T086 | Shared calibration harness for registry matches and the all-game report | GAMES | - | todo | - |
| T087 | Calibrate Cube Count and Flags Around the World bot levels | GAMES | T086 | todo | - |
| T088 | Calibrate Rectangle Count, its exile variant and Spot the Difference bot levels | GAMES | T086 | todo | - |
| T089 | Calibrate Card Janggi and Color Link bot levels one on one | GAMES | T088 | todo | - |
| T090 | Calibrate HIT, STAY and Gem Black Market bot levels at a four-seat table | GAMES | T086 | todo | - |
| T091 | Calibrate Mystery Exchange and Auction Bingo bot levels at a four-seat table | GAMES | T086 | todo | - |
| T092 | Calibrate Either Or bot levels with its votes, cube stage and Garden | GAMES | T088 T093 | todo | - |
| T093 | Calibrate Memory Poker and Secret Code bot levels | GAMES | T086 | todo | - |
| T094 | Calibrate Piggy Bank and Hidden Word bot levels at a four-seat table | GAMES | T086 | todo | - |
| T095 | Calibrate Gradation and Equation Signal bot levels | GAMES | T086 | todo | - |
| T096 | Calibrate Heavy 13 bot levels at a four-seat table | GAMES | T086 | todo | - |
| T097 | Calibrate Piece Puzzle and Symmetry Puzzle race bot levels | GAMES | T086 | todo | - |
| T098 | Calibrate Loop Fence and Equation Tower bot levels and close the all-game report | GAMES | T087 T089 T090 T091 T092 T094 T095 T096 T097 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 9 | 9 | 0 | 0 | 0 | 0 | 2026-12-05T13:37:34.872Z | [history](work/safari.json) |
| hud | 2 | 9 | 2 | 7 | 2 | 0 | 5 | 2026-12-06T06:19:40.660Z | [history](work/hud.json) |

## next
- gusta-implement-task T086
- gusta-implement-task T067
- inspect work board for remaining tasks
- gusta-implement-task T062 T065
