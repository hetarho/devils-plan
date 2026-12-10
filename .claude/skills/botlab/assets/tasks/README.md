# 태스크 모음 — 툴킷을 gusta 태스크로 돌리기

이 폴더는 botlab의 단계들을 gusta 태스크 형식(`# T### 제목`, 인용줄, goal · acceptance · impl notes · result)으로 적어 둔 **id 없는 템플릿**이다. 한 게임에 대해 태스크로 만들어 두면 `/gusta-start`가 사람 없이 순서대로 실행한다: 프로필 → 코어 → 심판과 게이트 → 게임 모델 → (참가작) → 공식 대회 → 결정표 → (모델) → 난이도 사다리 → 대시보드 → 결과와 제품 변경 요청.

## 쓰는 순서

1. **0단계를 사람과 한다** (`/botlab <game>`의 0단계, `references/intake.md`): `PROFILE.md`와 `INTAKE.md`를 쓰고, 모델을 쓴다면 테스트 키를 `key.ts --save`로 저장한다. 건너뛰어도 태스크는 돈다 — 그때는 프로필 태스크가 프로필을 쓰고 모델 단계 없이 진행한다.
2. **태스크를 만든다.** 저장소 루트에서:
   ```
   node .claude/skills/botlab/scripts/tasks.ts --game <game> --title "<게임 이름>" --ssot "<그 게임의 봇을 묶는 결정 ID들>" --dry
   node .claude/skills/botlab/scripts/tasks.ts --game <game> --title "<게임 이름>" --ssot "<…>" [--run <tool>/<model>@<effort>] [--entrants <갈래,갈래,…>]
   ```
   `--dry`는 계획(id, 의존, 파일, STATE 행)만 찍는다. 실제 실행은 `spec/tasks/T###.<game>-bot-<단계>.md`를 쓰고 `spec/STATE.md`의 `## tasks` 표에 행을 더한다.
3. **gusta 절차로 올린다**: 기획 브랜치에서 `vibe plan-sync` → (가능하면 `vibe task reserve --count <n>`으로 받은 번호를 `--ids`로 넘겨 2를 실행) → `gusta lint` → spec만 담은 커밋 → `vibe plan-push`.
4. **`/gusta-start`** — 의존 순서대로 단위 세션이 하나씩 끝낸다. 마지막 태스크가 `results/PRODUCT.md`와 결정함 제안을 남기면, 그 요청문으로 `/gusta-start <요청>`을 돌려 제품에 넣는다(스펙 먼저).

## 템플릿

| 파일 | 태스크 | 의존 | 끝의 증거 |
|---|---|---|---|
| `00.profile.md` | 게임 판별과 받은 답 | — | `PROFILE.md`, `INTAKE.md` |
| `10.core.md` | 빠른 코어와 동일성 검사 | profile | `core.check.ts` 불일치 0 |
| `11.lab.md` | 심판, 선수 명부, 게이트 | core | 자기 대국 50%, 난이도 순서, 템플릿 전략 |
| `12.model.md` | 게임 모델, 플레이아웃 정책, 참가자 안내서 | lab | 국면 300개, 정책 게이트, `--dry` 질문, `CONTEST.md` |
| `20.entrant.md` | 참가작 하나 (`--entrants`의 이름마다 하나, explore 90분) | model | 기준선 상대 수치, fault 0 |
| `21.contest.md` | 공식 대회와 우승작 (explore 3시간) | model, 참가작 전부 | 리그·탁자·새 시드 확정, `champion.ts` |
| `30.choosers.md` | 결정표와 선택의 여유 (explore 2시간, 모델 호출 없음) | contest | 묶음 셋 이상의 여유와 판정, 6단계 수치 |
| `31.models.md` | 결정 AI · LLM (explore 2시간, INTAKE가 허락할 때만) | choosers | 지시문별 표, 대조군 대국, 지출 |
| `40.levels.md` | 난이도 사다리 (explore 90분) | contest | `levels.json`, 모든 단계 확인 |
| `50.dashboard.md` | 대시보드와 시연 | levels | `dashboard.html`, 헤드리스 브라우저 확인 |
| `60.product.md` | 결과 정리와 제품 변경 요청 | dashboard, choosers, models | `results/README.md`, `PRODUCT.md`, 결정함 제안 |

템플릿 첫 줄(`<!-- botlab-task slug=… dep=… when=… -->`)은 스크립트만 읽고 태스크 파일에는 남지 않는다. `when=models`는 `INTAKE.md`의 `model-stages:`가 `none`이 아닐 때만(또는 `--models yes`), `when=entrant`는 `--entrants`가 있을 때만 만들어진다. 자리 표시는 `{{id}} {{game}} {{title}} {{ssot}} {{base}} {{dep}} {{run}} {{strand}}`뿐이다.

템플릿은 영어다(이 프로젝트의 스펙 문서 언어). 결과 문서(`results/README.md`)는 사용자가 쓰는 언어로 쓴다.

## 사람 없는 세션에 맞춘 것

