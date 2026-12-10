# 벽바둑 — botlab 결과

`/botlab`을 벽바둑(2인전·3인전)에 돌린 결과다. 세 층(봇, 결정 AI, LLM)의 산출물과 수치, 재현 명령을 모았다. 단계별 해설과 다른 게임으로 가져갈 교훈은 `.claude/skills/botlab/references/wall-go.md`에 있다.

- 측정일 2026-12-09, 12코어 공용 기계(부하 6~17), 결정당 예산 100 ms.
- 명령은 저장소 루트에서 실행한다. `K=.claude/skills/botlab/scripts`, `R=botlab/games/wall/results`.
- 구간은 95%. 구간이 기준선을 포함하면 "차이를 확인하지 못함"이다.

## 한눈에

| 층 | 산출물 | 결과 |
|---|---|---|
| 봇 | `strategies/champion.ts` (1대1 판 `mcts` + 3인전 첫 판 `deep`) | 2인전에서 expert를 98.0% (95.3…100), 다른 시드에서 99.0% (97.0…100) 이김. 3인전(expert 둘과) 두 시드 120판에서 생존 100%·첫 판 1등 56.7% (47.7…65.2)(고른 값 66.7%·33.3%). fault 0, 평균 80 ms, 조용한 기계에서 최대 81~106 ms(붐빈 기계의 100판 한 번에서 308 ms) |
| 결정 AI | 후보 = 우승 봇의 상위 3수, 지시문 `trust` | **세기 목적으로는 채택하지 않음.** 가장 나은 조합(pplx)이 우승 봇과 같은 세기(57.5%, 41.2…73.8), jev는 더 약함(32.5%) |
| LLM | 같은 카드, 대화형 모델(추론 끔) | **채택하지 않음.** deepseek가 expert의 상위 3수에서 고르면 expert와 같음(47.5%), 직접 두면 1수 읽기 코드에게 20% |

**제품에 들어간 것**(9절): 엔진의 `expert`가 고정 작업량 탐색(`work=60000`)이 됐고, AI 좌석의 선택지는 그 탐색의 방문 수 상위에서 나온다. 엔진 expert는 실험실 탐색과 수 하나까지 같다(380수 중 380수). 난이도 사다리와 직접 두어 보는 대시보드는 8절과 `dashboard.html`.

세기를 만든 것은 봇 층이었다. 모델에게 고르게 한 모든 조합(묶음 6개 × 모델 3~5개 × 지시문 2~3개)에서 "가장 나은 고정 선택"을 구간 밖으로 넘은 것은 없다.

## 1. 봇

### 공식 대회 (주최자 실행)

2인전 리그, 대진마다 20판(오프닝 10개 × 좌우), 참가작 여섯 + 이식한 expert:

| 선수 | book 오프닝 | own 오프닝 | 평균 ms / 최대 ms (두 리그 중 큰 값) | fault |
|---|---|---|---|---|
| `mcts` | 90.4% | 86.7% | 80 / 215 | 0 |
| `deep` | 88.3% | 86.7% | 82 / 169 | 0 |
| `tuned` | 41.3% | 52.5% | 24 / 252 | 0 |
| `race` | 47.5% | 43.3% | 31 / 209 | 0 |
| `rollout` | 45.0% | 45.0% | 80 / 261 | 0 |
| `trio` | 30.0% | 18.3% | 24 / 164 | 0 |
| `core:expert` | 7.5% | 17.5% | 15 / 237 | 0 |

`mcts` 대 `deep`: book 12승 8패, own 11승 9패(합 40판 57.5%, ±16) — 리그로는 가르지 못했다. 둘과 나머지 사이는 구간 밖이다(둘 다 다른 참가작을 90% 이상 이김).

3인전 탁자, 30판씩(시드 10개 × 자리 3회전). 고른 값은 생존 66.7%, 첫 판 1등 33.3%:

| 탁자 | 생존 / 첫 판 1등 |
|---|---|
| X + expert 둘 | deep 96.7 / 56.7 · mcts 100 / 26.7 · race 86.7 / 46.7 · rollout 100 / 73.3 · trio 100 / 96.7 · tuned 86.7 / 33.3 |
| trio, rollout, mcts | 26.7 / 23.3 · 83.3 / 70.0 · 90.0 / 6.7 |
| trio, rollout, deep | 30.0 / 13.3 · 73.3 / 36.7 · 96.7 / 50.0 |
| trio, mcts, deep | 23.3 / 20.0 · 90.0 / 23.3 · 86.7 / 56.7 |
| rollout, mcts, deep | 3.3 / 3.3 · 100 / 43.3 · 96.7 / 53.3 |
| trio, rollout, race | 60.0 / 40.0 · 73.3 / 36.7 · 66.7 / 23.3 |
| trio, rollout, tuned | 63.3 / 46.7 · 70.0 / 40.0 · 66.7 / 13.3 |
| trio, trio, rollout | 56.7 / 13.3 · 60.0 / 23.3 · 83.3 / 63.3 |
| rollout, rollout, trio | 83.3 / 30.0 · 76.7 / 46.7 · 40.0 / 23.3 |

- `deep`은 앉은 탁자 넷에서 모두 생존 87~97%, 첫 판 1등 50~57%. 섞인 탁자 셋(90판) 합계: 생존 93.3%, 첫 판 1등 53.3%.
- `mcts`는 생존 90~100%지만 거의 결승(1대1)에서 살아남는 것이고, 첫 판 1등은 7~43%.
- `trio`와 `rollout`의 expert 상대 성적(96.7%, 73.3%)은 expert의 응수를 정확히 예측해서 나온 것이다. 예측이 빗나가는 탁자에서 `trio`는 생존 23~63%, `rollout`은 `mcts`·`deep`과 앉으면 생존 3.3%.
- **`trio`는 실격**: `trio, rollout, deep` 탁자에서 한 수에 236초를 쓰고 fault 1, `trio, rollout, mcts`에서 최대 1.3초. expert만 상대한 적격 심사에서는 드러나지 않았다.

