// Either Or (양자택일, GAMES-7): ten linked votes with the cube, rectangles, Garden and Memory Poker stages between
// them. Ported from games/matches/economy-either.mjs (ARCH-13). State is plain data, the RNG state included; each
// stage is the ported engine of that game, nested as its own state (rect-sum, garden, memory-hands).

import { botDueAt, botLevel, cubePaceScale, levelTable, type BotLevel } from '../bots.ts';
import { levelValues } from '../levels.ts';
import { int as roll, pick, shuffle } from '../rng.ts';
import { range } from '../toolkit.ts';
import type { AnyEngine, GameEngine, Millis, Seat, SeatInfo, Step, Viewer } from '../types.ts';
import { cubePuzzle } from './cube-count.ts';
import gardenEngine, { type GardenState, type GardenView } from './garden.ts';
import memoryHands from './memory-hands.ts';
import rectSum from './rect-sum.ts';
import {
  advanceGroup,
  board,
  cell,
  control,
  int,
  makeGame,
  stage,
  type Board,
  type Control,
  type EconomyGame,
  type EconomySeat,
} from './shared/economy.ts';
import { cloneState, nextAfter, resultBySeat, seatId, UNAVAILABLE } from './shared/match.ts';
import { required } from './shared/required.ts';

export const ENGINE_VERSION = 2;

// The show had sixteen seats: 9 was a majority, 8 was half, 6 went upstairs and 2 went home.
const majority = (count: number): number => Math.floor(count / 2) + 1;
const half = (count: number): number => Math.ceil(count / 2);
const lifeSeats = (count: number): number => Math.max(1, Math.round((count * 6) / 16));
const outSeats = (count: number): number => (count >= 5 ? 2 : 1);
const cubePace = levelTable<readonly [number, number]>({
  beginner: [29850, 95000],
  easy: [22000, 70000],
  normal: [12000, 36000],
  hard: [6000, 24000],
  expert: [4150, 16600],
});
// Chance in twenty that a bot's first cube count is off by one; normal keeps the old one in five.
const cubeSlip = levelTable({ beginner: 8, easy: 4, normal: 4, hard: 4, expert: 0 });
// Percent chance that a bot takes the first option of selection 4 (공공의 이익; the others keep 30 in the lower half of
// the standings and 55 above it) and of selection 5 (점수). Normal takes the points more often (GAMES-20 calibration).
const publicShare = levelTable<number | null>({
  beginner: null,
  easy: null,
  normal: 0,
  hard: null,
  expert: null,
});
const pointShare = levelTable({ beginner: 85, easy: 85, normal: 100, hard: 85, expert: 85 });
const ZONE_NAMES = { life: '생활동', jail: '감옥동', out: '탈락', left: '기권' } as const;
type Zone = keyof typeof ZONE_NAMES;

const CUBE_TIME = 300000;
const VOTE_TIME = 60000;
const STAGE_TIME = 90000;
const CAPTAIN_TIME = 45000;
const TOKEN_TIME = 30000;
const CUBE_LOCK = 20000;

/** The nested stage engines, by the kind of stage they run. */
type ChildKind = 'rectangles' | 'duel' | 'poker';
const CHILD_ENGINES: Readonly<Record<ChildKind, AnyEngine>> = {
  rectangles: rectSum,
  duel: rectSum,
  poker: memoryHands,
};

export type EitherPhase =
  'vote' | 'cubes' | 'rectangles' | 'captain' | 'duel' | 'garden' | 'token' | 'poker' | 'finished';

export interface EitherSeat extends EconomySeat {
  points: number;
  /** The option taken at each numbered choice, by choice index; null where the seat had no say. */
  choices: (number | null)[];
  left?: boolean;
  pledge?: number;
  cube?: boolean;
  cubeLock?: number;
  cubeAt?: number;
  cubeSlip?: boolean;
  solo?: boolean;
  rectWon?: boolean;
}

export interface Squad {
  label: string;
  won: boolean;
  members: string[];
  captain: string | null;
  votes: Record<string, string>;
  hits: Record<string, number>;
  verdict?: string;
}

/** A nested stage: its engine kind, its state, and the parent seat index of each of its seats. */
export interface EitherChild {
  kind: ChildKind;
  state: unknown;
  members: number[];
  wake: Millis | null;
}

export interface EitherResult {
  ranking: string[];
  pieces: Record<string, number>;
  zones: Record<string, Zone>;
  eliminated: string[];
  prizeToken: boolean;
  scores: Record<string, number>;
  messages: Record<string, string>;
}

export interface EitherState extends EconomyGame {
  players: EitherSeat[];
  phase: EitherPhase;
  seed: number;
  /** The pieces each seat brought from the room, by seat id; choice 9 spends them after the match's own. */
  purses: Record<string, number>;
  spent: Record<string, number>;
  stakes?: { out?: number; life?: number };
  events: string[];
  /** Seat ids in cube-stage priority order. */
  rank: string[];
  awards: Record<string, number>;
  gone: string[];
  squads: Squad[];
  ballot: number;
  third?: number;
  cubes?: { board: number[][]; answer: number };
  child: EitherChild | null;
  garden?: GardenState;
  gardenMembers?: number[];
  gardenWake?: Millis | null;
  prize?: boolean;
  spared?: boolean;
  mode?: 'pick' | 'stairs';
  ladder?: string[];
  guest?: string;
  zone?: Record<string, Zone>;
  result?: EitherResult;
}

export interface EitherOptions {
  difficulty?: string;
  botDifficulty?: BotLevel;
  /** Pieces each seat holds in the room, by seat index. */
  pieces?: number[];
  /** A tournament's fixed counts of seats going upstairs and home. */
  stakes?: { out?: number; life?: number };
}

export type EitherAction = Record<string, unknown>;
export type EitherView = Record<string, unknown>;

export interface EitherRoomResult {
  scores: number[];
  messages: (string | null)[];
  /** Pieces won inside the match (GAMES-6), and pieces spent from the room at choice 9, by seat index. */
  pieces: number[];
  spent: number[];
}

/** The outcome of a move: true, a reason for the player, or false for the generic refusal. */
type Outcome = true | string | false;

const playerFor = (game: EitherState, id: unknown): EitherSeat | undefined =>
  game.players.find((row) => row.id === id);
const seatOf = (game: EitherState, id: unknown): EitherSeat =>
  required(playerFor(game, id), 'seat');
const alive = (game: EitherState): EitherSeat[] => game.players.filter((row) => !row.left);
const choiceOf = (row: EitherSeat, index: number): number | undefined =>
  row.choices[index] ?? undefined;
const orderOf = (game: EitherState, id: string): number => {
  const hit = game.rank.indexOf(id);
  return hit === -1 ? game.rank.length + game.players.findIndex((row) => row.id === id) : hit;
};
// Ties on points always fall to the cube-stage priority order.
const standings = (game: EitherState): EitherSeat[] =>
  alive(game).sort((a, b) => b.points - a.points || orderOf(game, a.id) - orderOf(game, b.id));
const owned = (game: EitherState, id: string): number =>
  (game.purses[id] ?? 0) + (game.awards[id] ?? 0);
const pieceNeed = (game: EitherState): number => half(alive(game).length);

