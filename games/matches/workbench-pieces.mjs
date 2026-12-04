import { botLevel } from "../bot-level.mjs";
import { randomSource, range, sum } from "../toolkit.mjs";

const tints = ["amber", "blue", "red", "mint", "purple", "wood", "stone", "ivory"];
const rotationSteps = 4;
const playerCourses = { easy: 16000, normal: 11000, hard: 7000 };
// The broadcast set no clock on the exile puzzles. This cap only keeps a room from stalling.
const raceLimit = 15 * 60 * 1000;

// Exile races: every finisher is safe, and the race stops once a single seat is still working.
export const seatOf = (game, id) => game.players.find(player => player.id === id && !player.left);
const seated = game => game.players.filter(player => !player.left);

function raceSettled(game) {
  const active = seated(game).length;
  return !active || game.order.length >= (game.seats > 1 ? active - 1 : 1);
}

// Ranking: finish order, then unfinished seats by progress (seat order on ties), then seats that left.
export function closeRace(game, progress, timedOut = false) {
  const waiting = seated(game).filter(({ id }) => !game.order.includes(id))
    .map((player, seat) => ({ id: player.id, seat, value: progress(player) }))
    .sort((a, b) => b.value - a.value || a.seat - b.seat).map(({ id }) => id);
  const ranking = [...game.order, ...waiting, ...game.gone.slice().reverse()];
  const span = Math.max(1, ranking.length - 1);
  const walkover = !timedOut && !game.order.length;
  game.phase = "finished";
  game.result = {
    ranking,
    scores: Object.fromEntries(ranking.map((id, place) =>
      [id, game.order.includes(id) ? 1 - .5 * place / span : Number(walkover && !place)])),
    messages: Object.fromEntries(ranking.map((id, place) => [id, game.order.includes(id) ? `${place + 1}번째로 완성했어요.`
      : walkover && !place ? "다른 참가자가 떠나서 끝까지 남았어요." : "마지막까지 완성하지 못했어요."])),
  };
}

export function finishSeat(game, player, progress) {
  game.order.push(player.id);
  player.message = `${game.order.length}번째로 완성했어요.`;
  if (raceSettled(game)) closeRace(game, progress);
}

export function leaveRace(game, id, progress) {
  const player = seatOf(game, id);
  if (!player || game.result) return;
  player.left = true;
  game.gone.push(id);
  game.order = game.order.filter(entry => entry !== id);
  if (raceSettled(game)) closeRace(game, progress);
}

export function raceBoard(game, working) {
  return {
    label: "완성 순서", columns: Math.min(game.players.length, 4), style: "score-board",
    cells: game.players.map(player => {
      const place = game.order.indexOf(player.id);
      return {
        text: player.name, detail: player.left ? "자리를 떠남" : place === -1 ? working : `${place + 1}번째 완성`,
        tone: place === -1 ? "muted" : "mint",
      };
    }),
  };
}

function racePlayers(options, prepare) {
  const { players, seed, difficulty, now, botDifficulty } = options;
  const random = randomSource(seed);
  return {
    players: players.map(({ id, name, bot, botDifficulty: level }) => ({
      id, name, bot, botDifficulty: level, ...prepare(), next: now + playerCourses[botLevel({ botDifficulty: level }, botDifficulty ?? difficulty)],
    })),
    seats: players.length, phase: "work", round: 1, order: [], gone: [], dueAt: now + raceLimit,
    botDifficulty: botDifficulty ?? difficulty, random,
  };
}

function raceAdvance(game, now, botMove, progress) {
  while (game.phase === "work") {
    const player = seated(game).filter(entry => entry.bot && !game.order.includes(entry.id))
      .sort((a, b) => a.next - b.next)[0];
    if (player && player.next <= Math.min(now, game.dueAt)) {
      botMove(game, player);
      player.next += playerCourses[botLevel(player, game.botDifficulty)] + game.random.int(0, 5000);
    } else {
      if (now >= game.dueAt) closeRace(game, progress, true);
      break;
    }
  }
}

function rotateShape(shape, count) {
  let cells = shape;
  for (let index = 0; index < count; index += 1) {
    const bottom = Math.max(...cells.map(([, row]) => row));
    cells = cells.map(([x, y]) => [bottom - y, x]);
  }
  return cells;
}

function mirrored(shape) {
  const right = Math.max(...shape.map(([x]) => x));
  return shape.map(([x, y]) => [right - x, y]);
}

// Physical pieces can be turned over as well as turned round.
const orient = (shape, rotation, flip) => rotateShape(flip ? mirrored(shape) : shape, rotation);
const shapeKey = shape => shape.map(([x, y]) => y * 16 + x).sort((a, b) => a - b).join(",");
const chiral = shape => !range(rotationSteps).some(turn => shapeKey(rotateShape(shape, turn)) === shapeKey(mirrored(shape)));

function winding(rows) {
  return rows.flatMap(([left, right], y) => {
    const line = range(right - left + 1).map(index => [left + index, y]);
    return y % 2 ? line.reverse() : line;
  });
}

function outlines(length, width, area, mirror = false) {
  const target = mirror ? area / 2 : area;
  const count = mirror ? length / 2 : length;
  const found = [];
  function fill(rows, remaining) {
    const next = rows.length;
    if (next === count) {
      if (!remaining) found.push(mirror ? [...rows, ...rows.slice().reverse()] : rows);
      return;
    }
    const spare = count - next - 1;
    const firstSpan = Math.max(2, remaining - spare * width);
    const lastSpan = Math.min(width, remaining - spare * 2);
    for (let span = firstSpan; span <= lastSpan; span += 1) {
      for (let left = 0; left + span <= width; left += 1) {
        const right = left + span - 1;
        const previous = rows.at(-1);
        // Consecutive passes of the winding path must meet at the same edge.
        if (previous && previous[next % 2] !== (next % 2 ? right : left)) continue;
        fill([...rows, [left, right]], remaining - span);
      }
    }
  }
  fill([], target);
  return found;
}

