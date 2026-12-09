import type { RoomView } from '@archive/contracts';

// What Gradation's screen decides from the table a seat is sent, as plain data (T322, DESIGN-17, DESIGN-7): which
// picture each cup takes, what the stand shows, what the dock offers in each phase and the accessible names. The room
// view checks the payload at the socket (packages/contracts/src/games/gradation.ts, T320); this is the shape the
// screen reads. The boards stay in the view for the generic renderer's sake; this never parses their Korean text.

/** The four cup shades, darkest first; a cup's shade is its distance from the nearer end of the row. */
export const SHADES = ['먹빛', '짙은 회색', '밝은 회색', '백색'] as const;
/** The shade names as the atlas frames spell them (T321): 0 ink, 1 dark, 2 light, 3 white. */
export const SHADE_KEYS = ['ink', 'dark', 'light', 'white'] as const;
export const CUPS = 7;
export const VALUES = 10;

export type GradationPhase = 'set-cups' | 'play-cup' | 'reveal-cups' | 'finished';

export interface GradationTable {
  phase: GradationPhase;
  duel: number;
  round: number;
  rounds: number;
  limit: number;
  goal: number;
  leading: string | null;
  actor: string | null;
  pair: { id: string; name: string; captures: number; locked: boolean; left: number[] }[];
  seats: {
    id: string;
    name: string;
    points: number;
    streak: number;
    left: boolean;
    waiting: number | null;
  }[];
  mine: {
    tray: number[];
    used: number[];
    total: number;
    locked: boolean;
    cubes: { value: number; left: number; add: boolean }[];
  } | null;
  stand: { id: string; cup: number; value: number | null }[];
  samples: { cups: { id: string; cup: number; value: number }[]; winner: string | null }[];
  log: { names: string[]; totals: number[]; winner: string | null }[];
}

/** The match view of the game: the contract's turn key and phase around the picture table. */
export interface GradationView {
  title: string;
  phase: GradationPhase;
  turn: string;
  dueAt?: number;
  help?: string;
  table: GradationTable;
}

/** What a seat sends: exactly the payloads the generic renderer sent from the boards and controls. */
export type GradationAction =
  | { type: 'add'; value: number; place: number }
  | { type: 'remove'; index: number }
  | { type: 'lock' }
  | { type: 'cup'; index: number; slot: 'table' };

/** The game's table as the room view carries it, or undefined when the view holds another game's. */
export function gradationOf(view: RoomView): GradationView | undefined {
  const match = view.match;
  const table = match?.table as GradationTable | undefined;
  if (!match || !table || !Array.isArray(table.pair) || !Array.isArray(table.stand))
    return undefined;
  return match as unknown as GradationView;
}

/**
 * My seat at the table: the engine names its seats by their place, not by the room's player IDs, and a name is unique
 * in a room, so the seat that carries my name is mine. A viewer without a seat gets an empty ID.
 */
export function seatOf(view: RoomView, game: GradationView): string {
  const me = view.players.find((player) => player.id === view.selfId);
  return (me && game.table.seats.find((seat) => seat.name === me.name)?.id) ?? '';
}

export const shadeOf = (cup: number): number => Math.min(cup, CUPS - 1 - cup);
export const shadeName = (cup: number): string => SHADES[shadeOf(cup)] ?? '';

/** Frames of gradation-atlas.webp (T321). */
export const FRAME = Object.freeze({ place: 12, cube: 13, cubeSpent: 14, stand: 15 });
/** Frames of gradation-table-atlas.webp (T321). */
export const TABLE_FRAME = Object.freeze({
  screen: 0,
  rail: 1,
  plate: 2,
  plateLit: 3,
  plateDim: 4,
  lead: 5,
  streak: 6,
  streakLit: 7,
  queue: 8,
  plaque: 9,
  pip: 10,
  pipLit: 11,
  track: 12,
  roundPip: 13,
  roundPipLit: 14,
  ribbon: 15,
});

export type CupState = 'down' | 'up' | 'used' | 'place';
const STATE_STEP: Record<Exclude<CupState, 'place'>, number> = { down: 0, up: 1, used: 2 };

