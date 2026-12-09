// 외로운 숫자 (GAMES-27): three to seven seats hold the cards 1 to 8, put two cards out face down, keep one of
// them and win a round with the lowest number nobody else kept. A site game built on the type of play of the
// season 2 day 1 prison match; the rules and the site rules it adds are in spec/ssot/GAMES.md (GAMES-27).

import { botDueAt, botLevel, levelTable, scheduleBots, type BotLevel } from '../bots.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import { range } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  cloneState,
  nextAfter,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';

// 2: the first step's screen submits a pair as a drag and a drop instead of a pick, and the pair keeps the order it
// was submitted in (left then right) instead of ascending (T311, T312).
export const ENGINE_VERSION = 2;

/** Seats a table holds (GAMES-27). */
export const MIN_SEATS = 3;
export const MAX_SEATS = 7;

/** Each hand holds the cards 1 to this number and is dealt again after every sixth round. */
export const CARD_COUNT = 8;
export const HAND_CYCLE = 6;

/** Every step, putting out two cards and keeping one, lasts this long; at time-out a legal choice is drawn. */
export const STEP_MS = 30_000;
/** How long a settled round stays on the table before the next one opens. */
export const RESULT_MS = 5_000;

/**
 * Survival rounds by seat count: after each round of `exits` the seat with the highest total leaves, and the
 * last three seats play through round `last` (GAMES-27).
 */
export const SURVIVAL_ROUNDS: Readonly<
  Record<3 | 4 | 5 | 6 | 7, { exits: readonly number[]; last: number }>
> = Object.freeze({
  7: Object.freeze({ exits: Object.freeze([3, 6, 9, 12]), last: 18 }),
  6: Object.freeze({ exits: Object.freeze([3, 6, 9]), last: 15 }),
  5: Object.freeze({ exits: Object.freeze([3, 6]), last: 12 }),
  4: Object.freeze({ exits: Object.freeze([3]), last: 9 }),
  3: Object.freeze({ exits: Object.freeze([] as number[]), last: 6 }),
});

export type LonePhase = 'out' | 'keep' | 'result' | 'finished';

export interface LoneSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  /** The cards the seat can put out now, ascending; the waiting card is not among them. */
  hand: number[];
  /** The card put out and not kept last round; it returns to the hand after this round. */
  waiting: number | null;
  /** The cards kept since the last hand reset; public. */
  used: number[];
  points: number;
  markers: number;
  /** The rounds this seat won, oldest first. */
  wins: number[];
  /** The two cards put out this round, left then right; hidden until every seat has put out. */
  out: [number, number] | null;
  /** The card kept this round; hidden until every seat has kept. */
  kept: number | null;
  /** The rank the seat left the table with. */
  rank?: number | undefined;
  /** A person who walked out; the seat plays on at random. */
  left?: boolean | undefined;
}

export interface LoneRound {
  round: number;
  /** The winning seat id, or null when every kept number was void. */
  winner: string | null;
  number: number | null;
  /** Kept numbers shared by two or more seats. */
  voided: number[];
  /** The seat that left the table after the round, if it was a survival round. */
  exited: string | null;
}

export interface LoneState {
  rng: RngState;
  botDifficulty?: BotLevel | undefined;
  botWait: number;
  botStart?: number;
  botAt?: number;
  phase: LonePhase;
  round: number;
  turn: number;
  seats: LoneSeat[];
  /** Seat ids in rank order: the seats that left the table, then the final seats once the match ends. */
  ranked: string[];
  dueAt?: number;
  last: LoneRound | null;
  log: string[];
  result?: LegacyResult;
}

export interface LoneOptions {
  botDifficulty?: BotLevel;
}

export type LoneView = Record<string, unknown>;

/** `putOut` puts two different cards from the hand face down; `keep` keeps one of those two. */
export type LoneAction =
  { type: 'putOut'; left: number; right: number } | { type: 'keep'; card: number };

