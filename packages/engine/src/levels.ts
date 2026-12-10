// The one table of game-difficulty values (GAMES-21), ported from public/game-levels.js and the difficulty
// options of public/puzzles.js. The rules read their numbers here and the views show the same rows.

import type { BotLevel } from './bots.ts';
import { GAME_BY_ID } from './catalog.ts';

export const GAME_LEVEL_IDS = Object.freeze(['1', '2', '3', '4', '5'] as const);
export type GameLevel = (typeof GAME_LEVEL_IDS)[number];

/** The step a new room and a new practice start at (GAMES-21). */
export const DEFAULT_GAME_LEVEL: GameLevel = '3';

export const LEVEL_LABELS: Readonly<Record<GameLevel, string>> = Object.freeze({
  '1': '1 입문',
  '2': '2 쉬움',
  '3': '3 보통',
  '4': '4 어려움',
  '5': '5 방송',
});

/** The older level names mean steps 1, 3 and 5 (GAMES-21). */
export const LEGACY_GAME_LEVELS: Readonly<Record<string, GameLevel>> = Object.freeze({
  easy: '1',
  normal: '3',
  hard: '5',
});

/** A step id stays, an older name becomes its step, anything else is null. */
export function toGameLevel(value: unknown): GameLevel | null {
  if (typeof value !== 'string') return null;
  if ((GAME_LEVEL_IDS as readonly string[]).includes(value)) return value as GameLevel;
  return Object.hasOwn(LEGACY_GAME_LEVELS, value) ? (LEGACY_GAME_LEVELS[value] ?? null) : null;
}

/** The computer level that stands for a game step where only an older series names a step (GAMES-11). */
export const stepBotLevel = (level: GameLevel): BotLevel => STEP_BOT_LEVELS[level];
const STEP_BOT_LEVELS: Readonly<Record<GameLevel, BotLevel>> = Object.freeze({
  '1': 'easy',
  '2': 'easy',
  '3': 'normal',
  '4': 'hard',
  '5': 'hard',
});

/** A number, a [min, max] range, a short Korean string, or a boolean for a rule only some steps turn on. */
export type LevelValue = number | string | boolean | readonly [number, number];

/** Which way a value makes the puzzle harder: `up` as it rises, `down` as it falls, `on` once a rule turns on. */
export type Harder = 'up' | 'down' | 'on';

type Steps = readonly [LevelValue, LevelValue, LevelValue, LevelValue, LevelValue];

export interface LevelEntry {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  /** The value at steps 1 to 5. */
  readonly steps: Steps;
  readonly harder: Harder;
  /** Turns a numeric value into its shown text, such as a board side into a square. */
  readonly show?: (value: number) => string;
}

export type LevelTableEntry =
  | { readonly values: readonly LevelEntry[] }
  | { readonly none: true }
  | { readonly stages: readonly string[] };

const freezeValue = (value: LevelValue): LevelValue =>
  typeof value === 'object' ? Object.freeze([value[0], value[1]] as const) : value;

const entry = (
  key: string,
  label: string,
  unit: string,
  steps: Steps,
  harder: Harder,
  show?: (value: number) => string,
): LevelEntry =>
  Object.freeze({
    key,
    label,
    unit,
    steps: Object.freeze(steps.map(freezeValue)) as unknown as Steps,
    harder,
    ...(show && { show }),
  });

const square = (side: number): string => `${String(side)}×${String(side)}`;
const values = (...entries: LevelEntry[]): LevelTableEntry =>
  Object.freeze({ values: Object.freeze(entries) });
// A game whose challenge is the other players has no steps, and a match whose stages are other games carries their values.
const none: LevelTableEntry = Object.freeze({ none: true as const });
const stages = (...ids: string[]): LevelTableEntry => Object.freeze({ stages: Object.freeze(ids) });

/** Spot the Difference: how each kind of change is named in the `kinds` row, which the dealer reads back. */
export const SPOT_KIND_NAMES = Object.freeze({
  gone: '사라짐',
  thing: '다른 물건',
  colour: '색',
  detail: '작은 부분',
});

/**
 * Spot the Difference: the share of the picture's width and height each label of the `window` row shows (GAMES-10).
 * The label players see and the share the dealer takes stay together here.
 */