- **묻지 않는다.** 답은 `INTAKE.md`에서만 읽는다. 없으면 기본값과 "묻지 않음"으로 진행하고 결정함에 제안을 남긴다.
- **서브 에이전트를 쓰지 않는다.** gusta의 단위 세션은 부하 에이전트를 띄우지 못한다. 그래서 참가작은 `--entrants`로 갈래마다 태스크 하나씩 만들거나(단위 세션이 하나씩 쓴다), 대회 태스크가 차례로 직접 쓴다. `/botlab`으로 직접 돌릴 때처럼 여섯을 동시에 만들지는 못한다 — 같은 품질을 원하면 갈래를 `--entrants`로 넉넉히 준다.
- **돈.** 모델 태스크는 `INTAKE.md`가 "태스크 세션이 불러도 된다"고 적고 `key.ts --check`가 통과할 때만 모델을 부른다. 아니면 건너뛴 사실과 나중에 돌릴 명령을 남기고 끝낸다. 상한은 `BOTLAB_SPEND_CAP`·`BOTLAB_CALL_CAP`.
- **측정으로 정하는 태스크는 explore다.** 대회·결정표·모델·사다리는 "기준 통과"가 아니라 시간 상자와 `exit:` 줄로 끝난다 — 우승작이 기준 봇을 못 이기는 것도 결과다.
- **제품은 바꾸지 않는다.** 모든 태스크의 touches는 `botlab/` 아래다. 제품 적용은 마지막 태스크가 쓴 요청으로 따로 시작한다.

## 이 스크립트가 못 하는 것 (gusta 쪽에서 풀 일)

`tasks.ts`는 gusta가 태스크 모음을 직접 연결해 줄 때까지의 임시 방편이다. 아래는 툴킷 쪽에서 맞추지 못했거나 손으로 해야 하는 것이다.

- **번호.** gusta의 번호는 기획 브랜치에 대해 `vibe task reserve`가 준다(다른 작업 공간이 예약한 번호와 겹치지 않게). 이 스크립트는 `--ids`가 없으면 지금 체크아웃의 `spec/tasks/`·`tasks/done/`·STATE에서 가장 큰 번호 다음을 쓴다 — 다른 기기에서 그 사이 번호를 받았다면 겹친다. `vibe plan-sync` 직후에 돌리거나 예약한 번호를 `--ids`로 준다.
- **SSOT 연결.** gusta의 규칙은 "기획 변경은 gusta-update-ssot → STATE pending → gusta-create-task로만, 태스크를 직접 고치지 않는다"이다. 이 태스크들은 SSOT 델타에서 나온 것이 아니다: `ssot:`에는 `--ssot`로 준 결정(그 게임의 봇이 지켜야 하는 것)을 인용만 하고 rev·tasked·pending을 움직이지 않는다. `--ssot`를 주지 않으면 리뷰 태스크의 형식(`ssot:-`, `base:ARCH@<rev>`)을 따른다. 프로젝트가 "모든 태스크는 SSOT 결정에서 나온다"를 강제하면, 툴킷을 들이는 결정을 SSOT에 먼저 적어야 한다.
- **STATE.** `## tasks` 표에 행만 더한다. `## next`, 세션·로그 줄, 기획 커밋과 `plan-push`는 하지 않는다.
- **run 추천.** 프로젝트의 `gusta agents --json`을 모른다. `--run`을 주지 않으면 `run:-`다. 코어·심판·대회는 설계 판단이 많아 높은 조합이 맞고, 프로필·결과 정리는 낮은 조합으로 충분하다 — 지금은 한 값만 받으므로 필요하면 만든 뒤 줄을 고친다.
- **크기.** 새 게임의 코어·심판 태스크는 단위 상한(기본 60분)을 넘을 수 있다. 단위 세션은 `continue`로 이어 가지만, 큰 게임이면 만든 뒤 쪼갠다. `touches`의 봇 파일 이름(`expert.ts`)은 제품의 최강 레벨 이름에 맞춰 고친다.
- **작업 묶음.** explore 태스크와 그에 의존하는 태스크는 작업 묶음(병렬)에 배정되지 않는다. 참가작 태스크도 explore라서 병렬로 돌지 않는다.
- **검증된 범위.** 스크립트가 만든 파일은 이 프로젝트 spec의 사본에서 `gusta lint`를 통과했다(오류 0; `--ssot` 있음·없음, 참가작·모델 태스크 포함). **`/gusta-start`로 이 태스크들을 실제로 끝까지 돌려 보지는 않았다** — 벽바둑과 포인트 오목의 실험실은 `/botlab`으로 직접 만든 것이다. 마지막 단계 뒤의 제품 적용(`/gusta-start <요청>`)만은 벽바둑에서 실제로 돌렸다: 기획 단위 하나와 구현 단위 둘이 26분에 끝났고, 반영은 공동 통합 관문에서 다른 세션을 약 두 시간 기다린 뒤 됐다(`references/wall-go.md` 13절).
