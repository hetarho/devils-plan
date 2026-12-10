// 하나와 스물 (GAMES-26): two to six seats build equations from dealt cards and bet chips on them. An equation marked
// 하이 is judged by its distance from 20, one marked 로우 by its distance from 1, and 스윙 submits one for each side.
// A site game built on the type of play of the season 1 day 6 main match; the rules and the site rules it adds are in
// spec/ssot/GAMES.md (GAMES-26) and the evidence in spec/reports/261209-legendev.md section 1.
//
// One round runs on the server's clock, in this order:
//   deal     every seat pays the ante and gets a hidden number card and two open cards (a root or a multiply card among
//            them is settled at once: a root brings one more number, a multiply card makes its seat discard)
//   bet 1    check, call, raise or fold, 60 seconds a step
//   deal     one more open card each, then
//   bet 2    the same
//   equation each seat still in secretly marks 하이, 로우 or 스윙 and submits its equation within 90 seconds
//   reveal   everything is public and the pot is paid

import { at } from './shared/required.ts';
import { botLevel } from '../bots.ts';
import { createRng, int, shuffle } from '../rng.ts';
import type { GameEngine, Millis, SeatInfo, Step } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import { THINK_MS, botBet, botDiscard, botSubmit } from './hi-lo/bot.ts';
import {
  HI_LO,
  buildDeck,
  cardKey,
  distanceOf,
  equationText,
  evaluate,
  operatorCards,
  topOf,
  type Card,
  type Contender,
  type Equation,
  type Side,
} from './hi-lo/cards.ts';
import {
  discardable,
  format,
  heldOf,
  type HiLoAction,
  type HiLoOptions,
  type HiLoSeat,
  type HiLoState,
  type HiLoView,
  type Reveal,
  type RevealSeat,
} from './hi-lo/model.ts';
import { view } from './hi-lo/view.ts';

// Everything this file exported before the split keeps its name here, so importers need not change.
export {
  HI_LO,
  TIERS,
  buildDeck,
  allEquations,
  cardKey,
  equationText,
  evaluate,
} from './hi-lo/cards.ts';
export type { Card, Equation, OperatorKind, Side, Tier } from './hi-lo/cards.ts';
export { HI_LO_LEVELS, bestOf } from './hi-lo/bot.ts';
export type { HiLoLevel } from './hi-lo/bot.ts';
export type {
  HiLoAction,
  HiLoOptions,
  HiLoPhase,
  HiLoSeat,
  HiLoState,
  HiLoView,
  Marker,
  Reveal,
  RevealSeat,
} from './hi-lo/model.ts';

export const ENGINE_VERSION = 4;

/** Seats a table holds (GAMES-26). */
export const MIN_SEATS = 2;
export const MAX_SEATS = 6;

// ── the round ────────────────────────────────────────────────────────────────────────────────────────────────

const touch = (game: HiLoState) => {
  game.turn += 1;
};
const live = (game: HiLoState): number[] =>
  game.seats.flatMap((seat, index) => (seat.dealt && !seat.folded ? [index] : []));

/** A computer seat acts after its think time; a person has none. */
function arm(game: HiLoState, index: number, time: Millis): void {
  const seat = at(game.seats, index);
  seat.botAt =
    seat.bot && !seat.left ? time + THINK_MS[botLevel(seat, game.botDifficulty)] : undefined;
}

const drawAny = (game: HiLoState): Card => {
  const card = game.deck.pop();
  if (!card) throw new RangeError('the deck is empty');
  return card;
};

/** One number card from the deck: the draw a hidden card makes, other cards shown and returned until a number. */
function drawNumber(game: HiLoState): Card {
  const indexes = game.deck.flatMap((card, index) => (card.kind === 'number' ? [index] : []));
  const index = at(indexes, int(game.rng, 0, indexes.length - 1));
  return at(game.deck.splice(index, 1), 0);
}

