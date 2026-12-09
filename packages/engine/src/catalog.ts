// The game catalogue in first-broadcast order (GAMES-1, GAMES-5), ported from public/catalog.js.
// Ids, Korean names and texts are kept exactly; the server and the web app read this one module.

export const ROULETTE_ID = 'circuit';
export const GOMOKU_ID = 'link-auction';
export const WALL_ID = 'boundary';
export const HEAVY_ID = 'shelf';

const multiplayerOnly = new Set([
  'branch-choice',
  'memory-hands',
  'gem-exchange',
  'coin-trace',
  'auction-mosaic',
  'word-compass',
  'draw-limit',
  'gradation',
  'equation-code',
  HEAVY_ID,
  ROULETTE_ID,
  WALL_ID,
  GOMOKU_ID,
]);

/** Regulation round count per game (GAMES-17). */
export const BROADCAST_ROUNDS: Readonly<Record<string, number>> = Object.freeze({
  'cube-count': 1,
  'flag-memory': 3,
  shelf: 14,
  market: 24,
  'spot-diff': 3,
  'secret-code': 3,
  'gem-exchange': 3,
  'auction-mosaic': 7,
  'word-compass': 2,
  gradation: 7,
  'card-program': 3,
  'color-path': 5,
  'branch-choice': 10,
  'lone-number': 18,
  'hold-bid': 19,
  'hi-lo': 10,
});

const formats: Readonly<Record<string, string>> = {
  'branch-choice': '선택 10회 · 큐브 세기, 네모 세기, 잔디 깔기, 기억 포커',
  'cube-count': '공용 큐브 문제 1개',
  'rect-sum': '2문제 정답을 낸 팀이 절반에 이르면 종료',
  'memory-hands': '지목 또는 계단 방식 · 탈락 후보 연승전',
  shelf: '14라운드 · 7라운드 후 손패를 다시 받음',
  vault: '제한 시간 25분 · 금고 도전은 한 명만',
  market: '24라운드 · 라운드당 최대 5분 · 5·10·15·20라운드에 규칙 공개',
  circuit: '크레딧 소진 조건까지 순서대로 진행',
  'piece-fit': '조각 맞추기 1회',
  'spot-diff': '3라운드 · 탈락선 동점이면 추가 경기',
  'secret-code': '라운드마다 먼저 맞힌 한 명이 통과 · 끝까지 못 맞힌 한 명이 최하위',
  'gem-exchange': '3라운드 · 라운드마다 정순·역순 교환 · 교환 한 번에 최대 3분',
  'loop-fence': '울타리 완성 1회',
  'coin-trace': '누군가 5점에 도달하고 단독 최하위가 정해질 때까지',
  magic: '7×7 숫자판 완성 1회',
  'auction-mosaic': '도형 선택과 입찰 7라운드',
  symmetric: '색 조각 세트 완성 1회 · 단계에 따라 한 색에서 세 색까지',
  boundary: '3명: 3인전 뒤 남은 두 명의 1대1 · 2명: 1대1 한 판',
  'boundary-classic':
    '한 판 · 판이 갈라지면 넓이 순위 · 2명은 말 4개, 3~4명은 말 2개와 벽 깨기 한 번',
  'word-compass': '출제자 전원이 한 번씩 출제하는 2라운드',
  'flag-memory': '3라운드 · 최하위 동점이면 추가 경기',
  'equation-tower': '누군가 7점에 도달할 때까지 · 최하위 동점이면 연장전',
  'link-auction': '정확히 오목을 완성할 때까지',
  'draw-limit': '마지막 1명이 남을 때까지 · 10라운드마다 기본 베팅 증가',
  gradation: '대결마다 7라운드 · 동점이면 재대결 · 2연승하면 승리',
  'card-program': '3판 2선승',
  'color-path': '5판 3선승',
  'equation-code': '먼저 수식을 맞히면 종료 · 동시에 맞히면 재경기',
  'lone-number': '생존 라운드 3·6·9·12 · 마지막 세 자리의 6라운드',
  'hold-bid': '경매 19회 · 자리마다 10분',
  'hi-lo': '10라운드 · 한 명이 칩을 모두 가지면 종료',
};

