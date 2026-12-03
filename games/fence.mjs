import { challenge, grid, option, pick, range, tile } from "./toolkit.mjs";

const levels = {
  easy: { size: 4, given: 14 },
  normal: { size: 5, given: 18 },
  hard: { size: 6, given: 20 },
};

function singleLoop(selected, edges) {
  const neighbors = new Map();
  for (const id of selected) {
    const [a, b] = edges.get(id);
    if (!neighbors.has(a)) neighbors.set(a, []);
    if (!neighbors.has(b)) neighbors.set(b, []);
    neighbors.get(a).push(b);
    neighbors.get(b).push(a);
  }
  if ([...neighbors.values()].some(next => next.length !== 2)) return false;
  const seen = new Set();
  const queue = [neighbors.keys().next().value];
  while (queue.length) {
    const point = queue.pop();
    if (seen.has(point)) continue;
    seen.add(point);
    queue.push(...neighbors.get(point));
  }
  return seen.size === neighbors.size;
}

export function loopFence(random, difficulty) {
  const { size, given } = levels[difficulty];
  const span = size * 2 + 1;
  const edgeId = (row, col) => String(row * span + col);
  const occupied = new Set();
  const start = random.int(0, 1);
  const end = random.int(size - 2, size - 1);
  let left = random.int(0, size - 2);
  let right = random.int(left + 1, size - 1);
  for (let row = start; row <= end; row += 1) {
    const overlap = random.int(left, right);
    left = random.int(Math.max(0, left - 1), overlap);
    right = random.int(Math.max(left, overlap), Math.min(size - 1, right + 1));
    for (let col = left; col <= right; col += 1) occupied.add(row * size + col);
  }

  const around = (r, c) => [edgeId(2 * r, 2 * c + 1), edgeId(2 * r + 1, 2 * c),
    edgeId(2 * r + 2, 2 * c + 1), edgeId(2 * r + 1, 2 * c + 2)];
  const boundary = new Set();
  for (const cell of occupied) {
    for (const id of around(Math.floor(cell / size), cell % size)) {
      if (!boundary.delete(id)) boundary.add(id);
    }
  }
  const clues = new Map();
  for (const index of random.shuffle(range(size * size)).slice(0, given)) {
    const sides = around(Math.floor(index / size), index % size);
    clues.set(index, { sides, count: sides.filter(id => boundary.has(id)).length });
  }

  const edges = new Map();
  const cells = range(span * span).map(index => {
    const r = Math.floor(index / span), c = index % span;
    const row = Math.floor(r / 2), col = Math.floor(c / 2);
    if (r % 2 === 0 && c % 2 === 0) return tile("•", "point");
    if (r % 2 && c % 2) return tile(clues.get(row * size + col)?.count ?? "", "clue");
    const from = row * (size + 1) + col;
    const horizontal = r % 2 === 0;
    const id = String(index);
    edges.set(id, [from, from + (horizontal ? 1 : size + 1)]);
    return tile(horizontal ? "─" : "│", "track", id);
  });

  const board = { ...grid(span, cells), layout: "loop" };
  return challenge("숫자 조건을 모두 만족하는 울타리를 만드세요.",
    pick([...edges.keys()].map(id => option(id)), edges.size, { min: 4, embedded: true }), [...boundary], {
      notes: ["숫자는 칸을 둘러싼 선의 개수예요. 선을 눌러 갈림이나 끊김이 없는 닫힌 고리 하나를 만드세요."],
      grids: [board],
      judge(value) {
        const selected = new Set(value);
        const cluesMatch = [...clues.values()].every(({ sides, count }) => sides.filter(id => selected.has(id)).length === count);
        const correct = cluesMatch && singleLoop(selected, edges);
        return { points: Number(correct), message: correct ? "숫자 조건을 만족하는 고리예요." :
          "숫자 옆에 선택한 선의 개수와 고리가 하나로 이어졌는지 확인해 보세요." };
      },
    });
}
