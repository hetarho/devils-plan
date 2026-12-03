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
    cells: shape.flatMap((row, y) => Array.from(row, (mark, x) => ({ x, y, mark })).filter(cell => cell.mark !== "."))
      .map((cell, index) => ({ ...cell, index })),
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

export const GARDEN_CHOICES = {
  stance: { number: 6, title: "공격 또는 방어", options: [
    { value: "attack", label: "공격", detail: "성공하면 타일 번호 점수 두 배. 실패하면 4점 감점." },
    { value: "defend", label: "방어", detail: "붙어 있는 잔디를 최대 두 칸 잘라 놓을 수 있어요." },
  ] },
  alliance: { number: 7, title: "상생 또는 견제", options: [
    { value: "pair", label: "상생", detail: "서로 선택한 두 사람이 맞닿은 변의 점수를 나눠요." },
    { value: "rival", label: "견제", detail: "9명 이하가 배치에 성공하고 나도 성공하면 5점." },
  ] },
  equipment: { number: 8, title: "가로수 또는 맨홀", options: [
    { value: "tree", label: "가로수", detail: "가로수 하나를 판에 놓아요." },
    { value: "manholes", label: "맨홀", detail: "+1과 −1 맨홀을 하나씩 판에 놓아요." },
  ] },
};

export const GARDEN_FEATURE_NAMES = { plus: "+1 맨홀", minus: "−1 맨홀", tree: "가로수" };

export function tileFootprint(value, rotation, trim = []) {
  let cells = GARDEN_TILES.find(tile => tile.value === value).cells;
  for (let step = 0; step < rotation; step += 1) {
    const bottom = Math.max(...cells.map(cell => cell.y));
    cells = cells.map(cell => ({ ...cell, x: bottom - cell.y, y: cell.x }));
  }
  return trim.length ? cells.filter(cell => !trim.includes(cell.index)) : cells;
}

export function validGardenTrim(tile, trim) {
  if (!Array.isArray(trim) || trim.length > 2 || new Set(trim).size !== trim.length) return false;
  if (!trim.length) return true;
  const cells = tileFootprint(tile, 0);
  const cut = trim.map(index => cells.find(cell => cell.index === index && cell.mark === "#"));
  const adjacent = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
  if (cut.some(cell => !cell) || (cut.length === 2 && !adjacent(...cut))) return false;
  const remaining = cells.filter(cell => cell.mark !== "o" && !trim.includes(cell.index));
  const connected = [remaining.pop()];
  for (let i = 0; i < connected.length; i += 1) {
    for (let j = remaining.length - 1; j >= 0; j -= 1) {
      if (adjacent(connected[i], remaining[j])) connected.push(...remaining.splice(j, 1));
    }
  }
  return remaining.length === 0;
}

export function gardenTerrain(features, placements) {
  const terrain = new Map(features.map(feature => [cellKey(feature.x, feature.y), feature.kind]));
  for (const piece of placements) {
    for (const cell of tileFootprint(piece.tile, piece.rotation, piece.trim)) {
      if (cell.mark !== "o") terrain.set(cellKey(piece.x + cell.x, piece.y + cell.y), "turf");
    }
  }
  return terrain;
}

export function gardenFeatureAllowed(x, y, terrain) {
  return Number.isInteger(x) && Number.isInteger(y) && parkCell(x, y) && !terrain.has(cellKey(x, y));
}

export function gardenPlacement(tile, rotation, x, y, terrain, trim = []) {
  let bonus = 0;
  const cells = tileFootprint(tile, rotation, trim).map(cell => {
    const column = x + cell.x;
    const row = y + cell.y;
    const ground = terrain.get(cellKey(column, row));
    const blocked = !parkCell(column, row) || (cell.mark === "o" ? ground === "turf" : ground === "tree" || ground === "turf");
    if (cell.mark !== "o" && (ground === "plus" || ground === "minus")) bonus += ground === "plus" ? 1 : -1;
    return { x: column, y: row, mark: cell.mark, blocked };
  });
  return { cells, valid: cells.every(cell => !cell.blocked), bonus, points: tile + bonus };
}
