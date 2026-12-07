# STATE

## cfg
- level: mid
- lang: ko
- docs: en
- brief: domain
- always: ARCH DESIGN

## ideation
| id | st |
|---|---|
| arch-rebuild | ready@261207 |
| match-records | open@261207 |

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ARCH | 4 | 4 | - | 0 |
| DESIGN | 10 | 9 | DESIGN-7✎ DESIGN-11+ | 0 |
| GAMES | 30 | 30 | - | 0 |
| PLAY | 14 | 14 | - | 1 |

## review
| id | st |
|---|---|
| ui-motion-261204 | converted@261204 |
| play-sheet-261204 | converted@261204 |
| stage-fit-261204 | converted@261204 |
| picture-props-261205 | converted@261205 |
| safari-screens-261205 | converted@261205 |
| play-info-261206 | converted@261206 |
| live-information-261207 | converted@261207 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T105 | Piggy Bank keeps the table, the announcement and the answer in view on a phone | DESIGN GAMES | T101 | todo | bank-table |
| T106 | Piggy Bank shows the five-coin limit, what a doubt or a dare did and the score that ends the game | DESIGN GAMES | T105 | todo | bank-table |
| T107 | Piggy Bank seats, marks, the empty place, the opened bank and the coin tray drawn as objects | DESIGN | T106 | todo | bank-table |
| T108 | Hidden Word keeps every hint and answer on the table at a size that reads | DESIGN GAMES | T101 | todo | word-table |
| T109 | Hidden Word shows the hint count, the threshold, the stake, the seats and my checked words where I decide | DESIGN GAMES | T108 | todo | word-table |
| T110 | Hidden Word hints, answers, my word, the count and the seats drawn as objects | DESIGN | T109 | todo | word-table |
| T116 | Show match scores on the table and cumulative room scores in game information | GAMES PLAY DESIGN | T115 | todo | - |
| T117 | Put the final standings first in the phone result sheet | PLAY DESIGN | T116 | todo | - |
| T118 | Show the public turn clock to everyone viewing the match | PLAY DESIGN GAMES | - | todo | - |
| T119 | Keep required reading on the table during play | ARCH | - | todo | - |
| T120 | Keep timed puzzle boards and answer fields in view | ARCH | T119 | todo | - |
| T121 | Show shared cards and usable clues during card choices | ARCH | T119 | todo | - |
| T122 | Show the cup colours and prior equation signals while choosing | ARCH | T119 | todo | - |
| T123 | Show the planning order and route grid during strategy choices | ARCH | T119 | todo | - |
| T124 | Keep live move limits and vote scores in view | ARCH | T119 T120 | todo | - |
| T125 | Keep HIT, STAY bet amount and confirmation within reach | ARCH | T119 | todo | - |
| T126 | Keep Hidden Word answers and the setter’s word in the compact table | ARCH | T110 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 9 | 9 | 0 | 0 | 0 | 0 | 2026-12-05T13:37:34.872Z | [history](work/safari.json) |
| hud | 2 | 25 | 19 | 6 | 0 | 0 | 0 | 2026-12-06T17:04:18.280Z | [history](work/hud.json) |

## next
- gusta-implement-task T105 T108
- gusta-implement-task T116
- gusta-implement-task T118 T119
