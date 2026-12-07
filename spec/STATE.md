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

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ARCH | 5 | 5 | - | 0 |
| DESIGN | 10 | 9 | DESIGN-7✎ DESIGN-11+ | 0 |
| GAMES | 30 | 30 | - | 0 |
| PLAY | 15 | 15 | - | 1 |

## review
| id | st |
|---|---|
| ui-motion-261204 | converted@261204 |
| play-sheet-261204 | converted@261204 |
| stage-fit-261204 | converted@261204 |
| picture-props-261205 | converted@261205 |
| safari-screens-261205 | converted@261205 |
| play-info-261206 | converted@261206 |
| live-information-261207 | converted@261207 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T127 | Switch the legacy toolchain to pnpm | ARCH | - | todo | - |
| T128 | Add the TypeScript workspace configuration and package skeletons | ARCH | T127 | todo | - |
| T129 | Port the engine core: serializable RNG, toolkit, bots and the engine contract | ARCH GAMES | T128 | todo | - |
| T130 | Port the catalogue, pieces and level tables | ARCH GAMES | T129 | todo | - |
| T131 | Port the shared helpers of the match families | ARCH | T129 | todo | - |
| T132 | Define the client and server message contracts and the room and match views | ARCH PLAY GAMES | T129 T130 | todo | - |
| T133 | Generate golden records from the legacy engines | ARCH | T129 | todo | - |
| T134 | Port the Cube Count and Flags engine | ARCH GAMES PLAY | T131 T132 T133 | todo | engine-obs |
| T135 | Port the Heavy 13 engine | ARCH GAMES | T131 T132 T133 | todo | engine-obs |
| T136 | Port the Russian Roulette engine | ARCH GAMES | T131 T132 T133 | todo | engine-obs |
| T137 | Port the Wall Go engine | ARCH GAMES | T131 T132 T133 | todo | engine-obs |
| T138 | Port the Point Gomoku engine | ARCH GAMES | T131 T132 T133 | todo | engine-obs |
| T139 | Port the Garden stage engine | ARCH GAMES | T131 T132 T133 | todo | engine-econ |
| T140 | Port the Mystery Market engine | ARCH GAMES | T131 T132 T133 | todo | engine-econ |
| T141 | Port the Gem Black Market engine | ARCH GAMES | T131 T132 T133 | todo | engine-econ |
| T142 | Port the Auction Bingo engine | ARCH GAMES | T131 T132 T133 | todo | engine-econ |
| T143 | Port the Either Or engine | ARCH GAMES | T139 | todo | engine-econ |
| T144 | Port the HIT engine | ARCH GAMES | T131 T132 T133 | todo | engine-econ |
| T145 | Port the Memory Poker and Secret Code engine | ARCH GAMES | T131 T132 T133 | todo | engine-private |
| T146 | Port the Piggy Bank engine | ARCH GAMES | T131 T132 T133 | todo | engine-private |
| T147 | Port the Hidden Word engine | ARCH GAMES | T131 T132 T133 | todo | engine-private |
| T148 | Port the Gradation and Equation Code engine | ARCH GAMES | T131 T132 T133 | todo | engine-private |
| T149 | Port the Piece Puzzle engine | ARCH GAMES | T131 T132 T133 | todo | engine-bench |
| T150 | Port the God's Test and the Vault engine | ARCH GAMES | T131 T132 T133 | todo | engine-bench |
| T151 | Port the Symmetry Puzzle engine | ARCH GAMES | T131 T132 T133 | todo | engine-bench |
| T152 | Port the Loop Fence engine | ARCH GAMES | T131 T132 T133 | todo | engine-bench |
| T153 | Port the Equation Tower engine | ARCH GAMES | T131 T132 T133 | todo | engine-bench |
| T154 | Port the Rectangles and Spot the Difference engine | ARCH GAMES | T131 T132 T133 | todo | engine-arena |
| T155 | Port the Card Janggi and Color Link engine | ARCH GAMES | T131 T132 T133 | todo | engine-arena |
| T156 | Build the server core: rooms, lobby and identity | ARCH PLAY GAMES | T130 T132 | todo | server |
| T157 | Push views over WebSocket with reconnect and version handshake | ARCH PLAY | T156 | todo | server |
| T158 | Run matches with server timers and bots | ARCH PLAY GAMES | T157 | todo | server |
| T159 | Port the tournament rules | ARCH PLAY GAMES | T158 | todo | server |
| T160 | Run casual, practice and tournament rooms on the server | PLAY GAMES | T159 | todo | server |
| T161 | Persist rooms in PostgreSQL and restore them at boot | ARCH PLAY | T160 | todo | server |
| T162 | Build the web app shell with the socket client and identity | ARCH PLAY | T130 T132 | todo | web-shell |
| T163 | Port the design system, motion and sheet primitives | ARCH DESIGN | T162 | todo | web-shell |
| T164 | Port the entry, room list, lobby and game picker screens | ARCH PLAY GAMES | T163 | todo | web-shell |
| T165 | Port the play surfaces, status strip and warnings | ARCH DESIGN PLAY | T164 | todo | web-match |
| T166 | Port the match renderer and match art | ARCH DESIGN GAMES | T165 | todo | web-match |
| T167 | Port the Cube Count and Flags screen | ARCH DESIGN PLAY GAMES | T166 T134 | todo | web-games-a |
| T168 | Port the Heavy 13 screen | ARCH DESIGN PLAY GAMES | T166 T135 | todo | web-games-a |
| T169 | Port the Russian Roulette screen | ARCH DESIGN PLAY GAMES | T166 T136 | todo | web-games-a |
| T170 | Port the Wall Go screen | ARCH DESIGN PLAY GAMES | T166 T137 | todo | web-games-a |
| T171 | Port the Point Gomoku screen | ARCH DESIGN PLAY GAMES | T166 T138 | todo | web-games-a |
| T172 | Port the Gem Black Market screen | ARCH DESIGN PLAY | T166 T141 | todo | web-games-b |
| T173 | Port the Auction Bingo screen | ARCH DESIGN PLAY | T166 T142 | todo | web-games-b |
| T174 | Port the Symmetry Puzzle screen | ARCH DESIGN PLAY GAMES | T166 T151 | todo | web-games-b |
| T175 | Port the Garden stage screen | ARCH DESIGN PLAY GAMES | T166 T143 | todo | web-games-b |
| T176 | Draw Hidden Word as cards, slips, envelopes and plates in the new stack | DESIGN ARCH | T147 T166 | todo | web-word |
| T177 | Keep Hidden Word answers and the setter's word in the compact table in the new stack | DESIGN ARCH | T176 | todo | web-word |
| T178 | Deploy the new stack to a preview host on the VPS | ARCH | T161 T162 | todo | deploy |
| T179 | Back up the database and watch the site's health | ARCH | T178 | todo | deploy |
| T180 | Add the Playwright harness and the room flow scenarios | ARCH PLAY | T161 T192 T178 | todo | - |
| T181 | Browser acceptance for Cube Count, Flags, Heavy 13, Roulette, Wall Go and Point Gomoku | ARCH PLAY GAMES | T180 T171 | todo | - |
| T182 | Browser acceptance for Either Or, Mystery Market, Gem Black Market, Auction Bingo and HIT | ARCH GAMES | T180 T144 T175 | todo | - |
| T183 | Browser acceptance for Memory Poker, Secret Code, Piggy Bank, Hidden Word, Gradation and Equation Code | ARCH | T180 T148 T177 | todo | - |
| T184 | Browser acceptance for the arena and workbench games | ARCH GAMES | T180 T153 T155 T175 | todo | - |
| T185 | Port the calibration harness and simulator | ARCH GAMES | T138 T144 T148 T153 T155 | todo | calibration |
| T186 | Port the calibration reference players: roulette, wall, heavy, gomoku, arena-races | ARCH GAMES | T185 | todo | calibration |
| T187 | Port the calibration reference players: cards-memory, cards-trade, either, bluff-word | ARCH GAMES | T186 | todo | calibration |
| T188 | Port the calibration reference players: market-auction, logic, duels, quiz | ARCH GAMES | T187 | todo | calibration |
| T189 | Port the calibration reference players: pieces, arena-duels | ARCH GAMES | T188 | todo | calibration |
| T190 | Switch the domain to the new stack | ARCH | T179 T181 T182 T183 T184 | todo | - |
| T191 | Remove the legacy site after the owner confirms the switch | ARCH | T190 T189 | todo | - |
| T192 | Port the results, tournament and challenge screens | ARCH PLAY | T166 | todo | web-match |

## work
| id | workers | total | done | remaining | running | review | blocked | updated | history |
|---|---|---|---|---|---|---|---|---|---|
| polish | 2 | 5 | 5 | 0 | 0 | 0 | 0 | 2026-12-04T08:41:07.832Z | [history](work/polish.json) |
| resart | 3 | 6 | 6 | 0 | 0 | 0 | 0 | 2026-12-05T09:03:00.699Z | [history](work/resart.json) |
| safari | 3 | 9 | 9 | 0 | 0 | 0 | 0 | 2026-12-05T13:37:34.872Z | [history](work/safari.json) |
| hud | 2 | 25 | 19 | 6 | 0 | 0 | 0 | 2026-12-06T17:04:18.280Z | [history](work/hud.json) |

## next
- gusta-implement-task T127
