// Spot the Difference (달라진 그림 찾기), GAMES-10: seats look at part of a dealt scene, wait through the blank, then
// privately put X marks on the changed picture. Three scenes are scored; only a tie on the elimination line is
// replayed, by the tied seats.

import { botDueAt, botLevel, levelTable, scheduleBots, type BotLevel } from '../bots.ts';
import {
  DEFAULT_GAME_LEVEL,
  levelValues,
  SPOT_KIND_NAMES,
  SPOT_WINDOW_SHARES,
  type GameLevel,
} from '../levels.ts';
import { createRng, int, pick, type RngState } from '../rng.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  cloneState,
  nextAfter,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';
import {
  dealSpotLayers,
  SPOT_LAYER_SCENES,
  spotLayerScene,
  spotScoredMarks,
  type SpotLayerChange,
  type SpotLayerRequest,
  type SpotLayerWindow,
  type SpotMark,
} from './shared/spot-layer-deal.ts';
import type { SpotLayerKind, SpotLayerScene } from './shared/spot-layers.ts';

export const ENGINE_VERSION = 4;

/** The picture is addressed in whole per mille, 0 to 999, on both sides. */
export const SPOT_SIDE = 1000;

export type SpotPoint = SpotMark;

/** Which scenes were dealt and the last one, so a deck of one or two still changes the picture. */
export interface SpotDeck {
  seen: string[];
  last?: string | undefined;
}

export type SpotPhase = 'observe' | 'curtain' | 'mark' | 'review' | 'finished';

export interface SpotSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: BotLevel | undefined;
  score: number;
  /** Places found in each tie-break scene. */
  extra: number[];
  /** The X marks on the picture, in whole per mille. */
  marks: SpotPoint[];
  locked: boolean;
  ready: boolean;
  /** Places found in the last scored scene; unset for a seat that sat it out. */
  latest?: number | undefined;
  left?: boolean;
}

export interface SpotState {
  rng: RngState;
  difficulty: GameLevel;
  botDifficulty?: BotLevel | undefined;
  botWait: number;
  botStart?: number;
  botAt?: number;
  phase: SpotPhase;
  round: number;
  turn: number;
  seats: SpotSeat[];
  spotDeck: SpotDeck;
  /** Seats ranked above this count survive. */
  cut: number;
  /** Seat ids replaying a tie on the elimination line. */
  tieSeats?: string[];
  sceneId: string;
  /** The shown part of the picture, `{ x, y, w, h }` in per mille. */
  window: SpotLayerWindow;
  /** One state per thing of the scene, 0 gone to 3, before and after the change. */
  before: number[];
  after: number[];
  changes: SpotLayerChange[];
  dueAt?: number;
  result?: LegacyResult;
}

export interface SpotOptions {
  difficulty?: GameLevel;
  botDifficulty?: BotLevel;
  /** How many of the lowest seats go out (default two); `stakes.out` says the same for a host. */
  losers?: number;
  stakes?: { out?: number };
  /** The deck a host shares between stages so scenes do not repeat. */
  spotDeck?: SpotDeck;
}

export type SpotView = Record<string, unknown>;

// The table's bot wait, shared with Count the Rectangles (games/matches/arena.mjs).
const botWait = levelTable({ beginner: 3800, easy: 2800, normal: 1550, hard: 850, expert: 600 });
// Chance in a hundred that a bot finds a changed place, before the kind of change scales it. Expert keeps a small
// miss so that a table of experts still breaks its tie at the elimination line. `normal` was measured at step 3 against
// the reference player by T223 (GAMES-20).
const spotFind = levelTable({ beginner: 25, easy: 45, normal: 67, hard: 85, expert: 95 });
// A change of a kind that is harder to see is found less often.
const SPOT_BOT_KIND = Object.freeze({ gone: 1, thing: 0.9, colour: 0.7, detail: 0.6 });
// A tie-break look lasts two thirds of the step's.
const TIE_LOOK = 2 / 3;
const curtainTime = 10000;
const markTime = 120000;
const reviewTime = 4500;

const action = (label: string, type: string) => ({ label, action: { type } });
const format = (seat: SpotSeat) => `${seat.name}${seat.bot ? ' (봇)' : ''}`;
const playing = (game: SpotState, seat: SpotSeat) =>
  !seat.left && (!game.tieSeats || game.tieSeats.includes(seat.id));
/** The phase as it is now; a move applied in a loop may have changed it. */
const phaseOf = (game: SpotState): SpotPhase => game.phase;
const sceneOf = (game: SpotState) => {
  const scene = spotLayerScene(game.sceneId);
  if (!scene) throw new Error(`unknown spot scene ${game.sceneId}`);
  return scene;
};
const stepValues = (game: SpotState) => levelValues('spot-diff', game.difficulty);
const markLimit = (game: SpotState) => stepValues(game).marks as number;
/** The scored places of the dealt change, as boxes. */
const placesOf = (game: SpotState) => game.changes.map((change) => change.box);