// A tournament may fix how many seats go upstairs and how many go home (`stakes`); otherwise the show's 6 and 2
// of 16 are scaled. Paying for choice 9 takes one seat off the eliminated count.
function quota(
  game: EitherState,
  count = alive(game).length,
  spared = false,
): { out: number; life: number } {
  const wish = game.stakes ?? {};
  const fixed = (value: number | undefined, fallback: number): number =>
    value !== undefined && Number.isInteger(value) ? value : fallback;
  const out = Math.max(0, Math.min(count - 1, fixed(wish.out, outSeats(count))) - Number(spared));
  return {
    out,
    life: Math.max(0, Math.min(count - out, fixed(wish.life, lifeSeats(count)))),
  };
}
const pledgeCap = (game: EitherState, id: string): number =>
  quota(game).out ? Math.min(owned(game, id), pieceNeed(game)) : 0;
const squadOf = (game: EitherState, id: string): Squad | undefined =>
  game.squads.find((squad) => squad.members.includes(id));

function note(game: EitherState, text: string): void {
  game.events.push(text);
  if (game.events.length > 14) game.events.shift();
}

function award(game: EitherState, id: string, count: number): void {
  game.awards[id] = (game.awards[id] ?? 0) + count;
}

// Choice 3 runs in the broadcast order: winning teams, then the captains of losing teams, then the solo players.
// The team results are revealed together once both team steps are in, before the solo players choose.
const thirdStep = (squad: Squad | undefined): number => (squad?.won ? 0 : squad ? 1 : 2);
const THIRD_WAIT = [
  '승리 팀이 선택 3-1을 정하는 중이에요.',
  '패배 팀 대표가 선택 3-2를 정하는 중이에요.',
  '개인 참가자가 선택 3-3을 정하는 중이에요.',
];

interface Ballot {
  title: string;
  choices: [string, string];
  idle: number;
  details: [string, string];
  extra?: string;
}

// The two options a seat is offered for a numbered choice, or nothing when that seat has no say.
function ballotFor(
  game: EitherState,
  index: number,
  player: EitherSeat | undefined,
): Ballot | null {
  const seats = alive(game).length;
  switch (index) {
    case 0:
      return {
        title: '선택 1 · 성과금 또는 보험금',
        choices: ['성과금', '보험금'],
        idle: 1,
        details: [
          `게임이 끝났을 때 생활동(상위 ${String(quota(game).life)}명)에 들면 피스 1개를 받아요.`,
          '게임이 끝났을 때 감옥동(생활동 아래 생존 순위)에 들면 피스 2개를 받아요.',
        ],
      };
    case 1:
      return {
        title: '선택 2 · 팀 또는 개인',
        choices: ['팀', '개인'],
        idle: 1,
        details: [
          '세 명이 한 팀으로 네모 세기를 해요. 승리 팀은 승점 7점을, 패배 팀은 최대 −4점을 나눠 가져요.',
          '혼자 네모 세기를 해요. 이기면 승점 7점, 지면 3점을 잃어요.',
        ],
      };
    case 2: {
      if (!player) return null;
      const squad = squadOf(game, player.id);
      if (thirdStep(squad) !== game.third) return null;
      if (squad?.won) {
        return {
          title: '선택 3-1 · 독식 또는 헌신',
          choices: ['독식', '헌신'],
          idle: 1,
          details: [
            '대표가 승점 5점, 두 팀원이 1점씩 받아요.',
            '대표가 승점 1점, 두 팀원이 3점씩 받아요.',
          ],
          extra: `${squad.label} 세 명의 다수결로 정해요. 대표는 ${seatOf(game, squad.captain).name}.`,
        };
      }
      if (squad) {
        return squad.captain !== player.id
          ? null
          : {
              title: '선택 3-2 · 희생 또는 질책',
              choices: ['희생', '질책'],
              idle: 0,
              details: ['대표인 나만 승점 3점을 잃어요.', '두 팀원만 승점 2점씩 잃어요.'],
              extra: `${squad.label}의 대표로서 혼자 정해요.`,
            };
      }
      return {
        title: '선택 3-3 · 도전 또는 안전',
        choices: ['도전', '안전'],
        idle: 1,
        details: [
          '도전한 사람끼리 네모 세기 추가 대결을 해요. 이기면 피스 3개, 지면 승점 3점을 잃어요. 도전자가 혼자면 대결 없이 피스 3개를 받아요.',
          '대결하지 않고 승점 1점을 잃어요.',
        ],
      };
    }
    case 3:
      return {
        title: '선택 4 · 공공의 이익 또는 개인의 이익',
        choices: ['공공의 이익', '개인의 이익'],
        idle: 1,
        details: [
          `과반(${String(majority(seats))}명 이상)이 고르면 모두의 '상금의 징표'를 얻어요.`,
          '고른 사람만 승점 5점을 받아요.',
        ],
      };
    case 4:
      return {
        title: '선택 5 · 점수 또는 정보',
        choices: ['점수', '정보'],
        idle: 0,
        details: ['승점 5점을 받아요.', '잔디 깔기에서 나올 선택 6·7·8을 미리 봐요.'],
      };
    case 8: {
      const { out } = quota(game);
      if (!out) {
        return {
          title: '선택 9 · 탈락 인원',
          choices: ['피스 모으기', '그대로'],
          idle: 1,
          details: [
            '이번 매치는 탈락하는 사람이 없어서 피스를 낼 필요가 없어요.',
            '어느 쪽을 골라도 아무도 탈락하지 않아요.',
          ],
        };
      }
      return {
        title: `선택 9 · ${String(out - 1)}명 또는 ${String(out)}명`,
        choices: [`${String(out - 1)}명`, `${String(out)}명`],
        idle: 1,
        details: [
          `낸 피스가 모두 합쳐 ${String(pieceNeed(game))}개 이상이면 ${out > 1 ? `최하위 ${String(out - 1)}명만 탈락해요` : '아무도 탈락하지 않아요'}. 모자라면 피스는 돌려받아요.`,
          `이번 매치 최하위 ${String(out)}명이 탈락해요.`,
        ],
      };
    }
    case 9:
      return {
        title: '선택 10 · 지목 방식 또는 계단 방식',
        choices: ['지목 방식', '계단 방식'],
        idle: 1,
        details: [
          `${String(half(seats))}명 이상이 고르면, 탈락 후보가 자기보다 순위가 높은 사람을 지목해 대결해요.`,
          `과반(${String(majority(seats))}명 이상)이 고르면, 탈락 후보가 바로 윗 순위와 대결해요.`,
        ],
      };
  }
  return null;
}

const voters = (game: EitherState): EitherSeat[] =>
  alive(game).filter((row) => ballotFor(game, game.ballot, row));
const waiting = (game: EitherState): EitherSeat[] =>
  voters(game).filter((row) => choiceOf(row, game.ballot) === undefined);

function openVote(game: EitherState, index: number, now: Millis): void {
  game.ballot = index;
  game.round = index + 1;
  stage(game, 'vote', now, VOTE_TIME);
}

const levelOf = (game: EitherState, row: EitherSeat): BotLevel => botLevel(row, game.botDifficulty);

