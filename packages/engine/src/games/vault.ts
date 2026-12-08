// The Vault (생활동 비밀금고), ported from the `vault` match of games/matches/workbench-pieces.mjs (ARCH-7, ARCH-13).
// The residents search the room, fit twelve identical key pieces into the hole behind the wallpaper, and one of them
// goes down to take the prize tokens. What happens below stays with the challenger; the others hear how it ended.

import { botLevel } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { createRng, int, pick, shuffle, type RngState } from '../rng.ts';
import { range, sum } from '../toolkit.ts';
import type { GameEngine, Millis, SeatInfo, Step, Viewer } from '../types.ts';
import {
  chiral,
  emptyWork,
  isMove,
  liftBin,
  orient,
  ROTATION_STEPS,
  shapeKey,
  surfaceBoard,
  TINTS,
  trayPiece,
  workAction,
  type Cell,
  type FitPanel,
  type FitWork,
} from './shared/fit.ts';
import {
  cloneState,
  nextAfter,
  resultBySeat,
  seatId,
  UNAVAILABLE,
  type LegacyResult,
} from './shared/match.ts';
import { playerCourses, type RaceOptions } from './shared/race.ts';

export const ENGINE_VERSION = 1;

// Every piece is the same shape. Six stand upright and six lie flat in the lock, twelve in all.
const KEY_COUNT = 12;
const KEY_SHAPES: Readonly<Record<string, readonly Cell[]>> = {
  '일자 3칸': [
    [0, 0],
    [1, 0],
    [2, 0],
  ],
  'ㄱ자 4칸': [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 2],
  ],
  'S자 4칸': [
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ],
  // The F pentomino: chiral and without symmetry, the closest flat form of the broadcast's notched bar.
  '비대칭 5칸': [
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
    [1, 2],
  ],
};
// A deal that does not close is drawn again from the same RNG, this many times at most.
const DEAL_TRIES = 400;
const LIMIT = 25 * 60 * 1000;
const PRIZE_TOKENS = 2;

const REFUSED_KEY = '조각이 열쇠 윤곽 안에 들어가고 다른 조각과 겹치지 않는지 확인해 주세요.';

const ROOM_NOTES: Readonly<Record<string, string>> = {
  bed: '칸막이 없이 나란히 놓인 침대예요. 수상한 곳은 없어요.',
  sofa: '면담하기 좋은 소파예요. 쿠션 밑에도 아무것도 없어요.',
  gym: '간단한 운동 기구예요. 움직이는 장치는 없어요.',
  snack: '간식과 식사가 채워진 선반이에요.',
  glass: '유리 바닥 아래로 감옥동이 내려다보여요.',
  dress: '옷이 걸린 드레스룸이에요. 안쪽에는 별다른 것이 없어요.',
  board: '거주동에 놓여 있는 벽바둑 판이에요.',
  wall: '드레스룸 옆의 평범한 벽이에요. 지금은 눈에 띄는 것이 없어요.',
};

export interface VaultSeat {
  id: string;
  name: string;
  bot: boolean;
  botDifficulty?: string | undefined;
  left?: boolean;
  /** Whether the seat chose to go back (the stage ends when every person has). */
  passed: boolean;
}

export interface VaultResult extends LegacyResult {
  prizeTokens: number;
  curse: { by: string | null; target: string | null } | null;
}

export type VaultPhase = 'room' | 'key' | 'vault' | 'reach' | 'curse' | 'finished';

export interface VaultState {
  phase: VaultPhase;
  round: number;
  rng: RngState;
  botDifficulty?: string | undefined;
  dueAt: number;
  players: VaultSeat[];
  /** Seat ids that left, in the order they left. */
  gone: string[];
  panels: FitPanel[];
  work: FitWork[];
  /** How the next piece taken from the tray is held. */
  hand: { rotation: number; flip: boolean };
  outlet: 'plain' | 'dead' | 'open' | 'keyed';
  mark: boolean;
  challenger: string | null;
  clear: boolean;
  tries: number;
  tokens: number;
  cursed: boolean;
  target: string | null;
  /** When a computer table makes its next move. */
  next: number;
  message?: string | undefined;
  result?: VaultResult;
}

