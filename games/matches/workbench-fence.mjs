import { botLevel } from "../bot-level.mjs";
import { range, randomSource } from "../toolkit.mjs";

const levels = {
  easy: { width: 4, height: 4, clues: 16, botDelay: 8200 },
  normal: { width: 5, height: 5, clues: 19, botDelay: 6500 },
  hard: { width: 7, height: 6, clues: 26, botDelay: 4600 },
};
const edgeCode = (first, second) => first < second ? `${first}.${second}` : `${second}.${first}`;

function pointsFor(width, column, row) {
  const topLeft = row * (width + 1) + column;
  const bottomLeft = topLeft + width + 1;
  return [
    edgeCode(topLeft, topLeft + 1),
    edgeCode(topLeft, bottomLeft),
    edgeCode(topLeft + 1, bottomLeft + 1),
    edgeCode(bottomLeft, bottomLeft + 1),
  ];
}

function seededFence(width, height, clueCount, random) {
  const outer = new Set();
  const rowStart = random.int(0, 1);
  const rowEnd = random.int(height - 2, height - 1);
  let low = random.int(0, width - 3);
  let high = random.int(low + 2, width - 1);
  for (let y = rowStart; y <= rowEnd; y += 1) {
    const shared = random.int(low, high);
    low = random.int(Math.max(0, low - 1), shared);
    high = random.int(shared, Math.min(width - 1, high + 1));
    for (let x = low; x <= high; x += 1) {
      for (const edge of pointsFor(width, x, y)) {
        if (outer.has(edge)) outer.delete(edge);
        else outer.add(edge);
      }
    }
  }
  const clues = new Map();
  const cells = random.shuffle(range(width * height)).slice(0, clueCount);
  for (const index of cells) {
    const sides = pointsFor(width, index % width, Math.floor(index / width));
    const hint = sides.filter(edge => outer.has(edge)).length;
    if (hint <= 3) clues.set(index, { sides, hint });
  }
  return { outer, clues };
}

function closedLoop(selected) {
  if (selected.size < 4) return false;
  const neighbors = new Map();
  for (const code of selected) {
    const [first, second] = code.split(".");
    if (!neighbors.has(first)) neighbors.set(first, []);
    if (!neighbors.has(second)) neighbors.set(second, []);
    neighbors.get(first).push(second);
    neighbors.get(second).push(first);
  }
  if ([...neighbors.values()].some(points => points.length !== 2)) return false;
  const seen = new Set();
  const open = [neighbors.keys().next().value];
  while (open.length) {
    const point = open.pop();
    if (seen.has(point)) continue;
    seen.add(point);
    open.push(...neighbors.get(point));
  }
  return seen.size === neighbors.size;
}

function create(options) {
  const { players, seed, difficulty = "normal", botDifficulty = difficulty, now } = options;
  const { width, height, clues } = levels[difficulty];
  const random = randomSource(seed);
  const { outer, clues: hints } = seededFence(width, height, clues, random);
  return {
    width, height, outer: [...outer], hints, random, phase: "draw", round: 1,
    order: [], dueAt: now + 15 * 60 * 1000, botDifficulty,
    players: players.map(({ id, name, bot, botDifficulty: level }, index) => ({
      id, name, bot, edges: new Set(), marks: new Set(), tool: "fence", botStep: 0, botDifficulty: level,
      next: now + levels[botLevel({ botDifficulty: level }, botDifficulty)].botDelay + 8500 + 600 * index,
      message: undefined,
    })),
  };
}

function finalize(game) {
  game.phase = "finished";
  game.result = {
    scores: Object.fromEntries(game.players.map(({ id }) => {
      const rank = game.order.indexOf(id);
      return [id, rank < 0 ? 0 : Math.max(.5, 1 - .1 * rank)];
    })),
    messages: Object.fromEntries(game.players.map(({ id }) => {
      const rank = game.order.indexOf(id);
      return [id, rank < 0 ? "울타리가 완성되지 않았습니다." : `${rank + 1}번째 완성`];
    })),
  };
}

function checkThreshold(game) {
  if (game.order.length >= Math.max(1, game.players.length - 1)) finalize(game);
}

