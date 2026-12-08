// Gradation and Equation Signal reference players (GAMES-20): scripted players that stand in for an average player who
// has learned the rules. Each decides only from the view of its own seat and acts only with the moves that view
// offers. It shares no code with the bots. It never sees the rival's hidden cups or sealed equation: only its own cups
// or equation, the colour of a rival cup on the table, the values revealed after each round and the signals of its own
// guesses. Neither game's outcome depends on when a seat acts inside its clock, so both act as soon as their view lets
// them. A seat finds itself by its name, which the calibration table gives it.
// Ported from games/calibration/reference-duels.mjs.
//
// Rules, fixed before the first baseline run and not changed to reach a target:
//
// Gradation. The tray sorts the cubes from small to large, so a cup's colour tells its rank, not its value: the darkest
// colour is the smallest or the largest cube, white the middle one.
// - Arranging (the add controls of `내 숫자 큐브`): it picks, in a seeded order, one tray of seven cubes that spends the
//   whole total of 30, adds its cubes one by one through the enabled add controls and presses `가림막 닫기`. With
//   chance 15% it instead presses enabled add controls at random until seven cubes are in, then closes.
// - Reading the rival ("the value most consistent with the reveals"): it lists every sorted tray of seven cubes, 0–9 at
//   most twice each, with a total of 30 or less, that agrees with the rival's values revealed in this duel's public cup
//   record at their colours (dark = rank 1 or 7, dark grey = rank 2 or 6, light grey = rank 3 or 5, white = rank 4)
//   and with the rival's cups left of each colour (`남은 컵 색`). Each tray counts once; a colour's two ranks split it.
//   Its guess for a face-down rival cup is the most likely value under that colour, ties to the larger value.
// - Following (a rival cup is on the table, `공개 대결 받침`): its large numbers face the cups the rival is most likely
//   to show high. It plays its smallest open cup above its guess; with none, its smallest open cup.
// - Leading (nothing on the table): it plays its open cup whose value is closest to the mean of its open cups, ties to
//   the smaller one.
// - With chance 15% a cup decision is a random open cup instead.
//
// Equation Signal (candidate elimination). Processing unit: one candidate drawn, or one candidate checked against one
// of its signal rows. Budget: 4000 units per guess.
// - Signals: its own rows (`<name>의 제시 수식과 색 신호`, rows without signals skipped). Green fixes a symbol to its cell,
//   yellow or red bans it there; green and yellow count a symbol at least that often, and a red caps it at the green
//   and yellow count of that row.
// - Drawing a candidate: it places "=" after the first two cells with at least one cell left for the result, fills the cells before it with an expression
//   (digit first and last, no two operators next to each other, no number with a leading 0) from the symbols each cell
//   still allows, operators with chance 30%, then writes the expression's value, a whole number of exactly the length
//   left, after the "=". A draw that breaks a cell's allowed symbols or gives no such value is a spent unit.
// - Guessing: it keeps every drawn candidate that agrees with all its rows (green and yellow worked out as the rules
//   card says) and was not guessed before, and guesses one of them at random. With none, it guesses the drawn candidate
//   that agreed with the most rows in order; with no candidate drawn, the allowed symbols of each cell in a seeded order.
// - Sealing: a candidate drawn without signals, its value checked as the rules card says, through the entry.

import type { Millis } from '../src/types.ts';
import type { Plan, Reference, ReferenceContext } from './harness.ts';
import { randomSource, type Random } from './random.ts';

const RANDOM_SHARE = 0.15;
const chance = (random: Random, probability: number): boolean =>
  random.int(1, 10000) <= Math.round(probability * 10000);
const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);
const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
};

type Move = Record<string, unknown> & { type?: string; value?: unknown; index?: number };
interface Control {
  action?: Move;
  disabled?: boolean;
}
interface Cell {
  text: string;
  detail?: string;
  tone?: string;
  action?: Move;
}
interface DuelView {
  phase?: string;
  boards?: { label?: string; columns?: number; cells: Cell[] }[];
  groups?: { controls?: Control[] }[];
  entry?: unknown;
}
const boardOf = (view: DuelView, prefix: string) =>
  (view.boards ?? []).find((entry) => entry.label?.startsWith(prefix));
const controlsOf = (view: DuelView): Control[] =>
  (view.groups ?? []).flatMap((entry) => entry.controls ?? []);

// ---------------------------------------------------------------- Gradation

