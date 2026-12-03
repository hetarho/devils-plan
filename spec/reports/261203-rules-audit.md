# REPORT 261203-rules-audit
> mode:autopilot | host:local | from:2026-12-03T04:57:22Z | to:2026-12-03T04:58:31Z | push:-

## done

현재 카탈로그 28종을 방송 자막, 회차 안내, 방송 규칙 정리와 대조했다. 표의 방송란은 확인된 핵심 진행을 요약한다. 체크리스트의 ‘규칙 대조’는 차이를 기록했다는 뜻이다. ‘방송 동일 플레이’는 실제 입력, 시간, 공개 정보, 승패 조건까지 일치하는 경우에만 완료한다.

### 미스터리 거래소

| 확인 항목 | 4화 방송 | 현재 ‘시세 실험실’ |
|---|---|---|
| 거래 대상 | 12명의 참가자가 회사 주식 7종목을 거래 | 유리와 금속 두 항목에 투자 비중을 배분 |
| 시작 상태 | 개인 현금 10만 원, 종목별 시작가 1만 원 | 라운드마다 변화율과 비중 선택지를 새로 제시 |
| 진행 | 라운드마다 매수·매도 가능. 5분씩 24라운드 동안 보유분과 현금을 이어감 | 3·5·7개 중 방에서 고른 문제 수만큼 진행. 보유 주식이나 현금 잔액을 다음 문제로 넘기지 않음 |
| 공개 정보 | 주가 규칙 일부로 시작. 5·10·15라운드 시작에 추가 공개, 20라운드 시작에 전부 공개 | 기본 변화율과 수요에 따른 하락 조건을 처음부터 제시 |
| 비공개 선택 | 다음 공개 내용을 피스로 미리 볼 수 있고, 시크릿으로 특정 종목의 정보를 일시적으로 가릴 수 있음 | 참가자의 평균 투자 비중으로 결과를 계산 |
| 승패 | 24라운드 종료 시점의 총자산 순위 | 문제별 수익률 환산 점수를 합산 |

