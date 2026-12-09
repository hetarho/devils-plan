// The pure decisions of the match renderer, ported from the legacy match-view.js: how a place is read, which
// pieces moved between two drawings and which board is only consulted.

import type { MatchView } from '@archive/contracts';
import type { SeatModel } from './match-art.ts';

/** A move or a drag handle as the server sends it; the game reads the rest of its fields. */
export interface Payload {
  type?: string;
  [key: string]: unknown;
}

/** One place on a board or one control in a group, with every field a match may send. */
export interface Model {
  text?: string | number | null;
  label?: string;
  detail?: string | null;
  caption?: string;
  tone?: string;
  role?: string;
  appearance?: string;
  ariaLabel?: string;
  symbol?: string;
  image?: string;
  sprite?: number;
  imageTurn?: number;
  badge?: number | string;
  disabled?: boolean;
  home?: string;
  shape?: readonly (readonly [number, number])[];
  diagram?: readonly number[];
  seat?: SeatModel;
  cards?: readonly ({ face?: unknown; drawn?: boolean } | null)[];
  sold?: string | number;
  lead?: unknown;
  action?: Payload;
  drag?: Payload;
  drop?: Payload;
  dropFrom?: readonly unknown[];
}

/** A board of cells or a group of controls. */
export interface Surface {
  label?: string;
  style?: string;
  role?: string;
  scene?: string;
  keep?: boolean;
  compact?: boolean;
  columns?: number;
  cells?: readonly (Model | null)[];
  controls?: readonly Model[];
}

/** The view as the renderer reads it: the contract's fields plus the ones a match adds. */
export type View = MatchView & {
  cube?: unknown;
  outcome?: unknown;
};

/** A class-name-safe token, or empty. */
export const token = (value: unknown) =>
  typeof value === 'string' && /^[a-z][a-z0-9-]+$/.test(value) ? value : '';
export const words = (value: unknown) =>
  Array.isArray(value) ? value.join(' ') : typeof value === 'string' ? value : undefined;
export const onJanggiTable = (style: string | undefined) =>
  style === 'janggi-board' || style === 'janggi-seats';
/** The name a surface label opens with, without the counts and notes that change from turn to turn. */
export const stem = (label: string) => (label.split(' · ')[0] ?? '').replace(/\d+/g, '');

/** What stands in a place apart from its small print: the piece itself, with and without its colour. */
export interface Look {
  sign: string;
  tone: string;
  face: string;
  bare: string;
}

export function looks(model: Model, tone: string): Look {
  const face = [
    String(model.text ?? model.label ?? ''),
    model.image,
    model.sprite,
    model.shape,
    model.symbol,
    model.diagram,
  ];
  const empty =
    !String(model.text ?? model.label ?? '').length &&
    !model.image &&
    !model.shape?.length &&
    !model.symbol;
  return {
    sign: JSON.stringify([...face, tone, model.detail]),
    tone,
    face: empty ? '' : JSON.stringify([...face, tone]),
    bare: empty ? '' : JSON.stringify(face),
  };
}

/**
 * Pieces that left one place and turned up in another between two drawings, as new place → old place.
 * A piece that only changed colour where it stands has not moved.
 */
export function relocated(
  before: ReadonlyMap<string, Look>,
  after: ReadonlyMap<string, Look>,
): Map<string, string> {
  const moves = new Map<string, string>();
  const taken = new Set<string>();
  const left = [...before].filter(([key, old]) => old.bare && after.get(key)?.bare !== old.bare);
  const came = [...after].filter(([key, now]) => now.bare && before.get(key)?.bare !== now.bare);
  for (const look of ['face', 'bare'] as const) {
    const gone = new Map<string, string[]>();
    for (const [key, old] of left)
      if (!taken.has(key)) gone.set(old[look], [...(gone.get(old[look]) ?? []), key]);
    for (const [key, now] of came) {
      const from = !moves.has(key) && gone.get(now[look])?.shift();
      if (!from) continue;
      moves.set(key, from);
      taken.add(from);
    }
  }
  // When far more appeared and vanished than moved, the table was laid out anew and the look-alikes are a coincidence.
  if (left.length + came.length - moves.size * 2 > Math.max(6, moves.size * 2)) moves.clear();
  // A place that shows something else right after is a number ticking over, unless that something moved in too.
  for (let settled = false; !settled;) {
    settled = true;
    for (const [key, from] of moves) {
      if (!after.get(from)?.face || moves.has(from)) continue;
      moves.delete(key);
      settled = false;
    }
  }
  return moves;
}

