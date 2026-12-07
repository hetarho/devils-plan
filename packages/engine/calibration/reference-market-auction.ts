// Mystery Exchange and Auction Bingo reference players (GAMES-20): scripted stand-ins for an average player who has
// learned the rules. Each decides only from the view of its own seat (the public quotes and record, the rule
// sentences as far as they are disclosed to it, its own account or purse) and acts only through the moves that view
// offers: a market cell's or a control's action, the entry's action with its count, a coin's drag action. It imports
// no decision code from the game modules. Both act as soon as their move is due; time decides neither game.
// Ported from games/calibration/reference-market-auction.mjs.
//
// Mystery Exchange rules (`createMarketReference`)
// - Research: from its own view it spends its pieces on research while the research control is offered, in rounds 1–5,
//   each on a random open stock. The research result is the longer rule sentence its own view then shows.
// - Signals per open stock, read once at the start of each round: the rule sign is the sign of the signed figures
//   (`+150원`, `−8%`) its view of that stock's rule sentence discloses, when all of them agree and the disclosed sentence
//   has no "otherwise" branch (그렇지 않으면): a conditional sentence names no sure direction.
//   A clause that follows a comma and is still hidden (■, □) may be that branch, so a sentence with one names no
//   sure direction either. (T104 correction: the reference read `+1200원, ■■■ ■■■■ …`, a band rule whose condition
//   and otherwise branch were still hidden, as a sure rise in rounds 1–4.)
//   The price sign is the last move on the quote board (▲ up, ▼ down). Its signal is the rule sign, or the price sign
//   when the rule shows none. A sealed stock (`???`) has no signal.
// - Trades, in this order each round: it sells every share of a held stock whose signal points down, then buys each
//   stock whose signal points up, in a seeded order, with `share` (40%) of the cash its account shows at that moment.
//   A buy goes through the order control and the entry's count. With its cash hidden it buys nothing. Then it ends the
//   round. It never seals a stock and never changes a piece into cash, except by noise.
// - Seeded noise: about 15% of the trades it plans are replaced by a random legal one: a buy of a random open stock at
//   the same share, a sale of all of a random holding, a seal or a piece changed into cash.
//
// Auction Bingo rules (`createAuctionReference`)
// - Tally: the shapes it thinks it won, from its own bids and the public record, as a player can tell them: a posted
//   price equal to its bid wins that lot's count, a secret price wins it when it was the only name on the lot and half
//   of it when its bid beat every posted price, and nothing otherwise.
// - Lines: each of the eight bingo lines of the public card needs its three shapes. A line's gap is what it still
//   needs after the tally, counted line by line. Its longest open line is an unfinished line with the smallest gap.
// - Name: it names the shape that line still needs most, a seeded pick among equals. With every line full it names
//   the shape with the most uncovered cells.
// - Bid: when nobody else named its lot it bids its smallest coin. Otherwise the lot's value is the number of open lines
//   that still need that shape, at most four, and it bids up to purse ÷ rounds left (this one included) × (1 + value)
//   ÷ 3, at least one coin, with the coins whose total comes closest under that, keeping one coin for every later
//   round. With no coin left it changes a piece into a 1-won coin, then passes.
// - Placement: the server arranges every seat's won shapes for the most lines at the end, so it places nothing itself.
// - Seeded noise: about 15% of its names and bids are random legal ones: a random shape, a random set of its coins
//   that keeps one coin for every later round.

import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, seatId, type Random } from './random.ts';

export const noise = 0.15;
export const share = 0.4;
const RESEARCH_ROUNDS = 5;

type Move = Record<string, unknown> & {
  type?: string;
  stock?: number;
  side?: string;
  shape?: number;
  coin?: unknown;
};
interface Control {
  action?: Move;
  disabled?: boolean;
}
interface Cell {
  detail: string;
  action?: Move;
  drag?: Move;
  tone?: string;
}
interface Board {
  label: string;
  cells: Cell[];
}
interface MarketView {
  title: string;
  groups?: { controls?: Control[] }[];
  boards: Board[];
  entry?: { action: Move; field: string; max: number };
}