### 2차전: 새 시드로 확정

상위 둘을 선발에 쓰지 않은 시드로 다시 쟀다(book 오프닝, `--seed 11001`).

| 대진 | 결과 | 판 수 |
|---|---|---|
| `mcts` 대 `deep` | **61.0%** (51.6…70.4) | 100 |
| `mcts` 대 expert | **98.0%** (95.3…100) | 100 |
| `deep` 대 expert | **96.0%** (92.2…99.8) | 100 |
| `mcts` 대 잡음 섞인 expert (`core:mix?p=0.15`) | 100% (60승 0패) | 60 |
| `deep` 대 잡음 섞인 expert | 96.7% (92.1…100) | 60 |

잡음 섞인 expert(수의 15%를 2순위로 둠, 예측할 수 없음)에게도 같은 성적이므로 두 참가작의 세기는 expert의 수를 예측해서 나온 것이 아니다.

제거 실험(부품 하나를 끄거나 expert의 값으로 되돌린 것 대 본래 설정, 60판씩):

| 바꾼 것 | 본래 설정 상대 승률 | 뜻 |
|---|---|---|
| `mcts?alpha=0` — 트리 안의 미니맥스 섞기를 끔 | 31.7% (19.7…43.6) | 평균만 쓰는 MCTS는 이 게임의 수읽기를 놓친다 |
| `mcts?gap=0.6` — expert의 열린 변 벌점을 되살림 | 25.0% (14.8…35.2) | expert의 그 가중치가 해롭다 |
| `deep?ms=40` — 시간을 반으로 | 30.0% (18.2…41.8) | 깊이(속도)가 곧 세기다 |

2차전에서 100판짜리 한 번에 최대 308 ms(`mcts`)와 331 ms(`deep`)가 한 수씩 나왔다(부하 12, 평균 CPU 78 ms). 기계가 붐빌 때의 벽시계 튐이며, 제품에 넣을 때는 시간 목표를 낮춰 여유를 둔다.

### 우승작: `champion` = 1대1 판은 `mcts`, 3인전 첫 판은 `deep`

2차전까지의 근거: 2인전은 `mcts`가 `deep`을 구간 밖으로 이겼고(61.0%), 3인전 첫 판은 `deep`이 어느 탁자에서나 1등을 가장 많이 했다(50~57% 대 `mcts` 7~43%). 두 근거 모두 아래 "최종 확인"의 새 시드에서 약해졌다. `strategies/champion.ts`는 판의 종류에 따라 둘 중 하나에게 맡기는 20줄짜리 합성이다. 2인전에서는 `mcts`와 같은 선수다.

합성본 확인(새 시드 `--seed 12001`, 탁자는 60판씩):

| 측정 | `champion` | 비교 |
|---|---|---|
| 2인전 대 expert, own 오프닝 (60판) | 95.0% (89.5…100), 평균 73 ms·최대 83 ms | |
| 3인전: + expert 둘 | 생존 100% (94.0…100) · 첫 판 1등 63.3% (50.7…74.4) | 리그 때 `mcts` 100 / 26.7, `deep` 96.7 / 56.7 (30판씩) |
| 3인전: + 잡음 섞인 expert 둘 | 생존 100% (94.0…100) · 첫 판 1등 71.7% (59.2…81.5) | `mcts` 95.0 / 36.7 · `deep` 98.3 / 66.7 |
| 3인전: `champion`, `mcts`, `deep` 한 탁자 | 생존 68.3% (55.8…78.7) · 첫 판 1등 28.3% | `mcts` 71.7 / 35.0 · `deep` 60.0 / 36.7 |

약한 상대와 앉으면 합성본이 두 부품의 좋은 쪽을 다 가진다(첫 판은 `deep`만큼, 생존은 60판 전승). 센 셋이 한 탁자에 앉으면 셋 다 고른 값(66.7% / 33.3%) 근처이고 **서로 가르지 못했다** — 합성본이 부품보다 낫다고 말할 수 있는 것은 약한 상대와의 탁자까지다.

### 최종 확인: 세 번째 시드, 조용한 기계

두 번째 게임 검증에서 나온 키트 수정(시드 섞기, 감시 장치, 최대 CPU 시간 열)을 넣은 뒤, 다른 일을 멈춘 기계에서 `--seed 20001`로 다시 쟀다(부하 2~7, 워커 6).

| 측정 | 결과 | 판 수 |
|---|---|---|
| 게이트: 이식한 expert 대 엔진 expert | 20쌍 모두 한 판씩 나눠 가짐(19승 2무 19패) — 같은 선수. 코어 300판 22,281수·이식 봇 675수 동일 | 40 |
| `champion` 대 expert, book | **99.0%** (97.0…100), 평균 80 ms · 최대 81 ms | 100 |
| `champion` 대 expert, own | **96.7%** (92.1…100), 평균 73 ms · 최대 85 ms | 60 |
| `mcts` 대 `deep` | 53.0% (44.0…62.0). 2차전과 합쳐 200판 **57.0%** (50.5…63.5) | 100 |
| 3인전: `champion` + expert 둘 | 생존 100% · 첫 판 1등 50.0% (37.7…62.3). 두 시드 120판: 100% (96.9…100) · **56.7%** (47.7…65.2) | 60 |
| 3인전: `champion`, `mcts`, `deep` | 생존 65.0 / 73.3 / 61.7 · 첫 판 1등 33.3 / 43.3 / 23.3. 두 시드 120판 첫 판 1등: 30.8% · 39.2% · 30.0% | 60 |

