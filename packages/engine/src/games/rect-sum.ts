// Count the Rectangles (네모 세기), ported from the rectangles match of games/matches/arena.mjs (ARCH-7, ARCH-13).
// Seats race to buzz and call how many rectangles on the board sum to the target; a wrong call locks the team
// for that board. Teams of three form first when the table seats enough people.

import { botLevel, levelTable, type BotLevel } from '../bots.ts';
import {
  DEFAULT_GAME_LEVEL,
  levelValues,
  RECT_ANSWER_LIMIT,
  RECT_IRREGULAR_BOX,
  type GameLevel,
} from '../levels.ts';
import { createRng, int, pick, type RngState } from '../rng.ts';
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

export const ENGINE_VERSION = 2;

/** A table number while teams form, else the id of the seat that plays alone. */
type TeamId = string | number;

export type RectPhase = '' | 'teams' | 'race' | 'guess' | 'point' | 'finished';

export interface RectSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  score: number;
  hits: number;
  team?: TeamId | undefined;
  left?: boolean;
  sitAt?: number;
  alone?: boolean;
  buzzAt?: number;
  sayAt?: number;
}

export interface RectTeam {
  id: TeamId;
  label: string;
  score: number;
  /** 0 while racing, else the order in which the team won. */
  won: number;
  /** Seat indexes. */
  members: number[];
}

export interface RectState {
  rng: RngState;
  difficulty: GameLevel;
  botDifficulty?: BotLevel | undefined;
  phase: RectPhase;
  round: number;
  turn: number;
  log: string[];
  idle: number;
  seats: RectSeat[];
  exile: boolean;
  winsToQualify: number;
  goal?: number | undefined;
  size: number;
  drafted: boolean;
  tables: number;
  teams: RectTeam[];
  needed: number;
  /** Row-major cell values of the `size`×`size` box; a hole and a blank hold 0. */
  numbers: number[];
  /** Cells cut out of the board: no rectangle may hold one. Absent in states from before the irregular boards. */
  holes?: number[];
  target: number;
  answer: number;
  buzzer: string | null;
  locked: TeamId[];
  buzzed: boolean;
  deadline: number;
  raceAt: number;
  dueAt?: number | undefined;
  result?: LegacyResult;
}

export interface RectOptions {
  difficulty?: GameLevel;
  botDifficulty?: BotLevel;
  /** `exile` plays the exile match: everyone alone, one right call survives. */
  matchVariant?: string;
  /** Either Or: right calls a team needs, how many teams must win, and the seat indexes that play alone. */
  rectWins?: number;
  rectGoal?: number;
  rectSolo?: number[];
}

export type RectView = Record<string, unknown>;

// The table's bot wait, also each seat's own wait before it sits at a Rectangle Count table.
const botWait = levelTable({ beginner: 3800, easy: 2800, normal: 1550, hard: 850, expert: 600 });

// Time a bot needs before it trusts its count, and how often that count is right. `normal`'s accuracy is calibrated
// against the reference player of games/calibration (GAMES-20); easy and beginner sit just below it to keep the order.
const rectPace = levelTable<readonly [number, number, number]>({
  beginner: [101800, 203550, 6],
  easy: [75000, 150000, 7],
  normal: [40000, 100000, 8],
  hard: [18000, 45000, 85],
  expert: [12450, 31150, 100],
});
// A full team shares its first buzz and any resulting lock. Its normal accuracy is calibrated against a team
// of three independent reference players (GAMES-20).
const fullTeamNormalAccuracy = 12;
const answerTime = 300000;

const rectAction = (label: string, type: string, data: Record<string, unknown> = {}) => ({
  label,
  action: { type, ...data },
});
const teamOf = (game: RectState, seat: RectSeat | undefined) =>
  game.teams.find((team) => team.id === seat?.team);
const isOpen = (game: RectState, team: RectTeam | undefined): team is RectTeam =>
  team !== undefined &&
  !team.won &&
  !game.locked.includes(team.id) &&
  team.members.some((member) => !game.seats[member]?.left);
const tableOf = (game: RectState, table: TeamId) =>
  game.seats.filter((seat) => seat.team === table);
