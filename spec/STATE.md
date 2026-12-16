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
| match-records | open@261207 |
| legend-more-games | open@261209 |
| word-association | ready@261216 |

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ADMIN | 7 | 7 | - | 0 |
| ARCH | 17 | 17 | - | 0 |
| DESIGN | 20 | 20 | - | 0 |
| GAMES | 54 | 54 | - | 0 |
| PLAY | 18 | 18 | - | 1 |

## review
| id | st |
|---|---|
| cohesion-261211 | converted@261211 |
| beta-261212 | converted@261212 |
| entry-261212 | converted@261212 |
| controls-261212 | converted@261212 |
| room-cost-261212 | converted@261212 |
| lobby-focus-261212 | converted@261212 |
| webkit-261212 | converted@261212 |
| touch-261212 | converted@261212 |
| ai-seat-261212 | converted@261212 |
| phase-261212 | converted@261212 |
| return-261212 | converted@261212 |
| walltone-261212 | converted@261212 |
| first-drag-261212 | converted@261212 |
| small-art-261212 | converted@261212 |
| low-bench-261212 | converted@261212 |
| tray-261212 | converted@261212 |
| slots-261213 | converted@261213 |
| hwalgo-261213 | converted@261213 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T314 T318 | todo | - |
| T319 | Spot the Difference: re-measure the normal bot on the layered scenes | GAMES | T238 T318 | todo | - |
| T405 | Independent slots: shared take-off in the match renderer, and Card Janggi on it | ARCH DESIGN GAMES | - | todo | - |
| T406 | Draw the Card Janggi king as a carved wooden piece | DESIGN | T419 | todo | - |
| T407 | Free slots in Secret Code and Equation Code | ARCH DESIGN GAMES | T419 | todo | - |
| T408 | Take pieces off without bins in Piece Puzzle, Vault and The Divine Test | ARCH DESIGN | T419 | todo | - |
| T409 | Slots for the equation line of 하나와 스물 and the two cards of 외로운 숫자 | ARCH DESIGN GAMES | T406 | todo | - |
| T410 | Drag coins, chips and cubes in Auction Bingo, Point Gomoku and Gradation | ARCH DESIGN GAMES | T405 | todo | - |
| T411 | Put real coins into the Piggy Bank | ARCH DESIGN | T409 | todo | - |
| T412 | Movable markers in Memory Poker | ARCH DESIGN | T405 | todo | - |
| T419 | Keep the × beside its element and off every other control | ARCH DESIGN | T405 | todo | - |
| T424 | Take browser E2E out of CI until production | ARCH | - | todo | - |
| T425 | Freeze the Korean association comparisons for Hidden Word | ARCH GAMES | - | doing@261216.hw16 | - |
| T426 | Measure direct associations and corroborated indirect links offline | ARCH GAMES | T425 | todo | - |
| T427 | Compare statistical and trained scores on unseen development answers | ARCH GAMES | T426 | todo | - |
| T428 | Build a separate reproducible Hidden Word score edition | ARCH GAMES | T427 | todo | - |
| T429 | Verify the complete candidate against people and seeded play | ARCH GAMES | T428 | todo | - |
| T430 | Use the verified Hidden Word edition only after a passing result | ARCH GAMES | T429 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| cohesion | 6 | 18 | 18 | 0 | 0 | 0 | 0 | 2026-12-10T21:16:06.850Z | [history](work/cohesion.json) |
| beta1212 | 2 | 19 | 19 | 0 | 0 | 0 | 0 | 2026-12-12T07:39:11.864Z | [history](work/beta1212.json) |
| touch12 | 2 | 4 | 4 | 0 | 0 | 0 | 0 | 2026-12-12T08:23:44.080Z | [history](work/touch12.json) |
| phase12 | 2 | 1 | 1 | 0 | 0 | 0 | 0 | 2026-12-12T08:55:57.956Z | [history](work/phase12.json) |
| visit12 | 2 | 3 | 3 | 0 | 0 | 0 | 0 | 2026-12-12T09:35:53.255Z | [history](work/visit12.json) |
| walltone | 2 | 12 | 12 | 0 | 0 | 0 | 0 | 2026-12-12T13:25:26.921Z | [history](work/walltone.json) |
| hwalgo | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-13T13:53:32.778Z | [history](work/hwalgo.json) |

## next
- gusta-implement-task T425
- gusta-update-ssot ARCH GAMES PLAY for the remaining word-association engines, room choice and ratings after the open questions are settled
- gusta-implement-task T424
- gusta-implement-task T405
- inspect work board for remaining tasks
- review/cohesion-261211 F14 and F15 wait for the owner
