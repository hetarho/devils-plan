// Memory Poker and Secret Code reference players (GAMES-20): independent models of an average player who has learned
// the rules. Each decides only from the view of its own seat and acts only through the moves that view offers.
// Memory Poker reads the 16 card faces only while the view shows them (observation), then the three shared cards and
// its own legal controls; it never reads a hidden card or the opponent's markers. Secret Code reads the shown clue cards
// and the labelled public cards; it never reads the answer. Neither imports anything from the engines' bots; the poker
// hand order is written here from the public poker rules.
// Ported from games/calibration/reference-cards-memory.mjs.
//
// Model constants, fixed before the first baseline run and not changed to reach a target:
//
// Memory Poker, a bounded memory model (stage-neutral: Either Or's Poker stage can reuse createCardMemoryReference).
// Processing unit = one card position seen during the reveal.
// - Capacity: 7 positions held after the observation (about four recent ones plus three rehearsed), drawn at random
//   from the 16 shown positions.
// - It forms the best five-card hand from every pair of held positions plus the three shared cards, and places its two
//   markers on that pair. With 8% chance one of the two positions is misremembered: that marker lands on a random
//   position it does not hold (a guess).
// - It starts marking 3.5–7 s after the marking step opens and confirms right after its second marker.
// - Ladder mode vote: a random one of the shown modes. Naming an opponent: the last offered, the one just above it.
//
// Secret Code, a bounded clue-filtering solver. Processing unit = one candidate checked against one clue.
// - Reading the clue cards and the rack: 17 s.
// - It derives the lowest and highest numbers from the number sum, the inside-pair sum and the gap, then lists every
//   inside pair with the right sum between them: 2.2 s per candidate listed. (Without the inside-pair sum it lists the
//   pairs for every possible lowest number.)
// - It checks each candidate against the remaining shown clues in turn (odd count, colours, shapes, positional clues),
//   dropping it on the first clue it breaks: 1.1 s per clue checked.
// - With 10% chance it drops the fitting candidate and answers the first rejected one instead (or swaps one card).
// - The whole solving time is scaled by one seeded factor between 0.8 and 1.2. It buzzes when solved and says the four
//   letters in alphabetical order. A wrong answer locks it out of that problem, as the rules say.

import { required } from '../src/games/shared/required.ts';
import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource } from './random.ts';

const POKER_CAPACITY = 7;
const POKER_MISREMEMBER = 8; // percent per duel
const POKER_MARK_DELAY: readonly [number, number] = [3500, 7000]; // ms
const CODE_READING = 17000; // ms
const CODE_PER_CANDIDATE = 2200; // ms
const CODE_PER_CHECK = 1100; // ms
const CODE_ERROR = 10; // percent per problem
const CODE_PACE: readonly [number, number] = [80, 120]; // percent

type Move = Record<string, unknown> & { type?: string };

export interface CardCell {
  text?: string;
  detail?: string;
  tone?: string;
  symbol?: string;
  action?: Move;
  disabled?: boolean;
}

/** The part of a Memory Poker or Secret Code view the references read. */
export interface CardView {
  phase?: string;
  title?: string;
  entry?: { action: Move };
  groups?: { controls?: { action?: Move; disabled?: boolean }[] }[];
  boards?: { label?: string; cells: CardCell[] }[];
}

export const boardNamed = (view: CardView, label: string | RegExp) =>
  view.boards?.find((entry) =>
    typeof label === 'string' ? entry.label === label : label.test(entry.label ?? ''),
  );

/** Legal moves of the seat's own view: its controls and the board cells it may press (Memory Poker's marker positions). */
export const legalMoves = (view: CardView): Move[] =>
  [
    ...(view.groups ?? []).flatMap((entry) => entry.controls ?? []),
    ...(view.boards ?? []).flatMap((entry) => entry.cells),
  ]
    .filter(
      (entry): entry is { action: Move; disabled?: boolean } => !!entry.action && !entry.disabled,
    )
    .map((entry) => entry.action);