const isLoose = (game: RectState, seat: RectSeat) =>
  !seat.left &&
  (seat.team === undefined ||
    (typeof seat.team === 'number' && tableOf(game, seat.team).length < 3));
/** The phase as it is now; a move applied in a loop may have changed it. */
const phaseOf = (game: RectState): RectPhase => game.phase;
const seatById = (game: RectState, id: string | null) => game.seats.find((seat) => seat.id === id);

/** The sum of every rectangle that holds no hole, through 2D prefix sums of the values and of the holes. */
export function rectangleSums(
  numbers: readonly number[],
  holes: readonly number[],
  size: number,
): number[] {
  const side = size + 1;
  const total = new Array<number>(side * side).fill(0);
  const cut = new Array<number>(side * side).fill(0);
  const hole = new Set(holes);
  const at = (grid: readonly number[], row: number, col: number) => grid[row * side + col] ?? 0;
  for (let row = 1; row <= size; row += 1) {
    for (let col = 1; col <= size; col += 1) {
      const cell = (row - 1) * size + col - 1;
      const corner = (grid: readonly number[]) =>
        at(grid, row - 1, col) + at(grid, row, col - 1) - at(grid, row - 1, col - 1);
      total[row * side + col] = (numbers[cell] ?? 0) + corner(total);
      cut[row * side + col] = Number(hole.has(cell)) + corner(cut);
    }
  }
  const box = (grid: readonly number[], top: number, left: number, bottom: number, right: number) =>
    at(grid, bottom + 1, right + 1) -
    at(grid, top, right + 1) -
    at(grid, bottom + 1, left) +
    at(grid, top, left);
  const sums: number[] = [];
  for (let top = 0; top < size; top += 1) {
    for (let bottom = top; bottom < size; bottom += 1) {
      for (let left = 0; left < size; left += 1) {
        for (let right = left; right < size; right += 1) {
          if (box(cut, top, left, bottom, right)) break;
          sums.push(box(total, top, left, bottom, right));
        }
      }
    }
  }
  return sums;
}

/** How many hole-free rectangles sum to the target; a blank counts as 0. */
export function countRectangles(
  numbers: readonly number[],
  holes: readonly number[],
  size: number,
  target: number,
): number {
  return rectangleSums(numbers, holes, size).filter((sum) => sum === target).length;
}

/** The first few positive targets no rectangle reaches; the largest positive total plus one always qualifies. */
function missingTargets(game: RectState, sums: readonly number[]): number[] {
  const reached = new Set(sums);
  const top = game.numbers.reduce((total, value) => total + Math.max(0, value), 0);
  return range(top + 1)
    .map((value) => value + 1)
    .filter((value) => !reached.has(value))
    .slice(0, 6);
}

const neighbours = (cell: number, size: number): number[] => {
  const row = Math.floor(cell / size);
  const col = cell % size;
  return [
    row > 0 ? cell - size : -1,
    row < size - 1 ? cell + size : -1,
    col > 0 ? cell - 1 : -1,
    col < size - 1 ? cell + 1 : -1,
  ].filter((next) => next >= 0);
};

/** True when the cells left after cutting `cell` too still form one edge-connected board. */
function staysConnected(size: number, holes: ReadonlySet<number>, cell: number): boolean {
  const open = range(size * size).filter((index) => index !== cell && !holes.has(index));
  const start = open[0];
  if (start === undefined) return false;
  const seen = new Set([start]);
  const queue = [start];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const near of neighbours(next, size)) {
      if (near !== cell && !holes.has(near) && !seen.has(near)) {
        seen.add(near);
        queue.push(near);
      }
    }
  }
  return seen.size === open.length;
}

/** Cuts 15–22 holes in clusters, mostly from the edges inward and some inside, keeping the board connected. */
function cutHoles(rng: RngState, size: number): number[] {
  const holes = new Set<number>();
  const count = int(rng, 15, 22);
  const cells = range(size * size);
  const edge = cells.filter((cell) => neighbours(cell, size).length < 4);
  for (let guard = 0; holes.size < count && guard < 200; guard += 1) {
    const pool = (int(rng, 1, 3) <= 2 ? edge : cells).filter((cell) => !holes.has(cell));
    if (!pool.length) break;
    let cell = pick(rng, pool);
    for (let grown = int(rng, 2, 5); grown > 0 && holes.size < count; grown -= 1) {
      if (!holes.has(cell) && staysConnected(size, holes, cell)) holes.add(cell);
      const next = neighbours(cell, size).filter((near) => !holes.has(near));
      if (!next.length) break;
      cell = pick(rng, next);
    }
  }
  return [...holes].sort((a, b) => a - b);
}

