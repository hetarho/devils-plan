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
| GAMES | 25 | 25 | - | 0 |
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
| T060 | Heavy 13 stands that read at a glance and stay put | ARCH | - | todo | heavy-table |
| T061 | Heavy 13 seats as bet slots and a collapse you can see | ARCH | T060 | todo | heavy-table |
| T062 | HIT, STAY sends what a drawn table needs | ARCH | - | todo | hit-table |
| T063 | HIT, STAY table drawn as objects with the limit in front | ARCH | T062 | todo | hit-table |
| T064 | HIT, STAY names the winner and reacts to hand events | ARCH | T063 | todo | hit-table |
| T065 | Russian Roulette ring that stays put, with the game's numbers and the costs at hand | ARCH | - | todo | roulette-ring |
| T066 | Russian Roulette ring that shows whose turn it is, the order, the last action and the outcome | ARCH | T065 | todo | roulette-ring |
| T067 | Gem Black Market shows the card values, the scoring rule and the exchange order on the table | DESIGN | - | todo | gems-market |
| T068 | Gem Black Market keeps what I saw where I saw it and shows why each seat scored | DESIGN | T067 | todo | gems-market |
| T069 | Practice results offer 한 판 더 at a chosen difficulty | PLAY | - | todo | - |
| T070 | Five ordered bot levels in one shared contract | GAMES | - | todo | - |
| T071 | Point Gomoku, Wall Go, Russian Roulette and Heavy 13 bots at five levels | GAMES | T070 | todo | - |
| T072 | HIT, STAY, Gem Black Market, Mystery Exchange and Auction Bingo bots at five levels | GAMES | T070 | todo | - |
| T073 | Either Or, Garden and the arena match bots at five levels | GAMES | T070 T072 | todo | - |
| T074 | Private duel and Hidden Word bots at five levels | GAMES | T070 | todo | - |
| T075 | Workbench race and Equation Tower bots at five levels | GAMES | T070 | todo | - |
| T076 | The lobby offers five bot levels and every match runs at all of them | GAMES | T071 T072 T073 T074 T075 | todo | - |
| T077 | Calibrate Wall Go bot levels against a reference player | GAMES | T076 | todo | - |
| T078 | Calibrate Point Gomoku bot levels against a reference player | GAMES | T077 | todo | - |
| T079 | Calibrate Russian Roulette bot levels at a six-seat table | GAMES | T078 | todo | - |
| T080 | Point Gomoku board that keeps its size, with the bid at hand | DESIGN | T061 T066 | todo | gomoku-board |
| T081 | Point Gomoku seats, marked points and outcomes drawn on the table | DESIGN | T080 | todo | gomoku-board |
| T082 | Auction Bingo table that reads on a phone, with the round limit and the lot size on it | DESIGN | T068 T081 | todo | auction-table |
| T083 | Auction Bingo keeps the last round's prices on the lots and a record that reads | DESIGN | T082 | todo | auction-table |
| T084 | Auction Bingo bid tray, purse, seats and round track drawn as objects | DESIGN | T083 | todo | auction-table |
| T085 | Choose computer difficulty in practice and read the full level on a phone | GAMES | T076 T069 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 9 | 9 | 0 | 0 | 0 | 0 | 2026-12-05T13:37:34.872Z | [history](work/safari.json) |

## next
- gusta-implement-task T069
- gusta-implement-task T060
- gusta-implement-task T085
