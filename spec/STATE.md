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
| spot-more-places | open@261208 |

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ADMIN | 7 | 7 | - | 0 |
| ARCH | 11 | 11 | - | 0 |
| DESIGN | 13 | 13 | - | 0 |
| GAMES | 41 | 41 | - | 0 |
| PLAY | 18 | 18 | - | 1 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T212 T237 | todo | - |
| T264 | Build the offline Korean dictionary and directional evidence | GAMES | T234 | todo | - |
| T265 | Score the entered hint toward the secret using one common curve | GAMES | T264 | todo | - |
| T266 | Curate at least 2,000 distinct everyday envelope answers | GAMES | T235 | todo | - |
| T267 | Store and read versioned score rows in bounded local files | GAMES ARCH | T235 | todo | - |
| T268 | Deal six private envelopes while excluding previous room words | GAMES ARCH | T235 | todo | - |
| T269 | Persist five Hidden Word deals per room across real game starts | GAMES ARCH | T268 | todo | - |
| T270 | Pin each active match to its scoring edition | GAMES ARCH | T267 T268 | todo | - |
| T271 | Generate the complete scored 2,000-answer game edition | GAMES | T265 T266 T267 | todo | - |
| T272 | Verify both human association and room variety before enabling the edition | GAMES ARCH | T269 T270 T271 | todo | - |
| T273 | Evaluate the 20,000 extra hint rankings against the enlarged answer bank | GAMES | T265 T271 | todo | - |
| T275 | Wall Go: port the measured tree search into the engine | GAMES ARCH | - | doing@261209.wallmcts | - |
| T276 | Wall Go expert plays the tree search and AI seats get its most visited moves | GAMES ADMIN ARCH | T275 | todo | - |

## next
- gusta-implement-task T264
- gusta-implement-task T275
