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
| DESIGN | 8 | 8 | - | 0 |
| GAMES | 23 | 23 | - | 0 |
| PLAY | 8 | 8 | - | 1 |

## review
| id | st |
|---|---|
| ui-motion-261204 | converted@261204 |
| play-sheet-261204 | converted@261204 |
| stage-fit-261204 | converted@261204 |
| picture-props-261205 | converted@261205 |
| safari-screens-261205 | converted@261205 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T051 | Redraw a screen that failed to draw and open each screen at its top | ARCH | - | todo | shell |
| T052 | Keep the seat and catch up after a pause or a stale tab | ARCH | T051 | todo | shell |
| T053 | Phone page shell: no focus zoom, a start-up failure notice, an effects canvas that fits | ARCH | T052 | todo | shell |
| T057 | Hover looks only where a pointer can hover, in the shared styles | ARCH | T055 | todo | - |
| T058 | Match view retries the redraws it starts itself and marks the cube after it is set | ARCH | T054 | todo | - |
| T059 | Server last-resort follow-ups: log a late failure and bound the stop test | ARCH | T056 | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 6 | 3 | 3 | 0 | 0 | 3 | 2026-12-05T13:02:38.962Z | [history](work/safari.json) |

## next
- inspect work board for remaining tasks
- gusta-implement-task T051
