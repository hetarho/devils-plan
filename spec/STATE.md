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
| ARCH | 14 | 14 | - | 0 |
| DESIGN | 17 | 17 | - | 0 |
| GAMES | 50 | 50 | - | 0 |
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

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T314 T318 | todo | - |
| T319 | Spot the Difference: re-measure the normal bot on the layered scenes | GAMES | T238 T318 | todo | - |
| T366 | Skip tooling-only main pushes in both CI workflows | ARCH | - | todo | - |
| T367 | Separate the display font from blocking CSS | ARCH | - | todo | - |
| T368 | Wake the two whole-second clocks only at display changes | ARCH | - | todo | - |
| T369 | Preserve the flat garden canvas between same-size previews | ARCH | - | todo | - |
| T370 | Keep long lobby names inside their seats | ARCH | - | todo | - |
| T371 | Use the listed room admission rule for invitations | ARCH | - | todo | - |
| T372 | Explain unavailable games with text and accessible descriptions | ARCH | - | todo | - |
| T373 | Separate pending and empty room lists and stabilize polling | ARCH | T371 | todo | - |
| T374 | Omit unused outgoing message validation from the web entry | ARCH | - | todo | - |
| T375 | Limit the sheet to the synchronous animation features it uses | ARCH | - | todo | - |
| T376 | Fit full occupancy and status in compact room rows | ARCH | - | todo | - |
| T377 | Give editable workspace fields a visible boundary | ARCH | - | todo | - |
| T378 | Keep lobby copy feedback consistent with the latest attempt | ARCH | - | todo | - |
| T379 | Use the full height of the picker details control | ARCH | T376 | todo | - |
| T380 | Avoid repeated participant lookups while building a match view | ARCH | - | todo | - |
| T381 | Build room summaries from a single store snapshot | ARCH | - | todo | - |
| T382 | Keep the lobby difficulty focus outline visible | ARCH | T379 | todo | - |
| T383 | Preserve native card clicks across a same-turn redraw | ARCH | - | todo | - |
| T384 | Synchronize initial screen focus with the first editable frame | ARCH | - | todo | - |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| cohesion | 6 | 18 | 18 | 0 | 0 | 0 | 0 | 2026-12-10T21:16:06.850Z | [history](work/cohesion.json) |

## next
- gusta-implement-task T366
- inspect work board for remaining tasks
- review/cohesion-261211 F14 and F15 wait for the owner