export interface Game {
  readonly id: string;
  readonly episode: number;
  /** The last episode of a reference match that runs over several, as 10~11화; absent for one episode. */
  readonly lastEpisode?: number;
  readonly match: string;
  readonly name: string;
  readonly description: string;
  /** The most seats the game's broadcast field allows. */
  readonly seats: number;
  readonly cover: string;
  readonly minSeats: number;
  readonly format: string;
  /** The bundle the picker lists the game under (GAMES-23). */
  readonly bundle: BundleId;
  /** The season of the reference match; every season 3 row says 3. */
  readonly season: 1 | 2 | 3;
  /** The engine that plays a legend entry built on another game's engine; absent where the entry's id is the engine. */
  readonly engine?: string;
  /** The variant of that engine the entry starts, sent as `matchVariant`. */
  readonly variant?: string;
  /** The induction line of a legend entry: why the match is in the hall of fame. */
  readonly inducted?: string;
}

export type BundleId = 'season3' | 'legend';

export interface Bundle {
  readonly id: BundleId;
  readonly title: string;
  readonly intro: string;
  readonly cover: string;
}

/** The bundles in picker order (GAMES-23). */
export const BUNDLES: readonly Bundle[] = Object.freeze([
  Object.freeze({
    id: 'legend',
    title: '1·2 레전드 게임',
    intro: '시즌 1과 2에서 시청자와 평론가가 칭찬한 매치를 사이트의 규칙으로 즐겨요.',
    cover: '/assets/covers/bundle-legend.webp',
  }),
  Object.freeze({
    id: 'season3',
    title: '데블스 플랜 3',
    intro: '시즌 3의 매치를 방송에 나온 순서대로 즐겨요.',
    cover: '/assets/covers/bundle-season3.webp',
  }),
]);

type GameRow = readonly [string, number, string, string, string, number];

