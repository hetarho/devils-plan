// Gem Black Market (GAMES-1, GAMES-16): hidden gem cards traded by turns over three rounds, scored by the buyers' slots.
// Ported from games/matches/economy-gems.mjs (ARCH-13). State is plain data, the RNG state included: a card is
// its index in the round's `deck`, so "the cards a seat has seen" survives a JSON round-trip.

import { atLeast, atMost, botDueAt, botLevel, levelTable } from '../bots.ts';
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

const names = ['다이아', '금', '은', '동'];
const tones = ['paper', 'gold', 'mint', 'purple'];
const places = [1, 2, 3].map((number) => '구매자 ' + String(number)).concat('휴지통');
const BUYERS = 3;
const ROUNDS = 3;
const BID_TIME = 60000;
const TURN_TIME = 180000;
const REVIEW_TIME = 20000;
const BOMB_BONUS = 3;
// Nine traders use every card: 다이아 5·6, 금 4·5, 은 2·3·3, 동 1·1·2·2 and the two bombs.
// Fewer traders take two gems fewer per missing seat (both traps stay) and no kind is left with a single card.
const faces: readonly (readonly number[])[] = [
  [5, 6, 5],
  [4, 5, 4, 5],
  [2, 3, 3, 2, 3],
  [1, 2, 2, 1, 1, 2],
];
const gemCounts: Readonly<Record<number, readonly number[]>> = {
  2: [2, 0, 2, 0],
  3: [2, 0, 3, 0],
  4: [2, 0, 2, 2],
  5: [2, 0, 3, 2],
  6: [2, 2, 2, 2],
  7: [2, 2, 2, 3],
  8: [2, 2, 3, 3],
  9: [2, 2, 3, 4],
};
const bidCap = levelTable({ beginner: 0, easy: 0, normal: 1, hard: 2, expert: 2 });

/** A card of the round's deck: kind 0–3 are the gems, 4 is a bomb. */
export interface Card {
  kind: number;
  value: number;
}

/** Where a seat saw a card: a market position or a seat. */
export type Place = { seat: string } | { position: number };

export interface Sighting {
  seat?: string;
  position?: number;
  kind: number;
  value: number;
  step: number;
  how: string;
}

export interface GemSeat extends EconomySeat {
  buddy: string;
  points: number;
  gain: number;
  bid: number | null;
  /** Index into `deck` of the card held; null until the first deal. */
  card: number | null;
  peeked: boolean;
  /** Pieces won with 다이아 during the match, spent before the ones the seat brought. */
  earned: number;
  notes: string[];
  seen: Sighting[];
  /** Indexes into `deck` of the cards this seat has seen with its own eyes this round. */
  memory: number[];
  confirmed: boolean;
  left?: number;
}

export interface HistoryEntry {
  text: string;
  pass: number;
  actor: string;
  target?: string;
  position?: number;
}

export interface Summary {
  id: string;
  earn: number;
  bonus: number;
  piece: boolean;
}

export interface Final {
  id: string;
  source: string;
  total: number;
}

export interface GemResult {
  ranking: string[];
  scores: Record<string, number>;
  messages: Record<string, string>;
  pieces: Record<string, number>;
}

