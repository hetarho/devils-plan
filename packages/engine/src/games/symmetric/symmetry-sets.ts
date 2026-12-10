// Original dissections for Symmetry Puzzle (GAMES-19). The nine four-piece sets are ported from
// games/matches/symmetry-sets.mjs (ARCH-7); the three-piece sets and the easier four-piece greens were added beside
// them. Every set and outline is this site's own.

import { required } from '../shared/required.ts';

/** A set has one of `pieces` piece counts; each colour and count has `variants` sets. */
export const SET_RULES = { pieces: [3, 4], variants: 3, pointed: 60, minWidth: 46 } as const;

export type SetColor = 'blue' | 'red' | 'green';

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
// There are as many cuts as rims; a set of n pieces has n of each.
function cut(
  id: string,
  center: Point,
  rim: readonly (readonly Point[])[],
  cuts: readonly (readonly Point[])[] = rim.map(() => []),
): SymmetrySet {
  return set(
    id,
    rim.map((edge, i) => [
      center,
      ...required(cuts[i], 'cut'),
      ...edge,
      ...required(cuts[(i + 1) % rim.length], 'cut')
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

/** The four-piece sets, with the jagged green. */
export const SYMMETRY_SETS: Readonly<Record<SetColor, readonly SymmetrySet[]>> = {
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

/** Three-piece sets: blue's angles pair up, red is cut from one inner point, green keeps the jagged teeth. */
export const THREE_PIECE_SETS: Readonly<Record<SetColor, readonly SymmetrySet[]>> = {
  blue: [
    set('pond', [
      [
        [30, 0],
        [70, 0],
        [110, 70],
        [0, 70],
      ],
      [
        [70, 0],
        [140, 0],
        [170, 70],
        [110, 70],
      ],
      [
        [0, 70],
        [170, 70],
        [140, 140],
        [30, 140],
      ],
    ]),
    set('bay', [
      [
        [0, 0],
        [60, 0],
        [40, 140],
        [0, 140],
      ],
      [
        [60, 0],
        [130, 0],
        [110, 140],
        [40, 140],
      ],
      [
        [130, 0],
        [180, 0],
        [180, 140],
        [110, 140],
      ],
    ]),
    set('tarn', [
      [
        [40, 0],
        [70, 0],
        [110, 150],
        [40, 150],
        [0, 75],
      ],
      [
        [70, 0],
        [140, 0],
        [180, 75],
        [172, 90],
        [94, 90],
      ],
      [
        [94, 90],
        [172, 90],
        [140, 150],
        [110, 150],
      ],
    ]),
  ],
  red: [
    cut(
      'ember',
      [88, 72],
      [
        [
          [110, 0],
          [170, 0],
          [200, 80],
          [150, 125],
        ],
        [
          [150, 125],
          [100, 170],
          [0, 80],
          [15, 40],
        ],
        [
          [15, 40],
          [30, 0],
          [110, 0],
        ],
      ],
    ),
    cut(
      'flare',
      [110, 85],
      [
        [
          [80, 0],
          [150, 0],
          [200, 60],
          [185, 95],
        ],
        [
          [185, 95],
          [170, 130],
          [100, 180],
          [65, 155],
        ],
        [
          [65, 155],
          [30, 130],
          [0, 60],
          [50, 0],
          [80, 0],
        ],
      ],
    ),
    cut(
      'beacon',
      [95, 95],
      [
        [
          [60, 24],
          [100, 40],
          [200, 0],
          [190, 55],
        ],
        [
          [190, 55],
          [180, 110],
          [100, 170],
          [50, 132.5],
        ],
        [
          [50, 132.5],
          [20, 110],
          [0, 0],
          [60, 24],
        ],
      ],
    ),
  ],
  green: [
    cut(
      'thorn',
      [100, 100],
      [
        [
          [70, 45],
          [105, 0],
          [140, 45],
          [200, 20],
          [185, 100],
        ],
        [
          [185, 100],
          [160, 165],
          [105, 185],
          [50, 165],
        ],
        [
          [50, 165],
          [25, 100],
          [10, 20],
          [70, 45],
        ],
      ],
      [
        [
          [92, 78],
          [76, 68],
        ],
        [
          [138, 92],
          [158, 112],
        ],
        [
          [86, 124],
          [74, 142],
        ],
      ],
    ),
    cut(
      'bramble',
      [95, 90],
      [
        [
          [65, 60],
          [100, 0],
          [135, 60],
          [200, 45],
          [160, 105],
        ],
        [
          [160, 105],
          [180, 170],
          [100, 140],
          [60, 155],
        ],
        [
          [60, 155],
          [20, 170],
          [40, 105],
          [0, 45],
          [65, 60],
        ],
      ],
      [
        [
          [70, 82],
          [82, 68],
        ],
        [
          [126, 84],
          [138, 104],
        ],
        [
          [92, 118],
          [70, 128],
        ],
      ],
    ),
    cut(
      'nettle',
      [112, 100],
      [
        [
          [75, 40],
          [110, 0],
          [145, 40],
          [205, 30],
          [180, 85],
        ],
        [
          [180, 85],
          [215, 120],
          [165, 135],
          [150, 185],
          [130, 172.5],
        ],
        [
          [130, 172.5],
          [110, 160],
          [70, 185],
          [55, 135],
          [5, 120],
          [40, 85],
          [15, 30],
          [75, 40],
        ],
      ],
      [
        [
          [88, 80],
          [98, 62],
        ],
        [
          [146, 82],
          [156, 102],
        ],
        [
          [128, 126],
          [112, 142],
        ],
      ],
    ),
  ],
};

/** Four-piece greens cut straight from one inner point, as red is, from pointed outlines unlike red's. */
export const EASIER_GREEN_SETS: readonly SymmetrySet[] = [
  cut(
    'sprout',
    [100, 90],
    [
      [
        [150, 30],
        [210, 70],
        [160, 100],
        [155, 140],
      ],
      [
        [155, 140],
        [150, 180],
        [80, 180],
      ],
      [
        [80, 180],
        [60, 180],
        [50, 100],
        [25, 85],
      ],
      [
        [25, 85],
        [0, 70],
        [105, 0],
        [150, 30],
      ],
    ],
  ),
  cut(
    'tulip',
    [110, 95],
    [
      [
        [127.5, 25],
        [150, 50],
        [210, 20],
        [197.5, 70],
      ],
      [
        [197.5, 70],
        [185, 120],
        [145, 150],
      ],
      [
        [145, 150],
        [105, 180],
        [25, 120],
        [12.5, 70],
      ],
      [
        [12.5, 70],
        [0, 20],
        [60, 50],
        [105, 0],
        [127.5, 25],
      ],
    ],
  ),
  cut(
    'fern',
    [98, 100],
    [
      [
        [147.5, 30],
        [190, 60],
        [170, 75],
        [185, 102.5],
      ],
      [
        [185, 102.5],
        [200, 130],
        [105, 190],
        [57.5, 160],
      ],
      [
        [57.5, 160],
        [10, 130],
        [40, 75],
        [30, 67.5],
      ],
      [
        [30, 67.5],
        [20, 60],
        [105, 0],
        [147.5, 30],
      ],
    ],
  ),
];
