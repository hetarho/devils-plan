// HIT, STAY and Gem Black Market reference players (GAMES-20): scripted stand-ins for an average player who has learned
// the rules. Each decides only from the view of its own seat (the public cards, its own hand or holding and the public
// record) and acts only through the moves that view offers. It imports no decision code from the game modules. Both
// act as soon as their move is due; time does not decide either game.
// Ported from games/calibration/reference-cards-trade.mjs.
//
// HIT, STAY rules (`createHitReference`)
// - Deck: the public rules' 35 cards, seven −1 and k copies of 8 − k for k = 1…7 (seven 1s down to one 7). Unseen
//   cards are that deck less its own hand and drawn cards and every card face up on the table (`hit-table` seats).
// - Reveal: it turns up a random one of its three cards (the rule names no preference).
// - Hit or stay: its bust chance is the share of unseen cards that would leave its total above the limit. It hits
//   while that chance is below one half and stays otherwise.
// - Best-hand chance p: 200 seeded samples deal each active rival's hidden cards from the unseen cards; p is the share
//   of samples in which its current total wins the showdown (closest to the limit without passing it, more cards on
//   a tie, a split counting by its share). Before the draw it reads the current totals the same way.
// - Bet or call: the stake it wants this betting round is round(p × pot). It folds when calling costs more than
//   p × pot; an opening bet of one chip is the call of an unopened round. It raises to the stake it wants, within
//   the table's ceiling, when that is above the current bet, and calls otherwise.
// - Seeded noise: about 15% of decisions pick a random legal move: a reveal, hit or stay, or among call, fold, the
//   one-chip bet, the maximum and a raise of a random size.
//
// Gem Black Market rules (`createGemReference`)
// - Knowledge: its own card on its turn, its own sightings (`table.me.seen`: the dealt card, cards it placed or gave
//   away) and the public exchange record (`table.history`). A sighting holds until a later public exchange touches that
//   market slot or seat. Everything else it reads at the odds of the unaccounted cards of `table.deck`.
// - Trade: every exchange is rated by the round score of the card it would then hold: value × the buyer columns of
//   that gem, a bomb its own value. A market exchange puts its own card into that slot, so a buyer column it gives a
//   matching card counts for it. It takes the best rating, a seeded pick among equals. This trades toward the gem it
//   holds that matches a buyer column, gives up the card it values least and accepts an exchange that raises its count.
// - Peek: it never pays a piece to look at a market card. Pieces are the match reward, and the rule names no peek.
// - Bid: the first-seat auction comes before any card is dealt, so no collection gains a known score from it and it
//   bids 0. Round end: it confirms at once.
// - Seeded noise: about 15% of exchanges and bids pick a random legal one.

import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, seatId, type Random } from './random.ts';

export const noise = 0.15;
const samples = 200;
const hitDeck: number[] = [
  ...Array<number>(7).fill(-1),
  ...Array.from({ length: 7 }, (_, index) => Array<number>(7 - index).fill(index + 1)).flat(),
];
const number = (text: unknown): number => Number(String(text).replace('−', '-'));

type Move = Record<string, unknown> & { type?: string };
interface Control {
  action?: Move;
  disabled?: boolean;
}
interface HitCard {
  face: string | null;
  drawn?: boolean;
}
interface HitSeat {
  me?: boolean;
  state?: string;
  bet?: number;
}
interface BoardCell {
  role?: string;
  text?: string;
  seat?: HitSeat;
  cards: HitCard[];
  drag?: Move;
}
interface Board {
  label: string;
  style?: string;
  cells: BoardCell[];
}

interface TradeView {
  phase?: string;
  title?: string;
  groups?: { controls?: Control[] }[];
  boards?: Board[];
  entry?: { action: Move; field: string; min: number; max: number };
  table?: GemTable;
}

const controls = (view: TradeView): Move[] =>
  (view.groups ?? [])
    .flatMap((group) => group.controls ?? [])
    .flatMap((control) => (control.action ? [control.action] : []));

const minus = <T>(pool: readonly T[], cards: readonly T[]): T[] => {
  const rest = [...pool];
  for (const card of cards) {
    const index = rest.indexOf(card);
    if (index >= 0) rest.splice(index, 1);
  }
  return rest;
};

interface HitRead {
  mine: number[];
  drawn: number;
  total: number;
  bound: number;
  pot: number;
  rivals: { shown: number[]; hidden: number; drawn: number }[];
  unseen: number[];
  myBet: number;
  wager: number;
}