export type VaultOptions = RaceOptions;
export type VaultView = Record<string, unknown>;

const at = <T>(values: readonly T[], index: number): T => {
  const value = values[index];
  if (value === undefined) throw new RangeError(`no entry ${String(index)}`);
  return value;
};

/**
 * Deals the twelve key pieces into a square hole. Without `flip` no piece is turned over, so a one-sided shape
 * keeps one handedness; with it the hole needs both handednesses at least once.
 */
export function keyPanel(
  rng: RngState,
  shape: readonly Cell[],
  size: number,
  flip: boolean,
): FitPanel {
  const handed = chiral(shape);
  const poses = range(ROTATION_STEPS * 2)
    .map((index) => ({ rotation: index % ROTATION_STEPS, flip: index >= ROTATION_STEPS }))
    .filter((pose) => flip || !pose.flip)
    .map((pose) => ({ ...pose, cells: orient(shape, pose.rotation, pose.flip) }))
    .filter(
      (pose, index, all) =>
        all.findIndex((other) => shapeKey(other.cells) === shapeKey(pose.cells)) === index,
    )
    .map((pose) => ({
      ...pose,
      upright: Math.max(...pose.cells.map(([, y]) => y)) > Math.max(...pose.cells.map(([x]) => x)),
    }));
  const beside = (cell: number): number[] => [
    cell - size,
    cell + size,
    ...(cell % size ? [cell - 1] : []),
    ...(cell % size < size - 1 ? [cell + 1] : []),
  ];
  // Upright and flat pieces are dealt half and half; a shape that cannot lie both ways has no such quota.
  const both = poses.some((pose) => pose.upright) && poses.some((pose) => !pose.upright);
  for (let attempt = 0; attempt < DEAL_TRIES; attempt += 1) {
    const taken = new Set<number>();
    const spots: {
      pose: (typeof poses)[number];
      anchor: number;
      touch: number;
      cells: number[];
    }[] = [];
    const quota = both ? [KEY_COUNT / 2, KEY_COUNT / 2] : [KEY_COUNT, KEY_COUNT];
    while (spots.length < KEY_COUNT) {
      const options = poses
        .filter((pose) => (quota[Number(pose.upright)] ?? 0) > 0)
        .flatMap((pose) =>
          range(size * size).flatMap((anchor) => {
            const cells = pose.cells.map(([x, y]) =>
              (anchor % size) + x < size && Math.floor(anchor / size) + y < size
                ? anchor + y * size + x
                : -1,
            );
            if (cells.some((cell) => cell < 0 || taken.has(cell))) return [];
            const touch = sum(
              cells.map((cell) => beside(cell).filter((next) => taken.has(next)).length),
            );
            return spots.length && !touch ? [] : [{ pose, anchor, touch, cells }];
          }),
        );
      if (!options.length) break;
      const snug = shuffle(rng, options).sort((first, second) => second.touch - first.touch);
      const chosen = at(snug, int(rng, 0, Math.min(3, snug.length - 1)));
      for (const cell of chosen.cells) taken.add(cell);
      quota[Number(chosen.pose.upright)] = (quota[Number(chosen.pose.upright)] ?? 0) - 1;
      spots.push(chosen);
    }
    const flips = spots.filter((spot) => spot.pose.flip).length;
    const needsBoth = flip && handed;
    if (spots.length === KEY_COUNT && (!needsBoth || (flips > 0 && flips < KEY_COUNT))) {
      return {
        width: size,
        height: size,
        target: [...taken],
        pieces: shuffle(rng, spots).map(({ pose, anchor }, piece) => ({
          piece,
          shape: shape.map(([x, y]): Cell => [x, y]),
          handed,
          tint: TINTS[piece % TINTS.length] ?? 'ivory',
          solution: { anchor, rotation: pose.rotation, flip: pose.flip },
        })),
      };
    }
  }
  throw new Error(
    `vault key hole not dealt in ${String(DEAL_TRIES)} tries (${String(size)}×${String(size)})`,
  );
}