// How a computer plays (GAMES-11): the temperature of its choices in points of expected score (infinite is a
// random legal choice) and whether it reads the two cards each rival put out before it keeps one. `normal` is
// tuned by T303 against GAMES-20 (spec/reports/261209-legcal.md).
export const LONE_LEVELS = levelTable<{ temperature: number; readsReveal: boolean }>({
  beginner: { temperature: Number.POSITIVE_INFINITY, readsReveal: false },
  easy: { temperature: 12, readsReveal: false },
  normal: { temperature: 1.2, readsReveal: false },
  hard: { temperature: 0.6, readsReveal: true },
  expert: { temperature: 0.3, readsReveal: true },
});

const botWait = levelTable({ beginner: 3800, easy: 2800, normal: 1800, hard: 1200, expert: 800 });

const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};

const fullHand = (): number[] => range(CARD_COUNT).map((index) => index + 1);
const isCard = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= CARD_COUNT;

const seatIndex = (game: LoneState, seat: LoneSeat) => game.seats.indexOf(seat);
const playing = (game: LoneState): LoneSeat[] =>
  game.seats.filter((seat) => seat.rank === undefined);
const format = (seat: LoneSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;

/** The survival table of this match's seat count. */
const tableOf = (game: LoneState) => SURVIVAL_ROUNDS[game.seats.length as 3 | 4 | 5 | 6 | 7];

// ── what a computer seat may see ─────────────────────────────────────────────────────────────────────────────

interface Rival {
  /** The cards of the cycle the rival has not kept yet, as the used cards show. */
  holds: ReadonlySet<number>;
  /** The size of the rival's hand, as the used cards show. */
  handSize: number;
  /** The two cards the rival put out, once revealed. */
  out: readonly [number, number] | null;
}

interface Sight {
  level: BotLevel;
  hand: readonly number[];
  rivals: readonly Rival[];
}

const handSizeFromUsed = (used: readonly number[]) =>
  Math.max(2, CARD_COUNT - used.length - (used.length > 0 ? 1 : 0));

/** Only the public cards and the seat's own hand and cards; never another seat's hand or kept card. */
function sightOf(game: LoneState, seat: LoneSeat, revealed: boolean): Sight {
  return {
    level: botLevel(seat, game.botDifficulty),
    hand: seat.hand,
    rivals: playing(game)
      .filter((other) => other !== seat)
      .map((other) => ({
        holds: new Set(fullHand().filter((card) => !other.used.includes(card))),
        handSize: handSizeFromUsed(other.used),
        out: revealed ? other.out : null,
      })),
  };
}

/** The chance that exactly one of the given keep chances happens. */
function exactlyOne(chances: readonly number[]): number {
  return chances.reduce(
    (sum, chance, index) =>
      sum +
      chance *
        chances.reduce((product, other, at) => (at === index ? product : product * (1 - other)), 1),
    0,
  );
}

/** The chance that keeping `card` wins, from the used cards alone: a rival keeps a card it holds 1 in its hand size. */
function winChanceFromUsed(card: number, rivals: readonly Rival[]): number {
  let chance = 1;
  for (let number = 1; number <= card; number += 1) {
    const chances = rivals
      .filter((rival) => rival.holds.has(number))
      .map((rival) => 1 / rival.handSize);
    chance *=
      number === card
        ? chances.reduce((product, each) => product * (1 - each), 1)
        : 1 - exactlyOne(chances);
  }
  return chance;
}

/** The chance that keeping `card` wins when each rival keeps one of its two revealed cards, either one as likely. */
function winChanceFromReveal(card: number, rivals: readonly Rival[]): number {
  const outs = rivals.map((rival) => rival.out ?? ([0, 0] as const));
  let wins = 0;
  for (let mask = 0; mask < 1 << outs.length; mask += 1) {
    const counts = new Map<number, number>();
    outs.forEach((out, index) => {
      const kept = mask & (1 << index) ? out[1] : out[0];
      counts.set(kept, (counts.get(kept) ?? 0) + 1);
    });
    const lowestUnique = [...counts].filter(([, count]) => count === 1).map(([number]) => number);
    if (!counts.has(card) && lowestUnique.every((number) => number > card)) wins += 1;
  }
  return wins / (1 << outs.length);
}

/** The expected score of keeping or putting out `card`: its points and its marker times the chance it wins. */
const valueOf = (card: number, sight: Sight, reveal: boolean): number =>
  (card + 1) *
  (reveal && sight.rivals.every((rival) => rival.out)
    ? winChanceFromReveal(card, sight.rivals)
    : winChanceFromUsed(card, sight.rivals));

/** One of the items, each as likely as its weight; the temperature spreads or narrows the choice. */
function drawByValue<T>(
  rng: RngState,
  items: readonly T[],
  value: (item: T) => number,
  temperature: number,
): T {
  if (!Number.isFinite(temperature)) return pick(rng, items);
  const best = Math.max(...items.map(value));
  const weights = items.map((item) => Math.exp((value(item) - best) / temperature));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let draw = (int(rng, 0, 999_999) / 1_000_000) * total;
  for (const [index, weight] of weights.entries()) {
    draw -= weight;
    if (draw < 0) return at(items, index);
  }
  return at(items, items.length - 1);
}

/** The two cards a computer puts out. */
function botPutOut(game: LoneState, seat: LoneSeat): [number, number] {
  const sight = sightOf(game, seat, false);
  const { temperature } = LONE_LEVELS[sight.level];
  const first = drawByValue(
    game.rng,
    sight.hand,
    (card) => valueOf(card, sight, false),
    temperature,
  );
  const rest = sight.hand.filter((card) => card !== first);
  const second = drawByValue(game.rng, rest, (card) => valueOf(card, sight, false), temperature);
  return [Math.min(first, second), Math.max(first, second)];
}

/** The card a computer keeps. Hard and expert read the cards every rival put out. */
function botKeep(game: LoneState, seat: LoneSeat): number {
  const sight = sightOf(game, seat, true);
  const { temperature, readsReveal } = LONE_LEVELS[sight.level];
  const out = seat.out ?? [0, 0];
  return drawByValue(game.rng, [...out], (card) => valueOf(card, sight, readsReveal), temperature);
}

// ── the match ────────────────────────────────────────────────────────────────────────────────────────────────

/** A seat's total for the survival rounds: points plus one point per marker. */
const totalOf = (seat: LoneSeat) => seat.points + seat.markers;

/** The seat that ranks highest among the given ones: the total, then more markers, then the later win, then a lot. */
function leader(game: LoneState, seats: readonly LoneSeat[]): LoneSeat {
  const key = (seat: LoneSeat) => [totalOf(seat), seat.markers, seat.wins.at(-1) ?? 0];
  const compare = (a: LoneSeat, b: LoneSeat) => {
    const [x, y] = [key(a), key(b)];
    for (const [index, value] of x.entries()) {
      const other = at(y, index);
      if (value !== other) return other - value;
    }
    return 0;
  };
  const ordered = [...seats].sort(compare);
  const best = at(ordered, 0);
  const tied = ordered.filter((seat) => compare(seat, best) === 0);
  return tied.length > 1 ? pick(game.rng, tied) : best;
}

function openStep(game: LoneState, phase: 'out' | 'keep', now: Millis): void {
  game.phase = phase;
  game.turn += 1;
  game.dueAt = now + STEP_MS;
  scheduleBots(game, now, game.botWait);
  // A person who walked out plays on at random, at once.
  for (const seat of playing(game)) if (seat.left) autoPlay(game, seat);
}

function newRound(game: LoneState, now: Millis): void {
  game.round += 1;
  if (game.round > 1 && (game.round - 1) % HAND_CYCLE === 0) {
    for (const seat of game.seats) {
      seat.hand = fullHand();
      seat.waiting = null;
      seat.used = [];
    }
  }
  for (const seat of game.seats) {
    seat.out = null;
    seat.kept = null;
  }
  openStep(game, 'out', now);
}

function settleFinal(game: LoneState): void {
  const rest = playing(game);
  while (rest.length) {
    const next = leader(game, rest);
    rest.splice(rest.indexOf(next), 1);
    next.rank = game.ranked.length + 1;
    game.ranked.push(next.id);
  }
  const count = game.seats.length;
  const byId = new Map(game.seats.map((seat) => [seat.id, seat]));
  game.result = {
    ranking: [...game.ranked],
    scores: Object.fromEntries(
      game.ranked.map((id, index) => [
        id,
        byId.get(id)?.left ? 0 : (count - 1 - index) / (count - 1),
      ]),
    ),
    messages: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left
          ? '경기 중 나감'
          : `${String(seat.rank)}위 · 점수 ${String(seat.points)} · 표식 ${String(seat.markers)}`,
      ]),
    ),
  };
  game.phase = 'finished';
  game.turn += 1;
  delete game.dueAt;
}