function symmetricPaths(width, height, area) {
  return range(width / 2 - 1).flatMap(index => {
    const columns = 4 + index * 2;
    const left = (width - columns) / 2;
    return outlines(columns, height, area, true).map(profile => winding(profile).map(([y, x]) => [x + left, y]));
  });
}

const piecePaths = outlines(5, 7, 27).map(winding);
const symmetryPaths = new Map([20, 24].map(area => [area, symmetricPaths(8, 6, area)]));

function layout(path, sizes, width, height, random, color, flips = true) {
  let start = 0;
  const pieces = sizes.map((size, piece) => {
    const chunk = path.slice(start, start + size);
    start += size;
    const left = Math.min(...chunk.map(([x]) => x));
    const top = Math.min(...chunk.map(([, y]) => y));
    const spread = chunk.map(([x, y]) => [x - left, y - top]);
    const offset = random.int(0, 3);
    const turned = rotateShape(spread, offset);
    // The symmetry puzzle forbids turning a piece over, as on the broadcast, so its pieces are dealt face up.
    const handed = flips && chiral(spread);
    // A one-sided piece may be lying face down on the tray.
    const flip = handed && random.int(0, 1) === 1;
    return {
      piece, shape: flip ? mirrored(turned) : turned, handed, tint: color ?? tints[piece % tints.length],
      solution: { anchor: top * width + left, rotation: (rotationSteps - offset) % rotationSteps, flip },
    };
  });
  return { width, height, pieces, target: new Set(path.map(([x, y]) => y * width + x)) };
}

function makeLayouts(kind, random) {
  if (kind === "symmetric") {
    const sizes = [[3, 4, 3, 4, 3, 3], [3, 4, 5, 4, 3, 5], [3, 4, 5, 4, 5, 3]];
    const [red, green] = random.shuffle(symmetryPaths.get(24)).slice(0, 2);
    const paths = [random.pick(symmetryPaths.get(20)), red, green];
    return sizes.map((set, index) =>
      layout(paths[index], random.shuffle(set), 8, 6, random, ["blue", "red", "mint"][index], false));
  }
  const path = random.pick(piecePaths);
  // Eight pieces, as handed out on the broadcast.
  return [layout(path, random.shuffle([3, 4, 3, 4, 3, 4, 3, 3]), 7, 5, random)];
}

function emptyLayout(panels) {
  return panels.map(({ pieces }) => ({
    placed: pieces.map(() => null), rotations: pieces.map(() => 0), flips: pieces.map(() => false),
  }));
}

function placementCells(panel, piece, { anchor, rotation, flip }) {
  const column = anchor % panel.width;
  const row = Math.floor(anchor / panel.width);
  return orient(panel.pieces[piece].shape, rotation, flip).map(([x, y]) => {
    const nextX = column + x;
    const nextY = row + y;
    return nextX >= panel.width || nextY >= panel.height ? -1 : nextY * panel.width + nextX;
  });
}

function paint(panel, state, moving = -1) {
  const board = Array(panel.width * panel.height).fill(null);
  state.placed.forEach((place, index) => {
    if (!place || index === moving) return;
    for (const cell of placementCells(panel, index, place)) board[cell] = index;
  });
  return board;
}

function tryPlace(panel, state, piece, spot, fixedOutline) {
  const { anchor, rotation, flip } = spot;
  if (!Number.isInteger(anchor) || anchor < 0 || anchor >= panel.width * panel.height) return false;
  const board = paint(panel, state, piece);
  const next = placementCells(panel, piece, spot);
  if (next.some(cell => cell < 0 || board[cell] !== null || (fixedOutline && !panel.target.has(cell)))) return false;
  state.placed[piece] = { anchor, rotation, flip };
  state.rotations[piece] = rotation;
  state.flips[piece] = flip;
  return true;
}

// One joined shape that maps onto itself when folded along a horizontal, vertical or diagonal line.
function symmetric(panel, state) {
  if (state.placed.some(spot => !spot)) return false;
  const cells = paint(panel, state).flatMap((value, index) => value === null ? [] : [index]);
  const marked = new Set(cells);
  const points = cells.map(index => [index % panel.width, Math.floor(index / panel.width)]);
  const left = Math.min(...points.map(([x]) => x));
  const top = Math.min(...points.map(([, y]) => y));
  const wide = Math.max(...points.map(([x]) => x)) - left;
  const tall = Math.max(...points.map(([, y]) => y)) - top;
  const folds = [(x, y) => [wide - x, y], (x, y) => [x, tall - y],
    ...(wide === tall ? [(x, y) => [y, x], (x, y) => [tall - y, wide - x]] : [])];
  if (!folds.some(fold => points.every(([x, y]) => {
    const [a, b] = fold(x - left, y - top);
    return marked.has((b + top) * panel.width + a + left);
  }))) return false;
  const reached = new Set([cells[0]]);
  const open = [cells[0]];
  while (open.length) {
    const cell = open.pop();
    const neighbors = [cell - panel.width, cell + panel.width];
    if (cell % panel.width > 0) neighbors.push(cell - 1);
    if (cell % panel.width < panel.width - 1) neighbors.push(cell + 1);
    for (const next of neighbors) {
      if (reached.has(next) || !marked.has(next)) continue;
      reached.add(next);
      open.push(next);
    }
  }
  return reached.size === cells.length;
}

function workAction(panels, work, data, fixedOutline) {
  const { set, piece } = data;
  if (!Number.isInteger(set) || !Number.isInteger(piece) || !panels[set]?.pieces[piece]) return false;
  const panel = panels[set];
  const state = work[set];
  const spot = state.placed[piece];
  if (data.type === "place") {
    const { anchor, grabX = 0, grabY = 0 } = data;
    if (![anchor, grabX, grabY].every(Number.isInteger) || anchor < 0 || anchor >= panel.width * panel.height ||
      grabX < 0 || grabY < 0 || anchor % panel.width < grabX || Math.floor(anchor / panel.width) < grabY) return false;
    const location = anchor - grabY * panel.width - grabX;
    return tryPlace(panel, state, piece, { anchor: location, rotation: state.rotations[piece], flip: state.flips[piece] }, fixedOutline);
  }
  if (data.type === "lift") {
    if (!spot) return false;
    state.placed[piece] = null;
    return true;
  }
  if (data.type !== "rotate" && (data.type !== "flip" || !panel.pieces[piece].handed)) return false;
  const rotation = data.type === "rotate" ? (state.rotations[piece] + 1) % rotationSteps : state.rotations[piece];
  const flip = data.type === "flip" ? !state.flips[piece] : state.flips[piece];
  if (spot) return tryPlace(panel, state, piece, { anchor: spot.anchor, rotation, flip }, fixedOutline);
  state.rotations[piece] = rotation;
  state.flips[piece] = flip;
  return true;
}