/** The window's extent in whole per mille: `[x0, y0, x1, y1]`, both ends included. */
export function spotWindowBounds(
  window: SpotLayerWindow,
): readonly [number, number, number, number] {
  return [window.x, window.y, window.x + window.w - 1, window.y + window.h - 1];
}

export function spotInWindow(window: SpotLayerWindow, point: SpotPoint): boolean {
  const [x0, y0, x1, y1] = spotWindowBounds(window);
  return point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1;
}

/** What the step asks of a deal: the window's share, the changes and the kinds of change, read from the level row. */
export function spotRequestOf(level: string): SpotLayerRequest {
  const values = levelValues('spot-diff', level);
  const share = SPOT_WINDOW_SHARES[String(values.window)];
  if (!share) throw new Error(`bad spot window ${String(values.window)}`);
  const names = String(values.kinds).split('·');
  const kinds = (Object.entries(SPOT_KIND_NAMES) as [SpotLayerKind | 'gone', string][]).flatMap(
    ([kind, name]) => (names.includes(name) ? [kind] : []),
  );
  if (kinds.length !== names.length) throw new Error(`bad spot kinds ${names.join('·')}`);
  return { share, changes: values.changes as number, kinds };
}

function chooseScene(
  deck: SpotDeck,
  rng: RngState,
  scenes: readonly SpotLayerScene[],
): SpotLayerScene {
  let open = scenes.filter((scene) => !deck.seen.includes(scene.id));
  if (open.length === 0) {
    // Fewer scenes than rounds: show one again with a fresh deal, but not the one just shown while another exists.
    deck.seen.length = 0;
    open = scenes.filter((scene) => scene.id !== deck.last);
    if (open.length === 0) open = [...scenes];
  }
  const scene = pick(rng, open);
  deck.seen.push(scene.id);
  deck.last = scene.id;
  return scene;
}

function compare(a: SpotSeat, b: SpotSeat): number {
  if (Boolean(a.left) !== Boolean(b.left)) return a.left ? 1 : -1;
  if (a.score !== b.score) return b.score - a.score;
  for (let index = 0; index < Math.max(a.extra.length, b.extra.length); index += 1) {
    const gap = (b.extra[index] ?? -1) - (a.extra[index] ?? -1);
    if (gap) return gap;
  }
  return 0;
}

function newScene(game: SpotState, now: Millis): void {
  game.round += 1;
  game.turn += 1;
  game.phase = 'observe';
  const scene = chooseScene(game.spotDeck, game.rng, SPOT_LAYER_SCENES);
  const { window, before, after, changes } = dealSpotLayers(
    scene,
    spotRequestOf(game.difficulty),
    game.rng,
  );
  Object.assign(game, { sceneId: scene.id, window, before, after, changes });
  const look = (stepValues(game).look as number) * 1000;
  game.dueAt = now + (game.tieSeats ? Math.round(look * TIE_LOOK) : look);
  for (const player of game.seats) {
    player.marks = [];
    player.locked = !playing(game, player);
    player.ready = player.locked;
  }
  scheduleBots(game, now, game.botWait * 2);
}

function curtain(game: SpotState, now: Millis): void {
  game.phase = 'curtain';
  game.dueAt = now + curtainTime;
  game.turn += 1;
}

