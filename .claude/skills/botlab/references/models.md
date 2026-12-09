# 모델 접근 — 플랫폼, 키, 상한

4·5단계가 모델을 부를 때 쓰는 것은 `scripts/models.ts` 하나다(`ask.ts`, `chooser.ts`, `direct.ts`가 그것을 쓴다). 세 플랫폼을 같은 질문 모양으로 부르고, 모든 호출을 저장소 밖 장부에 적고, 상한에 닿으면 더 부르지 않는다. 키를 다루는 명령은 `scripts/key.ts`다.

## 1. 모델 id와 플랫폼

모델 id는 `<provider>:<model id>`다. 접두어가 없으면 OpenRouter id다(OpenRouter id에는 `vendor/model:free`처럼 자체 콜론이 있어서, 세 플랫폼 이름만 접두어로 친다).

| 접두어 | 어디로 | 무엇을 할 수 있나 |
|---|---|---|
| `openrouter:` (또는 없음) | OpenRouter | **결정 API**(후보에 확률을 매기는 결정 모델: `DECISION_MODELS`의 id)와 대화형 모델. 호출마다 비용을 돌려준다 |
| `openai:` | OpenAI 호환 chat completions — OpenAI, 또는 `BOTLAB_OPENAI_BASE_URL`이 가리키는 호환 서비스·로컬 서버 | 대화형 모델만 |
| `anthropic:` | Anthropic Messages API | 대화형 모델만 |

결정 API는 OpenRouter에만 있다. 다른 플랫폼의 모델은 "후보 가운데 하나의 키를 답하라"는 대화로만 묻는다 — 4단계(결정 AI)를 OpenRouter 없이 하면 사실상 5단계(LLM)와 같은 방식이 된다. 그렇게 했으면 결과에 그렇게 적는다.

## 2. 키

- 찾는 순서: 환경 변수(`OPENROUTER_API_KEY` · `OPENAI_API_KEY` · `ANTHROPIC_API_KEY`) → 파일 `~/.config/botlab/<provider>.key`. OpenRouter만 `BOTLAB_KEY_FILE`로 다른 파일을 가리킬 수 있다.
- 키가 없는 로컬 서버(`openai:`)도 아무 값이나 `OPENAI_API_KEY`에 있어야 한다.
- `key.ts`: 있는지와 어디서 읽는지(`--model` 또는 `--provider`), 표준 입력에서 받아 600으로 저장(`--save`), 플랫폼에 유효한지 묻기(`--check`, 토큰을 쓰지 않는 요청 하나 — OpenRouter는 남은 한도도 답한다). 키와 그 일부·길이는 어디에도 찍지 않는다. 종료 코드 0은 "키가 있고(`--check`면 받아들여졌고)", 1은 그렇지 않음.
- `ask.ts`와 선택기는 첫 호출 전에 같은 확인을 한다. 만료된 키로 수백 국면을 "모델이 답하지 않음"으로 기록하는 일을 막기 위해서다.
- 키는 저장소·태스크·결과 문서·로그·메모리에 두지 않는다. 프로젝트의 운영 키(예: 서버의 `.env`)는 쓰지 않는다 — 테스트용으로 새로 받은 키만.

## 3. 비용과 상한

| 설정 | 기본값 | 뜻 |
|---|---|---|
| `BOTLAB_SPEND_CAP` | 0.95 (달러) | 비용을 아는 호출의 누적 상한. 닿으면 더 부르지 않는다 |
| `BOTLAB_CALL_CAP` | 2000 (회) | 가격을 모르는 모델의 누적 호출 상한 |
| `BOTLAB_PRICES` | `~/.config/botlab/prices.json` | OpenRouter가 아닌 플랫폼의 가격표: `{ "<provider>:<model id>": { "in": <입력 100만 토큰당 달러>, "out": <출력 100만 토큰당 달러> } }` |
| `BOTLAB_LEDGER` | `~/.config/botlab/ledger.jsonl` | 모든 호출의 장부(모델, 토큰, 비용, 시간, 실험 이름) |

