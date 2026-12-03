export const PARK_WIDTH = 12;
export const PARK_HEIGHT = 10;

// The park and the tile silhouettes are original to this table. The ring holes
// belong to the footprint, while the grass squares cover the ground.
export const GARDEN_TILES = [
  { value: 3, shape: ["@#", "#."] },
  { value: 5, shape: ["@##", "..#", "..#"] },
  { value: 6, shape: ["##.", ".@#", ".##"] },
  { value: 7, shape: [".#..", "###.", ".@##"] },
  { value: 9, shape: ["###", "#o#", "##@"] },
  { value: 11, shape: ["#####", "#o###", "..@#."] },
  { value: 13, shape: [".####", "##o##", ".##@#", "...#."] },
].map(({ value, shape }) => ({
  value,
  cells: shape.flatMap((row, y) => Array.from(row, (mark, x) => ({ x, y, mark })).filter(cell => cell.mark !== ".")),
}));

export const GARDEN_COLORS = [
  "#9acc61", "#60b7a5", "#e0ab6c", "#a9a0dc", "#da8775", "#72a5d9", "#d9cc68", "#ce8eb2",
  "#a3c794", "#70c1d7", "#e8c496", "#b0c6ed", "#dfb1a7", "#9bc4ba", "#d2bde0", "#bad275",
];

export function parkCell(x, y) {
  if (x < 0 || y < 0 || x >= PARK_WIDTH || y >= PARK_HEIGHT) return false;
  if (y === 0 && (x < 2 || x >= PARK_WIDTH - 2)) return false;
  return y !== PARK_HEIGHT - 1 || (x > 0 && x < PARK_WIDTH - 1);
}

export const cellKey = (x, y) => y * PARK_WIDTH + x;

export function tileFootprint(value, rotation) {
  let cells = GARDEN_TILES.find(tile => tile.value === value).cells;
  for (let step = 0; step < rotation; step += 1) {
    const bottom = Math.max(...cells.map(cell => cell.y));
    cells = cells.map(({ x, y, mark }) => ({ x: bottom - y, y: x, mark }));
  }
  return cells;
}

export function gardenTerrain(features, placements) {
  const terrain = new Map(features.map(feature => [cellKey(feature.x, feature.y), feature.kind]));
  for (const piece of placements) {
    for (const cell of tileFootprint(piece.tile, piece.rotation)) {
      if (cell.mark !== "o") terrain.set(cellKey(piece.x + cell.x, piece.y + cell.y), "turf");
    }
  }
  return terrain;
}

export function gardenPlacement(tile, rotation, x, y, terrain) {
  let bonus = 0;
  const cells = tileFootprint(tile, rotation).map(cell => {
    const column = x + cell.x;
    const row = y + cell.y;
    const ground = terrain.get(cellKey(column, row));
    const blocked = !parkCell(column, row) || (cell.mark === "o" ? ground === "turf" : ground === "tree" || ground === "turf");
    if (cell.mark !== "o" && (ground === "plus" || ground === "minus")) bonus += ground === "plus" ? 1 : -1;
    return { x: column, y: row, mark: cell.mark, blocked };
  });
  return { cells, valid: cells.every(cell => !cell.blocked), points: Math.max(0, tile + bonus) };
}
