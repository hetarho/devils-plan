// Card Janggi (카드 장기), ported from the janggi match of games/matches/arena.mjs (ARCH-7, ARCH-13).
// Two seats seal a private order of movement cards, then move their pieces on a shared 5×6 board with the
// face-up card on top of their order. Bringing the big piece into the rival camp or taking the rival's big
// piece wins a round; two round wins end the match.

import { atLeast, botDueAt, botLevel, levelTable, scheduleBots, type BotLevel } from '../bots.ts';
import type { GameLevel } from '../levels.ts';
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

export const ENGINE_VERSION = 1;

export type JanggiPhase = '' | 'program' | 'reorder' | 'move' | 'force' | 'between' | 'finished';

export interface JanggiSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  /** Round wins. */
  score: number;
  /** Card indexes in play order; the first one is the live, face-up card. */
  program: number[];
  locked: boolean;
  /** Still on the first program of the round, which is one card shorter for the second seat of a duel. */
  firstDeck: boolean;
  left?: boolean;
}

export interface JanggiPawn {
  faction: number;
  cell: number;
  royal: boolean;
  /** The owning seat id. */
  id: string;
}

export interface JanggiState {
  rng: RngState;
  difficulty?: GameLevel | undefined;
  botDifficulty?: BotLevel | undefined;
  botWait: number;
  botStart?: number;
  botAt?: number;
  phase: JanggiPhase;
  round: number;
  turn: number;
  /** Seats in faction order: the first is red, the second blue. */
  seats: JanggiSeat[];
  /** Seat ids in this round's turn order. */
  order: string[];
  active: number;
  plies: number;
  pawns: JanggiPawn[];
  log: string[];
  dueAt?: number;
  result?: LegacyResult;
}

export interface JanggiOptions {
  difficulty?: GameLevel;
  botDifficulty?: BotLevel;
  /** Calibration seats the players in the given order, the first seat leading round one. */
  leadSeated?: boolean;
}

export type JanggiView = Record<string, unknown>;

interface MoveCard {
  name: string;
  hint: string;
  slide?: boolean;
  offsets: [number, number][];
}

const moveCards: readonly MoveCard[] = [
  {
    name: '수달',
    hint: '상하좌우 1칸',
    offsets: [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ],
  },
  {
    name: '청설모',
    hint: '둘레 8칸 중 1칸',
    offsets: [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ],
  },
  {
    name: '사슴',
    hint: '상하좌우 2칸',
    offsets: [
      [0, 2],
      [0, -2],
      [2, 0],
      [-2, 0],
    ],
  },
  {
    name: '두루미',
    hint: '곧게 2칸 간 뒤 옆으로 1칸',
    offsets: [
      [2, 1],
      [-2, 1],
      [1, 2],
      [-1, 2],
      [2, -1],
      [-2, -1],
      [1, -2],
      [-1, -2],
    ],
  },
  {
    name: '산양',
    hint: '대각선 1~2칸',
    slide: true,
    offsets: [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
      [2, 2],
      [-2, 2],
      [2, -2],
      [-2, -2],
    ],
  },
];
const width = 5;
const height = 6;
const factionTones = ['red', 'blue'];
const factionNames = ['적색', '청색'];
const camp = [2, 27];
// Big piece first, then the three small pieces beside and in front of it.
const start = [
  [2, 1, 3, 7],
  [27, 26, 28, 22],
];
const plyLimit = 120;
const planTime = 180000;
const moveTime = 90000;
const pauseTime = 2300;

// The table's bot wait, shared with the other arena matches (games/matches/arena.mjs).
const botWait = levelTable({ beginner: 3800, easy: 2800, normal: 1550, hard: 850, expert: 600 });
// Chance in a hundred of a random move, and the random spread added to each move's worth.
const slip = levelTable({ beginner: 58, easy: 35, normal: 7, hard: 0, expert: 0 });
const jitter = levelTable({ beginner: 3, easy: 3, normal: 3, hard: 3, expert: 0 });
// Weight of the big piece's march toward the rival camp in a move's worth.
const march = levelTable({ beginner: 0, easy: 0, normal: 5, hard: 5, expert: 5 });