- expert를 이기는 것은 세 시드에서 같다(95~99%).
- `mcts`가 `deep`보다 낫다는 것은 200판을 합쳐야 구간이 50%를 겨우 벗어난다. 둘은 100 ms에서 거의 같은 세기다.
- **"3인전 첫 판은 `deep`"은 센 탁자에서는 확인되지 않았다.** expert 둘과 앉으면 합성본의 첫 판 1등이 고른 값(33.3%)보다 분명히 높지만(56.7%), 센 셋이 앉은 탁자 120판에서는 `mcts` 39.2% · 합성본 30.8% · `deep` 30.0%로 구간이 모두 겹친다. 합성을 유지할 근거는 약한 상대와의 탁자뿐이다.

시간을 줄였을 때(같은 시드 묶음 `--seed 21001`, 100판씩 · expert 상대는 60판씩):

| 결정당 목표 | `mcts` 대 `deep` | expert 상대 | 가장 오래 걸린 수 |
|---|---|---|---|
| 100 ms (기본 80·92) | 57.0% (50.5…63.5), 200판 | `mcts` 98.0% · `deep` 96.0% | `mcts` 82 ms · `deep` 110 ms |
| 40 ms | **62.5%** (53.4…71.6) | — | `mcts` 70 ms · `deep` 179 ms |
| 20 ms | **64.5%** (56.0…73.0) | `mcts?ms=20` 86.7% (79.0…94.4) · `deep?ms=20` 91.7% (84.9…98.4) | 아래 |

- 20 ms(expert 자신의 평균 16 ms와 비슷한 시간)로도 두 봇은 expert를 87~92% 이긴다. 서버 시간을 아껴야 하면 세기의 대부분을 지킨 채 목표를 내릴 수 있다.
- 짧은 시간에서는 `mcts`가 `deep`을 구간 밖으로 이긴다.
- `deep`은 목표를 낮춰도 드물게 목표를 크게 넘긴다: 40 ms에서 2,500수 중 세 수가 143~179 ms(CPU 시간도 같으므로 탐색 자체가 넘긴 것), 20 ms에서 한 수가 211 ms. `mcts`는 CPU 시간으로 97 ms를 넘지 않았다. 20 ms 측정의 첫 여섯 판에는 벽시계만 220~290 ms로 튄 수가 네 번 있었는데(CPU 26~38 ms) 이것은 기계가 멈춘 것이다.
- 그래서 시간을 줄여 넣는다면 `mcts` 하나로 가는 편이 낫다(짧은 시간에서 더 세고, 목표를 넘기지 않고, 3인전에서 `deep`보다 못하다는 증거가 없다).

`mcts`(`strategies/mcts.ts` 613줄 + `mcts.fast.ts` 574줄, 자체 검사 135,764수 동일):

- **탐색**: 한 수 전체(이동+벽)를 가지로 하는 PUCT 트리. 노드를 처음 열 때 모든 자식 수를 빠른 1수 읽기(먼저 닿는 칸 수, 비트보드로 자식당 0.66 µs — expert의 읽기는 11.9 µs)로 점수 매겨 정렬해 두고, 방문이 늘수록 다음 자식을 연다. 리프 값은 가장 좋은 자식의 점수다.
- **값**: 승률로 다룬다(2인전은 우세의 시그모이드, 3인전은 자리별 소프트맥스). 가지의 값은 평균 30% + 트리를 따라 올린 미니맥스 70%를 섞는다(암묵적 미니맥스 백업).
- **구현**: 트리를 미리 잡아 둔 배열에 넣어 가비지 컬렉션 멈춤을 3.5 ms 아래로, 다음 차례에 쓸 가지는 이어 쓴다. 80 ms 동안 중반 1,000~3,000회, 종반 2~3만 회 반복하며 주 변화를 6~11수 읽는다.
- 열린 변 벌점은 0(expert 0.6).

`deep`(`strategies/deep.ts`, 1,327줄, 자체 검사 0.56M수 동일):

- **탐색**: 반복 심화 미니맥스 알파-베타 + PVS, 조브리스트 전치표, 킬러·히스토리 수 정렬, 두고 되돌리기(할당 없음). 92 ms까지 깊이를 늘린다 — 2인전에서 전폭 4~5.5수(expert는 상위 8/5/4수만 3수).
- **속도**: 판을 32비트 정수 둘의 비트보드와 열린 변 마스크로 들고, 노드마다 층별 채우기 한 번으로 "각자 먼저 닿는 칸"과 판 종료 여부를 함께 얻는다. 초당 약 150만 노드.
- **평가**: 먼저 닿는 칸 수의 차 − 0.15 × 열린 변(expert는 0.6). 끝난 판은 정확한 승패(±1000 + 점수 차).
- **3인전 첫 판**: 두 상대가 모두 나를 깎는다고 보는 탐색(paranoid), 끝난 판은 "1등인가"만 센다. 벽 부수기는 expert와 같은 값 max(2.5, 12 × (1 − 봉쇄 칸/49))으로 아껴 쓴다 — 이것이 없으면 첫 판 1등이 16.7%, 있으면 56.7%.
- **자기 배치**: 가치 상위 10칸을 각각 탐욕 배치로 완성해 고정 깊이 탐색으로 고른다(효과는 확인하지 못함: 91.7% 대 91.7%).

닫은 갈래는 `wall-go.md` 3절에 있다. 요점: 속도(비트보드)와 시간 전부 쓰기가 세기의 대부분이고, expert의 "열린 변 벌점 0.6"은 독립된 네 참가작이 모두 0~0.3으로 내렸다.

