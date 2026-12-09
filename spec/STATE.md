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
| DESIGN | 17 | 17 | - | 0 |
| GAMES | 48 | 48 | - | 0 |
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
| T327 | Gradation table header: score plaque, seat plates and labels that hold their text | DESIGN PLAY ARCH | - | todo | - |
| T328 | Gradation duel fills the table: big cups and cubes, a landscape layout, even height | DESIGN PLAY ARCH | T327 | todo | - |
| T337 | 버티는 손: the last holding hand keeps spending until it lets go | GAMES ARCH | - | todo | - |
| T338 | 하나와 스물: computers raise at most once a betting round, small in the first | GAMES ARCH | - | todo | - |
| T339 | Re-measure the `normal` bots of 버티는 손 and 하나와 스물 after the rule and betting fixes | GAMES | T337 T338 | todo | - |
| T340 | 외로운 숫자 table: seven seats, the hand and the keep choice on the screen at every size | DESIGN GAMES PLAY | - | todo | - |
| T341 | 하나와 스물 table: six seats, readable cards and the whole builder on the screen at every size | DESIGN GAMES PLAY ARCH | T338 T340 | todo | - |
| T342 | Play shell for legend games: the whole origin line on a narrow screen, no standings that contradict the table | DESIGN GAMES PLAY | - | todo | - |
| T343 | Picker: inductee captions read over their covers, a blocked legend card dimmed once | DESIGN GAMES | - | todo | - |

## next
- gusta-implement-task T337 T338
- gusta-implement-task T271
- gusta-implement-task T320 T321
- gusta-implement-task T313
- gusta-implement-task T327 T328