/** Opens a round on top of the pot an earlier round carried, if any. */
function startRound(game: HiLoState, time: Millis): void {
  game.round += 1;
  game.last = null;
  game.deck = shuffle(game.rng, buildDeck());
  game.seats.forEach((seat, index) => {
    seat.dealt = !seat.left && seat.chips >= HI_LO.ante;
    seat.folded = false;
    seat.put = 0;
    seat.hidden = null;
    seat.open = [];
    seat.ops = operatorCards(index);
    seat.submitted = false;
    seat.lost = false;
    seat.marker = undefined;
    seat.equations = [];
    seat.botAt = undefined;
    if (seat.dealt) {
      seat.chips -= HI_LO.ante;
      game.pot += HI_LO.ante;
    }
  });
  const order = tableOrder(game);
  for (const index of order) at(game.seats, index).hidden = drawNumber(game);
  game.dealing = [...order, ...order];
  game.betting = 1;
  game.log.push(`${String(game.round)}라운드 시작`);
  touch(game);
  dealNext(game, time);
}

/** The seats in the round starting at the one that opens: it moves one seat on every round. */
function tableOrder(game: HiLoState): number[] {
  const count = game.seats.length;
  const start = (game.round - 1) % count;
  return Array.from({ length: count }, (_, step) => (start + step) % count).filter(
    (index) => at(game.seats, index).dealt && !at(game.seats, index).folded,
  );
}

/** Deals the queued open cards; stops at a 곱하기 card until its seat has discarded. */
function dealNext(game: HiLoState, time: Millis): void {
  while (game.dealing.length) {
    const index = at(game.dealing, 0);
    game.dealing.shift();
    const seat = at(game.seats, index);
    const card = drawAny(game);
    if (card.kind === 'root') {
      seat.open.push(card, drawNumber(game));
    } else if (card.kind === 'multiply') {
      seat.ops.push(card);
      game.phase = 'discard';
      game.actor = index;
      game.dueAt = time + HI_LO.stepMs;
      arm(game, index, time);
      touch(game);
      return;
    } else {
      seat.open.push(card);
    }
  }
  startBetting(game, time);
}

function startBetting(game: HiLoState, time: Millis): void {
  const inRound = live(game);
  game.bet = 0;
  game.cap = Math.min(...inRound.map((index) => at(game.seats, index).chips));
  game.seats.forEach((seat) => {
    seat.put = 0;
    seat.raised = false;
  });
  // nobody can stake a chip: the step is skipped
  if (game.cap < 1) {
    endBetting(game, time);
    return;
  }
  game.phase = 'bet';
  game.pending = tableOrder(game);
  game.actor = at(game.pending, 0);
  game.dueAt = time + HI_LO.stepMs;
  arm(game, game.actor, time);
  touch(game);
}

function endBetting(game: HiLoState, time: Millis): void {
  game.pending = [];
  game.actor = null;
  if (game.betting === 1) {
    game.betting = 2;
    game.dealing = tableOrder(game);
    dealNext(game, time);
  } else {
    startEquations(game, time);
  }
}

const pay = (game: HiLoState, seat: HiLoSeat, amount: number) => {
  seat.chips -= amount;
  seat.put += amount;
  game.pot += amount;
};