/** Judges the kept cards: duplicates are void, the lowest remaining number wins its points and a marker. */
function resolveRound(game: LoneState, now: Millis): void {
  const table = playing(game);
  const counts = new Map<number, number>();
  for (const seat of table) counts.set(seat.kept ?? 0, (counts.get(seat.kept ?? 0) ?? 0) + 1);
  const voided = [...counts]
    .filter(([, count]) => count > 1)
    .map(([number]) => number)
    .sort((a, b) => a - b);
  const lowest = Math.min(
    ...[...counts].filter(([, count]) => count === 1).map(([number]) => number),
  );
  const winner = Number.isFinite(lowest) ? table.find((seat) => seat.kept === lowest) : undefined;
  if (winner) {
    winner.points += lowest;
    winner.markers += 1;
    winner.wins.push(game.round);
  }
  // The kept card leaves; the other one waits out the next round, and the one that waited comes back.
  for (const seat of table) {
    const [first, second] = seat.out ?? [0, 0];
    const left = seat.kept === first ? second : first;
    seat.used.push(seat.kept ?? 0);
    seat.hand = seat.hand.filter((card) => card !== first && card !== second);
    if (seat.waiting !== null) seat.hand.push(seat.waiting);
    seat.hand.sort((a, b) => a - b);
    seat.waiting = left;
  }
  const rounds = tableOf(game);
  let exited: LoneSeat | null = null;
  if (rounds.exits.includes(game.round)) {
    exited = leader(game, table);
    exited.rank = game.ranked.length + 1;
    game.ranked.push(exited.id);
    for (const seat of table) if (seat !== exited) seat.points = 0;
  }
  game.last = {
    round: game.round,
    winner: winner?.id ?? null,
    number: winner ? lowest : null,
    voided,
    exited: exited?.id ?? null,
  };
  game.log.push(
    winner
      ? `${String(game.round)}라운드 · ${format(winner)} ${String(lowest)}으로 승리`
      : `${String(game.round)}라운드 · 모두 겹쳐 승자 없음`,
  );
  if (exited) game.log.push(`${format(exited)} ${String(exited.rank)}위로 탁자를 떠나요`);
  if (game.round >= rounds.last) {
    settleFinal(game);
    return;
  }
  game.phase = 'result';
  game.turn += 1;
  game.dueAt = now + RESULT_MS;
}