function create(
  options: VaultOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): VaultState {
  const rng = createRng(seed);
  const values = levelValues('vault', options.difficulty ?? 'normal');
  const shape = KEY_SHAPES[String(values.keyShape)];
  if (!shape) throw new Error(`vault without a key shape: ${String(values.keyShape)}`);
  const panel = keyPanel(rng, shape, Number(values.panel), values.flip === true);
  const level = options.botDifficulty ?? options.difficulty;
  return {
    phase: 'room',
    round: 1,
    rng,
    botDifficulty: level,
    dueAt: now + LIMIT,
    players: seats.map(({ name, bot, botDifficulty: own }, index) => ({
      id: seatId(index),
      name,
      bot,
      botDifficulty: own,
      passed: false,
    })),
    gone: [],
    panels: [panel],
    work: emptyWork([panel]),
    hand: { rotation: 0, flip: false },
    outlet: 'plain',
    mark: false,
    challenger: null,
    clear: false,
    tries: 0,
    tokens: 0,
    cursed: false,
    target: null,
    next: now + playerCourses[botLevel({ botDifficulty: seats[0]?.botDifficulty }, level)],
  };
}

const seatOf = (game: VaultState, id: string | null): VaultSeat | undefined =>
  game.players.find((player) => player.id === id && !player.left);
const seated = (game: VaultState): VaultSeat[] => game.players.filter((player) => !player.left);
const residents = (game: VaultState): VaultSeat[] =>
  seated(game).filter((player) => player.id !== game.challenger);
const nameOf = (game: VaultState, id: string | null): string =>
  game.players.find((player) => player.id === id)?.name ?? '';

// What the challenger went through below stays private. The others only see what comes back up.
function close(game: VaultState, note: string): void {
  const active = seated(game).map(({ id }) => id);
  const ranking = [
    ...active.filter((id) => id === game.challenger),
    ...active.filter((id) => id !== game.challenger),
    ...game.gone.slice().reverse(),
  ];
  const won = game.tokens > 0;
  const open = won
    ? `대표가 상금의 징표 ${String(PRIZE_TOKENS)}개를 가지고 돌아왔어요. 우승 상금이 2억 원 늘어요.`
    : game.challenger
      ? '대표가 빈손으로 돌아왔어요.'
      : note;
  game.phase = 'finished';
  game.message = note;
  game.result = {
    ranking,
    scores: Object.fromEntries(ranking.map((id) => [id, Number(won && active.includes(id))])),
    messages: Object.fromEntries(ranking.map((id) => [id, id === game.challenger ? note : open])),
    prizeTokens: game.tokens,
    curse: game.cursed ? { by: game.challenger, target: game.target } : null,
  };
}

const curseNote = (game: VaultState): string =>
  `돌탑을 무너뜨리고 상금의 징표 ${String(PRIZE_TOKENS)}개를 꺼낸 대가로 결계의 저주에 걸렸어요. ` +
  (game.target
    ? `${nameOf(game, game.target)} 님이 다음 메인 매치에서 탈락하면 저주가 풀리고 구원의 징표를 얻어요. 구원의 징표는 탈락할 때 감옥동 플레이어로 살려 주거나, 감옥동에 가게 됐을 때 생활동으로 올려 줘요. 그렇지 않으면 가진 피스를 모두 잃고 앞으로 피스를 얻지도 쓰지도 못해요.`
    : '탈락자로 지목한 생활동 거주자가 없어서 저주를 풀 수 없어요. 가진 피스를 모두 잃고 앞으로 피스를 얻지도 쓰지도 못해요.');

function pass(game: VaultState, player: VaultSeat, note: string): true {
  player.passed = true;
  const people = seated(game).filter((entry) => !entry.bot);
  if ((people.length ? people : seated(game)).every((entry) => entry.passed)) close(game, note);
  return true;
}

