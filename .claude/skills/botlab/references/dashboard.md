# 대시보드와 시연 — 8단계

`report.ts`가 `results/levels.json`(7단계)으로 **HTML 파일 하나**를 만든다. 서버도 빌드도 없이 파일을 열면 되고, 그 안에서 레벨과 직접 둔다. 페이지의 틀은 `assets/dashboard.html`이고 게임마다 고치지 않는다 — 게임이 주는 것은 실험실의 파일들이다.

## 목차
1. 실행
2. 페이지에 나오는 것
3. 시연이 싣는 것 — 두 가지 계약
4. `view.ts`: 판을 그리고 클릭을 수로 바꾸기
5. `demo.ts`: 레벨이 제품 엔진 안에 있을 때
6. 브라우저에서 돌아야 한다
7. `summary.json`
8. 열어 보고 확인한다
9. 한계

## 1. 실행

```
node .claude/skills/botlab/scripts/report.ts --game <game> [--title "…"] [--lang ko|en]
     [--levels <levels.json>] [--out <dashboard.html>] [--summary <summary.json>] [--seats 2,3] [--budget 100]
```

기본값은 `botlab/games/<game>/results/` 아래의 `levels.json` → `dashboard.html`, 같은 폴더의 `summary.json`(있으면). 끝에 한 줄로 크기, 실은 모듈 수, 페이지에서 둘 수 있는 후보 수를 말한다. 둘 수 없는 후보가 있으면 이름을 댄다(모델 호출이나 Node가 필요한 선수). 벽바둑: 247 KB, 모듈 25개, 후보 17개 모두 둘 수 있음.

## 2. 페이지에 나오는 것

| 구역 | 내용 |
|---|---|
| 타일 | 판정(모든 단계 확인됨 / 아님), 레벨 수와 이름, 가장 좁은 단계와 구간, 확인 대국 수, 가장 오래 걸린 수, 그리고 `summary.json`의 사실들 |
| 난이도 사다리 | 각 레벨이 바로 아래 레벨을 이긴 비율과 95% 구간(50% 선 기준), 표로는 선수·방법·세기·판 수·탁자·시간 |
| 직접 두어 보기 | "내가 둔다" 또는 "봇끼리 두는 것을 본다", 인원수, 자리마다 레벨이나 다른 후보. 수 기록과 수당 걸린 시간, 2인전이면 상대별 전적 |
| 모든 후보를 한 눈금에 | 리그로 맞춘 세기와 구간, 방법(가족)별 색, 사다리에 뽑힌 후보 표시, 표로 보기 |
| 레벨을 만드는 방법 비교 | 방법 하나만으로 만든 사다리와 가장 좁은 단계, 눈금의 맞음새와 설명되지 않는 대진, 바꾼 단계 |
| 서로 붙었을 때 | 후보 × 후보 점수 비율(50% 위는 파랑, 아래는 빨강) |
| 결정당 시간 | 레벨별 평균 ms |
| 층별 결과 | `summary.json`의 `layers` (있을 때) |

밝은 화면과 어두운 화면 둘 다 정해 둔 색을 쓰고, 모든 표시에 마우스·키보드로 값이 뜬다. 글은 `--lang ko|en`.

## 3. 시연이 싣는 것 — 두 가지 계약

시연은 **측정에 쓴 실험실 코드 그대로**다. `report.ts`가 소스에서 타입을 지우고(`node:module`의 `stripTypeScriptTypes`) 의존 순서대로 페이지에 넣는다. 번들러는 쓰지 않는다.

**기본 (코어 위에서 진행)** — 실험실에 아래가 있으면 된다.

| 파일 | 내보내는 것 |
|---|---|
| `model.ts` | `default`: 게임 모델(`GameModel`) — `start · turn · legal · key · play · over · utility · card` |
| `players.ts` | `resolve(spec, { load, outer }) → Strategy` — 엔진 없이 만들 수 있는 선수 전부. `load(file)`은 `strategies/<file>.ts`의 모듈을 준다(페이지는 실은 모듈 표를 넘긴다) |
| `view.ts` (선택) | 4절. 없으면 `model.card.board`의 글자 판과 합법수마다 버튼 하나 |

**`demo.ts` (제품 엔진으로 진행)** — 사다리의 레벨이 제품 엔진의 내장 봇(`engine:<level>`)이면 코어만으로는 그 레벨을 둘 수 없다. 실험실이 `demo.ts`를 두면 페이지가 그것으로 진행한다(5절).