export const SPOT_WINDOW_SHARES: Readonly<Record<string, Readonly<{ w: number; h: number }>>> =
  Object.freeze({
    '¾×½': Object.freeze({ w: 0.75, h: 0.5 }),
    '¾×¾': Object.freeze({ w: 0.75, h: 0.75 }),
    '1×¾': Object.freeze({ w: 1, h: 0.75 }),
    전체: Object.freeze({ w: 1, h: 1 }),
  });

/** Count the Rectangles: the side of the square box a step-5 irregular board is cut from (GAMES-10). */
export const RECT_IRREGULAR_BOX = 7;
/** Count the Rectangles: the largest count a seat can call, above every rectangle of the biggest board at any step. */
export const RECT_ANSWER_LIMIT = 2500;

// Times are in seconds as shown; a rule that needs milliseconds converts them. Until a game's own task, steps 1 and 2
// carry its older easy values and steps 4 and 5 its older hard ones, so a row reads [easy, easy, normal, hard, hard].
export const GAME_LEVELS: Readonly<Record<string, LevelTableEntry>> = Object.freeze({
  'cube-count': values(
    // GAMES-10: step 5 is the broadcast's 10×10 base with ten layers.
    entry('size', '판 크기', '칸', [3, 4, 5, 7, 10], 'up'),
    entry('height', '최대 높이', '층', [2, 3, 4, 6, 10], 'up'),
    entry(
      'cubes',
      '큐브 수',
      '개',
      [
        [5, 9],
        [13, 23],
        [24, 38],
        [70, 120],
        [300, 400],
      ],
      'up',
    ),
  ),
  'flag-memory': values(
    entry('seen', '보는 국기', '개', [5, 6, 8, 10, 10], 'up'),
    entry('duration', '한 장 보는 시간', '초', [2, 1.5, 1.2, 1, 1], 'down'),
    // GAMES-10: three passes at every step.
    entry('repeats', '국기 영상 반복', '번', [3, 3, 3, 3, 3], 'down'),
    entry('choices', '보기', '개', [9, 12, 16, 25, 25], 'up'),
    entry('picks', '찾을 국기', '개', [3, 3, 4, 5, 5], 'up'),
    entry('lookalike', '비슷한 국기끼리 출제', '', [false, false, false, false, true], 'on'),
  ),
  // GAMES-10: 9, 12 and 16 face-up cards, shown for 30 seconds and then 25 and 20 at the broadcast's 16 cards.
  'memory-hands': values(
    entry('cards', '카드 수', '장', [9, 12, 16, 16, 16], 'up'),
    entry('observe', '카드 보는 시간', '초', [30, 30, 30, 25, 20], 'down'),
  ),
  // GAMES-10 and GAMES-16: Count the Rectangles plays these values in the main match, the exile match and inside Either Or.
  'rect-sum': values(
    // Step 5 is an irregular board cut from a 7×7 box (RECT_IRREGULAR_BOX), as in the broadcast's episode 1 boards.
    entry('size', '판 크기', '', [3, 4, 6, 6, '불규칙'], 'up', square),
    entry(
      'numbers',
      '숫자',
      '',
      [
        [1, 4],
        [1, 4],
        [1, 4],
        [1, 9],
        [1, 9],
      ],
      'up',
    ),
    // The blank share follows the GAMES-10 table, not one direction: a bigger board takes fewer blanks to stay countable.
    entry('blank', '빈칸 비율', '%', [0, 50, 40, 40, 60], 'up'),
    entry('negative', '음수 숫자', '', [false, false, false, false, true], 'on'),
    entry('holes', '구멍 난 칸', '', [false, false, false, false, true], 'on'),
  ),
  // GAMES-10: the part of the scene shown, the changes and marks, the look time and the kinds of change.
  'spot-diff': values(
    // The shown part of the scene, width × height as a share of the picture; SPOT_WINDOW_SHARES reads each label.
    entry('window', '보이는 그림', '', ['¾×½', '¾×¾', '1×¾', '전체', '전체'], 'up'),
    entry('changes', '바뀐 곳', '곳', [3, 4, 5, 5, 5], 'up'),
    // The marks left over after the changes are found shrink (2, 2, 1, 1, 0), so a step is harder as marks − changes
    // falls; the row shows the absolute count, so the catalogue test checks that spare instead of this row's order.
    entry('marks', '표식', '개', [5, 6, 6, 6, 5], 'down'),
    // The look grows with the part shown; the 2 minutes to mark are the same at every step.
    entry('look', '보는 시간', '초', [60, 90, 120, 150, 180], 'up'),
    entry(
      'kinds',
      '바뀌는 종류',
      '',
      [
        SPOT_KIND_NAMES.gone,
        SPOT_KIND_NAMES.gone,
        `${SPOT_KIND_NAMES.gone}·${SPOT_KIND_NAMES.thing}`,
        `${SPOT_KIND_NAMES.gone}·${SPOT_KIND_NAMES.thing}·${SPOT_KIND_NAMES.colour}`,
        `${SPOT_KIND_NAMES.gone}·${SPOT_KIND_NAMES.thing}·${SPOT_KIND_NAMES.colour}·${SPOT_KIND_NAMES.detail}`,
      ],
      'on',
    ),
  ),
  // GAMES-10: cards are numbered by their letter, A=1, and a smaller deck keeps the first letters. `conditions` counts the
  // clue cards before any position clue, the lowest card's number included; it is not ordered by step, as step 1's few
  // equalities ride on a small deck and the shown number. Step 5 plays the broadcast's five or six mixed conditions.
  'secret-code': values(
    entry('deck', '카드 수', '장', [12, 18, 26, 26, 26], 'up'),
    entry(
      'lowestNumber',
      '가장 작은 카드의 번호 공개',
      '',
      [true, false, false, false, false],
      'down',
    ),
    entry('conditions', '조건 카드', '장', [[4, 5], 4, 6, [5, 6], [5, 6]], 'down'),
    entry('inequalities', '부등식 조건', '개', [0, 0, 0, [1, 2], [1, 3]], 'up'),
    entry('relations', '네 장의 관계 조건', '개', [0, 0, 0, 0, [1, 2]], 'up'),
    entry(
      'positions',
      '자리 단서',
      '',
      ['없음', '색·모양', '색·모양·번호', '색·모양 필요할 때만', '없음'],
      'down',
    ),
  ),
  // GAMES-10: the board grows from 4×4 to the broadcast's 10×10, and the share of cells that keep a number falls to
  // `clues` percent, the floor the dealer thins to (it stops higher where no number can go and the loop stays unique).
  'loop-fence': values(
    entry('width', '판 가로', '칸', [4, 5, 6, 8, 10], 'up'),
    entry('height', '판 세로', '칸', [4, 5, 6, 8, 10], 'up'),
    entry('clues', '숫자 칸', '%', [60, 55, 50, 40, 30], 'down'),
    entry('limit', '제한 시간', '분', [15, 15, 15, 30, 60], 'up'),
  ),
  // GAMES-10: the square's side, the tiles placed beforehand and the limit. Step 4 places 12 tiles on its 7×7 and step 2
  // places 8 on its 5×5, so `given` is not ordered by step; the 1 is fixed at the top centre at every step.
  magic: values(
    entry('size', '시험판', '', [3, 5, 5, 7, 7], 'up', square),
    entry('given', '미리 놓인 타일', '개', [0, 8, 0, 12, 0], 'down'),
    entry('limit', '제한 시간', '분', [10, 30, 30, 60, 60], 'up'),
  ),
  // The twelve key pieces and the 25-minute limit are the same at every level. `keyShape` picks the piece and `panel`
  // its hole: a hook never fits 6×6 and deals slowly on 7×7, and the 5-cell piece deals in a few ms only from 10×10.
  // The bar has no mirror image; step 2 deals the hook with one handedness, so `flip` is on only from step 3.
  vault: values(
    entry(
      'keyShape',
      '열쇠 조각',
      '',
      ['일자 3칸', 'ㄱ자 4칸', 'ㄱ자 4칸', 'S자 4칸', '비대칭 5칸'],
      'on',
    ),
    entry('panel', '열쇠판', '', [7, 8, 8, 8, 10], 'up', square),
    entry('flip', '조각 뒤집기 필요', '', [false, false, true, true, true], 'on'),
  ),
  // GAMES-10: the pieces dealt into one silhouette, and the race cap (GAMES-16) as in the other exile races.
  'piece-fit': values(
    entry('pieces', '조각 수', '개', [4, 5, 6, 7, 8], 'up'),
    entry('limit', '제한 시간', '분', [15, 15, 15, 30, 60], 'up'),
  ),
  // A goal's shortest route from the tower as it stands lies in this range of moves (GAMES-10).
  'equation-tower': values(
    entry('depth', '목표까지 최소 이동', '번', [1, [1, 2], [2, 3], [3, 4], [3, 6]], 'up'),
  ),
  // Either Or plays the cube, rectangle and Memory Poker stages at the room's step; Garden reads no game level.
  'branch-choice': stages('cube-count', 'rect-sum', 'memory-hands'),
  // GAMES-10: the equation's length in cells; sealing, guessing and the signals follow it.
  'equation-code': values(entry('cells', '수식 칸 수', '칸', [5, 6, 7, 8, 9], 'up')),
  // GAMES-10: the board's side and the fewest cells of a route. The colours offered follow the side, twice it up to
  // the fourteen lettered ones, so the table shows them with the step.
  'color-path': values(
    entry('size', '판 크기', '', [5, 5, 6, 6, 7], 'up', square),
    entry('reach', '경로 최소 길이', '칸', [4, 5, 5, 6, 6], 'up'),
    entry('colours', '쓰는 색', '가지', [10, 10, 12, 12, 14], 'up'),
  ),
  // GAMES-10: the colours dealt, the pieces in each set, the green set and the race cap (GAMES-16). Step 3 deals a
  // three-piece green, step 4 an easier four-piece green and step 5 the jagged one.
  symmetric: values(
    entry('colours', '색 수', '가지', [1, 2, 3, 3, 3], 'up'),
    entry('pieces', '한 색의 조각', '개', [3, 3, 3, 4, 4], 'up'),
    entry('green', '초록 세트', '', ['없음', '없음', '3조각', '쉬운 4조각', '뾰족한 4조각'], 'on'),
    entry('limit', '제한 시간', '분', [15, 15, 15, 30, 60], 'up'),
  ),
  // Games without steps: their difficulty is the bot level (GAMES-10).
  shelf: none,
  market: none,
  circuit: none,
  'gem-exchange': none,
  'coin-trace': none,
  'auction-mosaic': none,
  boundary: none,
  // a legend entry has no steps: its difficulty is the bot level (GAMES-23)
  'boundary-classic': none,
  'lone-number': none,
  'hold-bid': none,
  'hi-lo': none,
  'word-compass': none,
  'link-auction': none,
  'draw-limit': none,
  gradation: none,
  'card-program': none,
});