const rows: readonly GameRow[] = [
  [
    'branch-choice',
    1,
    '메인 매치',
    '양자택일',
    '다른 참가자와 함께 열 번의 선택을 내리고, 미니게임과 피스가 이어지는 매치를 진행합니다.',
    16,
  ],
  [
    'cube-count',
    1,
    '메인 매치 미니게임',
    '큐브 세기',
    '회전하는 블록의 전체 큐브 수를 맞힙니다.',
    16,
  ],
  [
    'rect-sum',
    1,
    '메인 매치 미니게임',
    '네모 세기',
    '개인이나 3인 팀으로 참가해 직사각형을 센 뒤 버저를 선점합니다.',
    16,
  ],
  [
    'memory-hands',
    2,
    '메인 매치 미니게임',
    '기억 포커',
    '카드 위치를 기억한 뒤 공용 카드와 합쳐 높은 포커 족보를 만듭니다.',
    16,
  ],
  [
    HEAVY_ID,
    2,
    '감옥 매치',
    '무거운 13',
    '바위와 색 칩을 골라 공유 받침대에 실제로 쌓고, 무게 합이 13이 되는 순간을 피합니다.',
    7,
  ],
  [
    'vault',
    3,
    '생활동 히든 스테이지',
    '생활동 비밀금고',
    '숨은 콘센트와 벽 속 구멍을 찾아 피스 열두 개로 열쇠를 맞추고, 저주가 지키는 상금의 징표에 도전합니다.',
    7,
  ],
  [
    'market',
    4,
    '메인 매치',
    '미스터리 거래소',
    '시장 정보를 얻고 주식을 사고팔면서 자산을 운용합니다.',
    12,
  ],
  [
    ROULETTE_ID,
    5,
    '감옥 매치',
    '러시안 룰렛',
    '차례마다 크레딧으로 타일을 확인하거나 돌려서 벌점 칸을 피합니다.',
    6,
  ],
  [
    'piece-fit',
    6,
    '유배지 매치',
    '피스 퍼즐',
    '여러 조각을 겹치지 않게 배치해 빈 실루엣을 채웁니다.',
    4,
  ],
  [
    'spot-diff',
    6,
    '유배지 매치',
    '달라진 그림 찾기',
    '기억한 판과 비교해 바뀐 칸을 모두 찾아냅니다.',
    4,
  ],
  [
    'secret-code',
    7,
    '유배지 매치',
    '비밀 코드',
    '모양, 색, 숫자 단서를 모두 만족하는 카드 네 장을 찾습니다.',
    4,
  ],
  [
    'gem-exchange',
    7,
    '메인 매치',
    '보석 암시장',
    '비공개 보석 카드를 한 장씩 교환해 구매자 칸과 같은 보석으로 점수를 냅니다.',
    9,
  ],
  [
    'loop-fence',
    8,
    '유배지 매치',
    '울타리 치기',
    '칸마다 숫자가 가리키는 개수의 선을 그려 닫힌 고리 하나를 만듭니다.',
    4,
  ],
  [
    'coin-trace',
    8,
    '감옥 매치',
    '돼지 저금통',
    '동전을 넣은 저금통을 주고받고, 상대의 주장을 믿거나 의심합니다.',
    4,
  ],
  [
    'magic',
    8,
    '유배지 히든 스테이지',
    '신의 시험',
    '숫자 블록을 놓아 7×7판의 가로·세로·대각선을 같은 합으로 맞춥니다.',
    1,
  ],
  [
    'auction-mosaic',
    9,
    '메인 매치',
    '경매 빙고',
    '이름표로 도형을 고르고 동전으로 입찰해, 낙찰한 도형으로 빙고 줄을 만듭니다.',
    8,
  ],
  [
    'symmetric',
    10,
    '유배지 매치',
    '대칭 퍼즐',
    '같은 색 조각 서너 개를 자유롭게 돌려 대칭 도형을 만드세요. 나온 색을 모두 맞추면 버저를 누릅니다.',
    3,
  ],
  [
    WALL_ID,
    10,
    '감옥 매치',
    '벽바둑 2',
    '공유 판에서 말을 옮기고 벽을 세워 가장 넓은 영역을 확보합니다.',
    3,
  ],
  [
    'word-compass',
    11,
    '메인 매치',
    '히든 워드',
    '내 단어를 숨기고 유사도 단서로 상대의 단어를 추리합니다.',
    6,
  ],
  [
    'flag-memory',
    12,
    '유배지 매치',
    '만국기',
    '잠깐 나타난 국기를 기억하고 섞인 보기에서 찾아냅니다.',
    3,
  ],
  [
    'equation-tower',
    12,
    '감옥 매치',
    '수식의 탑',
    '공유 수식 탑의 블록을 움직여 목표값과 높이를 맞춥니다.',
    3,
  ],
  [
    GOMOKU_ID,
    13,
    '유배지 최종전',
    '포인트 오목',
    '한 판에 돌을 모아 정확히 다섯 개를 이어요. 빈칸 세 곳에 비공개로 칩을 겁니다.',
    2,
  ],
  [
    'draw-limit',
    13,
    '메인 매치',
    'HIT, STAY',
    '공개 카드와 비공개 손패로 칩을 걸고 카드를 뽑거나 멈춥니다.',
    5,
  ],
  [
    'gradation',
    13,
    '감옥 매치',
    '그라데이션',
    '숫자 큐브 7개를 그라데이션 컵에 숨겨 담고, 한 컵씩 맞대어 큰 수로 승점을 얻습니다.',
    3,
  ],
  [
    'card-program',
    14,
    '결승 1회전',
    '카드 장기',
    '이동 카드 순서를 숨기고, 공개한 카드대로 말을 옮겨 상대 진영을 공략합니다.',
    2,
  ],
  [
    'color-path',
    14,
    '결승 2회전',
    '컬러 링크',
    '번갈아 색 말을 놓고, 상대가 불가능을 선언하면 겹치지 않는 경로를 증명합니다.',
    2,
  ],
  [
    'equation-code',
    14,
    '결승 3회전',
    '수식 신호등',
    '서로 수식을 숨긴 뒤 자리 일치와 포함 신호로 상대 수식을 추리합니다.',
    2,
  ],
];

/** A legend entry: a match of season 1 or 2, inducted with its reason (GAMES-23). */
interface LegendRow {
  readonly id: string;
  readonly season: 1 | 2;
  readonly episode: number;
  readonly lastEpisode?: number;
  readonly match: string;
  readonly name: string;
  readonly description: string;
  readonly seats: number;
  readonly minSeats: number;
  readonly inducted: string;
  readonly engine?: string;
  readonly variant?: string;
}

