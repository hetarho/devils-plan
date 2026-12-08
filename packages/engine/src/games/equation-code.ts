// Equation Code (수식 신호등, GAMES-16): each seat seals a true nine-cell equation, then guesses the next seat's one
// from positional colour signals until a row is all green. Ported from the equation half of
// games/matches/private-duels.mjs (ARCH-13). State is plain data, the RNG state included. The pool of equations a
// bot or an absent seat seals is the same for every match, so it is computed once and not kept in the state.

import { atLeast, atMost, botDueAt, botLevel, levelTable } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  botDelay,
  control,
  engineGame,
  group,
  seatFor,
  step,
  validIndex,
  type Control,
  depart,
  settle,
  type RankedGame,
  type RankedSeat,
} from './shared/private.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 3;

// Broadcast values: nine cells at step 5 (five to nine by step, read from the level table), 5 minutes to seal and 5
// minutes for every guess.
const SYMBOLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '-', '*', '/', '^', '='];
const SEAL_TIME = 5 * 60000;
const GUESS_TIME = 5 * 60000;
const REMATCH_PAUSE = 6000;
const digit = (char: string | undefined): boolean =>
  char !== undefined && char >= '0' && char <= '9';
const print = (value: string): string =>
  value.replaceAll('*', '×').replaceAll('/', '÷').replaceAll('-', '−');
const standard = (value: unknown): string =>
  typeof value === 'string'
    ? value
        .normalize('NFKC')
        .replaceAll('×', '*')
        .replaceAll('÷', '/')
        .replaceAll('−', '-')
        .replace(/[xX]/g, '*')
        .replace(/\s+/g, '')
    : '';

export type EquationSeat = RankedSeat;

export interface EquationLine {
  id: string;
  round: number;
  /** Missing when the seat let the time run out. */
  guess?: string | undefined;
  marks?: string[] | undefined;
}

export interface EquationState extends RankedGame {
  seats: EquationSeat[];
  /** The number of cells. */
  length: number;
  drafts: Record<string, string>;
  /** Each seat's sealed equation. */
  hidden: Record<string, string>;
  /** Each seat's guess for the current turn. */
  pending: Record<string, string>;
  history: EquationLine[];
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface EquationAction {
  type: string;
  token?: unknown;
  index?: unknown;
  value?: unknown;
}

export interface EquationOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
}

export type ViewCell = Record<string, unknown>;
export interface ViewBoard {
  label: string;
  columns: number;
  cells: ViewCell[];
  style?: string | undefined;
  keep?: boolean;
}

export interface EquationView {
  title: string;
  phase: string;
  dueAt?: number | undefined;
  help: string;
  boards: ViewBoard[];
  groups: { label: string; controls: Control[]; style?: string }[];
  entry?: Record<string, unknown> | undefined;
}

const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
// A board the decision in front of the player rests on: the table never puts it away.
const keep = (surface: ViewBoard, on = true): ViewBoard =>
  on ? { ...surface, keep: true } : surface;

const chance = (game: EquationState, odds: number): boolean =>
  drawInt(game.rng, 1, 1000) <= odds * 1000;

/** The value of an expression with powers first from the right, then × ÷, then + −; NaN when it is not one. */
function compute(raw: string): number {
  const atoms = raw.match(/\d+|[+*/^-]/g) ?? [];
  if (atoms.join('') !== raw || !atoms.length || atoms.length % 2 === 0) return NaN;
  const numbers = atoms.filter((_, index) => index % 2 === 0);
  if (numbers.some((value) => !/^\d+$/.test(value) || (value.length > 1 && value.startsWith('0'))))
    return NaN;
  const values = numbers.map(Number);
  const ops = atoms.filter((_, index) => index % 2);
  if (ops.some((op) => !'+-*/^'.includes(op))) return NaN;
  const at = (i: number): number => values[i] ?? NaN;
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    if (ops[i] !== '^') continue;
    const next = at(i) ** at(i + 1);
    if (!Number.isFinite(next) || next > 1e12) return NaN;
    values.splice(i, 2, next);
    ops.splice(i, 1);
  }
  for (let i = 0; i < ops.length;) {
    const op = ops[i];
    if (op === '*' || op === '/') {
      const next = op === '*' ? at(i) * at(i + 1) : at(i) / at(i + 1);
      if (!Number.isFinite(next)) return NaN;
      values.splice(i, 2, next);
      ops.splice(i, 1);
    } else i += 1;
  }
  return ops.reduce((value, op, i) => (op === '+' ? value + at(i + 1) : value - at(i + 1)), at(0));
}

