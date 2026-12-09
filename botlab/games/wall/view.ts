// How a demo page draws a Wall Go board and turns clicks into a turn (the kit's report.ts loads this file into the
// dashboard). Two functions carry it: `path` says which clicks make up a turn, `draw` returns the board as SVG with
// the clickable targets marked `data-pick`. The page offers, after each click, only the targets that some legal turn
// continues with, and plays the turn once its path is complete.
import { CIRCLE, DONE, EDGE_A, EDGE_B, REGION, SETUP, SIZE, TOTAL, cellName, regions, territory, type Board, type Turn } from './core.ts';

const CELL = 60;
const RIM = 26;
const SPAN = SIZE * CELL;

/** Seat colours, by seat position (the page shows them beside the seat names). */
export const colors = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)'];

/** The clicks of a turn: a placement is a cell and a pawn kind; a move is a pawn, a destination, a break or none, a wall. */
export function path(_: Board, turn: Turn): string[] {
  if (turn.place !== undefined) return [`c${String(turn.place)}`, `k${String(turn.kind ?? 0)}`];
  return [`c${String(turn.from)}`, `c${String(turn.to)}`, `b${String(turn.brk ?? -1)}`, `e${String(turn.wall)}`];
}

/** The button text of a target that is not a place on the board. */
export function label(target: string): string {
  if (target === 'k0') return '네모 말 (직선으로 1~2칸)';
  if (target === 'k1') return '둥근 말 (1칸, 꺾어서 1칸 더)';
  if (target === 'b-1') return '벽을 부수지 않고 이동';
  if (target.startsWith('b')) {
    const edge = Number(target.slice(1));
    return `${cellName(EDGE_A[edge] as number)}와 ${cellName(EDGE_B[edge] as number)} 사이 벽을 부수고 이동`;
  }
  return target;
}

/** One line under the board: what is being asked, or how the board ended. `seatOf` names a board position's seat at the table. */
export function caption(board: Board, viewer: number, seatOf: (position: number) => number = (position) => position): string {
  if (board.phase === DONE && board.result) {
    const { points, order } = board.result;
    const line = points.map((value, seat) => `자리 ${String(seatOf(seat) + 1)}: ${String(value)}칸`).join(' · ');
    const won = viewer >= 0 ? (seatOf(order[0] as number) === viewer ? ' — 이겼습니다' : ' — 졌습니다') : '';
    return `끝. ${line}${won}`;
  }
  const { points } = territory(board);
  const sealed = points.some((value) => value > 0) ? ` · 확정한 칸 ${points.map((value) => String(value)).join(' : ')}` : '';
  if (board.phase === SETUP) return `말 놓기 — 자리 ${String(seatOf(board.turn) + 1)} 차례${sealed}`;
  return `자리 ${String(seatOf(board.turn) + 1)} 차례: 말 하나를 움직이고 벽 하나를 세웁니다 · 벽 ${String(board.built)}개${sealed}`;
}

const origin = (cell: number): [number, number] => [RIM + (cell % SIZE) * CELL, RIM + Math.floor(cell / SIZE) * CELL];
/** The line of an edge: the east side of its first cell, or the south side (edge ids of 49 and up). */
function edgeLine(edge: number): [number, number, number, number] {
  const [x, y] = origin(EDGE_A[edge] as number);
  return edge < TOTAL ? [x + CELL, y, x + CELL, y + CELL] : [x, y + CELL, x + CELL, y + CELL];
}