interface Move {
  from: number;
  to: number;
}

const card = (index: number): MoveCard => {
  const found = moveCards[index];
  if (!found) throw new Error(`unknown movement card ${String(index)}`);
  return found;
};
const action = (label: string, type: string, data: Record<string, unknown> = {}) => ({
  label,
  action: { type, ...data },
});
const format = (seat: JanggiSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;
const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};
const isIndex = (index: unknown, length: number): index is number =>
  Number.isInteger(index) && (index as number) >= 0 && (index as number) < length;
const rowCol = (cell: number) =>
  `${String(Math.floor(cell / width) + 1)}행 ${String((cell % width) + 1)}열`;
const seatOf = (game: JanggiState, id: string | undefined): JanggiSeat => {
  const seat = game.seats.find((player) => player.id === id);
  if (!seat) throw new Error(`unknown janggi seat ${String(id)}`);
  return seat;
};
const moverOf = (game: JanggiState) => seatOf(game, game.order[game.active]);
/** The seat that picks the move: the mover, or the rival moving a late mover's piece. */
const chooserOf = (game: JanggiState) =>
  game.phase === 'force' ? seatOf(game, game.order[1 - game.active]) : moverOf(game);
/** The phase as it is now; a move applied in a loop may have changed it. */
const phaseOf = (game: JanggiState): JanggiPhase => game.phase;

function liveCard(seat: JanggiSeat): MoveCard | undefined {
  const first = seat.program[0];
  return first === undefined ? undefined : moveCards[first];
}

function newRound(game: JanggiState, now: Millis): void {
  game.round += 1;
  game.turn += 1;
  game.order = (game.round % 2 ? [...game.seats] : [...game.seats].reverse()).map(
    (seat) => seat.id,
  );
  game.active = 0;
  game.plies = 0;
  game.pawns = game.seats.flatMap((seat, faction) =>
    (start[faction] ?? []).map((cell, index) => ({
      faction,
      cell,
      royal: index === 0,
      id: seat.id,
    })),
  );
  for (const seat of game.seats) {
    seat.program = [];
    seat.locked = false;
    seat.firstDeck = true;
  }
  game.phase = 'program';
  game.dueAt = now + planTime;
  scheduleBots(game, now, game.botWait);
}

function movesOf(
  pawns: readonly JanggiPawn[],
  seat: JanggiSeat,
  using: MoveCard | undefined = liveCard(seat),
): Move[] {
  if (!using) return [];
  return pawns
    .filter((pawn) => pawn.id === seat.id)
    .flatMap((pawn) =>
      using.offsets.flatMap(([dx, dy]) => {
        const x = (pawn.cell % width) + dx;
        const y = Math.floor(pawn.cell / width) + dy;
        if (x < 0 || x >= width || y < 0 || y >= height) return [];
        const to = y * width + x;
        if (pawns.some((piece) => piece.cell === to && piece.id === seat.id)) return [];
        // A sliding card cannot pass a piece standing on the first diagonal step.
        if (
          using.slide &&
          Math.abs(dx) === 2 &&
          pawns.some((piece) => piece.cell === pawn.cell + (dy / 2) * width + dx / 2)
        ) {
          return [];
        }
        return [{ from: pawn.cell, to }];
      }),
    );
}

const span = (a: number, b: number) =>
  Math.max(
    Math.abs((a % width) - (b % width)),
    Math.abs(Math.floor(a / width) - Math.floor(b / width)),
  );

