// Piggy Bank (돼지 저금통, GAMES-1, GAMES-16): banks of black and white coins are passed under a spoken count; a
// receiver answers, the others doubt or trust, and three reset requests let a seat dare to name every coin.
// Ported from games/matches/private-info.mjs (ARCH-13). State is plain data, the RNG state included: a bot's
// memory of each bank is a record keyed by bank id, and the reset votes, the answers heard and the declined dares
// are lists of seat ids, not Maps or Sets. The 5-second table notices expire against `now`, the time of the last
// call, because a view takes no clock.

import { botDueAt, botLevel, levelTable } from '../bots.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  botDelay,
  engineGame,
  seatName,
  step,
  type PrivateGame,
  type PrivateSeat,
} from './shared/private.ts';
import { required } from './shared/required.ts';
import type { ViewBoard, ViewCell } from './shared/private.ts';

export const ENGINE_VERSION = 1;

const COIN = ['검정', '흰색'];
// Broadcast values: finish check at 5 points, 20 s answer, 10 s doubt window, first place takes 3 pieces.
const TARGET = 5;
const CLAIM_TIME = 20000;
const DOUBT_TIME = 10000;
const PRIZE = 3;
// Broadcast value: one pass puts at most five coins into the bank.
const COIN_LIMIT = 5;
// The rule card gives no limit for these steps; the site caps them so an idle seat cannot stall the table.
const DEPOSIT_TIME = 45000;
const DARE_TIME = 15000;
const RECITE_TIME = 90000;
// GAMES-16: a pass's added counts and each recited count are announced to the table for five seconds of server time.
const NOTICE_TIME = 5000;
// Bot memory: odds that hearing a deposit blurs one remembered bank, that the bot notices the blur, and that it bluffs
// anyway. Expert slips at half the hard rate, so an all-bot table still scores: points only come from mistakes.
// Beginner sits half a step below easy; a full step left all-beginner tables failing challenges until no seat could
// reach the target.
const SLIP = levelTable({ beginner: 0.27, easy: 0.22, normal: 0.21, hard: 0.06, expert: 0.03 });
const AWARE = levelTable({ beginner: 0.74, easy: 0.8, normal: 0.92, hard: 1, expert: 1 });
const GAMBLE = levelTable({ beginner: 0.13, easy: 0.1, normal: 0.04, hard: 0, expert: 0 });
// Deposits in play before a bot that lost count starts pressing the reset button.
const WEARY = levelTable({ beginner: 3, easy: 4, normal: 6, hard: 9, expert: 12 });

export interface Bank {
  id: number;
  /** Black and white coins inside. */
  coins: number[];
  /** How many times it has been passed. */
  load: number;
}

/** What a computer seat remembers of one bank. */
interface Memory {
  coins: number[];
  hazy: boolean;
}

export interface CoinSeat extends PrivateSeat {
  /** The bank in the lower slot, which the seat fills and passes. */
  lower: number | null;
  upper: number | null;
  /** A computer seat's memory of each bank in play, keyed by bank id. */
  mind: Record<string, Memory>;
  /** The order of leaving (1 = first to leave). */
  leftAt?: number;
  /** The turn at which the seat last weighed asking for a reset. */
  mulled?: number;
}

/** The counts added by a pass, announced to the table. */
interface Said {
  from: string;
  to: string;
  bank: number;
  added: number[];
  at: number;
}

/** A count recited during a dare, announced to the table. */
interface Spoken {
  bank: number;
  color: number;
  value: number;
  at: number;
}

/** The latest opening: a doubted bank, or the banks shown for a dare. */
interface Opened {
  success: boolean;
  bank?: number;
  coins?: number[];
  doubter?: string;
  target?: string;
  color?: number;
  claim?: number | null;
  darer?: string;
  banks?: { id: number; coins: number[] }[];
}

export interface CoinResult {
  scores: Record<string, number>;
  messages: Record<string, string>;
  ranking: string[];
  pieces?: Record<string, number>;
}

export interface CoinTraceState extends PrivateGame {
  seats: CoinSeat[];
  result?: CoinResult;
  /** The time of the last call; the table notices are fresh against it. */
  now: number;
  order: string[];
  lead: string;
  active: string | null;
  /** The colour asked next: 0 black, 1 white. */
  color: number;
  /** The seats asking for a reset. */
  votes: string[];
  departures: number;
  banks: Bank[];
  nextBank: number;
  /** The black and white coins the active seat has put in so far. */
  deposits: number[];
  passed: number | null;
  messenger: string | null;
  claim: number | null;
  said: Said | null;
  spoken: Spoken | null;
  darer: string | null;
  /** The seats that already decided on the open answer. */
  heard: string[];
  daring: string[];
  declined: string[];
  recital: number[];
  opened?: Opened;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface CoinTraceAction {
  type: string;
  index?: unknown;
  delta?: unknown;
  to?: unknown;
  value?: unknown;
}

export interface CoinTraceOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
}

