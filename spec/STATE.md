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
| ADMIN | 3 | 3 | - | 0 |
| ARCH | 10 | 10 | - | 0 |
| DESIGN | 13 | 13 | - | 0 |
| GAMES | 36 | 36 | - | 0 |
| PLAY | 18 | 18 | - | 1 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T200 | Engine: five game steps in the level table | GAMES | - | todo | - |
| T201 | Contracts and server: five game steps, older names still accepted | GAMES PLAY | T200 | todo | - |
| T202 | Web picker and status: five steps or "-" | GAMES DESIGN | T201 | todo | - |
| T203 | Web 한 판 더: five steps or "-" | GAMES PLAY | T202 | todo | - |
| T204 | Engine test helper: re-record a golden replay from the current engine | GAMES | T200 | todo | - |
| T205 | Loop Fence: unique-solution puzzles with winding loops | GAMES | - | todo | - |
| T206 | Loop Fence steps: 4×4 to 10×10, race cap and phone fit | GAMES DESIGN | T204 T205 | todo | - |
| T207 | Cube Count steps up to a 10×10 base | GAMES PLAY | T200 | todo | - |
| T208 | Count the Rectangles: irregular boards, 1–9 and trap targets | GAMES | T200 | todo | - |
| T209 | Memory Poker steps: 9, 12 and 16 cards | GAMES | T204 | todo | - |
| T210 | Flags steps and broadcast look-alikes | GAMES | T204 | todo | - |
| T211 | Spot the Difference: scene format, art checker and manifest | GAMES DESIGN | - | todo | - |
| T212 | Spot the Difference: the pilot scene drawn by Codex | GAMES DESIGN | T211 | todo | - |
| T213 | Spot the Difference engine: dealt scenes, X marks and steps | GAMES | T204 T211 T212 | todo | spot-scene |
| T214 | Secret Code: letter numbering and broadcast-style conditions | GAMES | T204 | todo | - |
| T215 | Divine Test steps: 3×3, 5×5 and 7×7 | GAMES | T204 | todo | - |
| T216 | Equation Tower: goals 1 to 6 moves away | GAMES | T204 | todo | - |
| T217 | Vault key shapes by step | GAMES | T200 | todo | - |
| T218 | Piece Puzzle steps: 4 to 8 pieces | GAMES | T204 | todo | - |
| T219 | Symmetry Puzzle library: three-piece sets and an easier green | GAMES | - | todo | - |
| T220 | Symmetry Puzzle steps: colours and pieces by step | GAMES DESIGN | T204 T219 | todo | - |
| T221 | Equation Code steps: 5 to 9 cells | GAMES | T204 | todo | - |
| T222 | Color Link steps: 5×5 to 7×7 boards | GAMES | T204 | todo | - |
| T223 | Re-measure normal bots at game step 3 | GAMES | T206 T207 T208 T209 T210 T213 T214 T215 T216 T217 T218 T220 T221 T222 | todo | - |
| T234 | Word data builder: one non-negative similarity, closest sense, three checks | GAMES | - | todo | - |
| T235 | Hidden Word data: regenerate the scores and re-record the golden replay | GAMES | T234 T204 | todo | - |
| T236 | Hidden Word bots: re-measure the normal level on the new scores | GAMES | T235 | todo | - |
| T237 | Spot the Difference screen: the picture with X marks | GAMES DESIGN | T213 | todo | spot-scene |
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T212 T237 | todo | - |
| T239 | Contracts and server: a practice start names each computer seat's choice | GAMES ADMIN PLAY ARCH | - | todo | - |
| T240 | Practice picker: one menu per computer seat, AI models for admins in Wall Go | GAMES ADMIN PLAY DESIGN | T239 T241 | todo | - |
| T241 | Show an AI seat's model on the Wall Go seat chips and in the result ranking | ADMIN DESIGN | - | todo | - |
| T244 | Contracts and server: an admin closes a listed room | ADMIN ARCH PLAY | - | todo | - |
| T245 | Web: 강제 종료 on the room list for an admin | ADMIN PLAY DESIGN | T244 | todo | - |
| T246 | Command prompt palette for the terminal theme | DESIGN | - | todo | - |

## next
- gusta-implement-task T239 T241
- gusta-implement-task T205 T219
- gusta-implement-task T200
- gusta-implement-task T244