const CUP_LIMIT = 30;
const TONES = ['dark', 'stone', 'muted', 'paper'];
// The tray ranks (0-based, small to large) that a colour can hold.
const ranksOf = (tone: number): number[] => (tone === 3 ? [3] : [tone, 6 - tone]);

let allTrays: number[][] | undefined;
function everyTray(): number[][] {
  if (allTrays) return allTrays;
  const trays: number[][] = [];
  const build = (tray: number[], from: number): void => {
    if (total(tray) > CUP_LIMIT) return;
    if (tray.length === 7) {
      trays.push(tray);
      return;
    }
    for (let value = from; value <= 9; value += 1) {
      if (tray.filter((cube) => cube === value).length < 2) build([...tray, value], value);
    }
  };
  build([], 0);
  allTrays = trays;
  return trays;
}

// Value distribution of the rival's face-down cup of colour `tone`.
function rivalGuess(
  reveals: readonly { tone: number; value: number }[],
  left: readonly (number | undefined)[],
  tone: number,
): number {
  const weights: number[] = Array<number>(10).fill(0);
  for (const tray of everyTray()) {
    const open = TONES.map((_, index) =>
      ranksOf(index).map((rank) => required(tray[rank], 'cube')),
    );
    const fits =
      reveals.every(({ tone: shade, value }) => {
        const values = required(open[shade], 'colour');
        const at = values.indexOf(value);
        if (at < 0) return false;
        values.splice(at, 1);
        return true;
      }) &&
      open.every((values, shade) => left[shade] === undefined || values.length === left[shade]);
    const own = open[tone];
    if (!fits || !own?.length) continue;
    for (const value of own) weights[value] = (weights[value] ?? 0) + 1 / own.length;
  }
  let best = 0;
  for (let value = 1; value <= 9; value += 1) {
    if ((weights[value] ?? 0) >= (weights[best] ?? 0)) best = value;
  }
  return best;
}

export function createGradationReference(
  _seat: number,
  seed: number,
  context: ReferenceContext,
): Reference {
  const id = context.name;
  const random = randomSource(seed);
  let plan: 'random' | number[] | null = null;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as DuelView;
      const controls = controlsOf(view);
      const adds = controls.filter(
        (control) => control.action?.type === 'add' && !control.disabled,
      );
      const lock = controls.find((control) => control.action?.type === 'lock');
      const tray = boardOf(view, '내 가림막');
      if (adds.length || lock) {
        const placed = (tray?.cells ?? [])
          .map((cell) => Number(cell.text))
          .filter((value) => Number.isInteger(value));
        if (!placed.length) {
          const full = everyTray().filter((entry) => total(entry) === CUP_LIMIT);
          plan = chance(random, RANDOM_SHARE) ? 'random' : random.pick(full);
        }
        if (placed.length === 7 && lock) return { at: now, move: lock.action };
        if (plan === 'random' || !plan) {
          return adds.length ? { at: now, move: random.pick(adds).action } : null;
        }
        const rest = [...plan];
        for (const value of placed) rest.splice(rest.indexOf(value), 1);
        const next = adds.find((control) => control.action?.value === rest[0]);
        return { at: now, move: (next ?? random.pick(adds)).action };
      }
      const cups = (tray?.cells ?? [])
        .filter((cell) => cell.action?.type === 'cup')
        .map((cell) => ({ index: required(cell.action?.index, 'cup'), value: Number(cell.text) }))
        .sort((a, b) => a.value - b.value || a.index - b.index);
      if (!cups.length) return null;
      if (chance(random, RANDOM_SHARE)) {
        return { at: now, move: { type: 'cup', index: random.pick(cups).index } };
      }
      const table = boardOf(view, '공개 대결 받침')?.cells ?? [];
      const shown = table.find(
        (cell) => cell.detail && cell.detail !== id && cell.tone !== 'empty',
      );
      if (!shown) {
        const mean = total(cups.map((cup) => cup.value)) / cups.length;
        const pick = cups.reduce((best, cup) =>
          Math.abs(cup.value - mean) < Math.abs(best.value - mean) ? cup : best,
        );
        return { at: now, move: { type: 'cup', index: pick.index } };
      }
      const rival = required(shown.detail, 'rival');
      const reveals = (boardOf(view, '공개 컵 기록')?.cells ?? [])
        .filter((cell) => cell.text.startsWith(`${rival} · `))
        .map((cell) => ({
          tone: TONES.indexOf(cell.tone ?? ''),
          value: Number(cell.text.slice(rival.length + 3)),
        }));
      const left: (number | undefined)[] = [];
      for (const cell of boardOf(view, '남은 컵 색')?.cells ?? []) {
        if (cell.detail === rival) {
          left[TONES.indexOf(cell.tone ?? '')] = Number.parseInt(
            cell.text.split(' ').at(-1) ?? '',
            10,
          );
        }
      }
      // The face-down cup on the table is already off the rival's count of cups left, but still unrevealed.
      const tone = TONES.indexOf(shown.tone ?? '');
      left[tone] = (left[tone] ?? 0) + 1;
      const guess = rivalGuess(reveals, left, tone);
      const pick = cups.find((cup) => cup.value > guess) ?? required(cups[0], 'cup');
      return { at: now, move: { type: 'cup', index: pick.index } };
    },
  };
}