function levelOf(level: string): GameLevel {
  const step = toGameLevel(level);
  if (!step) throw new Error(`Unknown game level: ${level}`);
  return step;
}

function entryOf(gameId: string): LevelTableEntry | null {
  return Object.hasOwn(GAME_LEVELS, gameId) ? (GAME_LEVELS[gameId] ?? null) : null;
}

const rowsOf = (table: LevelTableEntry): readonly LevelEntry[] =>
  'values' in table ? table.values : [];

const stepIndex = (level: GameLevel): number => GAME_LEVEL_IDS.indexOf(level);
const valueAt = (row: LevelEntry, level: GameLevel): LevelValue =>
  row.steps[stepIndex(level)] ?? row.steps[0];

/** True when the game has game steps: its own values, or stages that are games with steps. */
export function hasSteps(gameId: string): boolean {
  const table = entryOf(gameId);
  return table !== null && !('none' in table);
}

/** Every value the game's rules play with at `level`; an unknown game or level throws. The older names are accepted. */
export function levelValues(gameId: string, level: string): Record<string, LevelValue> {
  const table = entryOf(gameId);
  if (!table) throw new Error(`No level table for game: ${gameId}`);
  const step = levelOf(level);
  return Object.fromEntries(rowsOf(table).map((row) => [row.key, valueAt(row, step)]));
}