// How good a move is for the seat that owns the piece: a win, then safety against the rival's face-up card,
// then captures and approach. `weight` adds that much for each step the big piece stands closer to the rival camp.
function worth(game: JanggiState, seat: JanggiSeat, move: Move, weight = 0): number {
  const rival = game.seats.find((player) => player.id !== seat.id);
  const pawn = game.pawns.find((piece) => piece.cell === move.from);
  if (!pawn) throw new Error('no piece on the move origin');
  const taken = game.pawns.find((piece) => piece.cell === move.to);
  if (taken?.royal || (pawn.royal && move.to === camp[1 - pawn.faction])) return 1000;
  const pawns = game.pawns
    .filter((piece) => piece !== taken)
    .map((piece) => (piece === pawn ? { ...piece, cell: move.to } : piece));
  const own = pawns.filter((piece) => piece.id === seat.id);
  const royal = own.find((piece) => piece.royal);
  if (!royal) throw new Error('no big piece of the seat');
  const replies = rival ? movesOf(pawns, rival) : [];
  const hit = (cell: number) => replies.some((reply) => reply.to === cell);
  if (
    hit(royal.cell) ||
    replies.some(
      (reply) =>
        reply.to === camp[royal.faction] && pawns.find((piece) => piece.cell === reply.from)?.royal,
    )
  ) {
    return -500;
  }
  const rivalCamp = at(camp, 1 - royal.faction);
  const prey = pawns.find((piece) => piece.id !== seat.id && piece.royal);
  const hunters = own.filter((piece) => !piece.royal);
  const reach =
    prey && hunters.length
      ? Math.min(...hunters.map((piece) => span(piece.cell, prey.cell)))
      : span(royal.cell, rivalCamp);
  return (
    (taken ? 40 : 0) -
    (own.some((piece) => hit(piece.cell)) ? 25 : 0) -
    2 * reach -
    weight * span(royal.cell, rivalCamp)
  );
}

// `worth` reads the rival's live card, which is face up in the move, force and reorder phases.
function choose(game: JanggiState, bot: JanggiSeat, owner: JanggiSeat, moves: Move[]): Move {
  const level = botLevel(bot, game.botDifficulty);
  if (int(game.rng, 1, 100) <= slip[level]) return pick(game.rng, moves);
  // A bot moving its own piece wants the best move; a bot moving a late rival's piece wants the worst one.
  const sign = bot.id === owner.id ? 1 : -1;
  const scored = moves.map((move) => ({
    move,
    value: sign * worth(game, owner, move, march[level]) + int(game.rng, 0, jitter[level]),
  }));
  return scored.reduce((best, item) => (item.value > best.value ? item : best)).move;
}

function plan(game: JanggiState, seat: JanggiSeat): number[] {
  const cards = shuffle(game.rng, range(moveCards.length));
  // Only in reorder, where the rival's live card is face up; the first program is sealed blind.
  const level = botLevel(seat, game.botDifficulty);
  if (game.phase === 'reorder' && atLeast(level, 'normal')) {
    const value = (index: number) =>
      Math.max(
        -999,
        ...movesOf(game.pawns, seat, card(index)).map((move) =>
          worth(game, seat, move, march[level]),
        ),
      );
    const lead = cards.reduce((best, index) => (value(index) > value(best) ? index : best));
    cards.splice(cards.indexOf(lead), 1);
    cards.unshift(lead);
  }
  return cards.slice(0, programCount(game, seat));
}

function moveTurn(game: JanggiState, now: Millis): void {
  game.turn += 1;
  game.phase = 'move';
  game.dueAt = now + moveTime;
  scheduleBots(game, now, game.botWait);
}

// Final result: seats listed best first, anyone who walked out last with no score.
function settle(
  game: JanggiState,
  order: JanggiSeat[],
  value: (seat: JanggiSeat) => number,
  label: (seat: JanggiSeat) => string,
): void {
  const high = Math.max(...game.seats.map(value));
  game.result = {
    scores: Object.fromEntries(
      game.seats.map((seat) => [seat.id, high > 0 ? value(seat) / high : 0.5]),
    ),
    messages: Object.fromEntries(game.seats.map((seat) => [seat.id, label(seat)])),
    ranking: order.map((seat) => seat.id),
  };
  game.phase = 'finished';
  delete game.dueAt;
  game.turn += 1;
  for (const seat of order) if (seat.left) game.result.scores[seat.id] = 0;
}

function finishRound(game: JanggiState, winner: JanggiSeat | null, now: Millis): void {
  if (winner) winner.score += 1;
  if ((winner?.score ?? 0) >= 2 || game.seats.length === 1) {
    settle(
      game,
      [...game.seats].sort((a, b) => b.score - a.score),
      (seat) => seat.score,
      (seat) => `${String(seat.score)}판 승리`,
    );
  } else {
    if (!winner) {
      game.round -= 1;
      game.log.push('승부가 나지 않아 이번 판을 다시 시작해요.');
    }
    game.phase = 'between';
    game.turn += 1;
    game.dueAt = now + pauseTime;
  }
}

