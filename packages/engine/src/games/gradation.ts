// Gradation (그라데이션, GAMES-16, GAMES-17): seven cups hide a private arrangement of number cubes; two seats duel by
// showing one cup at a time, and the duel winner stays until two straight wins. Ported from the gradation half of
// games/matches/private-duels.mjs (ARCH-13). State is plain data, the RNG state included: each seat's used cups are a
// list of cup indices, not a Set.

import { atLeast, atMost, botDueAt, botLevel, levelTable } from '../bots.ts';
import { int as drawInt, pick, shuffle } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import {
  botDelay,
  control,
  engineGame,
  group,
  seatFor,
  seatName,
  step,
  validIndex,
  type Control,
  depart,
  settle,
  type RankedGame,
  type RankedSeat,
} from './shared/private.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 1;

// Seven tubes, darkest at both ends: the rival only ever sees the colour of a submitted tube.
const SHADES = ['먹빛', '짙은 회색', '밝은 회색', '백색', '밝은 회색', '짙은 회색', '먹빛'];
const CUP_TONE = ['dark', 'stone', 'muted', 'paper', 'muted', 'stone', 'dark'];
const shadeOf = (index: number): number => Math.min(index, 6 - index);
// Broadcast values: 5 minutes to distribute, 7 rounds, total 30 or less, two straight duel wins.
const ARRANGE_TIME = 5 * 60000;
const CUP_ROUNDS = 7;
const CUP_TOTAL = 30;
const STREAK_GOAL = 2;
// The rule card sets no limit for submitting a tube; the site caps it so an idle seat cannot stall the duel.
const CUP_TIME = 50000;
const CUP_REVEAL = 5500;
const copies = (tray: readonly number[], value: number): number =>
  tray.filter((used) => used === value).length;

export interface GradationSeat extends RankedSeat {
  streak: number;
}

export interface CupEntry {
  /** The cubes in the cups, smallest first. */
  tray: number[];
  locked: boolean;
  /** Indices of the cups already shown. */
  used: number[];
  captures: number;
}

export interface ShownCup {
  id: string;
  index: number;
  value: number;
}

export interface GradationState extends RankedGame {
  seats: GradationSeat[];
  /** The two seats of the duel in play; the first held the lead when it began. */
  duel: string[];
  entries: Record<string, CupEntry>;
  samples: { play: ShownCup[]; winner: string | null }[];
  leading: string;
  actor: string;
  shown: ShownCup[];
  /** Seats waiting for a duel, the longest-waiting first. */
  queue: string[];
  log: { names: string[]; totals: number[]; winner: string | null }[];
}

/** What a seat sends. The server validates it against the contract; the engine refuses anything unclear. */
export interface GradationAction {
  type: string;
  value?: unknown;
  index?: unknown;
}

export interface GradationOptions {
  difficulty?: string | undefined;
  botDifficulty?: string | undefined;
  rounds?: number | undefined;
}

export type ViewCell = Record<string, unknown>;
export interface ViewBoard {
  label: string;
  columns: number;
  cells: ViewCell[];
  style?: string | undefined;
  keep?: boolean;
}

/** The picture table of the gradation screen: the facts of the boards as numbers and ids, no hidden cube value. */
export interface GradationTable {
  phase: string;
  /** The duel in play, from 1. */
  duel: number;
  /** Rounds of the duel already closed, 0 to CUP_ROUNDS. */
  round: number;
  rounds: number;
  limit: number;
  goal: number;
  leading: string | null;
  actor: string | null;
  /** The two duel seats; `left` counts the cups still unused in each of the four shades, darkest first. */
  pair: { id: string; name: string; captures: number; locked: boolean; left: number[] }[];
  /** Every seat; `waiting` is its place in the waiting order, 0 for the next to duel. */
  seats: {
    id: string;
    name: string;
    points: number;
    streak: number;
    left: boolean;
    waiting: number | null;
  }[];
  /** The viewer's own cups; null for a spectator and for a seat outside the duel. */
  mine: {
    tray: number[];
    used: number[];
    total: number;
    locked: boolean;
    cubes: { value: number; left: number; add: boolean }[];
  } | null;
  /** The cups on the stand; a value only when the stand board shows that number to the viewer. */
  stand: { id: string; cup: number; value: number | null }[];
  samples: { cups: { id: string; cup: number; value: number }[]; winner: string | null }[];
  log: { names: string[]; totals: number[]; winner: string | null }[];
}