function surfaceBoard(panel, work, set, disabled, fixedOutline, label) {
  const board = paint(panel, work);
  const labels = new Map(work.placed.flatMap((placement, piece) => placement ? [
    [piece, Math.min(...placementCells(panel, piece, placement))],
  ] : []));
  return {
    label, columns: panel.width, style: "mosaic",
    cells: board.map((piece, anchor) => {
      const outside = fixedOutline && !panel.target.has(anchor);
      if (outside) return { tone: "mosaic-void" };
      if (piece === null) return { tone: "mosaic-recess", ...(disabled ? {} : { drop: { type: "place", set, anchor } }) };
      return {
        tone: panel.pieces[piece].tint,
        text: labels.get(piece) === anchor ? piece + 1 : "",
        ...(disabled ? {} : {
          drag: {
            set, piece,
            grabX: anchor % panel.width - work.placed[piece].anchor % panel.width,
            grabY: Math.floor(anchor / panel.width) - Math.floor(work.placed[piece].anchor / panel.width),
          },
          drop: { type: "place", set, anchor },
        }),
      };
    }),
  };
}

// The grab point is an occupied square, so a piece lands where it is dropped even if its corner is empty.
function trayPiece(shape, rotation, flip) {
  const turned = orient(shape, rotation, flip);
  const [grabX, grabY] = turned.reduce((first, candidate) =>
    candidate[1] < first[1] || candidate[1] === first[1] && candidate[0] < first[0] ? candidate : first);
  return { shape: turned, grabX, grabY };
}

const liftBin = { label: "조각 회수함", detail: "놓은 조각을 여기로 옮기면 판에서 빠져요", tone: "muted", drop: { type: "lift" } };

function assemblySurface(panel, work, set, disabled, fixedOutline, label) {
  const boards = [surfaceBoard(panel, work, set, disabled, fixedOutline, label)];
  const groups = disabled ? [] : [{
    label: `${label} 조각 받침`,
    controls: panel.pieces.map(({ piece, shape, tint }) => {
      const { shape: turned, grabX, grabY } = trayPiece(shape, work.rotations[piece], work.flips[piece]);
      return {
        label: `조각 ${piece + 1}`, detail: work.placed[piece] ? "판에 놓임" : undefined, tone: tint,
        shape: turned, drag: { piece, set, grabX, grabY },
      };
    }),
  }, {
    label: panel.pieces.some(({ handed }) => handed) ? "조각 돌리기 · 뒤집기 · 회수" : "조각 돌리기 · 회수",
    controls: [...panel.pieces.flatMap(({ piece, handed }) => [
      { label: `${piece + 1}번 돌리기`, action: { type: "rotate", set, piece } },
      ...(handed ? [{ label: `${piece + 1}번 뒤집기`, action: { type: "flip", set, piece } }] : []),
    ]), liftBin],
  }];
  return { boards, groups };
}

const mosaics = {
  "piece-fit": {
    title: "피스 퍼즐", fixed: true, labels: ["조립 틀"],
    help: "조각 여덟 개를 돌리거나 뒤집어 조립 틀에 나온 모양과 똑같이 맞춘 뒤 버저를 눌러요. 마지막까지 통과하지 못한 한 명이 떨어져요.",
    wrong: "아직 완성이 아니에요. 조각 여덟 개를 모두 조립 틀 안에 놓은 뒤 버저를 눌러요.",
  },
  symmetric: {
    title: "대칭 퍼즐", fixed: false, labels: ["청색 공방", "적색 공방", "녹색 공방"],
    help: "같은 색 조각을 모두 이어 붙여, 반으로 접으면 포개지는 대칭 모양 하나를 만들어요. 조각은 돌릴 수만 있고 뒤집을 수 없어요. " +
      "세 색을 모두 대칭으로 만들었다고 판단하면 버저를 눌러 확인받아요. 마지막까지 통과하지 못한 한 명이 떨어져요.",
    wrong: "아직 통과가 아니에요. 세 색 모두 조각이 하나로 이어진 대칭 모양인지 확인해요.",
  },
};

function createMosaic(kind, options) {
  const panels = makeLayouts(kind, randomSource(options.seed));
  const game = racePlayers(options, () => ({ work: emptyLayout(panels), panel: 0 }));
  game.panels = panels;
  game.kind = kind;
  return game;
}

const panelDone = (game, set, player) => mosaics[game.kind].fixed
  ? player.work[set].placed.every(Boolean) : symmetric(game.panels[set], player.work[set]);
const mosaicProgress = game => player => sum(game.panels.map((_, set) =>
  100 * panelDone(game, set, player) + player.work[set].placed.filter(Boolean).length));

// As on the broadcast, a player presses the buzzer to have the work checked. Nothing confirms a shape before that.
function buzzMosaic(game, player) {
  if (game.panels.every((_, set) => panelDone(game, set, player))) finishSeat(game, player, mosaicProgress(game));
  else player.message = mosaics[game.kind].wrong;
}

