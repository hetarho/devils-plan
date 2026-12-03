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
| GAMES | 7 | 7 | - | 0 |
| PLAY | 4 | 4 | - | 1 |

## tasks
| id | title | ssot | dep | st |
|---|---|---|---|---|
| T011 | Show live cube solves and advance automatically | GAMES PLAY | - | todo |
| T012 | Run image-only flag memory with partial credit | GAMES | T011 | todo |
| T013 | Play a shared roulette match with private tools | GAMES | T011 | todo |
| T014 | Recheck the catalogue and raise puzzle difficulty | GAMES | T012 T013 | todo |
| T015 | Fill open room seats with computer players | GAMES | T013 | todo |


## next
- gusta-implement-task T011