type Fraction = [bigint, bigint];

// Exact value of one side as a fraction: powers first from the right, then × ÷, then + −.
function exact(raw: string): Fraction | null {
  const atoms = raw.match(/\d+|[+*/^-]/g) ?? [];
  if (
    atoms.join('') !== raw ||
    atoms.length % 2 === 0 ||
    atoms.some((atom, index) => digit(atom[0]) === Boolean(index % 2))
  ) {
    return null;
  }
  const values = atoms.filter((_, index) => index % 2 === 0).map(BigInt);
  const ops = atoms.filter((_, index) => index % 2);
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    if (ops[i] !== '^') continue;
    const base = values[i] ?? 0n;
    const power = values[i + 1] ?? 0n;
    if (
      (base === 0n && power === 0n) ||
      (base > 1n && power * BigInt(base.toString(2).length) > 100000n)
    ) {
      return null;
    }
    values.splice(i, 2, base > 1n ? base ** power : power !== 0n ? base : 1n);
    ops.splice(i, 1);
  }
  const terms = values.map((value): Fraction => [value, 1n]);
  for (let i = 0; i < ops.length;) {
    const a = required(terms[i], 'term');
    const b = required(terms[i + 1], 'term');
    if (ops[i] === '*') terms.splice(i, 2, [a[0] * b[0], a[1] * b[1]]);
    else if (ops[i] !== '/') {
      i += 1;
      continue;
    } else if (b[0] === 0n) return null;
    else terms.splice(i, 2, [a[0] * b[1], a[1] * b[0]]);
    ops.splice(i, 1);
  }
  return ops.reduce<Fraction>(
    ([top, bottom], op, i) => {
      const [n, d] = required(terms[i + 1], 'term');
      return [op === '+' ? top * d + n * bottom : top * d - n * bottom, bottom * d];
    },
    required(terms[0], 'term'),
  );
}

// Why a string cannot be sealed as an answer; undefined when it follows every rule on the card.
function equationError(value: string, length: number): string | undefined {
  if (value.length !== length || Array.from(value).some((char) => !SYMBOLS.includes(char))) {
    return `숫자와 기호로 ${String(length)}칸을 정확히 채워 주세요.`;
  }
  if (!value.includes('=')) return '등호가 하나 이상 있어야 해요.';
  if (/(^|[^0-9])[^0-9]|[^0-9]$/.test(value)) {
    return '기호는 맨 앞이나 맨 뒤에 올 수 없고, 기호끼리 이웃할 수 없어요.';
  }
  if (/(^|[^0-9])0[0-9]/.test(value)) return '0으로 시작하는 두 자리 이상의 수가 들어 있어요.';
  const [first, ...rest] = value.split('=').map(exact);
  if (!first || rest.includes(null)) {
    return '계산할 수 없는 식이에요. 0으로 나누기, 0의 0제곱, 너무 큰 거듭제곱은 쓸 수 없어요.';
  }
  if (rest.some((side) => side && side[0] * first[1] !== first[0] * side[1])) {
    return '등식이 성립하지 않아요. 등호로 나눈 식을 계산했을 때 모두 같은 값이어야 해요.';
  }
  return undefined;
}