/** The atlas frame of a cup: three per shade (down, up, used), then the empty place. */
export function cupFrame(cup: number, state: CupState): number {
  return state === 'place' ? FRAME.place : shadeOf(cup) * 3 + STATE_STEP[state];
}

/** What a press on a cup does: take its cube out, take a cube in, or pick it up to play. */
export type CupMove = 'remove' | 'drop' | 'play' | null;

export interface CupModel {
  index: number;
  shade: number;
  state: CupState;
  /** The cube the viewer may see in it; null when hidden or empty. */
  value: number | null;
  frame: number;
  label: string;
  move: CupMove;
}

function cup(index: number, state: CupState, value: number | null, move: CupMove): CupModel {
  const shade = SHADES[shadeOf(index)] ?? '';
  const label =
    state === 'place'
      ? `빈 컵 · ${shade}`
      : state === 'used'
        ? `비움 · ${shade}`
        : value === null
          ? `가린 컵 · ${shade}`
          : `${String(value)} · ${shade}`;
  return { index, shade: shadeOf(index), state, value, frame: cupFrame(index, state), label, move };
}

/** Whether I am arranging my cups right now. */
export const arranging = (table: GradationTable): boolean =>
  table.phase === 'set-cups' && table.mine !== null && !table.mine.locked;

/** Whether I am the seat that shows a cup now. */
export const myPlay = (table: GradationTable, selfId: string): boolean =>
  table.phase === 'play-cup' && selfId !== '' && table.actor === selfId && table.mine !== null;

/** The cups a seat has shown in this duel, from the past rounds and the stand. */
export function usedOf(table: GradationTable, id: string): Set<number> {
  const used = new Set<number>();
  for (const sample of table.samples)
    for (const shown of sample.cups) if (shown.id === id) used.add(shown.cup);
  for (const shown of table.stand) if (shown.id === id) used.add(shown.cup);
  return used;
}

/** My own seven cups: I see every cube I hid; while arranging the empty ones are places for a cube. */
export function myCups(table: GradationTable, selfId: string): CupModel[] {
  const mine = table.mine;
  if (!mine) return [];
  const arrange = arranging(table);
  const play = myPlay(table, selfId);
  return Array.from({ length: CUPS }, (_, index) => {
    const value = mine.tray[index];
    if (value === undefined) return cup(index, 'place', null, arrange ? 'drop' : null);
    if (table.phase !== 'set-cups' && mine.used.includes(index))
      return cup(index, 'used', null, null);
    return cup(index, 'up', value, arrange ? 'remove' : play ? 'play' : null);
  });
}

/** A rival's seven cups, or every duel seat's for a viewer outside the duel: face down, the shown ones used. */
export function hiddenCups(table: GradationTable, id: string): CupModel[] {
  const used = table.phase === 'set-cups' ? new Set<number>() : usedOf(table, id);
  return Array.from({ length: CUPS }, (_, index) =>
    cup(index, used.has(index) ? 'used' : 'down', null, null),
  );
}

export interface StandCup {
  id: string;
  name: string;
  cup: number;
  shade: string;
  value: number | null;
  frame: number;
  /** Who took the round, once both cups are lifted. */
  won: boolean;
}

/** The cups on the stand: a rival's only by its shade until the reveal lifts both. */
export function standOf(table: GradationTable): StandCup[] {
  const reveal = table.phase === 'reveal-cups' || table.phase === 'finished';
  const last = reveal ? table.samples.at(-1) : undefined;
  return table.stand.map((shown) => ({
    id: shown.id,
    name: nameOf(table, shown.id),
    cup: shown.cup,
    shade: shadeName(shown.cup),
    value: shown.value,
    frame: cupFrame(shown.cup, shown.value === null ? 'down' : 'up'),
    won: last?.winner === shown.id,
  }));
}

/** Whether the stand offers a place to set my cup. */
export const standOpen = (table: GradationTable, selfId: string): boolean =>
  myPlay(table, selfId) && table.stand.length < 2;

export const nameOf = (table: GradationTable, id: string | null): string =>
  (id &&
    (table.seats.find((seat) => seat.id === id)?.name ??
      table.pair.find((p) => p.id === id)?.name)) ??
  '';