function beginCubes(game: EitherState, now: Millis): void {
  game.cubes = cubePuzzle(game.seed, game.difficulty);
  stage(game, 'cubes', now, CUBE_TIME);
  for (const row of game.players) {
    // A bigger assembly takes longer to count and is easier to miscount (GAMES-10).
    const scale = cubePaceScale(game.cubes.answer);
    const [soonest, latest] = cubePace[levelOf(game, row)];
    row.cubeAt = now + roll(game.rng, Math.round(soonest * scale), Math.round(latest * scale));
    row.cubeSlip = roll(game.rng, 1, 20) <= Math.min(20, cubeSlip[levelOf(game, row)] * scale);
  }
}

const cubeLeft = (game: EitherState): EitherSeat[] => alive(game).filter((row) => !row.cube);

// Whoever is still counting when all but one have answered takes the last priority places.
function endCubes(game: EitherState, now: Millis): void {
  game.rank.push(
    ...shuffle(
      game.rng,
      game.players.filter((row) => !row.cube).map((row) => row.id),
    ),
  );
  note(
    game,
    '큐브 세기 종료 · 우선권 ' +
      game.rank
        .slice(0, 3)
        .map((id) => seatOf(game, id).name)
        .join(' → ') +
      (game.rank.length > 3 ? ' …' : ''),
  );
  openVote(game, 1, now);
}

// ---- nested stages ----

interface ChildState {
  phase?: string;
  round?: number;
  turn?: number;
  result?: { ranking?: string[]; pieces?: Record<string, number> } | null;
  ladder?: string[];
}
const childState = (child: EitherChild): ChildState => child.state as ChildState;
const childMark = (child: EitherChild): string => {
  const state = childState(child);
  return [state.phase, state.round, state.turn].join('/');
};
const childId = (members: readonly number[], index: number): string =>
  seatId(members.indexOf(index));
/** The parent seat id of a stage seat id. */
const parentId = (members: readonly number[], id: string): string =>
  seatId(required(members[Number(id.slice(1))], 'stage seat'));

/** Rewrites the seat ids of a stage value from one side to the other; nothing changes when the seats line up. */
function mapIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  if ([...ids].every(([from, to]) => from === to)) return value;
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string') return ids.get(item) ?? item;
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry)]));
    }
    return item;
  };
  return walk(value) as T;
}
const toParent = (members: readonly number[]): Map<string, string> =>
  new Map(members.map((index, local) => [seatId(local), seatId(index)]));
const toChild = (members: readonly number[]): Map<string, string> =>
  new Map(members.map((index, local) => [seatId(index), seatId(local)]));

const seatInfo = (row: EitherSeat): SeatInfo => ({
  name: row.name,
  bot: row.bot,
  ...(row.botDifficulty !== undefined && { botDifficulty: row.botDifficulty as BotLevel }),
});
const indexOfSeat = (game: EitherState, row: EitherSeat): number => game.players.indexOf(row);

function nest(
  game: EitherState,
  kind: ChildKind,
  now: Millis,
  extras: Record<string, unknown> = {},
  seats: EitherSeat[] = alive(game),
): void {
  const members = seats.map((row) => indexOfSeat(game, row));
  const seed = roll(game.rng, 1, 2147483647);
  const options = {
    difficulty: game.difficulty,
    rounds: 3,
    botDifficulty: game.botDifficulty,
    ...extras,
  };
  const step = CHILD_ENGINES[kind].create(options, seed, seats.map(seatInfo), now);
  game.child = { kind, state: step.state, members, wake: step.deadline };
  stage(game, kind, now, STAGE_TIME);
  if (childState(game.child).result) finishChild(game, now);
}

function syncChild(game: EitherState, mark: string, now: Millis): void {
  const child = required(game.child, 'stage');
  if (childState(child).result) finishChild(game, now);
  else if (mark !== childMark(child)) game.turn += 1;
}

interface RectChild {
  seats: { id: string; hits: number }[];
  teams: { id: string | number; label: string; won: number; members: number[] }[];
}

function finishChild(game: EitherState, now: Millis): void {
  const { kind, state, members } = required(game.child, 'stage');
  game.child = null;
  if (kind === 'rectangles') {
    const rect = state as RectChild;
    const idOf = (local: number): string => seatId(required(members[local], 'stage seat'));
    for (const unit of rect.teams) {
      const rows = unit.members.map((local) => seatOf(game, idOf(local)));
      const only = rows[0];
      if (rows.length === 1 && only) {
        Object.assign(only, { solo: true, rectWon: Boolean(unit.won) });
        only.points += unit.won ? 7 : -3;
      } else {
        game.squads.push({
          label: unit.label,
          won: Boolean(unit.won),
          members: rows.map((row) => row.id),
          captain: null,
          votes: {},
          hits: Object.fromEntries(
            unit.members.map((local) => [idOf(local), required(rect.seats[local], 'seat').hits]),
          ),
        });
      }
    }
    note(
      game,
      '네모 세기 종료 · 승리 ' +
        (rect.teams
          .filter((unit) => unit.won)
          .map((unit) => unit.label)
          .join(', ') || '없음'),
    );
    if (game.squads.length) stage(game, 'captain', now, CAPTAIN_TIME);
    else openThird(game, now);
  } else if (kind === 'duel') {
    const rect = state as RectChild;
    const winner = rect.teams.find((unit) => unit.won);
    for (const unit of winner ? rect.teams : []) {
      const id = parentId(members, String(unit.id));
      if (unit === winner) award(game, id, 3);
      else seatOf(game, id).points -= 3;
    }
    note(
      game,
      winner ? `추가 대결 · ${winner.label} 승리 · 피스 3개` : '추가 대결 · 승자 없이 종료',
    );
    openVote(game, 3, now);
  } else {
    const result = required((state as ChildState).result, 'poker result');
    for (const [id, count] of Object.entries(result.pieces ?? {})) {
      award(game, parentId(members, id), count);
    }
    game.ladder = (result.ranking ?? [])
      .map((id) => parentId(members, id))
      .filter((id) => !seatOf(game, id).left);
    note(game, '기억 포커 종료 · 최종 순위 확정');
    beginToken(game, now);
  }
}

function settleCaptains(game: EitherState, now: Millis): void {
  for (const squad of game.squads) {
    const tally = (id: string): number =>
      Object.values(squad.votes).filter((vote) => vote === id).length;
    squad.captain = required(
      [...squad.members].sort(
        (a, b) =>
          tally(b) - tally(a) ||
          (squad.hits[b] ?? 0) - (squad.hits[a] ?? 0) ||
          orderOf(game, a) - orderOf(game, b),
      )[0],
      'captain',
    );
    note(game, `${squad.label} 대표 · ${seatOf(game, squad.captain).name}`);
  }
  openThird(game, now);
}

// Opens one step of choice 3. A step with nobody to ask is passed at once.
function openThird(game: EitherState, now: Millis, step = 0): void {
  game.ballot = 2;
  game.third = step;
  if (voters(game).length) openVote(game, 2, now);
  else settleThird(game, now);
}

const captainVoters = (game: EitherState): string[] =>
  game.squads.flatMap((squad) =>
    squad.members.filter((id) => !seatOf(game, id).left && !squad.votes[id]),
  );