/** The betting step of `index`: check, call, raise or fold. */
function playBet(
  game: HiLoState,
  index: number,
  move: Partial<HiLoAction>,
  time: Millis,
): string | true {
  if (game.phase !== 'bet' || game.actor !== index) return '지금은 내 차례가 아니에요.';
  const seat = at(game.seats, index);
  const facing = game.bet > seat.put;
  if (move.type === 'check') {
    if (facing) return '앞선 베팅이 있어 체크할 수 없어요. 콜, 레이즈, 폴드 중에서 골라 주세요.';
    game.pending.shift();
  } else if (move.type === 'call') {
    if (!facing) return '받을 베팅이 없어요. 체크하거나 베팅해 주세요.';
    pay(game, seat, game.bet - seat.put);
    game.pending.shift();
  } else if (move.type === 'fold') {
    if (!facing) return '받을 베팅이 없을 때는 접을 수 없어요. 체크해 주세요.';
    game.pending.shift();
    seat.folded = true;
    game.log.push(`${format(seat)} 폴드`);
  } else if (move.type === 'raise') {
    const to = move.to;
    if (!Number.isInteger(to) || typeof to !== 'number') return '올릴 칩 수를 정수로 보내 주세요.';
    if (to <= game.bet) return `지금 베팅 ${String(game.bet)}칩보다 높게 올려야 해요.`;
    if (to > game.cap) return `이번 베팅은 ${String(game.cap)}칩까지만 올릴 수 있어요.`;
    pay(game, seat, to - seat.put);
    game.bet = to;
    seat.raised = true;
    // every other seat answers the raise, starting with the seat after the raiser in table order
    const order = tableOrder(game);
    const from = order.indexOf(index);
    game.pending = [...order.slice(from + 1), ...order.slice(0, from)];
    game.log.push(`${format(seat)} ${String(to)}칩으로 레이즈`);
  } else {
    return UNAVAILABLE;
  }
  afterBetStep(game, time);
  return true;
}

function afterBetStep(game: HiLoState, time: Millis): void {
  touch(game);
  if (settleByFold(game, time)) return;
  const next = game.pending[0];
  if (next === undefined) {
    endBetting(game, time);
    return;
  }
  game.actor = next;
  game.dueAt = time + HI_LO.stepMs;
  arm(game, next, time);
}

/** The last seat still in takes the pot without an equation. Returns whether the round ended. */
function settleByFold(game: HiLoState, time: Millis): boolean {
  const inRound = live(game);
  if (inRound.length > 1) return false;
  const winner = at(game.seats, at(inRound, 0));
  const awards: Record<string, number> = { [winner.id]: game.pot };
  finishRound(game, time, {
    whole: winner.id,
    carried: 0,
    byFold: true,
    high: [],
    low: [],
    awards,
  });
  return true;
}

/** A person's 곱하기 discard, or the default of a time-out: the dealt 곱하기 card itself. */
function playDiscard(
  game: HiLoState,
  index: number,
  move: Partial<HiLoAction>,
  time: Millis,
): string | true {
  if (game.phase !== 'discard' || game.actor !== index) return '지금은 버릴 차례가 아니에요.';
  const seat = at(game.seats, index);
  const options = discardable(seat);
  const card =
    move.type === 'discard' ? options.find((option) => option.id === move.card) : undefined;
  if (!card)
    return '더하기, 빼기, 곱하기 카드 가운데 한 장을 골라 버려 주세요. 나누기는 버릴 수 없어요.';
  seat.ops = seat.ops.filter((other) => other.id !== card.id);
  seat.open.push(drawNumber(game));
  game.actor = null;
  touch(game);
  dealNext(game, time);
  return true;
}

function startEquations(game: HiLoState, time: Millis): void {
  game.phase = 'equation';
  game.actor = null;
  game.pending = [];
  game.dueAt = time + HI_LO.equationMs;
  for (const index of live(game)) arm(game, index, time);
  touch(game);
}

const NOT_AN_EQUATION =
  '계산할 수 없는 식이에요. 숫자와 연산 카드를 번갈아 놓고, 루트는 덮을 숫자 바로 앞에 두고, 0으로 나누지 마세요.';

function sequence(seat: HiLoSeat, ids: unknown): Equation | string {
  const held = heldOf(seat);
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
    return '카드 순서를 보내 주세요.';
  const list = ids as string[];
  if (new Set(list).size !== list.length || list.length !== held.length) {
    return '가진 카드를 모두 한 번씩 써야 해요.';
  }
  const tokens: Card[] = [];
  for (const id of list) {
    const card = held.find((candidate) => candidate.id === id);
    if (!card) return '내 카드가 아니에요.';
    tokens.push(card);
  }
  const value = evaluate(tokens);
  return value === null ? NOT_AN_EQUATION : { tokens, value };
}