알려진 약점: 두 참가작 모두 수 선택에 난수를 쓰지 않는다. 같은 국면을 네 번씩 물으면 `mcts`는 60국면 중 91.7%, `deep`은 98.3%에서 네 번 모두 같은 수를 둔다(`predict.ts`; 달라지는 것은 시간으로 끊기는 자리뿐). 사람이 같은 수순으로 다시 두면 같은 판이 나올 수 있다 — 제품에 넣을 때 값이 거의 같은 수들 사이에서 난수로 고르게 한다. 붐비는 서버에서는 벽시계가 부풀어 덜 읽는다(`deep?ms=80`으로 목표를 낮출 수 있다; 10 ms로 expert에게 82.5%(20판, 67.8…97.2), 3 ms로 70.0%(43.9…96.1)). 엄격한 타입 검사(noUncheckedIndexedAccess)는 통과시키지 않았다.

## 2. 결정 AI

### 질문의 모양

코드가 후보를 만들고(봇의 상위 3수, 또는 스타일별 제안), 카드(규칙 요약 + 판 그림 + 형세 숫자)와 후보마다 "둔 직후의 숫자"를 붙여 한 번 묻는다. 모델은 `o1`/`o2`/`o3` 중 하나를 고른다. 정의는 `model.ts`의 `prompts`, 조립은 키트의 `question.ts`.

실제로 보낸 질문 하나(`keep`, expert의 상위 3수):

```
Wall Go on a 7x7 board. Columns a-g left to right, rows 1-7 top to bottom.
A turn moves one pawn and builds one wall on a side of the cell it moved to. Square pawns (#) go 1 or 2 cells straight; round pawns (o) go 1 cell, or 1 cell and then 1 more after a turn. Pawns cannot cross walls or other pawns.
The board ends when walls separate every player from every rival. You score the cells of each closed area that holds only your pawns.
In the board: Y = your pawn, R = a rival pawn, | and --- are walls.
The options are the strongest found by a search that reads three turns ahead, listed best first: o1 is the search's choice. Counts right after a move can mislead, because the rival answers next; the search has already read that answer. Keep o1 unless another option clearly wins more: it ends the board with you winning, or seals clearly more cells for you.

     a   b   c   d   e   f   g
   +---+---+---+---+---+---+---+
 1 | .   .   .   .   .   .   . |
   +   +   +   +   +---+   +   +
 2 | .   .  Yo   . | .  Ro | . |
   +   +   +---+   +   +   +   +
 3 | .   .   . | .   . | . | . |
   +   +   +   +   +   +   +   +
 4 | .   .   .  R# |Y#   .   . |
   +   +   +   +   +---+   +   +
 5 | .   . | .   .   .   .   . |
   +   +   +   +   +   +   +   +
 6 | .  Ro |Y#   .  R#  Yo   . |
   +   +   +---+   +   +   +   +
 7 | .   .   .   .   .   .   . |
   +---+---+---+---+---+---+---+

One-on-one game: win the board.
Stage: middle (12 walls built).
Cells you reach first: 23; best rival: 24. Sealed cells: you 0, best rival 0. The board is even.
Open edges of your land: 15 (each is a way in for a rival).
Phase: move one pawn, then build one wall beside it.

instructions: You play Y on the board. Choose the option that gives you the best chance to win.

o1: move c6→c4, wall on the east side of c4 → after it: you reach first 26 cells vs rival 22; sealed you 0 vs rival 0; open edges of your land 13
o2: move c6→c4, wall on the north side of c4 → after it: you reach first 26 cells vs rival 22; sealed you 0 vs rival 0; open edges of your land 14
o3: move c6→d6, wall on the east side of d6 → after it: you reach first 24 cells vs rival 22; sealed you 0 vs rival 0; open edges of your land 16
```

(이 국면의 플레이아웃 판정은 o1 32%, o2 34%, o3 68%였다 — 1순위가 최선이 아닌 국면이 실제로 있다. 그러나 카드의 숫자로는 o3가 나아 보이지 않는다.)

### 지시문 변형

| 이름 | 안내문 요지 | 후보 순서 |
|---|---|---|
| `keep` | 후보는 3수 읽기의 상위 수, o1이 탐색의 선택. 다른 수가 분명히 더 이길 때만 바꿔라 | 순위대로 |
| `trust` | 같은 내용을 깊이 읽는 우승 봇에 맞춘 문장 | 순위대로 |
| `blind` | 후보마다 둔 직후의 모습만. 순위는 알려 주지 않는다 | 섞음 |
| `reply` | 후보마다 상대의 최선 응수(1수 읽기)까지 둔 뒤의 모습 | 섞음 |
| `stance` | 후보는 스타일별 제안. "앞서면 지키는 쪽, 뒤지면 판을 흔드는 쪽, 비슷하면 균형" | 섞음, 스타일 뜻을 라벨로 |

### 결정표(오프라인) — 최선의 고정 선택 대비 포인트

| 묶음 (최선의 고정 선택, 완벽한 선택의 여유) | 지시문 | pplx | jev | liquid | deepseek | qwen |
|---|---|---|---|---|---|---|
| expert 상위 3수, 2인 (1순위, +4.0) | `keep` | −0.4 | −0.4 | −1.4 | 0.0 | −0.4 |
| | `blind` | −0.8 | −1.6 | −1.2 | −0.7 | −1.2 |
| | `reply` | −2.3 | −3.4 | — | −3.3 | — |
| expert 상위 3수, 3인 (1순위, +1.7) | `keep` | −0.3 | −0.8 | — | −0.5 | — |
| | `blind` | −0.7 | −1.1 | — | −0.8 | — |
| 우승 봇 상위 3수, 2인 (1순위, +1.0 구간이 0 포함) | `trust` | −0.4 | −1.9 | — | −0.7 | — |
| | `blind` | −3.0 | −3.0 | — | −3.2 | — |
| 스타일 초안 3종 (aggressive, +1.6 구간이 0 포함) | `stance` | −9.9 | −10.5 | — | −10.9 | −10.2 |
| | `blind` | −13.6 | −12.8 | — | −12.6 | −13.4 |
| 3인전 누구를 누를까 (자기 수, +2.5) | `stance` | −0.6 | −0.7 | — | −1.4 | — |