/** Applies a move in place: true, a refusal reason, or false for the legacy silent refusal. */
function play(game: VaultState, id: string, data: unknown): true | string | false {
  const player = seatOf(game, id);
  if (!player || !data || game.result) return false;
  const move = isMove(data) ? data : {};
  const { phase } = game;
  if (move.type === 'leave' && (phase === 'key' || phase === 'vault')) {
    return pass(
      game,
      player,
      phase === 'key'
        ? '열쇠를 맞추지 못하고 돌아왔어요.'
        : '도전하지 않고 돌아왔어요. 상금도 저주도 없어요.',
    );
  }
  if (phase === 'room') {
    if (move.type === 'inspect' && move.part === 'vanity' && game.outlet === 'plain') {
      game.outlet = 'dead';
      game.message =
        '화장대 콘센트에 드라이기를 꽂아도 전기가 들어오지 않아요. 덮개가 살짝 들떠 있어요.';
    } else if (
      move.type === 'inspect' &&
      typeof move.part === 'string' &&
      Object.hasOwn(ROOM_NOTES, move.part)
    ) {
      game.message =
        game.mark && move.part === 'wall'
          ? '벽지 위에 물음표 모양의 빛이 비치고 있어요.'
          : ROOM_NOTES[move.part];
    } else if (move.type === 'tear' && move.part === 'outlet' && game.outlet === 'dead') {
      game.outlet = 'open';
      game.message = '콘센트를 뜯어내자 피스 하나가 꼭 맞는 구멍이 드러났어요.';
    } else if (move.type === 'insert' && game.outlet === 'open') {
      game.outlet = 'keyed';
      game.mark = true;
      game.message = '구멍에 피스를 끼우자 드레스룸 옆 벽에 물음표 모양의 빛이 비쳐요.';
    } else if (move.type === 'tear' && move.part === 'wall' && game.mark) {
      game.phase = 'key';
      game.message = undefined;
    } else return '현재 방에서 살펴볼 수 있는 곳을 골라 주세요.';
    player.passed = false;
    return true;
  }
  if (phase === 'key') {
    const state = game.work[0];
    const panel = game.panels[0];
    if (!state || !panel) throw new Error('vault without a key panel');
    if (move.type === 'turn') game.hand.rotation = (game.hand.rotation + 1) % ROTATION_STEPS;
    else if (move.type === 'mirror' && panel.pieces[0]?.handed) game.hand.flip = !game.hand.flip;
    else if (move.type === 'place' || move.type === 'lift') {
      // A piece taken from the tray goes in the way it is currently held.
      const held =
        move.type === 'place' && state.placed[Number(move.piece)] === null ? game.hand : undefined;
      if (move.set !== 0 || !workAction(game.panels, game.work, move, held)) return REFUSED_KEY;
      if (state.placed.every(Boolean)) {
        game.phase = 'vault';
        for (const entry of game.players) entry.passed = false;
      }
    } else return '열쇠 조각을 돌리거나 놓을 곳을 골라 주세요.';
    player.passed = false;
    game.message = undefined;
    return true;
  }
  if (phase === 'vault') {
    if (move.type !== 'challenge') return '비밀금고에 도전할지 골라 주세요.';
    player.passed = false;
    game.challenger = id;
    game.phase = 'reach';
    game.message = undefined;
    return true;
  }
  if (id !== game.challenger) return false;
  if (phase === 'reach') {
    if (move.type === 'leave') close(game, '징표를 그대로 두고 손을 뺐어요. 상금도 저주도 없어요.');
    else if (move.type !== 'reach') return false;
    else if (move.way === 'careful' && game.clear) {
      game.tokens = PRIZE_TOKENS;
      close(
        game,
        `돌탑을 건드리지 않고 상금의 징표 ${String(PRIZE_TOKENS)}개를 꺼냈어요. 우승 상금이 2억 원 늘어요.`,
      );
    } else if (move.way === 'careful') {
      game.tries += 1;
      game.message = [
        '손목을 틀 자리가 없어요. 징표를 쥐면 손등이 돌탑에 닿을 것 같아요.',
        '다른 각도로 넣어 봐도 방울이 떨려서 손을 멈췄어요.',
        '돌탑을 건드리지 않고서는 징표가 빠져나오지 않아요.',
      ][Math.min(game.tries, 3) - 1];
    } else if (move.way === 'topple') {
      game.tokens = PRIZE_TOKENS;
      game.cursed = true;
      if (residents(game).length) {
        game.phase = 'curse';
        game.message = undefined;
      } else close(game, curseNote(game));
    } else return '징표를 꺼내는 방법을 골라 주세요.';
    return true;
  }
  if (
    phase !== 'curse' ||
    move.type !== 'curse' ||
    !residents(game).some((entry) => entry.id === move.target)
  ) {
    return '화면에 표시된 생활동 주민 중 한 명을 골라 주세요.';
  }
  game.target = String(move.target);
  close(game, curseNote(game));
  return true;
}

