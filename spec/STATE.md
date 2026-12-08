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
| ADMIN | 5 | 5 | - | 0 |
| ARCH | 11 | 11 | - | 0 |
| DESIGN | 13 | 13 | - | 0 |
| GAMES | 37 | 37 | - | 0 |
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
| T254 | Wall Go expert bot: three-turn alpha-beta look-ahead | GAMES ARCH | - | todo | - |
| T255 | Wall Go AI question: text board, counts and the expert's best 3 options | ADMIN ARCH GAMES | T254 | todo | - |
| T256 | AI turn: the move first, the held wall 500 ms later, out-of-order answers refused | ADMIN ARCH | - | todo | - |
| T257 | AI choices: Qwen4 35B and DeepSeek through chat completions, asked the new question | ADMIN ARCH | T255 T256 | todo | - |

## next
- gusta-implement-task T254 T256
- gusta-implement-task T205
- gusta-implement-task T205 T219
- gusta-implement-task T236