function settleThird(game: EitherState, now: Millis): void {
  if (game.third === 2) {
    settleSolo(game, now);
    return;
  }
  if (game.third === 0) {
    openThird(game, now, 1);
    return;
  }
  for (const squad of game.squads) {
    const rows = squad.members.map((id) => seatOf(game, id));
    const lead = seatOf(game, squad.captain);
    const mates = rows.filter((row) => row !== lead);
    if (squad.won) {
      const greedy = rows.filter((row) => choiceOf(row, 2) === 0).length * 2 > rows.length;
      squad.verdict = greedy ? '독식' : '헌신';
      lead.points += greedy ? 5 : 1;
      for (const row of mates) row.points += greedy ? 1 : 3;
    } else {
      const blame = choiceOf(lead, 2) === 1;
      squad.verdict = blame ? '질책' : '희생';
      if (blame) for (const row of mates) row.points -= 2;
      else lead.points -= 3;
    }
    note(game, `선택 3 · ${squad.label} ${squad.verdict}`);
  }
  openThird(game, now, 2);
}

function settleSolo(game: EitherState, now: Millis): void {
  const solo = alive(game).filter((row) => row.solo);
  for (const row of solo) if (choiceOf(row, 2) !== 0) row.points -= 1;
  const bold = solo.filter((row) => choiceOf(row, 2) === 0);
  if (solo.length) {
    note(
      game,
      `선택 3-3 · 도전 ${String(bold.length)}명 · 안전 ${String(solo.length - bold.length)}명`,
    );
  }
  const [first] = bold;
  if (bold.length === 1 && first) {
    award(game, first.id, 3);
    note(game, `${first.name} · 혼자 도전해 대결 없이 피스 3개`);
  }
  if (bold.length > 1) {
    nest(game, 'duel', now, { rectSolo: range(bold.length), rectWins: 1, rectGoal: 1 }, bold);
    return;
  }
  openVote(game, 3, now);
}

function settleVote(game: EitherState, now: Millis): void {
  const index = game.ballot;
  const seats = alive(game);
  const count = [0, 1].map(
    (choice) => seats.filter((row) => choiceOf(row, index) === choice).length,
  );
  const [first = 0, second = 0] = count;
  switch (index) {
    case 0:
      note(game, `선택 1 · 성과금 ${String(first)}명 · 보험금 ${String(second)}명`);
      beginCubes(game, now);
      return;
    case 1: {
      note(
        game,
        `선택 2 · 팀 ${String(first)}명 · 개인 ${String(second)}명` +
          (first && first < 3 ? ' · 세 명이 안 되어 모두 개인' : ''),
      );
      const solo = seats.flatMap((row, local) => (choiceOf(row, 1) !== 0 ? [local] : []));
      nest(game, 'rectangles', now, { rectSolo: solo });
      return;
    }
    case 2:
      settleThird(game, now);
      return;
    case 3:
      game.prize = first >= majority(seats.length);
      for (const row of seats) if (choiceOf(row, 3) === 1) row.points += 5;
      note(
        game,
        `선택 4 · 공공 ${String(first)}명 · 개인 ${String(second)}명 · 상금의 징표 ${game.prize ? '획득' : '실패'}`,
      );
      openVote(game, 4, now);
      return;
    case 4:
      for (const row of seats) if (choiceOf(row, 4) === 0) row.points += 5;
      note(game, `선택 5 · 점수 ${String(first)}명 · 정보 ${String(second)}명`);
      beginGarden(game, now);
      return;
    case 8: {
      const total = seats.reduce((sum, row) => sum + (row.pledge ?? 0), 0);
      game.spared = quota(game).out > 0 && total >= pieceNeed(game);
      // Pieces won earlier in this match are spent first; the rest come out of the room's purse.
      if (game.spared) {
        for (const row of seats) {
          for (let paid = 0; paid < (row.pledge ?? 0); paid += 1) {
            if ((game.awards[row.id] ?? 0) > 0)
              game.awards[row.id] = (game.awards[row.id] ?? 0) - 1;
            else if ((game.purses[row.id] ?? 0) > 0) {
              game.purses[row.id] = (game.purses[row.id] ?? 0) - 1;
              game.spent[row.id] = (game.spent[row.id] ?? 0) + 1;
            }
          }
        }
      }
      note(
        game,
        `선택 9 · 피스 ${String(total)}개 / ${String(pieceNeed(game))}개 · 탈락 ${String(quota(game, seats.length, game.spared).out)}명`,
      );
      openVote(game, 9, now);
      return;
    }
    case 9: {
      game.mode = first >= half(seats.length) ? 'pick' : 'stairs';
      note(
        game,
        `선택 10 · 지목 ${String(first)}명 · 계단 ${String(second)}명 · ${game.mode === 'pick' ? '지목 방식' : '계단 방식'}`,
      );
      const members = seats.map((row) => indexOfSeat(game, row));
      nest(game, 'poker', now, {
        initialLadder: standings(game).map((row) => childId(members, indexOfSeat(game, row))),
        ladderMode: game.mode,
      });
      return;
    }
  }
}

function beginGarden(game: EitherState, now: Millis): void {
  const seats = alive(game);
  const players = seats.map((row) => ({
    gameScores: [row.points],
    priority: orderOf(game, row.id) + 1,
    informed: choiceOf(row, 4) === 1,
  }));
  const seed = roll(game.rng, 1, 2147483647);
  const step = gardenEngine.create(
    { players, ...(game.botDifficulty && { botDifficulty: game.botDifficulty as BotLevel }) },
    seed,
    seats.map(seatInfo),
    now,
  );
  game.garden = step.state;
  game.gardenMembers = seats.map((row) => indexOfSeat(game, row));
  game.gardenWake = step.deadline;
  stage(game, 'garden', now, STAGE_TIME);
  setDue(game, game.garden.dueAt);
}

/** Follows the Garden step's limit; a step without one leaves the match without a deadline, as the legacy did. */
function setDue(game: EitherState, dueAt: Millis | null): void {
  if (dueAt === null) delete game.dueAt;
  else game.dueAt = dueAt;
}

const GARDEN_ROUNDS: Readonly<Record<string, number>> = {
  stance: 6,
  alliance: 7,
  pairing: 7,
  equipment: 8,
  install: 8,
  place: 8,
  share: 8,
};

function syncGarden(game: EitherState, now: Millis, before: number): void {
  const garden = required(game.garden, 'garden');
  if (garden.turn === before) return;
  game.turn += 1;
  if (garden.phase !== 'finished') {
    game.round = GARDEN_ROUNDS[garden.phase] ?? 5;
    setDue(game, garden.dueAt);
    return;
  }
  const members = game.gardenMembers ?? [];
  for (const seat of garden.seats) {
    const row = seatOf(game, parentId(members, seat.id));
    row.points += seat.points;
    row.choices[5] = Number(seat.stance !== 'attack');
    row.choices[6] = Number(seat.alliance !== 'pair');
    row.choices[7] = Number(seat.equipment !== 'tree');
  }
  note(
    game,
    `잔디 깔기 종료 · 배치 성공 ${String(garden.placements.length)}명 · 견제 보너스 ${garden.rivalBonus ? '지급' : '없음'}`,
  );
  game.dueAt = now + 6000;
}