function view(game: VaultState, viewer: Viewer): VaultView {
  const id = viewer === 'spectator' ? null : seatId(viewer);
  const player = seatOf(game, id);
  const common = { phase: game.phase, round: 1, title: '생활동 비밀금고' };
  if (!player) {
    return {
      ...common,
      help: '생활동 안에서 벌어지는 일이라 밖에서는 보이지 않아요.',
      boards: [],
      groups: [],
    };
  }
  const timed = { ...common, ...(game.result ? {} : { dueAt: game.dueAt }) };
  const mine = id === game.challenger;
  const tower = {
    text: game.cursed ? '무너진 돌탑' : '돌탑',
    detail: game.cursed ? '방울이 떨어짐' : '꼭대기에 방울',
    tone: 'stone',
  };
  const scene = {
    label: '팔이 들어가는 구멍 너머',
    columns: 3,
    style: 'vault-wall',
    cells: [
      tower,
      game.tokens
        ? { text: '빈자리', tone: 'mosaic-recess' }
        : {
            text: '상금의 징표',
            detail: `${String(PRIZE_TOKENS)}개`,
            tone: 'amber',
            ...(game.phase === 'reach' && mine
              ? { action: { type: 'reach', way: 'careful' } }
              : {}),
          },
      tower,
    ],
  };
  const panel = game.panels[0];
  const work = game.work[0];
  if (!panel || !work) throw new Error('vault without a key panel');
  const keyBoard = (disabled: boolean) => surfaceBoard(panel, work, 0, disabled, '벽 속 열쇠 구멍');
  const passed = seated(game).filter((entry) => entry.passed).length;
  const back = (label: string) => ({
    label,
    tone: 'muted',
    action: { type: 'leave' },
    ...(passed ? { detail: `${String(passed)}명이 돌아가기로 함` } : {}),
  });
  if (game.result) {
    return {
      ...timed,
      help: game.result.messages?.[player.id],
      boards: mine ? [scene] : game.outlet === 'keyed' && !game.challenger ? [keyBoard(true)] : [],
      groups: [],
    };
  }
  if (game.phase === 'room') {
    const outlet = {
      plain: { text: '침대 옆 화장대', action: { type: 'inspect', part: 'vanity' } },
      dead: {
        text: '먹통 콘센트',
        detail: '덮개 뜯어내기',
        tone: 'amber',
        action: { type: 'tear', part: 'outlet' },
      },
      open: {
        text: '피스 모양 구멍',
        detail: '피스 끼우기',
        tone: 'amber',
        action: { type: 'insert' },
      },
      keyed: { text: '피스를 끼운 구멍', tone: 'mint' },
    }[game.outlet];
    const wall = game.mark
      ? {
          text: '물음표가 비친 벽',
          detail: '벽지 뜯어내기',
          tone: 'amber',
          action: { type: 'tear', part: 'wall' },
        }
      : { text: '드레스룸 옆 벽', action: { type: 'inspect', part: 'wall' } };
    const spot = (text: string, part: string) => ({
      text,
      tone: 'stone',
      action: { type: 'inspect', part },
    });
    return {
      ...timed,
      help: game.message ?? '생활동 어딘가에 숨은 장치가 있어요. 곳곳을 눌러 살펴봐요.',
      boards: [
        {
          label: '생활동',
          columns: 3,
          style: 'vault-wall',
          cells: [
            spot('침대', 'bed'),
            { tone: 'stone', ...outlet },
            spot('소파', 'sofa'),
            spot('운동 기구', 'gym'),
            spot('드레스룸', 'dress'),
            { tone: 'stone', ...wall },
            spot('간식 선반', 'snack'),
            spot('유리 바닥', 'glass'),
            spot('벽바둑 판', 'board'),
          ],
        },
      ],
      groups: [],
    };
  }
  if (game.phase === 'key') {
    const next = work.placed.indexOf(null);
    const first = panel.pieces[0];
    const piece = panel.pieces[next];
    if (!first) throw new Error('vault key without pieces');
    const { shape, grabX, grabY } = trayPiece(first.shape, game.hand.rotation, game.hand.flip);
    return {
      ...timed,
      help:
        game.message ??
        '벽지 뒤에 복잡한 구멍이 있어요. 똑같이 생긴 피스 열두 개를 세로로 여섯, 가로로 여섯 맞물려 구멍을 빈틈없이 채워요. 열쇠로 쓴 피스는 없어지지 않아요.',
      boards: [keyBoard(false)],
      groups: [
        {
          label: '피스 받침',
          controls:
            next === -1 || !piece
              ? []
              : [
                  {
                    label: '피스',
                    detail: `남은 ${String(work.placed.filter((spot) => !spot).length)}개`,
                    tone: piece.tint,
                    shape,
                    drag: { piece: next, set: 0, grabX, grabY },
                  },
                ],
        },
        {
          label: '피스 다루기',
          controls: [
            { label: '돌리기', action: { type: 'turn' } },
            ...(first.handed ? [{ label: '뒤집기', action: { type: 'mirror' } }] : []),
            { ...liftBin, label: '피스 빼기', detail: '끼운 피스를 여기로 옮기면 구멍에서 빠져요' },
            back('열쇠를 포기하고 돌아가기'),
          ],
        },
      ],
    };
  }
  if (game.phase === 'vault') {
    return {
      ...timed,
      help: `열쇠가 맞물리자 바닥이 내려가며 생활동 비밀금고가 나타났어요.\n금고 안에는 우승 상금을 2억 원 늘려 주는 상금의 징표 ${String(PRIZE_TOKENS)}개가 있어요. 징표는 저주의 결계가 지키고 있으니, 저주를 피해서 가져가야 해요.\n도전은 한 사람만 할 수 있어요. 금고 구멍에 붙은 부적을 떼면 도전이 시작되고, 원하지 않으면 그냥 돌아가도 돼요.`,
      boards: [
        {
          label: '비밀금고',
          columns: 1,
          style: 'vault-wall',
          cells: [{ text: '부적이 붙은 구멍', detail: '안쪽에 상금의 징표', tone: 'purple' }],
        },
      ],
      groups: [
        {
          label: '금고 앞에서',
          controls: [
            { label: '부적을 떼고 도전하기', tone: 'amber', action: { type: 'challenge' } },
            back('도전하지 않고 돌아가기'),
          ],
        },
      ],
    };
  }
  if (!mine) {
    return {
      ...timed,
      help: `${nameOf(game, game.challenger)} 님이 혼자 금고로 내려갔어요. 아래에서 있었던 일은 돌아온 사람의 말로만 들을 수 있어요.`,
      boards: [],
      groups: [],
    };
  }
  if (game.phase === 'reach') {
    return {
      ...timed,
      help:
        game.message ??
        '부적을 떼자 팔 하나만 들어가는 구멍이 열렸어요. 방울을 얹은 돌탑 둘 사이에 상금의 징표가 놓여 있어요.',
      boards: [scene],
      groups: [
        {
          label: '구멍에 넣은 손',
          controls: [
            { label: '돌탑을 건드리지 않고 꺼내 보기', action: { type: 'reach', way: 'careful' } },
            {
              label: '돌탑을 무너뜨리고 꺼내기',
              tone: 'red',
              action: { type: 'reach', way: 'topple' },
            },
            { label: '손을 빼고 돌아가기', tone: 'muted', action: { type: 'leave' } },
          ],
        },
      ],
    };
  }
  return {
    ...timed,
    help: '돌탑이 무너지고 방울이 떨어지자 결계의 저주가 내렸어요.\n저주에 걸리면 가진 피스를 모두 잃고, 앞으로 피스를 얻지도 쓰지도 못해요.\n저주를 풀려면 내가 지목한 단 한 사람이 다음 메인 매치의 탈락자가 되어야 해요. 나를 뺀 생활동 거주자 가운데 한 사람을 골라요.',
    boards: [scene],
    groups: [
      {
        label: '다음 메인 매치의 탈락자로 지목',
        controls: residents(game).map((entry) => ({
          label: entry.name,
          tone: 'red',
          action: { type: 'curse', target: entry.id },
        })),
      },
    ],
  };
}

