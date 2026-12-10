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

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ADMIN | 7 | 7 | - | 0 |
| ARCH | 13 | 13 | - | 0 |
| DESIGN | 17 | 17 | - | 0 |
| GAMES | 50 | 50 | - | 0 |
| PLAY | 18 | 18 | - | 1 |

## review
| id | st |
|---|---|
| cohesion-261211 | converted@261211 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T314 T318 | todo | - |
| T319 | Spot the Difference: re-measure the normal bot on the layered scenes | GAMES | T238 T318 | todo | - |
| T348 | Mystery Market: format view numbers with one cached Korean number formatter | ARCH | - | todo | - |
| T349 | Wall Go engine: split board, bot, rules and AI-seat code into the boundary/ folder | ARCH | - | todo | - |
| T350 | Engine shared/: one home for the board view types and the `at` helper | ARCH | - | todo | engine-shared |
| T351 | Engine shared/: move the symmetry and fence-puzzle modules into their games' folders | ARCH | - | todo | engine-shared |
| T352 | Hidden Word engine: move the word-data edition registry out of the rules file | ARCH | - | todo | - |
| T354 | Engine: a display-only entry point for the web and contracts, checked by lint | ARCH | - | todo | - |
| T355 | Match renderer: move the 하나와 스물, 외로운 숫자 and Draw Limit code out of match-view.ts | ARCH | - | todo | - |
| T356 | Match art: move per-game art rules out of match-art.ts into the games' folders | ARCH | - | todo | - |
| T357 | Calibration: measure several values of one knob in a single command | ARCH | - | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| cohesion | 6 | 10 | 1 | 9 | 0 | 4 | 5 | 2026-12-10T18:43:51.505Z | [history](work/cohesion.json) |

## next
- inspect work board for remaining tasks
- gusta-implement-task T348 (self-improve cohesion work group: T348–T357)