function playSubmit(
  game: HiLoState,
  index: number,
  move: Partial<HiLoAction>,
  time: Millis,
): string | true {
  const seat = at(game.seats, index);
  if (game.phase !== 'equation' || !seat.dealt || seat.folded) return UNAVAILABLE;
  if (seat.submitted) return '이미 식을 냈어요.';
  if (move.type !== 'submit') return UNAVAILABLE;
  const chosen: { side: Side; ids: unknown }[] =
    move.marker === 'swing'
      ? [
          { side: 'high', ids: move.high },
          { side: 'low', ids: move.low },
        ]
      : move.marker === 'high' || move.marker === 'low'
        ? [{ side: move.marker, ids: move.cards }]
        : [];
  if (!chosen.length) return '하이, 로우, 스윙 가운데 하나를 골라 주세요.';
  const equations: HiLoSeat['equations'] = [];
  for (const { side, ids } of chosen) {
    const built = sequence(seat, ids);
    if (typeof built === 'string') return built;
    equations.push({ side, ...built });
  }
  seat.marker = move.marker;
  seat.equations = equations;
  seat.submitted = true;
  seat.botAt = undefined;
  touch(game);
  if (live(game).every((other) => at(game.seats, other).submitted || at(game.seats, other).lost)) {
    reveal(game, time);
  }
  return true;
}

/** Settles the equations: 스윙 must win both sides, the best 하이 and 로우 split the pot. */
function reveal(game: HiLoState, time: Millis): void {
  const inRound = live(game);
  const contenders: Contender[] = inRound.flatMap((index) => {
    const seat = at(game.seats, index);
    if (!seat.submitted) return [];
    const cards = heldOf(seat);
    return seat.equations.map((equation) => ({
      seat: index,
      side: equation.side,
      distance: distanceOf(equation.side, equation.value),
      key: cardKey(cards, equation.side),
      swing: seat.marker === 'swing',
    }));
  });
  const sides = (pool: readonly Contender[]) => ({
    high: topOf(pool.filter((entry) => entry.side === 'high')),
    low: topOf(pool.filter((entry) => entry.side === 'low')),
  });
  const awards: Record<string, number> = {};
  const give = (index: number, amount: number) => {
    const id = at(game.seats, index).id;
    awards[id] = (awards[id] ?? 0) + amount;
  };
  let whole: string | null = null;
  let pool = contenders;
  const first = sides(pool);
  const sweep = pool.find(
    (entry) =>
      entry.swing &&
      first.high.length === 1 &&
      first.low.length === 1 &&
      at(first.high, 0).seat === entry.seat &&
      at(first.low, 0).seat === entry.seat,
  );
  if (sweep) {
    whole = at(game.seats, sweep.seat).id;
    give(sweep.seat, game.pot);
  } else {
    // a 스윙 that does not win both sides loses both; the sides are judged among the other seats
    pool = pool.filter((entry) => !entry.swing);
  }
  const { high, low } = sides(pool);
  if (!sweep) {
    if (high.length && low.length) {
      const half = Math.floor(game.pot / 2);
      for (const entry of high) give(entry.seat, Math.floor(half / high.length));
      for (const entry of low) give(entry.seat, Math.floor(half / low.length));
    } else if (high.length || low.length) {
      const winners = high.length ? high : low;
      for (const entry of winners) give(entry.seat, Math.floor(game.pot / winners.length));
    }
  }
  // no seat won either side (every seat missed its time or failed its 스윙): the pot carries over
  const carried = !sweep && !high.length && !low.length ? game.pot : 0;
  finishRound(game, time, {
    whole,
    carried,
    byFold: false,
    high: high.map((entry) => at(game.seats, entry.seat).id),
    low: low.map((entry) => at(game.seats, entry.seat).id),
    awards,
  });
}

