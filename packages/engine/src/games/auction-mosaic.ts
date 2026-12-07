// Auction Bingo (GAMES-1, GAMES-16): seven rounds of naming a shape and bidding sealed coins for it, then a bingo count.
// Ported from games/matches/economy-auction.mjs (ARCH-13). State is plain data, the RNG state included: a seat's
// bid tray is the list of coin ids it has loaded, not a Set.

import { atMost, botDueAt, botLevel, levelTable } from '../bots.ts';
import { int as drawInt, shuffle } from '../rng.ts';
import { sum } from '../toolkit.ts';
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

const shapes = ['원', '삼각', '별'];
const glyphs = ['●', '▲', '✦'];
const tones = ['mint', 'blue', 'gold'];
/** The coins every seat starts with, by value. */
const BANK: readonly number[] = [1, 1, 1, 2, 2, 2, 3, 3, 5, 10];
/** The three shapes on the nine squares of the bingo card, before they are shuffled. */
const LAYOUT: readonly number[] = [0, 0, 0, 0, 1, 1, 1, 2, 2];
/** The eight lines of the card as square bit masks: three rows, three columns and both diagonals. */
const BINGO_LINES: readonly number[] = [7, 56, 448, 73, 146, 292, 273, 84];
const ROUNDS = 7;
const TAG_TIME = 15 * 60000;
const BID_TIME = 20 * 60000;
const ANNOUNCE_TIME = 8000;
const FULL_BOARD_PIECES = 4;

const push = levelTable({ beginner: 0.4, easy: 0.6, normal: 0.4, hard: 1.3, expert: 1.3 });

export interface Coin {
  value: number;
  id: number;
}

export interface Bingo {
  mask: number;
  lines: number;
  cells: number;
  place?: number;
}

export interface Bid {
  shape: number;
  bid: number;
}

export interface Lot {
  shape: string;
  cost: number | null;
  count: number;
  names: string[];
  private?: boolean;
}

export interface AuctionSeat extends EconomySeat {
  coins: Coin[];
  minted: number;
  stock: number[];
  guess: number[];
  shape: number | null;
  bid: number | null;
  /** The ids of the coins loaded in the bid tray, in the order they were loaded. */
  tray: number[];
  /** The round in which the seat could no longer pay and fell to last place; 0 while it plays on. */
  dropped: number;
  /** The order of leaving (1 = first to leave); 0 while seated. */
  left: number;
  bids: (Bid | null)[];
  final?: Bingo;
}

export interface AuctionResult {
  scores: Record<string, number>;
  messages: Record<string, string>;
  ranking: string[];
  pieces: Record<string, number>;
}

