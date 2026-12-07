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
| GAMES | 30 | 30 | - | 0 |
| PLAY | 12 | 12 | - | 1 |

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
| T105 | Piggy Bank keeps the table, the announcement and the answer in view on a phone | DESIGN GAMES | T101 | todo | bank-table |
| T106 | Piggy Bank shows the five-coin limit, what a doubt or a dare did and the score that ends the game | DESIGN GAMES | T105 | todo | bank-table |
| T107 | Piggy Bank seats, marks, the empty place, the opened bank and the coin tray drawn as objects | DESIGN | T106 | todo | bank-table |
| T108 | Hidden Word keeps every hint and answer on the table at a size that reads | DESIGN GAMES | T101 | todo | word-table |
| T109 | Hidden Word shows the hint count, the threshold, the stake, the seats and my checked words where I decide | DESIGN GAMES | T108 | todo | word-table |
| T110 | Hidden Word hints, answers, my word, the count and the seats drawn as objects | DESIGN | T109 | todo | word-table |
| T111 | One level table holds the Cube Count, Flags, Memory Poker and Secret Code values the rules play with | ARCH GAMES | - | todo | - |
| T112 | Count the Rectangles and Spot the Difference read their level values from the level table | GAMES | T111 | todo | - |
| T113 | Loop Fence, the Divine Test, the Secret Vault and Equation Tower join the level table, and every game has an entry | GAMES | T112 | todo | - |
| T114 | The game picker shows what the chosen difficulty sets for the chosen game | DESIGN GAMES PLAY | T113 | todo | - |
| T115 | The 한 판 더 choice and a running game's information show the level's values | DESIGN GAMES PLAY | T114 | todo | - |
| T116 | Show match scores on the table and cumulative room scores in game information | GAMES PLAY DESIGN | T115 | todo | - |
| T117 | Put the final standings first in the phone result sheet | PLAY DESIGN | T116 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 9 | 9 | 0 | 0 | 0 | 0 | 2026-12-05T13:37:34.872Z | [history](work/safari.json) |
| hud | 2 | 25 | 19 | 6 | 0 | 0 | 0 | 2026-12-06T17:04:18.280Z | [history](work/hud.json) |

## next
- gusta-implement-task T111
- gusta-implement-task T105
- gusta-implement-task T116