스타일 묶음 둘은 `--commit` 잣대(그 스타일로 끝까지 간 승률)로 판정한 값이다. 양수인 칸이 없다.

`tuned` 스타일 3종의 `--commit` 표(120국면): aggressive 68.8% · neutral 64.4% · defensive 54.0%, 완벽한 선택의 여유 +1.0 (−1.5…3.6). 뒤질 때 45.5 / 41.5 / 29.1, 비슷할 때 84.8 / 78.9 / 65.8, 앞설 때 97.4 / 93.8 / 89.2 — 스타일 초안과 마찬가지로 어느 형세에서나 같은 스타일이 가장 낫다. "앞서면 방어" 규칙 −3.6 (−6.5…−0.7), 반대 규칙 −9.5, 모델은 −4.8…−8.7(`stance`: pplx −4.8, jev −6.8, deepseek −6.5 · `blind`: −8.7, −7.9, −6.4). 싼 정책 잣대로는 이 묶음의 순서가 뒤집혀 있었다(neutral 55.0 · defensive 54.7 · aggressive 53.9, 여유 +2.7) — 실제 대국(aggressive 57.0%, defensive 34.5%)과 맞는 쪽은 `--commit`이다.

### 대국 확인

| 선택기 | 상대 | 결과 |
|---|---|---|
| 플레이아웃 40번으로 expert 상위 3수에서 고르기 (계산) | expert | **80.0%** (61.4…98.6), 30판 |
| jev · `keep` · expert 상위 3수 | expert | 51.2% (36.0…66.5), 40판 |
| pplx · `keep` · expert 상위 3수 | expert | 53.8% (43.5…64.0), 40판 |
| deepseek · `keep` · expert 상위 3수 | expert | 47.5% (32.5…62.5), 40판 |
| pplx · `trust` · 우승 봇(mcts) 상위 3수 | mcts | 57.5% (41.2…73.8), 40판 |
| jev · `trust` · 우승 봇(mcts) 상위 3수 | mcts | 32.5% (19.6…45.4), 40판 |
| 대조: 우승 봇 상위 3수에서 아무거나 / 항상 2순위 / 항상 1순위 | mcts | 0% (40패) / 0% (40패) / 45.0% (32.9…57.1) |
| jev · `stance` · `tuned` 스타일 3종 | tuned neutral | 31.3% (17.5…45.0), 40판 |
| pplx · `stance` · `tuned` 스타일 3종 | tuned neutral | 37.5% (23.5…51.5), 40판 |
| jev · `stance` · 3인전 누구를 누를까 | expert 둘 | 첫 판 1등 13.3% (5.3…29.7), 생존 63.3%, 30판 |
| jev 직접 두기(합법수 전부) | `greedy` (1수 읽기) | 10%, 20판 |
| deepseek 직접 두기 | `greedy` / engine:normal | 20% / 70%, 20판씩 |

### 판정

- **세기를 올리는 용도로는 채택하지 않는다.** 여유가 있던 묶음(expert 상위 3수, +4.0)의 여유는 계산이 잡았고(80%), 모델은 못 잡았다. 봇이 세지면 여유 자체가 사라진다(우승 봇 상위 3수: +1.0, 0과 구분 안 됨).
- **AI 좌석을 꼭 모델로 두어야 한다면**(제품의 "AI" 메뉴): 후보는 우승 봇의 상위 3수, 지시문은 `trust`, 모델은 `perplexity/pplx-decider-v1.2`. 우승 봇의 세기를 유지한 유일한 조합이다(호출당 $0.000016, 결정당 0.8초). 같은 설정에서 jev는 세기를 잃었다. 지금처럼 expert의 상위 3수를 주면 어느 모델이든 expert 세기가 상한이다(리그에서 7.5~17.5%).
- "상황에 따라 스타일 고르기"(앞서면 방어, 뒤지면 공격)는 규칙으로도 모델로도 가장 나은 고정 스타일을 넘지 못했다: 규칙 51.0%·반대 규칙 50.2%(300판씩), 아무거나 44.3%, 모델 31~38%. 상황별 표는 `wall-go.md` 4절.

## 3. LLM

결정 AI와 같은 질문을 chat completions로 한다: 추론 끔, JSON 스키마로 `{"choice": "o1" | "o2" | "o3"}` 한 줄. 시스템 메시지가 지시문, 사용자 메시지가 카드와 후보 목록이다(`scripts/models.ts`의 `chat`).

| 모델 | 결정표 (expert 상위 3수, `keep` / `blind`) | 대국 |
|---|---|---|
| deepseek-v4.1-flash | 0.0 / −0.7 | 상위 3수에서 고르기: expert에게 47.5% · 직접 두기: `greedy`에게 20% |
| qwen4-35b | −0.4 / −1.2 | — |

판정은 결정 AI와 같다. 결정 모델보다 호출이 비싸고(deepseek $0.00007, 직접 두기 $0.0003) 느리다(평균 0.95초, 최대 5.5초).

## 4. 3인전 협공

