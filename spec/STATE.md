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
| difficulty-redesign | open@261208 |

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ARCH | 9 | 9 | - | 0 |
| DESIGN | 10 | 10 | - | 0 |
| GAMES | 31 | 31 | - | 0 |
| PLAY | 16 | 16 | - | 1 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T197 | Socket contract and hub: same-tab seat takeover, ping/pong, contained request failures | ARCH PLAY | - | todo | - |
| T198 | Web socket liveness: notice a silently dropped connection and reconnect | ARCH PLAY | T197 | todo | - |
| T199 | Web same-tab resume: tab ID in hello, displaced tab renews it, reconnecting first screen | ARCH PLAY | T197 | todo | - |

## next
- gusta-implement-task T197