export interface GemState extends EconomyGame {
  players: GemSeat[];
  /** Each seat's piece balance by seat id; pieces spent in the match come off it. */
  purses: Record<string, number>;
  seatOrder: string[];
  limit: number;
  history: HistoryEntry[];
  auction: number;
  departures: number;
  bidders: string[];
  first?: string;
  auctionNote?: string;
  deck?: Card[];
  order?: string[];
  market?: number[];
  lead?: string;
  passes?: number;
  tradeAt?: number;
  step?: number;
  summary?: Summary[] | null;
  publicCards?: boolean;
  finals?: Final[];
  result?: GemResult;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface GemAction {
  type: string;
  amount?: unknown;
  position?: unknown;
  target?: unknown;
}

export interface GemOptions {
  difficulty?: string;
  botDifficulty?: string;
  /** Starting piece balances by seat index; a seat without one has no pieces. */
  pieces?: readonly number[];
}

export type ViewCell = Cell & {
  drag?: { type: string };
  drop?: { type: string; position?: number; target?: string };
};
export type ViewBoard = Omit<Board, 'cells'> & { cells: ViewCell[]; style?: string };
export type ViewControl = Control;
export interface GemView {
  table: unknown;
  title: string;
  phase: string | undefined;
  dueAt: number | undefined;
  boards: ViewBoard[];
  groups: { label: string; controls: ViewControl[] }[];
  help: string;
}

const seatOf = (game: GemState, id: string): GemSeat | undefined =>
  game.players.find((row) => row.id === id);
const seatAt = (game: GemState, id: string): GemSeat => required(seatOf(game, id), 'seat');
const nameOf = (game: GemState, id: string): string => seatOf(game, id)?.name ?? '';
const purse = (game: GemState, player: GemSeat): number =>
  (game.purses[player.id] ?? 0) + player.earned;
const active = (game: GemState): GemSeat | null =>
  game.phase === 'trade' ? seatAt(game, required(game.order?.[game.tradeAt ?? 0], 'turn')) : null;
const deckOf = (game: GemState): Card[] => required(game.deck, 'deck');
const cardOf = (game: GemState, index: number | null): Card =>
  required(deckOf(game)[required(index, 'card')], 'card');
const marketOf = (game: GemState): number[] => required(game.market, 'market');
const heldBy = (game: GemState, player: GemSeat): Card => cardOf(game, player.card);

const placeName = (position: number): string => String(places[position]);
const title = (card: Card): string =>
  card.kind === 4
    ? '폭탄 ' + String(card.value)
    : String(names[card.kind]) + ' ' + String(card.value);
const face = (card: Card | null, detail = ''): Cell =>
  card
    ? cell(title(card), detail, card.kind === 4 ? 'red' : tones[card.kind])
    : cell('뒷면', detail, 'dark');

function deckFor(size: number): Card[] {
  const counts = [...(gemCounts[Math.min(size, 9)] ?? gemCounts[2] ?? [])];
  for (let extra = 0; extra < size - 9; extra += 1) {
    const kind = 3 - (extra % 4);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts
    .flatMap((count, kind) =>
      (faces[kind] ?? []).slice(0, count).map((value): Card => ({ kind, value })),
    )
    .concat([
      { kind: 4, value: -6 },
      { kind: 4, value: -4 },
    ]);
}

// Pieces won with 다이아 during the game are spent before the ones the player brought.
function pay(game: GemState, player: GemSeat): void {
  if (player.earned > 0) player.earned -= 1;
  else game.purses[player.id] = (game.purses[player.id] ?? 0) - 1;
}

function jot(player: GemSeat, text: string): void {
  player.notes.push(text);
}

// What a player saw with their own eyes, beside the notebook line: the place (a market position or a seat), the card
// and the exchange it was seen at. It records the sighting only; where that card is now is never worked out here.
function sight(
  game: GemState,
  player: GemSeat,
  place: Place,
  card: number,
  step: number,
  how: string,
): void {
  const { kind, value } = cardOf(game, card);
  player.seen.push({ ...place, kind, value, step, how });
}

function create(
  options: GemOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): GemState {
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
  const game: GemState = {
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
    seatOrder: [],
    limit: ROUNDS,
    history: [],
    auction: 0,
    departures: 0,
    bidders: [],
  };
  const seats = base.players.map((player): GemSeat => ({
    ...player,
    buddy: '',
    points: 0,
    gain: 0,
    bid: null,
    card: null,
    peeked: false,
    earned: 0,
    notes: [],
    seen: [],
    memory: [],
    confirmed: false,
  }));
  game.players = seats;
  game.seatOrder = shuffle(game.rng, seats).map((player) => player.id);
  const ring = shuffle(game.rng, seats);
  for (const [index, player] of ring.entries()) {
    player.buddy = required(ring[(index + 1) % ring.length], 'seat').id;
  }
  if (seats.some((player) => purse(game, player) > 0)) openAuction(game, seats, now);
  else {
    game.first = pick(
      game.rng,
      game.seatOrder.map((id) => seatAt(game, id)),
    ).id;
    game.auctionNote =
      '낼 피스가 아무에게도 없어 추첨으로 ' +
      nameOf(game, game.first) +
      ' 님이 1라운드 선이 됐어요.';
    deal(game, now);
  }
  return game;
}

function openAuction(game: GemState, bidders: readonly GemSeat[], now: number): void {
  game.bidders = bidders.map((player) => player.id);
  game.auction += 1;
  for (const player of bidders) player.bid = player.left || purse(game, player) < 1 ? 0 : null;
  stage(game, 'bid', now, BID_TIME);
}

function closeAuction(game: GemState, now: number): void {
  const rows = game.players.filter((player) => game.bidders.includes(player.id));
  const top = Math.max(...rows.map((player) => player.bid ?? 0));
  const tied = rows.filter((player) => player.bid === top);
  // The tied bidders bid again among themselves. A draw settles ties that another auction cannot.
  const stuck =
    top === 0 ||
    game.auction >= 3 ||
    tied.every((player) => (player.bid ?? 0) >= purse(game, player));
  if (tied.length > 1 && !stuck) {
    openAuction(game, tied, now);
    return;
  }
  const winner = tied.length === 1 ? required(tied[0], 'winner') : pick(game.rng, tied);
  const bid = winner.bid ?? 0;
  for (let count = 0; count < bid; count += 1) pay(game, winner);
  game.first = winner.id;
  game.auctionNote =
    winner.name +
    ' 님이 ' +
    (tied.length > 1 ? '같은 최고 입찰 가운데 추첨으로 ' : '') +
    (bid ? '피스 ' + String(bid) + '개를 내고 ' : '') +
    '1라운드 선이 됐어요.';
  deal(game, now);
}

function deal(game: GemState, now: number): void {
  const size = game.players.length;
  const deck = deckFor(size);
  game.deck = deck;
  const pack = shuffle(
    game.rng,
    deck.map((_, index) => index),
  );
  const start = game.seatOrder.findIndex((id) => id === game.first);
  game.order = [...game.seatOrder.slice(start), ...game.seatOrder.slice(0, start)];
  for (const [index, id] of game.order.entries()) {
    const player = seatAt(game, id);
    const card = required(pack[index], 'card');
    Object.assign(player, {
      card,
      gain: 0,
      notes: ['받은 카드: ' + title(cardOf(game, card))],
      seen: [],
      memory: [card],
      confirmed: false,
    });
    sight(game, player, { seat: player.id }, card, 0, 'dealt');
  }
  game.market = pack.slice(size);
  game.lead = required(game.first, 'first seat');
  game.passes = 0;
  game.tradeAt = 0;
  game.step = 0;
  game.history = [];
  game.summary = null;
  game.publicCards = false;
  openTurn(game, now);
}

function openTurn(game: GemState, now: number): void {
  const player = seatAt(game, required(game.order?.[game.tradeAt ?? 0], 'turn'));
  game.step = (game.step ?? 0) + 1;
  if (game.step > 1) {
    jot(
      player,
      String(game.step) + '번째 교환 차례에 확인한 내 카드: ' + title(heldBy(game, player)),
    );
    sight(game, player, { seat: player.id }, required(player.card, 'card'), game.step, 'turn');
  }
  const card = required(player.card, 'card');
  if (!player.memory.includes(card)) player.memory.push(card);
  stage(game, 'trade', now, TURN_TIME);
  if (player.left) autoExchange(game, player, now);
}

function settleRound(game: GemState, now: number): void {
  const buyers = marketOf(game)
    .slice(0, BUYERS)
    .map((index) => cardOf(game, index));
  game.summary = game.seatOrder.map((id) => {
    const player = seatAt(game, id);
    const { kind, value } = heldBy(game, player);
    const earn = kind === 4 ? value : value * buyers.filter((card) => card.kind === kind).length;
    const piece = kind === 0 && earn > 0;
    player.points += earn + player.gain;
    if (piece) player.earned += 1;
    return { id: player.id, earn, bonus: player.gain, piece };
  });
  const next =
    game.players.find((player) => heldBy(game, player).value === -6) ??
    game.players.find((player) => heldBy(game, player).value === -4);
  if (next) game.first = next.id;
  game.publicCards = true;
  for (const player of game.players) player.confirmed = Boolean(player.bot || player.left);
  stage(game, 'round-end', now, REVIEW_TIME);
}

function finishTrade(game: GemState, now: number): void {
  game.tradeAt = (game.tradeAt ?? 0) + 1;
  const order = required(game.order, 'order');
  if (game.tradeAt < order.length) {
    openTurn(game, now);
    return;
  }
  if (!game.passes) {
    game.passes = 1;
    order.reverse();
    game.tradeAt = 0;
    openTurn(game, now);
    return;
  }
  settleRound(game, now);
}

function settleMatch(game: GemState, now: number): void {
  const turns = game.order ?? game.seatOrder;
  const turn = (player: GemSeat): number => turns.findIndex((id) => id === player.id);
  const rows = game.players
    .map((player) => {
      const source = required(
        game.players.find((other) => other.buddy === player.id),
        'manitto',
      );
      return { player, source, total: player.points * source.points };
    })
    .sort(
      (a, b) =>
        Number(Boolean(a.player.left)) - Number(Boolean(b.player.left)) ||
        (b.player.left ?? 0) - (a.player.left ?? 0) ||
        b.total - a.total ||
        b.player.points - a.player.points ||
        turn(a.player) - turn(b.player),
    );
  const span = Math.max(1, rows.length - 1);
  const pieces = Object.fromEntries(
    rows.map(({ player, total }) => [
      player.id,
      player.earned + (player.left ? 0 : total >= 10 ? 2 : total >= 1 ? 1 : 0),
    ]),
  );
  game.finals = rows.map(({ player, source, total }) => ({
    id: player.id,
    source: source.id,
    total,
  }));
  game.publicCards = Boolean(game.market);
  stage(game, 'finished', now, 0);
  game.result = {
    ranking: rows.map(({ player }) => player.id),
    scores: Object.fromEntries(
      rows.map(({ player }, index) => [player.id, player.left ? 0 : (span - index) / span]),
    ),
    messages: Object.fromEntries(
      rows.map(({ player, source, total }, index) => [
        player.id,
        player.left
          ? '중간에 자리를 떠나 최하위로 기록됐어요.'
          : String(index + 1) +
            '위 · 내 승점 ' +
            String(player.points) +
            ' × 마니또 ' +
            source.name +
            ' ' +
            String(source.points) +
            ' = ' +
            String(total) +
            '점' +
            (pieces[player.id] ? ' · 피스 ' + String(pieces[player.id]) + '개 획득' : ''),
      ]),
    ),
    pieces,
  };
}

function proceed(game: GemState, now: number): void {
  if (game.round >= game.limit) {
    settleMatch(game, now);
    return;
  }
  game.round += 1;
  deal(game, now);
}

/** Plays one move. Returns true when it was accepted, else the reason ('' when the legacy game gave none). */
function act(game: GemState, id: string, move: GemAction | null, now: number): true | string {
  const player = seatOf(game, id);
  if (!player || player.left || !move || game.phase === 'finished') return '';
  if (game.phase === 'bid') {
    if (!game.bidders.includes(id)) return '이번 경매에 참가할 수 있는 자리가 아니에요.';
    if (player.bid !== null) return '이번 경매에 이미 입찰했어요.';
    if (move.type !== 'bid' || !int(move.amount, 0, purse(game, player))) {
      return `입찰할 피스는 0~${String(purse(game, player))}개 사이에서 골라 주세요.`;
    }
    player.bid = move.amount;
    if (game.bidders.every((other) => seatAt(game, other).bid !== null)) closeAuction(game, now);
    return true;
  }
  if (game.phase === 'round-end') {
    if (move.type !== 'confirm' || player.confirmed) return '';
    player.confirmed = true;
    if (game.players.every((row) => row.confirmed)) proceed(game, now);
    return true;
  }
  if (game.phase !== 'trade') return '';
  if (move.type === 'inspect') {
    if (player.peeked) return '이번 차례에는 이미 카드 한 장을 확인했어요.';
    if (purse(game, player) < 1) return '카드를 확인하려면 피스 1개가 필요해요.';
    if (!int(move.position, 0, places.length - 1)) return '시장에 놓인 카드 중 하나를 골라 주세요.';
    pay(game, player);
    player.peeked = true;
    const card = required(marketOf(game)[move.position], 'market card');
    if (!player.memory.includes(card)) player.memory.push(card);
    jot(
      player,
      '피스로 확인한 ' +
        placeName(move.position) +
        ': ' +
        title(cardOf(game, card)) +
        ' (' +
        String(game.step) +
        '번째 교환 전)',
    );
    sight(game, player, { position: move.position }, card, game.step ?? 0, 'peek');
    return true;
  }
  if (active(game)?.id !== player.id) return '내 차례가 되면 카드를 교환할 수 있어요.';
  return swap(game, player, move, now)
    ? true
    : '교환할 수 있는 다른 참가자나 시장 카드를 골라 주세요.';
}

// One mandatory exchange by the player whose turn it is. Who traded with whom is public, so the record names both ends.
function swap(game: GemState, player: GemSeat, move: GemAction, now: number): boolean {
  const given = required(player.card, 'card');
  const market = marketOf(game);
  const step = game.step ?? 0;
  const pass = game.passes ?? 0;
  if (move.type === 'trade-seat') {
    const other = typeof move.target === 'string' ? seatOf(game, move.target) : undefined;
    if (!other || other === player) return false;
    if (heldBy(game, other).kind === 4) other.gain += BOMB_BONUS;
    const received = required(other.card, 'card');
    player.card = received;
    other.card = given;
    game.history.push({
      text: player.name + ' ↔ ' + other.name,
      pass,
      actor: player.id,
      target: other.id,
    });
    jot(
      player,
      String(step) +
        '번째 교환 · ' +
        other.name +
        ' 님 카드와 교환: ' +
        title(cardOf(game, given)) +
        ' 주고 ' +
        title(cardOf(game, received)) +
        ' 받음',
    );
    sight(game, player, { seat: other.id }, given, step, 'gave');
  } else if (
    move.type === 'trade-market' &&
    cardOf(game, given).kind !== 4 &&
    int(move.position, 0, places.length - 1)
  ) {
    const received = required(market[move.position], 'market card');
    player.card = received;
    market[move.position] = given;
    game.history.push({
      text: player.name + ' ↔ ' + placeName(move.position),
      pass,
      actor: player.id,
      position: move.position,
    });
    jot(
      player,
      String(step) +
        '번째 교환 · ' +
        placeName(move.position) +
        '과 교환: ' +
        title(cardOf(game, given)) +
        ' 놓고 ' +
        title(cardOf(game, received)) +
        ' 받음',
    );
    sight(game, player, { position: move.position }, given, step, 'placed');
  } else return false;
  const held = required(player.card, 'card');
  if (!player.memory.includes(held)) player.memory.push(held);
  sight(game, player, { seat: player.id }, held, step, 'received');
  finishTrade(game, now);
  return true;
}

// Expected round points for holding `card` when the buyer slots hold `buyers`, from what `memory` has seen.
function worth(
  game: GemState,
  card: number,
  buyers: readonly number[],
  memory: readonly number[],
  pool: readonly number[],
): number {
  const held = cardOf(game, card);
  if (held.kind === 4) return held.value;
  const share = pool.length
    ? pool.filter((other) => cardOf(game, other).kind === held.kind && other !== card).length /
      pool.length
    : 0;
  return (
    held.value *
    sum(
      buyers.map((slot) =>
        memory.includes(slot) ? Number(cardOf(game, slot).kind === held.kind) : share,
      ),
    )
  );
}

interface Choice {
  move: GemAction;
  card: number;
  position?: number;
}

function options(game: GemState, player: GemSeat): Choice[] {
  const seats = game.players
    .filter((other) => other !== player)
    .map((other): Choice => ({
      move: { type: 'trade-seat', target: other.id },
      card: required(other.card, 'card'),
    }));
  if (heldBy(game, player).kind === 4) return seats;
  return seats.concat(
    places.map((_, position): Choice => ({
      move: { type: 'trade-market', position },
      card: required(marketOf(game)[position], 'market card'),
      position,
    })),
  );
}

// Used when the time runs out or the seat is empty: the exchange itself may not be skipped.
function autoExchange(game: GemState, player: GemSeat, now: number): boolean {
  return swap(game, player, pick(game.rng, options(game, player)).move, now);
}

function botExchange(game: GemState, player: GemSeat, now: number): void {
  const tier = botLevel(player, game.botDifficulty);
  const choices = options(game, player);
  const { memory } = player;
  const market = marketOf(game);
  const hiddenSlot = range(BUYERS).filter(
    (position) => !memory.includes(required(market[position], 'market card')),
  );
  if (atMost(tier, 'easy') || (tier === 'normal' && !drawInt(game.rng, 0, 3))) {
    // A beginner pays for a peek and then moves without using it.
    if (tier === 'beginner' && !player.peeked && purse(game, player) > 0 && hiddenSlot.length) {
      act(game, player.id, { type: 'inspect', position: pick(game.rng, hiddenSlot) }, now);
    }
    act(game, player.id, pick(game.rng, choices).move, now);
    return;
  }
  if (
    !player.peeked &&
    purse(game, player) > 0 &&
    hiddenSlot.length &&
    (atLeast(tier, 'hard') || !drawInt(game.rng, 0, 2))
  ) {
    act(game, player.id, { type: 'inspect', position: pick(game.rng, hiddenSlot) }, now);
  }
  // `memory` holds only the seat's own cards and the slots it paid to peek, so a hidden slot counts at the pool's odds.
  const pool = deckOf(game)
    .map((_, index) => index)
    .filter((card) => !memory.includes(card));
  const buyers = market.slice(0, BUYERS);
  const held = required(player.card, 'card');
  const rated = choices.map((choice) => {
    const slots =
      choice.position !== undefined && choice.position < BUYERS
        ? buyers.map((card, position) => (position === choice.position ? held : card))
        : buyers;
    const value = memory.includes(choice.card)
      ? worth(game, choice.card, slots, memory, pool)
      : pool.length
        ? sum(pool.map((card) => worth(game, card, slots, memory, pool))) / pool.length
        : 0;
    return { choice, value };
  });
  const best = Math.max(...rated.map((row) => row.value));
  act(
    game,
    player.id,
    pick(
      game.rng,
      rated.filter((row) => row.value === best),
    ).choice.move,
    now,
  );
}

// Expert bids its whole cap for the first seat instead of a random amount up to it.
function botBid(game: GemState, player: GemSeat): number {
  const tier = botLevel(player, game.botDifficulty);
  const cap = Math.min(purse(game, player), bidCap[tier]);
  return tier === 'expert' ? cap : drawInt(game.rng, 0, cap);
}

function advance(game: GemState, now: number): void {
  for (let index = 0; index < 90 && game.phase !== 'finished'; index += 1) {
    const { turn } = game;
    if (game.phase === 'bid') {
      advanceGroup(
        game,
        now,
        (player) => game.bidders.includes(player.id) && seatAt(game, player.id).bid === null,
        (_, player, at, bot) => {
          const seat = seatAt(game, player.id);
          act(game, seat.id, { type: 'bid', amount: bot ? botBid(game, seat) : 0 }, at);
        },
      );
    } else if (game.phase === 'trade') {
      const player = required(active(game), 'turn');
      const at = player.bot ? botDueAt(game, player) : game.dueAt;
      if (at !== undefined && now >= at) {
        if (player.bot) botExchange(game, player, at);
        else autoExchange(game, player, at);
      }
    } else if (game.dueAt !== undefined && now >= game.dueAt) proceed(game, game.dueAt);
    if (game.turn === turn) break;
  }
}

function leave(game: GemState, id: string, now: number): void {
  const player = seatOf(game, id);
  if (!player || player.left || game.phase === 'finished') return;
  const turn = active(game)?.id === player.id;
  game.departures += 1;
  player.left = game.departures;
  player.confirmed = true;
  if (game.players.filter((row) => !row.left).length < 2) {
    settleMatch(game, now);
    return;
  }
  if (turn) autoExchange(game, player, now);
  else if (game.phase === 'bid' && game.bidders.includes(id) && player.bid === null) {
    player.bid = 0;
    if (game.bidders.every((other) => seatAt(game, other).bid !== null)) closeAuction(game, now);
  } else if (game.phase === 'round-end' && game.players.every((row) => row.confirmed)) {
    proceed(game, now);
  }
}

function view(game: GemState, viewer: Viewer): GemView {
  const id = viewer === 'spectator' ? undefined : seatId(viewer);
  const player = id === undefined ? undefined : seatOf(game, id);
  const seated = player !== undefined && !player.left;
  const finished = game.phase === 'finished';
  const turnOf = active(game);
  const isTurn = seated && turnOf?.id === player.id;
  const boards: ViewBoard[] = [];
  const groups: { label: string; controls: ViewControl[] }[] = [];
  const market = game.market;
  const seats = game.seatOrder.map((seatKey) => seatAt(game, seatKey));
  if (game.phase === 'bid') {
    boards.push(
      board(
        '기본 순서 · 선 플레이어 비공개 경매' +
          (game.auction > 1 ? ' · 재경매 ' + String(game.auction - 1) + '회차' : ''),
        3,
        seats.map((other, index) =>
          cell(
            String(index + 1) + '번 ' + other.name,
            !game.bidders.includes(other.id)
              ? '재경매 대상 아님'
              : other.bid === null
                ? '입찰 대기'
                : '입찰 봉인',
            other.id === id ? 'selected' : 'paper',
          ),
        ),
      ),
    );
    if (seated && game.bidders.includes(player.id) && player.bid === null) {
      groups.push({
        label:
          '1라운드 선 플레이어 경매 · 내 피스 ' +
          String(purse(game, player)) +
          '개 · 낙찰자만 피스를 내요',
        controls: range(purse(game, player) + 1).map((amount) =>
          control(String(amount) + '개 걸기', { type: 'bid', amount }),
        ),
      });
    }
  } else if (market) {
    const publicCards = Boolean(game.publicCards);
    const canMarket = isTurn && heldBy(game, player).kind !== 4;
    if (isTurn) {
      boards.push({
        ...board('내 보석 카드', 1, []),
        cells: [
          {
            ...face(heldBy(game, player), '교환할 곳으로 옮기거나 아래 버튼을 눌러요'),
            drag: { type: 'swap' },
          },
        ],
        style: 'card-board',
      });
    }
    boards.push({
      ...board(
        '딜러 진열대 · 구매자 칸 3장만 점수에 반영',
        4,
        market.map((card, index): ViewCell => ({
          ...face(publicCards ? cardOf(game, card) : null, placeName(index)),
          ...(canMarket && { drop: { type: 'trade-market', position: index } }),
        })),
      ),
      style: 'card-board',
    });
    boards.push({
      ...board(
        '교환석 · 기본 순서',
        3,
        seats.map((other, index): ViewCell => {
          const row = game.summary?.find((entry) => entry.id === other.id);
          const marks = [
            String(index + 1) + '번 ' + other.name,
            '누적 ' + String(other.points) + '점',
            '피스 ' + String(purse(game, other)) + '개',
          ];
          if (other.id === game.lead) marks.push('선');
          if (other.left) marks.push('자리 비움');
          if (turnOf?.id === other.id) marks.push('교환 차례');
          if (row && publicCards) {
            marks.push(
              '이번 라운드 ' +
                String(row.earn + row.bonus) +
                '점' +
                (row.bonus ? ' (내 폭탄을 남이 가져가 +' + String(row.bonus) + ')' : '') +
                (row.piece ? ' · 피스 +1' : ''),
            );
          }
          return {
            ...face(publicCards ? heldBy(game, other) : null, marks.join(' · ')),
            ...(isTurn && other !== player && { drop: { type: 'trade-seat', target: other.id } }),
          };
        }),
      ),
      style: 'card-board',
    });
    if (isTurn) {
      const controls = game.players
        .filter((other) => other !== player)
        .map((other) =>
          control(other.name + ' 카드와 교환', { type: 'trade-seat', target: other.id }),
        );
      if (canMarket) {
        controls.push(
          ...places.map((place, position) =>
            control(place + '과 교환', { type: 'trade-market', position }),
          ),
        );
      }
      groups.push({
        label:
          '내 차례 · 반드시 한 장과 교환' + (canMarket ? '' : ' · 폭탄은 다른 참가자와만 교환'),
        controls,
      });
    }
    if (seated && game.phase === 'trade' && !player.peeked && purse(game, player) > 0) {
      groups.push({
        label: '피스 1개로 몰래 확인 · 게임 중 한 번',
        controls: places.map((place, position) => control(place, { type: 'inspect', position })),
      });
    }
    if (seated && game.phase === 'round-end' && !player.confirmed) {
      groups.push({
        label: '라운드 정산',
        controls: [
          control(game.round >= game.limit ? '최종 결과 보기' : '다음 라운드로', {
            type: 'confirm',
          }),
        ],
      });
    }
    if (player?.notes.length) {
      boards.push(
        board(
          '내 수첩 · 내가 직접 본 카드',
          1,
          player.notes.map((text) => cell(text, null, 'paper')),
        ),
      );
    }
    if (game.history.length) {
      boards.push(
        board(
          '이번 라운드 교환 기록',
          3,
          game.history.map((entry, index) =>
            cell(
              String(index + 1) + '. ' + entry.text,
              entry.pass ? '2차 · 역순' : '1차 · 정순',
              'paper',
            ),
          ),
        ),
      );
    }
    const deck = deckOf(game);
    const counts = names.map((_, kind) =>
      deck
        .filter((card) => card.kind === kind)
        .map((card) => card.value)
        .sort((a, b) => a - b),
    );
    boards.push(
      board(
        '이번 판 카드 ' + String(deck.length) + '장',
        5,
        names
          .flatMap((name, kind) => {
            const values = counts[kind] ?? [];
            return values.length
              ? [
                  cell(
                    name,
                    values.join(' · ') + (kind === 0 ? ' · 점수 내면 피스 +1' : ''),
                    tones[kind],
                  ),
                ]
              : [];
          })
          .concat(cell('폭탄', '-6 · -4', 'red')),
      ),
    );
  }
  if (finished && game.finals) {
    boards.push(
      board(
        '최종 승점 · 내 승점 × 마니또 승점',
        3,
        game.finals.map((row, index) => {
          const other = seatAt(game, row.id);
          return cell(
            String(index + 1) + '위 ' + other.name,
            other.left
              ? '자리 비움'
              : String(other.points) +
                  ' × ' +
                  nameOf(game, row.source) +
                  ' ' +
                  String(seatAt(game, row.source).points) +
                  ' = ' +
                  String(row.total) +
                  '점',
            row.id === id ? 'selected' : 'gold',
          );
        }),
      ),
    );
  }
  const owes = player && nameOf(game, player.buddy);
  const lines: string[] = [];
  if (game.auctionNote && game.round === 1 && !finished) lines.push(game.auctionNote);
  if (seated && !finished) {
    lines.push(
      '내 승점은 ' +
        String(owes) +
        ' 님의 최종 승점에 곱해져요. 내 승점에 곱해질 마니또는 끝날 때 공개돼요.',
    );
  }
  if (!player && !finished) lines.push('관전 중이에요. 공개된 정보만 볼 수 있어요.');
  if (game.phase === 'bid') {
    lines.push(
      '피스를 가장 많이 건 사람이 1라운드 선이 돼요. 최고 입찰이 여럿이면 그 사람들끼리 다시 입찰해요.',
    );
  } else if (game.phase === 'trade') {
    lines.push(
      required(turnOf, 'turn').name +
        ' 님의 ' +
        (game.passes ? '2차(역순)' : '1차(정순)') +
        ' 교환 차례예요. 3분 안에 고르지 않으면 무작위로 교환돼요.',
    );
  } else if (game.phase === 'round-end') {
    lines.push(
      '모든 카드를 공개했어요. 구매자 칸에 같은 종류가 있는 만큼 카드 숫자를 곱해 득점하고, 폭탄은 적힌 만큼 잃어요. ' +
        (game.round < game.limit
          ? '다음 라운드 선은 ' + nameOf(game, game.first ?? '') + ' 님이에요.'
          : ''),
    );
  } else lines.push('최종 승점은 내 승점에 마니또의 승점을 곱한 값이에요.');
  // The picture table shown by the dedicated gem market screen. It carries the same information as the boards above.
  const publicCards = Boolean(game.publicCards);
  const table = {
    round: game.round,
    limit: game.limit,
    pass: game.passes ?? 0,
    auction: game.auction,
    turnOf: turnOf?.id ?? null,
    me:
      player && !player.left
        ? {
            pieces: purse(game, player),
            canBid: game.phase === 'bid' && game.bidders.includes(player.id) && player.bid === null,
            card: market && (isTurn || publicCards) ? heldBy(game, player) : null,
            isTurn,
            canMarket: isTurn && heldBy(game, player).kind !== 4,
            canInspect: game.phase === 'trade' && !player.peeked && purse(game, player) > 0,
            confirmed: player.confirmed,
            buddy: finished ? null : owes,
            notes: market ? player.notes : [],
            seen: market ? player.seen : [],
          }
        : null,
    market: (market ?? []).map((card) => ({ card: publicCards ? cardOf(game, card) : null })),
    seats: seats.map((other, index) => {
      const row = publicCards ? game.summary?.find((entry) => entry.id === other.id) : null;
      return {
        id: other.id,
        name: other.name,
        order: index + 1,
        points: other.points,
        pieces: purse(game, other),
        lead: market ? other.id === game.lead : false,
        left: Boolean(other.left),
        bidder: game.phase === 'bid' && game.bidders.includes(other.id),
        sealed: other.bid !== null,
        card: market && publicCards ? heldBy(game, other) : null,
        earn: row?.earn ?? null,
        bonus: row?.bonus ?? 0,
        piece: Boolean(row?.piece),
      };
    }),
    history: market ? game.history : [],
    deck: game.deck
      ? [0, 1, 2, 3, 4].map((kind) =>
          deckOf(game)
            .filter((card) => card.kind === kind)
            .map((card) => card.value)
            .sort((a, b) => a - b),
        )
      : null,
    finals:
      finished && game.finals
        ? game.finals.map((row) => ({
            ...row,
            left: Boolean(seatAt(game, row.id).left),
            points: seatAt(game, row.id).points,
            sourcePoints: seatAt(game, row.source).points,
          }))
        : null,
  };
  return {
    table,
    title:
      game.phase === 'bid'
        ? '보석 암시장 · 선 플레이어 경매'
        : finished
          ? '보석 암시장 · 최종 결과'
          : '보석 암시장 · ' + String(game.round) + '/' + String(game.limit) + '라운드',
    phase: game.phase,
    dueAt: game.dueAt,
    boards,
    groups,
    help: lines.join('\n'),
  };
}

/** When `advance` must run next: the phase's deadline or the next waiting computer seat's move. */
function stepOf(game: GemState, now: Millis): Step<GemState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  let wakes: (number | undefined)[] = [];
  if (game.phase === 'bid') {
    wakes = game.players
      .filter((player) => player.bot && game.bidders.includes(player.id) && player.bid === null)
      .map((player) => botDueAt(game, player));
  } else if (game.phase === 'trade') {
    const player = active(game);
    if (player?.bot) wakes = [botDueAt(game, player)];
  }
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface GemRoomResult {
  scores: number[];
  messages: (string | null)[];
  pieces: number[];
}

const engine: GameEngine<GemState, GemAction, GemView, GemOptions> & {
  result(state: GemState): GemRoomResult | null;
} = {
  id: 'gem-exchange',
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