| 탁자 (120판씩) | 결과 |
|---|---|
| expert 하나를 두 자리가 노림 (expert와 같은 3수 읽기) | 노려진 자리의 첫 판 1등 50~55% — 노린 쪽이 손해 |
| 혼자 선두를 누르는 자리 + expert 둘 | 그 자리의 첫 판 1등 20~22.5% |
| 모델(jev)이 매 수 "자기 수 / 선두 / 다음 차례 / 앞 차례" 중 고름 (30판) | 첫 판 1등 13.3% |

탐색으로 구현한 협공은 통하지 않았다(자기 영역을 포기한 값이 더 큼). 사람들이 하는 "둘이 한 명을 벽으로 가두기"는 재현하지 못했다 — 통하지 않는다는 증명은 아니다.

## 5. 비용

모델 호출 16,346회, 합계 $0.857 (jev 6,075회 $0.279 · pplx 4,907회 $0.074 · deepseek 4,169회 $0.454 · qwen 795회 $0.037 · liquid 400회 $0.012). 가장 비싼 한 가지는 deepseek의 직접 두기였다(호출당 $0.0003, 몇 분에 $0.21). 장부는 저장소 밖 `~/.config/botlab/ledger.jsonl`.

## 6. 재현 명령

```
# 리그와 탁자
node $K/arena.ts league --game wall --players core:expert,deep,mcts,race,rollout,trio,tuned --pairs 10 --opening book --seed 5001 --out $R/40-league-book.jsonl
node $K/arena.ts league --game wall --players core:expert,deep,mcts,race,rollout,trio,tuned --pairs 10 --opening own  --seed 6001 --out $R/40-league-own.jsonl
node $K/arena.ts table  --game wall --players rollout,mcts,deep --rounds 10 --seed 7001 --out $R/41-table-10.jsonl

# 결정표와 사다리
node $K/positions.ts --game wall --seats 2 --n 400 --out $R/positions-2p.jsonl
node $K/table.ts  --game wall --positions $R/positions-2p.jsonl --options "core:rank?k=1,core:rank?k=2,core:rank?k=3" --limit 200 --out $R/table-rank3-2p.jsonl
node $K/table.ts  --game wall --positions $R/positions-2p.jsonl --options "k1=mctsrank?k=1,k2=mctsrank?k=2,k3=mctsrank?k=3" --playouts 30 --limit 150 --policy "deep?ms=3" --policy-budget 3 --out $R/table-champ3-2p.jsonl
node $K/table.ts  --game wall --positions $R/positions-2p.jsonl --options "defensive=tuned?openBorder=1.2&settled=0.5,neutral=tuned?style=expert,aggressive=tuned?openBorder=0.2&rivalBorder=0.3&intrude=1.5" --playouts 16 --limit 150 --policy "tuned?style=expert" --policy-budget 100 --commit --out $R/table-stance0-2p-commit.jsonl
node $K/ladder.ts $R/table-stance0-2p-commit.jsonl --learn 2 --by "lead:-2.5,2.5" --rule "lead>2:defensive;lead<-2:aggressive;neutral"

# 모델에게 묻기(키 필요)와 대국 확인
node $K/ask.ts --game wall --table $R/table-champ3-2p.jsonl --model perplexity/pplx-decider-v1.2 --prompt trust --out $R/choices-champ3-pplx-trust.jsonl
node $K/arena.ts duel --game wall --a "choose?set=champ3&by=model:perplexity/pplx-decider-v1.2:trust" --b mcts --pairs 20
node $K/arena.ts duel --game wall --a "choose?set=styles1&by=rule:ahead" --b "tuned?style=neutral" --pairs 150

# 최종 확인과 짧은 시간
node $K/arena.ts duel  --game wall --a champion --b core:expert --pairs 50 --seed 20001 --out $R/70-champion-expert-book.jsonl
node $K/arena.ts duel  --game wall --a mcts --b deep --pairs 50 --seed 20001 --out $R/70-mcts-deep.jsonl
node $K/arena.ts table --game wall --players "champion,mcts,deep" --rounds 20 --seed 20001 --out $R/70-table-champion-mcts-deep.jsonl
node $K/arena.ts duel  --game wall --a "mcts?ms=20" --b "deep?ms=20" --pairs 50 --seed 21001 --out $R/71-mcts-deep-20ms.jsonl
node $K/predict.ts --game wall --positions $R/positions-2p.jsonl --player mcts --repeats 4 --limit 60
node $K/ask.ts --game wall --table $R/table-champ3-2p.jsonl --prompt trust --dry 1     # 질문 미리 보기, 키 없이
```

결과 파일 이름: `0x` 게이트 · `1x` 협공 · `2x` 잣대 확인 · `3x` 선택기 대국 · `4x` 공식 대회 · `5x` 2차전 · `6x` 합성본 확인 · `7x` 최종 확인과 짧은 시간 · `table-*`/`choices-*` 결정표와 모델 응답.

## 7. 제품용 탐색: 시간 대신 고정 작업량

제품 엔진은 순수·결정적이어야 한다(같은 국면·같은 시드면 같은 수). 시간으로 멈추는 탐색은 기계 속도에 따라 수가 달라지므로 넣을 수 없다. 그래서 `mcts`에 `work`(자식 평가 횟수로 멈춤)를 넣고 트리 재사용을 껐다(`reuse=0`): 같은 국면에서 항상 같은 수가 나온다(`predict.ts` 일치율 100%).

1대1, 좌우를 바꾼 book 오프닝:

| 대진 | 결과 | 판 | 평균 ms / 최대 ms |
|---|---|---|---|
| `mcts?work=15000&reuse=0` 대 expert | 85.0% | 20 | 10.7 / — |
| `mcts?work=30000&reuse=0` 대 expert | 95.5% (91.6…99.4) | 100 | 19.2 / 81 |
| 같은 선수, own 오프닝 | 100% (60/60) | 60 | — |
| `mcts?work=60000&reuse=0` 대 expert | 93.0% (87.4…98.6) | 100 | 37.8 / 97 (다른 실행에서 최대 104~139) |
| `work=60000` 대 `work=30000` | 76.0% (68.0…84.0) | 100 | — |
| `work=30000` 대 시간 기반 `mcts`(80 ms, 트리 재사용) | 12.0% (6.2…17.8) | 100 | — |

- 작업량을 늘리면 계속 세진다. 80 ms를 다 쓰고 트리를 이어 쓰는 실험실 우승작이 여전히 훨씬 세다 — 제품용 값은 "지금 expert보다 싸게"라는 조건에서 고른 것이다(엔진 경유 expert는 평균 약 100 ms, 최대 128~215 ms).
- 3인전 첫 판(expert 둘과 동석, 생존 / 첫 판 1등): 깨기를 아직 가진 자리의 깨기 가치 `bk`가 첫 판 1등을 가른다.

| 선수 | 생존 | 첫 판 1등 | 판 |
|---|---|---|---|
| `work=30000`, `bk=0` | 98.3% | 25.0% (15.8…37.2) | 60 |
| `work=30000`, `bk=3` | 96.7% | 50.0% | 60 |
| `work=30000`, `bk=6` | 98.3% | 56.7% (44.1…68.4) | 60 |
| `work=60000`, `bk=6` | 98.9% | 53.3% (43.1…63.3) | 90 |
| `work=60000`, `bk=10` | 98.9% | 60.0% (49.7…69.5) | 90 |

같은 봇 둘과 expert 하나가 앉으면(`work=60000&bk=6` 둘, 60판) 봇은 생존 100%·96.7%, expert는 3.3%. 셋 다 같은 봇이면 생존 66.7%·첫 판 1등 33.3%로 대칭이다(30판).

**제품에 넣은 값: `work=60000`, `reuse=0`, `bk=10`.** 재현 파일: `80-product-*`, `80-table-product-*`, `81-work60k-*`, `81-table-60k-*`.

### AI 좌석의 선택지를 탐색에서 뽑아도 되는가

모델에게 줄 짧은 목록을 탐색의 루트 수에서 뽑을 때, 목록 안에서 가장 나쁘게 골라도 얼마나 잃는지를 모델 없이 쟀다(`strategies/mctsgate.ts`, 상대는 같은 탐색 `mcts?work=60000&reuse=0`):

| 목록에 넣는 기준 (최대 3개) | 고르는 방법 | 결과 | 판 |
|---|---|---|---|
| 방문 수가 1위의 1/2 이상 | 무작위 | 51.2% (39.9…62.6) | 80 |
| 방문 수가 1위의 1/2 이상 | 항상 맨 끝 | 48.1% (37.0…59.3) | 80 |
| 방문 수가 1위의 1/4 이상 | 무작위 | 37.5% (27.3…47.7) | 80 |
| 기준 없이 상위 3개 | 무작위 | 2.5% (0.0…7.4) | 40 |

절반 기준이면 누가 골라도 탐색 자신과 차이가 보이지 않고, 기준을 풀면 무너진다. 선택지가 둘 이상 나온 차례는 42%(2,104차례 중 879)였다. 재현 파일: `82-gate*`.

## 8. 난이도 사다리와 대시보드

`levels.ts`가 후보 17개(엔진의 다섯 레벨, 작업량 여섯 단계, 실수를 섞은 네 단계, 무작위·1수 읽기)를 리그로 붙여 한 눈금에 올리고, 바로 아래 레벨을 가장 분명하게 이기는 다섯을 골라 새 오프닝에서 단계마다 확인했다(리그 1,632판, 확인 단계마다 80판과 3인 탁자 60판).

| 레벨 | 선수 | 세기 | 아래 레벨 상대 (95%) | 3인 탁자: 본인 / 아래 레벨 각자 | 평균 ms |
|---|---|---|---|---|---|
| expert | `work=60000` 탐색 | 828 | 92.5% (86.9…98.1) | 96.7% / 51.7% | 38.1 |
| hard | 엔진 `expert`(3턴 읽기) | 313 | 96.3% (92.1…100) | 96.7% / 51.7% | — |
| normal | 엔진 `hard` | -231 | 97.5% (94.1…100) | 100% / 50.0% | — |
| easy | 엔진 `easy` | -700 | 100% (95.4…100) | 100% / 50.0% | — |
| beginner | 무작위 | -1353 | — | — | — |

- 세기는 리그에 맞춘 Elo 눈금이다(100 차이 64%, 200은 76%, 400은 91%). 엔진 레벨의 시간은 이 실행에서 재지 않았다.
- 방법 하나만으로 만든 사다리의 가장 좁은 단계: 엔진 레벨 146(`easy`→`normal`), 작업량 120, 실수 섞기 105. 실수를 섞는 방법은 폭이 373으로 좁아 다섯 단계를 만들기에 모자란다.
- 엔진의 `beginner`(-1299)는 무작위(-1353)와 같은 세기다. `easy`(-700)와 `normal`(-553) 사이가 가장 좁다.
- 이 표는 "봇끼리의 간격"이다. 사람 기준 보정(GAMES-20의 `normal`)은 다른 잣대라 이 결과로 바꾸지 않았다.

대시보드: `botlab/games/wall/results/dashboard.html`(브라우저로 열면 된다). 사다리·전 후보 눈금·상대 전적·결정 시간과, 페이지 안에서 레벨을 골라 직접 두거나 봇끼리 두는 것을 보는 시연이 들어 있다. 시연은 제품 엔진으로 진행된다(`demo.ts`).