function mosaicView(game, id) {
  const { title, fixed, labels, help } = mosaics[game.kind];
  const player = seatOf(game, id);
  const common = { phase: game.phase, round: 1, title };
  if (!player) return {
    ...common, help,
    boards: [...(fixed ? [surfaceBoard(game.panels[0], emptyLayout(game.panels)[0], 0, true, true, labels[0])] : []),
      raceBoard(game, "조립 중")],
    groups: [],
  };
  const active = game.phase === "work" && !game.order.includes(id);
  const panelIndex = player.panel;
  const { boards, groups } = assemblySurface(game.panels[panelIndex], player.work[panelIndex], panelIndex, !active, fixed, labels[panelIndex]);
  if (game.panels.length > 1 && game.phase === "work") groups.unshift({
    label: "색 세트",
    controls: labels.map((label, set) => ({ label, tone: set === panelIndex ? "amber" : "muted", action: { type: "panel", set } })),
  });
  if (active) groups.push({ label: "확인", controls: [{ label: "버저 누르기", tone: "amber", action: { type: "buzz" } }] });
  return {
    ...common, help: player.message ?? help, ...(active ? { dueAt: game.dueAt } : {}),
    boards: [...boards, raceBoard(game, "조립 중")], groups,
  };
}

function mosaicAction(game, id, data) {
  const player = seatOf(game, id);
  if (!player || !data || game.phase !== "work") return false;
  if (data.type === "panel" && Number.isInteger(data.set) && game.panels[data.set]) {
    player.panel = data.set;
    return true;
  }
  if (game.order.includes(id)) return false;
  if (data.type === "buzz") buzzMosaic(game, player);
  else if (workAction(game.panels, player.work, data, mosaics[game.kind].fixed)) player.message = undefined;
  else return false;
  return true;
}

function mosaicBot(game, player) {
  for (const [set, panel] of game.panels.entries()) {
    const piece = player.work[set].placed.indexOf(null);
    if (piece === -1) continue;
    tryPlace(panel, player.work[set], piece, panel.pieces[piece].solution, mosaics[game.kind].fixed);
    // A computer presses the buzzer as soon as its last piece is down.
    if (game.panels.every((_, index) => player.work[index].placed.every(Boolean))) buzzMosaic(game, player);
    return;
  }
}

const mosaicMatch = kind => ({
  create: options => createMosaic(kind, options), view: mosaicView, act: mosaicAction,
  advance: (game, now) => raceAdvance(game, now, mosaicBot, mosaicProgress(game)),
  leave: (game, id) => leaveRace(game, id, mosaicProgress(game)),
});

const magicSize = 7;
const magicCells = magicSize ** 2;
// The 1 tile is fixed in the middle of the top row.
const magicStart = (magicSize - 1) / 2;
const magicLimit = 60 * 60 * 1000;
const magicReward = 10;
const rewardTime = 30 * 1000;
const magicLines = [
  ...range(magicSize).map(y => range(magicSize).map(x => y * magicSize + x)),
  ...range(magicSize).map(x => range(magicSize).map(y => y * magicSize + x)),
  range(magicSize).map(index => index * (magicSize + 1)),
  range(magicSize).map(index => (index + 1) * (magicSize - 1)),
];

const magicSlopes = range(magicSize - 1).flatMap(x =>
  range(magicSize - 1).map(y => [x + 1, y + 1]).filter(([a, b]) => a !== b && (a + b) % magicSize !== 0));

// These squares stay magic when wrapped around, so the board is slid until 1 sits on its fixed square.
function magicPattern(random) {
  const [a, b] = random.pick(magicSlopes);
  const [c, d] = random.pick(magicSlopes.filter(([x, y]) => (a * y - b * x) % magicSize !== 0));
  const major = random.shuffle(range(magicSize));
  const minor = random.shuffle(range(magicSize));
  const square = range(magicCells).map(cell => {
    const x = cell % magicSize;
    const y = Math.floor(cell / magicSize);
    return magicSize * major[(a * x + b * y) % magicSize] + minor[(c * x + d * y) % magicSize] + 1;
  });
  const first = square.indexOf(1);
  const slideX = first % magicSize - magicStart + magicSize;
  const slideY = Math.floor(first / magicSize);
  return range(magicCells).map(cell =>
    square[(Math.floor(cell / magicSize) + slideY) % magicSize * magicSize + (cell % magicSize + slideX) % magicSize]);
}

const magicSolved = cells => cells.every(Boolean) &&
  magicLines.every(line => sum(line.map(index => cells[index])) === sum(magicLines[0].map(index => cells[index])));

// One challenger, one attempt, one hour. Other seats, if any, only hear how it ended.
function createMagic(options) {
  const { players, seed, difficulty, now, botDifficulty } = options;
  const random = randomSource(seed);
  const solution = magicPattern(random);
  const given = difficulty === "easy" ? 14 : 0;
  const clues = new Set(random.shuffle(range(magicCells).filter(cell => cell !== magicStart)).slice(0, given));
  const level = botDifficulty ?? difficulty;
  return {
    kind: "magic", phase: "work", round: 1, solution, random, botDifficulty: level, startedAt: now, dueAt: now + magicLimit,
    players: players.map(({ id, name, bot, botDifficulty: own }, seat) => ({
      id, name, bot, botDifficulty: own, next: now + playerCourses[botLevel({ botDifficulty: own }, level)],
      ...(seat ? {} : { cells: solution.map((value, cell) => cell === magicStart || clues.has(cell) ? value : null) }),
    })),
  };
}

function closeMagic(game, passed, reward) {
  const [player, ...others] = game.players;
  game.phase = "finished";
  game.passed = passed;
  const note = !passed ? "한 시간 안에 마방진을 완성하지 못했어요."
    : reward === "token" ? "신의 시험을 통과했어요. 상금의 징표 1개를 골랐어요."
      : `신의 시험을 통과했어요. 피스 ${magicReward}개를 받아요.`;
  game.result = {
    ranking: game.players.map(({ id }) => id),
    scores: Object.fromEntries(game.players.map(({ id }) => [id, Number(passed && id === player.id)])),
    messages: Object.fromEntries([[player.id, note],
      ...others.map(({ id }) => [id, passed ? "도전자가 신의 시험을 통과했어요." : "도전자가 신의 시험에 실패했어요."])]),
    ...(passed ? { reward, pieces: { [player.id]: reward === "pieces" ? magicReward : 0 } } : {}),
  };
}

