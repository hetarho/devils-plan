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
| ARCH | 2 | 2 | - | 0 |
| DESIGN | 1 | 1 | - | 0 |
| GAMES | 1 | 1 | - | 0 |
| PLAY | 3 | 3 | - | 1 |

## tasks
| id | title | ssot | dep | st |
|---|---|---|---|---|


| T003 | Ordered game series and aggregate scores | GAMES-2 GAMES-3 | - | todo |
| T004 | Original catalogue game engines | GAMES-1 | T003 | todo |
| T005 | Catalogue interface and illustrations | GAMES-2 GAMES-4 | T004 | todo |
| T006 | Browser and catalogue verification | GAMES-1 GAMES-2 GAMES-3 GAMES-4 | T005 | todo |

## next
- Validate all 28 catalogue entries and the LAN room series.