function zones(game: EitherState): Record<string, Zone> {
  const order = game.ladder ?? standings(game).map((row) => row.id);
  const { out, life } = quota(game, order.length, Boolean(game.spared));
  return Object.fromEntries([
    ...order.map((id, index): [string, Zone] => [
      id,
      index < life || id === game.guest ? 'life' : index >= order.length - out ? 'out' : 'jail',
    ]),
    ...game.gone.map((id): [string, Zone] => [id, 'left']),
  ]);
}

// First place may pull one prison-bound seat upstairs before the choice 1 rewards are paid.
function beginToken(game: EitherState, now: Millis): void {
  const zone = zones(game);
  const ladder = game.ladder ?? [];
  const [lead] = ladder;
  if (
    !ladder.some((id) => zone[id] === 'jail') ||
    lead === undefined ||
    zone[lead] !== 'life' ||
    seatOf(game, lead).left
  ) {
    settleMatch(game, now);
    return;
  }
  stage(game, 'token', now, TOKEN_TIME);
}

function settleMatch(game: EitherState, now: Millis): void {
  game.child = null;
  game.ladder ??= standings(game).map((row) => row.id);
  game.ladder = game.ladder.filter((id) => !seatOf(game, id).left);
  const zone = zones(game);
  for (const row of alive(game)) {
    if (zone[row.id] === 'life' && choiceOf(row, 0) === 0) award(game, row.id, 1);
    if (zone[row.id] === 'jail' && choiceOf(row, 0) === 1) award(game, row.id, 2);
  }
  const ranking = [...game.ladder, ...game.gone];
  const pieces = Object.fromEntries(
    Object.entries(game.awards).filter(([id, count]) => count > 0 && zone[id] !== 'left'),
  );
  game.zone = zone;
  game.result = {
    ranking,
    pieces,
    zones: zone,
    eliminated: ranking.filter((id) => zone[id] === 'out'),
    prizeToken: Boolean(game.prize),
    scores: Object.fromEntries(
      ranking.map((id, index) => [
        id,
        zone[id] === 'left' ? 0 : 1 - index / Math.max(1, ranking.length - 1),
      ]),
    ),
    messages: Object.fromEntries(
      ranking.map((id, index) => {
        const place = zone[id];
        const won = pieces[id];
        return [
          id,
          place === 'left'
            ? '중간에 나갔어요.'
            : `${String(index + 1)}위 · ${place ? ZONE_NAMES[place] : ''} · 승점 ${String(seatOf(game, id).points)}점${won ? ` · 피스 +${String(won)}` : ''}`,
        ];
      }),
    ),
  };
  stage(game, 'finished', now, 0);
}

function botVote(game: EitherState, row: EitherSeat): EitherAction {
  const odds = (chance: number): number => Number(roll(game.rng, 1, 100) > chance);
  const level = levelOf(game, row);
  const order = standings(game);
  const place = order.findIndex((other) => other.id === row.id);
  const squad = squadOf(game, row.id);
  switch (game.ballot) {
    case 1:
      return { choice: odds(55) };
    case 2:
      return {
        choice: squad?.won
          ? Number(squad.captain !== row.id)
          : squad
            ? odds(65)
            : odds(row.rectWon ? 35 : 15),
      };
    case 3:
      return { choice: odds(publicShare[level] ?? (place >= order.length / 2 ? 30 : 55)) };
    case 4:
      return { choice: odds(pointShare[level]) };
    case 8: {
      const danger = place >= order.length - quota(game).out;
      return danger && pledgeCap(game, row.id)
        ? { choice: 0, pieces: pledgeCap(game, row.id) }
        : { choice: 1 };
    }
    case 9:
      return {
        choice: odds(place >= order.length - 2 ? 80 : place === order.length - 3 ? 60 : 25),
      };
    default:
      return { choice: odds(50) };
  }
}

// ---- moves ----

function playVote(game: EitherState, player: EitherSeat, move: EitherAction, now: Millis): Outcome {
  if (choiceOf(player, game.ballot) !== undefined) return '이번 선택을 이미 제출했어요.';
  if (move.type !== 'vote' || !int(move.choice, 0, 1) || !ballotFor(game, game.ballot, player)) {
    return '이번 투표에서 표시된 선택지 중 하나를 골라 주세요.';
  }
  if (game.ballot === 8) {
    const pledge = move.choice === 0 ? (move.pieces ?? 0) : 0;
    const cap = pledgeCap(game, player.id);
    if (!int(pledge, 0, cap)) return `바칠 피스는 0~${String(cap)}개 사이에서 골라 주세요.`;
    player.pledge = pledge;
  }
  player.choices[game.ballot] = move.choice;
  if (!waiting(game).length) settleVote(game, now);
  return true;
}

function playCube(game: EitherState, player: EitherSeat, move: EitherAction, now: Millis): Outcome {
  if (player.cube) return '이미 큐브 개수를 맞혔어요.';
  if (now < (player.cubeLock ?? 0)) return '재입력 대기 시간이 끝나면 다시 맞힐 수 있어요.';
  if (move.type !== 'count' || !int(move.value, 1, 250)) {
    return '큐브 개수는 1~250 사이의 정수로 입력해 주세요.';
  }
  if (move.value === game.cubes?.answer) {
    player.cube = true;
    game.rank.push(player.id);
    note(game, `${player.name} · 우선권 ${String(game.rank.length)}위`);
    if (cubeLeft(game).length <= Number(alive(game).length > 1)) endCubes(game, now);
  } else player.cubeLock = now + CUBE_LOCK;
  return true;
}

function playGarden(
  game: EitherState,
  player: EitherSeat,
  move: EitherAction,
  now: Millis,
): Outcome {
  const garden = required(game.garden, 'garden');
  const before = garden.turn;
  if (move.type !== 'garden') return false;
  if (move.gardenTurn !== before) return '이미 지나간 차례예요.';
  const members = game.gardenMembers ?? [];
  const local = members.indexOf(indexOfSeat(game, player));
  if (local === -1) return false;
  const outcome = gardenEngine.act(garden, local, mapIds(move.move, toChild(members)), now);
  if ('reason' in outcome) return outcome.reason;
  game.garden = outcome.state;
  game.gardenWake = outcome.deadline;
  syncGarden(game, now, before);
  return true;
}

function playChild(
  game: EitherState,
  player: EitherSeat,
  move: EitherAction,
  now: Millis,
): Outcome {
  const child = required(game.child, 'stage');
  const local = child.members.indexOf(indexOfSeat(game, player));
  if (local === -1) return false;
  const mark = childMark(child);
  const outcome = CHILD_ENGINES[child.kind].act(
    child.state,
    local,
    mapIds(move, toChild(child.members)),
    now,
  );
  if ('reason' in outcome) return outcome.reason;
  child.state = outcome.state;
  child.wake = outcome.deadline;
  syncChild(game, mark, now);
  return true;
}