const sum = (values: readonly number[]): number => values.reduce((total, card) => total + card, 0);

// HIT, STAY: what the seat's view shows. Hidden faces are null; the seat's own cards come from its private board.
function readHit(view: TradeView): HitRead {
  const boards = view.boards ?? [];
  const own = boards.find((entry) => entry.label.startsWith('내 카드'));
  const table = boards.find((entry) => entry.style === 'hit-table');
  const gauge = boards.find((entry) => entry.style === 'hit-gauge');
  const role = (name: string): BoardCell | undefined =>
    gauge?.cells.find((cell) => cell.role === name);
  const mine = own ? own.cells.map((cell) => number(cell.text)) : [];
  const seats = (table?.cells ?? []).map((cell) => ({ ...cell.seat, cards: cell.cards }));
  const rivals = seats.filter(
    (seat) =>
      !seat.me && seat.cards.length && !['folded', 'out', 'left'].includes(seat.state ?? ''),
  );
  const faces = (cards: HitCard[]): number[] =>
    cards.filter((card) => card.face !== null).map((card) => number(card.face));
  const shown = seats.filter((seat) => !seat.me).flatMap((seat) => faces(seat.cards));
  return {
    mine,
    drawn: mine.slice(3).length,
    total: sum(mine),
    bound: number(role('limit')?.text),
    pot: parseInt(role('pot')?.text ?? '', 10),
    rivals: rivals.map((seat) => ({
      shown: faces(seat.cards),
      hidden: seat.cards.filter((card) => card.face === null).length,
      drawn: seat.cards.filter((card) => card.drawn).length,
    })),
    unseen: minus(hitDeck, [...mine, ...shown]),
    myBet: seats.find((seat) => seat.me)?.bet ?? 0,
    wager: Math.max(0, ...seats.map((seat) => seat.bet ?? 0)),
  };
}

function bestHandChance(read: HitRead, random: Random): number {
  let wins = 0;
  for (let sample = 0; sample < samples; sample += 1) {
    const deck = random.shuffle(read.unseen);
    const hands: { total: number; drawn: number; me?: boolean }[] = [
      { total: read.total, drawn: read.drawn, me: true },
    ];
    for (const rival of read.rivals) {
      const hidden = deck.splice(0, rival.hidden);
      hands.push({ total: sum([...rival.shown, ...hidden]), drawn: rival.drawn });
    }
    const legal = hands.filter((hand) => hand.total <= read.bound);
    let winners = hands;
    if (legal.length) {
      const top = Math.max(...legal.map((hand) => hand.total));
      const closest = legal.filter((hand) => hand.total === top);
      const most = Math.max(...closest.map((hand) => hand.drawn));
      winners = closest.filter((hand) => hand.drawn === most);
    }
    if (winners.some((hand) => hand.me)) wins += 1 / winners.length;
  }
  return wins / samples;
}

export function createHitReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const view = rawView as TradeView;
      const options = controls(view);
      const reveal = (view.boards ?? [])
        .flatMap((entry) => entry.cells)
        .flatMap((cell) => (cell.drag?.type === 'reveal' ? [cell.drag] : []));
      if (reveal.length) return { at: now, move: random.pick(reveal) };
      if (!options.length) return null;
      if (random.int(0, 99) < noise * 100) {
        const choices: Move[] = [...options];
        if (view.entry) {
          choices.push({
            ...view.entry.action,
            [view.entry.field]: random.int(view.entry.min, view.entry.max),
          });
        }
        return { at: now, move: random.pick(choices) };
      }
      const read = readHit(view);
      if (view.phase === 'draw') {
        const bust =
          read.unseen.filter((card) => read.total + card > read.bound).length / read.unseen.length;
        const hit = options.find((action) => action.type === 'hit');
        return { at: now, move: hit && bust < 0.5 ? hit : { type: 'stay' } };
      }
      const share = bestHandChance(read, random) * read.pot;
      const due = read.wager ? read.wager - read.myBet : 1;
      if (due > share) return { at: now, move: { type: 'fold' } };
      const wanted = Math.round(share);
      if (view.entry && wanted > read.wager) {
        return {
          at: now,
          move: {
            type: 'raise',
            amount: Math.min(view.entry.max, Math.max(view.entry.min, wanted)),
          },
        };
      }
      return { at: now, move: read.wager ? { type: 'call' } : { type: 'raise', amount: 1 } };
    },
  };
}

