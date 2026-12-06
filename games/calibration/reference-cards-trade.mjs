// HIT, STAY and Gem Black Market reference players (GAMES-20): scripted stand-ins for an average player who has learned
// the rules. Each decides only from `rules.view(game, id, now)` of its own seat (the public cards, its own hand or
// holding and the public record) and acts only through the moves that view offers. It imports no decision code from
// the game modules. Both act as soon as their move is due; time does not decide either game.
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

import { randomSource } from "../toolkit.mjs";

export const noise = .15;
const samples = 200;
const hitDeck = [...Array(7).fill(-1), ...Array.from({ length: 7 }, (_, index) => Array(7 - index).fill(index + 1)).flat()];
const number = text => Number(String(text).replace("−", "-"));
const controls = view => (view.groups ?? []).flatMap(group => group.controls ?? []).filter(control => control.action);
const minus = (pool, cards) => {
  const rest = [...pool];
  for (const card of cards) {
    const index = rest.indexOf(card);
    if (index >= 0) rest.splice(index, 1);
  }
  return rest;
};

// HIT, STAY: what the seat's view shows. Hidden faces are null; the seat's own cards come from its private board.
function readHit(view) {
  const boards = view.boards ?? [];
  const own = boards.find(entry => entry.label.startsWith("내 카드"));
  const table = boards.find(entry => entry.style === "hit-table");
  const gauge = boards.find(entry => entry.style === "hit-gauge");
  const role = name => gauge?.cells.find(cell => cell.role === name);
  const mine = own ? own.cells.map(cell => number(cell.text)) : [];
  const drawnMine = mine.slice(3);
  const seats = table.cells.map(cell => ({ ...cell.seat, cards: cell.cards }));
  const rivals = seats.filter(seat => !seat.me && seat.cards.length && !["folded", "out", "left"].includes(seat.state));
  const shown = seats.filter(seat => !seat.me).flatMap(seat => seat.cards.filter(card => card.face !== null).map(card => number(card.face)));
  return {
    mine, drawn: drawnMine.length, total: mine.reduce((sum, card) => sum + card, 0),
    bound: number(role("limit").text), pot: parseInt(role("pot").text, 10),
    rivals: rivals.map(seat => ({ shown: seat.cards.filter(card => card.face !== null).map(card => number(card.face)),
      hidden: seat.cards.filter(card => card.face === null).length, drawn: seat.cards.filter(card => card.drawn).length })),
    unseen: minus(hitDeck, [...mine, ...shown]),
    myBet: seats.find(seat => seat.me)?.bet ?? 0,
    wager: Math.max(0, ...seats.map(seat => seat.bet ?? 0)),
  };
}

function bestHandChance(read, random) {
  let wins = 0;
  for (let sample = 0; sample < samples; sample += 1) {
    const deck = random.shuffle(read.unseen);
    const hands = [{ total: read.total, drawn: read.drawn, me: true }];
    for (const rival of read.rivals) {
      const hidden = deck.splice(0, rival.hidden);
      hands.push({ total: [...rival.shown, ...hidden].reduce((sum, card) => sum + card, 0), drawn: rival.drawn });
    }
    const legal = hands.filter(hand => hand.total <= read.bound);
    let winners = hands;
    if (legal.length) {
      const top = Math.max(...legal.map(hand => hand.total));
      const closest = legal.filter(hand => hand.total === top);
      const most = Math.max(...closest.map(hand => hand.drawn));
      winners = closest.filter(hand => hand.drawn === most);
    }
    if (winners.some(hand => hand.me)) wins += 1 / winners.length;
  }
  return wins / samples;
}