/** A board's cell values: a blank by the step's share, else 1 to the step's top, negative a third of the time. */
function dealNumbers(game: RectState, cells: number, holes: ReadonlySet<number>): number[] {
  const { rng } = game;
  const { blank, negative: signed, numbers } = levelValues('rect-sum', game.difficulty);
  const blankChance = (blank as number) / 10;
  const top = (numbers as readonly [number, number])[1];
  return range(cells).map((cell) => {
    if (holes.has(cell)) return 0;
    if (int(rng, 1, 10) <= blankChance) return 0;
    const value = int(rng, 1, top);
    return value * (signed && int(rng, 1, 3) === 1 ? -1 : 1);
  });
}

// Step 5: about thirty connected cells in a 7×7 box. About one board in five is a trap: a target of 0 over many
// blanks when that counts more than fifty rectangles, else a target no rectangle reaches.
function dealIrregular(game: RectState): void {
  const { rng, size } = game;
  game.holes = cutHoles(rng, size);
  game.numbers = dealNumbers(game, size * size, new Set(game.holes));
  const sums = rectangleSums(game.numbers, game.holes, size);
  // With this many blanks a random rectangle often sums to 0; a 0 target is kept for the trap.
  const nonzero = sums.filter((sum) => sum !== 0);
  game.target = pick(rng, nonzero.length ? nonzero : sums);
  if (int(rng, 1, 5) === 1) {
    const zeros = sums.filter((sum) => sum === 0).length;
    game.target = int(rng, 0, 1) === 0 && zeros > 50 ? 0 : pick(rng, missingTargets(game, sums));
  }
  game.answer = sums.filter((sum) => sum === game.target).length;
}

// Steps 1 to 4 deal the square board with the draws the golden records were made with.
function dealSquare(game: RectState): void {
  const { size, rng } = game;
  game.holes = [];
  game.numbers = dealNumbers(game, size ** 2, new Set());
  const row = int(rng, 0, size - 1);
  const column = int(rng, 0, size - 1);
  const height = int(rng, 1, Math.min(size - row, 3));
  const width = int(rng, 1, Math.min(size - column, 3));
  game.target = 0;
  for (let y = row; y < row + height; y += 1) {
    for (let x = column; x < column + width; x += 1) game.target += game.numbers[y * size + x] ?? 0;
  }
  const sums = rectangleSums(game.numbers, [], size);
  // About one board in eight has no matching rectangle at all, so "0" is a real answer.
  if (int(rng, 1, 8) === 1) game.target = pick(rng, missingTargets(game, sums));
  game.answer = sums.filter((sum) => sum === game.target).length;
}

function finish(game: RectState): void {
  const place = (seat: RectSeat): number[] => {
    const team = teamOf(game, seat);
    return [
      Number(Boolean(seat.left)),
      team && team.won > 0 ? team.won : Infinity,
      -(team?.score ?? 0),
      -seat.hits,
      game.seats.indexOf(seat),
    ];
  };
  const ranking = [...game.seats].sort((a, b) => {
    const [first, second] = [place(a), place(b)];
    const at = first.findIndex((value, index) => value !== second[index]);
    return (first[at] ?? 0) < (second[at] ?? 0) ? -1 : 1;
  });
  game.result = {
    ranking: ranking.map((seat) => seat.id),
    scores: Object.fromEntries(
      game.seats.map((seat) => [
        seat.id,
        seat.left ? 0 : (teamOf(game, seat)?.score ?? 0) / game.winsToQualify,
      ]),
    ),
    messages: Object.fromEntries(
      game.seats.map((seat) => {
        const team = teamOf(game, seat);
        const outcome = team?.won
          ? game.exile
            ? '생존 확정'
            : '승리'
          : game.exile
            ? '탈락'
            : '패배';
        return [seat.id, `${outcome} · ${String(team?.score ?? 0)}문제 정답`];
      }),
    ),
  };
  game.phase = 'finished';
  game.dueAt = undefined;
  game.turn += 1;
}