export interface GradationView {
  title: string;
  phase: string;
  dueAt?: number | undefined;
  help: string;
  table?: GradationTable;
  boards: ViewBoard[];
  groups: { label: string; controls: Control[] }[];
}

const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
// A board the decision in front of the player rests on: the table never puts it away.
const keep = (surface: ViewBoard, on = true): ViewBoard =>
  on ? { ...surface, keep: true } : surface;

const level = (game: GradationState, seat: GradationSeat | undefined) =>
  botLevel(seat, game.botDifficulty);
const chance = (game: GradationState, odds: number): boolean =>
  drawInt(game.rng, 1, 1000) <= odds * 1000;
const entryOf = (game: GradationState, id: string): CupEntry =>
  required(game.entries[id], 'cup entry');
const seatOf = (game: GradationState, id: string): GradationSeat | undefined =>
  seatFor(game, id) as GradationSeat | undefined;
const rival = (game: GradationState, id: string): string =>
  required(
    game.duel.find((other) => other !== id),
    'rival',
  );

function cupsBegin(game: GradationState, now: Millis, pair: string[]): void {
  game.duel = pair;
  game.entries = Object.fromEntries(
    pair.map((id) => [id, { tray: [], locked: false, used: [], captures: 0 }]),
  );
  game.round += 1;
  game.samples = [];
  game.leading = required(pair[0], 'duel seat');
  game.actor = game.leading;
  game.shown = [];
  step(game, 'set-cups', now, ARRANGE_TIME, botDelay(game));
}

function cupsTurn(game: GradationState, now: Millis): void {
  game.shown = [];
  game.actor = game.leading;
  step(game, 'play-cup', now, CUP_TIME, botDelay(game));
}

function cupsChoose(game: GradationState, id: string, index: number, now: Millis): void {
  const player = entryOf(game, id);
  player.used.push(index);
  game.shown.push({ id, index, value: required(player.tray[index], 'cube') });
  if (game.shown.length === 1) {
    game.actor = rival(game, id);
    step(game, 'play-cup', now, CUP_TIME, botDelay(game));
  } else {
    const [first, last] = game.shown as [ShownCup, ShownCup];
    const winner = first.value > last.value ? first.id : last.value > first.value ? last.id : null;
    if (winner) entryOf(game, winner).captures += 1;
    game.leading = winner ?? game.leading;
    game.samples.push({ play: [...game.shown], winner });
    step(game, 'reveal-cups', now, CUP_REVEAL);
  }
}

// The duel winner stays and meets whoever waited longest; with two seats that is the same rival again.
function cupsWon(game: GradationState, now: Millis, winner: string, loser: string): void {
  for (const seat of game.seats) seat.streak = seat.id === winner ? seat.streak + 1 : 0;
  const champion = required(
    game.seats.find((seat) => seat.id === winner),
    'winner',
  );
  champion.points += 1;
  game.queue = game.queue.filter((id) => seatFor(game, id));
  if (seatFor(game, loser)) game.queue.push(loser);
  if (champion.streak >= STREAK_GOAL || !game.queue.length) {
    settle(
      game,
      [winner, ...game.seats.map((seat) => seat.id).filter((id) => id !== winner)],
      (id) => Number(id === winner),
      Object.fromEntries(
        game.seats.map((seat) => [
          seat.id,
          seat.id === winner ? `${String(champion.streak)}연승 · 승리` : '탈락',
        ]),
      ),
    );
    return;
  }
  cupsBegin(game, now, [winner, required(game.queue.shift(), 'waiting seat')]);
}