// Final result: seats listed best first, anyone who walked out last with no score.
function finish(game: SpotState, order = [...game.seats].sort(compare)): void {
  const level = (seat: SpotSeat) =>
    order.filter((other) => !other.left && other.score === seat.score && compare(seat, other) < 0)
      .length;
  const value = (seat: SpotSeat) =>
    seat.left ? 0 : seat.score + (0.9 * level(seat)) / order.length;
  const label = (seat: SpotSeat) =>
    `${String(order.indexOf(seat) + 1)}위 · 세 장면에서 ${String(seat.score)}곳 발견` +
    (seat.extra.length ? ` · 연장전 ${seat.extra.join('·')}곳` : '');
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

function score(game: SpotState, now: Millis): void {
  for (const seat of game.seats) {
    const counts = playing(game, seat);
    seat.latest = counts
      ? spotScoredMarks(placesOf(game), seat.marks).filter(Boolean).length
      : undefined;
    if (!counts) continue;
    if (game.tieSeats) seat.extra.push(seat.latest ?? 0);
    else seat.score += seat.latest ?? 0;
  }
  if (game.round >= 3) {
    // Only a tie that straddles the elimination line is replayed, and only by the seats tied on it.
    const order = [...game.seats].sort(compare);
    const edge = order[game.cut - 1];
    const below = order[game.cut];
    if (!edge || !below || below.left || compare(edge, below)) {
      finish(game, order);
      return;
    }
    game.tieSeats = order.filter((seat) => !compare(seat, edge)).map((seat) => seat.id);
  }
  game.phase = 'review';
  game.dueAt = now + reviewTime;
  game.turn += 1;
}

interface Move {
  type?: unknown;
  x?: unknown;
  y?: unknown;
  index?: unknown;
}

const isMove = (value: unknown): value is Move => typeof value === 'object' && value !== null;
const isCoordinate = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < SPOT_SIDE;

/** Applies a move to the state in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: SpotState, id: string, move: unknown, now: Millis): true | string | false {
  const seat = game.seats.find((player) => player.id === id);
  if (!seat || !isMove(move) || !playing(game, seat)) return false;
  if (game.phase === 'observe' && move.type === 'ready' && !seat.ready) {
    seat.ready = true;
    if (game.seats.every((player) => player.ready)) curtain(game, now);
    return true;
  }
  if (seat.locked) return '이미 표시한 위치를 확정했어요.';
  if (game.phase !== 'mark') return '그림을 살펴보는 단계가 끝나면 위치를 표시할 수 있어요.';
  if (move.type === 'mark' && isCoordinate(move.x) && isCoordinate(move.y)) {
    const point = { x: move.x, y: move.y };
    if (!spotInWindow(game.window, point)) return '보이는 그림 안에만 표식을 놓을 수 있어요.';
    const limit = markLimit(game);
    if (seat.marks.length >= limit) {
      return `표식은 ${String(limit)}개까지 놓을 수 있어요. 지금 ${String(seat.marks.length)}개를 놓았으니 하나를 지우고 다시 놓아 주세요.`;
    }
    seat.marks.push(point);
    return true;
  }
  if (move.type === 'unmark' && Number.isInteger(move.index)) {
    const index = move.index as number;
    if (index < 0 || index >= seat.marks.length) return '그 번호의 표식이 없어요.';
    seat.marks.splice(index, 1);
    return true;
  }
  if (move.type !== 'lock') return false;
  seat.locked = true;
  if (game.seats.every((player) => player.locked)) score(game, now);
  return true;
}

const isDue = (game: SpotState, seat: SpotSeat, now: Millis) => {
  const due = botDueAt(game, seat);
  return due !== undefined && now >= due;
};

function step(game: SpotState, now: Millis): void {
  const bots = game.seats.filter(
    (player) => player.bot && playing(game, player) && isDue(game, player, now),
  );
  if (game.phase === 'observe') {
    for (const seat of bots) {
      if (phaseOf(game) === 'observe' && !seat.ready) play(game, seat.id, { type: 'ready' }, now);
    }
  } else if (game.phase === 'mark') {
    for (const seat of bots.filter((player) => !player.locked)) {
      const chance = spotFind[botLevel(seat, game.botDifficulty)];
      const found = game.changes
        .filter((change) => int(game.rng, 1, 10000) <= chance * SPOT_BOT_KIND[change.kind] * 100)
        .map(({ box: [x, y, w, h] }) => ({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) }));
      // The other marks fall anywhere in the shown part, as a guess.
      const [x0, y0, x1, y1] = spotWindowBounds(game.window);
      const guesses = Array.from({ length: markLimit(game) - found.length }, () => ({
        x: int(game.rng, x0, x1),
        y: int(game.rng, y0, y1),
      }));
      seat.marks = [...found, ...guesses].slice(0, markLimit(game));
      play(game, seat.id, { type: 'lock' }, now);
    }
  }
  const { dueAt } = game;
  if (game.phase === 'finished' || dueAt === undefined || now < dueAt) return;
  if (game.phase === 'observe') curtain(game, dueAt);
  else if (game.phase === 'curtain') {
    game.phase = 'mark';
    scheduleBots(game, dueAt, game.botWait * 4);
    game.dueAt = dueAt + markTime;
    game.turn += 1;
  } else if (game.phase === 'mark') score(game, now);
  else newScene(game, now);
}

function depart(game: SpotState, index: number, now: Millis): void {
  const seat = game.seats[index];
  if (!seat || seat.left || game.result) return;
  Object.assign(seat, { left: true, locked: true, ready: true });
  if (game.tieSeats) game.tieSeats = game.tieSeats.filter((id) => id !== seat.id);
  const staying = game.seats.filter((player) => playing(game, player));
  if (staying.length < 2) finish(game);
  else if (game.phase === 'observe' && game.seats.every((player) => player.ready)) {
    curtain(game, now);
  } else if (game.phase === 'mark' && game.seats.every((player) => player.locked)) {
    score(game, now);
  }
}

/** When `advance` must run next: the phase deadline or the computer seats' shared move time. */
function deadlineOf(game: SpotState, now: Millis): Millis | null {
  if (game.phase === 'finished') return null;
  const waiting = game.seats.filter(
    (seat) =>
      seat.bot &&
      playing(game, seat) &&
      ((game.phase === 'observe' && !seat.ready) || (game.phase === 'mark' && !seat.locked)),
  );
  return nextAfter(now, [game.dueAt, ...waiting.map((seat) => botDueAt(game, seat))]);
}

const stepOf = (game: SpotState, now: Millis): Step<SpotState> => ({
  state: game,
  deadline: deadlineOf(game, now),
});

function create(
  options: SpotOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): SpotState {
  const { botDifficulty } = options;
  const game: SpotState = {
    rng: createRng(seed),
    difficulty: options.difficulty ?? DEFAULT_GAME_LEVEL,
    botDifficulty,
    botWait: botWait[botLevel(undefined, botDifficulty)],
    phase: 'observe',
    round: 0,
    turn: 0,
    seats: seats.map(({ name, bot, botDifficulty: level }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: level,
      score: 0,
      extra: [],
      marks: [],
      locked: false,
      ready: false,
    })),
    spotDeck: options.spotDeck
      ? { ...options.spotDeck, seen: [...options.spotDeck.seen] }
      : { seen: [] },
    cut: 0,
    sceneId: '',
    window: { x: 0, y: 0, w: 0, h: 0 },
    before: [],
    after: [],
    changes: [],
  };
  // The two lowest seats go out and smaller tables keep at least one survivor. A host that drops a different
  // number says so in `losers` or `stakes.out`.
  const losers = [options.losers, options.stakes?.out].find(Number.isInteger) ?? 2;
  const count = game.seats.length;
  game.cut = count - Math.max(0, Math.min(losers, count - 1));
  newScene(game, now);
  return game;
}