function newBoard(game: RectState, now: Millis): void {
  const racing = game.teams.filter(
    (team) => !team.won && team.members.some((member) => !game.seats[member]?.left),
  );
  // Two boards in a row that nobody even buzzed on end an abandoned table.
  if (
    game.teams.filter((team) => team.won).length >= game.needed ||
    !racing.length ||
    game.idle >= 2
  ) {
    finish(game);
    return;
  }
  game.round += 1;
  game.turn += 1;
  if (levelValues('rect-sum', game.difficulty).holes) dealIrregular(game);
  else dealSquare(game);
  game.buzzer = null;
  game.locked = [];
  game.buzzed = false;
  game.phase = 'race';
  game.deadline = now + answerTime;
  game.dueAt = game.deadline;
  game.raceAt = now;
  for (const seat of game.seats) {
    const [soonest, latest] = rectPace[botLevel(seat, game.botDifficulty)];
    seat.buzzAt = now + int(game.rng, soonest, latest);
  }
}

function formTeams(game: RectState, now: Millis): void {
  game.teams = [];
  let number = 0;
  for (const [index, seat] of game.seats.entries()) {
    if (typeof seat.team !== 'number' || tableOf(game, seat.team).length !== 3) seat.team = seat.id;
    let team = teamOf(game, seat);
    if (!team) {
      const id: TeamId = seat.team;
      const label = id === seat.id ? seat.name : `${String((number += 1))}팀`;
      team = { id, label, score: 0, won: 0, members: [] };
      game.teams.push(team);
    }
    team.members.push(index);
  }
  game.needed =
    game.goal ??
    (game.exile
      ? Math.max(1, game.teams.length - 1)
      : Math.max(1, Math.floor(game.teams.length / 2)));
  newBoard(game, now);
}

// Seating closes as soon as the people still standing could not fill another table of three.
function seated(game: RectState, now: Millis): void {
  if (game.seats.filter((seat) => isLoose(game, seat)).length < 3) formTeams(game, now);
}

function say(game: RectState, seat: RectSeat, value: number | null, now: Millis): void {
  const team = teamOf(game, seat);
  if (!team) return;
  const correct = value === game.answer;
  game.log.push(
    `${seat.name} · ${value === null ? '시간 초과' : String(value)} · ${correct ? '정답' : '오답'}`,
  );
  if (correct) {
    team.score += 1;
    seat.hits += 1;
    if (team.score >= game.winsToQualify) {
      team.won = game.teams.filter((other) => other.won).length + 1;
    }
  } else game.locked.push(team.id);
  if (correct || now >= game.deadline || !game.teams.some((other) => isOpen(game, other))) {
    game.phase = 'point';
    game.dueAt = now + 2000;
  } else {
    game.phase = 'race';
    game.buzzer = null;
    game.dueAt = game.deadline;
    game.raceAt = now;
  }
  game.turn += 1;
}

interface Move {
  type?: unknown;
  team?: unknown;
  value?: unknown;
}

const isMove = (value: unknown): value is Move => typeof value === 'object' && value !== null;
const isTableIndex = (value: unknown, tables: number): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < tables;

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: RectState, id: string, move: unknown, now: Millis): true | string | false {
  const seat = game.seats.find((player) => player.id === id && !player.left);
  if (!seat || !isMove(move)) return false;
  if (game.phase === 'teams' && move.type === 'join') {
    if (!isLoose(game, seat) || move.team === seat.team) return false;
    if (
      move.team !== 'solo' &&
      (!isTableIndex(move.team, game.tables) || tableOf(game, move.team).length >= 3)
    ) {
      return '빈자리가 있는 테이블을 골라 주세요.';
    }
    seat.team = move.team === 'solo' ? id : move.team;
    seated(game, now);
    return true;
  }
  if (game.phase === 'race' && move.type === 'buzz') {
    if (!isOpen(game, teamOf(game, seat))) {
      return '우리 팀이 버저를 누를 수 있는 차례를 기다려 주세요.';
    }
    game.buzzer = id;
    game.buzzed = true;
    game.phase = 'guess';
    game.dueAt = now + 10000;
    seat.sayAt = now + 1500;
    game.turn += 1;
    game.log.push(`${seat.name} · 버저`);
    return true;
  }
  if (game.phase === 'guess' && game.buzzer === id && move.type === 'say') {
    const { value } = move;
    if (
      value === null ||
      (Number.isInteger(value) && Number(value) >= 0 && Number(value) <= RECT_ANSWER_LIMIT)
    ) {
      say(game, seat, value as number | null, now);
      return true;
    }
    return `직사각형 수는 0~${String(RECT_ANSWER_LIMIT)} 사이의 정수로 입력해 주세요.`;
  }
  return false;
}