어느 쪽이든 `report.ts`는 먼저 Node에서 후보의 선수 지정을 하나씩 풀어 보고, 풀리는 것만 "둘 수 있음"으로 표시하며 그때 불린 전략 파일만 싣는다.

## 4. `view.ts`: 판을 그리고 클릭을 수로 바꾸기

```ts
export function path(state, turn): string[]        // 이 수를 이루는 클릭들, 순서대로
export function draw(state, viewer, picking: { chosen: readonly string[]; next: readonly string[] }): string   // SVG 문자열
export function label(target: string): string      // (선택) 판 위의 자리가 아닌 선택지의 버튼 글
export function caption(state, viewer): string     // (선택) 판 아래 한 줄: 누구 차례인가, 어떻게 끝났나
export const colors: string[]                      // (선택) 자리별 색 — 'var(--series-1)' …
```

- **`path`가 수를 클릭의 길로 편다.** 벽바둑의 한 수는 `['c12', 'c19', 'b-1', 'e61']`(말 → 도착 칸 → 부술 벽 또는 없음 → 세울 벽)이다. 페이지는 합법수 전부의 길을 모아, 지금까지 고른 것(`chosen`)에 이어질 수 있는 다음 표적(`next`)만 내놓고, 길이 끝까지 맞으면 그 수를 둔다. 남은 길이 하나뿐이면 묻지 않고 간다. 다른 곳을 누르면 고른 것을 놓는다.
- **`draw`는 누를 수 있는 것에 `data-pick="<표적>"`을 단다.** `next`에 있는 표적만. 판 위에 그릴 수 없는 표적(말 종류, "부수지 않음")은 그리지 않으면 페이지가 판 아래에 버튼으로 내놓고 `label`의 글을 쓴다.
- 표적 이름은 실험실이 정한다. 한 수의 길 안에서 같은 깊이의 표적이 서로 구분되기만 하면 된다.
- 색은 페이지의 CSS 변수(`var(--series-1)`…, `var(--ink)`, `var(--surface)`)로 쓴다 — 어두운 화면에서 함께 바뀐다. 페이지가 판에 주는 클래스는 `assets/dashboard.html`의 `#board …` 규칙에 있다(벽바둑이 쓰는 `cell · can · grid · frame · rim · hint · wall · breakable · build · hit · pawn · picked`). 다른 모양이 필요하면 `style` 속성으로 직접 쓴다.
- `draw`가 돌려주는 SVG는 실험실 코드가 자기 상태로 만든 것이다. 모델의 답이나 사용자 입력을 그대로 넣지 않는다.
- 예: `botlab/games/wall/view.ts`.

## 5. `demo.ts`: 레벨이 제품 엔진 안에 있을 때

```ts
export function start(specs: readonly string[], random: () => number): State   // 누가 어디 앉는가; '@me'는 읽는 사람
export const model: { over, turn, legal, key, play, utility, card: { turn } }   // 그 State 위에서
export async function player(spec, { load }): Promise<{ decide(state, context) } | { move(state, context): string }>
export const view                                    // (선택) 4절과 같은 모양, State를 받는다
export const seen = (model, state, seat) => state    // (선택) 전략에게 넘길 상태 — 기본은 키트의 seen
export const seats = [2, 3]                          // (선택) 페이지가 내놓을 인원수
```

- `State`는 실험실 것이다. 벽바둑은 `{ engine: 엔진 상태, board: 그 판의 코어 모습, ids }`이고, `play`는 심판과 같은 다리(`act`)로 엔진에 수를 넣는다. 그래서 시연은 제품의 한 판 전체(3인전 첫 판 뒤의 1대1 판까지)를 그대로 진행한다.
- **엔진이 직접 두는 자리**는 `{ move(state, context) }`를 준다: 엔진의 `advance`로 그 자리의 차례를 진행시키고, 무엇을 두었는지 글로 돌려준다. 그 밖의 선수는 `players.ts`의 `resolve`로 만들어 `decide`로 감싼다(전략에는 판의 복사본과 그 판에서의 자리 번호를 넘긴다).
- `model.turn`은 탁자의 자리 번호(0부터)다. 판이 바뀌어 코어의 자리 순서가 달라져도 색과 이름이 따라가게 `view`에서 탁자 자리로 바꿔 준다.
- `seats`를 내보내면 `--seats`가 없어도 그 인원수들이 나온다.
- 예: `botlab/games/wall/demo.ts`.