/** The round the counter shows: the one being played, or the one just revealed. */
export function roundNumber(table: GradationTable): number {
  if (table.phase === 'play-cup') return Math.min(table.rounds, table.round + 1);
  return table.round;
}

/** The counter line; the arrangement comes before the first round. */
export function roundLabel(table: GradationTable): string {
  if (table.phase === 'set-cups') return '큐브 배열';
  return `${String(roundNumber(table))}/${String(table.rounds)} 라운드`;
}

/** The pips of the round track: won by which seat, the one in play, or still to come. */
export function roundPips(
  table: GradationTable,
): { state: 'won' | 'draw' | 'now' | 'next'; winner: string | null }[] {
  return Array.from({ length: table.rounds }, (_, index) => {
    const sample = table.samples[index];
    if (sample) return { state: sample.winner ? 'won' : 'draw', winner: sample.winner };
    return {
      state: table.phase === 'play-cup' && index === table.round ? 'now' : 'next',
      winner: null,
    };
  });
}

/** The result of the round just revealed, kept on the table until the next cup is played. */
export function lastRound(table: GradationTable): string | null {
  const last = table.samples.at(-1);
  if (!last || table.phase === 'set-cups' || (table.stand.length > 0 && table.phase === 'play-cup'))
    return null;
  return last.winner
    ? `${String(table.samples.length)}라운드 ${nameOf(table, last.winner)} 승`
    : `${String(table.samples.length)}라운드 비김`;
}

/** Which duel seat sits nearest me: my own seat, or the first one for a viewer outside the duel. */
export function facing(table: GradationTable, selfId: string) {
  const near = table.pair.find((seat) => seat.id === selfId) ?? table.pair[0];
  const far = table.pair.find((seat) => seat !== near);
  return { near, far };
}

export interface PlateModel {
  id: string;
  name: string;
  wins: number;
  streak: number;
  goal: number;
  /** What the plate's note line says: in the duel, the waiting place or away. */
  note: string;
  state: 'duel' | 'waiting' | 'away';
  self: boolean;
}

/** Every seat's plate: its wins, its streak against the goal and its place in the waiting order. */
export function plates(table: GradationTable, selfId: string): PlateModel[] {
  const inDuel = new Set(table.pair.map((seat) => seat.id));
  return table.seats.map((seat) => ({
    id: seat.id,
    name: seat.name,
    wins: seat.points,
    streak: seat.streak,
    goal: table.goal,
    note: seat.left
      ? '자리 비움'
      : inDuel.has(seat.id)
        ? '대결 중'
        : seat.waiting === null
          ? '대기'
          : `대기 ${String(seat.waiting + 1)}번`,
    state: seat.left ? 'away' : inDuel.has(seat.id) ? 'duel' : 'waiting',
    self: seat.id === selfId,
  }));
}

/** What my dock offers: the cubes and the close button, a wait, the play prompt, or a line for the viewer. */
export type Dock =
  | { kind: 'cubes'; canLock: boolean; total: number; limit: number }
  | { kind: 'wait'; text: string }
  | { kind: 'play'; text: string }
  | { kind: 'watch'; text: string };

export function dockOf(table: GradationTable, selfId: string): Dock {
  const mine = table.mine;
  if (table.phase === 'finished') return { kind: 'watch', text: '그라데이션 결과' };
  if (table.phase === 'set-cups') {
    if (!mine) return { kind: 'watch', text: '대결하는 두 사람이 큐브를 배열하고 있어요' };
    if (!mine.locked)
      return {
        kind: 'cubes',
        canLock: mine.tray.length === CUPS,
        total: mine.total,
        limit: table.limit,
      };
    return { kind: 'wait', text: '배열 완료 · 상대의 배열을 기다려요' };
  }
  if (table.phase === 'reveal-cups') return { kind: 'watch', text: '두 컵을 들어 판정해요' };
  if (myPlay(table, selfId))
    return {
      kind: 'play',
      text:
        table.stand.length === 0
          ? '선 · 쓰지 않은 컵 하나를 받침에 놓아요'
          : '상대 컵의 색을 보고 내 컵 하나를 받침에 놓아요',
    };
  return { kind: 'watch', text: `${nameOf(table, table.actor)} 님이 컵을 고르고 있어요` };
}