export interface CoinTraceView {
  layout: string;
  title: string;
  phase: string;
  dueAt?: number | undefined;
  help: string;
  boards: (ViewBoard & { role?: string })[];
  groups: ViewGroup[];
  entry?: Record<string, unknown> | undefined;
  results?: string[];
}

interface ViewGroup {
  label: string;
  controls: Record<string, unknown>[];
  style?: string;
}

const control = (
  label: string,
  action?: unknown,
  tone?: unknown,
  detail?: unknown,
): Record<string, unknown> => ({ label, action, tone, detail });
const group = (label: string, controls: Record<string, unknown>[]): ViewGroup => ({
  label,
  controls,
});
const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
const numberEntry = (
  label: string,
  action: unknown,
  submitLabel: string,
  min: number,
  max: number,
): Record<string, unknown> => ({
  label,
  type: 'number',
  action,
  field: 'value',
  submitLabel,
  min,
  max,
});

const seatFor = (game: CoinTraceState, id: string | null | undefined): CoinSeat | undefined =>
  game.seats.find((seat) => seat.id === id && !seat.left);
const present = (game: CoinTraceState): CoinSeat[] => game.seats.filter((seat) => !seat.left);
const bots = (game: CoinTraceState): CoinSeat[] => present(game).filter((seat) => seat.bot);
const bankFind = (game: CoinTraceState, id: number | null): Bank =>
  required(
    game.banks.find((bank) => bank.id === id),
    'bank',
  );
const inPlay = (game: CoinTraceState): Bank[] => [...game.banks].sort((a, b) => a.id - b.id);
const resetNeed = (game: CoinTraceState): number => Math.max(1, present(game).length - 1);
const running = (game: CoinTraceState): boolean =>
  ['deposit', 'claim', 'challenge'].includes(game.phase);
const chance = (game: CoinTraceState, odds: number): boolean =>
  drawInt(game.rng, 1, 1000) <= odds * 1000;
const level = (game: CoinTraceState, seat: CoinSeat) => botLevel(seat, game.botDifficulty);
const hazy = (seat: CoinSeat): number =>
  Object.values(seat.mind).filter((memory) => memory.hazy).length;
const count = (coins: readonly number[], index: number): number => coins[index] ?? 0;
const memoryOf = (seat: CoinSeat, bank: number | null): Memory =>
  required(seat.mind[String(bank)], 'memory');
const dueOf = (game: CoinTraceState, seat: CoinSeat): number => botDueAt(game, seat) ?? Infinity;

function bankNew(game: CoinTraceState): number {
  const bank: Bank = { id: game.nextBank, coins: [1, 1], load: 0 };
  game.nextBank += 1;
  game.banks.push(bank);
  for (const seat of bots(game)) seat.mind[String(bank.id)] = { coins: [1, 1], hazy: false };
  return bank.id;
}

// Rule steps 3–4: from the lead player in draw order everyone takes the next number, the lead also gets the last one
// on top.
function bankDeal(game: CoinTraceState, now: Millis): void {
  const order = game.order
    .map((id) => seatFor(game, id))
    .filter((seat): seat is CoinSeat => seat !== undefined);
  const first = Math.max(
    0,
    order.findIndex((seat) => seat.id === game.lead),
  );
  game.banks = [];
  game.nextBank = 1;
  for (const seat of bots(game)) seat.mind = {};
  for (const seat of [...order.slice(first), ...order.slice(0, first)]) {
    seat.lower = bankNew(game);
    seat.upper = null;
  }
  const lead = required(order[first], 'lead seat');
  lead.upper = bankNew(game);
  game.lead = lead.id;
  game.active = lead.id;
  game.passed = null;
  game.messenger = null;
  game.claim = null;
  game.said = null;
  game.spoken = null;
  game.darer = null;
  game.votes = [];
  game.deposits = [0, 0];
  step(game, 'deposit', now, DEPOSIT_TIME, botDelay(game));
}