/** Moves on while every seat at the table has answered the step. */
function proceed(game: LoneState, now: Millis): void {
  if (game.phase === 'out' && playing(game).every((seat) => seat.out)) {
    openStep(game, 'keep', now);
  }
  if (game.phase === 'keep' && playing(game).every((seat) => seat.kept !== null)) {
    resolveRound(game, now);
  }
}

/** A random legal choice for the step the seat has not answered. */
function autoPlay(game: LoneState, seat: LoneSeat): void {
  if (game.phase === 'out' && !seat.out) {
    const [first, second] = shuffle(game.rng, seat.hand);
    seat.out = [Math.min(first ?? 0, second ?? 0), Math.max(first ?? 0, second ?? 0)];
  } else if (game.phase === 'keep' && seat.kept === null && seat.out) {
    seat.kept = pick(game.rng, seat.out);
  }
}

function play(game: LoneState, index: number, action: unknown, now: Millis): string | true {
  const seat = game.seats.find((candidate) => candidate.id === seatId(index));
  if (!seat || seat.rank !== undefined || game.result) return UNAVAILABLE;
  const move = action as Partial<LoneAction> | null;
  if (game.phase === 'out' && move?.type === 'putOut') {
    if (seat.out) return '이미 두 장을 냈어요.';
    const { left, right } = move;
    if (!isCard(left) || !isCard(right) || left === right)
      return '서로 다른 카드 두 장을 골라 주세요.';
    if (!seat.hand.includes(left) || !seat.hand.includes(right)) {
      return '손에 있는 카드만 낼 수 있어요. 기다리는 카드와 쓴 카드는 낼 수 없어요.';
    }
    // the left and right slots keep the order the seat chose them in (GAMES-27)
    seat.out = [left, right];
  } else if (game.phase === 'keep' && move?.type === 'keep') {
    if (seat.kept !== null) return '이미 한 장을 골랐어요.';
    const { card } = move;
    if (card === undefined || !seat.out?.includes(card))
      return '낸 두 장 가운데 한 장을 골라 주세요.';
    seat.kept = card;
  } else return UNAVAILABLE;
  proceed(game, now);
  return true;
}