// Public poker rules: hand category, then the ranks that break a tie within it. No suit tiebreak.
interface Card {
  index: number;
  rank: number;
  suit: string | undefined;
}
const FACES: Record<string, number> = { A: 14, K: 13, Q: 12, J: 11 };
const printedValue = (text: string | undefined): number => FACES[text ?? ''] ?? Number(text);
const shownCards = (entry: { cells: CardCell[] } | undefined): Card[] | undefined =>
  entry?.cells.map(({ text, symbol }, index) => ({
    index,
    rank: printedValue(text),
    suit: symbol,
  }));

function fiveCardScore(hand: readonly Card[]): number {
  const values = hand.map((card) => card.rank).sort((a, b) => b - a);
  const distinct = [...new Set(values)];
  const flush = hand.every((card) => card.suit === hand[0]?.suit);
  const first = distinct[0] ?? 0;
  const top =
    distinct.length === 5 &&
    (first - (distinct[4] ?? 0) === 4 ? first : distinct.join() === '14,5,4,3,2' ? 5 : 0);
  const ofSize = (size: number): number[] =>
    distinct.filter((rank) => values.filter((value) => value === rank).length === size);
  const [singles = [], pairs = [], trips = [], quads = []] = [1, 2, 3, 4].map(ofSize);
  const order =
    flush && top
      ? [8, top]
      : quads.length
        ? [7, ...quads, ...singles]
        : trips.length && pairs.length
          ? [6, ...trips, ...pairs]
          : flush
            ? [5, ...values]
            : top
              ? [4, top]
              : trips.length
                ? [3, ...trips, ...singles]
                : pairs.length === 2
                  ? [2, ...pairs, ...singles]
                  : pairs.length
                    ? [1, ...pairs, ...singles]
                    : [0, ...values];
  return Array.from({ length: 6 }, (_, index) => order[index] ?? 0).reduce(
    (score, rank) => score * 15 + rank,
    0,
  );
}

export function createCardMemoryReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  let seen: string | undefined;
  let held: Card[] | undefined;
  let marks: number[] | undefined;
  let startAt = 0;
  let boardSize = 16;
  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const view = rawView as CardView;
      const observing =
        view.phase === 'observe' ||
        (view.phase === 'poker' && view.title?.includes('위치를 기억') === true);
      if (observing) {
        const faces = shownCards(boardNamed(view, /^\d+장 게임판$/));
        const key = faces?.map((card) => `${String(card.rank)}${card.suit ?? ''}`).join('|');
        if (faces && key !== seen) {
          seen = key;
          boardSize = faces.length;
          held = random.shuffle(faces).slice(0, POKER_CAPACITY);
          marks = undefined;
        }
        return null;
      }
      const legal = legalMoves(view);
      const modes = legal.filter((move) => move.type === 'mode');
      if (modes.length) return { at: now, move: random.pick(modes) };
      const names = legal.filter((move) => move.type === 'name');
      if (names.length) return { at: now, move: names.at(-1) };
      const shared = shownCards(boardNamed(view, '공유 카드'));
      if (!shared || !legal.length || !held) return null;
      const lock = legal.find((move) => move.type === 'lock');
      if (lock) return { at: now, move: lock };
      if (!marks) {
        let best: { score: number; pair: number[] } | undefined;
        held.forEach((first, index) =>
          held?.slice(index + 1).forEach((second) => {
            const score = fiveCardScore([...shared, first, second]);
            if (!best || score > best.score) best = { score, pair: [first.index, second.index] };
          }),
        );
        marks = best?.pair ?? [];
        if (random.int(1, 100) <= POKER_MISREMEMBER) {
          const unknown = Array.from({ length: boardSize }, (_, index) => index).filter(
            (index) => !(held ?? []).some((card) => card.index === index),
          );
          marks[random.int(0, 1)] = random.pick(unknown);
        }
        startAt = now + random.int(...POKER_MARK_DELAY);
      }
      if (startAt > now) return { at: startAt, move: null };
      return marks.length ? { at: now, move: { type: 'mark', index: marks.shift() } } : null;
    },
  };
}

const colourNames: Record<string, string> = {
  amber: '황동색',
  purple: '보라색',
  mint: '청록색',
  blue: '파란색',
  red: '붉은색',
};

interface RackCard {
  id: string;
  number: number;
  colour: string | undefined;
  shape: string | undefined;
}