function bankEnd(game: CoinTraceState, scored: boolean): void {
  const seats = game.seats.filter((seat) => !seat.house);
  const stay = seats.filter((seat) => !seat.left).sort((a, b) => b.points - a.points);
  const gone = seats.filter((seat) => seat.left).sort((a, b) => (b.leftAt ?? 0) - (a.leftAt ?? 0));
  const top = stay[0]?.points ?? 0;
  const bottom = stay.at(-1)?.points ?? 0;
  const leaders = stay.filter((seat) => seat.points === top);
  game.phase = 'finished';
  game.turn += 1;
  delete game.dueAt;
  game.said = null;
  game.spoken = null;
  game.result = {
    scores: Object.fromEntries(
      seats.map((seat) => [
        seat.id,
        seat.left ? 0 : top === bottom ? 1 : (seat.points - bottom) / (top - bottom),
      ]),
    ),
    messages: Object.fromEntries(
      seats.map((seat) => [
        seat.id,
        seat.left ? '자리를 비워 최하위예요.' : `최종 ${String(seat.points)}점`,
      ]),
    ),
    ranking: [...stay, ...gone].map((seat) => seat.id),
    ...(scored && {
      pieces: Object.fromEntries(
        leaders.map((seat) => [seat.id, Math.floor(PRIZE / leaders.length)]),
      ),
    }),
  };
}

// Rule 13: once somebody holds 5 points the table ends only when exactly one player is last.
function bankSettled(game: CoinTraceState): boolean {
  const points = present(game).map((seat) => seat.points);
  const low = Math.min(...points);
  if (Math.max(...points) < TARGET || points.filter((value) => value === low).length !== 1) {
    return false;
  }
  bankEnd(game, true);
  return true;
}

// A bot adds what it hears, but now and then one remembered count drifts by a coin; it only sometimes notices.
function botHears(
  game: CoinTraceState,
  seat: CoinSeat,
  bank: Bank,
  added: readonly number[],
): void {
  const heard = memoryOf(seat, bank.id);
  heard.coins = heard.coins.map((value, index) => value + (added[index] ?? 0));
  if (!chance(game, SLIP[level(game, seat)])) return;
  const blurred = memoryOf(
    seat,
    pick(
      game.rng,
      game.banks.filter((item) => item.load),
    ).id,
  );
  const tint = drawInt(game.rng, 0, 1);
  blurred.coins[tint] =
    count(blurred.coins, tint) +
    (count(blurred.coins, tint) > 1 && drawInt(game.rng, 0, 1) ? -1 : 1);
  if (chance(game, AWARE[level(game, seat)])) blurred.hazy = true;
}

function bankPass(
  game: CoinTraceState,
  sender: CoinSeat,
  recipient: CoinSeat,
  now: Millis,
): boolean {
  const added = game.deposits;
  const quantity = count(added, 0) + count(added, 1);
  if (quantity < 1 || quantity > COIN_LIMIT || sender.id === recipient.id) return false;
  const bank = bankFind(game, sender.lower);
  bank.coins = bank.coins.map((value, index) => value + count(added, index));
  bank.load += 1;
  for (const seat of bots(game)) botHears(game, seat, bank, added);
  sender.lower = sender.upper;
  sender.upper = null;
  recipient.upper = bank.id;
  game.passed = bank.id;
  game.messenger = recipient.id;
  game.said = { from: sender.id, to: recipient.id, bank: bank.id, added: [...added], at: now };
  game.deposits = [0, 0];
  game.claim = null;
  game.round += 1;
  step(game, 'claim', now, CLAIM_TIME, botDelay(game));
  return true;
}

function bankClaim(game: CoinTraceState, value: number | null, now: Millis): void {
  game.claim = value;
  game.heard = [];
  step(game, 'challenge', now, DOUBT_TIME, botDelay(game));
}

function bankJudge(game: CoinTraceState, now: Millis, doubter?: CoinSeat): void {
  const recipient = required(seatFor(game, game.messenger), 'recipient');
  const bank = bankFind(game, game.passed);
  let next = recipient;
  if (doubter) {
    const success = game.claim !== count(bank.coins, game.color);
    next = success ? recipient : doubter;
    next.points -= 1;
    if (success) doubter.points += 1;
    game.opened = {
      bank: bank.id,
      coins: [...bank.coins],
      doubter: doubter.id,
      target: recipient.id,
      color: game.color,
      claim: game.claim,
      success,
    };
    game.banks = game.banks.filter((item) => item !== bank);
    game.said = null;
    for (const seat of bots(game)) {
      seat.mind = Object.fromEntries(
        Object.entries(seat.mind).filter(([key]) => key !== String(bank.id)),
      );
    }
    recipient.upper = null;
    next.upper = bankNew(game);
    game.lead = next.id;
  }
  game.active = next.id;
  game.passed = null;
  game.messenger = null;
  game.claim = null;
  game.color = 1 - game.color;
  if (!bankSettled(game)) step(game, 'deposit', now, DEPOSIT_TIME, botDelay(game));
}