function play(game: EitherState, id: string, move: unknown, now: Millis): Outcome {
  const player = playerFor(game, id);
  if (!player || player.left || !move || typeof move !== 'object') return false;
  const body = move as EitherAction;
  if (game.phase === 'vote') return playVote(game, player, body, now);
  if (game.phase === 'cubes') return playCube(game, player, body, now);
  if (game.phase === 'captain') {
    const squad = squadOf(game, id);
    if (
      body.type !== 'captain' ||
      !squad ||
      squad.votes[id] ||
      typeof body.target !== 'string' ||
      !squad.members.includes(body.target)
    ) {
      return false;
    }
    squad.votes[id] = body.target;
    if (!captainVoters(game).length) settleCaptains(game, now);
    return true;
  }
  if (game.phase === 'garden') return playGarden(game, player, body, now);
  if (game.phase === 'token') {
    if (body.type !== 'token' || id !== game.ladder?.[0]) return false;
    const target = body.target;
    if (target !== null && (typeof target !== 'string' || zones(game)[target] !== 'jail')) {
      return false;
    }
    if (typeof target === 'string') game.guest = target;
    else delete game.guest;
    note(
      game,
      game.guest
        ? `연맹의 징표 · ${seatOf(game, game.guest).name} 생활동으로`
        : '연맹의 징표 · 사용하지 않음',
    );
    settleMatch(game, now);
    return true;
  }
  if (game.child) return playChild(game, player, body, now);
  return false;
}

function advanceCubes(game: EitherState, now: Millis): boolean {
  const row = cubeLeft(game)
    .filter((seat) => seat.bot && now >= (seat.cubeAt ?? Infinity))
    .sort((a, b) => (a.cubeAt ?? 0) - (b.cubeAt ?? 0))[0];
  if (row && (row.cubeAt ?? 0) < (game.dueAt ?? 0)) {
    const at = row.cubeAt ?? now;
    play(
      game,
      row.id,
      { type: 'count', value: (game.cubes?.answer ?? 0) + Number(row.cubeSlip) },
      at,
    );
    if (row.cubeSlip) {
      Object.assign(row, { cubeSlip: false, cubeAt: at + 20000 + roll(game.rng, 2000, 9000) });
    }
    return true;
  }
  if (now >= (game.dueAt ?? Infinity)) endCubes(game, game.dueAt ?? now);
  return false;
}

/** The phase read afresh: a move inside a loop can change it. */
const phaseIs = (game: EitherState, phase: EitherPhase): boolean => game.phase === phase;

function advanceMatch(game: EitherState, now: Millis): void {
  for (let guard = 0; guard < 300 && game.phase !== 'finished'; guard += 1) {
    const { turn } = game;
    if (game.phase === 'vote') {
      advanceGroup(
        game,
        now,
        (row) => waiting(game).some((other) => other.id === row.id),
        (_match, row, at, bot) => {
          const seat = seatOf(game, row.id);
          const ballot = ballotFor(game, game.ballot, seat);
          play(
            game,
            row.id,
            { type: 'vote', ...(bot ? botVote(game, seat) : { choice: ballot?.idle }) },
            at,
          );
        },
      );
    } else if (game.phase === 'cubes') {
      if (advanceCubes(game, now)) continue;
    } else if (game.phase === 'captain') {
      for (const id of captainVoters(game)) {
        const row = seatOf(game, id);
        const squad = required(squadOf(game, id), 'squad');
        const best = [...squad.members].sort(
          (a, b) =>
            (squad.hits[b] ?? 0) - (squad.hits[a] ?? 0) || orderOf(game, a) - orderOf(game, b),
        )[0];
        if (phaseIs(game, 'captain') && row.bot && now >= (botDueAt(game, row) ?? Infinity)) {
          play(game, id, { type: 'captain', target: best }, now);
        }
      }
      if (phaseIs(game, 'captain') && now >= (game.dueAt ?? Infinity)) {
        settleCaptains(game, game.dueAt ?? now);
      }
    } else if (game.phase === 'garden') {
      const garden = required(game.garden, 'garden');
      if (garden.phase === 'finished') {
        if (now >= (game.dueAt ?? Infinity)) openVote(game, 8, game.dueAt ?? now);
      } else {
        const before = garden.turn;
        const step = gardenEngine.advance(garden, now);
        game.garden = step.state;
        game.gardenWake = step.deadline;
        syncGarden(game, now, before);
      }
    } else if (game.phase === 'token') {
      const lead = seatOf(game, game.ladder?.[0]);
      const zone = zones(game);
      const jail = (game.ladder ?? []).filter((id) => zone[id] === 'jail');
      if (lead.bot ? now >= (botDueAt(game, lead) ?? Infinity) : now >= (game.dueAt ?? Infinity)) {
        play(
          game,
          lead.id,
          { type: 'token', target: lead.bot && jail.length ? pick(game.rng, jail) : null },
          now,
        );
      }
    } else if (game.child) {
      const child = game.child;
      const mark = childMark(child);
      const step = CHILD_ENGINES[child.kind].advance(child.state, now);
      child.state = step.state;
      child.wake = step.deadline;
      syncChild(game, mark, now);
    }
    if (turn === game.turn) break;
  }
}

function leaveMatch(game: EitherState, index: number, now: Millis): void {
  const player = game.players[index];
  if (!player || player.left || game.phase === 'finished') return;
  player.left = true;
  game.gone.unshift(player.id);
  if (alive(game).length < 2) {
    settleMatch(game, now);
    return;
  }
  if (game.phase === 'vote') {
    if (!waiting(game).length) settleVote(game, now);
  } else if (game.phase === 'cubes') {
    if (cubeLeft(game).length <= 1) endCubes(game, now);
  } else if (game.phase === 'captain') {
    if (!captainVoters(game).length) settleCaptains(game, now);
  } else if (game.phase === 'garden') {
    const garden = required(game.garden, 'garden');
    const local = (game.gardenMembers ?? []).indexOf(index);
    if (local === -1) return;
    const before = garden.turn;
    const step = gardenEngine.leave(garden, local, now);
    game.garden = step.state;
    game.gardenWake = step.deadline;
    syncGarden(game, now, before);
  } else if (game.phase === 'token') {
    const lead = game.ladder?.[0];
    game.ladder = (game.ladder ?? []).filter((other) => other !== player.id);
    const zone = zones(game);
    if (player.id === lead || !game.ladder.some((other) => zone[other] === 'jail')) {
      settleMatch(game, now);
    }
  } else if (game.child) {
    const child = game.child;
    const local = child.members.indexOf(index);
    if (local === -1) return;
    const mark = childMark(child);
    const step = CHILD_ENGINES[child.kind].leave(child.state, local, now);
    child.state = step.state;
    child.wake = step.deadline;
    syncChild(game, mark, now);
  }
}

// ---- views ----

const CARD_HELP: Readonly<Record<number, string>> = {
  0: '선택 10번과 미니게임 4개를 차례로 진행해요. 선택지와 미니게임 규칙은 차례가 올 때 공개되고, 승점이 바뀔 때마다 모두의 누적 승점이 공개돼요.',
  1: '네모 세기: 문제 판에서 숫자 합이 타깃 넘버가 되는 네모의 개수를 세고, 버저를 누른 뒤 10초 안에 답해요. 틀리면 그 문제에서 우리 팀은 다시 답할 수 없어요. 두 번 맞히면 승리 팀이 되어 빠지고, 승리 팀이 전체의 절반이 되면 끝나요. 문제마다 5분.',
  4: '잔디 깔기: 114칸 공원에 3·4·6·7·9·11·13번 잔디 타일 중 하나를 놓아요. 승점이 낮은 사람부터 타일을 공개로 고르고, 번호가 작은 타일부터 놓아요. 놓으면 타일 번호만큼 승점을 얻고, 못 놓으면 0점이에요. 동점과 같은 번호는 우선권 순위가 앞서요.',
  8: '기억 포커부터는 승점이 아니라 순위만으로 탈락이 정해져요.',
};