// The legend entries are added by the tasks that build their engines, in season and episode order.
const legendRows: readonly LegendRow[] = [
  {
    id: 'hi-lo',
    season: 1,
    episode: 10,
    lastEpisode: 11,
    match: '6일차 메인 매치',
    name: '하나와 스물',
    description:
      '숫자·연산 카드로 식을 만들고 칩을 걸어요. 하이는 20에, 로우는 1에 가까운 식이 판돈을 가져가요.',
    seats: 6,
    minSeats: 2,
    inducted: '게임의 완성도와 준결승다운 승부는 인정받았다는 평을 받은 메인 매치예요.',
  },
  {
    id: 'lone-number',
    season: 2,
    episode: 2,
    match: '1일차 감옥 매치',
    name: '외로운 숫자',
    description:
      '카드 두 장을 내고 한 장만 남겨, 아무도 남기지 않은 가장 낮은 숫자로 라운드를 이겨요.',
    seats: 7,
    minSeats: 3,
    inducted: '규칙이 직관적이고 눈치 싸움이 눈에 보여, 본 매치들과 맞서는 감옥 매치로 꼽혔어요.',
  },
  {
    id: 'hold-bid',
    season: 2,
    episode: 4,
    match: '2일차 감옥 매치',
    name: '버티는 손',
    description:
      '자리마다 숨겨진 10분 가운데 얼마를 걸지 정해, 버튼을 누른 채 가장 오래 버티는 손이 경매를 가져가요.',
    seats: 6,
    minSeats: 2,
    inducted:
      '규칙이 빠짐없이 갖춰져 있다는 평을 받았고, 시청자들이 꼽은 감옥 매치 가운데 하나예요.',
  },
  {
    id: 'boundary-classic',
    season: 2,
    episode: 10,
    match: '5일차 감옥 매치',
    name: '벽바둑 (시즌 2 규칙)',
    description:
      '말을 0~2칸 옮기고 벽을 하나 세워 판을 가릅니다. 2명은 말 네 개, 3~4명은 말 두 개와 벽 깨기 한 번으로 겨뤄요.',
    seats: 4,
    minSeats: 2,
    inducted:
      '말 하나, 벽 하나뿐인 규칙으로 끝까지 읽게 하는 완결된 추상 전략 게임이라는 평을 받았어요.',
    engine: WALL_ID,
    variant: 'classic',
  },
];

const season3Games: readonly Game[] = rows.map(
  ([id, episode, match, name, description, seats]): Game =>
    Object.freeze({
      id,
      episode,
      match,
      name,
      description,
      seats,
      cover: id === 'cube-count' ? '/assets/cube-cover.webp' : `/assets/covers/${id}.webp`,
      minSeats: multiplayerOnly.has(id) ? 2 : 1,
      format: formats[id] ?? '',
      bundle: 'season3',
      season: 3,
    }),
);

const legendGames: readonly Game[] = legendRows.map((row): Game =>
  Object.freeze({
    ...row,
    cover: `/assets/covers/${row.id}.webp`,
    format: formats[row.id] ?? '',
    bundle: 'legend',
  }),
);

export const GAMES: readonly Game[] = Object.freeze([...season3Games, ...legendGames]);

/** The games of one bundle in catalogue order. */
export function gamesOf(bundle: BundleId): readonly Game[] {
  return GAMES.filter((game) => game.bundle === bundle);
}

export const GAME_BY_ID: ReadonlyMap<string, Game> = new Map(GAMES.map((game) => [game.id, game]));

const soloPracticeGames = new Set([
  'cube-count',
  'rect-sum',
  'vault',
  'piece-fit',
  'spot-diff',
  'secret-code',
  'loop-fence',
  'magic',
  'symmetric',
  'flag-memory',
]);

/** How many seats a practice room fills: solo games one, the exile variant two, the rest up to four. */
export function practiceSeatCount(game: Game, variant?: string): number {
  if (variant === 'exile') return 2;
  // a legend entry on this engine seats its own field
  const entry = GAMES.find((row) => row.engine === game.id && row.variant === variant);
  if (entry) return Math.min(entry.seats, Math.max(entry.minSeats, 4));
  if (soloPracticeGames.has(game.id)) return game.minSeats;
  return Math.min(game.seats, Math.max(game.minSeats, 4));
}

/** The smallest seat limit among the chosen games; no game means one seat. */
export function seatLimit(games: readonly string[]): number {
  if (!games.length) return 1;
  return Math.min(
    ...games.map((id) => {
      const game = GAME_BY_ID.get(id);
      if (!game) throw new Error(`Unknown game: ${id}`);
      return game.seats;
    }),
  );
}

/** The origin line under a title: the episode or episode range and the match, with the season for a legend entry. */
export function gameOrigin(game: Game): string {
  const episodes =
    game.lastEpisode === undefined
      ? String(game.episode)
      : `${String(game.episode)}~${String(game.lastEpisode)}`;
  const origin = `${episodes}화 · ${game.match}`;
  return game.bundle === 'legend' ? `시즌 ${String(game.season)} · ${origin}` : origin;
}