function step(game: RectState, now: Millis): void {
  for (let guard = 0; guard < 80 && game.phase !== 'finished'; guard += 1) {
    const { turn } = game;
    if (game.phase === 'teams') {
      for (const seat of game.seats.filter(
        (player) => player.bot && now >= (player.sitAt ?? Infinity),
      )) {
        // A join can close the seating, so the phase is read again for each seat.
        if (phaseOf(game) !== 'teams' || !isLoose(game, seat)) continue;
        // In Either Or every bot here chose a team; at a standalone table half of them prefer to play alone.
        if (!game.drafted && seat.team === undefined && seat.alone === undefined) {
          seat.alone = int(game.rng, 0, 1) === 1;
        }
        const open = range(game.tables)
          .filter((table) => tableOf(game, table).length < 3 && table !== seat.team)
          .sort((a, b) => tableOf(game, b).length - tableOf(game, a).length)[0];
        const better =
          open !== undefined &&
          (seat.team === undefined ||
            tableOf(game, open).length >= tableOf(game, seat.team).length);
        const at = seat.sitAt ?? now;
        if (seat.alone) play(game, seat.id, { type: 'join', team: 'solo' }, at);
        else if (better) play(game, seat.id, { type: 'join', team: open }, at);
      }
      if (phaseOf(game) === 'teams' && now >= (game.dueAt ?? Infinity)) {
        formTeams(game, game.dueAt ?? now);
      }
    } else if (game.phase === 'point') {
      if (now >= (game.dueAt ?? Infinity)) {
        game.idle = game.buzzed ? 0 : game.idle + 1;
        newBoard(game, game.dueAt ?? now);
      }
    } else if (game.phase === 'race') {
      const dueAt = game.dueAt ?? Infinity;
      const bot = game.seats
        .filter(
          (seat) =>
            seat.bot &&
            !seat.left &&
            now >= (seat.buzzAt ?? Infinity) &&
            isOpen(game, teamOf(game, seat)),
        )
        .sort((a, b) => (a.buzzAt ?? 0) - (b.buzzAt ?? 0))[0];
      if (bot && (bot.buzzAt ?? Infinity) < dueAt) {
        play(game, bot.id, { type: 'buzz' }, Math.max(bot.buzzAt ?? now, game.raceAt));
      } else if (now >= dueAt) {
        game.log.push('이번 문제 · 시간 초과');
        game.phase = 'point';
        game.dueAt = dueAt + 2000;
        game.turn += 1;
      }
    } else if (game.phase === 'guess') {
      const seat = seatById(game, game.buzzer);
      if (!seat) break;
      if (seat.bot && now >= (seat.sayAt ?? Infinity)) {
        const level = botLevel(seat, game.botDifficulty);
        const fullTeams =
          !game.drafted &&
          game.teams.length > 1 &&
          game.teams.every((team) => team.members.length === 3);
        const accuracy =
          level === 'normal' && fullTeams ? fullTeamNormalAccuracy : rectPace[level][2];
        const right = int(game.rng, 1, 100) <= accuracy;
        const value = right
          ? game.answer
          : game.answer + pick(game.rng, game.answer > 1 ? [-2, -1, 1, 2] : [1, 2]);
        play(game, seat.id, { type: 'say', value }, seat.sayAt ?? now);
      } else if (now >= (game.dueAt ?? Infinity)) say(game, seat, null, game.dueAt ?? now);
    }
    if (game.turn === turn) break;
  }
}

