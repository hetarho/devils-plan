// Nine original dissections for Symmetry Puzzle, ported from games/matches/symmetry-sets.mjs (ARCH-7).
// The four-piece sets and their outlines are this site's own (GAMES-19).

import { required } from './required.ts';

export const SET_RULES = { pieces: 4, variants: 3, pointed: 60, minWidth: 46 } as const;

export type Point = readonly [number, number];

export interface SymmetryPiece {
  outline: [number, number][];
  home: { x: number; y: number; angle: number };
}

export interface SymmetrySet {
  id: string;
  pieces: SymmetryPiece[];
}

function centroid(points: readonly Point[]): { x: number; y: number; area: number } {
  let twiceArea = 0;
  let x = 0;
  let y = 0;
  for (const [i, a] of points.entries()) {
    const b = required(points[(i + 1) % points.length], 'next point');
    const weight = a[0] * b[1] - b[0] * a[1];
    twiceArea += weight;
    x += (a[0] + b[0]) * weight;
    y += (a[1] + b[1]) * weight;
  }
  return { x: x / (3 * twiceArea), y: y / (3 * twiceArea), area: Math.abs(twiceArea) / 2 };
}

function set(id: string, polygons: readonly (readonly Point[])[]): SymmetrySet {
  const centers = polygons.map(centroid);
  const area = centers.reduce((sum, p) => sum + p.area, 0);
  const cx = centers.reduce((sum, p) => sum + p.x * p.area, 0) / area;
  const cy = centers.reduce((sum, p) => sum + p.y * p.area, 0) / area;
  return {
    id,
    pieces: polygons.map((poly, i) => {
      const center = centers[i] as { x: number; y: number };
      // Give each piece its own frame so its published outline does not expose its solved angle.
      const [a, b] = poly as [Point, Point];
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const outline = poly.map(([x, y]): [number, number] => [
        c * (x - center.x) + s * (y - center.y),
        c * (y - center.y) - s * (x - center.x),
      ]);
      return {
        outline,
        home: { x: center.x - cx, y: center.y - cy, angle: (angle * 180) / Math.PI },
      };
    }),
  };
}

// Each rim runs from one cut to the next. A cut runs from the meeting point to the rim.
// Adjacent pieces read the same cut in opposite directions, including all of its teeth.
function cut(
  id: string,
  center: Point,
  rim: readonly (readonly Point[])[],
  cuts: readonly (readonly Point[])[] = [[], [], [], []],
): SymmetrySet {
  return set(
    id,
    rim.map((edge, i) => [
      center,
      ...required(cuts[i], 'cut'),
      ...edge,
      ...required(cuts[(i + 1) % 4], 'cut')
        .slice()
        .reverse(),
    ]),
  );
}

function blue(
  id: string,
  w: number,
  h: number,
  horizontal: number,
  a: number,
  b: number,
  c: number,
  d: number,
  topInset = 0,
  bottomInset = 0,
): SymmetrySet {
  return set(id, [
    [
      [topInset, 0],
      [a, 0],
      [b, horizontal],
      [0, horizontal],
    ],
    [
      [a, 0],
      [w - topInset, 0],
      [w, horizontal],
      [b, horizontal],
    ],
    [
      [0, horizontal],
      [c, horizontal],
      [d, h],
      [bottomInset, h],
    ],
    [
      [c, horizontal],
      [w, horizontal],
      [w - bottomInset, h],
      [d, h],
    ],
  ]);
}

export const SYMMETRY_SETS: Readonly<Record<'blue' | 'red' | 'green', readonly SymmetrySet[]>> = {
  blue: [
    blue('brook', 214, 164, 82, 72, 113, 126, 85),
    blue('lake', 204, 174, 82, 126, 85, 108, 154, 41),
    blue('tide', 208, 184, 92, 92, 138, 84, 130, 46, 46),
  ],
  red: [
    cut(
      'lantern',
      [99, 87],
      [
        [
          [82, 0],
          [166, 0],
          [216, 67],
        ],
        [
          [216, 67],
          [172, 166],
          [119, 166],
        ],
        [
          [119, 166],
          [44, 166],
          [0, 67],
        ],
        [
          [0, 67],
          [50, 0],
          [82, 0],
        ],
      ],
    ),
    cut(
      'shield',
      [108, 83],
      [
        [
          [74, 0],
          [181, 0],
          [216, 53],
          [200, 101],
        ],
        [
          [200, 101],
          [179, 164],
          [108, 190],
        ],
        [
          [108, 190],
          [37, 164],
          [16, 101],
        ],
        [
          [16, 101],
          [0, 53],
          [35, 0],
          [74, 0],
        ],
      ],
    ),
    cut(
      'gem',
      [117, 78],
      [
        [
          [73, 0],
          [157, 0],
          [214, 45],
          [205, 92],
        ],
        [
          [205, 92],
          [196, 139],
          [109, 180],
        ],
        [
          [109, 180],
          [22, 139],
          [13, 92],
        ],
        [
          [13, 92],
          [4, 45],
          [61, 0],
          [73, 0],
        ],
      ],
    ),
  ],
  green: [
    cut(
      'crown',
      [112, 103],
      [
        [
          [78, 46],
          [113, 0],
          [148, 46],
          [209, 19],
          [192, 95],
        ],
        [
          [192, 95],
          [176, 157],
          [113, 182],
        ],
        [
          [113, 182],
          [50, 157],
          [34, 95],
        ],
        [
          [34, 95],
          [17, 19],
          [78, 46],
        ],
      ],
      [
        [
          [82, 76],
          [98, 66],
        ],
        [
          [154, 86],
          [143, 111],
        ],
        [
          [95, 138],
          [112, 132],
        ],
        [
          [68, 116],
          [75, 92],
        ],
      ],
    ),
    cut(
      'kite',
      [102, 91],
      [
        [
          [72, 36],
          [106, 0],
          [140, 36],
          [206, 51],
          [183, 90],
        ],
        [
          [183, 90],
          [204, 135],
          [142, 148],
          [106, 193],
        ],
        [
          [106, 193],
          [70, 148],
          [8, 135],
          [29, 90],
        ],
        [
          [29, 90],
          [6, 51],
          [72, 36],
        ],
      ],
      [
        [
          [68, 59],
          [87, 60],
        ],
        [
          [143, 68],
          [135, 96],
        ],
        [
          [99, 125],
          [123, 117],
        ],
        [
          [71, 108],
          [76, 79],
        ],
      ],
    ),
    cut(
      'thistle',
      [116, 99],
      [
        [
          [78, 45],
          [111, 0],
          [144, 45],
          [198, 29],
          [182, 77],
          [222, 94],
        ],
        [
          [222, 94],
          [173, 112],
          [184, 153],
          [131, 168],
          [111, 191],
        ],
        [
          [111, 191],
          [91, 168],
          [38, 153],
          [49, 112],
          [0, 94],
        ],
        [
          [0, 94],
          [40, 77],
          [24, 29],
          [78, 45],
        ],
      ],
      [
        [
          [82, 70],
          [99, 62],
        ],
        [
          [161, 77],
          [149, 102],
        ],
        [
          [104, 139],
          [127, 128],
        ],
        [
          [65, 115],
          [79, 90],
        ],
      ],
    ),
  ],
};
