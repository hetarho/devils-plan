export const PARK_WIDTH = 12;
export const PARK_HEIGHT = 10;

// The park and the tile silhouettes are original to this table. A ring cell is a
// punched square of the tile: it stays part of the tile but lets a tree through.
export const GARDEN_TILES = [
  { value: 3, shape: ["@#", "#."] },
  { value: 4, shape: ["@##", "..#"] },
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

// The show let nine of sixteen placements stand before the check bonus lapsed.
export const gardenRivalLimit = seats => Math.max(1, Math.round(seats * 9 / 16));

export function gardenChoices(rivalLimit = 9) {
  return {
    stance: { number: 6, title: "공격 또는 방어", options: [
      { value: "attack", label: "공격", detail: "배치에 성공하면 타일 번호 승점이 두 배, 실패하면 승점 4점을 잃어요." },
      { value: "defend", label: "방어", detail: "내 타일에서 최대 두 칸을 잘라 낼 수 있어요. 두 칸은 붙어 있어야 하고, 숫자 칸은 못 자르며, 가운데에 빈칸이 생기거나 두 조각이 되면 안 돼요." },
    ] },
    alliance: { number: 7, title: "상생 또는 견제", options: [
      { value: "pair", label: "상생", detail: "두 명이 팀이 되어 두 타일이 맞닿은 칸의 변 하나마다 추가 승점 1점. 나누는 몫은 둘이 정해요." },
      { value: "rival", label: "견제", detail: `나를 포함해 배치에 성공한 사람이 ${rivalLimit}명 이하면 승점 5점을 더 받아요.` },
    ] },
    equipment: { number: 8, title: "가로수 또는 맨홀", options: [
      { value: "tree", label: "가로수", detail: "가로수 1개를 놓아요. 가로수 위에는 구멍 뚫린 타일 칸만 올 수 있어요." },
      { value: "manholes", label: "맨홀", detail: "+1 맨홀과 −1 맨홀을 한 칸씩 놓아요. 잔디로 덮은 사람은 +1마다 1점을 얻고 −1마다 1점을 잃어요." },
    ] },
  };
}

export const GARDEN_CHOICES = gardenChoices();
export const GARDEN_FEATURE_NAMES = { plus: "+1 맨홀", minus: "−1 맨홀", tree: "가로수" };

export function tileFootprint(value, rotation, trim = []) {
  let cells = GARDEN_TILES.find(tile => tile.value === value).cells;
  for (let step = 0; step < rotation; step += 1) {
    const bottom = Math.max(...cells.map(cell => cell.y));
    cells = cells.map(cell => ({ ...cell, x: bottom - cell.y, y: cell.x }));
  }
  return trim.length ? cells.filter(cell => !trim.includes(cell.index)) : cells;
}

const beside = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;

// A cut may take up to two touching squares, never the numbered one, and must leave
// one connected lawn without an enclosed gap.
export function validGardenTrim(tile, trim) {
  if (!Array.isArray(trim) || trim.length > 2 || new Set(trim).size !== trim.length) return false;
  if (!trim.length) return true;
  const cells = tileFootprint(tile, 0);
  const cut = trim.map(index => cells.find(cell => cell.index === index && cell.mark !== "@"));
  if (cut.some(cell => !cell) || (cut.length === 2 && !beside(...cut))) return false;
  const kept = cells.filter(cell => !trim.includes(cell.index));
  const lawn = kept.filter(cell => cell.mark !== "o");
  const linked = [lawn.pop()];
  for (let i = 0; i < linked.length; i += 1) {
    for (let j = lawn.length - 1; j >= 0; j -= 1) if (beside(linked[i], lawn[j])) linked.push(...lawn.splice(j, 1));
  }
  if (lawn.length) return false;
  const solid = new Set(kept.map(cell => cell.x + "," + cell.y));
  const width = Math.max(...cells.map(cell => cell.x)) + 1;
  const height = Math.max(...cells.map(cell => cell.y)) + 1;
  const open = new Set(["-1,-1"]);
  const queue = [[-1, -1]];
  for (const [x, y] of queue) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const key = (x + dx) + "," + (y + dy);
      if (x + dx < -1 || y + dy < -1 || x + dx > width || y + dy > height || solid.has(key) || open.has(key)) continue;
      open.add(key);
      queue.push([x + dx, y + dy]);
    }
  }
  return cut.every(cell => open.has(cell.x + "," + cell.y));
}

export function gardenTerrain(features, placements) {
  const terrain = new Map(features.map(feature => [cellKey(feature.x, feature.y), feature.kind]));
  for (const piece of placements) {
    for (const cell of tileFootprint(piece.tile, piece.rotation, piece.trim)) {
      terrain.set(cellKey(piece.x + cell.x, piece.y + cell.y), cell.mark === "o" ? "ring" : "turf");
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
    const inside = parkCell(column, row);
    const ground = inside ? terrain.get(cellKey(column, row)) : undefined;
    const blocked = !inside || ground === "turf" || ground === "ring" || (cell.mark !== "o" && ground === "tree");
    if (cell.mark !== "o" && (ground === "plus" || ground === "minus")) bonus += ground === "plus" ? 1 : -1;
    return { x: column, y: row, mark: cell.mark, blocked };
  });
  return { cells, valid: cells.every(cell => !cell.blocked), bonus, points: tile + bonus };
}

// Every square edge shared by two placed tiles, counted once.
export function tileContact(first, second) {
  if (!first || !second) return 0;
  const squares = piece => tileFootprint(piece.tile, piece.rotation, piece.trim).map(cell => [piece.x + cell.x, piece.y + cell.y]);
  const other = new Set(squares(second).map(([x, y]) => x + "," + y));
  let edges = 0;
  for (const [x, y] of squares(first)) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (other.has((x + dx) + "," + (y + dy))) edges += 1;
  }
  return edges;
}