function magicView(game, id) {
  const [player] = game.players;
  const common = { title: "신의 시험", phase: game.phase, round: 1 };
  const state = game.phase === "work" ? "시험 중" : game.phase === "reward" ? "통과 · 보상 고르는 중" : game.passed ? "통과" : "실패";
  const status = {
    label: "도전 현황", columns: 1, style: "score-board",
    cells: [{ text: player.name, detail: state, tone: game.phase === "work" ? "muted" : game.passed === false ? "red" : "mint" }],
  };
  if (player.id !== id || player.left) return {
    ...common, help: "도전자는 혼자 시험을 치러요. 밖에서는 통과했는지만 알 수 있어요.", boards: [status], groups: [],
  };
  const active = game.phase === "work";
  const used = new Set(player.cells);
  const surface = player.cells.map((block, cell) => ({
    text: block, tone: cell === magicStart ? "amber" : block ? "ivory" : "mosaic-recess",
    ...(active && cell !== magicStart ? { drop: { type: "place", cell } } : {}),
    ...(active && block && cell !== magicStart ? { drag: { block } } : {}),
  }));
  const help = game.phase === "reward" ? "시험을 통과했어요. 피스 10개와 상금의 징표 1개 가운데 보상을 하나 골라요."
    : game.result ? game.result.messages[id]
      : "숫자 타일 1~49를 한 번씩 놓아 모든 가로줄, 세로줄, 두 대각선의 합을 똑같이 맞춰요. 1은 맨 윗줄 가운데에 붙어 있고, 한 시간 안에 완성하는 순간 통과해요.";
  return {
    ...common, ...(game.result ? {} : { dueAt: game.dueAt }), help,
    boards: [{ label: "7×7 시험판", columns: magicSize, style: "mosaic", cells: surface }, status],
    groups: active ? [{
      label: "숫자 타일",
      controls: range(magicCells).map(index => index + 1).filter(block => !used.has(block))
        .map(block => ({ label: String(block), tone: "ivory", drag: { block } })),
    }, {
      label: "시험판 조작",
      controls: [{ label: "타일 보관함", detail: "판에 놓은 타일을 여기로 옮기면 회수해요", tone: "muted", drop: { type: "retrieve" } }],
    }] : game.phase === "reward" ? [{
      label: "통과 보상",
      controls: [
        { label: `피스 ${magicReward}개`, tone: "amber", action: { type: "reward", choice: "pieces" } },
        { label: "상금의 징표 1개", tone: "purple", action: { type: "reward", choice: "token" } },
      ],
    }] : [],
  };
}

function magicAction(game, id, data, now) {
  const [player] = game.players;
  if (!data || player.id !== id || player.left) return false;
  if (game.phase === "reward") {
    if (data.type !== "reward" || !["pieces", "token"].includes(data.choice)) return false;
    closeMagic(game, true, data.choice);
    return true;
  }
  if (game.phase !== "work") return false;
  const { block, cell } = data;
  if (!Number.isInteger(block) || block <= 1 || block > magicCells) return false;
  const previous = player.cells.indexOf(block);
  if (data.type === "retrieve") {
    if (previous === -1) return false;
    player.cells[previous] = null;
    return true;
  }
  if (data.type !== "place" || !Number.isInteger(cell) || cell < 0 || cell >= magicCells || cell === magicStart) return false;
  if (previous !== -1) player.cells[previous] = player.cells[cell];
  player.cells[cell] = block;
  // The test is passed the moment the square is right. There is no separate check to ask for.
  if (magicSolved(player.cells)) {
    game.phase = "reward";
    game.passed = true;
    game.dueAt = (Number.isFinite(now) ? now : game.startedAt) + rewardTime;
  }
  return true;
}

function magicAdvance(game, now) {
  const [player] = game.players;
  while (!game.result && player.bot && player.next <= Math.min(now, game.dueAt)) {
    const cell = player.cells.findIndex((value, index) => value !== game.solution[index]);
    magicAction(game, player.id, game.phase === "reward" ? { type: "reward", choice: "pieces" }
      : { type: "place", cell, block: game.solution[cell] }, player.next);
    player.next += playerCourses[botLevel(player, game.botDifficulty)] + game.random.int(0, 5000);
  }
  if (game.result || now < game.dueAt) return;
  if (game.phase === "reward") closeMagic(game, true, "pieces");
  else closeMagic(game, false);
}

function magicLeave(game, id) {
  const [player] = game.players;
  if (game.result || player.id !== id) return;
  player.left = true;
  if (game.phase === "reward") closeMagic(game, true, "pieces");
  else closeMagic(game, false);
}

// Every piece is the same shape. Six stand upright and six lie flat in the lock, twelve in all.
const keyCount = 12;
const keyShapes = { bar: [[0, 0], [1, 0], [2, 0]], hook: [[0, 0], [0, 1], [0, 2], [1, 2]] };
const vaultLimit = 25 * 60 * 1000;
const prizeTokens = 2;

function keyPanel(random, shape, size) {
  const poses = range(rotationSteps * 2).map(index => ({ rotation: index % rotationSteps, flip: index >= rotationSteps }))
    .map(pose => ({ ...pose, cells: orient(shape, pose.rotation, pose.flip) }))
    .filter((pose, index, all) => all.findIndex(other => shapeKey(other.cells) === shapeKey(pose.cells)) === index)
    .map(pose => ({ ...pose, upright: Math.max(...pose.cells.map(([, y]) => y)) > Math.max(...pose.cells.map(([x]) => x)) }));
  const beside = cell => [cell - size, cell + size, ...(cell % size ? [cell - 1] : []), ...(cell % size < size - 1 ? [cell + 1] : [])];
  for (;;) {
    const taken = new Set();
    const spots = [];
    const quota = [keyCount / 2, keyCount / 2];
    while (spots.length < keyCount) {
      const options = poses.filter(pose => quota[Number(pose.upright)]).flatMap(pose => range(size * size).flatMap(anchor => {
        const cells = pose.cells.map(([x, y]) =>
          anchor % size + x < size && Math.floor(anchor / size) + y < size ? anchor + y * size + x : -1);
        if (cells.some(cell => cell < 0 || taken.has(cell))) return [];
        const touch = sum(cells.map(cell => beside(cell).filter(next => taken.has(next)).length));
        return spots.length && !touch ? [] : [{ pose, anchor, touch, cells }];
      }));
      if (!options.length) break;
      const snug = random.shuffle(options).sort((first, second) => second.touch - first.touch);
      const pick = snug[random.int(0, Math.min(3, snug.length - 1))];
      for (const cell of pick.cells) taken.add(cell);
      quota[Number(pick.pose.upright)] -= 1;
      spots.push(pick);
    }
    if (spots.length === keyCount) return {
      width: size, height: size, target: taken,
      pieces: random.shuffle(spots).map(({ pose, anchor }, piece) => ({
        piece, shape, handed: chiral(shape), tint: tints[piece % tints.length], upright: pose.upright,
        solution: { anchor, rotation: pose.rotation, flip: pose.flip },
      })),
    };
  }
}