function botMove(game: VaultState): unknown {
  if (game.phase === 'room') {
    if (game.mark) return { type: 'tear', part: 'wall' };
    return {
      plain: { type: 'inspect', part: 'vanity' },
      dead: { type: 'tear', part: 'outlet' },
      open: { type: 'insert' },
      keyed: undefined,
    }[game.outlet];
  }
  if (game.phase === 'key') {
    const piece = at(game.work, 0).placed.indexOf(null);
    const { anchor, rotation, flip } = at(at(game.panels, 0).pieces, piece).solution;
    game.hand = { rotation, flip };
    return { type: 'place', set: 0, piece, anchor };
  }
  if (game.phase === 'vault') return { type: 'challenge' };
  if (game.phase === 'reach') return { type: 'reach', way: game.tries ? 'topple' : 'careful' };
  return { type: 'curse', target: pick(game.rng, residents(game)).id };
}

// Computer seats only work the stage when no person is in the room with them.
function tableBot(game: VaultState): VaultSeat | undefined {
  const seats = seated(game);
  if (!seats.every((player) => player.bot)) return undefined;
  return seats.find((player) => player.id === game.challenger) ?? seats[0];
}

function advance(game: VaultState, now: Millis): void {
  while (!game.result && game.next <= Math.min(now, game.dueAt)) {
    const bot = tableBot(game);
    if (bot) play(game, bot.id, botMove(game));
    game.next += playerCourses[botLevel(bot, game.botDifficulty)];
  }
  if (game.result || now < game.dueAt) return;
  close(
    game,
    game.cursed
      ? curseNote(game)
      : game.challenger
        ? '시간이 다 되어 빈손으로 돌아왔어요.'
        : '시간이 다 되어 금고를 열지 못했어요.',
  );
}