function cupsNext(game: GradationState, now: Millis): void {
  if (game.samples.length < CUP_ROUNDS) {
    cupsTurn(game, now);
    return;
  }
  const [a, b] = game.duel as [string, string];
  const totals = [a, b].map((id) => entryOf(game, id).captures);
  const winner = totals[0] === totals[1] ? null : (totals[0] ?? 0) > (totals[1] ?? 0) ? a : b;
  game.log.push({
    names: [a, b].map((id) => seatName(game, id)),
    totals,
    winner: winner && seatName(game, winner),
  });
  // A drawn duel is replayed from a new distribution; the current lead keeps the first submission.
  if (!winner) cupsBegin(game, now, [game.leading, rival(game, game.leading)]);
  else cupsWon(game, now, winner, winner === a ? b : a);
}

function canAdd(tray: readonly number[], value: unknown): value is number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 9 ||
    tray.length >= 7 ||
    copies(tray, value) >= 2
  ) {
    return false;
  }
  const next = [...tray, value];
  const spare = range(10).flatMap((cube) =>
    Array.from({ length: 2 - copies(next, cube) }, () => cube),
  );
  return sum(next) + sum(spare.slice(0, 7 - next.length)) <= CUP_TOTAL;
}

// Every legal tray, smallest cube first, in the legacy order. Pure and the same for every match, so it is cached.
let trayPool: number[][] | undefined;
function trays(): number[][] {
  if (trayPool) return trayPool;
  const pool: number[][] = [];
  const build = (tray: number[], from: number): void => {
    if (sum(tray) > CUP_TOTAL) return;
    if (tray.length === 7) pool.push(tray);
    else
      for (let value = from; value <= 9; value += 1)
        if (copies(tray, value) < 2) build([...tray, value], value);
  };
  build([], 0);
  trayPool = pool;
  return pool;
}

// Total a bot may leave unspent when it fills its tray: normal up to 3, easy up to 5, beginner up to 10 (normal
// calibrated, GAMES-20).
const TRAY_SLACK = levelTable({ beginner: 10, easy: 5, normal: 3, hard: 0, expert: 0 });

// Completes a tray around the cubes already placed. Hard and expert bots spend the whole total.
function fillTray(
  game: GradationState,
  seat: GradationSeat | undefined,
  placed: readonly number[],
): number[] {
  const fits = trays().filter((tray) => {
    const rest = [...tray];
    return placed.every((value) => rest.includes(value) && rest.splice(rest.indexOf(value), 1));
  });
  const best = Math.max(...fits.map(sum));
  const floor = seat?.bot ? Math.min(best, CUP_TOTAL - TRAY_SLACK[level(game, seat)]) : best;
  return [
    ...pick(
      game.rng,
      fits.filter((tray) => sum(tray) >= floor),
    ),
  ];
}

// How likely each number is under a face-down tube of this colour, from the colours and numbers the rival has shown.
function rivalOdds(game: GradationState, rivalId: string, shade: number): number[] {
  const seen = range(4).map((): number[] => []);
  for (const { play } of game.samples)
    for (const cup of play)
      if (cup.id === rivalId) required(seen[shadeOf(cup.index)], 'shade').push(cup.value);
  const odds = Array.from({ length: 10 }, () => 0);
  for (const tray of trays()) {
    const cube = (index: number): number => tray[index] ?? 0;
    const hidden = range(4).map((tone) => (tone === 3 ? [cube(3)] : [cube(tone), cube(6 - tone)]));
    if (
      !seen.every((values, tone) => {
        const pool = hidden[tone] ?? [];
        return values.every((value) => pool.includes(value) && pool.splice(pool.indexOf(value), 1));
      })
    ) {
      continue;
    }
    const under = hidden[shade] ?? [];
    for (const value of under)
      odds[value] = (odds[value] ?? 0) + (sum(tray) >= CUP_TOTAL - 1 ? 4 : 1) / under.length;
  }
  return odds;
}