// Rule 12: the third request fixes the reset, but whoever did not press may first dare to name every coin.
function bankHold(game: CoinTraceState, now: Millis): void {
  game.said = null;
  game.daring = present(game)
    .filter((seat) => !game.votes.includes(seat.id))
    .map((seat) => seat.id);
  game.declined = [];
  if (game.daring.length) step(game, 'reset', now, DARE_TIME, botDelay(game));
  else bankDeal(game, now);
}

function bankDare(game: CoinTraceState, seat: CoinSeat, now: Millis): void {
  game.darer = seat.id;
  game.recital = [];
  game.spoken = null;
  step(game, 'recite', now, RECITE_TIME, botDelay(game));
}

function bankDared(game: CoinTraceState, now: Millis): void {
  const darer = required(seatFor(game, game.darer), 'darer');
  const truth = inPlay(game).flatMap((bank) => bank.coins);
  const success =
    game.recital.length === truth.length &&
    truth.every((value, index) => value === game.recital[index]);
  darer.points += success ? 3 : -2;
  game.spoken = null;
  game.opened = {
    darer: darer.id,
    success,
    banks: inPlay(game).map(({ id, coins }) => ({ id, coins: [...coins] })),
  };
  if (!bankSettled(game)) bankDeal(game, now);
}

// A bot that knows its memory slipped asks for a reset once enough coins are in play to have confused the others too.
function botVotes(game: CoinTraceState, now: Millis): boolean {
  const burden = game.banks.reduce((total, bank) => total + bank.load, 0);
  for (const seat of bots(game)) {
    if (game.votes.includes(seat.id) || seat.mulled === game.turn || now < dueOf(game, seat)) {
      continue;
    }
    seat.mulled = game.turn;
    if (hazy(seat) && burden >= WEARY[level(game, seat)] && drawInt(game.rng, 0, 1) === 1) {
      act(game, seat.id, { type: 'vote' }, now);
    }
    if (game.phase !== 'deposit') return true;
  }
  return false;
}

function create(
  options: CoinTraceOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): CoinTraceState {
  const base = engineGame(
    {
      players: infos.map((info, index) => ({
        id: seatId(index),
        name: info.name,
        bot: info.bot,
        botDifficulty: info.botDifficulty,
      })),
      seed,
      difficulty: options.difficulty ?? 'normal',
      botDifficulty: options.botDifficulty,
      rounds: options.rounds,
    },
    true,
  );
  const game: CoinTraceState = {
    seats: base.seats.map((seat) => ({ ...seat, lower: null, upper: null, mind: {} })),
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    limit: base.limit,
    phase: base.phase,
    round: base.round,
    turn: base.turn,
    now,
    order: [],
    lead: '',
    active: null,
    color: 0,
    votes: [],
    departures: 0,
    banks: [],
    nextBank: 1,
    deposits: [0, 0],
    passed: null,
    messenger: null,
    claim: null,
    said: null,
    spoken: null,
    darer: null,
    heard: [],
    daring: [],
    declined: [],
    recital: [],
  };
  game.order = shuffle(
    game.rng,
    game.seats.map((seat) => seat.id),
  );
  game.lead = required(game.order[0], 'first seat');
  bankDeal(game, now);
  return game;
}