/** A cube button's accessible name: its number and the copies left. */
export const cubeLabel = (cube: { value: number; left: number }): string =>
  `${String(cube.value)} · 남은 ${String(cube.left)}개`;

/** The shades a duel seat has left, as the screen lists them under its cups. */
export const shadesLeft = (left: readonly number[]): { shade: string; count: number }[] =>
  SHADES.map((shade, index) => ({ shade, count: left[index] ?? 0 }));

/** What happened on the table between two views, for the motion and effects of T323 (DESIGN-17). */
export type GradationEvent =
  /** A cube of mine dropped into the cup at `cup`; only my own arrangement is ever seen. */
  | { kind: 'cube-in'; id: string; cup: number; value: number }
  | { kind: 'cube-out'; id: string; cup: number; value: number }
  | { kind: 'screen-closed'; id: string }
  /** A cup slid onto the stand; the rival's carries no number. */
  | { kind: 'cup-played'; id: string; cup: number }
  /** Both cups lift: the round just played. */
  | { kind: 'reveal'; round: number }
  | { kind: 'round-won'; id: string; cup: number; round: number }
  | { kind: 'round-drawn'; round: number }
  | { kind: 'duel-won'; id: string; name: string }
  | { kind: 'duel-drawn' }
  | { kind: 'match-won'; id: string; name: string; streak: number };

/** The round a stand belongs to: a revealed stand is the round the table has already counted. */
const standRound = (table: GradationTable): number =>
  table.stand.length === 0 ? -1 : table.phase === 'play-cup' ? table.round : table.round - 1;

/** The first place two sorted cube rows differ: the cup a cube came into or left. */
function changedAt(shorter: readonly number[], longer: readonly number[]): number {
  const at = longer.findIndex((value, index) => shorter[index] !== value);
  return at < 0 ? longer.length - 1 : at;
}

/**
 * The events between two successive tables, in the order they happened. The first view (no previous table), a
 * rejoin that skipped more than one step, a rematch and a table that went backwards yield none, so a reload replays
 * nothing. A rival's cube moves are never in the table, only that its screen closed.
 */
export function gradationEvents(
  previous: GradationTable | null | undefined,
  next: GradationTable,
  selfId: string,
): GradationEvent[] {
  if (!previous || previous.phase === 'finished') return [];
  if (next.duel < previous.duel || next.duel > previous.duel + 1) return [];
  if (next.log.length < previous.log.length || next.log.length > previous.log.length + 1) return [];
  const events: GradationEvent[] = [];
  const sameDuel = next.duel === previous.duel;

  if (sameDuel && previous.phase === 'set-cups') {
    const before = previous.mine?.tray ?? [];
    const after = next.mine?.tray ?? [];
    if (selfId && next.mine && Math.abs(after.length - before.length) === 1) {
      if (after.length > before.length) {
        const cup = changedAt(before, after);
        events.push({ kind: 'cube-in', id: selfId, cup, value: after[cup] ?? 0 });
      } else {
        const cup = changedAt(after, before);
        events.push({ kind: 'cube-out', id: selfId, cup, value: before[cup] ?? 0 });
      }
    }
    for (const seat of previous.pair) {
      const now = next.pair.find((other) => other.id === seat.id);
      if (!seat.locked && (now?.locked || next.phase !== 'set-cups'))
        events.push({ kind: 'screen-closed', id: seat.id });
    }
  }

  if (sameDuel && next.phase !== 'set-cups') {
    const seen =
      previous.phase !== 'set-cups' && standRound(previous) === standRound(next)
        ? new Set(previous.stand.map((shown) => shown.id))
        : new Set<string>();
    for (const shown of next.stand)
      if (!seen.has(shown.id)) events.push({ kind: 'cup-played', id: shown.id, cup: shown.cup });
  }

  if (sameDuel && next.samples.length === previous.samples.length + 1) {
    const round = next.samples.length;
    const sample = next.samples[round - 1];
    events.push({ kind: 'reveal', round });
    const win = sample?.winner
      ? sample.cups.find((shown) => shown.id === sample.winner)
      : undefined;
    if (sample?.winner && win)
      events.push({ kind: 'round-won', id: sample.winner, cup: win.cup, round });
    else events.push({ kind: 'round-drawn', round });
  }

  if (next.log.length === previous.log.length + 1) {
    const duel = next.log[next.log.length - 1];
    const seat = next.seats.find((entry) => entry.name === duel?.winner);
    if (duel?.winner && seat) events.push({ kind: 'duel-won', id: seat.id, name: duel.winner });
    else events.push({ kind: 'duel-drawn' });
    if (next.phase === 'finished' && duel?.winner && seat)
      events.push({ kind: 'match-won', id: seat.id, name: duel.winner, streak: seat.streak });
  }
  return events;
}