function pickCup(game: GradationState, seat: GradationSeat | undefined): number {
  const slot = entryOf(game, game.actor);
  const cube = (index: number): number => slot.tray[index] ?? 0;
  const open = range(7)
    .filter((index) => !slot.used.includes(index))
    .sort((a, b) => cube(a) - cube(b));
  const skill = seat?.bot ? level(game, seat) : 'easy';
  if (atMost(skill, 'easy')) return pick(game.rng, open);
  if (!game.shown.length) {
    // Leading shows a colour first, so a low cube is the cheap way to hand the lead over.
    if (chance(game, atLeast(skill, 'hard') ? 0.6 : 0.35)) return required(open[0], 'cup');
    return atLeast(skill, 'hard') && chance(game, 0.3)
      ? required(open.at(-1), 'cup')
      : pick(game.rng, open);
  }
  const first = required(game.shown[0], 'shown cup');
  const odds = rivalOdds(game, first.id, shadeOf(first.index));
  const all = sum(odds) || 1;
  // A tie captures nothing, so only a larger cube counts as a win. Counting a tie as half a win made expert weaker than
  // hard against the calibration reference (GAMES-20), so expert follows as hard does.
  const wins = (index: number): number => sum(odds.slice(0, cube(index))) / all;
  return (
    open.find((index) => wins(index) >= (atLeast(skill, 'hard') ? 0.6 : 0.5)) ??
    required(open[0], 'cup')
  );
}

function create(
  options: GradationOptions,
  seed: number,
  infos: readonly SeatInfo[],
  now: Millis,
): GradationState {
  const base = engineGame(
    {
      players: infos.map((info, index) => ({
        id: seatId(index),
        name: info.name,
        bot: info.bot,
        botDifficulty: info.botDifficulty,
      })),
      seed,
      difficulty: options.difficulty,
      botDifficulty: options.botDifficulty,
      rounds: options.rounds,
    },
    true,
  );
  const game: GradationState = {
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    limit: base.limit,
    phase: base.phase,
    round: base.round,
    turn: base.turn,
    seats: base.seats.map((seat) => ({ ...seat, streak: 0 })),
    duel: [],
    entries: {},
    samples: [],
    leading: '',
    actor: '',
    shown: [],
    queue: [],
    log: [],
  };
  const drawn = shuffle(game.rng, game.seats).map((seat) => seat.id);
  game.queue = drawn.slice(2);
  cupsBegin(game, now, drawn.slice(0, 2));
  return game;
}