function solveCode(view: CardView, random: ReturnType<typeof randomSource>) {
  const clues = boardNamed(view, '단서 카드')?.cells ?? [];
  const rack: RackCard[] = (boardNamed(view, '공개 카드')?.cells ?? []).map(
    ({ text, detail, tone, symbol }) => ({
      id: text ?? '',
      number: Number(detail),
      colour: colourNames[tone ?? ''],
      shape: symbol,
    }),
  );
  const byNumber = new Map(rack.map((card) => [card.number, card]));
  const clue = (label: string): number => Number(clues.find((cell) => cell.text === label)?.detail);
  const total = clue('번호 합');
  const gap = clue('가장 큰 번호와 가장 작은 번호의 차');
  const inside = clue('가운데 두 번호의 합');
  const checks: ((cards: RackCard[]) => boolean)[] = [
    (cards) => cards.filter((card) => card.number % 2).length === clue('홀수 카드 수'),
    (cards) => new Set(cards.map((card) => card.colour)).size === clue('서로 다른 색 수'),
    (cards) => new Set(cards.map((card) => card.shape)).size === clue('서로 다른 도형 수'),
  ];
  for (const { text, detail, symbol } of clues) {
    const positional = /^번호가 작은 순서 (\d)번째 (색|모양|번호)$/.exec(text ?? '');
    if (!positional) continue;
    const at = Number(positional[1]) - 1;
    checks.push((cards) =>
      positional[2] === '색'
        ? cards[at]?.colour === detail
        : positional[2] === '모양'
          ? cards[at]?.shape === symbol
          : cards[at]?.number === Number(detail),
    );
  }
  const lowest = Number.isFinite(inside) ? [(total - inside - gap) / 2] : [...byNumber.keys()];
  const candidates: RackCard[][] = [];
  for (const low of lowest) {
    const high = low + gap;
    if (!byNumber.has(low) || !byNumber.has(high)) continue;
    for (let second = low + 1; second < high; second += 1) {
      const third = total - low - second - high;
      if (third > second && third < high && byNumber.has(second) && byNumber.has(third)) {
        candidates.push(
          [low, second, third, high].map((number) => required(byNumber.get(number), 'rack card')),
        );
      }
    }
  }
  let checked = 0;
  const tried = random.shuffle(candidates).map((cards) => {
    let fits = true;
    for (const check of checks) {
      checked += 1;
      if (!check(cards)) {
        fits = false;
        break;
      }
    }
    return { cards, fits };
  });
  let answer = tried.find((row) => row.fits)?.cards;
  if (!answer) throw new Error('reference-cards-memory: the code solver found no candidate');
  if (random.int(1, 100) <= CODE_ERROR) {
    const other = tried.find((row) => !row.fits)?.cards;
    if (other) answer = other;
    else {
      const ids = new Set(answer.map((card) => card.id));
      answer = [...answer.slice(0, 3), random.pick(rack.filter((card) => !ids.has(card.id)))];
    }
  }
  return {
    value: answer
      .map((card) => card.id)
      .sort()
      .join(''),
    time: CODE_READING + CODE_PER_CANDIDATE * candidates.length + CODE_PER_CHECK * checked,
  };
}

export function createCodeReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  let problem: string | undefined;
  let answer: { value: string; at: number } | undefined;
  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const view = rawView as CardView;
      if (view.entry?.action.type === 'say' && answer) {
        return { at: now, move: { ...view.entry.action, value: answer.value } };
      }
      const buzz = legalMoves(view).find((move) => move.type === 'buzz');
      if (!buzz) return null;
      const key = `${(boardNamed(view, '단서 카드')?.cells ?? [])
        .map((cell) => `${cell.text ?? ''}${cell.detail ?? ''}`)
        .join('|')}#${(boardNamed(view, '공개 카드')?.cells ?? [])
        .map(
          (cell) => `${cell.text ?? ''}${cell.detail ?? ''}${cell.tone ?? ''}${cell.symbol ?? ''}`,
        )
        .join('|')}`;
      if (problem !== key) {
        problem = key;
        const solved = solveCode(view, random);
        answer = {
          value: solved.value,
          at: now + Math.round((solved.time * random.int(...CODE_PACE)) / 100),
        };
      }
      return { at: answer?.at ?? now, move: buzz };
    },
  };
}