function closeProgram(game: JanggiState, seat: JanggiSeat, now: Millis): void {
  seat.locked = true;
  if (game.phase === 'reorder') {
    game.active = (game.active + 1) % game.order.length;
    moveTurn(game, now);
  } else if (game.seats.every((player) => player.locked)) moveTurn(game, now);
}

function programCount(game: JanggiState, seat: JanggiSeat): number {
  return seat.firstDeck && game.seats.length === 2 && seat.id !== game.order[0] ? 4 : 5;
}

function movementCard(shown: MoveCard) {
  return {
    label: shown.name,
    detail: shown.hint,
    appearance: 'janggi-card',
    diagram: shown.offsets.map(([x, y]) => (y + 2) * 5 + x + 2) as number[] | undefined,
  };
}

function programControls(game: JanggiState, seat: JanggiSeat) {
  const slots = programCount(game, seat);
  const used = seat.program;
  const hand = {
    label: `나만 보는 이동 카드 · ${String(used.length)}/${String(slots)}`,
    style: 'janggi-hand',
    controls: moveCards.map((shown, index) => ({
      ...movementCard(shown),
      ...action(shown.name, 'card', { card: index }),
      ...(used.includes(index) ? { appearance: 'janggi-used', diagram: undefined } : {}),
      drag: { type: 'place-card', card: index },
      disabled: used.includes(index) || used.length >= slots,
    })),
  };
  const queue = {
    label: '이동 순서',
    style: 'janggi-queue',
    columns: slots,
    controls: range(slots).map((index) => {
      const placed = used[index];
      const dropFrom: (number | null)[] = range(used.length).filter(
        (from) => from !== index && (placed !== undefined || from < used.length - 1),
      );
      if (used.length < slots) dropFrom.push(null);
      return {
        ...(placed === undefined
          ? { appearance: 'janggi-empty', label: '빈 슬롯' }
          : movementCard(card(placed))),
        badge: index + 1,
        ariaLabel: `${String(index + 1)}번 슬롯 · ${placed === undefined ? '비어 있음' : card(placed).name + ' · ' + card(placed).hint}`,
        drag: placed === undefined ? undefined : { type: 'place-card', card: placed, from: index },
        ...(index <= used.length && dropFrom.length ? { drop: { index }, dropFrom } : {}),
      };
    }),
  };
  const commands = {
    label: '',
    style: 'janggi-commands',
    controls: [
      {
        ...action('마지막 카드 빼기', 'unpick'),
        text: '카드 빼기',
        detail: '선택 카드 또는 마지막 카드',
        disabled: !used.length,
        drop: { type: 'return-card' },
        dropFrom: range(used.length),
      },
      {
        ...action('카드 뒷면으로 고정', 'seal'),
        text: '순서 봉인',
        disabled: used.length !== slots,
        tone: 'selected',
      },
    ],
  };
  return [hand, queue, commands];
}

interface Input {
  type?: unknown;
  card?: unknown;
  index?: unknown;
  from?: unknown;
  to?: unknown;
}