export interface AuctionState extends EconomyGame {
  players: AuctionSeat[];
  limit: number;
  record: Lot[][];
  /** The shape of each of the nine squares of the public bingo card. */
  card: number[];
  /** Each seat's spare piece balance by seat id; pieces turned into coins come off it. */
  purses: Record<string, number>;
  departures: number;
  result?: AuctionResult;
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface AuctionAction {
  type: string;
  shape?: unknown;
  coin?: unknown;
}

export interface AuctionOptions {
  difficulty?: string;
  botDifficulty?: string;
  /** Spare piece balances by seat index; a seat without one has no pieces to turn into coins. */
  pieces?: readonly number[];
}

export type ViewCell = Cell & {
  drag?: { type: string; coin: number };
  drop?: { type: string };
};
export type ViewBoard = Omit<Board, 'cells'> & { cells: ViewCell[]; style?: string };
export type ViewControl = Control;
export interface AuctionView {
  title: string;
  phase: string | undefined;
  dueAt: number | undefined;
  boards: ViewBoard[];
  groups: { label: string; controls: ViewControl[] }[];
  table: unknown;
  help: string;
}

const money = (player: AuctionSeat): number => sum(player.coins.map((coin) => coin.value));
const active = (game: AuctionState): AuctionSeat[] => game.players.filter((row) => !row.dropped);
const seatOf = (game: AuctionState, id: string): AuctionSeat | undefined =>
  game.players.find((row) => row.id === id);
const seatAt = (game: AuctionState, id: string): AuctionSeat => required(seatOf(game, id), 'seat');
const spare = (game: AuctionState, player: AuctionSeat): number =>
  Math.max(0, Math.floor(game.purses[player.id] ?? 0));
const glyph = (index: number): string => required(glyphs[index], 'glyph');
const shapeName = (index: number): string => required(shapes[index], 'shape');
const tone = (index: number): string => required(tones[index], 'tone');

function create(
  options: AuctionOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): AuctionState {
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
  const game: AuctionState = {
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    now: base.now,
    round: base.round,
    turn: base.turn,
    players: [],
    limit: ROUNDS,
    record: [],
    card: [],
    purses: Object.fromEntries(
      base.players.map((player, index) => [player.id, options.pieces?.[index] ?? 0]),
    ),
    departures: 0,
  };
  game.card = shuffle(game.rng, LAYOUT);
  game.players = base.players.map((player): AuctionSeat => ({
    ...player,
    coins: BANK.map((value, index) => ({ value, id: index })),
    minted: 0,
    stock: [0, 0, 0],
    guess: [0, 0, 0],
    shape: null,
    bid: null,
    tray: [],
    dropped: 0,
    left: 0,
    bids: [],
  }));
  stage(game, 'tag', now, TAG_TIME);
  return game;
}

/** The most lines, then the most squares, that the shapes in stock can fill on the card. */
function evaluate(card: readonly number[], stock: readonly number[]): Bingo {
  let best: Bingo = { mask: 0, lines: 0, cells: 0 };
  for (let mask = 1; mask < 512; mask += 1) {
    const used = [0, 0, 0];
    let cells = 0;
    for (const [index, shape] of card.entries()) {
      if (mask & (1 << index)) {
        used[shape] = (used[shape] ?? 0) + 1;
        cells += 1;
      }
    }
    if (used.some((count, shape) => count > (stock[shape] ?? 0))) continue;
    const lines = BINGO_LINES.filter((line) => (mask & line) === line).length;
    if (lines > best.lines || (lines === best.lines && cells > best.cells)) {
      best = { mask, lines, cells };
    }
  }
  return best;
}

interface Row extends Bingo {
  id: string;
  seat: number;
  coins: number;
  dropped: number;
  left: number;
  place: number;
}

function conclude(game: AuctionState, now: number): void {
  const tier = (row: Row): number => (row.left ? 2 : row.dropped ? 1 : 0);
  const order = (a: Row, b: Row): number =>
    tier(a) - tier(b) ||
    (tier(a) === 2
      ? b.left - a.left
      : tier(a)
        ? 0
        : b.lines - a.lines || b.cells - a.cells || b.coins - a.coins);
  const rows = game.players
    .map((player, seat): Row => {
      player.final = evaluate(game.card, player.stock);
      return {
        id: player.id,
        seat,
        ...player.final,
        coins: money(player),
        dropped: player.dropped,
        left: player.left,
        place: 0,
      };
    })
    .sort((a, b) => order(a, b) || a.seat - b.seat);
  const last = Math.max(1, rows.length - 1);
  const scores: Record<string, number> = {};
  const messages: Record<string, string> = {};
  const pieces: Record<string, number> = {};
  for (const [index, row] of rows.entries()) {
    const before = rows[index - 1];
    row.place = index && before && !order(before, row) ? before.place : index;
    scores[row.id] = tier(row) ? 0 : (last - row.place) / last;
    messages[row.id] = row.left
      ? '중간에 나가 최하위가 됐어요.'
      : row.dropped
        ? String(row.dropped) + '라운드에 1원도 내지 못해 최하위가 됐어요.'
        : String(row.place + 1) +
          '위 · ' +
          String(row.lines) +
          '줄 빙고 · ' +
          String(row.cells) +
          '칸 채움 · 동전 ' +
          String(row.coins) +
          '원';
    if (!row.left && row.cells === game.card.length) pieces[row.id] = FULL_BOARD_PIECES;
    const final = required(game.players[row.seat]?.final, 'final');
    final.place = row.place + 1;
  }
  stage(game, 'finished', now, 0);
  game.result = { scores, messages, ranking: rows.map((row) => row.id), pieces };
}

function settleRound(game: AuctionState, now: number): void {
  const report = shapes.map((shape, index): Lot => {
    const pickers = game.players.filter((row) => row.shape === index);
    const bidders = pickers.filter((row) => (row.bid ?? 0) > 0);
    const cost = bidders.length ? Math.max(...bidders.map((row) => row.bid ?? 0)) : null;
    const winners = bidders.filter((row) => row.bid === cost);
    for (const row of winners) {
      row.stock[index] = (row.stock[index] ?? 0) + Math.floor(pickers.length / winners.length);
    }
    return { shape, cost, count: pickers.length, names: pickers.map((row) => row.name) };
  });
  const maximum = Math.max(...report.map((row) => row.cost ?? 0));
  for (const row of report) row.private = row.cost !== null && row.cost === maximum;
  const shown = Math.max(0, ...report.filter((row) => !row.private).map((row) => row.cost ?? 0));
  for (const player of game.players) {
    if (player.shape === null) continue;
    const lot = required(report[player.shape], 'lot');
    player.bids[game.round - 1] = { shape: player.shape, bid: player.bid ?? 0 };
    // Nobody is told who won, so a bot only keeps the estimate a player could make from the posted prices.
    const chance = !player.bid
      ? 0
      : !lot.private
        ? Number(player.bid === lot.cost)
        : lot.count === 1
          ? 1
          : player.bid > shown
            ? 0.5
            : 0;
    player.guess[player.shape] = (player.guess[player.shape] ?? 0) + chance * lot.count;
  }
  game.record.push(report);
  if (game.round >= game.limit || !active(game).length) conclude(game, now);
  else stage(game, 'announce', now, ANNOUNCE_TIME);
}

function startAuction(game: AuctionState, now: number): void {
  for (const player of active(game)) {
    player.tray = [];
    if (!player.coins.length && !spare(game, player)) player.dropped = game.round;
  }
  stage(game, 'auction', now, BID_TIME);
  if (active(game).every((row) => row.bid !== null)) settleRound(game, now);
}

/** True when the move was taken, else the reason it was refused (empty when the legacy game gave none). */
function act(game: AuctionState, id: string, move: AuctionAction, now: number): true | string {
  const player = seatOf(game, id);
  // `move` can arrive as anything from a room; a missing or foreign one is refused without a reason.
  if (
    !(move as AuctionAction | undefined) ||
    !player ||
    player.dropped ||
    game.phase === 'finished'
  ) {
    return '';
  }
  if (game.phase === 'tag') {
    if (move.type !== 'tag' || player.shape !== null || !int(move.shape, 0, 2)) return '';
    player.shape = move.shape;
    if (active(game).every((row) => row.shape !== null)) startAuction(game, now);
    return true;
  }
  if (player.bid !== null) return '이번 경매에 이미 입찰했어요.';
  if (game.phase !== 'auction') return '경매가 열리면 입찰할 수 있어요.';
  if (move.type === 'redeem') {
    if (!spare(game, player)) return '1점 토큰으로 바꿀 피스가 없거나 교환 한도에 도달했어요.';
    game.purses[id] = (game.purses[id] ?? 0) - 1;
    player.coins.push({ value: 1, id: BANK.length + player.minted });
    player.minted += 1;
    return true;
  }
  if (move.type === 'coin' || move.type === 'load') {
    if (!player.coins.some((coin) => coin.id === move.coin)) {
      return '아직 쓰지 않은 내 토큰을 골라 주세요.';
    }
    const coin = move.coin as number;
    const loaded = player.tray.indexOf(coin);
    if (move.type === 'coin' && loaded >= 0) player.tray.splice(loaded, 1);
    else if (loaded < 0) player.tray.push(coin);
    return true;
  }
  if (move.type === 'bid' && player.tray.length) {
    player.bid = sum(
      player.coins.filter((coin) => player.tray.includes(coin.id)).map((coin) => coin.value),
    );
    player.coins = player.coins.filter((coin) => !player.tray.includes(coin.id));
    player.tray = [];
  } else if (move.type === 'pass' && !player.coins.length) {
    player.dropped = game.round;
  } else {
    return move.type === 'pass'
      ? '토큰을 모두 쓴 뒤에 입찰을 포기할 수 있어요.'
      : '입찰함에 토큰을 하나 이상 담아 주세요.';
  }
  if (active(game).every((row) => row.bid !== null)) settleRound(game, now);
  return true;
}

function leave(game: AuctionState, id: string, now: number): void {
  const player = seatOf(game, id);
  if (!player || player.left || game.phase === 'finished') return;
  game.departures += 1;
  player.left = game.departures;
  player.dropped = player.dropped || game.round;
  if (game.players.filter((row) => !row.left).length < 2) conclude(game, now);
  else if (game.phase === 'tag' && active(game).every((row) => row.shape !== null)) {
    startAuction(game, now);
  } else if (game.phase === 'auction' && active(game).every((row) => row.bid !== null)) {
    settleRound(game, now);
  }
}

/** How many of each shape the seat's card still lacks, counting the shapes it believes it has won. */
function wanted(game: AuctionState, player: AuctionSeat): number[] {
  return shapes.map((_, shape) =>
    Math.max(
      0,
      game.card.filter((target) => target === shape).length - Math.round(player.guess[shape] ?? 0),
    ),
  );
}

// `wanted` reads the public card and the seat's own tally of shapes it won.
function chooseShape(game: AuctionState, player: AuctionSeat, bot: boolean): number {
  const needs = wanted(game, player);
  const level = botLevel(player, game.botDifficulty);
  if (!bot || atMost(level, 'easy') || !sum(needs)) return drawInt(game.rng, 0, 2);
  // Expert names the shape its board needs most instead of drawing one in proportion to need.
  if (level === 'expert') return needs.indexOf(Math.max(...needs));
  let roll = drawInt(game.rng, 1, sum(needs));
  return needs.findIndex((need) => (roll -= need) <= 0);
}

function chooseCoins(game: AuctionState, player: AuctionSeat, bot: boolean): Coin[] {
  const coins = [...player.coins].sort((a, b) => a.value - b.value);
  const later = game.limit - game.round;
  const rivals = game.players.filter((row) => row.shape === player.shape && !row.dropped).length;
  const need = wanted(game, player)[player.shape ?? 0] ?? 0;
  if (!bot || rivals < 2 || !need) return [required(coins[0], 'coin')];
  // Every later round still needs one coin, and a coin cannot be broken into change. Bots keep their pieces for emergencies.
  const usable = Math.max(1, coins.length - later);
  const level = botLevel(player, game.botDifficulty);
  // Expert bids the mean of the random spread lower levels draw.
  const spread = level === 'expert' ? 1 : drawInt(game.rng, 0, 2);
  const target = later
    ? Math.max(
        1,
        Math.round(
          ((money(player) / (later + 1)) * push[level] * (Math.min(rivals, need) + spread)) / 2,
        ),
      )
    : money(player);
  let best: { picked: Coin[]; score: number } | undefined;
  for (let mask = 1; mask < 1 << coins.length; mask += 1) {
    const picked = coins.filter((_, index) => mask & (1 << index));
    if (picked.length > usable) continue;
    const total = sum(picked.map((coin) => coin.value));
    const score = Number(total < target) * 10000 + Math.abs(total - target) * 100 + picked.length;
    if (!best || score < best.score) best = { picked, score };
  }
  return required(best, 'bid').picked;
}

function autoPlay(game: AuctionState, player: AuctionSeat, at: number, bot: boolean): void {
  if (game.phase === 'tag') {
    act(game, player.id, { type: 'tag', shape: chooseShape(game, player, bot) }, at);
    return;
  }
  if (!player.coins.length && spare(game, player)) act(game, player.id, { type: 'redeem' }, at);
  if (!player.coins.length) {
    act(game, player.id, { type: 'pass' }, at);
    return;
  }
  if (!player.tray.length) {
    for (const coin of chooseCoins(game, player, bot)) {
      act(game, player.id, { type: 'load', coin: coin.id }, at);
    }
  }
  act(game, player.id, { type: 'bid' }, at);
}

function advance(game: AuctionState, now: number): void {
  for (let index = 0; index < 22 && game.phase !== 'finished'; index += 1) {
    const { turn } = game;
    if (game.phase === 'announce' && game.dueAt !== undefined && now >= game.dueAt) {
      game.round += 1;
      for (const player of game.players) Object.assign(player, { shape: null, bid: null });
      stage(game, 'tag', game.dueAt, TAG_TIME);
    } else if (game.phase === 'tag' || game.phase === 'auction') {
      const key = game.phase === 'tag' ? 'shape' : 'bid';
      advanceGroup(
        game,
        now,
        (player) => {
          const seat = seatAt(game, player.id);
          return !seat.dropped && seat[key] === null;
        },
        (_, player, at, bot) => {
          autoPlay(game, seatAt(game, player.id), at, bot);
        },
      );
    }
    if (turn === game.turn) break;
  }
}

function seatNote(game: AuctionState, other: AuctionSeat, own: boolean): string {
  if (other.left) return '퇴장 · 최하위';
  if (game.phase === 'finished') {
    const { lines, cells, place } = required(other.final, 'final');
    const haul = glyphs.map((mark, shape) => mark + String(other.stock[shape])).join(' ');
    return (
      (other.dropped ? '입찰 실패 · 최하위' : String(place) + '위') +
      ' · ' +
      haul +
      ' · ' +
      String(lines) +
      '줄 · ' +
      String(cells) +
      '칸 · 동전 ' +
      String(money(other)) +
      '원'
    );
  }
  if (other.dropped) return '입찰 실패 · 최하위';
  if (game.phase === 'tag') {
    return other.shape === null
      ? '이름표 대기'
      : '이름표 봉인' + (own ? ' · ' + shapeName(other.shape) : '');
  }
  return (
    shapeName(required(other.shape, 'shape')) +
    (game.phase === 'auction' ? (other.bid === null ? ' · 입찰 대기' : ' · 입찰 봉인') : '')
  );
}

function view(game: AuctionState, viewer: Viewer): AuctionView {
  const id = viewer === 'spectator' ? undefined : seatId(viewer);
  const player = id === undefined ? undefined : seatOf(game, id);
  const finished = game.phase === 'finished';
  const hidden = game.phase === 'tag';
  const live = Boolean(player) && !player?.dropped && !finished;
  const bidding = live && game.phase === 'auction' && player?.bid === null;
  const groups: { label: string; controls: ViewControl[] }[] = [];
  const desk: ViewBoard[] = [];
  if (player && live && hidden && player.shape === null) {
    groups.push({
      label: '이름표를 넣을 상자',
      controls: shapes.map((_, index) =>
        control(
          glyph(index) + ' ' + shapeName(index),
          { type: 'tag', shape: index },
          null,
          tone(index),
        ),
      ),
    });
  }
  if (player && live) {
    const amount = sum(
      player.coins.filter((coin) => player.tray.includes(coin.id)).map((coin) => coin.value),
    );
    const available = player.coins
      .filter((coin) => !player.tray.includes(coin.id))
      .map((coin): ViewCell => ({
        ...cell(String(coin.value) + '원', bidding ? '입찰함에 옮기기' : null, 'gold'),
        ...(bidding && { drag: { type: 'coin', coin: coin.id } }),
      }));
    desk.push(board('내 동전 주머니 · ' + String(money(player) - amount) + '원', 5, available));
    if (bidding) {
      const placed = player.coins
        .filter((coin) => player.tray.includes(coin.id))
        .map((coin) =>
          cell(String(coin.value) + '원', '눌러서 주머니로', 'selected', {
            type: 'coin',
            coin: coin.id,
          }),
        );
      const tray: ViewCell[] = [
        { ...cell('빈 자리', '동전을 이곳으로', 'target'), drop: { type: 'load' } },
        ...placed,
      ];
      desk.push({ ...board('잠그기 전 · 입찰함 ' + String(amount) + '원', 5, []), cells: tray });
      const locks: (ViewControl & { disabled?: boolean })[] = [
        { ...control('입찰함 봉인', { type: 'bid' }), disabled: !amount },
      ];
      const reserve = spare(game, player);
      if (reserve) {
        locks.push(
          control(
            '피스 1개를 1원 동전으로',
            { type: 'redeem' },
            '남은 피스 ' + String(reserve) + '개',
          ),
        );
      }
      if (!player.coins.length) {
        locks.push(control('입찰 포기', { type: 'pass' }, '바로 최하위가 돼요', 'red'));
      }
      groups.push({ label: '비공개 입찰', controls: locks });
    }
  }
  const mask = finished && player ? (player.final?.mask ?? 0) : 0;
  const boards: ViewBoard[] = [
    {
      ...board(
        player ? '내 빙고판' : '빙고판',
        3,
        game.card.map((shape, index) =>
          cell(
            glyph(shape),
            shapeName(shape) + (mask & (1 << index) ? ' 채움' : ''),
            mask & (1 << index) ? tone(shape) : 'paper',
          ),
        ),
      ),
      style: 'mosaic',
    },
    ...desk,
    board(
      '참가석',
      4,
      game.players.map((other) =>
        cell(
          other.name,
          seatNote(game, other, other.id === id),
          other.id === id ? 'selected' : 'paper',
        ),
      ),
    ),
  ];
  if (game.record.length) {
    boards.push(
      board(
        '경매 공시',
        4,
        game.record.flatMap((report, index) => {
          const mine = player?.bids[index];
          return [
            cell(
              String(index + 1) + '라운드',
              mine ? '내 입찰 ' + glyph(mine.shape) + ' ' + String(mine.bid) + '원' : null,
              'paper',
            ),
            ...report.map((row, shape) =>
              cell(
                glyph(shape) + ' ' + row.shape + ' · ' + String(row.count) + '명',
                !row.count
                  ? '이름표 없음'
                  : (row.cost === null
                      ? '입찰 없음'
                      : row.private
                        ? '낙찰가 비공개'
                        : '낙찰가 ' + String(row.cost) + '원') +
                      ' · ' +
                      row.names.join(', '),
                'wood',
              ),
            ),
          ];
        }),
      ),
    );
  }
  // The picture table shown by the dedicated auction screen. It carries the same information as the boards above.
  const table = {
    round: game.round,
    limit: game.limit,
    card: game.card,
    me: player
      ? {
          shape: player.shape,
          bid: player.bid,
          dropped: Boolean(player.dropped),
          canTag: live && hidden && player.shape === null,
          bidding,
          coins: player.coins.map((coin) => ({
            id: coin.id,
            value: coin.value,
            loaded: player.tray.includes(coin.id),
          })),
          pieces: bidding ? spare(game, player) : 0,
        }
      : null,
    seats: game.players.map((other) => ({
      id: other.id,
      name: other.name,
      shape: hidden && other.id !== id ? null : other.shape,
      tagged: other.shape !== null,
      sealed: other.bid !== null,
      dropped: Boolean(other.dropped),
      left: Boolean(other.left),
      final: finished ? { ...other.final, stock: other.stock, coins: money(other) } : null,
    })),
    record: game.record.map((report, index) => ({
      mine: player?.bids[index] ?? null,
      lots: report.map((row) => ({
        count: row.count,
        names: row.names,
        cost: row.private ? null : row.cost,
        secret: row.private,
      })),
    })),
  };
  return {
    title: '경매 빙고 · ' + String(game.round) + '/' + String(game.limit),
    phase: game.phase,
    dueAt: game.dueAt,
    boards,
    groups,
    table,
    help: finished
      ? '모은 도형을 공개하고 빙고 줄이 가장 많아지도록 놓았어요. 빙고 줄, 채운 칸, 남은 동전 순서로 순위를 정해요.'
      : player?.dropped
        ? '1원도 내지 못해 최하위가 됐어요. 남은 경매는 지켜보기만 해요.'
        : hidden
          ? '이름표를 넣을 도형을 고르세요. 모두 넣으면 누가 어느 도형을 골랐는지 함께 공개돼요.'
          : game.phase === 'auction'
            ? '같은 도형을 고른 사람끼리 겨뤄요. 가장 많이 낸 사람이 그 도형을 고른 사람 수만큼 가져가고, 같은 금액이면 똑같이 나눠요. ' +
              '낸 동전은 돌려받지 못하고, 매 라운드 1원 이상 내지 못하면 바로 최하위예요.'
            : '도형별 낙찰가만 공개돼요. 가장 비싼 낙찰가는 비밀이고, 누가 낙찰받았는지는 끝날 때까지 본인도 몰라요.',
  };
}

/** When `advance` must run next: the phase's deadline or the next waiting computer seat's move. */
function stepOf(game: AuctionState, now: Millis): Step<AuctionState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  let wakes: (number | undefined)[] = [];
  if (game.phase === 'tag' || game.phase === 'auction') {
    const key = game.phase === 'tag' ? 'shape' : 'bid';
    wakes = game.players
      .filter((player) => player.bot && !player.dropped && player[key] === null)
      .map((player) => botDueAt(game, player));
  }
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface AuctionRoomResult {
  scores: number[];
  messages: (string | null)[];
  pieces: number[];
}

const engine: GameEngine<AuctionState, AuctionAction, AuctionView, AuctionOptions> & {
  result(state: AuctionState): AuctionRoomResult | null;
} = {
  id: 'auction-mosaic',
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
  /** The room's result by seat index: scores and messages as the legacy result, the pieces of a full board. */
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
