# SESSIONS
> Running sessions, their claims, the inbox and the log. Written by the gusta CLI on its own branch; never merged into a code branch.

## active
| tag | host | mode | since | at | doing | branch | commit | session |
|---|---|---|---|---|---|---|---|---|
| go1208 | hq-dev1-pve2-vm2 | autopilot | 2026-12-08T09:20Z | 2026-12-08T11:04Z | T234 | gusta-session-start-go1208-6a5163c0 | f2a000a4bfd4 | 82076ffde6d00468dc02d447 |

## inbox
- 261204 parked PLAY-7: 토너먼트에 상금 집계가 없어 상금의 징표(양자택일·미스터리 거래소·비밀금고·신의 시험)가 결과 문구로만 남는다. 방송처럼 상금을 쌓아 보여 줄지는 주인이 정한다. 지금은 신의 시험에서 징표를 골라도 피스 10개를 준다.
- 261205 parked review/picture-props-261205: F9: pictures for the vault room objects and for each player's cards on the HIT, STAY table need either Korean label matching on the client or new per-card cells in the view the server sends. The owner chooses; the second changes the server view and its tests
- 261205 parked review/picture-props-261205 DESIGN-6: F11: Memory Poker and Secret Code card faces are drawn in CSS and DESIGN-6 fixes how they look. Drawing them from an atlas needs the owner to revise DESIGN-6 first
- 261205 suggest review/picture-props-261205: F8 and F10 were not started: Gradation cups and cubes, Equation Tower blocks, God's Trial tiles and Equation Code lamps need one more atlas (about 45 minutes with review); the garden tree and manholes already have frames 11-13 in boards-atlas and need what game.feature holds per manhole checked first (about 30 minutes)
- 261205 parked review/safari-screens-261205: Real Safari could not be driven: turn on Allow remote automation in Safari Settings > Developer to let sessions check real Safari; iPhone-only items (focus zoom, held drag, double tap) await a device check after landing
- 261205 parked -: F16 stays open: the :has() re-evaluation dependence could not be measured on an older Safari engine because older Playwright WebKit builds do not install on this macOS; needs a device or simulator on iOS 16 or 17 from the owner.
- 261206 parked review/play-info-261206: Heavy 13 F2 and F8 need the owner: (F2) preview on each stand of what the held rock would do ("+5 → 15 · 벌점 +2"), recommended no, since the sum is the game; (F8) a full record of every public placement in the sheet, recommended yes if the broadcast table kept placed rocks in view.
- 261206 parked review/play-info-261206: Russian Roulette F20 and F21 need the owner: (F20) say on the rotation preview what I recorded about the tile that would arrive at my seat; (F21) mark my ✓/✕ records as uncertain after a rival hidden action. Both make the screen track for the player; recommended no for F20 and a light "?" badge for F21 only if false alarms are acceptable.
- 261206 parked review/play-info-261206: F28 shared shell, needs the owner: on a phone the result sheet lists the last record and the deck before the standings, and the status line shows the tournament score ("0점") beside a game own seat score ("5점"), which reads as a contradiction in Gem Black Market. Both are in public/app.js and affect every game.
- 261206 parked review/play-info-261206: Mystery Exchange, owner decisions not adopted: a price history per stock; a bar of my assets against the 1.5M/3M/6M/10M thresholds; any preview of the next price from the disclosed rules; whether "살 수 있는 만큼 매수" and "최대 N주" should keep computing the affordable quantity (they do today).
- 261206 parked review/play-info-261206: Wall Go, owner decisions not adopted: marking a region already closed or a running territory count while a round is on; any preview of a wall that would close a region. Across games (F53 F55): the 12px shell clock that is hidden on rivals' turns, and the 7.4px detail text of the shared match view — each needs a task with a sweep of every game.
- 261206 suggest T098 GAMES-20: All-game calibration closed with open rows: Piggy Bank not calibrated (normal 99.9%, apply the revised reference and slip .21 from the T094 suggest), Gem Black Market levels not ordered by match rank, Russian Roulette expert +6.1 of +10, Rectangle Count team mode without values (team-probe suggest needs arena.mjs), plus Cube Count at its upper edge (54.9%). Plan one follow-up task per row with touches on its engine files. See the summary in spec/reports/261206-gamecal.md.
- 261207 suggest GAMES-11: 봇 난이도(다섯 단계)도 단계마다 무엇이 달라지는지(답하는 시간·실수율) 같은 방식으로 보여 줄 수 있음 — 이번 요청 범위 밖이라 원하면 /gusta-sketch로
- 261207 suggest ARCH-10 T167: T167 works with the already installed three.js renderer, but ARCH-10 calls for React Three Fiber and Drei. Keep final acceptance evidence for the current renderer and track replacing it with the declared React 19-compatible dependencies; do not treat the offline-install workaround as a change to ARCH-10.
- 261207 suggest T186 T135 T136: 654e602에서 보정 비교를 재확인했다. pnpm calibrate shelf --matches 10 --seed 1은 레거시 보정표와 5개 레벨 수치가 다르고, pnpm calibrate roulette --matches 1 --seed 1은 simulate.ts의 생존 결과 연결 자리에서 종료된다. 게임 엔진과 브라우저는 검수를 통과했다. 보정 실행기의 좌석·진행 규칙을 대조해 표 일치 여부를 별도로 검증한다.
- 261208 decided PLAY-13 ARCH-8 T197 T199: How does the server tell a same-tab reconnect from another tab while it still holds the old connection? → a random tab ID in sessionStorage sent with hello, kept only across a reload (navigation type reload) so duplicated or restored tabs get a new one; same device and tab ID takes the seat over, the displaced connection gets seatHeld and renews its tab ID (alt: server pings the old holder and hands over after no pong within a few seconds, no contract change but slower and wrong when an abandoned socket still answers | BroadcastChannel check between tabs in the browser)
- 261208 decided PLAY-15 ARCH-8 T198: How fast must the app notice a silently dropped connection? → app ping 5 s after each reply, 5 s reply window, check at once on visibilitychange visible, online and pageshow; PLAY-15 bounds 10 s while shown and 5 s after the tab is shown again or the network returns; 10 s connect timeout (alt: 15-20 s interval with a 5-10 s window, fewer messages but up to 30 s to notice | server-sent app-level heartbeat that the app times out)
- 261208 decided PLAY-13 T199: What does a reload that resumes a seat show first? → the room screen with a 방에 다시 연결하는 중… status until the first view; a refused resume goes to the room list with the reason and seatHeld to the entry as before (alt: a reconnecting overlay on top of the room list | a full-screen splash before any screen)
- 261208 decided ARCH-8 T197: Is the hub rethrowing non-RoomError failures (which ends the api process and drops every room's connections) in this request's scope? → yes, inside T197: the hub logs the failure, refuses the request to its sender and keeps serving; room timer callbacks stay out of scope (alt: leave it and rely on the container restart | a process-wide uncaughtException handler that logs and continues)
- 261208 decided ADMIN-1 ARCH-14 T225: 관리자 비밀번호 보관 → 솔트 scrypt 해시를 기본값으로 코드에 두고 env ADMIN_PASSWORD_HASH가 있으면 그것을 쓴다. 평문은 spec·코드·번들·로그 어디에도 없다. 해시는 기획 단계에서 만들어 검증했다 (alt: 해시를 env에만 두고 기본값 없음 — 관리자가 owner 설정 전까지 안 됨 | 평문 env)
- 261208 decided ADMIN-1 ARCH-14 T225 T226: 관리자 로그인·상태 → hello 뒤 WebSocket admin.login으로 확인하고, 기기 ID에 묶인 HMAC 토큰을 localStorage brain-games-admin에 두어 hello로 보낸다. 키는 ADMIN_TOKEN_SECRET 또는 해시에서 유도해 배포 뒤에도 유지되고 비밀번호를 바꾸면 모두 풀린다. 실패는 기기·연결당 10분 5회, 서버 전체 30회로 제한 (alt: HTTP POST /api/admin | DB 세션 저장 | IP별 제한)
- 261208 decided ADMIN-2 T228 T229 T231: AI 고르는 곳 → 대기실은 봇 자리마다(방 기본값은 다섯 단계 유지), 연습은 벽바둑을 골랐을 때 컴퓨터 단계 옆에서. 벽바둑이 아닌 게임을 AI 자리와 함께 시작하면 이유와 함께 거절 (alt: 방 기본값에도 AI | 다른 게임에서는 AI 자리를 expert로 대신 둠 | 게임 선택에서 다른 게임을 숨김)
- 261208 decided ADMIN-3 ADMIN-4 T227 T229: AI 좌석 진행 → 엔진은 AI 자리를 사람처럼 90초 제한으로 기다리고, 서버가 이동+벽 조합 선택지를 결정 API에 보내 최고 확률 수를 같은 act 경로로 둔다(동률은 목록 순서). 키 없음·실패·10초 초과는 그 턴 expert 수, 차례 시간이 다 되면 엔진도 expert 수. 관리자에게만 notice 메시지로 짧게 알림 (alt: 엔진 안 봇 지연 안에서 기다림 | 모든 사람에게 알림)
- 261208 decided ADMIN-1 ARCH-14: 도메인 → 관리자·AI 좌석은 새 ADMIN 도메인과 ARCH-14로 기획했다. GAMES r32·PLAY r17에 아직 태스크로 안 나뉜 변경이 있어 그 문서를 개정하면 그 변경과 섞이기 때문 (alt: GAMES-11·PLAY-3 개정)
- 261208 suggest ADMIN-3 T230: OpenRouter 키를 만들 때 키 자체에 사용 한도(credit limit)를 걸어 두면 관리자 토큰이 새더라도 비용이 묶인다. 앱 안에는 따로 지출 한도를 두지 않았다.
- 261208 suggest T230: OpenRouter decision API shape unverified: do a first live check with the key (request {model,input,options[{id,description}]}, ranking from the first {id,probability} array; X-Title is percent-encoded) and fix toRequestBody/fromResponse in apps/server/src/match/openrouter.ts if it differs
- 261208 decided T200: Flags repeats row [easy 2, normal 3, hard 2] is not monotone, so the order test would fail → set 3 at all five steps as GAMES-10 says (three passes at every step); normal unchanged (alt: exempt the row from the order test | keep 2 at steps 1,2,4,5)
- 261208 decided GAMES-11 T240: practice per-seat computer menus: which games? → every practice game with two or more computers shows one menu per computer, one computer keeps the single menu (alt: Wall Go only | one shared menu plus per-seat overrides) — the lobby's per-seat rule, no game-specific split
- 261208 decided GAMES-11 PLAY-9 T240: practice menu names and defaults → 컴퓨터 1, 컴퓨터 2 … in the seats' naming order; each starts at the practice bot level (normal by default), is kept on return to the picker and on 한 판 더, and an AI choice falls back to the practice level when the game changes away from Wall Go (alt: plain 봇 1/봇 2 labels | reset menus on every return)
- 261208 decided GAMES-11 T239: practice start contract → room.start carries bots, one level or AI value per computer seat in name order, stored as settings.botSeats; a missing or short list leaves the rest at the room bot level; the older single botDifficulty and botAi stay accepted (alt: replace the single fields | per-seat room.botLevel messages before start)
- 261208 decided ADMIN-2 T241: where an AI seat shows its model in game → the AI label replaces the bot mark on the Wall Go seat chips (shortened with an ellipsis inside the chip, the board never resizes) and in the result ranking as 컴퓨터 1 (AI · Jev 1.14); the lobby name keeps (봇) because its seat menu already shows the label (alt: the label in the lobby name too | a short AI mark without the model)
- 261208 decided DESIGN-7 T240: practice picker layout for two or three menus → the menus sit in the existing bot level spot as a compact wrapping grid with no new scroll area and the start button in view, checked from 360 px to 1280 px by the host agent check (alt: a fold-out sheet per seat | a second setup step)
- 261208 decided ADMIN-6: ADMIN-6 화면: 관리자에게만 방 줄마다 '강제 종료' 버튼, 누르면 방 이름을 보여 주는 확인 시트(기존 Sheet)에서 한 번 더 확인. 대안: 줄 안에서 바뀌는 인라인 확인, 브라우저 기본 confirm 창. 이유: 줄 높이·스크롤을 늘리지 않고(DESIGN-7) 실수 방지, 기존 시트 재사용. 좁은 폭에서는 보이는 글자를 '종료'로 줄이고 aria-label은 전체 이름.
- 261208 decided ADMIN-6: ADMIN-6 서버: 종료 요청은 HTTP가 아니라 WebSocket 'admin.closeRoom'으로 보내고, 방 안의 모두와 요청한 관리자에게 'closed'를 보낸다. 연습 방 코드는 없는 방과 같은 안내로 거절. 대안: HTTP DELETE /api/rooms/:code, 연습 방도 코드로 닫기 허용. 이유: 관리자 여부는 연결마다만 알고(ARCH-14), 연습 방은 범위 밖이며 코드 탐색을 막음.
- 261208 decided ADMIN-6: ADMIN-6 결과: 닫힌 방의 진행 중 게임은 정산 없이 타이머·AI 차례만 멈추고 방을 지운다(점수·순위 기록 없음). 방 밖에 저장된 기록은 그대로(지금은 방 밖 기록이 없음). 다시 들어오기는 기존 '방을 찾을 수 없습니다' 안내, 서버 로그는 방 코드만. 대안: 남은 사람 기준으로 결과 정산 후 닫기. 이유: 요청이 '결과 없이 끝남'을 원하고 강제 종료는 비정상 종료라서.
- 261208 decided T208 GAMES-10: How should T208 meet "the answer limit covers the board's rectangle count" without breaking the step-3 goldens, and how should the step-5 deal treat 0 targets? → keep the limit at 2500 (above the 7×7 box's 784 rectangles) as one named RECT_ANSWER_LIMIT that the engine check, refusal text, entry max and contract all read, so the golden views stay unchanged. Non-trap step-5 targets are drawn from rectangles with a nonzero sum, so a 0 target only comes from the trap draw (1 in 5): target 0 when more than 50 rectangles sum to 0, otherwise a target no rectangle reaches. The GAMES-10 blank share (0, 50, 40, 40, 60%) is exempted by name from the monotone-steps test. (alt: a per-board limit equal to the rectangle count, which changes the recorded entry max | allowing natural 0 targets, which puts about 28% of boards on target 0)
- 261208 suggest ARCH-3: move task check `bash -c 'pnpm run --if-present typecheck && pnpm exec vitest run --project engine --project contracts packages/engine/test/games/rect-steps.test.ts packages/engine/test/games/rect-sum.test.ts packages/engine/test/games/branch-choice.test.ts packages/engine/src/catalog.test.ts packages/engine/test/calibration.test.ts packages/contracts/src/games/arena.test.ts'` to the final gate (ARCH batch): it averaged 66s over 2 runs
- 261208 decided ADMIN-7: 관전 켜는 곳: 연습 설정 화면의 컴퓨터 메뉴 옆, 관리자에게만 보이는 관전 켜기/끄기 하나로 정함(켜면 메뉴가 컴퓨터 1…N, 벽바둑 3개). 대안 별도 관전 연습 모드 카드는 진입 단계가 늘어 택하지 않음.
- 261208 decided ADMIN-7: 관전 대상 게임: 연습에서 컴퓨터 자리가 생기는 모든 게임(AI 모델은 지금처럼 벽바둑만, 혼자 푸는 게임은 스위치 없음)으로 정함. 대안 벽바둑만은 규칙이 게임마다 갈려 택하지 않음.
- 261208 decided ADMIN-7: 관전 진행·결과: 관리자는 기존 관전자 시야(배지·공개 시계)로 보고 컴퓨터는 지금 봇 속도 그대로, 속도 조절·일시 정지 없음. 한 판 더·다른 게임 연습하기는 관전 스위치와 좌석 선택을 유지하고, 관전 판은 누구의 기록·조각·점수·GAMES-20 보정에도 들어가지 않음(관리자를 cast 밖에 두어 보장).
- 261208 decided ADMIN-7: 관전 중 나가기: 사람 없는 연습 방처럼 방이 닫히고 판·컴퓨터·AI 차례가 멈춤. 탭만 닫으면(나가기 아님) 지금 연습 방·AI 좌석과 같이 방이 남아(PLAY-13) 판이 끝까지 진행되며 AI 호출은 게임 턴 한도 안에서 끝남 — 따로 막지 않음(바꾸려면 /gusta-sketch).
- 261208 decided ADMIN-7: 서버 계약: room.start에 observe(불리언)를 더하고 settings.observe로 유지. 관리자 아님은 403 관리자만 관전할 수 있어요., 컴퓨터 자리 없는 게임은 409 컴퓨터와 하는 게임만 관전할 수 있어요.로 거절. 관리자를 cast에서 빼는 방식은 토너먼트 beginStage의 players 교체를 따름. 테스트는 서버·웹 Vitest만, 실제 결정 API·로컬 e2e 없음.
- 261208 parked T248: T248 observe mode was pushed to main (57c717d) without the integration gate, by owner request ("MAIN에 빠르게 푸시해 검증은 다른 세션에 맡기고"). Not run: pnpm test on 57c717d (CI runs it before deploy) and the T248 agent acceptance (admin practice → Wall Go → 관전 on → 컴퓨터 1~3 = Jev / Perplexity / Liquid; spectator badge and clock, all three move, no-key notice, ranking names the three models and not the admin; 한 판 더 and 다른 게임 연습하기 keep 관전 and the choices; leaving mid-game returns to the room list and the room is gone; non-admin sees no 관전; 360 and 1280 px fit). A one-off driver for it is at /tmp/claude-2378/s/663678968770/scratchpad/accept/observe.mjs (node observe.mjs <repo> <baseURL> <outDir> <adminPassword>), if that machine-local file still exists.
- 261208 suggest ARCH-3: move task check `pnpm run --if-present typecheck && pnpm exec eslint packages --no-warn-ignored && pnpm exec prettier --check packages && pnpm exec vitest run packages/engine/test/games/spot-diff.test.ts packages/engine/src/games/shared packages/engine/src/catalog.test.ts packages/engine/test/calibration.test.ts packages/engine/test/golden-record.test.ts packages/contracts` to the final gate (ARCH batch): it averaged 85s over 2 runs
- 261208 decided T214 GAMES-10: T214 Secret Code step mix: how to encode the five steps and the relation conditions? → level rows deck 12/18/26/26/26, lowestNumber at step 1, conditions (clue cards before position clues) [3–4 eq + number, 4, 6, 5–6, 5–6], inequalities [0,0,0,1–2,1–3], relations [0,0,0,0,1–2], positions text (none, colour/shape, colour/shape/number, colour/shape only where needed, none); clues are picked most-narrowing first within each category's quota, one clue per measure, and step 4 keeps the unique try with the fewest position clues among its first 9. The conditions row is exempted by name from the monotone-steps test because GAMES-10 gives step 1 fewer equalities on a smaller deck. Relations are "most" and "least" common colour or shape of one card among the four (ties share the place); "second most common" was dropped because with four cards it always equals "least". Secret Code left the full legacy calibration table comparison (header still checked) until GAMES-20 re-measures it. (alt: a fixed equality count per step with a monotone row | random picks without the greedy search, which rarely leaves one set at step 5 | keep "second most" as a separate label)

## unlanded
| id | tag | branch | commit | at |
|---|---|---|---|---|
| T191 | e2e | gusta-session-start-e2e-a01d3667 | bc5c98ce3eb8 | 2026-12-08T01:20Z |
| T209 | go1208 | gusta-session-start-go1208-6a5163c0 | 6325436282be | 2026-12-08T09:40Z |
| T214 | go1208 | gusta-session-start-go1208-6a5163c0 | 7f1983486e46 | 2026-12-08T10:02Z |
| T215 | go1208 | gusta-session-start-go1208-6a5163c0 | 41a087cd23d8 | 2026-12-08T10:08Z |
| T216 | go1208 | gusta-session-start-go1208-6a5163c0 | 7d3fd3344cba | 2026-12-08T10:19Z |
| T218 | go1208 | gusta-session-start-go1208-6a5163c0 | 4eef693dff81 | 2026-12-08T10:27Z |
| T210 | go1208 | gusta-session-start-go1208-6a5163c0 | 3031637880e5 | 2026-12-08T10:39Z |
| T221 | go1208 | gusta-session-start-go1208-6a5163c0 | af7ce8bd2d08 | 2026-12-08T10:50Z |
| T249 | go1208 | gusta-session-start-go1208-6a5163c0 | 107925ef99e8 | 2026-12-08T10:52Z |
| T222 | go1208 | gusta-session-start-go1208-6a5163c0 | 4d2f66d68b21 | 2026-12-08T11:01Z |

## log
- 261208 T222 done
- 261208 T249 done
- 261208 T221 done
- 261208 T210 done
- 261208 T218 done
- 261208 T216 done
- 261208 T215 done
- 261208 fix ci: Chromium for the spot art test in the CI test job; deploy/themes e2e follow the spot picture screen
- 261208 T214 done
- 261208 T209 done
- 261208 T237 done
- 261208 T213 done
- 261208 T204 done
- 261208 T217 done
- 261208 T248 done
- 261208 T247 done
- 261208 gusta-update-ssot ADMIN r4 (ADMIN-5✎ ADMIN-7+ practice observe mode); gusta-create-task ADMIN → T247 T248
- 261208 gusta-update-ssot ADMIN start (practice observe mode request)
- 261208 T212 done
- 261208 T211 done