function depart(game: RectState, index: number, now: Millis): void {
  const seat = game.seats[index];
  if (!seat || seat.left || game.phase === 'finished') return;
  if (game.phase === 'guess' && game.buzzer === seat.id) say(game, seat, null, now);
  seat.left = true;
  if (game.phase === 'teams') {
    seat.team = seat.id;
    seated(game, now);
  } else if (!game.seats.some((player) => !player.left)) finish(game);
  else if (game.phase === 'race' && !game.teams.some((team) => isOpen(game, team))) {
    game.phase = 'point';
    game.dueAt = now;
    game.turn += 1;
  }
}

/** When `advance` must run next: the phase deadline or the next computer seat's move. */
function deadlineOf(game: RectState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  const bots = game.seats.filter((seat) => seat.bot && !seat.left);
  const wakes =
    game.phase === 'teams'
      ? bots.filter((seat) => isLoose(game, seat)).map((seat) => seat.sitAt)
      : game.phase === 'race'
        ? bots.filter((seat) => isOpen(game, teamOf(game, seat))).map((seat) => seat.buzzAt)
        : game.phase === 'guess'
          ? bots.filter((seat) => seat.id === game.buzzer).map((seat) => seat.sayAt)
          : [];
  return nextAfter(now, [game.dueAt, ...wakes]);
}

const stepOf = (game: RectState, now: Millis): Step<RectState> => ({
  state: game,
  deadline: deadlineOf(game, now),
});

/** A square step's side, or the box an irregular board is cut from. */
function boardSide(level: GameLevel): number {
  const { size } = levelValues('rect-sum', level);
  return typeof size === 'number' ? size : RECT_IRREGULAR_BOX;
}

function create(
  options: RectOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): RectState {
  const difficulty = options.difficulty ?? DEFAULT_GAME_LEVEL;
  const { botDifficulty } = options;
  const exile = options.matchVariant === 'exile';
  const game: RectState = {
    rng: createRng(seed),
    difficulty,
    botDifficulty,
    phase: '',
    round: 0,
    turn: 0,
    log: [],
    idle: 0,
    seats: seats.map(({ name, bot, botDifficulty: level }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: level,
      score: 0,
      hits: 0,
    })),
    exile,
    // rectSolo, rectWins and rectGoal let Either Or seat its solo players and run its one-answer extra duel.
    winsToQualify: options.rectWins ?? (exile ? 1 : 2),
    goal: options.rectGoal,
    size: boardSide(difficulty),
    drafted: Array.isArray(options.rectSolo),
    tables: 0,
    teams: [],
    needed: 0,
    numbers: [],
    target: 0,
    answer: 0,
    buzzer: null,
    locked: [],
    buzzed: false,
    deadline: 0,
    raceAt: 0,
  };
  const solo = new Set(
    exile ? game.seats.map((seat) => seat.id) : (options.rectSolo ?? []).map(seatId),
  );
  for (const seat of game.seats) if (solo.has(seat.id)) seat.team = seat.id;
  game.tables = Math.floor(game.seats.filter((seat) => seat.team === undefined).length / 3);
  if (game.tables) {
    game.phase = 'teams';
    game.dueAt = now + 60000;
    for (const seat of game.seats) seat.sitAt = now + botWait[botLevel(seat, botDifficulty)];
  } else formTeams(game, now);
  return game;
}

function teamsView(game: RectState, seat: RectSeat | undefined): RectView {
  const loose = seat && isLoose(game, seat);
  return {
    title: '네모 세기 · 팀 맺기',
    phase: 'teams',
    dueAt: game.dueAt,
    help: '원하는 세 명이 한 팀이 돼요. 세 자리가 차면 팀이 굳고, 문제가 끝날 때까지 바꾸거나 풀 수 없어요. 세 명이 안 된 자리는 개인으로 참가해요.',
    boards: [
      {
        label: '팀 자리',
        columns: Math.min(4, game.tables),
        cells: range(game.tables).map((table) => {
          const members = tableOf(game, table);
          return {
            text: `${String(table + 1)}번 자리 · ${String(members.length)}/3`,
            detail: members.map((player) => player.name).join(', ') || '빈자리',
            tone: members.length === 3 ? 'gold' : members.length ? 'mint' : 'paper',
          };
        }),
      },
    ],
    groups: loose
      ? [
          {
            label: seat.team === undefined ? '어디에 앉을까요?' : '자리를 옮길 수 있어요',
            controls: [
              ...range(game.tables).map((table) => ({
                ...rectAction(`${String(table + 1)}번 자리에 앉기`, 'join', { team: table }),
                detail: `${String(tableOf(game, table).length)}/3`,
                disabled: tableOf(game, table).length >= 3 || seat.team === table,
              })),
              rectAction('개인으로 참가', 'join', { team: 'solo' }),
            ],
          },
        ]
      : [],
    results: game.seats
      .filter((player) => player.team === player.id)
      .map((player) => `${player.name} · 개인`),
  };
}