const roomNotes = {
  bed: "칸막이 없이 나란히 놓인 침대예요. 수상한 곳은 없어요.",
  sofa: "면담하기 좋은 소파예요. 쿠션 밑에도 아무것도 없어요.",
  gym: "간단한 운동 기구예요. 움직이는 장치는 없어요.",
  snack: "간식과 식사가 채워진 선반이에요.",
  glass: "유리 바닥 아래로 감옥동이 내려다보여요.",
  dress: "옷이 걸린 드레스룸이에요. 안쪽에는 별다른 것이 없어요.",
  board: "거주동에 놓여 있는 벽바둑 판이에요.",
  wall: "드레스룸 옆의 평범한 벽이에요. 지금은 눈에 띄는 것이 없어요.",
};

function createVault(options) {
  const { players, seed, difficulty, now, botDifficulty } = options;
  const random = randomSource(seed);
  const panel = difficulty === "easy" ? keyPanel(random, keyShapes.bar, 7) : keyPanel(random, keyShapes.hook, 8);
  const level = botDifficulty ?? difficulty;
  return {
    kind: "vault", phase: "room", round: 1, random, botDifficulty: level, dueAt: now + vaultLimit,
    players: players.map(({ id, name, bot, botDifficulty: own }) => ({ id, name, bot, botDifficulty: own, passed: false })),
    gone: [], panels: [panel], work: emptyLayout([panel]), hand: { rotation: 0, flip: false },
    outlet: "plain", mark: false, challenger: null, clear: false, tries: 0, tokens: 0, cursed: false, target: null,
    next: now + playerCourses[botLevel(players[0], level)],
  };
}

const residents = game => seated(game).filter(player => player.id !== game.challenger);
const nameOf = (game, id) => game.players.find(player => player.id === id)?.name ?? "";

// What the challenger went through below stays private. The others only see what comes back up.
function closeVault(game, note) {
  const active = seated(game).map(({ id }) => id);
  const ranking = [...active.filter(id => id === game.challenger), ...active.filter(id => id !== game.challenger),
    ...game.gone.slice().reverse()];
  const won = game.tokens > 0;
  const open = won ? `대표가 상금의 징표 ${prizeTokens}개를 가지고 돌아왔어요. 우승 상금이 2억 원 늘어요.`
    : game.challenger ? "대표가 빈손으로 돌아왔어요." : note;
  game.phase = "finished";
  game.message = note;
  game.result = {
    ranking,
    scores: Object.fromEntries(ranking.map(id => [id, Number(won && active.includes(id))])),
    messages: Object.fromEntries(ranking.map(id => [id, id === game.challenger ? note : open])),
    prizeTokens: game.tokens,
    curse: game.cursed ? { by: game.challenger, target: game.target } : null,
  };
}

const curseNote = game => `돌탑을 무너뜨리고 상금의 징표 ${prizeTokens}개를 꺼낸 대가로 결계의 저주에 걸렸어요. ` + (game.target
  ? `${nameOf(game, game.target)} 님이 다음 메인 매치에서 탈락하면 저주가 풀리고 구원의 징표를 얻어요. 구원의 징표는 탈락할 때 감옥동 플레이어로 살려 주거나, 감옥동에 가게 됐을 때 생활동으로 올려 줘요. 그렇지 않으면 가진 피스를 모두 잃고 앞으로 피스를 얻지도 쓰지도 못해요.`
  : "탈락자로 지목한 생활동 거주자가 없어서 저주를 풀 수 없어요. 가진 피스를 모두 잃고 앞으로 피스를 얻지도 쓰지도 못해요.");

function vaultPass(game, player, note) {
  player.passed = true;
  const people = seated(game).filter(entry => !entry.bot);
  if ((people.length ? people : seated(game)).every(entry => entry.passed)) closeVault(game, note);
  return true;
}