const controls = (view: { groups?: { controls?: Control[] }[] }): Control[] =>
  (view.groups ?? [])
    .flatMap((group) => group.controls ?? [])
    .filter((control) => control.action && !control.disabled);
const findControl = (
  view: { groups?: { controls?: Control[] }[] },
  test: (action: Move) => boolean,
): Move | undefined =>
  controls(view).find((control) => control.action && test(control.action))?.action;
const amount = (text: unknown): number => Number(String(text).replace(/[^\d]/g, ''));
const required = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
};

interface Stock {
  index: number;
  open: boolean;
  focus: Move | undefined;
  selected: boolean;
  price: number | null;
  held: number;
  signal: number;
}
interface MarketRead {
  round: number;
  cash: number | null;
  pieces: number;
  stocks: Stock[];
}

// Mystery Exchange: the quote board, the seat's account and its view of the rule sentences.
function readMarket(view: MarketView): MarketRead {
  const quotes = required(view.boards[0], 'quote board');
  const account = required(view.boards[1], 'account board');
  const rules = required(
    view.boards.find((entry) => entry.label.startsWith('주가 변동 규칙')),
    'rule board',
  );
  const round = Number(/(\d+)\/\d+라운드/.exec(view.title)?.[1] ?? 0);
  const cash = /현금 ([\d,]+)원/.exec(account.label);
  const stocks = quotes.cells.map((entry, index): Stock => {
    const open = !entry.detail.startsWith('???');
    const sentence = required(rules.cells[index], 'rule sentence').detail;
    const signed = sentence
      .split(/\s+/)
      .filter((token) => /^[+−]\d/.test(token))
      .map((token) => (token.startsWith('+') ? 1 : -1));
    // A sentence with an "otherwise" branch (그렇지 않으면), shown or possibly still hidden after a comma, is
    // conditional: its disclosed figures name no sure direction.
    const branch = sentence.includes('그렇지') || /,\s*[■□]/.test(sentence);
    const first = signed[0] ?? 0;
    const ruleSign = !branch && signed.length && signed.every((sign) => sign === first) ? first : 0;
    const priceSign = entry.detail.startsWith('▲') ? 1 : entry.detail.startsWith('▼') ? -1 : 0;
    return {
      index,
      open,
      focus: entry.action,
      selected: entry.tone === 'selected',
      price: open ? amount(entry.detail.split('·')[0]) : null,
      held: amount(required(account.cells[index], 'holding').detail),
      signal: open ? ruleSign || priceSign : 0,
    };
  });
  return {
    round,
    cash: cash?.[1] ? amount(cash[1]) : null,
    pieces: Number(/피스 (\d+)개/.exec(account.label)?.[1] ?? 0),
    stocks,
  };
}

type Step = { kind: string; stock: number } | { kind: 'exchange'; stock?: undefined };