## 6. 브라우저에서 돌아야 한다

- 시연이 싣는 모든 파일 — `model.ts`, `players.ts`, `view.ts`, `demo.ts`, 사다리가 이름 붙인 전략과 그 도우미, `demo.ts`가 가져오는 제품 엔진 파일 — 은 **`node:` 모듈을 가져오지 않는다.** `process`, 파일, 네트워크도 쓰지 않는다. 가져오면 `report.ts`가 멈추고 어느 파일이 어느 파일을 거쳐 무엇을 가져왔는지 말한다. Node가 필요한 코드(심판, 검사 스크립트, 모델 호출)는 `lab.ts`와 검사 파일에 둔다.
- 가져오기는 상대 경로와 `.ts` 확장자, 순환 없음. 실험실의 `botlab/kit.ts`는 페이지에서 키트의 `browser.ts`(타입, 통계, `judge`, `ruleChoice`, `weaken`)로 바뀐다 — `chooser`, `direct`, 모델 호출은 거기 없다.
- 타입만 지우는 변환이므로 enum·네임스페이스·매개변수 프로퍼티는 쓰지 않는다(1단계의 규칙과 같다).
- 선수 지정 가운데 `choose?…by=model:…`과 `direct?…`는 페이지에서 둘 수 없다. 사다리에 그런 레벨을 넣지 않는다(키가 페이지에 들어가서는 안 된다).

## 7. `summary.json`

사다리 밖의 결과를 페이지 머리에 싣는다. `results/README.md`에서 옮겨 적는다(같은 수치, 같은 구간).

```json
{
  "lead": "한 문장: 무엇을 만들었고 얼마나 센가",
  "facts": [{ "label": "기준 봇 상대", "value": "93.0%", "note": "100판, 87.4–98.6" }],
  "layers": [
    { "layer": "봇", "product": "strategies/champion.ts", "result": "…" },
    { "layer": "결정 AI", "product": "…", "result": "채택하지 않음: …" },
    { "layer": "LLM", "product": "…", "result": "건너뜀: 키 없음" }
  ]
}
```

## 8. 열어 보고 확인한다

만든 페이지는 헤드리스 브라우저로 열어 본 뒤에야 끝난 것이다. 프로젝트의 Playwright로 충분하다(새로 내려받지 않는다).

1. `file://…/dashboard.html`을 열고 콘솔 오류와 `pageerror`를 모은다 — 0이어야 한다.
2. `#board [data-pick], #extra [data-pick]`의 첫 표적을 되풀이해 눌러 **한 판을 끝까지** 둔다. 끝난 뒤 `#caption`이 결과를 말하고 `#log`에 수가 쌓였는지 본다.
3. `#mode`를 "본다"로, `#seat-N`을 다른 레벨들로 바꿔 `#start` — 페이지가 내놓는 인원수마다 한 판씩 끝까지 본다.
4. 전체 화면을 찍어 **눈으로 본다**: 잘린 라벨, 겹친 글자, 빈 구역. 어두운 화면도 한 장(`<html data-theme="dark">`).
5. 본 것과 고친 것을 결과에 적는다.

벽바둑에서 한 것: 2인전을 클릭으로 끝까지(최상위 레벨 상대, 수 32개), 3인전 관전을 엔진 easy · 엔진 expert · 새 탐색으로 두 판 모두 끝까지(수 89개), 콘솔 오류 0. 이 과정에서 잘린 열 이름과 좁은 수 기록 번호를 고쳤다.

## 9. 한계

- 봇은 페이지의 주 스레드에서 생각한다. 수당 수십 ms면 문제없지만 초 단위로 생각하는 선수는 화면을 멈춘다.
- 페이지에서 잰 시간은 그 브라우저의 것이다. 측정값은 `levels.json`의 것(Node, 조용한 기계)을 쓴다.
- 브라우저에서 끝까지 확인한 구성은 셋이다: 벽바둑의 코어 위 `view.ts`, 벽바둑의 엔진으로 진행하는 `demo.ts`(2인·3인, 엔진 레벨 포함), 포인트 오목의 글자 판 대체 경로(`view.ts` 없음 — 합법 수마다 버튼 하나, 클릭만으로 한 판을 끝까지 둠). 그림 판이 없는 게임은 합법 수가 많으면 버튼 목록이 길어진다 — 그때는 `view.ts`의 `path`로 클릭 순서를 나눈다.
- 시연의 상대 전적은 그 탭에서만 센다. 저장하지 않는다.