// A board that only reports standings, order or a record of what happened is information to consult, not a place to
// play. A match can say so itself with `role`; otherwise the board's style and name decide. A board marked `keep` is
// required reading for the decision in front of me; only an explicit `role: "info"` still files it as a record.
export const matchScoreText = /(?:^|·\s*)[-−–]?\d+점(?:\s*·|$)/;
export const squareStyles = new Set(['mosaic', 'chess', 'fence', 'scene', 'paper']);
export const recordName = /기록|순위|순서|현황|점수|참가자|참가석|사다리|규칙|생존 확정|^지난 /;
export function informative(board: Surface): boolean {
  if ((board.cells ?? []).some((cell) => Boolean(cell?.action ?? cell?.drag ?? cell?.drop)))
    return false;
  if (board.role) return board.role === 'info';
  if (board.keep === true) return false;
  return board.style === 'score-board' || recordName.test(board.label ?? '');
}

/** Whether a drop target takes this drag. */
/**
 * The phase heading of 외로운 숫자 for one viewer. The step is theirs only while the view offers it: a seat that
 * has made it, a seat that is out and anyone watching read that the table waits (DESIGN-7).
 */
export function loneNumberHeading(phase: unknown, groups: readonly Surface[]): string | undefined {
  const offered = (style: string) =>
    groups.some((group) => group.style === style && group.controls?.length);
  if (phase === 'out')
    return offered('lone-number-hand') ? '카드 두 장 내기' : '모두 낼 때까지 기다리는 중';
  if (phase === 'keep')
    return offered('lone-number-keep') ? '한 장 남기기' : '모두 남길 때까지 기다리는 중';
  if (phase === 'result') return '남긴 카드 공개';
  return undefined;
}

/** 하나와 스물's betting cap: shown only while a bet can be made. Outside betting its text only keeps the place,
 *  so the facts beside it never move. */
export const hiLoCap = (phase: unknown, cap: number) =>
  phase === 'bet'
    ? { shown: true, text: '베팅 한도 ' + String(cap) + '칩' }
    : { shown: false, text: '베팅 한도 —' };

/** How my cards are laid out in the equation step: all in one row, or half of them in each of two even rows. */
export const hiLoHandColumns = (cards: number) => ({ one: cards, two: Math.ceil(cards / 2) });

/**
 * What the reveal says of a pot no seat won: carried while a round follows; otherwise the one seat left with chips
 * takes it, or no one does (GAMES-26). Null when every chip of the pot was won.
 */
export function hiLoLeftover(
  last: { carried: number; final?: boolean; heir?: string | null },
  nameOf: (id: string) => string | undefined,
): { name?: string; text: string } | null {
  if (!last.carried) return null;
  const chips = String(last.carried) + '칩';
  if (!last.final) return { text: '이월 판돈 ' + chips };
  const name = last.heir ? nameOf(last.heir) : undefined;
  return name
    ? { name, text: '남은 판돈 ' + chips }
    : { text: '남은 판돈 ' + chips + ' 주인 없음' };
}

export const accepts = (model: Model | undefined, payload: Payload) =>
  Boolean(model?.drop && (!model.dropFrom || model.dropFrom.includes(payload.from ?? null)));

/** A board's column count, held within the legacy 1–30. */
export const columnsOf = (columns: unknown) =>
  Number.isInteger(columns) ? Math.max(1, Math.min(30, columns as number)) : 1;