export function createHitReference(id, seed) {
  const random = randomSource(seed);
  return {
    plan(view, now) {
      const options = controls(view).map(control => control.action);
      const reveal = (view.boards ?? []).flatMap(entry => entry.cells ?? []).filter(cell => cell.drag?.type === "reveal").map(cell => cell.drag);
      if (reveal.length) return { at: now, move: random.pick(reveal) };
      if (!options.length) return null;
      if (random.int(0, 99) < noise * 100) {
        const choices = [...options];
        if (view.entry) choices.push({ ...view.entry.action, [view.entry.field]: random.int(view.entry.min, view.entry.max) });
        return { at: now, move: random.pick(choices) };
      }
      const read = readHit(view);
      if (view.phase === "draw") {
        const bust = read.unseen.filter(card => read.total + card > read.bound).length / read.unseen.length;
        const hit = options.find(action => action.type === "hit");
        return { at: now, move: hit && bust < .5 ? hit : { type: "stay" } };
      }
      const share = bestHandChance(read, random) * read.pot;
      const due = read.wager ? read.wager - read.myBet : 1;
      if (due > share) return { at: now, move: { type: "fold" } };
      const wanted = Math.round(share);
      if (view.entry && wanted > read.wager) {
        return { at: now, move: { type: "raise", amount: Math.min(view.entry.max, Math.max(view.entry.min, wanted)) } };
      }
      return { at: now, move: read.wager ? { type: "call" } : { type: "raise", amount: 1 } };
    },
  };
}

// Gem Black Market: where each card is known to be now. `history[i]` is exchange i + 1 of the round, and a sighting at
// step s was made before exchange s (`peek`) or by exchange s itself (`placed`, `gave`, `received`, `turn`, `dealt`).
const key = card => card.kind + ":" + card.value;

function knownPlaces(table, id) {
  const slots = new Map();
  const seats = new Map();
  const touched = (entry, place) => place.position !== undefined ? entry.position === place.position :
    entry.actor === place.seat || entry.target === place.seat;
  for (const sighting of table.me.seen) {
    const from = sighting.how === "peek" ? sighting.step - 1 : sighting.step;
    if (table.history.slice(Math.max(0, from)).some(entry => touched(entry, sighting))) continue;
    const card = { kind: sighting.kind, value: sighting.value };
    if (sighting.position !== undefined) slots.set(sighting.position, card);
    else if (sighting.seat !== id) seats.set(sighting.seat, card);
  }
  return { slots, seats };
}

export function createGemReference(id, seed) {
  const random = randomSource(seed);
  return {
    plan(view, now) {
      const { table } = view;
      const options = controls(view).map(control => control.action);
      if (!table.me) return null;
      if (table.me.canBid) {
        const bids = options.filter(action => action.type === "bid");
        return { at: now, move: random.int(0, 99) < noise * 100 ? random.pick(bids) : { type: "bid", amount: 0 } };
      }
      const confirm = options.find(action => action.type === "confirm");
      if (confirm) return { at: now, move: confirm };
      if (!table.me.isTurn) return null;
      const trades = options.filter(action => action.type === "trade-seat" || action.type === "trade-market");
      if (random.int(0, 99) < noise * 100) return { at: now, move: random.pick(trades) };
      const mine = table.me.card;
      const { slots, seats } = knownPlaces(table, id);
      const deck = table.deck.flatMap((values, kind) => (kind === 4 ? [-6, -4] : values).map(value => ({ kind, value })));
      const pool = minus(deck.map(key), [mine, ...slots.values(), ...seats.values()].map(key))
        .map(text => ({ kind: Number(text.split(":")[0]), value: Number(text.split(":")[1]) }));
      const odds = kind => pool.length ? pool.filter(card => card.kind === kind).length / pool.length : 0;
      // Round score of holding `card` with the buyer columns `buyers` (a known card or null for unknown).
      const score = (card, buyers) => card.kind === 4 ? card.value :
        card.value * buyers.reduce((count, slot) => count + (slot ? Number(slot.kind === card.kind) : odds(card.kind)), 0);
      const expect = (known, buyers) => known ? score(known, buyers) :
        pool.length ? pool.reduce((total, card) => total + score(card, buyers), 0) / pool.length : 0;
      const buyers = [0, 1, 2].map(position => slots.get(position) ?? null);
      const rated = trades.map(action => {
        if (action.type === "trade-seat") return { action, value: expect(seats.get(action.target), buyers) };
        const after = buyers.map((slot, position) => position === action.position ? mine : slot);
        return { action, value: expect(slots.get(action.position), after) };
      });
      const best = Math.max(...rated.map(row => row.value));
      return { at: now, move: random.pick(rated.filter(row => row.value === best)).action };
    },
  };
}