function view(game: GradationState, id: string | undefined): GradationView {
  const mine = id === undefined ? undefined : game.entries[id];
  const seated = id !== undefined && Boolean(seatFor(game, id));
  const arrange = game.phase === 'set-cups' && seated && mine !== undefined && !mine.locked;
  const play = game.phase === 'play-cup' && seated && game.actor === id;
  const reveal = game.phase === 'reveal-cups' || game.phase === 'finished';
  const seatsBoard = board(
    '참가자',
    Math.min(4, game.seats.length),
    game.seats.map((seat) => ({
      text: seat.name,
      tone: seat.left ? 'empty' : seat.streak ? 'gold' : 'blue',
      detail: seat.left
        ? '자리 비움'
        : `${String(seat.points)}승 · ${String(seat.streak)}연승${game.duel.includes(seat.id) ? '' : ' · 대기'}`,
    })),
  );
  const out = board(
    `${String(game.round)}번째 대결 · ${
      game.phase === 'set-cups'
        ? '큐브 배열'
        : `${String(game.samples.length + Number(!reveal))}/${String(CUP_ROUNDS)} 라운드`
    }`,
    2,
    game.duel.map((playerId) => ({
      text: `${seatName(game, playerId)}${game.leading === playerId ? ' · 선' : ''}`,
      detail:
        game.phase === 'set-cups'
          ? entryOf(game, playerId).locked
            ? '배열 완료'
            : '배열 중'
          : `승점 ${String(entryOf(game, playerId).captures)}점`,
    })),
  );
  // The cup is chosen by the colours still left, so they stay on the table during the choice.
  const left =
    game.phase === 'set-cups'
      ? undefined
      : keep(
          board(
            '남은 컵 색',
            4,
            game.duel.flatMap((playerId) =>
              range(4).map((tone) => ({
                text: `${SHADES[tone] ?? ''} ${String(
                  range(7).filter(
                    (index) =>
                      shadeOf(index) === tone && !entryOf(game, playerId).used.includes(index),
                  ).length,
                )}개`,
                detail: seatName(game, playerId),
                tone: CUP_TONE[tone],
              })),
            ),
          ),
          play,
        );
  const tray =
    mine &&
    board(
      `내 가림막 · 7칸, 합 ${String(sum(mine.tray))}/${String(CUP_TOTAL)}`,
      7,
      SHADES.map((shade, index) => ({
        text: mine.used.includes(index) ? '비움' : (mine.tray[index] ?? '빈 컵'),
        detail: shade,
        tone: CUP_TONE[index],
        ...(arrange && index < mine.tray.length && { action: { type: 'remove', index } }),
        ...(arrange && mine.tray.length < 7 && { drop: { place: index } }),
        ...(play &&
          !mine.used.includes(index) && {
            action: { type: 'cup', index },
            drag: { type: 'cup', index },
          }),
      })),
      'card-board',
    );
  // The cups on the stand are the showdown of the round and what the next cup is chosen against.
  const current = keep(
    board(
      '공개 대결 받침',
      2,
      game.shown
        .map((cup): ViewCell => ({
          text: reveal || id === cup.id ? String(cup.value) : SHADES[cup.index],
          detail: seatName(game, cup.id),
          tone: CUP_TONE[cup.index],
        }))
        .concat(
          game.shown.length < 2 && play
            ? [{ text: '컵 놓는 곳', tone: 'empty', drop: { slot: 'table' } }]
            : [],
        ),
    ),
    play || game.phase === 'reveal-cups',
  );
  const history = board(
    '공개 컵 기록',
    2,
    game.samples.flatMap((sample, round) =>
      sample.play.map((cup) => ({
        text: `${seatName(game, cup.id)} · ${String(cup.value)}`,
        tone: CUP_TONE[cup.index],
        detail: `${String(round + 1)}라운드 · ${SHADES[cup.index] ?? ''}${
          sample.winner === cup.id ? ' · 승' : sample.winner ? '' : ' · 비김'
        }`,
      })),
    ),
  );
  const past = board(
    '지난 대결',
    1,
    game.log.map((duel) => ({
      text: `${duel.names[0] ?? ''} ${String(duel.totals[0])} : ${String(duel.totals[1])} ${duel.names[1] ?? ''}`,
      detail: duel.winner ? `${duel.winner} 승` : '동점 · 재대결',
    })),
  );
  const table: GradationTable = {
    phase: game.phase,
    duel: game.round,
    round: game.samples.length,
    rounds: CUP_ROUNDS,
    limit: CUP_TOTAL,
    goal: STREAK_GOAL,
    leading: game.leading || null,
    actor: game.phase === 'play-cup' ? game.actor : null,
    pair: game.duel.map((playerId) => ({
      id: playerId,
      name: seatName(game, playerId),
      captures: entryOf(game, playerId).captures,
      locked: entryOf(game, playerId).locked,
      left: range(4).map(
        (tone) =>
          range(7).filter(
            (index) => shadeOf(index) === tone && !entryOf(game, playerId).used.includes(index),
          ).length,
      ),
    })),
    seats: game.seats.map((seat) => {
      const place = game.queue.filter((queued) => seatFor(game, queued)).indexOf(seat.id);
      return {
        id: seat.id,
        name: seat.name,
        points: seat.points,
        streak: seat.streak,
        left: Boolean(seat.left),
        waiting: seat.left || game.duel.includes(seat.id) || place < 0 ? null : place,
      };
    }),
    mine: mine
      ? {
          tray: [...mine.tray],
          used: [...mine.used],
          total: sum(mine.tray),
          locked: mine.locked,
          cubes: range(10).map((value) => ({
            value,
            left: 2 - copies(mine.tray, value),
            add: arrange && canAdd(mine.tray, value),
          })),
        }
      : null,
    stand: game.shown.map((cup) => ({
      id: cup.id,
      cup: cup.index,
      value: reveal || id === cup.id ? cup.value : null,
    })),
    samples: game.samples.map((sample) => ({
      cups: sample.play.map((cup) => ({ id: cup.id, cup: cup.index, value: cup.value })),
      winner: sample.winner,
    })),
    log: game.log.map((duel) => ({
      names: [...duel.names],
      totals: [...duel.totals],
      winner: duel.winner,
    })),
  };
  return {
    table,
    title:
      game.phase === 'finished'
        ? '그라데이션 결과'
        : game.phase === 'set-cups'
          ? '숫자 큐브를 컵에 숨겨 배열하기'
          : game.phase === 'play-cup'
            ? `${seatName(game, game.actor)}의 컵`
            : '공개 판정',
    phase: game.phase,
    dueAt: game.dueAt,
    help:
      '큐브 20개(0~9 두 개씩) 중 7개를 컵에 하나씩 담아요. 작은 수부터 왼쪽 컵에 놓이고 합은 30 이하여야 해요. ' +
      '선이 먼저 컵을 내면 상대는 색만 보고 자기 컵을 내요. 큰 수가 승점 1점을 얻고 다음 선이 되며, 비기면 선이 그대로예요. ' +
      '7라운드 승점이 높으면 1승, 같으면 재대결해요. 이긴 사람이 다음 상대와 이어서 겨루고 2연승하면 승리해요.' +
      (arrange ? '\n큐브를 고른 뒤 컵에 놓아요. 담긴 컵을 누르면 그 큐브를 다시 빼요.' : ''),
    boards: [
      seatsBoard,
      out,
      ...(left ? [left] : []),
      ...(tray ? [tray] : []),
      current,
      ...(history.cells.length ? [history] : []),
      ...(past.cells.length ? [past] : []),
    ],
    groups: arrange
      ? [
          group(
            '내 숫자 큐브',
            range(10).map((value) =>
              canAdd(mine.tray, value)
                ? {
                    ...control(
                      String(value),
                      { type: 'add', value },
                      'blue',
                      `남은 ${String(2 - copies(mine.tray, value))}개`,
                    ),
                    drag: { type: 'add', value },
                  }
                : {
                    ...control(
                      String(value),
                      undefined,
                      'muted',
                      `남은 ${String(2 - copies(mine.tray, value))}개`,
                    ),
                    disabled: true,
                  },
            ),
          ),
          group(`배열 합 ${String(sum(mine.tray))}`, [
            ...(mine.tray.length ? [control('오른쪽 끝 큐브 빼기', { type: 'remove' })] : []),
            ...(mine.tray.length === 7 ? [control('가림막 닫기', { type: 'lock' }, 'gold')] : []),
          ]),
        ]
      : [],
  };
}