/** How the duel sits on the table (T328): stacked, or the two screens left and right of the stand on a short, wide stage. */
export type GradationLayout = 'portrait' | 'landscape';

/**
 * The fit of the table to its stage (T328, DESIGN-7). The px that do not scale with the cup (paddings, gaps, the round
 * track) match gradation.css; the measured fit in the component corrects whatever they miss.
 */
export const FIT = Object.freeze({
  /** A stage at least this much wider than tall and at most this tall lays the duel out sideways. */
  wideAspect: 1.5,
  shortHeight: 520,
  /** The smallest cup each layout draws: a press area of 44px on a phone held upright, 36px held sideways. */
  minCup: { portrait: 44, landscape: 36 } as Record<GradationLayout, number>,
  /** The largest cup and the largest stand cup or cube. */
  maxCup: 88,
  maxBig: 110,
  /** Fixed px across: the root's side padding, a screen's side padding with its six cup gaps, the dock's cube gaps. */
  rootPad: 16,
  screenRow: 8 + 6 * 3,
  cubeGap: 4,
  /** The stand holds two cups, each column 1.25 stand cups wide, beside the round track in portrait. */
  standColumn: 1.25,
  track: 96,
  duelGap: 12,
  /** A stacked table is about ten cups tall (two screens, the stand, my dock and the fixed rows), so a cup never
   * takes more than a tenth of the stage's height; the stand cups and cubes at most a quarter more than a cup. */
  stackCups: 10,
  bigOverCup: 1.25,
});

/** The layout for a stage of `width` × `height` px. */
export function gradationLayout(width: number, height: number): GradationLayout {
  return width >= height * FIT.wideAspect && height <= FIT.shortHeight ? 'landscape' : 'portrait';
}

/**
 * The largest sizes the stage's width (and, stacked, its height) allows: `cup` for the seven cups of a screen, `big` for the stand cups and my
 * cubes. Portrait stacks the screens and docks the cubes in two rows of five; landscape puts both screens and the
 * stand in one row and the ten cubes in one row under them.
 */
export function widthCaps(
  width: number,
  layout: GradationLayout,
  height = Infinity,
): { cup: number; big: number } {
  const room = width - FIT.rootPad;
  const stand = 2 * FIT.standColumn;
  if (layout === 'landscape') {
    const cup = (room - 2 * FIT.screenRow - 2 * FIT.duelGap - 8) / (14 + stand);
    const cubes = (room - 9 * FIT.cubeGap) / 10;
    const size = Math.floor(Math.min(cup, cubes, FIT.maxCup));
    return { cup: size, big: size };
  }
  const cup = Math.floor(Math.min((room - FIT.screenRow) / 7, height / FIT.stackCups, FIT.maxCup));
  const big = Math.floor(
    Math.min(
      cup * FIT.bigOverCup,
      (room - 4 * FIT.cubeGap) / 5,
      (room - 2 * FIT.track - 8) / stand,
      FIT.maxBig,
    ),
  );
  return { cup, big: Math.max(cup, big) };
}

/** The largest whole size from `low` to `high` that `fits`, which holds up to some size and fails above it; `low`
 * when nothing fits. */
export function largestFit(low: number, high: number, fits: (size: number) => boolean): number {
  let lo = low;
  let hi = high;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** My ten cubes in one row when the width holds them at `big`, otherwise two rows of five. */
export const cubeColumns = (width: number, big: number): 5 | 10 =>
  10 * big + 9 * FIT.cubeGap <= width - FIT.rootPad ? 10 : 5;