// Gem Black Market: where each card is known to be now. `history[i]` is exchange i + 1 of the round, and a sighting at
// step s was made before exchange s (`peek`) or by exchange s itself (`placed`, `gave`, `received`, `turn`, `dealt`).
interface GemCard {
  kind: number;
  value: number;
}
interface Sighting extends GemCard {
  how: string;
  step: number;
  position?: number;
  seat?: string;
}
interface HistoryEntry {
  position?: number;
  actor?: string;
  target?: string;
}
interface GemTable {
  me?: {
    canBid?: boolean;
    isTurn?: boolean;
    card: GemCard;
    seen: Sighting[];
  };
  history: HistoryEntry[];
  deck: number[][];
}

const key = (card: GemCard): string => `${String(card.kind)}:${String(card.value)}`;

function knownPlaces(table: GemTable, id: string) {
  const slots = new Map<number, GemCard>();
  const seats = new Map<string, GemCard>();
  for (const sighting of table.me?.seen ?? []) {
    const from = sighting.how === 'peek' ? sighting.step - 1 : sighting.step;
    const touched = (entry: HistoryEntry): boolean =>
      sighting.position !== undefined
        ? entry.position === sighting.position
        : entry.actor === sighting.seat || entry.target === sighting.seat;
    if (table.history.slice(Math.max(0, from)).some(touched)) continue;
    const card = { kind: sighting.kind, value: sighting.value };
    if (sighting.position !== undefined) slots.set(sighting.position, card);
    else if (sighting.seat !== undefined && sighting.seat !== id) seats.set(sighting.seat, card);
  }
  return { slots, seats };
}

export function createGemReference(seat: number, seed: number): Reference {
  const id = seatId(seat);
  const random = randomSource(seed);
  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const view = rawView as TradeView;
      const { table } = view;
      const options = controls(view);
      if (!table?.me) return null;
      if (table.me.canBid) {
        const bids = options.filter((action) => action.type === 'bid');
        return {
          at: now,
          move: random.int(0, 99) < noise * 100 ? random.pick(bids) : { type: 'bid', amount: 0 },
        };
      }
      const confirm = options.find((action) => action.type === 'confirm');
      if (confirm) return { at: now, move: confirm };
      if (!table.me.isTurn) return null;
      const trades = options.filter(
        (action) => action.type === 'trade-seat' || action.type === 'trade-market',
      );
      if (random.int(0, 99) < noise * 100) return { at: now, move: random.pick(trades) };
      const mine = table.me.card;
      const { slots, seats } = knownPlaces(table, id);
      const deck: GemCard[] = table.deck.flatMap((values, kind) =>
        (kind === 4 ? [-6, -4] : values).map((value) => ({ kind, value })),
      );
      const pool = minus(deck.map(key), [mine, ...slots.values(), ...seats.values()].map(key)).map(
        (text) => {
          const [kind = 0, value = 0] = text.split(':').map(Number);
          return { kind, value };
        },
      );
      const odds = (kind: number): number =>
        pool.length ? pool.filter((card) => card.kind === kind).length / pool.length : 0;
      // Round score of holding `card` with the buyer columns `buyers` (a known card or null for unknown).
      const score = (card: GemCard, buyers: (GemCard | null)[]): number =>
        card.kind === 4
          ? card.value
          : card.value *
            buyers.reduce(
              (count: number, slot) =>
                count + (slot ? Number(slot.kind === card.kind) : odds(card.kind)),
              0,
            );
      const expect = (known: GemCard | undefined, buyers: (GemCard | null)[]): number =>
        known
          ? score(known, buyers)
          : pool.length
            ? pool.reduce((total, card) => total + score(card, buyers), 0) / pool.length
            : 0;
      const buyers = [0, 1, 2].map((position) => slots.get(position) ?? null);
      const rated = trades.map((action) => {
        if (action.type === 'trade-seat') {
          return { action, value: expect(seats.get(String(action.target)), buyers) };
        }
        const after = buyers.map((slot, position) => (position === action.position ? mine : slot));
        return { action, value: expect(slots.get(Number(action.position)), after) };
      });
      const best = Math.max(...rated.map((row) => row.value));
      return { at: now, move: random.pick(rated.filter((row) => row.value === best)).action };
    },
  };
}