function step(game: LoneState, now: Millis): void {
  if (game.phase === 'result') {
    if (game.dueAt !== undefined && now >= game.dueAt) newRound(game, now);
    return;
  }
  if (game.phase !== 'out' && game.phase !== 'keep') return;
  const late = game.dueAt !== undefined && now >= game.dueAt;
  const phase = game.phase;
  for (const seat of playing(game)) {
    const answered = phase === 'out' ? seat.out !== null : seat.kept !== null;
    if (answered) continue;
    const due = botDueAt(game, seat);
    if (late || (seat.bot && due !== undefined && now >= due)) {
      if (!late && seat.bot) {
        if (phase === 'out') seat.out = botPutOut(game, seat);
        else seat.kept = botKeep(game, seat);
      } else autoPlay(game, seat);
    }
  }
  proceed(game, now);
}

function depart(game: LoneState, index: number, now: Millis): void {
  const seat = game.seats.find((candidate) => candidate.id === seatId(index));
  if (!seat || game.result || seat.left) return;
  seat.left = true;
  if (seat.rank === undefined) {
    autoPlay(game, seat);
    proceed(game, now);
  }
}

function deadlineOf(game: LoneState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  const bots =
    game.phase === 'out' || game.phase === 'keep'
      ? playing(game).filter(
          (seat) => seat.bot && (game.phase === 'out' ? seat.out === null : seat.kept === null),
        )
      : [];
  return nextAfter(now, [game.dueAt, ...bots.map((seat) => botDueAt(game, seat))]);
}

const stepOf = (game: LoneState, now: Millis): Step<LoneState> => ({
  state: game,
  deadline: deadlineOf(game, now),
});

function create(
  options: LoneOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): LoneState {
  if (seats.length < MIN_SEATS || seats.length > MAX_SEATS) {
    throw new RangeError(`외로운 숫자 seats ${String(MIN_SEATS)} to ${String(MAX_SEATS)} players`);
  }
  const { botDifficulty } = options;
  const game: LoneState = {
    rng: createRng(seed),
    botDifficulty,
    botWait: botWait[botLevel(undefined, botDifficulty)],
    phase: 'out',
    round: 0,
    turn: 0,
    seats: seats.map(({ name, bot, botDifficulty: level }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: level,
      hand: fullHand(),
      waiting: null,
      used: [],
      points: 0,
      markers: 0,
      wins: [],
      out: null,
      kept: null,
    })),
    ranked: [],
    last: null,
    log: [],
  };
  newRound(game, now);
  proceed(game, now);
  return game;
}

// ── the view ─────────────────────────────────────────────────────────────────────────────────────────────────

const action = (label: string, type: string, data: Record<string, unknown> = {}) => ({
  label,
  action: { type, ...data },
});

/** The next survival round after this one, or the last round. */
const nextSurvival = (game: LoneState): number | null =>
  tableOf(game).exits.find((round) => round >= game.round) ?? null;

