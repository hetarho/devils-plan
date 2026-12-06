# SESSIONS
> Running sessions, their claims, the inbox and the log. Written by the gusta CLI on its own branch; never merged into a code branch.

## active
| tag | host | mode | since | at | doing | branch | commit | session |
|---|---|---|---|---|---|---|---|---|
| allcal | ihaelam-ui-MacBookPro | autopilot | 2026-12-06T09:07Z | 2026-12-06T09:07Z | - | gusta-session-start-allcal-94d8067f | 8a480387f16f | 374d224cf723a1bb068314f2 |

## inbox
- 261203 decided PLAY-4: Initial visual tone → dark violet with an acrylic cube photo for feedback (alt: light table-game treatment)
- 261203 decided GAMES-6: Starting pieces 0–10 (default one), top two earn two and one, and one reserved piece adds five points up to 100 → a shared optional advantage keeps each game and the existing total score scale intact.
- 261203 decided GAMES-7: 오리지널 상황 10개에서 3·5·7개를 중복 없이 추첨하고, 각 라운드 보상은 10점 만점으로 환산한다.
- 261203 decided GAMES-9 GAMES-11 PLAY-6: 큐브는 모든 참가자가 정답을 낼 때까지 유지하고 설정한 문제 수를 다 풀면 결과로 이동합니다. 룰렛은 6석 신호 타일로 진행하며 기타 게임은 방장의 봇 채우기 선택으로 빈자리를 채웁니다.
- 261204 decided GAMES-12: No source states how 상생 partners form or what an unpaired 상생 player gets, and the broadcast cut that step → keep mutual selection, leftover pairs by placement order and no bonus for one left over (alt: treat the unpaired player as rivalry)
- 261204 decided GAMES-9: The broadcast table had six players and six chambers; a smaller room has no reference → keep one tile per seat with one penalty below five seats (alt: six fixed positions with empty seats)
- 261204 decided GAMES-17: Gradation: the wiki and the dealer's result line say two wins in a row, the English rule narration says first to two wins → keep two straight wins (alt: first to two wins)
- 261204 decided -: Undecided settings version, agent-block and agents → off (package.json has no version), true (CLAUDE.md and AGENTS.md now carry the gusta block) and claude,codex (alt: leave unset | claude only)
- 261204 parked PLAY-7: 토너먼트에 상금 집계가 없어 상금의 징표(양자택일·미스터리 거래소·비밀금고·신의 시험)가 결과 문구로만 남는다. 방송처럼 상금을 쌓아 보여 줄지는 주인이 정한다. 지금은 신의 시험에서 징표를 골라도 피스 10개를 준다.
- 261204 decided GAMES-16: 방송에 없거나 딜러 없이는 진행할 수 없는 규칙은 사이트 규칙으로 유지 → 유배지 퍼즐 15분 제한, 보석 암시장 동률 경매 추첨, 시간이 없는 단계의 제한 시간 (alt: 방송대로 제한 없이 진행하거나 합의 투표를 새로 만든다)
- 261204 decided PLAY-7: 신의 시험은 하루 한 명만 도전 → 근거는 딜러 설명이 아니라 출연자 발언 두 건 (alt: 실패 직후 다른 유배자도 도전)
- 261204 decided GAMES-16: Owner: pre-author and verify the irregular cuts and sample assembly for each puzzle. At the buzzer judge the assembled silhouette around an arbitrary fold after any rigid motion. Specify and test exactly how much placement error is accepted, including just-outside gaps, overlaps and angular drift. Treat edge snapping and judging as separate tolerances.
- 261204 decided GAMES-19 T033: 대칭 퍼즐 세트의 조각 수와 가짓수는 요청에 없음 → 색마다 조각 4개, 색마다 직접 만든 세트 3종을 시드로 고름. 모두 사이트 창작이며 방송 도안·개수라고 하지 않음 (alt: 시드로 대칭 실루엣을 무작위로 잘라 세트를 생성)
- 261204 decided GAMES-19 T032: 작업 중 겹친 배치를 막을지, 손 배치 오차를 어디까지 봐줄지 → 작업 중에는 어디든 놓을 수 있고 버저에서만 겹침·분리·반사 대칭을 판정. 맞춤 보조로 붙인 배치는 항상 통과하고 눈에 보이는 틈·겹침은 탈락 (alt: 겹치게 놓는 순간 서버가 거절)
- 261204 decided GAMES-19: 한 연결 도형의 기준 → 변을 맞댄 조각만 이어진 것으로 보고 꼭짓점만 닿으면 분리로 판정. 돌려야만 겹치는 회전 대칭은 탈락. 기존 격자판 규칙과 같음 (alt: 꼭짓점 접촉도 연결로 인정)
- 261204 decided GAMES-19 T034: 방 난이도와 미완성 자리 순위 기준 → 난이도와 무관하게 같은 세트를 주고(지금처럼 컴퓨터 속도만 달라짐), 15분 종료 때는 통과한 색 수 다음으로 가장 크게 이어 붙인 조각 수로 순위 (alt: 난이도별로 조각 수를 다르게)
- 261204 decided DESIGN-8 T035: 대칭 퍼즐 작업대 화면 구성 → 한 번에 한 색만 보이고 색 탭 3개로 전환, 받침 없이 조각이 늘 작업대 위에 있음. 손잡이로 자유 회전하고 버튼·키로 단계 회전, 붙을 변·꼭짓점만 표시하고 대칭 여부는 알려 주지 않음 (alt: 세 색을 한 작업대에 모두 펼치고 옆에 받침을 둠)
- 261204 decided GAMES-19: 요청의 서버 판정/개인정보 보호 유지 읽기 → 지금처럼 서버가 판정하고 자리별 작업대와 정답 배치를 다른 사람·브라우저에 보내지 않는다는 뜻으로 해석. 새 개인정보 정책은 만들지 않음. 방송 근거 중 현민·동재의 각 맞추기는 요청문이 준 자막 읽기를 그대로 적었고 이 세션에서 자막을 다시 열어 보지는 않음 (alt: 개인정보 처리 정책을 따로 정한다)
- 261204 parked T032 T033 T034 T035: 대칭 퍼즐 기획 커밋 4745f15(GAMES r21, DESIGN r6, T032~T035)를 기획 브랜치 main에 올리지 못함. indirect 세션의 통합 관문 9ec6500c가 verified 단계에서 main을 잠근 채 마감(04:18Z)을 넘겨 멈춰 있어 plan-push가 integration-frozen으로 거절됨. 그 관문을 끝내거나 정리한 뒤 symtable worktree에서 vibe plan-push를 다시 실행하면 T032부터 구현할 수 있음. 태스크 번호는 예약돼 있어 다시 채번하지 않음
- 261204 decided review/ui-motion-261204: 첫 화면 지연 로딩, 대칭 퍼즐 드래그, 공유 효과의 관측된 문제 → 세 작업 채택 (alt: 진단만 기록 | 화면 전면 변경)
- 261204 decided review/play-sheet-261204: 게임 정보 시트가 벤치와 초점을 움직임 → 열린 동안 정보 버튼을 유지 (alt: 별도 초점 복원 코드 | 현재 동작 유지)
- 261204 decided review/stage-fit-261204: 게임판과 상태 영역에 중복 레이아웃 발생 → 관측 요청을 프레임 단위로 합침 (alt: 현행 유지 | 배치 방식 재설계)
- 261205 decided review/picture-props-261205 T042 T043 T044 T045: Which CSS-drawn game objects get pictures in this run → generic match hook with Hidden Word envelopes and buzzers, Heavy 13, Russian Roulette, Gomoku stones and Wall Go pawns (alt: all seventeen generic games at once | one game only) — owner invoked gusta-self-improve for this scope; visual-only, four file-disjoint units fit the 60 minute default
- 261205 decided review/picture-props-261205: Publish the planning commit to origin/main with plan-push → kept on the session branch (alt: plan-push now) — task numbers are reserved remotely and the direct invocation grants no remote publication
- 261205 decided review/picture-props-261205 T046: Adopt F7 in this run after all → yes, as T046 following T042 (alt: leave it for the next run) — T042 was submitted early, the frames already exist in the props atlas, and the unit fits the remaining time
- 261205 decided review/picture-props-261205 T048: Fix the God's Trial phone overlap in this run → yes, as T048 (alt: park for a later run) — the owner asked for it during the run and it is a one-stylesheet layout bug reproduced at 390×844 and 360×740
- 261205 parked review/picture-props-261205: F9: pictures for the vault room objects and for each player's cards on the HIT, STAY table need either Korean label matching on the client or new per-card cells in the view the server sends. The owner chooses; the second changes the server view and its tests
- 261205 parked review/picture-props-261205 DESIGN-6: F11: Memory Poker and Secret Code card faces are drawn in CSS and DESIGN-6 fixes how they look. Drawing them from an atlas needs the owner to revise DESIGN-6 first
- 261205 suggest review/picture-props-261205: F8 and F10 were not started: Gradation cups and cubes, Equation Tower blocks, God's Trial tiles and Equation Code lamps need one more atlas (about 45 minutes with review); the garden tree and manholes already have frames 11-13 in boards-atlas and need what game.feature holds per manhole checked first (about 30 minutes)
- 261205 suggest review/picture-props-261205: No DESIGN decision says that physical game objects are drawn from atlas frames; this run rests on the owner's request alone. Recording it in DESIGN (atlas contract, values stay as text over the picture) would let later sessions keep it without asking
- 261205 suggest T046: HIT, STAY at 390 px wide: a shown and a hidden card use the same card face and differ only by the label under them, 공개 or 비공개, drawn at 7.4 px (the generic cell detail size, unchanged by this run). A mark on hidden cards or a larger label would make it readable; Coin Trace bank places have the same 7.4 px label
- 261205 suggest T043 T048 T044: Small leftovers from review, none blocking: Heavy 13 clips 2-3 px off the ends of the weight-6 rock in the hand; the God's Trial tray changes from the grid back to wider tiles once 18 or fewer tiles remain; public/tabletop.css:388 .roulette-token.is-start is now overridden and can be deleted; God's Trial still scrolls as one panel at 360x740 and 390x664, and making those fit needs a one-row status line or smaller cells, which is the owner's choice
- 261205 decided review/picture-props-261205 T046 T048: Finish T046 after the 60-minute budget ended at 17:45 KST → yes, with T048 (alt: stop at the submitted lanes only) — T046 was mid-implementation at 17:41 and the owner was told then that it would be finished unless they said stop; with the phone checks and closing the run ended at 18:35 KST, 50 minutes over
- 261205 decided review/safari-screens-261205 T051 T052 T053 T054 T055 T056: Which Safari findings to implement under the owner gusta-self-improve call → F1–F13: recover from failed draws, keep the seat, catch up after a pause, one guarded reload for a stale tab, phone touch fixes, server guards (alt: fix only the tournament screen | wait for a real-device reproduction)
- 261205 decided review/safari-screens-261205: Engine-difference findings F14 F15 F17 → rejected: WebKit and Chromium measured equal at 390×700, and ARCH-2 supports current Safari (alt: add fallbacks for Safari before 16)
- 261205 decided ARCH-2: Supported browsers → current Chromium and current Safari on macOS, iOS and iPadOS, phone-sized touch screen first, as the owner asked on 261205 (alt: keep Chromium only)
- 261205 parked review/safari-screens-261205: F18 build identity: a new X-Build response header plus an automatic reload on the room list when the build changes needs the owner (recommended: adopt; it stops a stale tab before it breaks)
- 261205 parked review/safari-screens-261205 ARCH-1: F19 every code push to main rolls out the API and drops every room in play; persisting rooms or gating rollouts changes ARCH-1 or the deploy flow and needs the owner
- 261205 parked review/safari-screens-261205: Real Safari could not be driven: turn on Allow remote automation in Safari Settings > Developer to let sessions check real Safari; iPhone-only items (focus zoom, held drag, double tap) await a device check after landing
- 261205 suggest review/safari-screens-261205: F20 F21 later cycles: a DOM-free room sync module with tests, one engine table in server.mjs, one per-game fact table in the catalogue
- 261205 decided T053 T055: iPhone-only acceptance lines that no session can observe before landing → moved out of acceptance into each task result as not-run, post-land, owner check; never marked passed (alt: mark them checked as earlier tasks did | block the lanes until a device check)
- 261205 decided -: Adopted the independent review's follow-ups as F22-F24 -> T057 (hover on touch in shared styles), T058 (match view retries its own redraws), T059 (server late-failure log, bounded stop test). Reason: same failure families as F8/F10/F13, small and behaviour-preserving. Shell lane sent back for two P2 fixes plus the first-draw retry on the tournament-to-match path.
- 261205 suggest -: Review leftovers, none blocking, for a later cycle: (1) public/modes.css 33-39 mode-card hover looks have no (hover: hover) guard; (2) public/app.js about 575-585: when a view's createView throws on every attempt the table is remounted on every poll and may leave a matchMedia listener and observers behind until the guarded reload, and the comment there describes a placeholder ending that the code does not reach; (3) public/match-view.js: an update that returns early on an already-shown cube does not reset the cube failure count (harmless).
- 261205 parked -: F16 stays open: the :has() re-evaluation dependence could not be measured on an older Safari engine because older Playwright WebKit builds do not install on this macOS; needs a device or simulator on iOS 16 or 17 from the owner.
- 261205 parked -: Idle rooms never expire: a room nobody polls stays in memory and in the public room list until the next rollout (cap 200). Found when a post-deploy smoke test left room 374158 behind. Expiring idle rooms changes what players see, so the owner decides.
- 261206 decided review/play-info-261206 T060 T061: Heavy 13 screen (F1 F3–F7) → adopted as T060 T061 without the outcome preview (alt: adopt the preview too | first unit only) — the stand total against 13 is the fact every choice rests on, and the change keeps rules, moves and the server view.
- 261206 decided review/play-info-261206 T062 T063 T064: HIT, STAY seats as pictures (picture-props-261205 F9) → the server sends per-card cells and seat state, additive only, with a new hit-atlas (alt: parse the label text in the browser | keep text seats) — the owner asked for picture seats on 261206; parsing Korean labels is brittle and the labels are pinned by tests.
- 261206 parked review/play-info-261206: Heavy 13 F2 and F8 need the owner: (F2) preview on each stand of what the held rock would do ("+5 → 15 · 벌점 +2"), recommended no, since the sum is the game; (F8) a full record of every public placement in the sheet, recommended yes if the broadcast table kept placed rocks in view.
- 261206 decided review/play-info-261206 T065 T066: Russian Roulette screen (F14–F19 F22) → adopted as T065 T066, rotation preview as arrows only (alt: also restate my record of the arriving tile | no preview) — the ring never showed whose turn it was and moved at every turn; the order is derived from the round, so the server view gains nothing.
- 261206 parked review/play-info-261206: Russian Roulette F20 and F21 need the owner: (F20) say on the rotation preview what I recorded about the tile that would arrive at my seat; (F21) mark my ✓/✕ records as uncertain after a rival hidden action. Both make the screen track for the player; recommended no for F20 and a light "?" badge for F21 only if false alarms are acceptable.
- 261206 decided DESIGN-7 DESIGN-11: Record the owner 261206 instruction in DESIGN → DESIGN-7 gains "decision facts stay on the table", DESIGN-11 says game objects are pictures (alt: keep it only in the review notes | park for the owner) — DESIGN-7 put "cards only there to consult" away, which would have kept the gem card values off the table; the owner asked three times (261203, 261205, 261206) for pictures instead of CSS.
- 261206 decided review/play-info-261206 T067 T068: Gem Black Market screen (F23–F27) → adopted as T067 T068; seen cards are pinned where and when I saw them and go stale on a later public exchange (alt: the server follows each seen card to where it is now | keep the notebook only) — following the card would track for the player; the notebook already shows these sightings, far from the slot.
- 261206 parked review/play-info-261206: F28 shared shell, needs the owner: on a phone the result sheet lists the last record and the deck before the standings, and the status line shows the tournament score ("0점") beside a game own seat score ("5점"), which reads as a contradiction in Gem Black Market. Both are in public/app.js and affect every game.
- 261206 decided PLAY-9 T069: 연습 한 판 더의 난이도 선택 위치 → 결과 화면 안에서 고르고 바로 시작, 기본은 방금 판의 난이도 (alt: 게임 선택 화면을 그 게임이 고른 채로 다시 열기 | 난이도 묻는 작은 창)
- 261206 decided PLAY-9 T069: 한 판 더의 난이도 목록 → 게임 선택 화면과 같은 쉬움·보통·어려움(선택 화면에 랜덤이 없어 랜덤 없음), 난이도가 플레이를 바꾸지 않는 오목·러시안 룰렛·벽 바둑도 선택 화면처럼 같은 선택을 보여 줌 (alt: 랜덤 추가 | 고정 난이도 게임은 선택 숨기기)
- 261206 decided PLAY-9 GAMES-11 T069: 한 판 더의 컴퓨터 좌석과 점수 → 연습 시작 때처럼 좌석을 다시 채우고 방 봇 난이도(보통) 유지, 고르는 건 게임 난이도뿐, 점수·조각은 연습 재경기처럼 처음 값으로 (alt: 결과 화면에서 봇 난이도도 고르기 | 점수 누적)
- 261206 decided PLAY-9 T069: 한 판 더의 진행 방식과 화면 → 방금 판의 진행 방식(네모 세기 유배지 매치 등) 유지, 기존 결과 버튼 스타일로 다른 게임 연습하기 옆에 두고 새 이미지 자산은 만들지 않음, 서버에 replay 동작 하나로 처리해 선택 화면이 깜빡이지 않게 함 (alt: 진행 방식도 고르기 | 클라이언트가 rematch 뒤 start를 이어 호출)
- 261206 decided GAMES-11 T070 T076: 다섯 단계의 값·표시 이름 → 기존 easy/normal/hard 사이 순서를 지키고 양 끝에 `beginner` 아주 쉬움, `expert` 아주 어려움을 더함 (alt: 입문·고수 표시 | very-easy·very-hard 값)
- 261206 decided GAMES-20 T077 T078 T079: 보정할 대표 게임과 기준 → Wall Go·Point Gomoku 1:1과 6석 Russian Roulette 생존율, 봇 판단 코드와 분리된 각 좌석 시야만 쓰는 스크립트 기준 플레이어 (alt: HIT, STAY | Heavy 13 — 진행 중인 화면 태스크 T060–T064가 같은 파일을 건드림)
- 261206 decided GAMES-20 T075: 상대 판단이 없는 퍼즐 경주의 보통 풀이 시간 → 시뮬레이션하지 않고 현재 normal 값을 평균 플레이어 추정치로 유지·보고서에 명시 (alt: 외부 풀이 기록으로 환산 | 사내 측정)
- 261206 decided T070 T076: 구현 순서와 공용 계약 → public/bot-levels.js 한 목록과 levelTable(키 누락 시 오류)·단계 확장 규칙을 먼저 두고, 게임군별로 양 끝을 붙인 뒤 마지막에 서버·로비에 노출, 5단계 스윕은 games/matches/bot-levels.test.mjs에 둠 (alt: 서버부터 열고 미지원 게임은 fallback | test.mjs 스윕 확장)
- 261206 decided GAMES-20: 허용 오차 → 게임당 시드 고정 400판, normal 45–55%, beginner 30% 이하, expert 70% 이상, 6석은 평균 생존율 ±5점과 양 끝 ±10점 이상, 단계마다 상승 (alt: 1000판·±3점 | 순서만 확인)
- 261206 decided GAMES-20: 실제 사람 비교 절차 → 연습 1판을 마친 규칙 숙지 플레이어 10명 이상·게임당 100판 이상, 95% 구간이 허용 오차를 벗어나면 재조정, 그 전까지 보고서는 시뮬레이션 추정이라고 적음 (alt: 30판 소규모 | 서비스 기록 수집 — 개인정보 정책이 없어 채택하지 않음)
- 261206 decided T071: Beginner step below easy where easy is already random: Roulette rechecks a tile its own checks show as a penalty about half the time; Heavy 13 picks the heaviest public stand colour about half the time; expert Roulette always deposits as the notes say though 1500-seed survival stays within noise of hard (alt: beginner spends more credits per turn / leave tuning to T079)
- 261206 decided GAMES-11 T072: 미스터리 거래소 봇이 공개 단계(insight) 이후 규칙 전체를 쓰는 기존 추론 모델 → 유지하고 새 단계로 넓히지 않음(expert는 hard와 같은 단계), 결과 limits에 기록 (alt: 자리가 본 문장 조각만 읽는 게이트로 바꿔 normal·hard 세기를 다시 맞춤)
- 261206 decided GAMES-11 T074: T074 확장 규칙에서 벗어난 극단값 → Secret Code beginner 정답률 1/10(규칙대로면 0이라 영영 못 풂), Piggy Bank expert slip .03(0이면 점수가 안 나 판이 안 끝남)·beginner는 easy보다 반 단계만 낮춤(한 단계면 전원 음수로 안 끝남), Memory Poker expert 15칸 기억(16이면 expert끼리 늘 무승부 재배분) (alt: 규칙 그대로 두고 종료 장치를 새로 만든다)
- 261206 decided T077 GAMES-20: Wall Go 보정 손잡이 → 단계별 무작위 여유(slack)와 easy의 상위 절반 제한만 조정: beginner 아무 수, easy 7, normal 4.5, hard 3(expert와 순서를 벌리려고), expert 0. 수읽기·배치·평가 가중치는 유지 (alt: 낮은 단계의 평가 가중치를 약하게)
- 261206 decided T077: 보정 보고서 파일명 261206-botcalibration은 FORMAT 보고서 이름 규칙(태그 2–8자)에 어긋남 → 261206-botcal.md로 바꾸고 GAMES-20 링크와 T078·T079 touches를 경로만 고침 (alt: 세션 보고서 261206-botlevel.md에 합치기)
- 261206 decided T078 GAMES-20: Point Gomoku 보정 손잡이 → 단계별 예산 흔들림(budgetSwing)만 조정: easy는 무작위 입찰 대신 판세 입찰에 ±5칩, normal ±2칩(이전 ±1), hard·expert 0, beginner는 무작위 입찰 유지. 지점 선택 잡음·가드·가중치는 유지 (alt: normal 지점 선택 잡음을 키운다 | 방어 가중치를 낮춘다)
- 261206 decided -: play-info-261206 F29–F37 (Point Gomoku) adopted as T080–T081, lane gomoku-board after Heavy 13 and Russian Roulette land. Basis: owner's 261206 delegation; evidence seen by the coordinator (844×390 bid tray cut off and scrolling, board 318px→197px at 390×664, 9px seat dots). Kept: hint dots, next-round sentence, rival's hidden chip count (GAMES-13). Landscape floor follows DESIGN-7 as written.
- 261206 decided -: play-info-261206 F38–F46 (Auction Bingo) adopted as T082–T084, lane auction-table after the Gems and Gomoku lanes. Last-round prices on the lots adopted for the latest round only; a 'most I can spend' figure not adopted (does the player's sum). T065 acceptance reworded: the ring holds its box in play phases; at the result it moves 12px because the shared status panel grows a practice row (public/app.js, outside the lane). T066/T081: atlas stays lossy under 1 MB (lossless grew the roulette sheet 0.79→2.6 MB).
- 261206 suggest -: Shell: when a practice game ends the status panel grows a '다른 게임 연습하기' row, so a table moves about 12px at 390×844 and zooms to 0.94 at 844×390 at the result (seen on Russian Roulette, T065). Reserve the row's room or show it in the sheet; T069 (한 판 더) edits the same row.
- 261206 decided T079 GAMES-20: Russian Roulette tuning knob → normal slips to a random affordable action 1 turn in 3 (was 1 in 5); expert turns the ring and checks publicly instead of the pool escape and private check, which measured as costing survival; hard keeps them as its step below; beginner and easy stay (alt: a lookahead of the other seats' visible escapes for expert | a recheck after hidden actions — neither raised survival)
- 261206 suggest T079 GAMES-20: Russian Roulette expert misses the GAMES-20 +10-point survival tolerance: 400 matches seed 1 give +6.1 (72.8% vs 66.7%), and the best setting tried reaches only +3.1 over 3000 matches, because every turn costs a credit, hidden exchanges and other seats' ring turns move penalties after a seat's last move. Plan either a stronger expert rule (e.g. credit timing toward the end) or a roulette-specific expert tolerance in GAMES-20. See spec/reports/261206-botcal.md.
- 261206 suggest -: Russian Roulette: ring tiles are 35px at 390×664 and about 30px at 844×390, under the 44px press target (predates T065/T066; seen in review 381037c8). A follow-up could enlarge the ring on short stages.
- 261206 parked T065 T066 T062: Landing of Russian Roulette (gate 67f25e98, verified, candidate 80dc9d3, base febc221) cannot finish: local main holds an unpushed landing of another session (8fa03c9, T085), so finish answers land-moved; a verified gate has no abandon/repair. Needs the owner: let local main be set back to febc221 for the landing and then fast-forwarded to the tested merge 3f4177a, or approve a manual ff-merge and push as on 261204. HIT, STAY (e6b55dc) waits behind it. Not worked around.
- 261206 suggest T067 T068: Gem Black Market, left from review round 3 (P3): nine seats on a wide stage cut computer names to "컴퓨…" when the grid takes a sixth column (public/tables.css:373); peek button 42x20 at 844x390 hides "피스 1개로" (tables.css:455-457); nine-seat market slots 42/39px on phones; the bomb fade also greys fresh pins (tables.css:181); exchange icon touches the stale tag by 2-3px at 844x390.
- 261206 decided T065 T066 T062 T067: Landing past the stuck gate 67f25e98: the owner, asked on 261206, said to push everything including the other session's work → merged local main (T085) into the session branch (5d0283e, npm test 285, screen smoke of five games at three sizes), git merge --ff-only on main and git push origin main febc221..5d0283e (alt: set local main back for the gate; hold deploys). The gate record stays verified and was not edited.

## unlanded
| id | tag | branch | commit | at |
|---|---|---|---|---|
| T065 | work | gusta-session-self-improve-hud-d71cd637 | 80dc9d30ac9d | 2026-12-06T07:44Z |
| T066 | work | gusta-session-self-improve-hud-d71cd637 | 80dc9d30ac9d | 2026-12-06T07:44Z |
| T062 | work | gusta-session-self-improve-hud-d71cd637 | e6b55dcd2b25 | 2026-12-06T07:52Z |
| T063 | work | gusta-session-self-improve-hud-d71cd637 | e6b55dcd2b25 | 2026-12-06T07:52Z |
| T064 | work | gusta-session-self-improve-hud-d71cd637 | e6b55dcd2b25 | 2026-12-06T07:52Z |
| T067 | work | gusta-session-self-improve-hud-d71cd637 | d02b2f99ff5f | 2026-12-06T08:44Z |
| T068 | work | gusta-session-self-improve-hud-d71cd637 | d02b2f99ff5f | 2026-12-06T08:44Z |

## log
- 261206 gusta-update-ssot GAMES start (allcal request: calibrate normal in every other game)
- 261206 hud: deploy 2 pushed main 5d0283e (Russian Roulette T065 T066, HIT STAY T062-T064, Gem Black Market T067 T068, plus T085 of session botplay), CI run 47631575437; Gomoku review round 1 changes_requested (3 P2) sent back
- 261206 hud: Gem Black Market approved in round 3 (review df3ef843), integrated at d02b2f9, coordinator screen check ok at 390x664 and 390x844 (round end settles, no page scroll); Gomoku lane submitted at 245268c, review assigned
- 261206 T067 T068 integrated
- 261206 hud: HIT, STAY integrated at e6b55dc, coordinator screen check ok (390x664 390x844 844x390 1024x768 1280x800: no page scroll, controls in view); Gomoku lane T080 T081 claimed (attempt debfe1eb); landing parked on stuck gate 67f25e98
- 261206 T062 T063 T064 integrated
- 261206 T065 T066 integrated
- 261206 hud: deploy 1 done — main febc221 pushed, CI/CD run 47620064550 test/build/rollout success, Workers Builds success, live check of Heavy 13 at 390×664 ok. Reviews: HIT round 2, Gems round 1, Roulette round 1 all changes_requested (two P2 each), fixes assigned
- 261206 T085 done
- 261206 hud: Heavy 13 (T060 T061) landed on main through the joint gate with replay and botlevel (candidate 82899c4), main pushed as febc221 — first deploy of this run
- 261206 T079 done
- 261206 hud: Heavy 13 lane (T060 T061) approved in round 3 and integrated at 197835d; session ready; joint gate waits for the live botlevel session (solo refused: spec/STATE.md overlap with replay and botlevel)
- 261206 T078 done
- 261206 T060 T061 integrated
- 261206 hud: Point Gomoku scouted, F29–F37 adopted, T080–T081 planned; Heavy 13 resubmitted for round-3 review
- 261206 T077 done
- 261206 T076 done
- 261206 T075 done
- 261206 T074 done
- 261206 T073 done