interface Settlement {
  whole: string | null;
  carried: number;
  byFold: boolean;
  high: string[];
  low: string[];
  awards: Record<string, number>;
}

/** Pays the awards, records the public reveal and opens the pause before the next round. */
function finishRound(game: HiLoState, time: Millis, settlement: Settlement): void {
  const { awards, byFold } = settlement;
  const record: Reveal = {
    round: game.round,
    pot: game.pot,
    whole: settlement.whole,
    carried: settlement.carried,
    final: false,
    heir: null,
    byFold,
    high: settlement.high,
    low: settlement.low,
    seats: game.seats.flatMap((seat) => {
      if (!seat.dealt) return [];
      const played = seat.submitted && !byFold;
      return [
        {
          id: seat.id,
          outcome: seat.folded ? 'folded' : played ? 'played' : 'timeout',
          marker: played ? (seat.marker ?? null) : null,
          // a fold keeps its cards hidden; a seat that stayed shows them
          hidden: seat.folded || byFold ? null : seat.hidden,
          open: seat.open,
          ops: seat.ops,
          equations: played
            ? seat.equations.map((equation) => ({
                side: equation.side,
                text: equationText(equation.tokens),
                value: equation.value,
                distance: distanceOf(equation.side, equation.value),
              }))
            : [],
          award: awards[seat.id] ?? 0,
        } satisfies RevealSeat,
      ];
    }),
  };
  for (const seat of game.seats) {
    seat.chips += awards[seat.id] ?? 0;
    seat.botAt = undefined;
    if (seat.dealt && seat.chips === 0 && seat.out === undefined) seat.out = game.round;
  }
  // A pot no seat won is carried only when a round follows; otherwise afterReveal gives it to the one seat left
  // with chips before the last round, or to no one (GAMES-26).
  const staying = seatsStaying(game);
  record.final = game.round >= HI_LO.rounds || staying.length < 2;
  if (record.final && settlement.carried && game.round < HI_LO.rounds)
    record.heir = staying[0]?.id ?? null;
  const winners = game.seats.filter((seat) => (awards[seat.id] ?? 0) > 0).map(format);
  game.log.push(
    `${String(game.round)}라운드 · ${winners.length ? `${winners.join(', ')} 승리` : '승자 없음'} · 판돈 ${String(game.pot)}칩${settlement.carried && !record.final ? ' 이월' : ''}`,
  );
  game.last = record;
  game.pot = settlement.carried;
  game.phase = 'reveal';
  game.actor = null;
  game.pending = [];
  game.dueAt = time + HI_LO.revealMs;
  touch(game);
}

/** The seats that could be dealt another round: still at the table with chips for the ante. */
const seatsStaying = (game: HiLoState): HiLoSeat[] =>
  game.seats.filter((seat) => !seat.left && seat.chips >= HI_LO.ante);

/** Ends the match after the last round or when fewer than two seats still playing have chips (GAMES-26 r47). */
function afterReveal(game: HiLoState, time: Millis): void {
  if (game.round >= HI_LO.rounds) {
    settleFinal(game);
    return;
  }
  const playing = seatsStaying(game);
  if (playing.length > 1) {
    startRound(game, time);
    return;
  }
  // the one seat left takes a carried pot, as the last seat in a round would; with none left it goes to no one
  const lone = playing[0];
  if (lone && game.pot > 0) {
    game.log.push(`${format(lone)} · 남은 판돈 ${String(game.pot)}칩을 가져감`);
    lone.chips += game.pot;
    game.pot = 0;
  }
  settleFinal(game);
}