// ---------------------------------------------------------------- Equation Signal

const SYMBOLS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '-', '*', '/', '^', '='];
const OPERATORS = ['+', '-', '*', '/', '^'];
const UNIT_BUDGET = 4000;
const OPERATOR_SHARE = 0.3;
const isDigit = (char: string): boolean => char >= '0' && char <= '9';
const plain = (text: string): string =>
  text.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-');

type Fraction = [number, number];

// Value of an expression as a fraction [top, bottom] with Numbers: ^ from the right, then × ÷, then + −.
function evaluate(expression: string): Fraction | null {
  const parts = expression.match(/\d+|[-+*/^]/g) ?? [];
  if (!parts.length || parts.join('') !== expression || parts.length % 2 === 0) return null;
  const values: Fraction[] = [];
  const ops: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (index % 2 === 0) {
      if (!/^\d+$/.test(part) || (part.length > 1 && part.startsWith('0'))) return null;
      values.push([Number(part), 1]);
    } else ops.push(part);
  }
  for (let index = ops.length - 1; index >= 0; index -= 1) {
    if (ops[index] !== '^') continue;
    const [base] = required(values[index], 'base');
    const [power] = required(values[index + 1], 'power');
    if (base === 0 && power === 0) return null;
    const value = base ** power;
    if (!Number.isSafeInteger(value) || value > 1e9) return null;
    values.splice(index, 2, [value, 1]);
    ops.splice(index, 1);
  }
  for (let index = 0; index < ops.length;) {
    const a = required(values[index], 'left');
    const b = required(values[index + 1], 'right');
    if (ops[index] === '*') values.splice(index, 2, [a[0] * b[0], a[1] * b[1]]);
    else if (ops[index] === '/') {
      if (!b[0]) return null;
      values.splice(index, 2, [a[0] * b[1], a[1] * b[0]]);
    } else {
      index += 1;
      continue;
    }
    ops.splice(index, 1);
  }
  const [top, bottom] = ops.reduce<Fraction>(
    ([n, d], op, index) => {
      const [n2, d2] = required(values[index + 1], 'term');
      return [op === '+' ? n * d2 + n2 * d : n * d2 - n2 * d, d * d2];
    },
    required(values[0], 'first'),
  );
  if (!Number.isSafeInteger(top) || !Number.isSafeInteger(bottom)) return null;
  return [top, bottom];
}

// The colours a guess earns against an answer, as the rules card says: green first, then yellow up to the count left.
function signalOf(answer: string, guess: string): string {
  const marks: string[] = Array<string>(guess.length).fill('red');
  const left = new Map<string, number>();
  for (let index = 0; index < answer.length; index += 1) {
    const symbol = required(answer[index], 'symbol');
    if (symbol === guess[index]) marks[index] = 'mint';
    else left.set(symbol, (left.get(symbol) ?? 0) + 1);
  }
  for (let index = 0; index < guess.length; index += 1) {
    const symbol = required(guess[index], 'symbol');
    if (marks[index] === 'mint' || !((left.get(symbol) ?? 0) > 0)) continue;
    marks[index] = 'amber';
    left.set(symbol, (left.get(symbol) ?? 0) - 1);
  }
  return marks.join();
}

interface Row {
  guess: string;
  marks: string[];
}

