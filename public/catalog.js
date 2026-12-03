export const ROULETTE_ID = "circuit";
export const GARDEN_ID = "garden";
export const GOMOKU_ID = "link-auction";
export const WALL_ID = "boundary";
export const HEAVY_ID = "shelf";

export const CATEGORIES = ["공간", "관찰·기억", "수리·언어", "선택·전략"];

export const GAMES = [
  // Reference games in their first broadcast appearance order.
  ["branch-choice", 1, "메인 매치", "양자택일", "선택·전략", 8, "라운드마다 다른 상황에서 두 선택의 보상 조건을 비교합니다.", 16],
  ["cube-count", 1, "메인 매치 미니게임", "큐브 세기", "공간", -1, "회전하는 블록의 전체 큐브 수를 맞힙니다.", 16],
  ["rect-sum", 1, "메인 매치 미니게임", "네모 세기", "수리·언어", 5, "숫자판에서 목표 합을 만드는 모든 직사각형을 셉니다.", 16],
  [GARDEN_ID, 2, "메인 매치 미니게임", "잔디 깔기", "공간", 0, "타일을 차례대로 고르고, 하나의 공원 판에서 회전해 빈 땅에 놓습니다.", 16],
  ["memory-hands", 2, "메인 매치 미니게임", "기억 포커", "관찰·기억", 2, "카드 위치를 기억한 뒤 공용 카드와 합쳐 높은 포커 족보를 만듭니다.", 16],
  [HEAVY_ID, 2, "감옥 매치", "무거운 13", "선택·전략", 1, "바위와 색 칩을 골라 공유 받침대에 실제로 쌓고, 무게 합이 13이 되는 순간을 피합니다.", 7],
  ["vault", 3, "생활동 히든 스테이지", "생활동 비밀금고", "수리·언어", 8, "위치 단서대로 기호 다이얼을 맞춰 금고를 엽니다.", 1],
  ["market", 4, "메인 매치", "미스터리 거래소", "선택·전략", 4, "시장 신호를 읽고 여러 종목에 투자할 비중을 정합니다.", 12],
  [ROULETTE_ID, 5, "감옥 매치", "러시안 룰렛", "선택·전략", 8, "차례마다 크레딧으로 타일을 확인하거나 돌려서 벌점 칸을 피합니다.", 6],
  ["piece-fit", 6, "유배지 매치", "피스 퍼즐", "공간", 6, "여러 조각을 겹치지 않게 배치해 빈 실루엣을 채웁니다.", 4],
  ["spot-diff", 6, "유배지 매치", "달라진 그림 찾기", "관찰·기억", 0, "기억한 판과 비교해 바뀐 칸을 모두 찾아냅니다.", 4],
  ["secret-code", 7, "유배지 매치", "비밀 코드", "수리·언어", 8, "모양, 색, 숫자 단서를 모두 만족하는 카드 네 장을 찾습니다.", 4],
  ["gem-exchange", 7, "메인 매치", "보석 암시장", "선택·전략", 3, "공급량과 세트 보너스를 계산해 보석 교환을 결정합니다.", 9],
  ["loop-fence", 8, "유배지 매치", "울타리 치기", "공간", 4, "칸마다 숫자가 가리키는 개수의 선을 그려 닫힌 고리 하나를 만듭니다.", 4],
  ["coin-trace", 8, "감옥 매치", "돼지 저금통", "관찰·기억", 1, "저금통마다 들어간 흰 동전과 검은 동전을 따로 기억합니다.", 4],
  ["magic", 8, "유배지 히든 스테이지", "신의 시험", "수리·언어", 5, "가로·세로·대각선의 수가 같은 합이 되도록 빈칸을 채웁니다.", 1],
  ["auction-mosaic", 9, "메인 매치", "경매 빙고", "선택·전략", 4, "입찰로 모자이크 패턴을 완성하면서 비용을 아낍니다.", 8],
  ["symmetric", 10, "유배지 매치", "대칭 퍼즐", "공간", 6, "기준선을 따라 색칠된 모양의 대칭을 완성합니다.", 3],
  [WALL_ID, 10, "감옥 매치", "벽바둑 2", "공간", 4, "공유 판에서 말을 옮기고 벽을 세워 가장 넓은 영역을 확보합니다.", 3],
  ["word-compass", 11, "메인 매치", "히든 워드", "수리·언어", 7, "단계적으로 나타나는 단서로 숨은 단어를 추리합니다.", 6],
  ["flag-memory", 12, "유배지 매치", "만국기", "관찰·기억", 0, "잠깐 나타난 국기를 기억하고 섞인 보기에서 찾아냅니다.", 3],
  ["equation-tower", 12, "감옥 매치", "수식의 탑", "수리·언어", 5, "연산자와 숫자를 배치해 목표값을 만듭니다.", 3],
  [GOMOKU_ID, 13, "유배지 최종전", "포인트 오목", "선택·전략", 4, "한 판에 돌을 모아 정확히 다섯 개를 이어요. 빈칸 세 곳에 비공개로 칩을 겁니다.", 2],
  ["draw-limit", 13, "메인 매치", "HIT, STAY", "선택·전략", 2, "카드를 더 뽑을지 멈출지 결정해 한계 수에 접근합니다.", 5],
  ["gradation", 13, "감옥 매치", "그라데이션", "수리·언어", 1, "오름차순과 합계 단서로 빠진 값의 순서를 추리합니다.", 3],
  ["card-program", 14, "결승 1회전", "카드 장기", "공간", 2, "이동 카드를 예약해 장애물을 피해 목적지에 도착합니다.", 2],
  ["color-path", 14, "결승 2회전", "컬러 링크", "공간", 6, "같은 색의 끝점을 연결하고 경로가 겹치지 않게 합니다.", 2],
  ["equation-code", 14, "결승 3회전", "수식 신호등", "수리·언어", 5, "자리 일치와 포함 신호를 참고해 숨은 수식을 복원합니다.", 2],
].map(([id, episode, match, name, category, art, description, seats]) => Object.freeze({ id, episode, match, name, category, art, description, seats }));

export const GAME_BY_ID = new Map(GAMES.map(game => [game.id, game]));

export function seatLimit(games) {
  return games.length ? Math.min(...games.map(id => GAME_BY_ID.get(id).seats)) : 1;
}

const gamesWithDedicatedPlay = new Set([GARDEN_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID, "cube-count", "flag-memory"]);

export function gameOrigin(game) {
  return `${game.episode}화 · ${game.match} · ${gamesWithDedicatedPlay.has(game.id) ? "사이트 버전" : "기존 퍼즐판"}`;
}