const isRange = (value: LevelValue): value is readonly [number, number] => Array.isArray(value);
const sameValue = (a: LevelValue, b: LevelValue): boolean =>
  isRange(a) && isRange(b) ? a[0] === b[0] && a[1] === b[1] : a === b;
const differs = (row: LevelEntry): boolean =>
  row.steps.some((value) => !sameValue(value, row.steps[0]));

function display(
  value: LevelValue,
  unit: string,
  show: (value: number) => string = String,
): string {
  if (typeof value === 'boolean') return value ? '있음' : '없음';
  if (isRange(value)) return `${show(value[0])}~${show(value[1])}${unit}`;
  return typeof value === 'number' ? show(value) + unit : value + unit;
}

function span(row: LevelEntry): string {
  const all = row.steps;
  const first = all[0];
  if (typeof first === 'number' || isRange(first)) {
    const show = row.show ?? String;
    // A step named in words, such as an irregular board, follows the numeric range.
    const bounds = all.flatMap((value): number[] =>
      isRange(value) ? [value[0], value[1]] : typeof value === 'number' ? [value] : [],
    );
    const words = [...new Set(all.filter((value) => typeof value === 'string'))];
    const low = Math.min(...bounds);
    const high = Math.max(...bounds);
    return [`${show(low)}~${show(high)}${row.unit}`, ...words].join(' / ');
  }
  if (typeof first === 'boolean') {
    return `${GAME_LEVEL_IDS.filter((level) => valueAt(row, level))
      .map((level) => LEVEL_LABELS[level])
      .join('·')}에서 있음`;
  }
  return [...new Set(all)].map((value) => `${String(value)}${row.unit}`).join(' / ');
}