const isInput = (value: unknown): value is Input => typeof value === 'object' && value !== null;

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: JanggiState, id: string, move: unknown, now: Millis): true | string | false {
  const seat = game.seats.find((player) => player.id === id);
  if (!seat || !isInput(move)) return false;
  const mover = moverOf(game);
  if ((game.phase === 'program' || (game.phase === 'reorder' && mover === seat)) && !seat.locked) {
    const program = seat.program;
    const count = programCount(game, seat);
    if (
      move.type === 'card' &&
      isIndex(move.card, moveCards.length) &&
      !program.includes(move.card) &&
      program.length < count
    ) {
      program.push(move.card);
      return true;
    }
    if (
      move.type === 'place-card' &&
      isIndex(move.card, moveCards.length) &&
      isIndex(move.index, count) &&
      move.index <= program.length
    ) {
      const from = program.indexOf(move.card);
      if (from < 0) {
        if (move.from !== undefined || program.length >= count) {
          return '카드가 이미 옮겨졌거나 슬롯이 가득 찼어요. 카드와 빈 슬롯을 다시 골라 주세요.';
        }
        program.splice(move.index, 0, move.card);
      } else if (move.from !== from || move.index === from) {
        return false;
      } else if (move.index < program.length) {
        [program[from], program[move.index]] = [at(program, move.index), at(program, from)];
      } else {
        if (from === program.length - 1) return false;
        program.splice(from, 1);
        program.push(move.card);
      }
      return true;
    }
    if (
      move.type === 'return-card' &&
      isIndex(move.card, moveCards.length) &&
      isIndex(move.from, program.length) &&
      program[move.from] === move.card
    ) {
      program.splice(move.from, 1);
      return true;
    }
    if (move.type === 'unpick' && program.length) {
      program.pop();
      return true;
    }
    if (move.type === 'seal' && program.length === count) {
      closeProgram(game, seat, now);
      return true;
    }
    return move.type === 'seal'
      ? '필요한 이동 카드를 모두 배치한 뒤 봉인해 주세요.'
      : '아직 쓰지 않은 카드와 배치할 슬롯을 골라 주세요.';
  }
  // After a missed clock the rival moves one of the late player's pieces with the late player's face-up card.
  if (game.phase !== 'move' && game.phase !== 'force') return false;
  const chooser = chooserOf(game);
  if (chooser !== seat) return false;
  const moves = movesOf(game.pawns, mover);
  if (move.type === 'move') {
    if (!moves.some((item) => item.from === move.from && item.to === move.to)) {
      return '공개된 이동 카드로 갈 수 있는 칸을 골라 주세요.';
    }
    const to = move.to as number;
    const pawn = game.pawns.find((piece) => piece.cell === move.from);
    if (!pawn) return false;
    const captured = game.pawns.find((piece) => piece.cell === to);
    if (captured) game.pawns = game.pawns.filter((piece) => piece !== captured);
    pawn.cell = to;
    game.log.push(
      `${mover.name} · ${liveCard(mover)?.name ?? ''} · ${rowCol(to)}` +
        (chooser === mover ? '' : ` · ${chooser.name} 님이 대신 이동`),
    );
    if (captured?.royal || (pawn.royal && pawn.cell === camp[1 - pawn.faction])) {
      finishRound(game, mover, now);
      return true;
    }
  } else if (move.type !== 'pass' || moves.length) return false;
  mover.program.shift();
  game.plies += 1;
  if (game.plies >= plyLimit) {
    finishRound(game, null, now);
  } else if (!mover.program.length) {
    mover.firstDeck = false;
    mover.locked = false;
    game.phase = 'reorder';
    game.turn += 1;
    game.dueAt = now + planTime;
    scheduleBots(game, now, game.botWait);
  } else {
    game.active = (game.active + 1) % game.order.length;
    moveTurn(game, now);
  }
  return true;
}

const isDue = (game: JanggiState, seat: JanggiSeat, now: Millis) => {
  const due = botDueAt(game, seat);
  return due !== undefined && now >= due;
};

function step(game: JanggiState, now: Millis): void {
  if (game.phase === 'between' && game.dueAt !== undefined && now >= game.dueAt) {
    newRound(game, now);
  }
  if (game.phase === 'program' || game.phase === 'reorder') {
    const candidates = (game.phase === 'program' ? game.seats : [moverOf(game)]).filter(
      (seat) => !seat.locked,
    );
    for (const seat of candidates) {
      if ((game.dueAt !== undefined && now >= game.dueAt) || (seat.bot && isDue(game, seat, now))) {
        if (seat.bot && !seat.program.length) seat.program = plan(game, seat);
        const available = shuffle(
          game.rng,
          range(moveCards.length).filter((index) => !seat.program.includes(index)),
        );
        while (seat.program.length < programCount(game, seat)) {
          const next = available.pop();
          if (next === undefined) break;
          seat.program.push(next);
        }
        play(game, seat.id, { type: 'seal' }, now);
      }
    }
  } else if (game.phase === 'move' || game.phase === 'force') {
    const mover = moverOf(game);
    const chooser = chooserOf(game);
    const late = game.dueAt !== undefined && now >= game.dueAt;
    if (!late && !(chooser.bot && isDue(game, chooser, now))) return;
    const moves = movesOf(game.pawns, mover);
    if (!moves.length) play(game, chooser.id, { type: 'pass' }, now);
    else if (!late) {
      play(game, chooser.id, { type: 'move', ...choose(game, chooser, mover, moves) }, now);
    } else if (phaseOf(game) === 'move' && game.seats.length > 1) {
      game.phase = 'force';
      game.turn += 1;
      game.dueAt = now + moveTime;
      scheduleBots(game, now, game.botWait);
    } else play(game, chooser.id, { type: 'move', ...pick(game.rng, moves) }, now);
  }
}