/** The Memory Poker rule, with the card count and seconds of the room's step (GAMES-10). */
export function pokerHelp(difficulty: string | undefined): string {
  const { cards, observe } = levelValues('memory-hands', difficulty ?? 'normal');
  return `기억 포커: ${String(cards)}장을 ${String(observe)}초 동안 본 뒤 공유 카드 3장과 합쳐 가장 높은 족보가 되는 두 장의 자리를 골라요. 맨 아래 두 순위가 탈락 후보로 연승 게임을 하고, 이기면 한 단계씩 올라가요. 새로 맨 아래 두 순위가 된 사람이 다음 도전자가 돼요.`;
}

const PHASE_LABELS: Readonly<Partial<Record<EitherPhase, string>>> = {
  rectangles: '미니게임 2 · ',
  duel: '선택 3-3 추가 대결 · ',
  poker: '미니게임 4 · ',
};

function leaderboardOf(
  game: EitherState,
  id: string | null,
  final: boolean,
  zone: Record<string, Zone>,
): Board {
  const child = game.child;
  const order =
    game.ladder ??
    (game.phase === 'poker' && child
      ? (childState(child).ladder ?? []).map((local) => parentId(child.members, local))
      : standings(game).map((row) => row.id));
  const leaderboard = board(
    game.ladder || game.phase === 'poker' ? '순위' : '승점 현황',
    4,
    [...order, ...game.gone].map((rowId, index) => {
      const row = seatOf(game, rowId);
      const squad = squadOf(game, rowId);
      const place = zone[rowId];
      const won = game.awards[rowId] ?? 0;
      return cell(
        `${String(index + 1)}위 ${row.name}`,
        [
          row.left ? '나감' : `${String(row.points)}점`,
          game.rank.includes(rowId) && `우선권 ${String(game.rank.indexOf(rowId) + 1)}`,
          won > 0 && `피스 +${String(won)}`,
          squad && !final && squad.label + (squad.captain === rowId ? ' 대표' : ''),
          place && ZONE_NAMES[place],
          game.phase === 'vote' &&
            !row.left &&
            choiceOf(row, game.ballot) !== undefined &&
            '선택 완료',
        ]
          .filter(Boolean)
          .join(' · '),
        rowId === id ? 'mint' : 'gold',
      );
    }),
  );
  if (game.phase === 'vote') Object.assign(leaderboard, { keep: true, style: 'standings' });
  return leaderboard;
}

interface Group {
  label: string;
  controls: Control[];
}

function voteView(
  game: EitherState,
  id: string | null,
  player: EitherSeat | undefined,
  result: EitherView,
): void {
  const groups = result.groups as Group[];
  const ballot = player ? ballotFor(game, game.ballot, player) : null;
  const anyone = ballot ?? ballotFor(game, game.ballot, voters(game)[0] ?? alive(game)[0]);
  result.title =
    '양자택일 · ' + (ballot ?? (game.ballot === 2 ? null : anyone) ?? { title: '선택 3' }).title;
  const chosen = player ? choiceOf(player, game.ballot) : undefined;
  if (ballot && chosen === undefined && id !== null) {
    const pledges: (number | undefined)[] =
      game.ballot === 8 && quota(game).out ? range(pledgeCap(game, id) + 1) : [undefined];
    groups.push({
      label: '단말기 · 다른 사람에게 보이지 않아요',
      controls: [
        ...pledges.map((pieces) =>
          control(
            ballot.choices[0] + (pieces === undefined ? '' : ` · 피스 ${String(pieces)}개 내기`),
            { type: 'vote', choice: 0, ...(pieces !== undefined && { pieces }) },
            ballot.details[0],
            'gold',
          ),
        ),
        control(ballot.choices[1], { type: 'vote', choice: 1 }, ballot.details[1], 'mint'),
      ],
    });
  }
  result.help = [
    game.ballot === 9 ? pokerHelp(game.difficulty) : CARD_HELP[game.ballot],
    ballot?.extra,
    !player
      ? '관전 중이에요.'
      : !ballot
        ? (game.ballot === 2 ? (THIRD_WAIT[game.third ?? 0] ?? '') + ' ' : '') +
          '결과를 기다려 주세요.'
        : chosen !== undefined
          ? `'${ballot.choices[chosen] ?? ''}' 선택 완료. 다른 사람을 기다리고 있어요.`
          : game.ballot === 8 && id !== null
            ? `내 피스 ${String(owned(game, id))}개. 모두 고르면 결과를 공개해요.`
            : '모두 고르면 결과를 공개해요. 시간이 지나면 자동으로 정해져요.',
  ]
    .filter(Boolean)
    .join(' ');
}

function cubesView(
  game: EitherState,
  id: string | null,
  player: EitherSeat | undefined,
  result: EitherView,
): void {
  const wait = Math.ceil(((player?.cubeLock ?? 0) - game.now) / 1000);
  result.title = '양자택일 · 미니게임 1 · 큐브 세기';
  // The same turning cube pile as the Cube Count game: every seat watches one assembly from the moment the stage opened.
  result.cube = { board: game.cubes?.board, startedAt: (game.dueAt ?? 0) - CUBE_TIME };
  result.help =
    (!player
      ? '관전 중이에요. '
      : player.cube
        ? `정답! 우선권 ${String(game.rank.indexOf(id ?? '') + 1)}위예요. `
        : wait > 0
          ? `오답이에요. ${String(wait)}초 뒤에 다시 입력할 수 있어요. `
          : '돌아가는 큐브 더미를 보고 가려진 큐브까지 모두 세어 개수를 입력하세요. 틀리면 20초 동안 입력할 수 없어요. ') +
    `한 명만 남을 때까지 진행하고, 맞힌 순서가 우선권 순위가 돼요. 우선권은 뒤의 동점 상황에서 앞서요. (${String(game.rank.length)}/${String(alive(game).length)}명 정답)`;
  if (player && !player.cube && wait <= 0) {
    result.entry = {
      label: '큐브 수',
      type: 'number',
      min: 1,
      max: 250,
      action: { type: 'count' },
      field: 'value',
      submitLabel: '입력',
    };
  }
}