/** true when accepted, a reason when refused with one, false for the room's generic refusal. */
function act(
  game: GradationState,
  id: string,
  action: GradationAction | undefined,
  now: Millis,
): true | string | false {
  const slot = game.entries[id];
  if (!seatFor(game, id) || !slot || !action) return false;
  if (game.phase === 'set-cups' && !slot.locked) {
    if (action.type === 'add' && canAdd(slot.tray, action.value)) {
      slot.tray = [...slot.tray, action.value].sort((a, b) => a - b);
    } else if (
      action.type === 'remove' &&
      slot.tray.length &&
      (action.index === undefined || validIndex(action.index, slot.tray.length))
    ) {
      slot.tray.splice(action.index ?? slot.tray.length - 1, 1);
    } else if (action.type === 'lock' && slot.tray.length === 7) {
      slot.locked = true;
      if (game.duel.every((other) => entryOf(game, other).locked)) cupsTurn(game, now);
    } else if (action.type === 'add') {
      return '컵은 최대 일곱 개, 같은 숫자는 두 개까지 담을 수 있어요.';
    } else if (action.type === 'lock') return '컵 일곱 개를 담은 뒤 확정해 주세요.';
    else return '빼려는 컵을 다시 선택해 주세요.';
    return true;
  }
  if (game.phase !== 'play-cup' || game.actor !== id) return '내 차례가 되면 컵을 고를 수 있어요.';
  if (
    action.type !== 'cup' ||
    !validIndex(action.index, slot.tray.length) ||
    slot.used.includes(action.index)
  ) {
    return '아직 사용하지 않은 컵을 골라 주세요.';
  }
  cupsChoose(game, id, action.index, now);
  return true;
}