function vaultAction(game, id, move) {
  const player = seatOf(game, id);
  if (!player || !move || game.result) return false;
  const { phase } = game;
  if (move.type === "leave" && ["key", "vault"].includes(phase)) {
    return vaultPass(game, player, phase === "key" ? "열쇠를 맞추지 못하고 돌아왔어요." : "도전하지 않고 돌아왔어요. 상금도 저주도 없어요.");
  }
  player.passed = false;
  if (phase === "room") {
    if (move.type === "inspect" && move.part === "vanity" && game.outlet === "plain") {
      game.outlet = "dead";
      game.message = "화장대 콘센트에 드라이기를 꽂아도 전기가 들어오지 않아요. 덮개가 살짝 들떠 있어요.";
    } else if (move.type === "inspect" && Object.hasOwn(roomNotes, move.part)) {
      game.message = game.mark && move.part === "wall" ? "벽지 위에 물음표 모양의 빛이 비치고 있어요." : roomNotes[move.part];
    } else if (move.type === "tear" && move.part === "outlet" && game.outlet === "dead") {
      game.outlet = "open";
      game.message = "콘센트를 뜯어내자 피스 하나가 꼭 맞는 구멍이 드러났어요.";
    } else if (move.type === "insert" && game.outlet === "open") {
      game.outlet = "keyed";
      game.mark = true;
      game.message = "구멍에 피스를 끼우자 드레스룸 옆 벽에 물음표 모양의 빛이 비쳐요.";
    } else if (move.type === "tear" && move.part === "wall" && game.mark) {
      game.phase = "key";
      game.message = undefined;
    } else return false;
    return true;
  }
  if (phase === "key") {
    const state = game.work[0];
    if (move.type === "turn") game.hand.rotation = (game.hand.rotation + 1) % rotationSteps;
    else if (move.type === "mirror" && game.panels[0].pieces[0].handed) game.hand.flip = !game.hand.flip;
    else if (move.type === "place" || move.type === "lift") {
      // A piece taken from the tray goes in the way it is currently held.
      if (move.type === "place" && state.placed[move.piece] === null) {
        state.rotations[move.piece] = game.hand.rotation;
        state.flips[move.piece] = game.hand.flip;
      }
      if (!workAction(game.panels, game.work, move, true)) return false;
      if (state.placed.every(Boolean)) {
        game.phase = "vault";
        for (const entry of game.players) entry.passed = false;
      }
    } else return false;
    game.message = undefined;
    return true;
  }
  if (phase === "vault") {
    if (move.type !== "challenge") return false;
    game.challenger = id;
    game.phase = "reach";
    game.message = undefined;
    return true;
  }
  if (id !== game.challenger) return false;
  if (phase === "reach") {
    if (move.type === "leave") closeVault(game, "징표를 그대로 두고 손을 뺐어요. 상금도 저주도 없어요.");
    else if (move.type !== "reach") return false;
    else if (move.way === "careful" && game.clear) {
      game.tokens = prizeTokens;
      closeVault(game, `돌탑을 건드리지 않고 상금의 징표 ${prizeTokens}개를 꺼냈어요. 우승 상금이 2억 원 늘어요.`);
    } else if (move.way === "careful") {
      game.tries += 1;
      game.message = ["손목을 틀 자리가 없어요. 징표를 쥐면 손등이 돌탑에 닿을 것 같아요.",
        "다른 각도로 넣어 봐도 방울이 떨려서 손을 멈췄어요.",
        "돌탑을 건드리지 않고서는 징표가 빠져나오지 않아요."][Math.min(game.tries, 3) - 1];
    } else if (move.way === "topple") {
      game.tokens = prizeTokens;
      game.cursed = true;
      if (residents(game).length) {
        game.phase = "curse";
        game.message = undefined;
      } else closeVault(game, curseNote(game));
    } else return false;
    return true;
  }
  if (phase !== "curse" || move.type !== "curse" || !residents(game).some(entry => entry.id === move.target)) return false;
  game.target = move.target;
  closeVault(game, curseNote(game));
  return true;
}

function vaultView(game, id) {
  const player = seatOf(game, id);
  const common = { phase: game.phase, round: 1, title: "생활동 비밀금고" };
  if (!player) return { ...common, help: "생활동 안에서 벌어지는 일이라 밖에서는 보이지 않아요.", boards: [], groups: [] };
  const timed = { ...common, ...(game.result ? {} : { dueAt: game.dueAt }) };
  const mine = id === game.challenger;
  const scene = {
    label: "팔이 들어가는 구멍 너머", columns: 3, style: "vault-wall",
    cells: [
      { text: game.cursed ? "무너진 돌탑" : "돌탑", detail: game.cursed ? "방울이 떨어짐" : "꼭대기에 방울", tone: "stone" },
      game.tokens ? { text: "빈자리", tone: "mosaic-recess" } : {
        text: "상금의 징표", detail: `${prizeTokens}개`, tone: "amber",
        ...(game.phase === "reach" && mine ? { action: { type: "reach", way: "careful" } } : {}),
      },
      { text: game.cursed ? "무너진 돌탑" : "돌탑", detail: game.cursed ? "방울이 떨어짐" : "꼭대기에 방울", tone: "stone" },
    ],
  };
  const keyBoard = disabled => surfaceBoard(game.panels[0], game.work[0], 0, disabled, true, "벽 속 열쇠 구멍");
  const passed = seated(game).filter(entry => entry.passed).length;
  const back = label => ({
    label, tone: "muted", action: { type: "leave" },
    ...(passed ? { detail: `${passed}명이 돌아가기로 함` } : {}),
  });
  if (game.result) return {
    ...timed, help: game.result.messages[id],
    boards: mine ? [scene] : game.outlet === "keyed" && !game.challenger ? [keyBoard(true)] : [], groups: [],
  };
  if (game.phase === "room") {
    const outlet = {
      plain: { text: "침대 옆 화장대", action: { type: "inspect", part: "vanity" } },
      dead: { text: "먹통 콘센트", detail: "덮개 뜯어내기", tone: "amber", action: { type: "tear", part: "outlet" } },
      open: { text: "피스 모양 구멍", detail: "피스 끼우기", tone: "amber", action: { type: "insert" } },
      keyed: { text: "피스를 끼운 구멍", tone: "mint" },
    }[game.outlet];
    const wall = game.mark
      ? { text: "물음표가 비친 벽", detail: "벽지 뜯어내기", tone: "amber", action: { type: "tear", part: "wall" } }
      : { text: "드레스룸 옆 벽", action: { type: "inspect", part: "wall" } };
    const spot = (text, part) => ({ text, tone: "stone", action: { type: "inspect", part } });
    return {
      ...timed, help: game.message ?? "생활동 어딘가에 숨은 장치가 있어요. 곳곳을 눌러 살펴봐요.",
      boards: [{ label: "생활동", columns: 3, style: "vault-wall", cells: [
        spot("침대", "bed"), { tone: "stone", ...outlet }, spot("소파", "sofa"),
        spot("운동 기구", "gym"), spot("드레스룸", "dress"), { tone: "stone", ...wall },
        spot("간식 선반", "snack"), spot("유리 바닥", "glass"), spot("벽바둑 판", "board"),
      ] }],
      groups: [],
    };
  }
  if (game.phase === "key") {
    const [panel] = game.panels;
    const state = game.work[0];
    const next = state.placed.indexOf(null);
    const { shape, grabX, grabY } = trayPiece(panel.pieces[0].shape, game.hand.rotation, game.hand.flip);
    return {
      ...timed,
      help: game.message ?? "벽지 뒤에 복잡한 구멍이 있어요. 똑같이 생긴 피스 열두 개를 세로로 여섯, 가로로 여섯 맞물려 구멍을 빈틈없이 채워요. 열쇠로 쓴 피스는 없어지지 않아요.",
      boards: [keyBoard(false)],
      groups: [{
        label: "피스 받침",
        controls: next === -1 ? [] : [{
          label: "피스", detail: `남은 ${state.placed.filter(spot => !spot).length}개`, tone: panel.pieces[next].tint,
          shape, drag: { piece: next, set: 0, grabX, grabY },
        }],
      }, {
        label: "피스 다루기",
        controls: [
          { label: "돌리기", action: { type: "turn" } },
          ...(panel.pieces[0].handed ? [{ label: "뒤집기", action: { type: "mirror" } }] : []),
          { ...liftBin, label: "피스 빼기", detail: "끼운 피스를 여기로 옮기면 구멍에서 빠져요" },
          back("열쇠를 포기하고 돌아가기"),
        ],
      }],
    };
  }
  if (game.phase === "vault") return {
    ...timed,
    help: `열쇠가 맞물리자 바닥이 내려가며 생활동 비밀금고가 나타났어요.\n금고 안에는 우승 상금을 2억 원 늘려 주는 상금의 징표 ${prizeTokens}개가 있어요. 징표는 저주의 결계가 지키고 있으니, 저주를 피해서 가져가야 해요.\n도전은 한 사람만 할 수 있어요. 금고 구멍에 붙은 부적을 떼면 도전이 시작되고, 원하지 않으면 그냥 돌아가도 돼요.`,
    boards: [{ label: "비밀금고", columns: 1, style: "vault-wall", cells: [{ text: "부적이 붙은 구멍", detail: "안쪽에 상금의 징표", tone: "purple" }] }],
    groups: [{ label: "금고 앞에서", controls: [
      { label: "부적을 떼고 도전하기", tone: "amber", action: { type: "challenge" } }, back("도전하지 않고 돌아가기"),
    ] }],
  };
  if (!mine) return {
    ...timed, help: `${nameOf(game, game.challenger)} 님이 혼자 금고로 내려갔어요. 아래에서 있었던 일은 돌아온 사람의 말로만 들을 수 있어요.`,
    boards: [], groups: [],
  };
  if (game.phase === "reach") return {
    ...timed,
    help: game.message ?? "부적을 떼자 팔 하나만 들어가는 구멍이 열렸어요. 방울을 얹은 돌탑 둘 사이에 상금의 징표가 놓여 있어요.",
    boards: [scene],
    groups: [{ label: "구멍에 넣은 손", controls: [
      { label: "돌탑을 건드리지 않고 꺼내 보기", action: { type: "reach", way: "careful" } },
      { label: "돌탑을 무너뜨리고 꺼내기", tone: "red", action: { type: "reach", way: "topple" } },
      { label: "손을 빼고 돌아가기", tone: "muted", action: { type: "leave" } },
    ] }],
  };
  return {
    ...timed,
    help: "돌탑이 무너지고 방울이 떨어지자 결계의 저주가 내렸어요.\n저주에 걸리면 가진 피스를 모두 잃고, 앞으로 피스를 얻지도 쓰지도 못해요.\n저주를 풀려면 내가 지목한 단 한 사람이 다음 메인 매치의 탈락자가 되어야 해요. 나를 뺀 생활동 거주자 가운데 한 사람을 골라요.",
    boards: [scene],
    groups: [{
      label: "다음 메인 매치의 탈락자로 지목",
      controls: residents(game).map(entry => ({ label: entry.name, tone: "red", action: { type: "curse", target: entry.id } })),
    }],
  };
}