/** Ranks by chips; seats that ran out earlier rank lower, equal seats share the rank. A pot still left goes to no one. */
function settleFinal(game: HiLoState): void {
  if (game.pot > 0) game.log.push(`남은 판돈 ${String(game.pot)}칩은 아무에게도 가지 않음`);
  game.pot = 0;
  const key = (seat: HiLoSeat) => [seat.chips, seat.out ?? Infinity] as const;
  const ordered = [...game.seats].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return y[0] - x[0] || y[1] - x[1];
  });
  const same = (a: HiLoSeat, b: HiLoSeat) => key(a)[0] === key(b)[0] && key(a)[1] === key(b)[1];
  ordered.forEach((seat, index) => {
    const before = ordered[index - 1];
    seat.rank = before && same(before, seat) ? at(ordered, index - 1).rank : index + 1;
  });
  game.ranked = ordered.map((seat) => seat.id);
  const count = game.seats.length;
  game.result = {
    ranking: [...game.ranked],
    scores: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left ? 0 : (count - (seat.rank ?? count)) / (count - 1),
      ]),
    ),
    messages: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left ? '경기 중 나감' : `${String(seat.rank)}위 · ${String(seat.chips)}칩`,
      ]),
    ),
  };
  game.phase = 'finished';
  game.actor = null;
  game.pending = [];
  game.dealing = [];
  game.dueAt = undefined;
  touch(game);
}

// ── time ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface Event {
  at: Millis;
  /** Order among events of the same time: a computer acts before a clock runs out. */
  order: number;
  run(): void;
}

/** The time-out step of a person: check when it may, fold otherwise. */
const defaultBet = (game: HiLoState, index: number): HiLoAction =>
  game.bet > at(game.seats, index).put ? { type: 'fold' } : { type: 'check' };

function closeEquations(game: HiLoState, time: Millis): void {
  for (const index of live(game)) {
    const seat = at(game.seats, index);
    if (!seat.submitted) seat.lost = true;
  }
  touch(game);
  // a seat without an equation lost its round; with no winner on either side the pot carries over
  reveal(game, time);
}

function events(game: HiLoState): Event[] {
  const out: Event[] = [];
  const due = game.dueAt ?? Infinity;
  if (game.phase === 'reveal') {
    out.push({
      at: due,
      order: 0,
      run: () => {
        afterReveal(game, due);
      },
    });
  } else if (game.phase === 'bet' || game.phase === 'discard') {
    const index = game.actor;
    if (index === null) return out;
    const seat = at(game.seats, index);
    if (seat.botAt !== undefined) {
      const when = seat.botAt;
      out.push({
        at: when,
        order: 0,
        run: () => {
          if (game.phase === 'discard')
            playDiscard(game, index, { type: 'discard', card: botDiscard(game, index) }, when);
          else botStep(game, index, when);
        },
      });
    }
    out.push({
      at: due,
      order: 1,
      run: () => {
        if (game.phase === 'discard') {
          const options = discardable(seat);
          playDiscard(
            game,
            index,
            { type: 'discard', card: at(options, options.length - 1).id },
            due,
          );
        } else playBet(game, index, defaultBet(game, index), due);
      },
    });
  } else if (game.phase === 'equation') {
    for (const index of live(game)) {
      const seat = at(game.seats, index);
      if (seat.submitted || seat.lost || seat.botAt === undefined) continue;
      const when = seat.botAt;
      out.push({
        at: when,
        order: 0 + index / 100,
        run: () => {
          const move = botSubmit(game, index);
          if (!move || playSubmit(game, index, move, when) !== true) {
            seat.lost = true;
            seat.botAt = undefined;
            touch(game);
            if (
              live(game).every(
                (other) => at(game.seats, other).submitted || at(game.seats, other).lost,
              )
            ) {
              reveal(game, when);
            }
          }
        },
      });
    }
    out.push({
      at: due,
      order: 1,
      run: () => {
        closeEquations(game, due);
      },
    });
  }
  return out;
}

/** A computer's betting step; an illegal choice falls back to the step's default. */
function botStep(game: HiLoState, index: number, time: Millis): void {
  const move = botBet(game, index);
  if (playBet(game, index, move, time) !== true)
    playBet(game, index, defaultBet(game, index), time);
}