function constraintsOf(rows: readonly Row[], length: number): string[][] {
  const fixed: (string | null)[] = Array<string | null>(length).fill(null);
  const banned = Array.from({ length }, () => new Set<string>());
  const cap = new Map<string, number>();
  for (const { guess, marks } of rows) {
    const live = new Map<string, number>();
    for (let index = 0; index < length; index += 1) {
      const symbol = required(guess[index], 'symbol');
      if (marks[index] === 'mint') fixed[index] = symbol;
      else required(banned[index], 'ban').add(symbol);
      if (marks[index] !== 'red') live.set(symbol, (live.get(symbol) ?? 0) + 1);
    }
    for (let index = 0; index < length; index += 1) {
      const symbol = required(guess[index], 'symbol');
      if (marks[index] === 'red') cap.set(symbol, live.get(symbol) ?? 0);
    }
  }
  return Array.from({ length }, (_, index) => {
    const own = fixed[index];
    return own
      ? [own]
      : SYMBOLS.filter((char) => !required(banned[index], 'ban').has(char) && cap.get(char) !== 0);
  });
}

// One drawn candidate, or null when the draw breaks the allowed symbols.
function draw(random: Random, allowed: readonly (readonly string[])[]): string | null {
  const spots: number[] = [];
  for (let at = 2; at <= allowed.length - 2; at += 1) {
    if (required(allowed[at], 'cell').includes('=')) spots.push(at);
  }
  if (!spots.length) return null;
  const at = random.pick(spots);
  let text = '';
  for (let index = 0; index < at; index += 1) {
    const previous = text.at(-1) ?? '';
    const options = required(allowed[index], 'cell').filter((char) => {
      if (char === '=') return false;
      if (OPERATORS.includes(char)) return index > 0 && index < at - 1 && isDigit(previous);
      // A digit right after a lone leading 0 would make a number with a leading 0.
      return !(previous === '0' && (text.length === 1 || !isDigit(text.at(-2) ?? '')));
    });
    if (!options.length) return null;
    const ops = options.filter((char) => OPERATORS.includes(char));
    const digits = options.filter(isDigit);
    const pool = ops.length && (!digits.length || chance(random, OPERATOR_SHARE)) ? ops : digits;
    if (!pool.length) return null;
    text += random.pick(pool);
  }
  const value = evaluate(text);
  if (!value || value[1] === 0 || value[0] % value[1] !== 0) return null;
  const whole = value[0] / value[1];
  if (whole < 0 || !Number.isSafeInteger(whole)) return null;
  const right = String(whole);
  if (right.length !== allowed.length - at - 1) return null;
  const candidate = `${text}=${right}`;
  return Array.from(candidate).every((char, index) =>
    required(allowed[index], 'cell').includes(char),
  )
    ? candidate
    : null;
}

function ownRows(view: DuelView, name: string, length: number): Row[] {
  const cells = boardOf(view, `${name}의 제시 수식과 색 신호`)?.cells ?? [];
  const rows: Row[] = [];
  for (let start = 0; start + length <= cells.length; start += length) {
    const row = cells.slice(start, start + length);
    if (row.some((cell) => !['mint', 'amber', 'red'].includes(cell.tone ?? ''))) continue;
    rows.push({
      guess: row.map((cell) => plain(cell.text)).join(''),
      marks: row.map((cell) => cell.tone ?? ''),
    });
  }
  return rows;
}

export function createEquationReference(
  _seat: number,
  seed: number,
  context: ReferenceContext,
): Reference {
  const id = context.name;
  const random = randomSource(seed);
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as DuelView;
      if (!view.entry || !['seal', 'signals'].includes(view.phase ?? '')) return null;
      const length = required(boardOf(view, '내 조립 슬롯')?.columns, 'equation slots');
      if (view.phase === 'seal') {
        const fullyAllowed = Array.from({ length }, () => SYMBOLS);
        for (;;) {
          const value = draw(random, fullyAllowed);
          if (value) return { at: now, move: { type: 'lock', value } };
        }
      }
      const rows = ownRows(view, id, length);
      const tried = new Set(rows.map((row) => row.guess));
      const allowed = constraintsOf(rows, length);
      const fits: string[] = [];
      let best: string | null = null;
      let bestScore = -1;
      for (let units = 0; units < UNIT_BUDGET;) {
        units += 1;
        const candidate = draw(random, allowed);
        if (!candidate || tried.has(candidate)) continue;
        let agreed = 0;
        for (const row of rows) {
          units += 1;
          if (signalOf(candidate, row.guess) !== row.marks.join()) break;
          agreed += 1;
        }
        if (agreed === rows.length) fits.push(candidate);
        else if (agreed > bestScore) [best, bestScore] = [candidate, agreed];
      }
      const value = fits.length
        ? random.pick(fits)
        : (best ??
          allowed.map((options) => random.pick(options.length ? options : SYMBOLS)).join(''));
      return { at: now, move: { type: 'lock', value } };
    },
  };
}