export function draw(
  board: Board,
  viewer: number,
  picking: { chosen: readonly string[]; next: readonly string[] },
  seatOf: (position: number) => number = (position) => position,
): string {
  const next = new Set(picking.next);
  const color = (position: number): string => colors[seatOf(position)] ?? (colors[0] as string);
  const parts: string[] = [];
  parts.push(`<svg viewBox="0 0 ${String(SPAN + RIM * 2)} ${String(SPAN + RIM * 2)}" role="img" aria-label="Wall Go board">`);
  // areas that are sealed for one seat (or, at the end, every area) take that seat's colour as a wash
  const owner = new Map<number, number>();
  if (board.phase !== SETUP) {
    regions(board);
    const seen = new Map<number, Set<number>>();
    board.cell.forEach((cell, index) => {
      const region = REGION[cell] as number;
      seen.set(region, (seen.get(region) ?? new Set<number>()).add(board.owner[index] as number));
    });
    for (const [region, seats] of seen) if (seats.size === 1) owner.set(region, [...seats][0] as number);
  }
  for (let cell = 0; cell < TOTAL; cell += 1) {
    const [x, y] = origin(cell);
    const seat = board.phase === SETUP ? undefined : owner.get(REGION[cell] as number);
    const wash = seat === undefined ? '' : ` style="fill:${color(seat)};fill-opacity:0.16"`;
    const pick = next.has(`c${String(cell)}`) ? ` data-pick="c${String(cell)}" tabindex="0"` : '';
    parts.push(`<rect class="cell${pick ? ' can' : ''}" x="${String(x)}" y="${String(y)}" width="${String(CELL)}" height="${String(CELL)}"${wash}${pick}><title>${cellName(cell)}</title></rect>`);
  }
  for (let line = 0; line <= SIZE; line += 1) {
    const at = RIM + line * CELL;
    parts.push(`<line class="grid" x1="${String(RIM)}" y1="${String(at)}" x2="${String(RIM + SPAN)}" y2="${String(at)}"/>`);
    parts.push(`<line class="grid" x1="${String(at)}" y1="${String(RIM)}" x2="${String(at)}" y2="${String(RIM + SPAN)}"/>`);
  }
  for (let index = 0; index < SIZE; index += 1) {
    parts.push(`<text class="rim" x="${String(RIM + index * CELL + CELL / 2)}" y="${String(RIM - 8)}" text-anchor="middle">${'abcdefg'[index] ?? ''}</text>`);
    parts.push(`<text class="rim" x="${String(RIM - 8)}" y="${String(RIM + index * CELL + CELL / 2 + 4)}" text-anchor="end">${String(index + 1)}</text>`);
  }
  parts.push(`<rect class="frame" x="${String(RIM)}" y="${String(RIM)}" width="${String(SPAN)}" height="${String(SPAN)}"/>`);
  // destinations offered now: a dot in the cell
  for (let cell = 0; cell < TOTAL; cell += 1) {
    if (!next.has(`c${String(cell)}`) || board.occupied[cell]) continue;
    const [x, y] = origin(cell);
    parts.push(`<circle class="hint" cx="${String(x + CELL / 2)}" cy="${String(y + CELL / 2)}" r="7"/>`);
  }
  for (let edge = 0; edge < board.walls.length; edge += 1) {
    const [x1, y1, x2, y2] = edgeLine(edge);
    const at = `x1="${String(x1)}" y1="${String(y1)}" x2="${String(x2)}" y2="${String(y2)}"`;
    if (board.walls[edge]) {
      const breakable = next.has(`b${String(edge)}`);
      parts.push(`<line class="wall${breakable ? ' breakable' : ''}" ${at}${breakable ? ` data-pick="b${String(edge)}" tabindex="0"` : ''}/>`);
    } else if (next.has(`e${String(edge)}`)) {
      // a wall that can be built now: a faint line to aim at, under a wider invisible one to hit
      parts.push(`<line class="build" ${at}/>`);
      parts.push(`<line class="hit" ${at} data-pick="e${String(edge)}" tabindex="0"><title>벽 ${cellName(EDGE_A[edge] as number)}|${cellName(EDGE_B[edge] as number)}</title></line>`);
    }
  }
  const chosen = picking.chosen[0] ?? '';
  board.cell.forEach((cell, index) => {
    const [x, y] = origin(cell);
    const seat = board.owner[index] as number;
    const fill = `style="fill:${color(seat)}"`;
    const picked = chosen === `c${String(cell)}` && board.phase !== SETUP ? ' picked' : '';
    const mine = seatOf(seat) === viewer ? ' mine' : '';
    parts.push(
      board.kind[index] === CIRCLE
        ? `<circle class="pawn${picked}${mine}" ${fill} cx="${String(x + CELL / 2)}" cy="${String(y + CELL / 2)}" r="17"/>`
        : `<rect class="pawn${picked}${mine}" ${fill} x="${String(x + 14)}" y="${String(y + 14)}" width="32" height="32" rx="5"/>`,
    );
  });
  parts.push('</svg>');
  return parts.join('');
}