function seatStatus(game: LoneState, seat: LoneSeat): string {
  if (seat.rank !== undefined) return `${String(seat.rank)}위`;
  if (game.phase === 'out') return seat.out ? '냈어요' : '고르는 중';
  if (game.phase === 'keep') return seat.kept !== null ? '골랐어요' : '고르는 중';
  return '';
}

function view(game: LoneState, viewer: Viewer): LoneView {
  const me = viewer === 'spectator' ? undefined : game.seats[viewer];
  const showOut = game.phase !== 'out';
  const showKept = game.phase === 'result' || game.phase === 'finished';
  const mine = me && me.rank === undefined && !game.result ? me : undefined;
  const rounds = tableOf(game);
  const seats = game.seats.map((seat) => ({
    id: seat.id,
    name: format(seat),
    bot: seat.bot,
    points: seat.points,
    markers: seat.markers,
    total: totalOf(seat),
    used: seat.used,
    rank: seat.rank,
    left: seat.left,
    status: seatStatus(game, seat),
    // Only what every seat has seen: the put-out pair once all are in, the kept card once all have kept.
    out: showOut && seat.rank === undefined ? seat.out : undefined,
    kept: showKept ? seat.kept : undefined,
    me: seat === me,
  }));
  const groups: Record<string, unknown>[] = [];
  if (mine && game.phase === 'out' && !mine.out) {
    // The generic screen submits a pair as a drag that ends on a drop: the first card pressed is held as `left`
    // and the second card it is dropped on completes `putOut` with `right` (the same card only releases the hold).
    groups.push({
      label: '내 손패',
      style: 'lone-number-hand',
      keep: true,
      controls: mine.hand.map((card) => ({
        text: String(card),
        label: String(card),
        drag: { type: 'putOut', left: card },
        drop: { right: card },
      })),
    });
  } else if (mine && game.phase === 'keep' && mine.kept === null && mine.out) {
    groups.push({
      label: '남길 카드',
      style: 'lone-number-keep',
      keep: true,
      controls: mine.out.map((card) => ({
        text: String(card),
        ...action(String(card), 'keep', { card }),
      })),
    });
  }
  const title =
    game.phase === 'finished'
      ? '외로운 숫자 결과'
      : game.phase === 'result'
        ? `${String(game.round)}라운드 결과`
        : !mine
          ? game.phase === 'out'
            ? '카드 두 장을 내는 중'
            : '남길 카드를 고르는 중'
          : game.phase === 'out'
            ? mine.out
              ? '다른 사람을 기다리는 중'
              : '카드 두 장 내기'
            : mine.kept !== null
              ? '다른 사람을 기다리는 중'
              : '한 장 남기기';
  return {
    layout: 'lone-number',
    title,
    phase: game.phase,
    dueAt: game.phase === 'finished' ? undefined : game.dueAt,
    help:
      game.phase === 'out'
        ? '손패에서 카드 한 장을 누르고 다른 한 장을 누르면 두 장이 뒷면으로 나가요. 모두 내면 한꺼번에 공개돼요.'
        : game.phase === 'keep'
          ? '낸 두 장 가운데 한 장만 남기세요. 겹친 숫자는 무효이고, 남은 가장 낮은 숫자가 이겨요.'
          : '남긴 카드는 쓴 카드가 되고, 나머지 한 장은 한 라운드 쉬었다가 돌아와요.',
    groups,
    results: game.log.slice(-3),
    table: {
      round: game.round,
      rounds: rounds.last,
      survival: [...rounds.exits],
      nextSurvival: nextSurvival(game),
      seats,
      me: mine && {
        hand: mine.hand,
        waiting: mine.waiting,
        out: mine.out,
        kept: mine.kept,
        index: seatIndex(game, mine),
      },
      last: game.last,
      ranked: game.ranked,
    },
  };
}

const engine: GameEngine<LoneState, unknown, LoneView, LoneOptions> & {
  result(state: LoneState): ReturnType<typeof resultBySeat>;
} = {
  id: 'lone-number',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seat, action, now);
    if (outcome !== true) return { reason: outcome };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    step(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    depart(game, seat, now);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room. */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
