// Mystery Market (GAMES-1, GAMES-16): seven stocks whose prices follow hidden rules, 24 five-minute rounds of trading.
// Ported from games/matches/economy-market.mjs (ARCH-13). State is plain data, the RNG state included.

import { atLeast, atMost, botDueAt, botLevel, levelTable, type BotLevel } from '../bots.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import {
  advanceGroup,
  board,
  cell,
  control,
  int,
  makeGame,
  stage,
  type Board,
  type Cell,
  type Control,
  type EconomyGame,
  type EconomySeat,
} from './shared/economy.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 1;

const labels = ['동백물류', '파도전력', '유리정밀', '새벽기획', '해솔금융', '모래전자', '타래연구'];
const START_PRICE = 10000;
const FLOOR = 100;
const START_CASH = 100000;
const ROUNDS = 24;
const ROUND_TIME = 300000;
const REVEALS = [5, 10, 15, 20];
const PIECE_ROUNDS = 20;
const PIECE_CASH = 10000;
const MAX_ORDER = 10000000;
const REWARDS: readonly (readonly [number, number])[] = [
  [6000000, 3],
  [3000000, 2],
  [1500000, 1],
];
// The broadcast adds a prize token when any player ends with ten million won or more.
const PRIZE_ASSETS = 10000000;
// Fixed price paths for the stock that ignores trading. Each list repeats.
const waves: readonly (readonly number[])[] = [
  [-700, -1100, 600, 1200],
  [900, -600, -1200, 700],
  [-400, -800, -1300, 2400],
  [1000, 800, -1500, -400],
  [-1300, 400, 1500, -700],
];
// The public disclosure stage from which a bot works from a company's rule. Beginner, easy and normal never reach
// one and trade on the quote board alone (GAMES-20, T104: normal read rules from stage 3 and ranked 92% against the
// reference). Expert waits for the same stage as hard: no level reads a rule earlier than hard.
const insight = levelTable({
  beginner: REVEALS.length + 1,
  easy: REVEALS.length + 1,
  normal: REVEALS.length + 1,
  hard: 2,
  expert: 2,
});
const stake = levelTable({ beginner: 0.15, easy: 0.3, normal: 0.6, hard: 0.9, expert: 0.9 });
// The chance a bot sells a holding it expects to fall. A beginner holds on to falling shares; easy mostly does too, so
// that it stays below normal, and normal now and then misses a sale (T104).
const sellShare = levelTable({ beginner: 0, easy: 0.1, normal: 0.95, hard: 1, expert: 1 });

/** One part of a rule's sentence: the disclosure stage that opens it, its text and whether it glues to the previous part. */
type Part = readonly [number, string] | readonly [number, string, boolean];

interface RuleBase {
  parts: Part[];
}
export type Rule = RuleBase &
  (
    | { kind: 'hold'; step: number }
    | { kind: 'follow'; other: number; up: number; down: number }
    | { kind: 'wave'; wave: number[] }
    | { kind: 'secret'; other: number; up: number; down: number }
    | { kind: 'volume'; other: number; up: number; down: number }
    | { kind: 'range'; lo: number; hi: number; up: number; down: number }
    | { kind: 'tide'; up: number; down: number }
  );

export interface MarketSeat extends EconomySeat {
  balance: number;
  holdings: number[];
  ready: boolean;
  seal: boolean;
  /** Stock index → the disclosure stage a piece let this seat read ahead. */
  research: Record<string, number>;
  /** Secret stocks this seat traded; its cash stays closed while any is left. */
  blind: number[];
  trades: string[];
  selected: number;
  order: 'buy' | 'sell' | null;
  nerve: number;
  low?: number;
  left?: number;
}

interface Sheet {
  quotes: number[];
  prev: number[];
  buys: number[];
  sells: number[];
  held: number[];
  ranks: Standing[];
}

interface Standing {
  id: string;
  name: string;
  left: number;
  low: number;
  value: number;
}

export interface MarketResult {
  ranking: string[];
  scores: Record<string, number>;
  messages: Record<string, string>;
  pieces: Record<string, number>;
  prizeToken: boolean;
}

