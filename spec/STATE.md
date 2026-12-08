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
| ADMIN | 6 | 6 | - | 0 |
| ARCH | 11 | 11 | - | 0 |
| DESIGN | 13 | 13 | - | 0 |
| GAMES | 39 | 39 | - | 0 |
| PLAY | 18 | 18 | - | 1 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T205 | Loop Fence: unique-solution puzzles with winding loops | GAMES | - | todo | - |
| T206 | Loop Fence steps: 4×4 to 10×10, race cap and phone fit | GAMES DESIGN | T204 T205 | todo | - |
| T219 | Symmetry Puzzle library: three-piece sets and an easier green | GAMES | - | todo | - |
| T220 | Symmetry Puzzle steps: colours and pieces by step | GAMES DESIGN | T204 T219 | todo | - |
| T223 | Re-measure normal bots at game step 3 | GAMES | T206 T207 T208 T209 T210 T213 T214 T215 T216 T217 T218 T220 T221 T222 | todo | - |
| T236 | Hidden Word bots: re-measure the normal level on the new scores | GAMES | T235 | todo | - |
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T212 T237 | todo | - |
| T259 | Wall Go expert bot: equal best values go to the first root | GAMES ARCH | - | todo | - |
| T260 | Wall Go expert bot: on three seats every seat plays for its own lead | GAMES | - | todo | - |
| T261 | Wall Go expert bot: a break priced by how open the board is | GAMES | T260 | todo | - |
| T262 | AI question v3: near-best options, a guide to keep o1, one option asks no model | ADMIN GAMES | T261 | todo | - |
| T263 | AI menu order: Perplexity Decider first | ADMIN | - | todo | - |

## next
- gusta-implement-task T259
- gusta-implement-task T205
- gusta-implement-task T205 T219
- gusta-implement-task T236
- gusta-implement-task T260