- OpenRouter는 호출마다 비용을 돌려주므로 달러 상한이 그대로 듣는다. 나머지 둘은 토큰만 돌려준다 — **가격표에 그 모델을 적어야 달러 상한이 듣고**, 적지 않으면 호출 수 상한만 듣는다. 0단계에서 사용자가 준 상한이 달러면 가격표부터 채운다(가격은 플랫폼의 공지에서 확인한다. 기억으로 적지 않는다).
- 가격을 0으로 적은 모델도 달러 상한에 닿으면 멈춘다.
- 장부는 누적이다. 새 실험의 상한을 "지금까지 쓴 것 + 이번 예산"으로 잡거나 `BOTLAB_LEDGER`로 실험별 장부를 쓴다.
- `node .claude/skills/botlab/scripts/models.ts`가 모델별 호출 수·비용·평균 시간과 상한 대비 합계를 찍는다(키가 있는 플랫폼에는 유효한지도 묻는다).
- 예산은 먼저 계산한다: 호출당 비용은 10번 물어 장부에서 읽고, `국면 수 × 지시문 수 × 모델 수 × 호출당 비용`. 대국에 모델을 앉히면 한 판에 수십 번 묻는다.

## 4. 요청에 실리는 것

게임 상태(카드), 지시문, 후보뿐이다. 사이트 이름, referer·title 헤더, 사용자·프로젝트 식별자, 메타데이터 필드는 보내지 않는다. 장부의 실험 이름(`tag`)은 보내지 않는다.

추론은 끈다(결정 한 번에 답 하나, 싸게). 플랫폼마다 끄는 법이 달라서:
- `openai:` — 서버마다 받는 요청이 다르다. `BOTLAB_OPENAI_REASONING_EFFORT=<값>`을 주면 `reasoning_effort`로 보내고, 주지 않으면 보내지 않는다(모든 모델에 통하는 값이 없다). 구조화 출력 필드를 거절하는 서버에는 `BOTLAB_OPENAI_PLAIN=1`(model, messages, max_tokens만).
- `anthropic:` — 모델마다 생각을 끄는 법을 알기 위해 토큰을 쓰지 않는 `GET /v1/models/<id>`를 모델당 한 번 더 보낸다.
- 답의 토큰 상한은 보통 400, `openai:` 호출 전부와 생각하는 Anthropic 모델은 2000이다. 추론을 끌 수 없는 모델은 호출당 비용이 몇 배가 될 수 있다 — 10번 물어 보고 정한다.
- 주소: `BOTLAB_OPENROUTER_BASE_URL`(기본 `https://openrouter.ai/api`), `BOTLAB_OPENAI_BASE_URL`(`https://api.openai.com/v1`), `BOTLAB_ANTHROPIC_BASE_URL`(`https://api.anthropic.com`, `/v1` 없이).

## 5. 무엇까지 확인됐나

- **OpenRouter**: 실제로 썼다. 벽바둑 실험 전체가 이 경로다(호출 16,346회, 0.86달러; 결정 모델 셋과 대화형 모델 둘).
- **OpenAI 호환 · Anthropic**: 실제 플랫폼에 한 번도 보내지 않았다. `node .claude/skills/botlab/scripts/models.check.ts`가 로컬 모조 서버에 64개 요청(결정, 대화, 키 확인, 달러 상한, 호출 상한, 거절된 키)을 보내 요청 모양과 답 읽기를 확인할 뿐이다. 실제로 처음 쓸 때 확인할 것:
  - Anthropic 인증 헤더: `x-api-key`로 보낸다(모델 목록 문서의 예는 `Authorization: Bearer`였다).
  - OpenAI의 401 본문과 `/models` 목록 모양은 기억으로 쓴 것이다.
  - 그래서 이 두 플랫폼은 **10번 묻기부터** 한다: 답이 오는지, 장부에 토큰이 적히는지, 가격표로 달러가 계산되는지.
- 하지 않은 것: 거절·빈 답일 때 다른 모델로 넘기기, 429·5xx 재시도. 답이 없는 국면은 `ask.ts`가 세어 끝에 찍고(`asked N, failed M`), 대국의 선택기는 `memo.report.failed`에 남긴다 — 실패율을 결과에 같이 적고, 높으면 그 수치를 모델의 실력으로 읽지 않는다.