function act(game, id, move) {
  const player = game.players.find(entry => entry.id === id);
  if (!player || !move || game.phase !== "draw" || game.order.includes(id)) return false;
  if (move.type === "tool" && ["fence", "cross"].includes(move.tool)) player.tool = move.tool;
  else if (move.type === "buzz") {
    const match = [...game.hints.values()].every(({ sides, hint }) => sides.filter(edge => player.edges.has(edge)).length === hint);
    if (match && closedLoop(player.edges)) {
      game.order.push(id);
      player.message = `${game.order.length}번째 울타리를 인정받았습니다.`;
      checkThreshold(game);
    } else player.message = "숫자 조건과 하나의 닫힌 울타리인지 다시 확인하세요.";
  } else if (move.type === "edge") {
    const { width, height } = game;
    const { from, to } = move;
    const limit = (width + 1) * (height + 1);
    if (![from, to].every(point => Number.isInteger(point) && point >= 0 && point < limit)) return false;
    const xGap = Math.abs(from % (width + 1) - to % (width + 1));
    const yGap = Math.abs(Math.floor(from / (width + 1)) - Math.floor(to / (width + 1)));
    if (xGap + yGap !== 1) return false;
    const [include, exclude] = player.tool === "cross" ? [player.marks, player.edges] : [player.edges, player.marks];
    const code = edgeCode(from, to);
    if (!include.delete(code)) {
      include.add(code);
      exclude.delete(code);
    }
    player.message = undefined;
  } else return false;
  return true;
}

function view(game, id) {
  const player = game.players.find(entry => entry.id === id);
  const active = game.phase === "draw" && !game.order.includes(id);
  const columns = game.width * 2 + 1;
  const cells = range(columns * (game.height * 2 + 1)).map(index => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    const x = Math.floor(col / 2);
    const y = Math.floor(row / 2);
    const start = y * (game.width + 1) + x;
    if (row % 2 && col % 2) {
      const clue = game.hints.get(y * game.width + x);
      if (!clue) return { tone: "fence-clue" };
      const used = clue.sides.filter(edge => player.edges.has(edge)).length;
      return { text: clue.hint, tone: used > clue.hint ? "red" : used === clue.hint ? "mint" : "fence-clue" };
    }
    if (row % 2 === 0 && col % 2 === 0) return {
      text: "·", tone: "fence-dot",
      ...(active ? { drag: { type: "edge", from: start }, drop: { to: start } } : {}),
    };
    const horizontal = row % 2 === 0;
    const to = start + (horizontal ? 1 : game.width + 1);
    const code = edgeCode(start, to);
    const line = player.edges.has(code);
    const mark = player.marks.has(code);
    return {
      text: mark ? "×" : horizontal ? "─" : "│",
      tone: line ? horizontal ? "fence-h-on" : "fence-v-on" : mark ? "fence-cross" : "fence-open",
      ...(active ? { action: { type: "edge", from: start, to } } : {}),
    };
  });
  return {
    phase: game.phase, round: 1, title: "울타리 치기", ...(active ? { dueAt: game.dueAt } : {}),
    help: player.message ?? "점을 이웃 점으로 끌거나 두 점 사이를 누르세요. 숫자가 있는 칸의 선 개수를 맞춰 닫힌 울타리 하나를 그립니다.",
    boards: [
      { label: "내 울타리 판", columns, style: "fence", cells },
      { label: "공개 완성 순서", columns: game.players.length, style: "score-board", cells: game.players.map(entry => ({
        text: entry.name, detail: game.order.includes(entry.id) ? `${game.order.indexOf(entry.id) + 1}번째 완성` : "작업 중",
        tone: game.order.includes(entry.id) ? "mint" : "muted",
      })) },
    ],
    groups: active ? [{
      label: "울타리 도구",
      controls: [
        { label: "선 긋기", tone: player.tool === "fence" ? "mint" : "muted", action: { type: "tool", tool: "fence" } },
        { label: "빈 변 표시", tone: player.tool === "cross" ? "amber" : "muted", action: { type: "tool", tool: "cross" } },
        { label: "완성 버저", action: { type: "buzz" } },
      ],
    }] : [],
  };
}

function advance(game, now) {
  while (game.phase === "draw") {
    const player = game.players.filter(entry => entry.bot && !game.order.includes(entry.id))
      .sort((a, b) => a.next - b.next)[0];
    if (!player || player.next > Math.min(now, game.dueAt)) break;
    const edge = game.outer[player.botStep++];
    if (edge === undefined) act(game, player.id, { type: "buzz" });
    else {
      const [from, to] = edge.split(".").map(Number);
      act(game, player.id, { type: "edge", from, to });
    }
    player.next += levels[botLevel(player, game.botDifficulty)].botDelay + game.random.int(0, 950);
  }
  if (game.phase === "draw" && now >= game.dueAt) finalize(game);
}

function leave(game, id) {
  game.players = game.players.filter(player => player.id !== id);
  game.order = game.order.filter(entry => entry !== id);
  checkThreshold(game);
}

export const fenceMatch = { create, view, act, advance, leave };