export function createMarketReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  let round = 0;
  let plan: Step[] = [];
  const randomTrade = (read: MarketRead): Step => {
    const open = read.stocks.filter((stock) => stock.open);
    const held = read.stocks.filter((stock) => stock.held);
    const options: Step[] = [
      ...open.map((stock) => ({ kind: 'buy', stock: stock.index })),
      ...held.map((stock) => ({ kind: 'sell', stock: stock.index })),
      ...open.map((stock) => ({ kind: 'seal', stock: stock.index })),
      { kind: 'exchange' },
    ];
    return random.pick(options);
  };
  const intents = (read: MarketRead): Step[] => {
    const steps: Step[] = [];
    if (read.round <= RESEARCH_ROUNDS) {
      const open = read.stocks.filter((stock) => stock.open);
      for (let piece = 0; piece < read.pieces && open.length; piece += 1) {
        steps.push({ kind: 'research', stock: random.pick(open).index });
      }
    }
    for (const stock of read.stocks) {
      if (stock.held && stock.signal < 0) steps.push({ kind: 'sell', stock: stock.index });
    }
    for (const stock of random.shuffle(read.stocks.filter((entry) => entry.signal > 0))) {
      steps.push({ kind: 'buy', stock: stock.index });
    }
    return steps.map((step) => (random.int(0, 99) < noise * 100 ? randomTrade(read) : step));
  };
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as MarketView;
      if (!controls(view).length) return null;
      const read = readMarket(view);
      if (read.round !== round) {
        round = read.round;
        plan = intents(read);
      }
      while (plan.length) {
        const step = required(plan[0], 'step');
        if (step.kind === 'exchange') {
          plan.shift();
          const exchange = findControl(view, (action) => action.type === 'exchange');
          if (exchange) return { at: now, move: exchange };
          continue;
        }
        const stock = required(read.stocks[required(step.stock, 'stock')], 'stock');
        if (!stock.selected) return { at: now, move: stock.focus };
        if (step.kind === 'buy') {
          const count =
            read.cash === null || !stock.price ? 0 : Math.floor((read.cash * share) / stock.price);
          if (
            count &&
            view.entry?.action.type === 'buy' &&
            view.entry.action.stock === step.stock
          ) {
            plan.shift();
            return {
              at: now,
              move: { ...view.entry.action, [view.entry.field]: Math.min(view.entry.max, count) },
            };
          }
          const order =
            count &&
            findControl(view, (action) => action.type === 'order' && action.side === 'buy');
          if (order) return { at: now, move: order };
          plan.shift();
          continue;
        }
        plan.shift();
        const move = findControl(view, (action) => action.type === step.kind);
        if (move) return { at: now, move };
      }
      return { at: now, move: findControl(view, (action) => action.type === 'ready') };
    },
  };
}

// Auction Bingo: the eight bingo lines over the 3×3 card, as cell index masks.
const LINES: readonly (readonly number[])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
const SHAPES = [0, 1, 2];

interface Lot {
  secret?: boolean;
  cost?: number;
  count: number;
}
interface Coin {
  id: unknown;
  value: number;
  loaded: boolean;
}
interface Table {
  card: number[];
  round: number;
  limit: number;
  record: { mine?: { bid?: number; shape: number }; lots: Lot[] }[];
  seats: { id: string; dropped?: boolean; shape?: number }[];
  me?: { canTag?: boolean; bidding?: boolean; coins: Coin[]; shape: number };
}
interface AuctionView {
  table?: Table;
  groups?: { controls?: Control[] }[];
  boards?: { cells?: Cell[] }[];
}

function tally(table: Table): number[] {
  const won = [0, 0, 0];
  for (const { mine, lots } of table.record) {
    if (!mine?.bid) continue;
    const lot = required(lots[mine.shape], 'lot');
    const shown = Math.max(
      0,
      ...lots.filter((entry) => !entry.secret).map((entry) => entry.cost ?? 0),
    );
    const chance = !lot.secret
      ? Number(mine.bid === lot.cost)
      : lot.count === 1
        ? 1
        : mine.bid > shown
          ? 0.5
          : 0;
    won[mine.shape] = (won[mine.shape] ?? 0) + chance * lot.count;
  }
  return won;
}

// What each line still needs per shape after the tally, line by line.
function gaps(card: readonly number[], won: readonly number[]): number[][] {
  return LINES.map((line) =>
    SHAPES.map((shape) =>
      Math.max(0, line.filter((cell) => card[cell] === shape).length - (won[shape] ?? 0)),
    ),
  );
}

function chooseName(table: Table, random: Random): number {
  const won = tally(table);
  const open = gaps(table.card, won)
    .map((need) => ({ need, gap: need.reduce((total, count) => total + count, 0) }))
    .filter((line) => line.gap > 0);
  if (!open.length) {
    const uncovered = SHAPES.map(
      (shape) => table.card.filter((cell) => cell === shape).length - (won[shape] ?? 0),
    );
    return uncovered.indexOf(Math.max(...uncovered));
  }
  const shortest = Math.min(...open.map((line) => line.gap));
  const { need } = random.pick(open.filter((line) => line.gap === shortest));
  const most = Math.max(...need);
  return random.pick(SHAPES.filter((shape) => need[shape] === most));
}