function view(game: RectState, viewer: Viewer): RectView {
  const id = viewer === 'spectator' ? null : seatId(viewer);
  const seat = game.seats.find((player) => player.id === id && !player.left);
  if (game.phase === 'teams') return teamsView(game, seat);
  const holes = new Set(game.holes);
  const finished = game.phase === 'finished';
  const boards = [
    {
      label: `합이 ${String(game.target)}인 직사각형`,
      style: 'paper',
      keep: true,
      columns: game.size,
      // A hole is not part of the board: it carries no paper and no number.
      cells: game.numbers.map((value, index) =>
        holes.has(index) ? { tone: 'hole', ariaLabel: '구멍' } : value ? { text: value } : {},
      ),
    },
  ];
  const team = teamOf(game, seat);
  const buzzer = seatById(game, game.buzzer);
  const state = (unit: RectTeam) =>
    unit.won ? (game.exile ? '생존 확정' : '승리') : `${String(unit.score)}문제 정답`;
  const title = finished
    ? '네모 세기 결과'
    : buzzer && game.phase === 'guess'
      ? `${buzzer.name} 버저 · 10초 안에 답하기`
      : game.exile
        ? '네모 세기 · 유배지 매치'
        : '네모 세기';
  const help = finished
    ? undefined
    : team?.won
      ? game.exile
        ? '생존을 확정했어요.'
        : '승리 팀이 되어 남은 문제에서 빠졌어요.'
      : game.phase === 'point'
        ? `정답은 ${String(game.answer)}개였어요. 다음 문제를 준비하고 있어요.`
        : game.phase === 'race' && team && game.locked.includes(team.id)
          ? '오답을 말해서 이 문제에서는 우리 팀이 다시 답할 수 없어요.'
          : `네모 안 숫자의 합이 ${String(game.target)}인 네모를 모두 세요. 한 칸짜리도 네모이고 빈칸은 0이에요.${holes.size ? ' 구멍 난 칸이 든 네모는 세지 않아요.' : ''} 하나도 없으면 0개예요.`;
  const goal = `${String(game.round)}번째 문제 · ${game.exile ? '한 번' : `${String(game.winsToQualify)}번`} 맞히면 ${game.exile ? '생존' : '승리'} · 승리 ${String(game.teams.filter((unit) => unit.won).length)}/${String(game.needed)}`;
  return {
    title,
    phase: game.phase,
    dueAt: game.dueAt,
    boards,
    help,
    groups:
      game.phase === 'race' && isOpen(game, team)
        ? [{ label: '버저', controls: [{ ...rectAction('버저 누르기', 'buzz'), tone: 'red' }] }]
        : [],
    entry:
      game.phase === 'guess' && game.buzzer === id && seat
        ? {
            type: 'number',
            min: 0,
            max: RECT_ANSWER_LIMIT,
            label: '네모 개수',
            action: { type: 'say' },
            submitLabel: '말하기',
          }
        : undefined,
    results: [
      goal,
      ...game.teams.map((unit) => {
        const names =
          unit.members.length > 1
            ? ` (${unit.members.map((member) => game.seats[member]?.name ?? '').join(', ')})`
            : '';
        return `${unit.label}${names} · ${state(unit)}`;
      }),
      ...game.log.slice(-4),
    ],
  };
}

const engine: GameEngine<RectState, unknown, RectView, RectOptions> & {
  result(state: RectState): ReturnType<typeof resultBySeat>;
} = {
  id: 'rect-sum',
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
    depart(game, seat, now);
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.seats.length),
};

export default engine;