function view(game: EitherState, viewer: Viewer): EitherView {
  const id = viewer === 'spectator' ? null : seatId(viewer);
  const player = game.players.find((row) => row.id === id && !row.left);
  const final = game.phase === 'finished' || game.phase === 'token';
  const zone = final ? (game.zone ?? zones(game)) : {};
  // Every vote is cast against the points and the priority order already earned, so the standings stay on the table
  // while a vote is open (`keep`) and are put away with the other records at every other stage.
  const leaderboard = leaderboardOf(game, id, final, zone);
  const history = board(
    '진행 기록',
    2,
    game.events.slice(-8).map((text) => cell(text, null, 'paper')),
  );
  const groups: Group[] = [];
  const result: EitherView = {
    title: '양자택일',
    phase: game.phase,
    dueAt: game.dueAt,
    boards: [leaderboard, history],
    groups,
  };
  if (game.phase === 'vote') voteView(game, id, player, result);
  else if (game.phase === 'cubes') cubesView(game, id, player, result);
  else if (game.phase === 'captain') {
    const squad = player && id !== null ? squadOf(game, id) : undefined;
    result.title = '양자택일 · 팀 대표 뽑기';
    (result.boards as Board[]).unshift(
      board(
        '3인 팀',
        Math.min(3, game.squads.length),
        game.squads.map((team) =>
          cell(
            `${team.label} · ${team.won ? '승리' : '패배'}`,
            team.members
              .map((member) => `${seatOf(game, member).name} ${String(team.hits[member] ?? 0)}문제`)
              .join(', '),
            team.won ? 'gold' : 'paper',
          ),
        ),
      ),
    );
    result.help =
      '네모 세기에서 기여가 컸던 팀원 한 명을 대표로 뽑아요. 대표는 이어지는 선택 3에서 보상이나 벌점을 다르게 받아요. 표가 갈리면 정답을 더 많이 맞힌 사람, 그다음 우선권 순으로 정해요.';
    if (squad && id !== null && !squad.votes[id]) {
      groups.push({
        label: `${squad.label} 대표 투표`,
        controls: squad.members.map((member) =>
          control(
            seatOf(game, member).name,
            { type: 'captain', target: member },
            `정답 ${String(squad.hits[member] ?? 0)}문제`,
            member === id ? 'mint' : 'gold',
          ),
        ),
      });
    }
  } else if (game.phase === 'garden') {
    const members = game.gardenMembers ?? [];
    const local = viewer === 'spectator' ? -1 : members.indexOf(viewer);
    const garden = gardenEngine.view(
      required(game.garden, 'garden'),
      local === -1 ? 'spectator' : local,
    );
    result.garden = mapIds<GardenView>(garden, toParent(members));
    result.title = '양자택일 · 미니게임 3 · 잔디 깔기';
  } else if (game.phase === 'token') {
    const lead = game.ladder?.[0];
    result.title = '양자택일 · 연맹의 징표';
    result.help = `1위 ${seatOf(game, lead).name}이(가) 감옥동으로 갈 사람 한 명을 생활동으로 데려올 수 있어요. 그다음 선택 1의 피스를 정산해요.`;
    if (player && id === lead) {
      groups.push({
        label: '연맹의 징표',
        controls: [
          ...(game.ladder ?? [])
            .filter((member) => zone[member] === 'jail')
            .map((member) =>
              control(
                seatOf(game, member).name,
                { type: 'token', target: member },
                '생활동으로 데려오기',
                'gold',
              ),
            ),
          control('쓰지 않기', { type: 'token', target: null }, undefined, 'paper'),
        ],
      });
    }
  } else if (game.child) {
    const child = game.child;
    const local = viewer === 'spectator' ? -1 : child.members.indexOf(viewer);
    const stageView = mapIds(
      CHILD_ENGINES[child.kind].view(child.state, local === -1 ? 'spectator' : local),
      toParent(child.members),
    ) as EitherView;
    const boards = [
      ...((stageView.boards as Board[] | undefined) ?? []),
      ...(game.phase === 'poker' ? [] : [leaderboard]),
      history,
    ];
    return {
      ...stageView,
      title: '양자택일 · ' + (PHASE_LABELS[game.phase] ?? '') + String(stageView.title),
      phase: game.phase,
      boards,
    };
  } else if (game.phase === 'finished') {
    const settled = required(game.result, 'result');
    result.title = '양자택일 · 최종 결과';
    result.help =
      `생활동 ${String(settled.ranking.filter((member) => zone[member] === 'life').length)}명 · 탈락 ${String(settled.eliminated.length)}명` +
      (game.prize ? ' · 상금의 징표 획득' : '') +
      '. 선택 1의 피스까지 정산했어요.';
  }
  return result;
}

// ---- the engine contract ----

function create(
  options: EitherOptions,
  seed: number,
  seats: readonly SeatInfo[],
  now: Millis,
): EitherState {
  const base = makeGame({
    players: seats.map((seat, index) => ({ ...seat, id: seatId(index) })),
    seed,
    difficulty: options.difficulty ?? 'normal',
    botDifficulty: options.botDifficulty,
    now,
  });
  const game: EitherState = {
    rng: base.rng,
    difficulty: base.difficulty,
    botDifficulty: base.botDifficulty,
    now: base.now,
    round: base.round,
    turn: base.turn,
    players: base.players.map((row) => ({ ...row, points: 0, choices: [] })),
    phase: 'vote',
    seed,
    purses: Object.fromEntries(
      seats.map((_, index) => [seatId(index), options.pieces?.[index] ?? 0]),
    ),
    spent: {},
    ...(options.stakes && { stakes: options.stakes }),
    events: [],
    rank: [],
    awards: {},
    gone: [],
    squads: [],
    ballot: 0,
    child: null,
  };
  openVote(game, 0, now);
  return game;
}

/** When `advance` must run next: the stage deadline, a computer seat's turn, or the nested stage's own wake. */
function stepOf(game: EitherState, now: Millis): Step<EitherState> {
  game.now = now;
  if (game.phase === 'finished') return { state: game, deadline: null };
  const bots = alive(game).filter((row) => row.bot);
  const wakes = [
    game.dueAt,
    ...bots.map((row) => botDueAt(game, row)),
    ...(game.phase === 'cubes' ? bots.filter((row) => !row.cube).map((row) => row.cubeAt) : []),
    game.phase === 'garden' ? (game.gardenWake ?? undefined) : undefined,
    game.child?.wake ?? undefined,
  ];
  return { state: game, deadline: nextAfter(now, wakes) };
}

const engine: GameEngine<EitherState, EitherAction, EitherView, EitherOptions> & {
  result(state: EitherState): EitherRoomResult | null;
} = {
  id: 'branch-choice',
  version: ENGINE_VERSION,
  create: (options, seed, seats, now) => stepOf(create(options, seed, seats, now), now),
  act(state, seat: Seat, action, now) {
    const game = cloneState(state);
    const outcome = play(game, seatId(seat), action, now);
    if (outcome !== true) return { reason: outcome || UNAVAILABLE };
    return stepOf(game, now);
  },
  advance(state, now) {
    const game = cloneState(state);
    advanceMatch(game, now);
    return stepOf(game, now);
  },
  leave(state, seat, now) {
    const game = cloneState(state);
    leaveMatch(game, seat, now);
    return stepOf(game, now);
  },
  view,
  /** The room's result by seat index: scores and messages as the legacy result, pieces won and spent. */
  result(state) {
    const { result } = state;
    const room = resultBySeat(result, state.players.length);
    if (!result || !room) return null;
    return {
      ...room,
      pieces: state.players.map((row) => result.pieces[row.id] ?? 0),
      spent: state.players.map((row) => state.spent[row.id] ?? 0),
    };
  },
};

export default engine;
