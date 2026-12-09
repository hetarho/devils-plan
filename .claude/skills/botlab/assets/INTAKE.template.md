# <게임> — 받은 답

<!-- 템플릿. botlab/games/<game>/INTAKE.md로 저장한다. 0단계에서 사용자에게 물어 얻은 답만 적는다. 뒤 단계와 태스크 세션은
     묻지 않고 이 파일대로 움직인다. 키는 적지 않는다 — 키가 어디에 있는지만 적는다. 묻지 못했으면 "묻지 않음"으로 두고
     기본값을 쓴다. `model-stages:` 줄은 tasks.ts가 읽으므로 형식을 지킨다. -->

- 물은 날: <YYMMDD> · 답한 사람: <사용자 / 묻지 않음(태스크 세션이 기본값으로 채움)>

## 모델

- model-stages: <none | decision | llm | both>
- 플랫폼: <openrouter | openai(호환 주소: BOTLAB_OPENAI_BASE_URL=…) | anthropic | —>
- 결정 AI 모델 id: <`provider:id`, … | —>
- LLM 모델 id: <`provider:id`, … | —>
- 비싼 추론 모델: <쓰지 않음(기본) | 사용자가 허락한 id>
- 키: <`~/.config/botlab/<provider>.key`에 저장함(YYMMDD) | 환경 변수 <이름> | 없음>
- 지출 상한: `BOTLAB_SPEND_CAP=<달러>` · `BOTLAB_CALL_CAP=<호출 수>` (값이 없으면 키트 기본값 0.95달러 · 2000회)
- 태스크 세션이 이 상한 안에서 모델을 불러도 되는가: <예 | 아니오(사람이 있을 때만)>

## 조건

- 인원수: <잴 인원수들>
- 결정당 시간 한계: 평균 <100> ms · 최대 <300> ms <(사용자가 정함 | 기본값)>
- 레벨: <이름들, 약한 것부터> · <개수>
- 그 밖에 사용자가 말한 것: <…>

## 건너뛴 것과 나중에 돌릴 명령

<!-- 모델을 고르지 않았거나 키가 없어서 건너뛴 단계가 있으면, 무엇을 건너뛰었고 키가 생기면 무엇을 돌리면 되는지 적는다. -->

- <없음 | 4·5단계(모델): `node .claude/skills/botlab/scripts/key.ts --model <provider:id> --save` 뒤 `node .claude/skills/botlab/scripts/ask.ts --game <game> …`>