function leave(game: VaultState, id: string): void {
  const player = seatOf(game, id);
  if (!player || game.result) return;
  player.left = true;
  game.gone.push(id);
  const people = seated(game);
  if (id === game.challenger) close(game, '대표가 자리를 떠났어요.');
  else if (!people.length) close(game, '모두 자리를 떠났어요.');
  else if (game.phase === 'curse' && !residents(game).length) close(game, curseNote(game));
  else if (
    (game.phase === 'key' || game.phase === 'vault') &&
    people.filter((entry) => !entry.bot).every((entry) => entry.passed) &&
    people.some((entry) => entry.passed)
  ) {
    close(game, '도전하지 않고 돌아왔어요. 상금도 저주도 없어요.');
  }
}

/** The 25-minute limit, or the computer table's next move when it comes first. */
function stepOf(game: VaultState, now: Millis): Step<VaultState> {
  if (game.result) return { state: game, deadline: null };
  const bots = seated(game).every((player) => player.bot);
  return {
    state: game,
    deadline: nextAfter(now, [game.dueAt, bots ? Math.max(game.next, now + 1) : undefined]),
  };
}

const engine: GameEngine<VaultState, unknown, VaultView, VaultOptions> & {
  result(state: VaultState): ReturnType<typeof resultBySeat>;
} = {
  id: 'vault',
  version: ENGINE_VERSION,
  create(options, seed, seats, now) {
    return stepOf(create(options, seed, seats, now), now);
  },
  act(state, seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action);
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
    leave(game, seatId(seat));
    return stepOf(game, now);
  },
  view,
  /** The settled result by seat index for the room (the legacy `result` stays keyed by seat id). */
  result: (state) => resultBySeat(state.result, state.players.length),
};

export default engine;