const validEquation = (value: string, length: number): boolean => !equationError(value, length);
const freeGuess = (value: string, length: number): boolean =>
  value.length === length && Array.from(value).every((char) => SYMBOLS.includes(char));

/** Green for the right symbol in the right cell, amber for one elsewhere, red for none or one too many. */
function codeFeedback(secret: string, guess: string): string[] {
  const marks = Array.from({ length: guess.length }, () => 'red');
  const counts = new Map<string, number>();
  for (let i = 0; i < secret.length; i += 1) {
    const char = secret.charAt(i);
    if (char === guess[i]) marks[i] = 'mint';
    else counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  for (let i = 0; i < guess.length; i += 1) {
    const char = guess.charAt(i);
    const count = counts.get(char) ?? 0;
    if (marks[i] !== 'mint' && count > 0) {
      marks[i] = 'amber';
      counts.set(char, count - 1);
    }
  }
  return marks;
}

// Original answers a bot or an absent seat can seal: sums, products, quotients and powers that fill the cells.
const equationPool = new Map<number, string[]>();
export function equations(length: number): string[] {
  const cached = equationPool.get(length);
  if (cached) return cached;
  const pool = new Set<string>();
  const add = (raw: string): void => {
    const total = compute(raw);
    if (Number.isInteger(total) && total >= 0 && validEquation(`${raw}=${String(total)}`, length))
      pool.add(`${raw}=${String(total)}`);
  };
  for (let a = 1; a <= 32; a += 1)
    for (let b = 1; b <= 18; b += 1)
      for (const op of ['+', '-', '*', '/']) {
        add(`${String(a)}${op}${String(b)}`);
        for (const c of [1, 2, 3, 4, 5]) add(`${String(a)}${op}${String(b)}+${String(c)}`);
      }
  for (let a = 2; a <= 9; a += 1)
    for (let b = 0; b <= 5; b += 1)
      for (let c = 1; c <= 60; c += 1)
        for (const op of ['+', '-', '*']) {
          add(`${String(a)}^${String(b)}${op}${String(c)}`);
          add(`${String(c)}${op}${String(a)}^${String(b)}`);
        }
  const result = [...pool];
  equationPool.set(length, result);
  return result;
}

function eqStart(game: EquationState, now: Millis): void {
  game.drafts = Object.fromEntries(game.seats.map((player) => [player.id, '']));
  game.hidden = {};
  game.history = [];
  game.round = 1;
  step(game, 'seal', now, SEAL_TIME, botDelay(game));
}

function eqNext(game: EquationState, now: Millis): void {
  game.pending = {};
  game.drafts = Object.fromEntries(game.seats.map((player) => [player.id, '']));
  step(game, 'signals', now, GUESS_TIME, botDelay(game));
}

function eqOutcome(game: EquationState, now: Millis): void {
  const seats = game.seats.filter((seat) => !seat.left);
  const finished: string[] = [];
  for (const [index, seat] of seats.entries()) {
    // A seat that let the time run out gets no colours for this turn.
    const guess = game.pending[seat.id];
    const target = required(seats[(index + 1) % seats.length], 'next seat').id;
    const marks =
      guess === undefined
        ? undefined
        : codeFeedback(required(game.hidden[target], 'sealed equation'), guess);
    game.history.push({ id: seat.id, round: game.round, guess, marks });
    if (marks?.every((mark) => mark === 'mint')) finished.push(seat.id);
  }
  const [only] = finished;
  if (only !== undefined && finished.length === 1) {
    settle(
      game,
      [only, ...seats.map((seat) => seat.id).filter((id) => id !== only)],
      (id) => Number(id === only),
      { [only]: `${String(game.round)}번째 제시에서 상대 수식을 맞혔어요.` },
    );
  } else if (finished.length) {
    step(game, 'rematch', now, REMATCH_PAUSE);
  } else {
    game.round += 1;
    eqNext(game, now);
  }
}

// Depth-first search for a string that would have produced every colour row seen so far.
function hunt(
  game: EquationState,
  clues: readonly EquationLine[],
  taken: ReadonlySet<string>,
  budget: number,
  loose: boolean,
): string | undefined {
  const size = game.length;
  const fixed = Array.from({ length: size }, () => '');
  const banned = range(size).map(() => new Set<string>());
  const floor = new Map<string, number>();
  const cap = new Map<string, number>();
  for (const { guess = '', marks = [] } of clues) {
    const live = new Map<string, number>();
    for (const [i, char] of Array.from(guess).entries()) {
      if (marks[i] === 'mint') fixed[i] = char;
      else banned[i]?.add(char);
      if (marks[i] !== 'red') live.set(char, (live.get(char) ?? 0) + 1);
    }
    for (const [i, char] of Array.from(guess).entries()) {
      floor.set(char, Math.max(floor.get(char) ?? 0, live.get(char) ?? 0));
      if (marks[i] === 'red') cap.set(char, live.get(char) ?? 0);
    }
  }
  const order = range(size).map((i) =>
    fixed[i]
      ? [fixed[i]]
      : shuffle(game.rng, SYMBOLS).filter((char) => !banned[i]?.has(char) && cap.get(char) !== 0),
  );
  const text: string[] = [];
  const used = new Map<string, number>();
  let nodes = 0;
  const holds = (value: string): boolean => {
    const [first, ...rest] = value.split('=').map(compute);
    return (
      first !== undefined &&
      Number.isFinite(first) &&
      rest.every((side) => Math.abs(side - first) < 1e-9) &&
      validEquation(value, size)
    );
  };
  const walk = (i: number, owed: number, equals: boolean): string | undefined => {
    if (i === size) {
      const value = text.join('');
      return !taken.has(value) && (loose || holds(value)) ? value : undefined;
    }
    for (const char of order[i] ?? []) {
      if ((nodes += 1) > budget) return undefined;
      const count = used.get(char) ?? 0;
      const due = owed - Number(count < (floor.get(char) ?? 0));
      if (count >= (cap.get(char) ?? size) || due > size - i - 1) continue;
      if (!loose) {
        const before = text[i - 1];
        if (
          digit(char)
            ? before === '0' && !digit(text[i - 2] ?? '+')
            : !i || i === size - 1 || !digit(before)
        ) {
          continue;
        }
        if (i === size - 2 && !equals && char !== '=') continue;
      }
      text.push(char);
      used.set(char, count + 1);
      const found = walk(i + 1, due, equals || char === '=');
      text.pop();
      used.set(char, count);
      if (found) return found;
    }
    return undefined;
  };
  return walk(0, sum([...floor.values()]), false);
}

// Consistent equations a bot searches for before it settles for a loose one; easy and beginner never reach this search.
const HUNT_TRIES = levelTable({ beginner: 3, easy: 3, normal: 3, hard: 6, expert: 9 });

// Share of normal bots' first guesses that are a free-form row of different symbols instead of an equation from the
// pool, and share of their second guesses that test the symbols the first left out, as hard does (normal calibrated,
// GAMES-20, T223).
const NORMAL_OPEN_ROW = 1;
const NORMAL_SECOND_ROW = 0.45;

// Hard and expert bots open with two free-form rows that test all sixteen symbols, normal sometimes with one; after
// that bots offer only consistent equations. Easy ignores its latest signals and beginner its latest two.
function eqBotGuess(game: EquationState, seat: EquationSeat): string {
  const skill = botLevel(seat, game.botDifficulty);
  const pool = equations(game.length);
  const lines = game.history.filter((line) => line.id === seat.id && line.marks);
  const taken = new Set(lines.map((line) => line.guess ?? ''));
  if (atMost(skill, 'easy')) {
    const clues = lines.slice(0, skill === 'beginner' ? -2 : -1);
    const fits = pool.filter(
      (value) =>
        !taken.has(value) &&
        clues.every(
          (line) => codeFeedback(value, line.guess ?? '').join() === (line.marks ?? []).join(),
        ),
    );
    return fits.length
      ? pick(game.rng, fits)
      : (hunt(game, clues, taken, 20000, true) ?? pick(game.rng, pool));
  }
  if (skill === 'normal' && !lines.length && !chance(game, NORMAL_OPEN_ROW))
    return pick(game.rng, pool);
  if (!lines.length) return shuffle(game.rng, SYMBOLS).slice(0, game.length).join('');
  const [opening] = lines;
  if (
    lines.length === 1 &&
    opening &&
    (atLeast(skill, 'hard') || (skill === 'normal' && chance(game, NORMAL_SECOND_ROW)))
  ) {
    const first = opening.guess ?? '';
    const marks = opening.marks ?? [];
    const found = Array.from(first).filter((_, index) => marks[index] !== 'red');
    // The second row tests the symbols the first left out; when the cells outnumber them, it repeats a found symbol or two.
    const fresh = SYMBOLS.filter((char) => !first.includes(char));
    const extra = shuffle(game.rng, found.length > 1 ? found : Array.from(first)).slice(
      0,
      Math.max(0, game.length - fresh.length),
    );
    for (let tries = 0; tries < 40; tries += 1) {
      const row = shuffle(game.rng, [...fresh, ...extra]).slice(0, game.length);
      if (tries === 39 || row.every((char, index) => char !== first[index])) return row.join('');
    }
  }
  for (let tries = 0; tries < HUNT_TRIES[skill]; tries += 1) {
    const value = hunt(game, lines, taken, 40000, false);
    if (value) return value;
  }
  return hunt(game, lines, taken, 40000, true) ?? pick(game.rng, pool);
}

function equationTarget(game: EquationState): Record<string, string> | undefined {
  if (game.phase === 'seal') return game.hidden;
  if (game.phase === 'signals') return game.pending;
  return undefined;
}

function canDraftEquation(game: EquationState, id: string | undefined): boolean {
  const target = equationTarget(game);
  return Boolean(target && id !== undefined && seatFor(game, id) && !Object.hasOwn(target, id));
}

function create(
  options: EquationOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): EquationState {
  const { cells } = levelValues('equation-code', options.difficulty ?? 'normal') as {
    cells: number;
  };
  const base = engineGame(
    {
      players: infos.map((info, index) => ({
        id: seatId(index),
        name: info.name,
        bot: info.bot,
        botDifficulty: info.botDifficulty,
      })),
      seed,
      difficulty: options.difficulty,
      botDifficulty: options.botDifficulty,
      rounds: options.rounds,
    },
    true,
  );
  const game: EquationState = {
    seats: base.seats,
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    limit: base.limit,
    phase: base.phase,
    round: base.round,
    turn: base.turn,
    length: cells,
    drafts: {},
    hidden: {},
    pending: {},
    history: [],
  };
  eqStart(game, now);
  return game;
}

function view(game: EquationState, id: string | undefined): EquationView {
  const seated = id !== undefined && Boolean(seatFor(game, id));
  const sealed = game.phase === 'seal';
  const over = game.phase === 'finished';
  const canDraft = canDraftEquation(game, id);
  const draft = (id === undefined ? undefined : game.drafts[id]) ?? '';
  const mySeal = id === undefined ? undefined : game.hidden[id];
  const size = String(game.length);
  const rows = (owner: string): ViewCell[] =>
    game.history
      .filter((line) => line.id === owner)
      .flatMap((line) =>
        line.marks && line.guess !== undefined
          ? Array.from(print(line.guess)).map((text, index): ViewCell => ({
              text,
              tone: line.marks?.[index],
            }))
          : range(game.length).map((index): ViewCell =>
              index ? { tone: 'muted' } : { text: '–', detail: '미제출', tone: 'muted' },
            ),
      );
  const order = [...game.seats].sort((a, b) => Number(b.id === id) - Number(a.id === id));
  return {
    title: sealed
      ? `${size}칸짜리 참인 수식을 만들어 봉인하세요`
      : game.phase === 'signals'
        ? `${String(game.round)}번째 제시 · 색 신호를 읽고 상대 수식에 도전하세요`
        : game.phase === 'rematch'
          ? '동시 정답 · 새 수식으로 재경기'
          : '수식 신호등 결과',
    phase: game.phase,
    dueAt: game.dueAt,
    help: sealed
      ? `숫자와 + − × ÷ ^ = 로 ${size}칸을 채워요. 등호가 하나 이상 있고 식이 성립해야 해요. 기호끼리 이웃하거나 0으로 시작하는 수는 쓸 수 없어요. ` +
        '계산은 ^, × ÷, + − 순서예요.'
      : `제시하는 ${size}칸은 성립하지 않는 식이어도 괜찮아요. 초록은 자리까지 일치, 노랑은 다른 자리에 있음, ` +
        `빨강은 없거나 정답에 든 개수보다 많이 쓴 뒤쪽 칸이에요. 시간 안에 내지 못하면 그 차례는 신호가 없어요. ${size}칸이 모두 초록이면 이겨요.`,
    boards: [
      board(
        '참가자 보드',
        2,
        game.seats.map((seat) => ({
          text: seat.name,
          detail: seat.left
            ? '자리 비움'
            : sealed
              ? game.hidden[seat.id]
                ? '봉인 완료'
                : '배치 중'
              : game.phase === 'signals'
                ? Object.hasOwn(game.pending, seat.id)
                  ? '뒤집어서 배치 완료'
                  : '추리 중'
                : '',
        })),
      ),
      // The guess is made from the signals already given and my own sealed equation, so both stay on the table.
      ...(seated && mySeal && !over
        ? [
            keep(
              board(
                '내 봉인 수식',
                game.length,
                Array.from(print(mySeal)).map((text) => ({ text, tone: 'blue' })),
                'eq-line',
              ),
              canDraft && !sealed,
            ),
          ]
        : []),
      ...(canDraft
        ? [
            keep(
              board(
                '내 조립 슬롯',
                game.length,
                range(game.length).map((index) => {
                  const token = draft[index];
                  return {
                    text: token ? print(token) : '',
                    tone: 'paper',
                    ...(token && { action: { type: 'erase', index } }),
                  };
                }),
                'eq-line',
              ),
            ),
          ]
        : []),
      ...order
        .filter((seat) => game.history.some((line) => line.id === seat.id))
        .map((seat) =>
          keep(
            board(`${seat.name}의 제시 수식과 색 신호`, game.length, rows(seat.id), 'eq-line'),
            canDraft && !sealed,
          ),
        ),
      ...(over
        ? game.seats.flatMap((seat) => {
            const answer = game.hidden[seat.id];
            return answer
              ? [
                  board(
                    `${seat.name}의 정답 수식`,
                    game.length,
                    Array.from(print(answer)).map((text) => ({ text, tone: 'blue' })),
                  ),
                ]
              : [];
          })
        : []),
    ],
    groups: canDraft
      ? [
          {
            ...group(
              '숫자와 연산 타일',
              SYMBOLS.map((token) => control(print(token), { type: 'tile', token }, 'blue')),
            ),
            style: 'eq-tiles',
          },
          ...(draft.length === game.length
            ? [
                group('조립한 수식', [
                  control(sealed ? '수식 봉인' : '추측 뒤집어 놓기', { type: 'lock' }, 'gold'),
                ]),
              ]
            : []),
        ]
      : [],
    entry: canDraft
      ? {
          label: sealed ? '봉인할 수식' : '상대 수식 추측',
          type: 'text',
          action: { type: 'lock' },
          field: 'value',
          submitLabel: sealed ? '입력한 수식 봉인' : '입력한 추측 뒤집어 놓기',
          maxLength: game.length + 4,
        }
      : undefined,
  };
}

/** true when accepted, a reason when refused with one, false for the room's generic refusal. */
function act(
  game: EquationState,
  id: string,
  move: EquationAction | undefined,
  now: Millis,
): true | string | false {
  const target = equationTarget(game);
  if (!move || !target || !canDraftEquation(game, id)) {
    return '이미 제출했거나 수식을 입력할 수 있는 단계가 끝났어요.';
  }
  const sealed = game.phase === 'seal';
  const draft = game.drafts[id] ?? '';
  if (
    move.type === 'tile' &&
    typeof move.token === 'string' &&
    SYMBOLS.includes(move.token) &&
    draft.length < game.length
  ) {
    game.drafts[id] = draft + move.token;
    return true;
  }
  if (move.type === 'erase' && validIndex(move.index, draft.length)) {
    game.drafts[id] = draft.slice(0, move.index) + draft.slice(move.index + 1);
    return true;
  }
  if (move.type !== 'lock') return false;
  const expression = standard(move.value ?? draft);
  // An answer must follow the card; a guess only has to fill the cells with the sixteen symbols.
  const note = sealed
    ? equationError(expression, game.length)
    : freeGuess(expression, game.length)
      ? undefined
      : `숫자와 기호로 ${String(game.length)}칸을 정확히 채워 주세요.`;
  if (note) return note;
  target[id] = expression;
  if (game.seats.every((seat) => (seat.left ?? false) || Object.hasOwn(target, seat.id))) {
    if (sealed) eqNext(game, now);
    else eqOutcome(game, now);
  }
  return true;
}

function advance(game: EquationState, now: Millis): void {
  if (game.phase === 'rematch' && now >= (game.dueAt ?? Infinity)) {
    eqStart(game, now);
    return;
  }
  const sealed = game.phase === 'seal';
  if (!sealed && game.phase !== 'signals') return;
  const turn = game.turn;
  const target = sealed ? game.hidden : game.pending;
  for (const seat of game.seats) {
    const at = (seat.bot ? botDueAt(game, seat) : game.dueAt) ?? Infinity;
    if (
      game.turn !== turn ||
      seat.left ||
      Object.hasOwn(target, seat.id) ||
      (!seat.bot && !sealed) ||
      now < at
    ) {
      continue;
    }
    act(
      game,
      seat.id,
      {
        type: 'lock',
        value: sealed ? pick(game.rng, equations(game.length)) : eqBotGuess(game, seat),
      },
      at,
    );
  }
  if (!sealed && game.turn === turn && now >= (game.dueAt ?? Infinity))
    eqOutcome(game, required(game.dueAt, 'due'));
}

function leave(game: EquationState, id: string): void {
  if (!depart(game, id)) return;
  settle(
    game,
    game.seats.filter((other) => !other.left).map((other) => other.id),
    () => 1,
  );
}

/** When `advance` must run next: the phase's deadline or a computer seat's sealing or guess. */
function stepOf(game: EquationState, now: Millis): Step<EquationState> {
  const target = equationTarget(game);
  if (game.phase === 'finished') return { state: game, deadline: null };
  const wakes = target
    ? game.seats
        .filter((seat) => seat.bot && !seat.left && !Object.hasOwn(target, seat.id))
        .map((seat) => botDueAt(game, seat))
    : [];
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface EquationRoomResult {
  scores: number[];
  messages: (string | null)[];
}

const engine: GameEngine<EquationState, EquationAction, EquationView, EquationOptions> & {
  result(state: EquationState): EquationRoomResult | null;
} = {
  id: 'equation-code',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now), now),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = act(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    advance(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leave(game, seatId(seat));
    return stepOf(game, now);
  },
  view: (state, viewer: Viewer) => view(state, viewer === 'spectator' ? undefined : seatId(viewer)),
  /** The room's result by seat index: one for the seat that read its rival's equation first. */
  result: (state) => resultBySeat(state.result, state.seats.filter((seat) => !seat.house).length),
};

export default engine;
