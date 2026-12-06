import { botLevel, levelTable } from "../bot-level.mjs";
import { range, randomSource } from "../toolkit.mjs";
import { closeRace, finishSeat, leaveRace, raceBoard, seatOf } from "./workbench-pieces.mjs";

// The broadcast named no grid size or clock, so the sizes here are the site's own difficulty steps.
const levels = {
  easy: { width: 4, height: 4, clues: 16 },
  normal: { width: 5, height: 5, clues: 19 },
  hard: { width: 7, height: 6, clues: 26 },
};
// Bot step time per seat level, apart from the board size above. GAMES-20: normal is an average-player estimate.
export const fenceDelay = levelTable({ beginner: 11150, easy: 8200, normal: 6500, hard: 4600, expert: 3200 });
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
    width, height, outer: [...outer], hints, random, phase: "draw", round: 1, seats: players.length,
    order: [], gone: [], dueAt: now + 15 * 60 * 1000, botDifficulty,
    players: players.map(({ id, name, bot, botDifficulty: level }, index) => ({
      id, name, bot, edges: new Set(), marks: new Set(), tool: "fence", botStep: 0, botDifficulty: level,
      next: now + fenceDelay[botLevel({ botDifficulty: level }, botDifficulty)] + 8500 + 600 * index,
      message: undefined,
    })),
  };
}

const sidesDrawn = (player, sides) => sides.filter(edge => player.edges.has(edge)).length;
const solved = (game, player) => closedLoop(player.edges) &&
  [...game.hints.values()].every(({ sides, hint }) => sidesDrawn(player, sides) === hint);
// Used only to order unfinished seats if the site's safety clock runs out.
const progress = game => player => [...game.hints.values()]
  .filter(({ sides, hint }) => hint && sidesDrawn(player, sides) === hint).length;

function act(game, id, move, now, reject = () => false) {
  const player = seatOf(game, id);
  if (!player || !move || game.phase !== "draw" || game.order.includes(id)) return false;
  if (move.type === "tool" && ["fence", "cross"].includes(move.tool)) player.tool = move.tool;
  else if (move.type === "buzz") {
    if (solved(game, player)) finishSeat(game, player, progress(game));
    else player.message = "아직 정답이 아니에요. 숫자마다 둘러싼 선의 수가 맞는지, 끊기거나 갈라지지 않은 고리 하나인지 확인해요.";
  } else if (move.type === "edge") {
    const { width, height } = game;
    const { from, to } = move;
    const limit = (width + 1) * (height + 1);
    if (![from, to].every(point => Number.isInteger(point) && point >= 0 && point < limit)) return reject("판 안에서 두 점을 골라 주세요.");
    const xGap = Math.abs(from % (width + 1) - to % (width + 1));
    const yGap = Math.abs(Math.floor(from / (width + 1)) - Math.floor(to / (width + 1)));
    if (xGap + yGap !== 1) return reject("가로나 세로로 바로 이웃한 두 점을 이어 주세요.");
    const [include, exclude] = player.tool === "cross" ? [player.marks, player.edges] : [player.edges, player.marks];
    const code = edgeCode(from, to);
    if (!include.delete(code)) {
      include.add(code);
      exclude.delete(code);
    }
    player.message = undefined;
  } else return reject("울타리나 × 표시를 놓거나 정답을 확인해 주세요.");
  return true;
}

function view(game, id) {
  const player = seatOf(game, id) ?? { edges: new Set(), marks: new Set() };
  const active = game.phase === "draw" && Boolean(player.id) && !game.order.includes(id);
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
      const used = sidesDrawn(player, clue.sides);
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
      tone: line || !mark ? `fence-${horizontal ? "h" : "v"}-${line ? "on" : "open"}` : "fence-cross",
      ...(active ? { action: { type: "edge", from: start, to } } : {}),
    };
  });
  return {
    phase: game.phase, round: 1, title: "울타리 치기", ...(active ? { dueAt: game.dueAt } : {}),
    help: player.message ?? "점을 이웃 점으로 끌거나 두 점 사이를 눌러 가로세로 선을 그어요. 선이 엇갈리거나 갈라지지 않는 고리 하나를 만들고, 숫자 칸은 그 숫자만큼의 선으로 둘러싸야 해요. 마지막까지 답을 못 맞힌 한 명이 떨어져요.",
    boards: [{ label: player.id ? "내 울타리 판" : "문제판", columns, style: "fence", cells }, raceBoard(game, "푸는 중")],
    groups: active ? [{
      label: "울타리 도구",
      controls: [
        { label: "선 긋기", tone: player.tool === "fence" ? "mint" : "muted", action: { type: "tool", tool: "fence" } },
        { label: "빈 변 표시", tone: player.tool === "cross" ? "amber" : "muted", action: { type: "tool", tool: "cross" } },
        { label: "답안 제출", action: { type: "buzz" } },
      ],
    }] : [],
  };
}

function advance(game, now) {
  while (game.phase === "draw") {
    const player = game.players.filter(entry => entry.bot && !entry.left && !game.order.includes(entry.id))
      .sort((a, b) => a.next - b.next)[0];
    if (!player || player.next > Math.min(now, game.dueAt)) break;
    const edge = game.outer[player.botStep++];
    if (edge === undefined) act(game, player.id, { type: "buzz" });
    else {
      const [from, to] = edge.split(".").map(Number);
      act(game, player.id, { type: "edge", from, to });
    }
    player.next += fenceDelay[botLevel(player, game.botDifficulty)] + game.random.int(0, 950);
  }
  if (game.phase === "draw" && now >= game.dueAt) closeRace(game, progress(game), true);
}

const leave = (game, id) => leaveRace(game, id, progress(game));

export const fenceMatch = { create, view, act, advance, leave };