function view(game: SpotState, viewer: Viewer): SpotView {
  const id = viewer === 'spectator' ? null : seatId(viewer);
  const seat = game.seats.find((player) => player.id === id);
  const counts = seat !== undefined && playing(game, seat);
  const observe = game.phase === 'observe';
  const marking = game.phase === 'mark' && counts && !seat.locked;
  const reveal = game.phase === 'review' || game.phase === 'finished';
  const scene = sceneOf(game);
  const limit = markLimit(game);
  const marks = counts ? seat.marks : [];
  const spot = {
    scene: scene.id,
    title: scene.title,
    image: scene.image,
    window: game.window,
    // The picture on screen only: one state per thing of the original while it is looked at, of the altered scene
    // afterwards, none in the blank. The screen reads the layout from the scene by its id.
    states: game.phase === 'curtain' ? null : observe ? game.before : game.after,
    marks,
    limit,
    changes: game.changes.length,
    ...(reveal && {
      places: placesOf(game),
      ...(counts && { hits: spotScoredMarks(placesOf(game), marks) }),
    }),
  };
  const watching = Boolean(game.tieSeats) && !counts;
  const titles: Record<SpotPhase, string> = {
    observe: seat?.ready && counts ? '다른 참가자를 기다리는 중' : '원래 그림을 기억하세요',
    curtain: '그림을 바꾸는 중',
    mark: marking
      ? '바뀐 곳에 X 표시하기'
      : counts
        ? '표식을 남겼어요'
        : watching
          ? '동점자들이 표식을 남기는 중'
          : '참가자들이 표식을 남기는 중',
    review: '이번 장면 공개',
    finished: '경기 결과',
  };
  const title = titles[game.phase];
  return {
    title: game.round > 3 ? `연장전 · ${title}` : title,
    phase: game.phase,
    dueAt: game.dueAt,
    spot,
    help: marking
      ? `바뀐 곳은 모두 ${String(game.changes.length)}곳이에요. 표식 ${String(marks.length)}/${String(limit)} · 표식을 누르면 빼요.`
      : observe
        ? '그림이 사라지고 10초 뒤 바뀐 그림이 나와요. 모두 준비되면 바로 넘어가요.'
        : undefined,
    groups: marking
      ? [{ label: '내 표식', controls: [action('표식 고정', 'lock')] }]
      : observe && counts && !seat.ready
        ? [{ label: '관찰', controls: [action('다 외웠어요', 'ready')] }]
        : [],
    results: game.seats.map(
      (player) =>
        `${format(player)} · ${String(player.score)}점` +
        (player.extra.length ? ` · 연장전 ${player.extra.join('·')}곳` : '') +
        (reveal && player.latest !== undefined ? ` · 이번 장면 ${String(player.latest)}곳` : '') +
        (player.left ? ' · 나감' : ''),
    ),
  };
}

const engine: GameEngine<SpotState, unknown, SpotView, SpotOptions> & {
  result(state: SpotState): ReturnType<typeof resultBySeat>;
} = {
  id: 'spot-diff',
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