[4화 방송 자막](https://www.subtitlecat.com/subs/1789/The.Devil%27s.Plan.S03E04.en.html) · [4화 시청 기록](https://onlogon.tistory.com/67) · [현재 전략 게임 코드](../../games/strategy.mjs)

### 28종 체크리스트

| 첫 회차 | 방송 게임 / 사이트 이름 | 방송에서 확인한 내용 | 현재 플레이에서 다른 점 | 규칙 대조 | 방송 동일 플레이 | 근거 |
|---|---|---|---|---|---|---|
| 1 | 양자택일 / 갈림길 계약 | 선택 10회와 미니게임 4개의 결과가 같은 매치에 누적된다. 선택에 따라 보상과 이후 진행이 달라진다. | 독립 계약 문제마다 과반과 개인 선택 수로 점수를 계산한다. | ✓ | 미충족 | [첫 메인 매치 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/either-or) |
| 1 | 큐브 세기 / 큐브 세기 | 먼저 맞힌 순서로 우선권을 정한다. 오답이면 20초 뒤 다시 제출할 수 있다. | 회전하는 3D 더미의 전체 개수를 세는 동작은 들어 있다. 각 문제에 한 번 답하고 정답 수로 순위를 정한다. | ✓ | 미충족 | [첫 메인 매치 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/either-or), [회전 동작 확인](../ssot/PLAY.md) |
| 1 | 네모 세기 / 직사각형 합계 | 목표 합을 만드는 직사각형 수를 버저로 맞힌다. 첫 방송에는 3인 팀과 개인 경쟁이 있었다. 12화 유배지에서 다시 등장했다. | 참가자마다 정해진 답을 한 번 제출한다. 숫자가 채워진 정사각 격자를 자동 생성한다. | ✓ | 미충족 | [네모 세기 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/count-the-rectangles), [12화 자막](https://subtitlely.com/subtitle/b50b8yjzyww4t0yiwuci7v9s) |
| 2 | 잔디 깔기 / 정원 설계 | 참가자가 114칸 공원과 공용 배치 순서를 공유하며, 선택한 타일의 배치 결과로 득점한다. | 각 참가자가 별도의 작은 격자에서 회전과 위치를 정하고 꽃 배치로 득점한다. | ✓ | 미충족 | [첫 메인 매치 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/either-or), [2화 자막](https://www.subtitlecat.com/subs/1787/The.Devil%27s.Plan.S03E02.en.html) |
| 2 | 기억 포커 / 기억 조합 | 16장을 외우고 이후 공개하는 공용 카드 3장과 합칠 두 장을 골라 포커 족보로 1대1 승패를 가린다. | 미리 표시된 목표 합을 만드는 숫자 카드 두 장의 위치를 고른다. | ✓ | 미충족 | [2화 자막](https://www.subtitlecat.com/subs/1787/The.Devil%27s.Plan.S03E02.en.html) |
| 2 | 무거운 13 / 균형 선반 | 받침대에 올린 바위가 계속 남는다. 배치 순서, 패스, 13 이상을 만든 사람의 벌점이 중요하다. | 문제마다 선반별 한도와 상자가 바뀐다. 같은 선반이 한도를 넘으면 그 선반의 답안이 모두 0점이다. | ✓ | 미충족 | [무거운 13 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/heavy-13) |
| 3 | 생활동 비밀금고 / 문장 금고 | 물리적인 숨은 장치를 발견하고 징표를 꺼내는 도전이었다. 그 결과가 다음 메인 매치와 연결됐다. | 화면 단서를 읽고 기호 다이얼 순서를 맞힌다. | ✓ | 미충족 | [3화 시청 기록](https://onlogon.tistory.com/57), [히든 스테이지 규칙](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/게임%20규칙) |
| 4 | 미스터리 거래소 / 시세 실험실 | 주식 7종목, 매수·매도 24라운드, 5·10·15·20라운드 규칙 공개, 최종 자산 순위로 진행한다. | 두 항목의 비중을 매 문제 고른 뒤 개별 수익률을 점수로 바꾼다. | ✓ | 미충족 | [4화 자막](https://www.subtitlecat.com/subs/1789/The.Devil%27s.Plan.S03E04.en.html) |
| 5 | 러시안 룰렛 / 경보 회로 | 참가자가 제한된 자원을 쓰며 비공개 정보를 바탕으로 겨루는 감옥 탈락전이다. | 화면에 표시된 기호를 보고 안전한 출구까지의 최소 회전을 구한다. | ✓ | 미충족 | [2일차 방송 기록](https://d.namu.moe/w/데블스%20플랜:%20데드%20어게인/2일차) |
| 6 | 피스 퍼즐 / 조각 맞춤 | 여덟 조각을 조합해 목표 모양을 완성하는 속도 경쟁이다. | 고정 방향인 두 조각의 기준 칸을 골라 실루엣을 채운다. | ✓ | 미충족 | [유배지 1차 매치](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/유배지) |
| 6 | 달라진 그림 찾기 / 변화 탐지 | 원본을 3분 보여 주고 10초 뒤 바뀐 그림을 공개한다. 2분 동안 최대 다섯 곳을 표시하고 맞힌 곳마다 득점한다. | 작은 기호판을 약 5.7~9.5초 보여 준다. 바뀐 칸 전체가 맞아야 점수를 받는다. | ✓ | 미충족 | [6화 한국어 자막](https://subtitlely.com/subtitle/gwd84ea1tpw9q34l16lnu31n) |
| 7 | 비밀 코드 / 단서 암호 | 26장에 대한 여러 조건을 조합해 네 글자 코드를 얻는다. 버저와 생존 순서가 있다. | 12장에서 색과 홀짝을 만족하는 카드를 골라 제출한다. | ✓ | 미충족 | [7화 자막](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E07.en.html) |
| 7 | 보석 암시장 / 수집품 교역 | 순서대로 비공개 카드를 교환하며 구매자 칸을 추리한다. 개인 점수와 마니또 점수가 연동된다. | 보석 한 개를 내고 한 개를 받는 동시 선택이다. 공급량과 내 손패의 세트로 득점한다. | ✓ | 미충족 | [7화 자막](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E07.en.html), [보석 암시장 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/gem-black-market) |
| 8 | 울타리 치기 / 고리 설계 | 각 칸 숫자가 경계 선분의 개수를 정하는 단일 고리 퍼즐이다. | 표시된 네 점과 총 선분 수를 조건으로 고리를 만든다. | ✓ | 미충족 | [8화 자막](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E08.en.html) |
| 8 | 돼지 저금통 / 동전 추적 | 흑백 동전을 넣은 저금통이 참가자 사이에 넘어간다. 개수 신고와 의심 제기, 실제 확인으로 득점한다. | 공개된 이동을 기억해서 지정 저금통에 남은 동전 수 하나를 맞힌다. | ✓ | 미충족 | [8화 자막](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E08.en.html), [돼지 저금통 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/piggy-bank) |
| 8 | 신의 시험 / 합계 정원 | 유배지 숫자 타일로 7×7 마방진을 완성하는 히든 스테이지다. 첫 도전은 8화 말에 시작된다. | 3×3 숫자판의 일부 빈칸을 제공된 숫자로 채운다. | ✓ | 미충족 | [8화 자막](https://www.subtitlecat.com/subs/1797/The.Devil%27s.Plan.S03E08.en.html), [신의 시험 관찰 기록](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/유배지#s-5) |
| 9 | 경매 빙고 / 경매 모자이크 | 7라운드에 걸쳐 도형을 고르고 제한된 코인으로 비공개 입찰한다. 도형은 최종 공개되고 빙고 줄로 순위를 가린다. | 각 문제에서 도형과 입찰가를 골라 곧바로 보너스에서 비용을 뺀 점수를 받는다. | ✓ | 미충족 | [9화 자막](https://www.subtitlecat.com/subs/1798/The.Devil%27s.Plan.S03E09.en.html), [경매 빙고 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/auction-bingo) |
| 10 | 대칭 퍼즐 / 거울 조각 | 같은 색 조각을 조합해 색마다 대칭 도형을 만든다. | 이미 주어진 대칭축을 기준으로 오른쪽 격자의 빈칸을 표시한다. | ✓ | 미충족 | [10화 자막](https://subtitlely.com/subtitle/dtbo5m70peekb8l870jponua), [유배지 5차 매치](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/유배지) |
| 10 | 벽바둑 2 / 경계 지도 | 참가자가 차례대로 말을 움직이고 벽을 쌓아 자신이 확보한 넓은 영역으로 경쟁한다. | 미리 만든 지도에서 문 하나를 닫아 깃발과 이어진 영역을 가장 작게 만든다. | ✓ | 미충족 | [10화 자막](https://subtitlely.com/subtitle/dtbo5m70peekb8l870jponua), [벽바둑 2 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/wallgo-2) |
| 11 | 히든 워드 / 단어 나침반 | 참가자가 번갈아 출제한다. 힌트와 정답 사이의 AI 유사도, 단계별 추측과 배점이 게임을 이룬다. | 사이트가 단어와 힌트를 미리 정해 두고 일치 답안을 채점한다. | ✓ | 미충족 | [11화 자막](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E11.en.html) |
| 12 | 만국기 / 국기 기억 | 국기 10개를 1초 간격으로 3회 보여 주고, 5초 뒤 보기 25개를 공개한다. 1분 동안 찾고 개별 정답으로 득점한다. | 국기 3~5개를 한 번 표시한다. 보기 8~12개 중에서 전체 정답을 맞혀야 득점한다. | ✓ | 미충족 | [12화 자막](https://subtitlely.com/subtitle/b50b8yjzyww4t0yiwuci7v9s) |
| 12 | 수식의 탑 / 수식 작업대 | 목표 수와 높이, 이동 횟수 경쟁이 있다. 실제 블록 묶음을 옮기거나 뒤집으며 다음 문제에도 탑 상태가 이어진다. | 입력란에서 숫자와 연산자를 골라 정해진 결과를 만든다. | ✓ | 미충족 | [12화 자막](https://subtitlely.com/subtitle/b50b8yjzyww4t0yiwuci7v9s), [수식의 탑 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/tower-of-equations) |
| 13 | 포인트 오목 / 연결 경매 | 공유 오목판에서 세 교차점에 포인트를 나눠 걸어 자기 색 돌을 놓고 다섯 개가 이어진 줄을 만든다. | 고정된 세 지점에 토큰을 넣어 이번 문제에서 이어진 구간 길이로 점수를 받는다. | ✓ | 미충족 | [13화 자막](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E13.en.html), [포인트 오목 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/point-omok) |
| 13 | HIT, STAY / 한계선 | 매 라운드 한계값을 정하고, 비공개 카드와 칩 베팅 및 추가 카드 결정을 이어 가는 생존전이다. | 공개 단서로 앞으로 몇 장 더 받을지 한 번 고른 뒤 한계값과의 차이로 채점한다. | ✓ | 미충족 | [13화 자막](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E13.en.html), [HIT, STAY 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/hit-stay) |
| 13 | 그라데이션 / 색띠 추론 | 각자 일곱 통에 숫자를 숨긴 뒤 색만 보이는 통을 내고 상대와 비교하는 1대1이다. | 공개된 오름차순 수열의 두 빈칸을 합과 차로 구한다. | ✓ | 미충족 | [13화 자막](https://www.subtitlecat.com/subs/1813/The.Devil%27s.Plan.S03E13.en.html), [그라데이션 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/gradation) |
| 14 | 카드 장기 / 행마 예약 | 두 사람이 미리 정한 행마 카드 순서에 따라 말을 움직여 상대 말을 잡는다. | 혼자서 이동 카드를 배열해 경유지를 거쳐 목적지에 도착한다. | ✓ | 미충족 | [결승 1회전 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/card-janggi) |
| 14 | 컬러 링크 / 빛길 연결 | 두 사람이 번갈아 말을 놓으며 연결 가능성을 관리한다. 상대 배치에 연결 가능성의 증명을 요구할 수 있다. | 한 참가자가 이미 주어진 끝점 두 쌍을 눌러 서로 겹치지 않는 경로를 제출한다. | ✓ | 미충족 | [결승 2회전 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/color-link) |
| 14 | 수식 신호등 / 수식 코드 | 두 사람이 상대가 만든 9칸 수식을 추리하며 제출할 때마다 위치와 포함 여부에 대한 신호를 받는다. | 사이트가 만든 5칸 수식의 예시 신호를 읽고 정답을 한 번 제출한다. | ✓ | 미충족 | [결승 3회전 규칙](https://www.puzzlthink.com/ko/survival-games/devils-plan-3/equation-traffic-light) |

## decided

- 카탈로그 전체를 하나의 데이터 목록으로 대조했다. 방송 자료에서 직접 확인한 진행과 사이트 구현을 표에 기록했다.
- 자료가 엇갈린 시간은 방송 자막을 우선했다. 만국기는 유배지 문서의 대기 10초와 12화 자막의 5초가 달라 자막 기준을 적었다. [유배지 정리](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/유배지), [12화 자막](https://subtitlely.com/subtitle/b50b8yjzyww4t0yiwuci7v9s)
- ‘생활동 비밀금고’나 ‘신의 시험’처럼 방송 안내가 제한적인 항목은 관찰 근거의 범위를 적었다. [생활동 규칙](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/게임%20규칙), [유배지 기록](https://namu.moe/w/데블스%20플랜:%20데드%20어게인/유배지)

## parked

- 방송과 동일한 플레이 구현은 범위 밖이다. 방송에 나오는 모든 문제, 장치, 채점 예외를 정리한 원본 룰북을 확보한 상태도 아니다. 예를 들어 생활동 비밀금고의 저주 발동 조건 전체와 큐브의 방송 내 정확한 회전 주기는 확인되지 않았다.

## checks

- 카탈로그와 전략, 수리, 시각 게임 생성기를 읽고 28종의 입력과 판정 방식을 확인했다. [카탈로그](../../public/catalog.js), [전략](../../games/strategy.mjs), [수리·언어](../../games/logic.mjs), [시각·기억](../../games/visual.mjs)
- 공통 엔진은 문제를 만들고 참가자당 답안 하나를 받아 라운드 점수를 합산한다. 이전 테스트는 이 엔진과 방 진행을 검사했다. 방송의 인원, 차례, 정보 공개, 시간, 승패를 비교하는 테스트는 없었다. [엔진](../../games/engine.mjs), [방 서버](../../server.mjs), [테스트](../../test.mjs)

## next

- 방 전체에 적용되는 피스 규칙은 별도 게임 명세와 서버 검증에서 다룬다. [게임 명세](../ssot/GAMES.md)