const botReady = (game: GradationState, seat: GradationSeat | undefined, now: Millis): boolean =>
  Boolean(seat?.bot) && now >= (botDueAt(game, seat) ?? Infinity);

function advance(game: GradationState, now: Millis): void {
  if (game.phase === 'set-cups') {
    for (const id of game.duel) {
      const slot = entryOf(game, id);
      const participant = seatOf(game, id);
      if (!slot.locked && (now >= (game.dueAt ?? Infinity) || botReady(game, participant, now))) {
        if (slot.tray.length < 7) slot.tray = fillTray(game, participant, slot.tray);
        act(game, id, { type: 'lock' }, now);
      }
    }
  } else if (game.phase === 'play-cup') {
    const participant = seatOf(game, game.actor);
    if (now >= (game.dueAt ?? Infinity) || botReady(game, participant, now)) {
      act(game, game.actor, { type: 'cup', index: pickCup(game, participant) }, now);
    }
  } else if (game.phase === 'reveal-cups' && now >= (game.dueAt ?? Infinity)) cupsNext(game, now);
}

// Leaving forfeits the duel in progress; the rival takes the win and the rotation carries on.
function leave(game: GradationState, id: string, now: Millis): void {
  if (!depart(game, id)) return;
  const remaining = game.seats.filter((other) => !other.left).map((other) => other.id);
  if (remaining.length <= 1) settle(game, remaining, () => 1);
  else if (game.duel.includes(id)) cupsWon(game, now, rival(game, id), id);
}

/** When `advance` must run next: the phase's deadline or a computer seat's move in the duel. */
function stepOf(game: GradationState, now: Millis): Step<GradationState> {
  if (game.phase === 'finished') return { state: game, deadline: null };
  const movers =
    game.phase === 'set-cups'
      ? game.duel.filter((id) => !entryOf(game, id).locked)
      : game.phase === 'play-cup'
        ? [game.actor]
        : [];
  const wakes = movers
    .map((id) => seatOf(game, id))
    .filter((seat) => seat?.bot)
    .map((seat) => botDueAt(game, seat));
  return { state: game, deadline: nextAfter(now, [game.dueAt, ...wakes]) };
}

export interface GradationRoomResult {
  scores: number[];
  messages: (string | null)[];
}

const engine: GameEngine<GradationState, GradationAction, GradationView, GradationOptions> & {
  result(state: GradationState): GradationRoomResult | null;
} = {
  id: 'gradation',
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
  view: (state, viewer: Viewer) => view(state, viewer === 'spectator' ? undefined : seatId(viewer)),
  /** The room's result by seat index: one for the winner of two straight duels, zero for the others. */
  result: (state) => resultBySeat(state.result, state.seats.filter((seat) => !seat.house).length),
};

export default engine;
