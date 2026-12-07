// The pure geometry of the cube assembly (PLAY-1, DESIGN-4): its columns, and the flat-shaded faces the
// canvas fallback draws. Columns are filled down to the base, so a board cell is its height.

/** One full turn of the assembly takes 12 seconds, at a constant rate (PLAY-6). */
export const ROTATION_MS = 12_000;

export type Board = readonly (readonly number[])[];

export interface Column {
  x: number;
  z: number;
  height: number;
}

/** The columns of a board with at least one cube, in board order. */
export function columnsOf(board: Board): Column[] {
  return board.flatMap((row, x) =>
    row.flatMap((height, z) => (height > 0 ? [{ x, z, height }] : [])),
  );
}

export interface Extent {
  centerX: number;
  centerZ: number;
  /** Half of the tallest column. */
  halfHeight: number;
  /** Distance from the turning axis to the farthest corner of the footprint. */
  radius: number;
}

/** The footprint of the assembly, centred on the turning axis. An empty board has the unit extent. */
export function extentOf(columns: readonly Column[]): Extent {
  if (columns.length === 0) return { centerX: 0, centerZ: 0, halfHeight: 0.5, radius: 1 };
  const xs = columns.map((column) => column.x);
  const zs = columns.map((column) => column.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs) + 1;
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs) + 1;
  return {
    centerX: (minX + maxX) / 2,
    centerZ: (minZ + maxZ) / 2,
    halfHeight: Math.max(...columns.map((column) => column.height)) / 2,
    radius: Math.hypot((maxX - minX) / 2, (maxZ - minZ) / 2),
  };
}

type Vec = readonly [number, number, number];

export interface Face {
  normal: Vec;
  fill: string;
  points: Vec[];
}

const FACES: readonly { normal: Vec; fill: string; points: readonly Vec[] }[] = [
  {
    normal: [0, 1, 0],
    fill: '#ded1bc',
    points: [
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
    ],
  },
  {
    normal: [1, 0, 0],
    fill: '#a59180',
    points: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
  },
  {
    normal: [-1, 0, 0],
    fill: '#8a7975',
    points: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
  },
  {
    normal: [0, 0, 1],
    fill: '#b9a797',
    points: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
  {
    normal: [0, 0, -1],
    fill: '#766663',
    points: [
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
    ],
  },
];

/** Every cube face not hidden by a neighbour, with its corners relative to the turning axis. */
export function facesOf(board: Board): { faces: Face[]; extent: Extent } {
  const columns = columnsOf(board);
  const extent = extentOf(columns);
  const faces: Face[] = [];
  for (const { x, z, height } of columns) {
    for (let y = 0; y < height; y += 1) {
      for (const { normal, fill, points } of FACES) {
        const [dx, dy, dz] = normal;
        if ((board[x + dx]?.[z + dz] ?? 0) > y + dy) continue;
        faces.push({
          normal,
          fill,
          points: points.map(([u, v, w]): Vec => [
            x + u - extent.centerX,
            y + v - extent.halfHeight,
            z + w - extent.centerZ,
          ]),
        });
      }
    }
  }
  return { faces, extent };
}

/** The turn angle after `elapsed` milliseconds: constant speed, one revolution per `ROTATION_MS`. */
export const angleAt = (elapsed: number): number => (elapsed / ROTATION_MS) * Math.PI * 2;