재현 파일: `levels-before-port.json`(+ `.league.jsonl`). 이 실행의 `engine:expert`는 이식 전의 3턴 읽기다.

### 제품 레벨 그대로 (이식 뒤)

새 탐색이 엔진의 `expert`가 된 뒤, 제품이 내놓는 다섯 레벨을 **그대로** 사다리로 놓고 다시 쟀다(`--ladder`, 후보 17개, 리그 1,632판, 단계마다 새 오프닝 80판과 3인 탁자 60판). 모든 단계가 확인됐다.

| 레벨 | 세기 | 아래 레벨 상대 (95%) | 3인 탁자: 본인 / 아래 레벨 각자 | 평균 ms / 최대 ms |
|---|---|---|---|---|
| expert | 828 | 100% (95.4…100) | 100% / 50.0% | 38.4 / 153 |
| hard | -240 | 95.0% (90.3…99.7) | 90.0% / 55.0% | 22.6 / 203 |
| normal | -560 | 71.3% (60.8…81.7) | 70.0% / 65.0% | 3.2 / 52 |
| easy | -578 | 100% (95.4…100) | 100% / 50.0% | 3.7 / 58 |
| beginner | -1196 | — | — | 3.7 / 50 |

- 엔진의 `expert`(828)는 이식 전에 잰 `work=60000`(828)과 같은 자리다. 같은 수를 두므로 당연하다(아래 9절).
- 이전 expert(3턴 읽기, `core:expert`)는 229 (178…295)로 `work=3000`(303)과 `work=1000`(135) 사이다.
- **`hard`와 `expert` 사이가 1,068로 넓다**(80판 전승). **`easy`와 `normal`은 눈금에서 18 차이**다: 맞대결은 `normal`이 71.3%로 이기지만 다른 상대들에게는 둘이 같은 성적을 낸다. 3인 탁자에서도 70.0% 대 65.0%로 갈리지 않는다.
- 같은 후보들에서 단계가 가장 고른 사다리는 무작위 < `easy` < `greedy` < 실수 25% 섞은 탐색 < `expert`(가장 좁은 단계 446)다. `hard`를 같은 탐색의 `work=1000`(눈금 135, 수당 1 ms)으로 바꾸면 `normal`·`expert` 양쪽과의 간격이 약 690으로 같아진다. 사람 상대 체감이 바뀌는 일이라 이번에는 바꾸지 않았다.
- 엔진 자리의 시간도 이제 잰다: `hard`가 평균 22.6 ms·최대 203 ms로, 새 `expert`(38.4 / 153)보다 최대가 길다.

```bash
node $K/levels.ts --game wall --pairs 6 --confirm 40 --tables 10 --workers 8 --seed 50001   # lab.ts의 levels.ladder가 제품 사다리
node $K/report.ts --game wall --title "벽바둑 난이도 대시보드"
```

## 9. 제품 반영

실험실은 제품을 바꾸지 않는다. 제품에는 `/gusta-start <요청>`으로 넣었다(2026-12-09, 세션 `wallmcts`): 기획 단위가 GAMES-14(r41)와 ADMIN-8(r7)을 개정하고 태스크 둘을 만들었고, 구현 단위 둘이 이어서 끝냈다.

| 태스크 | 한 일 | 확인 |
|---|---|---|
| T275 | `mcts.ts`·`mcts.fast.ts`를 `packages/engine/src/games/boundary/{position,search}.ts`로 이식. 시간 루프·트리 재사용·말 놓기·통계는 빼고 `work=60000, reuse=0, bk=10`의 동작만 남김 | 1,697국면에서 실험실 탐색과 같은 수(루트 방문 수·평균값까지 동일), 골든 테스트 7개, 호출 사이에 상태 없음 |
| T276 | `expert`와 AI 좌석이 탐색의 첫 수를 둠. AI 좌석 선택지는 방문 수가 1위의 절반 이상인 수 최대 3개. 3턴 읽기 제거, `ENGINE_VERSION` 6 → 7 | 관련 테스트 116개 통과, 골든 리플레이(easy·hard) 재기록 없음, 보정 표의 expert 행 변화 없음(10승 0패) |

**main 반영**: 2026-12-09 15:27, 커밋 `d61eb51e`(같은 시각에 돌던 다른 세션과 함께 공동 통합으로 검증·반영. 구현이 끝난 뒤 약 두 시간을 그 세션을 기다렸다). 반영된 main에서 `product.check.ts`를 다시 돌려 1대1 188수 중 188수, 3인전 240수 중 240수가 실험실 탐색과 같았고, main에서 다시 만든 `dashboard.html`은 커밋된 파일과 바이트까지 같다.

이식한 뒤 실험실에서 따로 확인한 것:

- **같은 수.** `node botlab/games/wall/product.check.ts`가 엔진 expert끼리의 대국에서 expert가 둔 수마다 실험실 탐색의 수와 비교한다: 1대1 142수 중 142수, 3인전 238수 중 238수가 같다. 그래서 7절의 수치는 제품의 `expert`에 그대로 성립한다.
- **비용.** 엔진을 거친 한 수가 평균 37.6 ms(1대1)·43.3 ms(3인), 최대 78~153 ms. 이식 전 expert는 같은 방법으로 평균 85 ms·최대 186 ms였다.
- **사다리.** 8절의 "제품 레벨 그대로" 표.

남은 결정(사람이 정할 것): `hard`를 바꿔 간격을 고르게 할지, `expert`의 작업량을 더 올릴지(시간이 허락하는 만큼 계속 세진다), AI 좌석 모델과 지시문(선택지 안에서는 누가 골라도 같은 세기이므로 세기가 아니라 비용·개성의 문제다).