// The coins to bid: the set closest under `target` (at least one coin) using at most `usable` coins.
function coinsFor(coins: readonly Coin[], target: number, usable: number): unknown[] {
  let best: { picked: Coin[]; rank: [number, number, number] } | null = null;
  for (let mask = 1; mask < 1 << coins.length; mask += 1) {
    const picked = coins.filter((_, index) => mask & (1 << index));
    if (picked.length > usable) continue;
    const total = picked.reduce((sum, coin) => sum + coin.value, 0);
    const rank: [number, number, number] = [
      Number(total > target),
      total > target ? -total : total,
      -picked.length,
    ];
    if (
      !best ||
      rank[0] < best.rank[0] ||
      (rank[0] === best.rank[0] &&
        (rank[1] > best.rank[1] || (rank[1] === best.rank[1] && rank[2] > best.rank[2])))
    ) {
      best = { picked, rank };
    }
  }
  if (!best) throw new Error('missing coin set');
  return (best as { picked: Coin[] }).picked.map((coin) => coin.id);
}

function chooseBid(table: Table, id: string, random: Random): unknown[] {
  const me = required(table.me, 'seat');
  const coins = [...me.coins].sort((a, b) => a.value - b.value);
  const later = table.limit - table.round;
  const usable = Math.max(1, coins.length - later);
  if (random.int(0, 99) < noise * 100) {
    return random
      .shuffle(coins)
      .slice(0, random.int(1, usable))
      .map((coin) => coin.id);
  }
  const rivals = table.seats.filter(
    (seat) => seat.id !== id && !seat.dropped && seat.shape === me.shape,
  ).length;
  if (!rivals) return [required(coins[0], 'coin').id];
  const value = Math.min(
    4,
    gaps(table.card, tally(table)).filter((need) => (need[me.shape] ?? 0) > 0).length,
  );
  const purse = coins.reduce((sum, coin) => sum + coin.value, 0);
  const target = Math.max(1, Math.floor(((purse / (later + 1)) * (1 + value)) / 3));
  return coinsFor(coins, target, usable);
}

export function createAuctionReference(seat: number, seed: number): Reference {
  const id = seatId(seat);
  const random = randomSource(seed);
  let wanted: Set<unknown> | null = null;
  let round = 0;
  return {
    plan(raw: unknown, now: Millis): Plan | null {
      const view = raw as AuctionView;
      const { table } = view;
      if (!table?.me) return null;
      const { me } = table;
      if (me.canTag) {
        const shape =
          random.int(0, 99) < noise * 100 ? random.int(0, 2) : chooseName(table, random);
        return {
          at: now,
          move: findControl(view, (action) => action.type === 'tag' && action.shape === shape),
        };
      }
      if (!me.bidding) return null;
      if (!me.coins.length) {
        return {
          at: now,
          move:
            findControl(view, (action) => action.type === 'redeem') ??
            findControl(view, (action) => action.type === 'pass'),
        };
      }
      if (round !== table.round || !wanted) {
        round = table.round;
        wanted = new Set(chooseBid(table, id, random));
      }
      const chosen = wanted;
      const toggle = me.coins.find((coin) => coin.loaded !== chosen.has(coin.id));
      if (toggle) {
        const move = (view.boards ?? [])
          .flatMap((entry) => entry.cells ?? [])
          .map((entry) => entry.drag ?? entry.action)
          .find((action) => action?.type === 'coin' && action.coin === toggle.id);
        return { at: now, move };
      }
      wanted = null;
      return { at: now, move: findControl(view, (action) => action.type === 'bid') };
    },
  };
}