function depart(game: JanggiState, index: number): void {
  const seat = game.seats.find((player) => player.id === seatId(index));
  if (!seat || game.result) return;
  seat.left = true;
  settle(
    game,
    [...game.seats].sort((a, b) => Number(Boolean(a.left)) - Number(Boolean(b.left))),
    (player) => Number(!player.left),
    (player) => (player.left ? '경기 중 나감' : '상대가 나가서 이겼어요.'),
  );
}

/** When `advance` must run next: the phase deadline or the computer seats' move time. */
function deadlineOf(game: JanggiState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  const bots = game.seats.filter((seat) => seat.bot);
  return nextAfter(now, [game.dueAt, ...bots.map((seat) => botDueAt(game, seat))]);
}

const stepOf = (game: JanggiState, now: Millis): Step<JanggiState> => ({
  state: game,
  deadline: deadlineOf(game, now),
});

function create(
  options: JanggiOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): JanggiState {
  const { botDifficulty } = options;
  const rng = createRng(seed);
  const players: JanggiSeat[] = seats.map(({ name, bot, botDifficulty: level }, index) => ({
    id: seatId(index),
    name,
    bot,
    botDifficulty: level,
    score: 0,
    program: [],
    locked: false,
    firstDeck: true,
  }));
  const game: JanggiState = {
    rng,
    difficulty: options.difficulty,
    botDifficulty,
    botWait: botWait[botLevel(undefined, botDifficulty)],
    phase: '',
    round: 0,
    turn: 0,
    seats: shuffle(rng, players),
    order: [],
    active: 0,
    plies: 0,
    pawns: [],
    log: [],
  };
  // Calibration seats the players in the given order, first seat leading round one; the draw still runs so the
  // rest of the match keeps its random sequence.
  if (options.leadSeated) game.seats = players;
  newRound(game, now);
  return game;
}

