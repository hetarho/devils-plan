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
| ARCH | 11 | 11 | - | 0 |
| DESIGN | 16 | 16 | - | 0 |
| GAMES | 47 | 47 | - | 0 |
| PLAY | 18 | 18 | - | 1 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T238 | Spot the Difference: nine more scenes, a new cover, the old prop art removed | GAMES DESIGN | T314 T318 | todo | - |
| T271 | Generate the first resumable cloze partition for the expanded word edition | GAMES | T265 T266 T267 | todo | - |
| T272 | Verify both human association and room variety before enabling the edition | GAMES ARCH | T269 T270 T292 | todo | - |
| T273 | Evaluate the 20,000 extra hint rankings against the enlarged answer bank | GAMES | T265 T292 | todo | - |
| T277 | Generate cloze partition 1 of 13 for the expanded word edition | GAMES | T271 | todo | - |
| T278 | Generate cloze partition 2 of 13 for the expanded word edition | GAMES | T277 | todo | - |
| T279 | Generate cloze partition 3 of 13 for the expanded word edition | GAMES | T278 | todo | - |
| T280 | Generate cloze partition 4 of 13 for the expanded word edition | GAMES | T279 | todo | - |
| T281 | Generate cloze partition 5 of 13 for the expanded word edition | GAMES | T280 | todo | - |
| T282 | Generate cloze partition 6 of 13 for the expanded word edition | GAMES | T281 | todo | - |
| T283 | Generate cloze partition 7 of 13 for the expanded word edition | GAMES | T282 | todo | - |
| T284 | Generate cloze partition 8 of 13 for the expanded word edition | GAMES | T283 | todo | - |
| T285 | Generate cloze partition 9 of 13 for the expanded word edition | GAMES | T284 | todo | - |
| T286 | Generate cloze partition 10 of 13 for the expanded word edition | GAMES | T285 | todo | - |
| T287 | Generate cloze partition 11 of 13 for the expanded word edition | GAMES | T286 | todo | - |
| T288 | Generate cloze partition 12 of 13 for the expanded word edition | GAMES | T287 | todo | - |
| T289 | Assemble and stage the complete expanded word score edition | GAMES | T288 | todo | - |
| T290 | Audit the complete expanded word score edition | GAMES | T289 | todo | - |
| T291 | Compare behavior across the expanded word score edition | GAMES | T290 | todo | - |
| T292 | Reproduce the expanded word build and verify interruption recovery | GAMES | T291 | todo | - |
| T293 | Bundle step before the game list: 1·2 레전드 게임 or 데블스 플랜 3 | GAMES PLAY ARCH | - | todo | - |
| T294 | Hall of fame art: bundle covers and the inductee card frame | DESIGN GAMES | T293 | todo | - |
| T295 | Legend evidence report: praise, episode and mechanics of the four entries | GAMES ARCH | - | todo | - |
| T296 | Wall Go season 2 rules as a legend entry | GAMES ARCH | T293 T295 | todo | - |
| T301 | 하나와 스물 engine, bots and catalogue entry | GAMES ARCH | T293 T295 | todo | - |
| T302 | 하나와 스물 table: card and chip art, equation builder, e2e spec | DESIGN PLAY GAMES ARCH | T301 T294 T331 T329 | todo | - |
| T303 | Calibrate the `normal` bots of the legend games | GAMES | T296 T301 T304 T306 | todo | - |
| T304 | 외로운 숫자 engine, bots and catalogue entry | GAMES ARCH | T293 | todo | - |
| T305 | 외로운 숫자 table: card art, two-slot play and keep step, e2e spec | DESIGN PLAY GAMES ARCH | T304 T294 T331 | todo | - |
| T306 | 버티는 손 engine, server hold timing, bots and catalogue entry | GAMES ARCH | T293 | todo | - |
| T307 | 버티는 손 table: hold button, elapsed board and 표식 art, e2e spec | DESIGN PLAY GAMES ARCH | T306 T294 T331 | todo | - |
| T313 | Spot the Difference: layered scene format and its build tool | GAMES DESIGN | - | todo | - |
| T314 | Spot the Difference: the campsite redrawn as a layered scene | GAMES DESIGN | T313 | todo | - |
| T315 | Spot the Difference: dealing a layered scene | GAMES | T313 T314 | todo | - |
| T316 | Spot the Difference: play the layered campsite | GAMES DESIGN ARCH | T315 | todo | - |
| T317 | Spot the Difference: the calibration reference remembers things | GAMES | T316 | todo | - |
| T318 | Spot the Difference: remove the grid scene code | GAMES | T317 | todo | - |
| T319 | Spot the Difference: re-measure the normal bot on the layered scenes | GAMES | T238 T318 | todo | - |
| T320 | Gradation view carries its picture table as data | DESIGN GAMES ARCH | - | todo | - |
| T321 | Gradation art: cups, cubes, screen, stand and seat plates | DESIGN GAMES | - | todo | - |
| T322 | Gradation picture screen: cups, cubes, screen and stand on the table | DESIGN PLAY GAMES ARCH | T320 T321 | todo | - |
| T323 | Gradation motion: cube drop, cup slide, lift at the reveal, duel and match wins | DESIGN GAMES ARCH | T322 | todo | - |
| T325 | Wall Go season 2 search: shared first place and fallback reuse | GAMES ADMIN ARCH | - | todo | - |
| T327 | Gradation table header: score plaque, seat plates and labels that hold their text | DESIGN PLAY ARCH | - | todo | - |
| T328 | Gradation duel fills the table: big cups and cubes, a landscape layout, even height | DESIGN PLAY ARCH | T327 | todo | - |
| T329 | Fix review findings of T301 | ARCH | - | todo | - |
| T330 | Season 2 Wall Go art: the fourth seat's green pawns | DESIGN | - | todo | - |
| T331 | Legend games in the play shell: the entry's name and line, and the game's own progress | GAMES PLAY | - | todo | - |
| T332 | Season 2 Wall Go table: one word for the break, and the four-seat controls inside the frame at 844×390 | GAMES DESIGN | - | todo | - |

## next
- gusta-implement-task T320 T321
- gusta-implement-task T313
- gusta-implement-task T293 T295
- gusta-implement-task T271
- gusta-implement-task T324 T325
- gusta-implement-task T327 T328
- gusta-implement-task T329
- gusta-implement-task T331 T332 T330