function vaultBotMove(game) {
  if (game.phase === "room") return game.mark ? { type: "tear", part: "wall" }
    : { plain: { type: "inspect", part: "vanity" }, dead: { type: "tear", part: "outlet" }, open: { type: "insert" } }[game.outlet];
  if (game.phase === "key") {
    const piece = game.work[0].placed.indexOf(null);
    const { anchor, rotation, flip } = game.panels[0].pieces[piece].solution;
    game.hand = { rotation, flip };
    return { type: "place", set: 0, piece, anchor };
  }
  if (game.phase === "vault") return { type: "challenge" };
  if (game.phase === "reach") return { type: "reach", way: game.tries ? "topple" : "careful" };
  return { type: "curse", target: game.random.pick(residents(game)).id };
}

// Computer seats only work the stage when no person is in the room with them.
function vaultAdvance(game, now) {
  while (!game.result && game.next <= Math.min(now, game.dueAt)) {
    const seats = seated(game);
    const bot = seats.every(player => player.bot) && (seats.find(player => player.id === game.challenger) ?? seats[0]);
    if (bot) vaultAction(game, bot.id, vaultBotMove(game));
    game.next += playerCourses[botLevel(bot || undefined, game.botDifficulty)];
  }
  if (game.result || now < game.dueAt) return;
  closeVault(game, game.cursed ? curseNote(game) : game.challenger ? "시간이 다 되어 빈손으로 돌아왔어요." : "시간이 다 되어 금고를 열지 못했어요.");
}

function vaultLeave(game, id) {
  const player = seatOf(game, id);
  if (!player || game.result) return;
  player.left = true;
  game.gone.push(id);
  const people = seated(game);
  if (id === game.challenger) closeVault(game, "대표가 자리를 떠났어요.");
  else if (!people.length) closeVault(game, "모두 자리를 떠났어요.");
  else if (game.phase === "curse" && !residents(game).length) closeVault(game, curseNote(game));
  else if (["key", "vault"].includes(game.phase) && people.filter(entry => !entry.bot).every(entry => entry.passed) &&
    people.some(entry => entry.passed)) closeVault(game, "도전하지 않고 돌아왔어요. 상금도 저주도 없어요.");
}

export const pieceMatches = {
  "piece-fit": mosaicMatch("piece-fit"),
  symmetric: mosaicMatch("symmetric"),
  magic: { create: createMagic, view: magicView, act: magicAction, advance: magicAdvance, leave: magicLeave },
  vault: { create: createVault, view: vaultView, act: vaultAction, advance: vaultAdvance, leave: vaultLeave },
};