export interface MarketState extends EconomyGame {
  players: MarketSeat[];
  /** Each seat's piece balance by seat id; pieces spent in the match come off it. */
  purses: Record<string, number>;
  limit: number;
  rules: Rule[];
  quotes: number[];
  prev: number[];
  buys: number[];
  sells: number[];
  moves: number[] | null;
  sealedUntil: number[];
  pendingSeals: number[];
  departures: number;
  board: Sheet;
  result?: MarketResult;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface MarketAction {
  type: string;
  stock?: unknown;
  side?: unknown;
  count?: unknown;
}

export interface MarketOptions {
  difficulty?: string;
  botDifficulty?: string;
  /** Starting piece balances by seat index; a seat without one has no pieces. */
  pieces?: readonly number[];
}

export type ViewCell = Cell & {
  appearance?: string;
  caption?: string;
  symbol?: string;
  sold?: string;
  badge?: string;
  ariaLabel?: string;
  role?: string;
};
export type ViewBoard = Omit<Board, 'cells'> & {
  cells: ViewCell[];
  style?: string;
  keep?: boolean;
  role?: string;
};
export type ViewControl = Control & { disabled?: boolean };
export interface MarketView {
  title: string;
  layout: 'market';
  phase: string | undefined;
  dueAt: number | undefined;
  boards: ViewBoard[];
  groups: { label: string; style: string; controls: ViewControl[] }[];
  entry:
    | {
        label: string;
        type: 'number';
        min: number;
        max: number;
        value: number;
        action: { type: string; stock: number };
        field: 'count';
        submitLabel: string;
      }
    | undefined;
  help: string;
}

const koNumber = new Intl.NumberFormat('ko-KR');
const text = (value: number): string => koNumber.format(value);
const won = (value: number): string => text(value) + '원';
const manwon = (value: number): string => text(value / 10000) + '만 원';
// The short figure of the fact line on a short phone: 150만, 1천만.
const man = (value: number): string =>
  value % 10000000 ? text(value / 10000) + '만' : text(value / 10000000) + '천만';
const signed = (value: number): string => (value < 0 ? '−' : '+') + String(Math.abs(value));
const disclosureLevel = (round: number): number =>
  REVEALS.filter((threshold) => round >= threshold).length;
const seatOf = (game: MarketState, id: string): MarketSeat | undefined =>
  game.players.find((row) => row.id === id);
const purse = (game: MarketState, id: string): number => game.purses[id] ?? 0;
const holdings = (game: MarketState): number[] =>
  labels.map((_, index) => sum(game.players.map((player) => player.holdings[index] ?? 0)));
const hiddenAt = (game: MarketState, index: number, round: number): boolean =>
  (game.sealedUntil[index] ?? 0) >= round;
const visible = (game: MarketState, index: number): boolean =>
  game.phase === 'finished' || !hiddenAt(game, index, game.round);
// As on the broadcast, whoever holds, buys or sells a secret stock cannot check their cash or assets while it is sealed.
const blinded = (game: MarketState, player: MarketSeat): boolean =>
  game.phase !== 'finished' &&
  (player.blind.length > 0 ||
    labels.some((_, index) => (player.holdings[index] ?? 0) > 0 && !visible(game, index)));
const valueOf = (game: MarketState, player: MarketSeat): number =>
  player.balance + sum(player.holdings.map((count, index) => count * (game.quotes[index] ?? 0)));
const at = <T>(values: readonly T[], index: number): T => required(values[index], 'list item');

// Only a level that sometimes holds draws from the match's random source.
function sells(game: MarketState, tier: BotLevel): boolean {
  const share = sellShare[tier];
  return share >= 1 || (share > 0 && drawInt(game.rng, 0, 99) < share * 100);
}

// Every game draws its own hidden rules: the seven trigger kinds are dealt to the seven companies and the numbers are
// drawn again. Each part of a sentence carries the disclosure stage (0 = from the start, 1-4 = rounds 5/10/15/20)
// and, optionally, a flag that glues it to the previous part.
function draftRules(game: MarketState, seats: number): Rule[] {
  const { rng } = game;
  const kinds = shuffle(rng, [
    'hold',
    'follow',
    'wave',
    'secret',
    'volume',
    'range',
    'tide',
  ] as const);
  return kinds.map((kind, self): Rule => {
    const other = pick(
      rng,
      range(labels.length).filter((index) => index !== self),
    );
    const name = at(labels, self);
    const ref = at(labels, other);
    const comma: Part = [0, ',', true];
    if (kind === 'hold') {
      const step = pick(rng, [100, 150, 200, 250]);
      return {
        kind,
        step,
        parts: [
          [4, name + '의'],
          [1, '보유 총량이'],
          [3, '늘어난 만큼'],
          [2, '1주당'],
          [0, signed(-step) + '원'],
          comma,
          [3, '줄어든 만큼'],
          [2, '1주당'],
          [0, signed(step) + '원'],
        ],
      };
    }
    if (kind === 'follow') {
      const up = pick(rng, [8, 10, 12]);
      const down = pick(rng, [8, 10, 12]);
      return {
        kind,
        other,
        up,
        down,
        parts: [
          [4, ref + '의'],
          [0, '주가가'],
          [2, '올랐으면'],
          [3, signed(up) + '%'],
          comma,
          [1, '그렇지 않으면'],
          [2, signed(-down) + '%'],
        ],
      };
    }
    if (kind === 'wave') {
      const base = pick(rng, waves);
      const turn = drawInt(rng, 0, base.length - 1);
      const wave = [...base.slice(turn), ...base.slice(0, turn)];
      return {
        kind,
        wave,
        parts: [
          [1, name + '의'],
          [0, '주가는'],
          [3, '거래와 상관없이'],
          ...wave.flatMap((value, index): Part[] => [
            [4, signed(value) + '원'],
            ...(index < wave.length - 1 ? [comma] : []),
          ]),
          [2, '순서를'],
          [0, '되풀이한다'],
        ],
      };
    }
    if (kind === 'secret') {
      const up = pick(rng, [11, 12, 14, 15]);
      const down = pick(rng, [700, 800, 900, 1100]);
      return {
        kind,
        other,
        up,
        down,
        parts: [
          [3, ref + '에'],
          [4, '시크릿이 걸려'],
          [0, '있으면'],
          [1, signed(up) + '%'],
          comma,
          [0, '그렇지'],
          [1, '않으면'],
          [2, signed(-down) + '원'],
        ],
      };
    }
    if (kind === 'volume') {
      const up = pick(rng, [1200, 1300, 1500, 1600]);
      const down = pick(rng, [500, 600, 800]);
      return {
        kind,
        other,
        up,
        down,
        parts: [
          [1, name + '의'],
          [3, '매수량이'],
          [4, ref + '의'],
          [0, '매수량'],
          [3, '보다', true],
          [0, '많으면'],
          [2, signed(up) + '원'],
          comma,
          [1, '그렇지 않으면'],
          [2, signed(-down) + '원'],
        ],
      };
    }
    if (kind === 'range') {
      // The broadcast band was sized for twelve traders; the band follows the number of seats.
      const lo = Math.max(1, Math.round(seats * pick(rng, [0.6, 0.8, 1])));
      const hi = lo + Math.max(2, Math.round(seats * pick(rng, [1.2, 1.6, 2])));
      const up = pick(rng, [1200, 1400, 1600]);
      const down = pick(rng, [800, 900, 1100]);
      return {
        kind,
        lo,
        hi,
        up,
        down,
        parts: [
          [2, name + '의'],
          [3, '보유 총량이'],
          [4, String(lo) + '주'],
          [1, '이상'],
          [4, String(hi) + '주'],
          [1, '이하이면'],
          [0, signed(up) + '원'],
          comma,
          [1, '그렇지 않으면'],
          [3, signed(-down) + '원'],
        ],
      };
    }
    const up = pick(rng, [15, 18, 22]);
    const down = pick(rng, [6, 8, 9]);
    return {
      kind,
      up,
      down,
      parts: [
        [3, '오른'],
        [1, '종목이'],
        [3, '내린'],
        [1, '종목보다'],
        [4, '많으면'],
        [0, '다음'],
        [2, '라운드'],
        [2, signed(up) + '%'],
        comma,
        [1, '그렇지 않으면'],
        [0, '다음'],
        [2, '라운드'],
        [2, signed(-down) + '%'],
      ],
    };
  });
}

// Hidden letters keep their spacing and length. ■ marks what the next disclosure opens, □ what stays closed after it.
function sentence(rule: Rule, level: number): string {
  return rule.parts.reduce(
    (line, [step, part, glued]) =>
      line +
      (glued || !line ? '' : ' ') +
      (step <= level ? part : part.replace(/\S/g, step === level + 1 ? '■' : '□')),
    '',
  );
}

// The same sentence with the parts a piece let this player see before everyone wrapped in 「」.
function marked(rule: Rule, level: number, own: number): string {
  let open = false;
  let line = '';
  for (const [step, part, glued] of rule.parts) {
    const mine = step > level && step <= own;
    const mark = mine && !open ? '「' : !mine && open ? '」' : '';
    open = mine;
    const shown = step <= own ? part : part.replace(/\S/g, step === own + 1 ? '■' : '□');
    // A closing mark goes before the space, an opening one after it.
    const space = glued || !line ? '' : ' ';
    line += (mark === '」' ? mark + space : space + mark) + shown;
  }
  return open ? line + '」' : line;
}

function standings(game: MarketState): Standing[] {
  const seat = (id: string): number => game.players.findIndex((player) => player.id === id);
  return game.players
    .map((player) => ({
      id: player.id,
      name: player.name,
      left: player.left ?? 0,
      low: required(player.low, 'lowest assets'),
      value: valueOf(game, player),
    }))
    .sort(
      (a, b) =>
        Number(Boolean(a.left)) - Number(Boolean(b.left)) ||
        b.left - a.left ||
        b.value - a.value ||
        b.low - a.low ||
        seat(a.id) - seat(b.id),
    );
}

// The sheet that opens with a round: new quotes, last round's buy and sell volume, shares held and everyone's assets.
function publish(game: MarketState): void {
  for (const player of game.players) {
    player.low = Math.min(player.low ?? Infinity, valueOf(game, player));
  }
  game.board = {
    quotes: [...game.quotes],
    prev: [...game.prev],
    buys: [...game.buys],
    sells: [...game.sells],
    held: holdings(game),
    ranks: standings(game),
  };
}

function create(
  options: MarketOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): MarketState {
  const base = makeGame({
    players: infos.map((info, index) => ({
      id: seatId(index),
      name: info.name,
      bot: info.bot,
      botDifficulty: info.botDifficulty,
    })),
    seed,
    difficulty: options.difficulty ?? 'normal',
    botDifficulty: options.botDifficulty,
    now,
  });
  const game: MarketState = {
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    now: base.now,
    round: base.round,
    turn: base.turn,
    players: [],
    purses: Object.fromEntries(
      base.players.map((player, index) => [player.id, options.pieces?.[index] ?? 0]),
    ),
    limit: ROUNDS,
    rules: [],
    quotes: labels.map(() => START_PRICE),
    prev: labels.map(() => START_PRICE),
    buys: labels.map(() => 0),
    sells: labels.map(() => 0),
    moves: null,
    sealedUntil: labels.map(() => 0),
    pendingSeals: [],
    departures: 0,
    board: { quotes: [], prev: [], buys: [], sells: [], held: [], ranks: [] },
  };
  game.rules = draftRules(game, base.players.length);
  game.players = base.players.map((player): MarketSeat => ({
    ...player,
    balance: START_CASH,
    holdings: labels.map(() => 0),
    ready: false,
    seal: true,
    research: {},
    blind: [],
    trades: [],
    selected: 0,
    order: null,
    nerve: drawInt(game.rng, 5, 10) / 10,
  }));
  publish(game);
  stage(game, 'trade', now, ROUND_TIME);
  return game;
}

// Prices for the next round. A stock that follows another stock is priced last.
function reprice(game: MarketState): number[] {
  const { round, quotes, buys, sells: sold, rules } = game;
  const held = holdings(game);
  const next = [...quotes];
  const percent = (price: number, rate: number): number => (price * (100 + rate)) / 100;
  const price = (index: number): number => {
    const rule = at(rules, index);
    const current = at(quotes, index);
    if (rule.kind === 'hold') return current - rule.step * (at(buys, index) - at(sold, index));
    if (rule.kind === 'wave') return current + at(rule.wave, (round - 1) % rule.wave.length);
    if (rule.kind === 'secret') {
      return hiddenAt(game, rule.other, round + 1)
        ? percent(current, rule.up)
        : current - rule.down;
    }
    if (rule.kind === 'volume') {
      return current + (at(buys, index) > at(buys, rule.other) ? rule.up : -rule.down);
    }
    if (rule.kind === 'range') {
      const total = at(held, index);
      return current + (total >= rule.lo && total <= rule.hi ? rule.up : -rule.down);
    }
    if (rule.kind === 'follow') {
      return percent(current, at(next, rule.other) > at(quotes, rule.other) ? rule.up : -rule.down);
    }
    if (!game.moves) return current;
    const rising = game.moves.filter((move) => move > 0).length;
    const falling = game.moves.filter((move) => move < 0).length;
    return percent(current, rising > falling ? rule.up : -rule.down);
  };
  const order = range(labels.length).sort(
    (a, b) => Number(at(rules, a).kind === 'follow') - Number(at(rules, b).kind === 'follow'),
  );
  for (const index of order) next[index] = Math.max(FLOOR, Math.floor(price(index)));
  return next;
}

function conclude(game: MarketState, now: number): void {
  const rows = standings(game);
  const span = Math.max(1, rows.length - 1);
  const pieces = Object.fromEntries(
    rows.map((row) => [
      row.id,
      row.left ? 0 : (REWARDS.find(([floor]) => row.value >= floor)?.[1] ?? 0),
    ]),
  );
  const prizeToken = rows.some((row) => !row.left && row.value >= PRIZE_ASSETS);
  game.board.ranks = rows;
  stage(game, 'finished', now, 0);
  game.result = {
    ranking: rows.map((row) => row.id),
    scores: Object.fromEntries(
      rows.map((row, index) => [
        row.id,
        row.left ? 0 : rows.length === 1 ? 1 : (span - index) / span,
      ]),
    ),
    messages: Object.fromEntries(
      rows.map((row, index) => [
        row.id,
        row.left
          ? '중간에 자리를 떠나 최하위로 기록됐어요.'
          : String(index + 1) +
            '위 · 최종 자산 ' +
            won(row.value) +
            (pieces[row.id] ? ' · 피스 ' + String(pieces[row.id]) + '개 획득' : '') +
            (prizeToken ? ' · 상금의 징표 획득' : ''),
      ]),
    ),
    pieces,
    prizeToken,
  };
}

function settle(game: MarketState, now: number): void {
  for (const index of game.pendingSeals) {
    game.sealedUntil[index] = Math.max(at(game.sealedUntil, index), game.round + 2);
  }
  game.pendingSeals = [];
  const next = reprice(game);
  game.moves = next.map((price, index) => Math.sign(price - at(game.quotes, index)));
  game.prev = game.quotes;
  game.quotes = next;
  const last = game.round >= game.limit;
  if (!last) game.round += 1;
  publish(game);
  game.buys = labels.map(() => 0);
  game.sells = labels.map(() => 0);
  if (last) {
    conclude(game, now);
    return;
  }
  for (const player of game.players) {
    player.ready = Boolean(player.left);
    player.order = null;
    player.blind = player.blind.filter((index) => hiddenAt(game, index, game.round));
  }
  stage(game, 'trade', now, ROUND_TIME);
}

function record(game: MarketState, player: MarketSeat, line: string): void {
  player.trades.push(String(game.round) + '라운드 · ' + line);
  if (player.trades.length > 6) player.trades.shift();
}

/** Plays one move. Returns true when it was accepted, else the reason ('' when the legacy game gave none). */
function act(game: MarketState, id: string, move: MarketAction | null, now: number): true | string {
  const player = seatOf(game, id);
  if (!player || player.left || !move) return '';
  if (player.ready) return '이번 라운드의 거래를 이미 마쳤어요.';
  if (game.phase !== 'trade') return '거래가 열리면 주문을 낼 수 있어요.';
  if (move.type === 'ready') {
    player.ready = true;
    player.order = null;
    if (game.players.every((row) => row.ready)) settle(game, now);
    return true;
  }
  if (move.type === 'exchange') {
    if (game.round > PIECE_ROUNDS) return '지금은 피스를 현금으로 교환할 수 없어요.';
    if (purse(game, id) < 1) return '교환할 피스가 없어요.';
    game.purses[id] = purse(game, id) - 1;
    player.balance += PIECE_CASH;
    record(game, player, '피스 1개를 ' + won(PIECE_CASH) + '으로 교환');
    return true;
  }
  const { stock } = move;
  if (!int(stock, 0, labels.length - 1)) return '거래할 종목을 먼저 골라 주세요.';
  if (move.type === 'focus') {
    player.selected = stock;
    player.order = null;
    return true;
  }
  if (move.type === 'order' && (move.side === 'buy' || move.side === 'sell')) {
    player.selected = stock;
    player.order = move.side;
    return true;
  }
  if (move.type === 'research') {
    const level = disclosureLevel(game.round);
    if (purse(game, id) < 1) return '다음 정보를 확인하려면 피스 1개가 필요해요.';
    if (
      game.round > PIECE_ROUNDS ||
      level >= REVEALS.length ||
      (player.research[stock] ?? 0) > level
    ) {
      return '지금은 이 종목의 정보를 더 확인할 수 없어요.';
    }
    game.purses[id] = purse(game, id) - 1;
    player.research[stock] = level + 1;
    record(game, player, '피스 1개로 ' + at(labels, stock) + ' 다음 공개 정보 확인');
    return true;
  }
  if (move.type === 'seal') {
    if (!player.seal || game.round >= game.limit) {
      return '이미 시크릿을 썼거나 사용할 수 있는 라운드가 끝났어요.';
    }
    player.seal = false;
    if (!game.pendingSeals.includes(stock)) game.pendingSeals.push(stock);
    record(game, player, at(labels, stock) + '에 시크릿 사용');
    return true;
  }
  const { count } = move;
  if (!int(count, 1, MAX_ORDER)) {
    return `주문 수량은 1~${String(MAX_ORDER)}주 사이의 정수로 입력해 주세요.`;
  }
  const amount = at(game.quotes, stock) * count;
  if (move.type === 'buy' && player.balance >= amount) {
    player.balance -= amount;
    player.holdings[stock] = at(player.holdings, stock) + count;
    game.buys[stock] = at(game.buys, stock) + count;
  } else if (move.type === 'sell' && at(player.holdings, stock) >= count) {
    player.balance += amount;
    player.holdings[stock] = at(player.holdings, stock) - count;
    game.sells[stock] = at(game.sells, stock) + count;
  } else if (move.type === 'sell') {
    return '보유한 주식보다 많이 팔 수 없어요.';
  } else if (move.type === 'buy') {
    return visible(game, stock)
      ? '주문 금액이 보유 현금보다 많아요. 수량을 줄여 주세요.'
      : '이 수량으로 매수할 수 없어요. 수량을 줄여 다시 시도해 주세요.';
  } else return '매수 또는 매도를 골라 주세요.';
  // A fill at a hidden quote would give the quote away through the cash balance, so the balance closes with it.
  if (!visible(game, stock) && !player.blind.includes(stock)) player.blind.push(stock);
  record(
    game,
    player,
    (move.type === 'buy' ? '매수 ' : '매도 ') +
      at(labels, stock) +
      ' ' +
      text(count) +
      '주' +
      (visible(game, stock) ? ' · ' + won(amount) : ''),
  );
  player.order = null;
  return true;
}

// What a bot expects of the coming move, from the public sheet only. Returns null when it cannot tell.
function outlook(game: MarketState, tier: BotLevel, index: number, lead = true): number | null {
  const { rules, board: sheet, round } = game;
  const rule = at(rules, index);
  const open = visible(game, index);
  const price = at(sheet.quotes, index);
  const rate = (delta: number): number => (open ? delta / price : Math.sign(delta) / 100);
  if (disclosureLevel(round) < insight[tier]) {
    const before = at(sheet.prev, index);
    return open && round > 1 ? (price - before) / before / 2 : null;
  }
  if (rule.kind === 'wave') return rate(at(rule.wave, (round - 1) % rule.wave.length));
  if (rule.kind === 'secret') {
    return hiddenAt(game, rule.other, round + 1) ? rule.up / 100 : rate(-rule.down);
  }
  if (rule.kind === 'tide') {
    if (round === 1) return 0;
    const shown = range(labels.length)
      .filter((other) => visible(game, other))
      .map((other) => Math.sign(at(sheet.quotes, other) - at(sheet.prev, other)));
    return (
      (shown.filter((move) => move > 0).length > shown.filter((move) => move < 0).length
        ? rule.up
        : -rule.down) / 100
    );
  }
  if (rule.kind === 'follow') {
    const leader = lead ? outlook(game, tier, rule.other, false) : null;
    return leader === null ? null : (leader > 0 ? rule.up : -rule.down) / 100;
  }
  if (!open) return null;
  if (rule.kind === 'range') {
    const held = at(sheet.held, index);
    return rate(held >= rule.lo && held <= rule.hi ? rule.up : -rule.down);
  }
  if (rule.kind === 'volume') {
    return visible(game, rule.other)
      ? rate(at(sheet.buys, index) > at(sheet.buys, rule.other) ? rule.up : -rule.down)
      : null;
  }
  return 0;
}

function botTrade(game: MarketState, player: MarketSeat, now: number): void {
  const tier = botLevel(player, game.botDifficulty);
  const open = range(labels.length).filter((index) => visible(game, index));
  const informed = disclosureLevel(game.round) >= insight[tier];
  const sellAll = (stock: number): void => {
    act(
      game,
      player.id,
      { type: 'sell', stock, count: Math.min(MAX_ORDER, at(player.holdings, stock)) },
      now,
    );
  };
  if (atMost(tier, 'easy') && !informed) {
    if (!open.length) return;
    const stock = pick(game.rng, open);
    for (const index of open) {
      if (
        index !== stock &&
        at(player.holdings, index) &&
        at(game.quotes, index) < at(game.prev, index) &&
        sells(game, tier)
      ) {
        sellAll(index);
      }
    }
    const count = Math.min(3, Math.floor(player.balance / at(game.quotes, stock)));
    if (count) act(game, player.id, { type: 'buy', stock, count }, now);
    return;
  }
  const views = labels.map((_, index) => outlook(game, tier, index));
  if (informed) {
    const secret = game.rules.findIndex((rule) => rule.kind === 'secret');
    const secretRule = at(game.rules, secret);
    if (secretRule.kind === 'secret') {
      const target = secretRule.other;
      if (
        player.seal &&
        game.round < game.limit &&
        open.includes(secret) &&
        !hiddenAt(game, target, game.round + 1) &&
        (tier === 'expert' || !drawInt(game.rng, 0, 2)) &&
        act(game, player.id, { type: 'seal', stock: target }, now) === true
      ) {
        views[secret] = secretRule.up / 100;
      }
    }
    const volume = game.rules.findIndex((rule) => rule.kind === 'volume');
    const volumeRule = at(game.rules, volume);
    if (volumeRule.kind === 'volume') {
      const rival = volumeRule.other;
      if (atLeast(tier, 'hard') && open.includes(volume) && visible(game, rival)) {
        // Buying and selling the same shares still counts as buy volume.
        const count = Math.min(
          Math.floor(player.balance / at(game.quotes, volume)),
          at(game.board.buys, rival) + 5,
        );
        if (count && act(game, player.id, { type: 'buy', stock: volume, count }, now) === true) {
          act(game, player.id, { type: 'sell', stock: volume, count }, now);
          views[volume] = volumeRule.up / at(game.quotes, volume);
        }
      }
    }
  }
  const band = informed ? game.rules.findIndex((rule) => rule.kind === 'range') : -1;
  const bandRule = game.rules[band];
  if (open.includes(band) && bandRule?.kind === 'range') {
    // Enough bots holding a few shares each keep the total inside the band; nobody piles in.
    const { lo, hi } = bandRule;
    const quota =
      at(game.board.held, band) > hi
        ? 0
        : Math.max(1, Math.round((lo + hi) / 2 / game.players.length));
    const gap = quota - at(player.holdings, band);
    if (gap) {
      act(
        game,
        player.id,
        { type: gap > 0 ? 'buy' : 'sell', stock: band, count: Math.abs(gap) },
        now,
      );
    }
    views[band] = null;
  }
  for (const index of range(labels.length)) {
    const expected = views[index];
    if (
      at(player.holdings, index) &&
      expected !== null &&
      expected !== undefined &&
      expected < 0 &&
      sells(game, tier)
    ) {
      sellAll(index);
    }
  }
  const picks = open
    .filter((index) => (views[index] ?? 0) > 0)
    .sort((a, b) => (views[b] ?? 0) - (views[a] ?? 0));
  if (!picks.length) return;
  // Expert keeps no nervous streak: it always buys the best pick with its full stake.
  const nerve = tier === 'expert' ? 1 : player.nerve;
  const best = at(picks, picks.length > 1 && nerve < 0.7 ? 1 : 0);
  const count = Math.min(
    MAX_ORDER,
    Math.floor((player.balance * stake[tier] * nerve) / at(game.quotes, best)),
  );
  if (count) act(game, player.id, { type: 'buy', stock: best, count }, now);
}

function advance(game: MarketState, now: number): void {
  for (let index = 0; index < 30 && game.phase === 'trade'; index += 1) {
    const { turn } = game;
    advanceGroup(
      game,
      now,
      (player) => !required(seatOf(game, player.id), 'seat').ready,
      (_, player, due, bot) => {
        const seat = required(seatOf(game, player.id), 'seat');
        if (bot) botTrade(game, seat, due);
        act(game, seat.id, { type: 'ready' }, due);
      },
    );
    if (game.turn === turn) break;
  }
}

function leave(game: MarketState, id: string, now: number): void {
  const player = seatOf(game, id);
  if (!player || player.left || game.phase === 'finished') return;
  game.departures += 1;
  player.left = game.departures;
  player.ready = true;
  const rest = game.players.filter((row) => !row.left);
  if (rest.length < 2) conclude(game, now);
  else if (rest.every((row) => row.ready)) settle(game, now);
}

function view(game: MarketState, viewer: Viewer): MarketView {
  const id = viewer === 'spectator' ? undefined : seatId(viewer);
  const player = id === undefined ? undefined : seatOf(game, id);
  const finished = game.phase === 'finished';
  const sheet = game.board;
  const level = finished ? REVEALS.length : disclosureLevel(game.round);
  const secret = !finished && labels.some((_, index) => hiddenAt(game, index, game.round));
  const actionable = Boolean(player) && !finished && !player?.left && !player?.ready;
  const selected = player?.selected;
  const count = (value: number): string => text(value) + '주';
  // A stock tile: the price with last round's move as its own line, the published counts under it and my own holding
  // as a badge. The counts are bare figures in the order the board's label names them (total held, last round's buys,
  // sells), each in its own place so the screen can tint them apart: the total as the caption, the buys as the symbol,
  // the sells as `sold` (drawn on the plaque, match-art.js). The accessible name keeps them in full words, with my
  // holding.
  const boards: ViewBoard[] = [
    {
      ...board(
        (finished ? '최종 시세' : String(game.round) + '라운드 시세판') +
          ' · 주가 · 보유 총량 · 지난 라운드 매수/매도',
        2,
        [],
      ),
      cells: labels.map((label, index): ViewCell => {
        const open = visible(game, index);
        const move = Math.sign(at(sheet.quotes, index) - at(sheet.prev, index));
        const price = open
          ? (move > 0 ? '▲ ' : move < 0 ? '▼ ' : '') + won(at(sheet.quotes, index))
          : '???';
        const totals = open
          ? '총 ' +
            count(at(sheet.held, index)) +
            ' · 매수 ' +
            count(at(sheet.buys, index)) +
            ' / 매도 ' +
            count(at(sheet.sells, index))
          : '총 ???주 · 매수 ???주 / 매도 ???주';
        const held = player?.holdings[index] ?? 0;
        // The tone is always the move (or the seal); the stock I am trading is marked apart, so its move still shows.
        return {
          ...cell(
            label,
            price,
            !open ? 'dark' : move > 0 ? 'red' : move < 0 ? 'blue' : 'muted',
            actionable ? { type: 'focus', stock: index } : undefined,
          ),
          ...(selected === index && actionable ? { appearance: 'market-picked' } : {}),
          caption: open ? text(at(sheet.held, index)) : '???',
          symbol: open ? text(at(sheet.buys, index)) : '???',
          sold: open ? text(at(sheet.sells, index)) : '???',
          ...(held ? { badge: '내 ' + count(held) } : {}),
          ariaLabel: [label, price, totals, ...(held ? ['내 ' + count(held)] : [])].join(' · '),
        };
      }),
      style: 'market',
      keep: true,
    },
  ];
  const groups: MarketView['groups'] = [];
  let entry: MarketView['entry'];
  if (player) {
    const masked = blinded(game, player);
    // My cash and pieces: one readout that stays on the table. Under the blackout the amount is "???" and the caption
    // says why.
    boards.push({
      ...board('내 계좌', 1, []),
      cells: [
        {
          ...cell(
            '현금 ' + (masked ? '???' : won(player.balance)),
            '피스 ' + String(purse(game, player.id)) + '개',
            'ivory',
          ),
          ...(masked ? { caption: '시크릿 종목을 갖고 있거나 거래해 가려졌어요' } : {}),
        },
      ],
      style: 'market-account',
      keep: true,
      role: 'table',
    });
    if (actionable && selected !== undefined) {
      const open = visible(game, selected);
      const held = at(player.holdings, selected);
      const affordable = Math.floor(player.balance / at(game.quotes, selected));
      const hint = open && !masked;
      const controls: ViewControl[] = [
        // While the number entry of an order is open, its button closes the entry again without ordering.
        player.order === 'buy'
          ? control('매수 입력 닫기', { type: 'focus', stock: selected }, undefined, 'mint')
          : {
              ...control(
                '매수 주문',
                { type: 'order', stock: selected, side: 'buy' },
                hint ? '최대 ' + text(affordable) + '주' : '현금이 모자라면 실패',
                'mint',
              ),
              disabled: hint && !affordable,
            },
        player.order === 'sell'
          ? control('매도 입력 닫기', { type: 'focus', stock: selected }, undefined, 'amber')
          : {
              ...control(
                '매도 주문',
                { type: 'order', stock: selected, side: 'sell' },
                '보유 ' + text(held) + '주',
                'amber',
              ),
              disabled: !held,
            },
      ];
      if (hint && affordable) {
        controls.push(
          control(
            '살 수 있는 만큼 매수',
            { type: 'buy', stock: selected, count: Math.min(MAX_ORDER, affordable) },
            text(Math.min(MAX_ORDER, affordable)) + '주',
            'mint',
          ),
        );
      }
      if (held) {
        controls.push(
          control(
            '전량 매도',
            { type: 'sell', stock: selected, count: Math.min(MAX_ORDER, held) },
            text(held) + '주',
            'amber',
          ),
        );
      }
      if (player.seal && game.round < game.limit) {
        controls.push(
          control(
            '시크릿 걸기',
            { type: 'seal', stock: selected },
            '게임 중 한 번 · 다음 라운드부터 2라운드',
            'purple',
          ),
        );
      }
      if (
        game.round <= PIECE_ROUNDS &&
        level < REVEALS.length &&
        (player.research[selected] ?? 0) <= level &&
        purse(game, player.id) > 0
      ) {
        controls.push(
          control(
            '피스 1개로 다음 공개 정보 미리 보기',
            { type: 'research', stock: selected },
            '나만 확인',
            'gold',
          ),
        );
      }
      groups.push({
        label:
          at(labels, selected) +
          ' 주문 창구' +
          (open ? '' : ' · 시크릿 중이라 가격을 모른 채 거래해요'),
        style: 'market-order',
        controls,
      });
      const max =
        player.order === 'buy'
          ? hint
            ? Math.min(MAX_ORDER, affordable)
            : MAX_ORDER
          : Math.min(MAX_ORDER, held);
      if (player.order && max) {
        entry = {
          label: at(labels, selected) + (player.order === 'buy' ? ' 매수' : ' 매도') + ' 주수',
          type: 'number',
          min: 1,
          max,
          value: 1,
          action: { type: player.order, stock: selected },
          field: 'count',
          submitLabel: player.order === 'buy' ? '매수 주문 실행' : '매도 주문 실행',
        };
      }
      const desk: ViewControl[] = [control('이번 라운드 거래 마치기', { type: 'ready' })];
      if (game.round <= PIECE_ROUNDS && purse(game, player.id) > 0) {
        desk.push(
          control('피스 1개를 현금으로', { type: 'exchange' }, '+' + won(PIECE_CASH), 'gold'),
        );
      }
      groups.push({ label: '거래 데스크', style: 'market-desk', controls: desk });
    }
  }
  // The rule of the stock I am about to trade, beside my order window, with what a piece let me alone see of it, and
  // under it the rule facts that decide when to spend a piece, as plain figures. A spectator gets the facts alone.
  // It is kept on the table, never folded behind a chip.
  if (!finished) {
    const next = REVEALS.find((threshold) => threshold > game.round);
    const rewards = [...REWARDS]
      .reverse()
      .map(
        ([floor, reward], index) =>
          manwon(floor) + ' 이상 ' + (index ? '' : '피스 ') + String(reward) + '개',
      )
      .join(' · ');
    const facts: ViewCell = {
      ...cell(
        (next ? '다음 규칙 공개 ' + String(next) + '라운드' : '규칙 모두 공개') +
          ' · 피스 사용 ' +
          String(PIECE_ROUNDS) +
          '라운드까지 · 최종 자산 ' +
          rewards +
          ' · 누구든 ' +
          manwon(PRIZE_ASSETS) +
          ' 이상이면 상금의 징표',
        // The same facts as one row of short terms, which a short phone shows instead (match.css); there the round of
        // the next opening stands in the rule's legend.
        '피스 ' +
          String(PIECE_ROUNDS) +
          'R까지 · 자산 ' +
          [...REWARDS]
            .reverse()
            .map(([floor]) => man(floor).replace(/만$/, ''))
            .join('/') +
          '만→피스 ' +
          [...REWARDS]
            .reverse()
            .map(([, reward]) => String(reward))
            .join('/') +
          ' · ' +
          man(PRIZE_ASSETS) +
          ' 징표',
        'muted',
      ),
      role: 'facts',
    };
    const own = player ? Math.max(level, player.research[selected ?? 0] ?? 0) : level;
    // The legend says when the ■ parts open (the stage after what I can see), when what a piece showed me alone opens
    // to everyone if nothing is left closed for me, or that every part is open.
    const legend =
      own < REVEALS.length
        ? ' · ■ ' +
          String(at(REVEALS, own)) +
          'R 공개' +
          (own + 1 < REVEALS.length ? ' · □ 그다음 공개' : '')
        : own > level
          ? ' · 「」 ' + String(at(REVEALS, level)) + 'R 공개'
          : ' · 모두 공개';
    boards.push({
      ...board(
        player
          ? at(labels, selected ?? 0) +
              ' 규칙' +
              legend +
              (own > level ? ' · 「」 나만 본 부분' : '')
          : '거래소 안내',
        1,
        [],
      ),
      cells: player
        ? [
            {
              ...cell(
                marked(at(game.rules, selected ?? 0), level, own),
                null,
                own > level ? 'gold' : 'paper',
              ),
              role: 'rule',
            },
            facts,
          ]
        : [facts],
      style: 'market-rule',
      keep: true,
      role: 'table',
    });
  }
  boards.push({
    ...board('주가 변동 규칙 · ■ 다음에 공개될 부분 · □ 그 뒤에 공개될 부분', 1, []),
    cells: game.rules.map((rule, index) => {
      const own = finished ? level : Math.max(level, player?.research[index] ?? 0);
      return cell(at(labels, index), sentence(rule, own), own > level ? 'gold' : 'paper');
    }),
  });
  boards.push({
    ...board(
      (finished ? '최종 자산 순위' : String(game.round) + '라운드 자산 순위') +
        (secret ? ' · 시크릿 중에는 순위만 공개' : ''),
      3,
      [],
    ),
    cells: sheet.ranks.map((row, index) =>
      cell(
        String(index + 1) + '위 ' + row.name,
        row.left ? '자리 비움' : secret ? '자산 ???' : won(row.value),
        row.id === id ? 'selected' : 'gold',
      ),
    ),
  });
  if (player?.trades.length) {
    boards.push(
      board(
        '내 주문 기록',
        2,
        player.trades.map((line) => cell(line, null, 'paper')),
      ),
    );
  }
  const next = REVEALS.find((threshold) => threshold > game.round);
  return {
    title: finished
      ? '미스터리 거래소 · 최종 결산'
      : '미스터리 거래소 · ' + String(game.round) + '/' + String(game.limit) + '라운드',
    layout: 'market',
    phase: game.phase,
    dueAt: game.dueAt,
    boards,
    groups,
    entry,
    help: finished
      ? '24라운드가 끝나 마지막 주가로 자산을 계산했어요. 모든 규칙을 공개해요.' +
        (game.result?.prizeToken
          ? ' 최종 자산 ' + won(PRIZE_ASSETS) + ' 이상인 사람이 나와 상금의 징표를 얻었어요.'
          : '')
      : !player
        ? '관전 중이에요. 공개된 시세와 순위만 볼 수 있어요.'
        : player.ready
          ? '모두 거래를 마치거나 5분이 지나면 다음 라운드가 열려요.'
          : blinded(game, player)
            ? '시크릿 종목을 갖고 있거나 거래해서 내 현금이 가려졌어요. 그 종목의 시크릿이 풀리면 다시 보여요. 현금이 모자란 매수 주문은 실패해요.'
            : '종목을 눌러 사고팔아요. 주가는 라운드가 끝날 때 숨은 규칙대로 바뀌고, 다음 라운드가 열리면 매수·매도량과 보유 총량, 자산 순위가 공개돼요. ' +
              (next ? String(next) + '라운드에 규칙이 더 열려요. ' : '모든 규칙이 공개됐어요. ') +
              (game.round <= PIECE_ROUNDS
                ? '피스는 ' + String(PIECE_ROUNDS) + '라운드까지만 쓸 수 있어요.'
                : '피스는 더 쓸 수 없어요.') +
              ' 누구든 최종 자산이 ' +
              won(PRIZE_ASSETS) +
              ' 이상이면 상금의 징표를 얻어요.',
  };
}

/** When `advance` must run next: the round limit or the next waiting computer seat's trade. */
function stepOf(game: MarketState, now: Millis): Step<MarketState> {
  if (game.phase !== 'trade') return { state: game, deadline: null };
  const wakes = game.players
    .filter((player) => player.bot && !player.ready)
    .map((player) => botDueAt(game, player));
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface MarketRoomResult {
  scores: number[];
  messages: (string | null)[];
  pieces: number[];
}

const engine: GameEngine<MarketState, MarketAction, MarketView, MarketOptions> & {
  result(state: MarketState): MarketRoomResult | null;
} = {
  id: 'market',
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
    leave(game, seatId(seat), now);
    return stepOf(game, now);
  },
  view,
  /** The room's result by seat index: scores and messages as the legacy result, the pieces of the final standing. */
  result(state) {
    const { result } = state;
    const room = resultBySeat(result, state.players.length);
    if (!result || !room) return null;
    return {
      ...room,
      pieces: state.players.map((player) => result.pieces[player.id] ?? 0),
    };
  },
};

export default engine;