function view(game: JanggiState, viewer: Viewer): JanggiView {
  const seat =
    viewer === 'spectator' ? undefined : game.seats.find((player) => player.id === seatId(viewer));
  const mover = moverOf(game);
  const forced = game.phase === 'force';
  const chooser = chooserOf(game);
  const planning =
    Boolean(seat) &&
    (game.phase === 'program' || (game.phase === 'reorder' && mover === seat)) &&
    !seat?.locked;
  const moving = Boolean(seat) && (game.phase === 'move' || forced) && chooser === seat;
  const moves = moving ? movesOf(game.pawns, mover) : [];
  // The cards are placed and the next one is played against the pieces, so the board stays on the table in
  // every phase (public/match-view.js `keep`).
  const board = {
    label: '장기판',
    style: 'janggi-board',
    keep: true,
    columns: width,
    cells: range(width * height).map((cell) => {
      const pawn = game.pawns.find((piece) => piece.cell === cell);
      const from = moves.filter((move) => move.to === cell).map((move) => move.from);
      const origin = moves.some((move) => move.from === cell);
      const home = camp.indexOf(cell);
      return {
        text: pawn?.royal ? '王' : '',
        symbol: pawn && !pawn.royal ? `${factionTones[pawn.faction] ?? ''}-pawn` : undefined,
        appearance: pawn ? (pawn.royal ? 'janggi-royal' : 'janggi-soldier') : undefined,
        tone: pawn && factionTones[pawn.faction],
        home: factionTones[home],
        ariaLabel: [
          rowCol(cell),
          pawn && `${factionNames[pawn.faction] ?? ''} ${pawn.royal ? '큰 말' : '작은 말'}`,
          home >= 0 && `${factionNames[home] ?? ''} 진영`,
          from.length && (pawn ? '잡을 수 있는 말' : '이동 가능'),
        ]
          .filter(Boolean)
          .join(' · '),
        drag: origin ? { type: 'move', from: cell } : undefined,
        drop: from.length ? { to: cell } : undefined,
        dropFrom: from.length ? from : undefined,
      };
    }),
  };
  const groups: Record<string, unknown>[] = planning && seat ? programControls(game, seat) : [];
  groups.push({
    label: '',
    style: 'janggi-seats',
    controls: game.seats.map((player, index) => ({
      label: format(player),
      detail: `${factionNames[index] ?? ''} · ${String(player.score)}승`,
      tone: factionTones[index],
      appearance: 'janggi-seat',
    })),
  });
  if (moving && !moves.length) {
    groups.push({ label: '이동할 수 있는 말이 없어요', controls: [action('차례 넘기기', 'pass')] });
  }
  if (game.phase === 'move' || forced || game.phase === 'reorder') {
    // The live card of each seat is what the move is made with, so it stays on the table beside the upcoming
    // cards. While I am still ordering my own cards, they and the board come first (the reorder is planned,
    // not played).
    groups.push({
      label: '공개 이동 카드',
      style: 'janggi-revealed',
      keep: !planning,
      controls: game.seats.map((player) => {
        const shown = game.phase === 'reorder' && player === mover ? undefined : liveCard(player);
        return shown
          ? {
              ...movementCard(shown),
              caption: player === mover ? '현재 차례' : undefined,
              detail: `${shown.name} · ${shown.hint} · 뒷면 ${String(player.program.length - 1)}장`,
              label: format(player),
              tone: player === mover ? 'active' : undefined,
            }
          : {
              label: format(player),
              detail: '카드 순서를 다시 정하는 중',
              appearance: 'janggi-back',
            };
      }),
    });
    // My upcoming cards are what the next move is planned from, so they are never put away.
    if (seat && seat.program.length > 1 && !planning) {
      groups.push({
        label: '내 남은 카드 순서',
        style: 'janggi-remaining',
        keep: true,
        controls: seat.program
          .slice(1)
          .map((index, place) => ({ ...movementCard(card(index)), badge: place + 2 })),
      });
    }
  }
  const movingNow = moving && moves.length > 0;
  return {
    layout: 'janggi',
    title:
      game.phase === 'finished'
        ? '카드 장기 결과'
        : planning
          ? '이동 카드 순서 만들기'
          : game.phase === 'between'
            ? '다음 판 준비'
            : game.phase === 'program'
              ? '상대도 카드 순서를 정하는 중'
              : movingNow
                ? forced
                  ? `${mover.name} 님의 말을 대신 옮기기`
                  : '내 말 이동'
                : forced
                  ? `${chooser.name} 님이 ${mover.name} 님의 말을 옮기는 중`
                  : `${mover.name} 차례`,
    phase: game.phase,
    dueAt: game.dueAt,
    boards: [board],
    groups,
    help: planning
      ? '카드를 슬롯에 놓으세요. 슬롯끼리 옮기면 두 카드의 순서가 바뀝니다. 왼쪽 카드부터 사용합니다.'
      : movingNow && forced
        ? '상대가 시간을 넘겼어요. 상대의 공개 카드대로 상대 말을 옮기세요.'
        : movingNow && liveCard(mover)?.slide
          ? '대각선으로 두 칸 갈 때는 첫 칸이 비어 있어야 해요.'
          : '큰 말을 상대 진영에 들이거나 상대 큰 말을 잡으세요.',
    results: game.log.slice(-3),
  };
}

const engine: GameEngine<JanggiState, unknown, JanggiView, JanggiOptions> & {
  result(state: JanggiState): ReturnType<typeof resultBySeat>;
} = {
  id: 'card-program',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    step(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    depart(game, seat);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
