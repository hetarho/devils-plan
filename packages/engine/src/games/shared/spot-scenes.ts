// Spot the Difference scenes, ported from games/matches/spot-scenes.mjs (ARCH-7).
// The deck is plain data (`seen` is a list, not a Set) and draws use the RNG state.

import { levelValues } from '../../levels.ts';
import { int, pick, shuffle, type RngState } from '../../rng.ts';
import { range } from '../../toolkit.ts';
import { required } from './required.ts';

export interface SpotTheme {
  id: string;
  title: string;
  names: readonly string[];
  directional: readonly number[];
  image: string;
}

const themes: readonly SpotTheme[] = (
  [
    [
      'kitchen',
      '부엌 조리대',
      [
        '파란 주전자',
        '배',
        '빨간 오븐 장갑',
        '꿀 단지',
        '포크',
        '토마토',
        '에스프레소 잔',
        '잼 병',
        '뒤집개',
        '아티초크',
        '거품기',
        '가지',
        '줄무늬 냅킨',
        '오렌지 조각',
        '버터 접시',
        '주방 타이머',
      ],
      [0, 2, 4, 8, 10, 11, 12],
    ],
    [
      'coast',
      '해변 기념품',
      [
        '장난감 돛단배',
        '흰 소라',
        '붉은 불가사리',
        '푸른 바다 유리',
        '노란 장난감 잠수함',
        '쌍안경',
        '분홍 산호',
        '모래달러',
        '유목',
        '녹슨 닻 장식',
        '장난감 등대',
        '매듭 밧줄',
        '잠수 마스크',
        '승선권',
        '해마 펜던트',
        '초록 자갈',
      ],
      [0, 1, 4, 6, 8, 9, 10, 14],
    ],
    [
      'studio',
      '공예 작업대',
      [
        '노란 줄자',
        '빨간 손잡이 가위',
        '파란 실패',
        '평붓',
        '빨간 크레용',
        '민트색 종이학',
        '잉크병',
        '흰 물감 팔레트',
        '황동 자',
        '주황 천 조각',
        '초록 풀',
        '파란 커터',
        '자주색 리본',
        '연필깎이',
        '핀셋',
        '하늘색 단추',
      ],
      [0, 1, 3, 4, 5, 8, 11, 14],
    ],
    [
      'garden',
      '정원 작업대',
      [
        '빨간 물뿌리개',
        '초록 모종삽',
        '버섯',
        '가지치기 가위',
        '라벤더 가지',
        '솔방울',
        '파란 작업 장갑',
        '작은 화분',
        '단풍잎',
        '정원 돌',
        '깃털',
        '반쪽 레몬',
        '도토리',
        '보라색 갈퀴',
        '황마 끈',
        '자주색 다육식물',
      ],
      [0, 1, 3, 4, 5, 6, 8, 10, 13],
    ],
    [
      'travel',
      '여행 가방',
      [
        '올리브색 여권',
        '황동 나침반',
        '빨간 즉석 카메라',
        '접은 지도',
        '초록 수하물표',
        '등산화',
        '은색 호루라기',
        '파란 보온병',
        '선글라스',
        '가죽 지갑',
        '회색 배낭',
        '빨간 등반용 끈',
        '흰 쌍안경 케이스',
        '노란 손전등',
        '황동 열쇠',
        '갈색 수첩',
      ],
      [0, 2, 3, 4, 5, 6, 8, 9, 13, 14, 15],
    ],
  ] as const
).map(([id, title, names, directional]) => ({
  id,
  title,
  names,
  directional,
  image: `/assets/matches/spot-${id}.webp`,
}));

export const SPOT_THEMES = themes;

// Each template leaves different parts of the four-by-four table clear.
const layouts: readonly (readonly number[])[] = [
  [1, 5, 10, 14],
  [3, 7, 8, 11],
  [0, 5, 10, 15],
  [3, 6, 9, 12],
  [0, 2, 14, 15],
  [4, 5, 7, 13],
  [0, 3, 6, 12, 15],
  [1, 4, 6, 11, 14],
  [2, 4, 7, 8, 11],
  [2, 6, 8, 9, 13],
  [0, 2, 9, 12, 15],
  [1, 3, 6, 8, 12],
];

export const SPOT_CELL_COUNT = 16;
export const SPOT_DIFFERENCE_COUNT = 5;
export const SPOT_SCENE_COUNT = themes.length * layouts.length;

/** Which scenes were dealt (`theme/layout` keys) and the theme of the last one. */
export interface SpotDeck {
  seen: string[];
  lastTheme?: string | undefined;
}

export interface SpotCell {
  prop: number;
  turn: number;
}

export interface SpotScene {
  key: string;
  theme: SpotTheme;
  before: (SpotCell | null)[];
  after: (SpotCell | null)[];
  changed: number[];
}

export function drawSpotScene(deck: SpotDeck, rng: RngState, difficulty: string): SpotScene {
  if (deck.seen.length === SPOT_SCENE_COUNT) deck.seen.length = 0;
  const remaining = themes.map((theme) => ({
    theme,
    available: layouts.flatMap((empty, index) => {
      const key = `${theme.id}/${String(index)}`;
      return deck.seen.includes(key) ? [] : [{ key, empty }];
    }),
  }));
  const largest = Math.max(...remaining.map((entry) => entry.available.length));
  const choices = remaining.filter((entry) => entry.available.length === largest);
  const otherThemes = choices.filter((entry) => entry.theme.id !== deck.lastTheme);
  const { theme, available } = pick(rng, otherThemes.length ? otherThemes : choices);
  const { key, empty } = pick(rng, available);
  deck.seen.push(key);
  deck.lastTheme = theme.id;

  const props = shuffle(rng, range(theme.names.length));
  const before: (SpotCell | null)[] = range(SPOT_CELL_COUNT).map((index) => {
    if (empty.includes(index)) return null;
    const prop = required(props.pop(), 'prop');
    return { prop, turn: theme.directional.includes(prop) ? int(rng, 0, 3) : 0 };
  });
  const after = before.slice();
  // As the broadcast dealer states, the table always changes in exactly five places.
  const count = SPOT_DIFFERENCE_COUNT;
  const occupied = shuffle(
    rng,
    range(SPOT_CELL_COUNT).filter((index) => before[index]),
  );
  const turned = levelValues('spot-diff', difficulty).turned as number;
  const rotated = occupied
    .filter((index) => theme.directional.includes(required(before[index], 'cell').prop))
    .slice(0, Math.min(count - 2, turned));
  const replaced = occupied.filter((index) => !rotated.includes(index));
  const disappeared = required(replaced.shift(), 'cell to clear');
  const appeared = pick(rng, empty);
  after[disappeared] = null;
  after[appeared] = { prop: required(props.pop(), 'prop'), turn: 0 };
  for (const index of rotated) {
    const { prop, turn } = required(before[index], 'cell');
    after[index] = { prop, turn: (turn + pick(rng, [1, 3])) % 4 };
  }
  for (const index of replaced.slice(0, count - rotated.length - 2)) {
    after[index] = { prop: required(props.pop(), 'prop'), turn: 0 };
  }
  const changed = range(SPOT_CELL_COUNT).filter((index) => before[index] !== after[index]);
  return { key, theme, before, after, changed };
}