/** Runs everything that came due by `now`, each at its own time, so a late call changes nothing but the clock. */
function catchUp(game: HiLoState, now: Millis): void {
  for (let guard = 0; guard < 10_000; guard += 1) {
    if (game.phase === 'finished') return;
    const due = events(game)
      .filter((event) => event.at <= now)
      .sort((a, b) => a.at - b.at || a.order - b.order)[0];
    if (!due) return;
    due.run();
  }
  throw new Error('hi-lo did not settle');
}

function play(game: HiLoState, index: number, action: unknown, now: Millis): string | true {
  const seat = game.seats[index];
  const move = (action ?? {}) as Partial<HiLoAction>;
  if (!seat || seat.left || !seat.dealt || seat.folded) return UNAVAILABLE;
  if (game.phase === 'bet') return playBet(game, index, move, now);
  if (game.phase === 'discard') return playDiscard(game, index, move, now);
  if (game.phase === 'equation') return playSubmit(game, index, move, now);
  return UNAVAILABLE;
}

function nextDeadline(game: HiLoState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  return nextAfter(
    now,
    events(game).map((event) => event.at),
  );
}

const stepOf = (game: HiLoState, now: Millis): Step<HiLoState> => ({
  state: game,
  deadline: nextDeadline(game, now),
});

function create(
  options: HiLoOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): HiLoState {
  if (seats.length < MIN_SEATS || seats.length > MAX_SEATS) {
    throw new RangeError(`하나와 스물 seats ${String(MIN_SEATS)} to ${String(MAX_SEATS)} players`);
  }
  const game: HiLoState = {
    rng: createRng(seed),
    botDifficulty: options.botDifficulty,
    phase: 'reveal',
    round: 0,
    turn: 0,
    seats: seats.map(({ name, bot, botDifficulty }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty,
      chips: HI_LO.startChips,
      dealt: false,
      folded: false,
      put: 0,
      raised: false,
      hidden: null,
      open: [],
      ops: operatorCards(index),
      submitted: false,
      lost: false,
      equations: [],
    })),
    deck: [],
    pot: 0,
    betting: 1,
    bet: 0,
    cap: 0,
    pending: [],
    dealing: [],
    actor: null,
    last: null,
    ranked: [],
    log: [],
  };
  startRound(game, now);
  return game;
}

/** A seat that leaves folds at once; the table plays on without it. */
function depart(game: HiLoState, index: number, now: Millis): void {
  const seat = game.seats[index];
  if (!seat || game.result || seat.left) return;
  catchUp(game, now);
  if (game.phase === 'finished') return;
  seat.left = true;
  seat.botAt = undefined;
  if (!seat.dealt || seat.folded || game.phase === 'reveal') return;
  seat.folded = true;
  game.log.push(`${format(seat)} 나감`);
  game.pending = game.pending.filter((other) => other !== index);
  touch(game);
  if (settleByFold(game, now)) return;
  if (game.phase === 'bet' && game.actor === index) afterBetStep(game, now);
  else if (game.phase === 'discard' && game.actor === index) {
    const options = discardable(seat);
    playDiscard(game, index, { type: 'discard', card: at(options, options.length - 1).id }, now);
  } else if (
    game.phase === 'equation' &&
    live(game).every((other) => at(game.seats, other).submitted)
  ) {
    reveal(game, now);
  }
}

/** A working copy of a stored state (ARCH-7); every call changes the copy only. */
const load = (state: HiLoState): HiLoState => cloneState(state);

const engine: GameEngine<HiLoState, unknown, HiLoView, HiLoOptions> & {
  result(state: HiLoState): ReturnType<typeof resultBySeat>;
} = {
  id: 'hi-lo',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = load(state);
    catchUp(game, now);
    const outcome = play(game, seat, action, now);
    if (outcome !== true) return { reason: outcome };
    catchUp(game, now);
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = load(state);
    catchUp(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = load(state);
    depart(game, seat, now);
    catchUp(game, now);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room. */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