export type LevelChange = 'up' | 'down' | 'changed';

function change(now: LevelValue, before: LevelValue): LevelChange | undefined {
  if (sameValue(now, before)) return undefined;
  if (typeof now === 'number' && typeof before === 'number') return now > before ? 'up' : 'down';
  if (isRange(now) && isRange(before) && now[1] !== before[1]) {
    return now[1] > before[1] ? 'up' : 'down';
  }
  return 'changed';
}

export interface LevelRow {
  key: string;
  label: string;
  text: string;
  change?: LevelChange;
  /** Set on a row that belongs to a stage of a match made of other games. */
  stage?: string;
  stageName?: string;
}

export interface LevelRows {
  /** True for a game without steps; its rows are empty. */
  none: boolean;
  rows: LevelRow[];
}

export interface LevelRowsOptions {
  variant?: string;
  previous?: string;
}

// The rows of each stage game that changes with the level, each named with its stage.
function stageRows(
  stageIds: readonly string[],
  level: string,
  previous: string | undefined,
): LevelRows {
  const rows = stageIds.flatMap((id) =>
    levelRows(id, level, previous === undefined ? {} : { previous }).rows.map((row) => ({
      ...row,
      stage: id,
      stageName: GAME_BY_ID.get(id)?.name ?? id,
    })),
  );
  return { none: false, rows };
}

/**
 * The rows a view shows for a game at `level`: only values that differ between the steps, with Korean text and,
 * against `previous`, whether each rose, fell or changed. `"random"` shows each value's range from step 1 to step 5.
 * `variant` is accepted so that views never change their call; no game varies by it yet.
 */
export function levelRows(
  gameId: string,
  level: string,
  { previous }: LevelRowsOptions = {},
): LevelRows {
  const table = entryOf(gameId);
  if (!table) return { none: false, rows: [] };
  if ('none' in table) return { none: true, rows: [] };
  const step = level === 'random' ? null : levelOf(level);
  if ('stages' in table) return stageRows(table.stages, level, previous);
  const before = previous === undefined ? null : toGameLevel(previous);
  const rows = table.values.filter(differs).map((row): LevelRow => {
    if (step === null) return { key: row.key, label: row.label, text: span(row) };
    const shown: LevelRow = {
      key: row.key,
      label: row.label,
      text: display(valueAt(row, step), row.unit, row.show),
    };
    const moved =
      before !== null && before !== step
        ? change(valueAt(row, step), valueAt(row, before))
        : undefined;
    return moved ? { ...shown, change: moved } : shown;
  });
  return { none: false, rows };
}

/** The cube-count board per level (the difficulty options of public/puzzles.js), read from the level table. */
export interface CubeDifficulty {
  readonly label: string;
  readonly size: number;
  readonly height: number;
  readonly min: number;
  readonly max: number;
}

export const DIFFICULTIES: Readonly<Record<GameLevel, CubeDifficulty>> = Object.freeze(
  Object.fromEntries(
    GAME_LEVEL_IDS.map((level) => {
      const { size, height, cubes } = levelValues('cube-count', level);
      const [min, max] = cubes as readonly [number, number];
      return [
        level,
        Object.freeze({
          label: LEVEL_LABELS[level],
          size: size as number,
          height: height as number,
          min,
          max,
        }),
      ];
    }),
  ) as Record<GameLevel, CubeDifficulty>,
);