function view(game: CoinTraceState, id: string | undefined): CoinTraceView {
  const own = seatFor(game, id);
  const { phase, opened, now } = game;
  const seats = game.order
    .map((seat) => seatFor(game, seat))
    .filter((seat): seat is CoinSeat => seat !== undefined);
  const acting = own !== undefined && phase === 'deposit' && game.active === id;
  const answering = own !== undefined && phase === 'claim' && game.messenger === id;
  const reciting = own !== undefined && phase === 'recite' && game.darer === id;
  const quantity = count(game.deposits, 0) + count(game.deposits, 1);
  const turn =
    phase === 'deposit'
      ? game.active
      : phase === 'claim'
        ? game.messenger
        : phase === 'recite'
          ? game.darer
          : null;
  const colorName = COIN[game.color] ?? '';
  const spoken = game.claim === null ? '대답 없음' : `${colorName} ${String(game.claim)}개`;
  // Announcements live for NOTICE_TIME of server time.
  const fresh = <T extends { at: number }>(notice: T | null): T | null =>
    notice && now < notice.at + NOTICE_TIME ? notice : null;
  const said = fresh(game.said);
  const recited = phase === 'recite' ? fresh(game.spoken) : null;
  const spot = phase === 'recite' ? game.recital.length : 0;
  const asked = phase === 'recite' ? inPlay(game)[spot >> 1] : undefined;
  const name = (seat: string | null): string => seatName(game, seat ?? '');
  const slot = (bank: number | null, place: string): ViewCell =>
    bank
      ? {
          text: `${String(bank)}번`,
          detail: bank === asked?.id ? `${place} · 질문 중` : place,
          tone: bank === game.passed ? 'red' : 'amber',
          role: bank === asked?.id ? 'asked' : 'bank',
        }
      : { detail: place, tone: 'empty', role: 'bank' };
  const points = (value: number): string => `${value < 0 ? '−' : ''}${String(Math.abs(value))}점`;
  const seatCell = (seat: CoinSeat): ViewCell => {
    const marks = [points(seat.points), seat.id === game.lead ? '선' : null]
      .filter(Boolean)
      .join(' · ');
    const voted = game.votes.includes(seat.id);
    // F63: once a coin is in, a rival's seat is where I pass the bank. Otherwise its mark line shows a reset request.
    const pass = acting && quantity > 0 && seat.id !== id;
    return {
      text: seat.name,
      tone: seat.id === turn ? 'gold' : 'blue',
      detail: marks,
      role: 'seat',
      // T107: the lead's seat carries its brass token beside the 선 that stays in its mark line.
      ...(seat.id === game.lead && { lead: true }),
      ...(pass
        ? {
            action: { type: 'pass', to: seat.id },
            badge: '건네기',
            ariaLabel: `${seat.name}에게 건네기`,
          }
        : voted && { badge: '리셋 신청', ariaLabel: `${seat.name} · ${marks} · 리셋 신청` }),
    };
  };
  const blank = (role: string): ViewCell => ({ tone: 'empty', role });
  // A name inside an outcome line is cut so the points it moved stay on the line; the accessible name keeps it whole.
  const short = (seat: string | null | undefined): string => {
    const letters = Array.from(name(seat ?? null));
    return letters.length > 7 ? `${letters.slice(0, 6).join('')}…` : letters.join('');
  };
  const outcome = (cut: (seat: string | undefined) => string): string => {
    const moved: [string | undefined, string][] = opened?.success
      ? [
          [opened.target, '−1'],
          [opened.doubter, '+1'],
        ]
      : [[opened?.doubter, '−1']];
    return `의심 ${opened?.success ? '성공' : '실패'} · ${moved.map(([seat, change]) => `${cut(seat)} ${change}`).join(' · ')}`;
  };
  const dared = `도전 ${opened?.success ? '성공 +3' : '실패 −2'}`;
  // One kept row under the table: what was announced or is being asked, the answer on the table and the latest opening.
  const heard: ViewCell = said
    ? {
        text: `검정 ${String(count(said.added, 0))} · 흰색 ${String(count(said.added, 1))}`,
        role: 'said',
        tone: 'paper',
        detail: `${name(said.from)} → ${name(said.to)} · ${String(said.bank)}번`,
      }
    : asked
      ? {
          text: `${String(asked.id)}번 ${COIN[spot & 1] ?? ''}`,
          detail: `질문 ${String(spot + 1)}/${String(game.banks.length * 2)}`,
          role: 'said',
          tone: 'paper',
        }
      : blank('said');
  const answer: ViewCell =
    phase === 'challenge'
      ? {
          text: spoken,
          detail: `${name(game.messenger)} · ${String(game.passed)}번`,
          role: 'answer',
          tone: 'red',
        }
      : recited
        ? {
            text: `${String(recited.value)}개`,
            detail: `${name(game.darer)} · ${String(recited.bank)}번 ${COIN[recited.color] ?? ''}`,
            role: 'answer',
            tone: 'red',
          }
        : blank('answer');
  // F65: the opening names its outcome and the points the rules moved; a dare's result is read in the display face.
  const bankCoins = (coins: readonly number[] | undefined): string =>
    `검정 ${String(count(coins ?? [], 0))} · 흰색 ${String(count(coins ?? [], 1))}`;
  const latest: ViewCell = opened?.bank
    ? {
        text: `${String(opened.bank)}번 · ${bankCoins(opened.coins)}`,
        role: 'opened',
        tone: 'ivory',
        detail: outcome(short),
        ariaLabel: `${String(opened.bank)}번 개봉 · ${bankCoins(opened.coins)} · ${name(opened.target ?? null)} ${opened.claim === null ? '대답 없음' : `${COIN[opened.color ?? 0] ?? ''} ${String(opened.claim)}개`} · ${outcome((seat) => name(seat ?? null))}`,
      }
    : opened?.darer
      ? {
          text: `${short(opened.darer)} ${dared}`,
          role: 'opened',
          tone: 'ivory',
          appearance: 'bank-dare',
          detail: '리셋 전 저금통 공개',
          ariaLabel: `${name(opened.darer)} ${dared} · 리셋 전 저금통 공개`,
        }
      : blank('opened');
  // F66: how the game ends, read from the same constant the end check uses. No seat's standing against it is computed.
  const goal: ViewCell = {
    text: `누군가 ${String(TARGET)}점에 도달하고 단독 최하위가 정해지면 끝`,
    role: 'goal',
  };
  const groups: ViewGroup[] = [];
  if (acting) {
    // F64: each colour's count is its own cell between its minus and plus coins, the total against the limit sits
    // between the colours, and at the limit the plus coins say the bank is full.
    const full = quantity >= COIN_LIMIT;
    const counter = (
      label: string,
      detail: string,
      ariaLabel: string,
      tone?: string,
    ): Record<string, unknown> => ({
      label,
      detail,
      ariaLabel,
      appearance: 'bank-count',
      ...(tone ? { tone } : {}),
    });
    const colour = (color: string, index: number): Record<string, unknown>[] => [
      {
        ...control('−', { type: 'coin', index, delta: -1 }, index ? 'gold' : 'ink'),
        ariaLabel: `${color} 하나 빼기`,
      },
      counter(
        String(count(game.deposits, index)),
        color,
        `${color} ${String(count(game.deposits, index))}개`,
      ),
      {
        ...control(full ? '가득' : '+', { type: 'coin', index, delta: 1 }, index ? 'gold' : 'ink'),
        ariaLabel: full
          ? `${color} 더 넣을 수 없어요 · ${String(COIN_LIMIT)}개가 다 찼어요`
          : `${color} 하나 더`,
        ...(full && { disabled: true }),
      },
    ];
    groups.push({
      ...group(`아래 칸 ${String(own.lower)}번에 넣을 동전`, [
        ...colour(COIN[0] ?? '', 0),
        counter(
          `${String(quantity)}/${String(COIN_LIMIT)}`,
          full ? '가득' : '합계',
          `넣은 동전 ${String(quantity)}개 · 최대 ${String(COIN_LIMIT)}개`,
          full ? 'red' : undefined,
        ),
        ...colour(COIN[1] ?? '', 1),
      ]),
      style: 'bank-coins',
    });
  }
  if (own && phase === 'challenge' && game.messenger !== id && !game.heard.includes(own.id)) {
    groups.push({
      ...group('의심 선언', [
        control('의심 버저', { type: 'challenge' }, 'red', '성공 +1 · 실패 −1'),
        control('의심하지 않기', { type: 'trust' }),
      ]),
      style: 'bank-buzzers',
    });
  }
  if (own && phase === 'reset' && game.daring.includes(own.id) && !game.declined.includes(own.id)) {
    groups.push({
      ...group('리셋 전 도전', [
        control('도전 버저', { type: 'dare' }, 'red', '성공 +3 · 실패 −2'),
        control('도전하지 않기', { type: 'decline' }),
      ]),
      style: 'bank-buzzers',
    });
  }
  if (own && running(game)) {
    groups.push({
      ...group(`리셋 신청 ${String(game.votes.length)}/${String(resetNeed(game))}명`, [
        game.votes.includes(own.id)
          ? { label: '리셋 신청함', disabled: true }
          : control('리셋 버튼', { type: 'vote' }),
      ]),
      style: 'bank-reset',
    });
  }
  const dare =
    opened?.darer && opened.banks
      ? [
          board(
            '리셋 전 저금통',
            Math.min(5, opened.banks.length),
            opened.banks.map((bank) => ({
              text: `${String(bank.id)}번`,
              detail: `검정 ${String(count(bank.coins, 0))} · 흰색 ${String(count(bank.coins, 1))}`,
            })),
            'bank-dare',
          ),
        ]
      : [];
  const { result } = game;
  return {
    // One line on a phone: the fact the table decides on comes first and a long name is cut at the end.
    title:
      phase === 'deposit'
        ? `다음 질문 ${colorName} · ${name(game.active)} 동전 넣기`
        : phase === 'claim'
          ? `${String(game.passed)}번 ${colorName} 대답 · ${name(game.messenger)}`
          : phase === 'challenge'
            ? `의심할 시간 · ${String(game.passed)}번 ${spoken}`
            : phase === 'reset'
              ? '리셋 확정 · 누르지 않은 사람의 도전 기회'
              : phase === 'recite'
                ? `모든 저금통 맞히기 · ${name(game.darer)}의 도전`
                : '저금통 정산',
    phase,
    dueAt: game.dueAt,
    layout: 'bank',
    help:
      phase === 'finished'
        ? '마지막 점수와 순위예요.'
        : acting && quantity
          ? '건넬 사람의 자리를 누르세요. 넣은 개수는 5초 동안만 모두에게 보여요.'
          : '넣은 동전은 건넬 때 한 번만 알려 줘요. 기록이 남지 않으니 저금통마다 흑백 개수를 외워 두세요. 메모와 동전으로 세기는 금지예요.',
    boards: [
      {
        ...board(
          '테이블 · 위 칸과 아래 칸',
          seats.length,
          [
            ...seats.map(seatCell),
            ...seats.map((seat) => slot(seat.upper, '위 칸')),
            ...seats.map((seat) => slot(seat.lower, '아래 칸')),
            goal,
          ],
          'bank-table',
        ),
        keep: true,
        role: 'table',
      },
      {
        ...board('알림 · 대답 · 최근 개봉', 3, [heard, answer, latest], 'bank-notice'),
        keep: true,
        role: 'table',
      },
      ...dare,
    ],
    groups,
    entry: answering
      ? numberEntry(
          `${String(game.passed)}번 저금통의 ${colorName} 동전 수`,
          { type: 'claim' },
          '개수 대답',
          0,
          999,
        )
      : reciting
        ? numberEntry(
            `${String(asked?.id)}번 저금통 · ${COIN[spot & 1] ?? ''} 동전 수 (${String(spot + 1)}/${String(game.banks.length * 2)})`,
            { type: 'count' },
            '말하기',
            0,
            999,
          )
        : undefined,
    ...(result && {
      results: result.ranking.map(
        (seat, index) => `${String(index + 1)}위 ${name(seat)} · ${result.messages[seat] ?? ''}`,
      ),
    }),
  };
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 999;

/** The legacy act: true when accepted, a reason when refused, an empty string when the move is not for this seat now. */
function act(
  game: CoinTraceState,
  id: string,
  move: CoinTraceAction | null | undefined,
  now: Millis,
): true | string {
  const own = seatFor(game, id);
  if (!move || !own || game.phase === 'finished') return '';
  const { phase } = game;
  if (move.type === 'vote') {
    if (!running(game) || game.votes.includes(id)) {
      return '이 판에는 이미 투표했거나 지금은 투표할 수 없어요.';
    }
    game.votes.push(id);
    if (game.votes.length >= resetNeed(game)) bankHold(game, now);
    return true;
  }
  if (phase === 'deposit' && game.active === id) {
    const { index, delta } = move;
    if (move.type === 'coin' && (index === 0 || index === 1) && (delta === -1 || delta === 1)) {
      const next = count(game.deposits, index) + delta;
      if (next < 0 || next + count(game.deposits, 1 - index) > COIN_LIMIT) {
        return '저금통에 넣을 동전은 합쳐서 최대 다섯 개예요.';
      }
      game.deposits[index] = next;
      return true;
    }
    if (move.type === 'pass') {
      const to = typeof move.to === 'string' ? seatFor(game, move.to) : undefined;
      return (
        (to !== undefined && bankPass(game, own, to, now)) ||
        '동전 한 개 이상을 넣고 다른 참가자를 골라 주세요.'
      );
    }
  } else if (
    phase === 'claim' &&
    game.messenger === id &&
    move.type === 'claim' &&
    isCount(move.value)
  ) {
    bankClaim(game, move.value, now);
    return true;
  } else if (phase === 'claim' && game.messenger === id && move.type === 'claim') {
    return '전달할 동전 수는 0~999 사이의 정수로 입력해 주세요.';
  } else if (phase === 'challenge' && game.messenger !== id && !game.heard.includes(id)) {
    if (move.type === 'challenge') bankJudge(game, now, own);
    else if (move.type === 'trust') {
      game.heard.push(id);
      if (
        present(game).every((seat) => seat.id === game.messenger || game.heard.includes(seat.id))
      ) {
        bankJudge(game, now);
      }
    } else return '';
    return true;
  } else if (phase === 'reset' && game.daring.includes(id) && !game.declined.includes(id)) {
    if (move.type === 'dare') bankDare(game, own, now);
    else if (move.type === 'decline') {
      game.declined.push(id);
      if (game.daring.every((seat) => game.declined.includes(seat))) bankDeal(game, now);
    } else return '';
    return true;
  } else if (
    phase === 'recite' &&
    game.darer === id &&
    move.type === 'count' &&
    isCount(move.value)
  ) {
    const bank = required(inPlay(game)[game.recital.length >> 1], 'asked bank');
    game.spoken = { bank: bank.id, color: game.recital.length & 1, value: move.value, at: now };
    game.recital.push(move.value);
    game.turn += 1;
    if (game.recital.length === game.banks.length * 2) bankDared(game, now);
    return true;
  } else if (phase === 'recite' && game.darer === id && move.type === 'count') {
    return '기억한 동전 수는 0~999 사이의 정수로 입력해 주세요.';
  }
  return '';
}

function advance(game: CoinTraceState, now: Millis): void {
  const { phase } = game;
  if (phase === 'deposit') {
    if (botVotes(game, now)) return;
    const actor = required(seatFor(game, game.active), 'active seat');
    if (now < required(game.dueAt, 'due') && !(actor.bot && now >= dueOf(game, actor))) return;
    const others = present(game).filter((seat) => seat.id !== actor.id);
    if (actor.bot || !game.deposits.some(Boolean)) {
      const quantity = actor.bot ? drawInt(game.rng, 1, 5) : 1;
      const black = drawInt(game.rng, 0, quantity);
      game.deposits = [black, quantity - black];
    }
    const ahead = Math.max(...others.map((seat) => seat.points));
    const recipient = pick(
      game.rng,
      actor.bot && drawInt(game.rng, 0, 1)
        ? others.filter((seat) => seat.points === ahead)
        : others,
    );
    bankPass(game, actor, recipient, now);
  } else if (phase === 'claim') {
    const actor = required(seatFor(game, game.messenger), 'messenger');
    if (actor.bot && now >= dueOf(game, actor)) {
      bankClaim(game, count(memoryOf(actor, game.passed).coins, game.color), now);
    } else if (now >= required(game.dueAt, 'due')) bankClaim(game, null, now);
  } else if (phase === 'challenge') {
    const judges = present(game).filter((seat) => seat.id !== game.messenger);
    const ready = shuffle(
      game.rng,
      judges.filter(
        (seat) => seat.bot && !game.heard.includes(seat.id) && now >= dueOf(game, seat),
      ),
    ).sort((a, b) => dueOf(game, a) - dueOf(game, b));
    for (const bot of ready) {
      game.heard.push(bot.id);
      const memory = memoryOf(bot, game.passed);
      if (
        count(memory.coins, game.color) !== game.claim &&
        (game.claim === null || !memory.hazy || chance(game, GAMBLE[level(game, bot)]))
      ) {
        bankJudge(game, now, bot);
        return;
      }
    }
    if (
      now >= required(game.dueAt, 'due') ||
      judges.every((seat) => game.heard.includes(seat.id))
    ) {
      bankJudge(game, now);
    }
  } else if (phase === 'reset') {
    const ready = game.daring
      .map((seat) => seatFor(game, seat))
      .filter(
        (seat): seat is CoinSeat =>
          seat !== undefined &&
          seat.bot &&
          !game.declined.includes(seat.id) &&
          now >= dueOf(game, seat),
      );
    for (const bot of ready) {
      if (!hazy(bot) || chance(game, GAMBLE[level(game, bot)])) {
        bankDare(game, bot, now);
        return;
      }
      game.declined.push(bot.id);
    }
    if (
      now >= required(game.dueAt, 'due') ||
      game.daring.every((seat) => game.declined.includes(seat))
    ) {
      bankDeal(game, now);
    }
  } else if (phase === 'recite') {
    const darer = required(seatFor(game, game.darer), 'darer');
    if (darer.bot && now >= dueOf(game, darer)) {
      game.recital = inPlay(game).flatMap((bank) => memoryOf(darer, bank.id).coins);
      bankDared(game, now);
    } else if (now >= required(game.dueAt, 'due')) bankDared(game, now);
  }
}

function leave(game: CoinTraceState, id: string, now: Millis): void {
  const player = seatFor(game, id);
  if (!player || game.phase === 'finished') return;
  player.left = true;
  game.departures += 1;
  player.leftAt = game.departures;
  if (present(game).length <= 1) bankEnd(game, false);
  else if (!bankSettled(game)) bankDeal(game, now);
}

/** When `advance` must run next: the phase's deadline, a computer seat's wake or the end of a table notice. */
function stepOf(game: CoinTraceState, now: Millis): Step<CoinTraceState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  const wakes = bots(game).map((seat) => botDueAt(game, seat));
  const notices = [game.said, game.spoken].map((notice) =>
    notice ? notice.at + NOTICE_TIME : undefined,
  );
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes, ...notices]) };
}

export interface CoinTraceRoomResult {
  scores: number[];
  messages: (string | null)[];
}

const engine: GameEngine<CoinTraceState, CoinTraceAction, CoinTraceView, CoinTraceOptions> & {
  result(state: CoinTraceState): CoinTraceRoomResult | null;
  points(state: CoinTraceState): number[];
} = {
  id: 'coin-trace',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now), now),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    game.now = now;
    const outcome = act(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    game.now = now;
    advance(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    game.now = now;
    leave(game, seatId(seat), now);
    return stepOf(game, now);
  },
  view: (state, viewer: Viewer) => view(state, viewer === 'spectator' ? undefined : seatId(viewer)),
  /** Each seat's match points so far, by seat index: what the seats on the table show (PLAY-10). */
  points: (state) => state.seats.map((seat) => seat.points),
  /** The room's result by seat index: the final standing's scores and messages. */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
