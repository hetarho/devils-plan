import { botLevel } from "../bot-level.mjs";
import { randomSource, range, sum } from "../toolkit.mjs";

const tints = ["amber", "blue", "red", "mint", "purple", "wood", "stone", "ivory"];
const rotationSteps = 4;
const playerCourses = { easy: 16000, normal: 11000, hard: 7000 };
const personalStages = { "piece-fit": "피스 퍼즐", symmetric: "대칭 퍼즐", magic: "신의 시험" };

function racePlayers(options, prepare) {
  const { players, seed, difficulty, now, botDifficulty } = options;
  const random = randomSource(seed);
  return {
    players: players.map(({ id, name, bot, botDifficulty: level }) => ({
      id, name, bot, botDifficulty: level, ...prepare(), next: now + playerCourses[botLevel({ botDifficulty: level }, botDifficulty ?? difficulty)],
    })),
    phase: "work", order: [], dueAt: now + 15 * 60 * 1000, botDifficulty: botDifficulty ?? difficulty, random,
  };
}

function finishRace(game) {
  game.phase = "finished";
  game.result = {
    scores: Object.fromEntries(game.players.map(({ id }) => {
      const index = game.order.indexOf(id);
      return [id, index < 0 ? 0 : Math.max(.5, 1 - .1 * index)];
    })),
    messages: Object.fromEntries(game.players.map(({ id }) => {
      const index = game.order.indexOf(id);
      return [id, index < 0 ? "배치를 끝내지 못했습니다." : `${index + 1}번째 완성`];
    })),
  };
}

function checkRace(game, player, correct) {
  if (!correct) {
    player.message = "아직 완성 조건을 만족하지 않았어요.";
    return true;
  }
  game.order.push(player.id);
  player.message = `${game.order.length}번째 완성`;
  if (game.order.length >= Math.max(1, game.players.length - 1)) finishRace(game);
  return true;
}

function raceLeave(game, id) {
  game.players = game.players.filter(player => player.id !== id);
  game.order = game.order.filter(entry => entry !== id);
  if (game.order.length >= Math.max(1, game.players.length - 1)) finishRace(game);
}

function raceStatus(game) {
  return {
    label: "참가자 작업대",
    columns: Math.min(game.players.length, 4),
    style: "score-board",
    cells: game.players.map(player => {
      const rank = game.order.indexOf(player.id);
      return { text: player.name, detail: rank === -1 ? "조립 중" : `${rank + 1}번째 완성`, tone: rank === -1 ? "muted" : "mint" };
    }),
  };
}

function rotateShape(shape, count) {
  let cells = shape;
  for (let index = 0; index < count; index += 1) {
    const bottom = Math.max(...cells.map(([, row]) => row));
    cells = cells.map(([x, y]) => [bottom - y, x]);
  }
  return cells;
}

function winding(rows) {
  return rows.flatMap(([left, right], y) => {
    const line = range(right - left + 1).map(index => [left + index, y]);
    return y % 2 ? line.reverse() : line;
  });
}

function outlines(length, width, area, mirrored = false) {
  const target = mirrored ? area / 2 : area;
  const count = mirrored ? length / 2 : length;
  const found = [];
  function fill(rows, remaining) {
    const next = rows.length;
    if (next === count) {
      if (!remaining) found.push(mirrored ? [...rows, ...rows.slice().reverse()] : rows);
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
const vaultPaths = symmetricPaths(6, 6, 24);

function layout(path, sizes, width, height, random, color) {
  let start = 0;
  const pieces = sizes.map((size, piece) => {
    const chunk = path.slice(start, start + size);
    start += size;
    const left = Math.min(...chunk.map(([x]) => x));
    const top = Math.min(...chunk.map(([, y]) => y));
    const spread = chunk.map(([x, y]) => [x - left, y - top]);
    const offset = random.int(0, 3);
    return {
      piece, shape: rotateShape(spread, offset), tint: color ?? tints[piece % tints.length],
      solution: { anchor: top * width + left, rotation: (rotationSteps - offset) % rotationSteps },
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
      layout(paths[index], random.shuffle(set), 8, 6, random, ["blue", "red", "mint"][index]));
  }
  const path = random.pick(piecePaths);
  return [layout(path, random.shuffle([3, 4, 3, 4, 3, 4, 3, 3]), 7, 5, random)];
}

function emptyLayout(panels) {
  return panels.map(({ pieces }) => ({ placed: pieces.map(() => null), rotations: pieces.map(() => 0) }));
}

function placementCells(panel, piece, anchor, rotation) {
  const column = anchor % panel.width;
  const row = Math.floor(anchor / panel.width);
  return rotateShape(panel.pieces[piece].shape, rotation).map(([x, y]) => {
    const nextX = column + x;
    const nextY = row + y;
    return nextX >= panel.width || nextY >= panel.height ? -1 : nextY * panel.width + nextX;
  });
}

function paint(panel, state, moving = -1) {
  const board = Array(panel.width * panel.height).fill(null);
  state.placed.forEach((place, index) => {
    if (!place || index === moving) return;
    for (const cell of placementCells(panel, index, place.anchor, place.rotation)) board[cell] = index;
  });
  return board;
}

function tryPlace(panel, state, piece, anchor, rotation, fixedOutline) {
  if (!Number.isInteger(anchor) || anchor < 0 || anchor >= panel.width * panel.height) return false;
  const board = paint(panel, state, piece);
  const next = placementCells(panel, piece, anchor, rotation);
  if (next.some(cell => cell < 0 || board[cell] !== null || (fixedOutline && !panel.target.has(cell)))) return false;
  state.placed[piece] = { anchor, rotation };
  state.rotations[piece] = rotation;
  return true;
}

function symmetric(panel, state) {
  if (state.placed.some(spot => !spot)) return false;
  const cells = paint(panel, state).flatMap((value, index) => value === null ? [] : [index]);
  const marked = new Set(cells);
  const left = Math.min(...cells.map(index => index % panel.width));
  const right = Math.max(...cells.map(index => index % panel.width));
  if (cells.some(index => !marked.has(Math.floor(index / panel.width) * panel.width + left + right - index % panel.width))) return false;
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
  if (data.type === "place") {
    const { anchor, grabX = 0, grabY = 0 } = data;
    if (![anchor, grabX, grabY].every(Number.isInteger) || anchor < 0 || anchor >= panel.width * panel.height ||
      grabX < 0 || grabY < 0 || anchor % panel.width < grabX || Math.floor(anchor / panel.width) < grabY) return false;
    const location = anchor - grabY * panel.width - grabX;
    return tryPlace(panel, state, piece, location, state.rotations[piece], fixedOutline);
  }
  if (data.type === "lift") {
    if (!state.placed[piece]) return false;
    state.placed[piece] = null;
    return true;
  }
  if (data.type !== "rotate") return false;
  const turn = (state.rotations[piece] + 1) % rotationSteps;
  if (state.placed[piece]) return tryPlace(panel, state, piece, state.placed[piece].anchor, turn, fixedOutline);
  state.rotations[piece] = turn;
  return true;
}

function assemblySurface(panel, work, set, disabled, fixedOutline, label) {
  const board = paint(panel, work);
  const labels = new Map(work.placed.flatMap((placement, piece) => placement ? [
    [piece, Math.min(...placementCells(panel, piece, placement.anchor, placement.rotation))],
  ] : []));
  const boards = [{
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
  }];
  const groups = disabled ? [] : [{
    label: `${label} 조각 받침`,
    controls: panel.pieces.map(({ piece, shape, tint }) => {
      const rotated = rotateShape(shape, work.rotations[piece]);
      const [grabX, grabY] = rotated.reduce((first, candidate) =>
        candidate[1] < first[1] || candidate[1] === first[1] && candidate[0] < first[0] ? candidate : first);
      return {
        label: `조각 ${piece + 1}`, detail: work.placed[piece] ? "판에 놓임" : undefined, tone: tint,
        shape: rotated, drag: { piece, set, grabX, grabY },
      };
    }),
  }, {
    label: "조각을 돌리거나 집어 들기",
    controls: panel.pieces.flatMap(({ piece }) => [
      { label: `${piece + 1}번 회전`, action: { type: "rotate", set, piece } },
      ...(work.placed[piece] ? [{ label: `${piece + 1}번 회수`, action: { type: "lift", set, piece } }] : []),
    ]),
  }];
  return { boards, groups };
}

function createMosaic(kind, options) {
  const panels = makeLayouts(kind, randomSource(options.seed));
  const game = racePlayers(options, () => ({ work: emptyLayout(panels), panel: 0 }));
  game.panels = panels;
  game.kind = kind;
  return game;
}

function mosaicView(game, id) {
  const player = game.players.find(entry => entry.id === id);
  const active = game.phase === "work" && !game.order.includes(id);
  const panelIndex = player.panel;
  const panel = game.panels[panelIndex];
  const labels = game.kind === "symmetric" ? ["청색 공방", "적색 공방", "녹색 공방"] : ["조립 틀"];
  const { boards, groups } = assemblySurface(panel, player.work[panelIndex], panelIndex, !active, game.kind !== "symmetric", labels[panelIndex]);
  if (game.panels.length > 1 && game.phase === "work") groups.unshift({
    label: "색 세트",
    controls: labels.map((label, set) => ({
      label, tone: set === panelIndex ? "amber" : "muted", action: { type: "panel", set },
      detail: symmetric(game.panels[set], player.work[set]) ? "대칭 완성" : undefined,
    })),
  });
  if (active) groups.push({ label: "완성 확인", controls: [{ label: "완성 버저", action: { type: "buzz" } }] });
  return {
    phase: game.phase, round: 1, title: personalStages[game.kind],
    help: player.message ?? (game.kind === "symmetric"
      ? "세 색의 조각을 각각 뒤집지 않고 돌려 놓으세요. 각 조립물이 하나로 이어지고 좌우가 대칭이어야 합니다."
      : "여덟 조각을 돌려 틀의 빈 곳을 메우세요. 조각을 옮기거나 회수해 다시 배치할 수 있습니다."),
    ...(active ? { dueAt: game.dueAt } : {}), boards: [...boards, raceStatus(game)], groups,
  };
}

function mosaicAction(game, id, data) {
  const player = game.players.find(entry => entry.id === id);
  if (!player || !data || game.phase !== "work") return false;
  if (data.type === "panel" && Number.isInteger(data.set) && game.panels[data.set]) {
    player.panel = data.set;
    return true;
  }
  if (game.order.includes(id)) return false;
  const fixed = game.kind !== "symmetric";
  if (data.type === "buzz") return checkRace(game, player, game.panels.every((panel, index) =>
    fixed ? player.work[index].placed.every(Boolean) : symmetric(panel, player.work[index])));
  if (!workAction(game.panels, player.work, data, fixed)) return false;
  player.message = undefined;
  return true;
}

function mosaicBot(game, player) {
  for (const [index, panel] of game.panels.entries()) {
    const state = player.work[index];
    const piece = state.placed.indexOf(null);
    if (piece === -1) continue;
    const { anchor, rotation } = panel.pieces[piece].solution;
    tryPlace(panel, state, piece, anchor, rotation, game.kind !== "symmetric");
    return;
  }
  mosaicAction(game, player.id, { type: "buzz" });
}

function raceAdvance(game, now, botMove) {
  while (game.phase === "work") {
    const player = game.players.filter(entry => entry.bot && !game.order.includes(entry.id))
      .sort((a, b) => a.next - b.next)[0];
    if (player && player.next <= Math.min(now, game.dueAt)) {
      botMove(game, player);
      player.next += playerCourses[botLevel(player, game.botDifficulty)] + game.random.int(0, 5000);
    } else {
      if (now >= game.dueAt) finishRace(game);
      break;
    }
  }
}

const magicSize = 7;
const magicTotal = 175;
const magicCells = magicSize ** 2;
const magicLines = [
  ...range(magicSize).map(y => range(magicSize).map(x => y * magicSize + x)),
  ...range(magicSize).map(x => range(magicSize).map(y => y * magicSize + x)),
  range(magicSize).map(index => index * (magicSize + 1)),
  range(magicSize).map(index => (index + 1) * (magicSize - 1)),
];

const magicSlopes = range(magicSize - 1).flatMap(x =>
  range(magicSize - 1).map(y => [x + 1, y + 1]).filter(([a, b]) => a !== b && (a + b) % magicSize !== 0));

function magicPattern(random) {
  const [a, b] = random.pick(magicSlopes);
  const [c, d] = random.pick(magicSlopes.filter(([x, y]) => (a * y - b * x) % magicSize !== 0));
  const major = random.shuffle(range(magicSize));
  const minor = random.shuffle(range(magicSize));
  return range(magicCells).map(cell => {
    const x = cell % magicSize;
    const y = Math.floor(cell / magicSize);
    return magicSize * major[(a * x + b * y) % magicSize] + minor[(c * x + d * y) % magicSize] + 1;
  });
}

function createMagic(options) {
  const random = randomSource(options.seed);
  const solution = magicPattern(random);
  const initiallyPlaced = options.difficulty === "easy" ? 14 : 0;
  const clues = new Set(random.shuffle(range(magicCells).filter(i => solution[i] > 1)).slice(0, initiallyPlaced));
  const game = racePlayers(options, () => ({
    cells: solution.map((value, index) => value === 1 || clues.has(index) ? value : null),
  }));
  game.kind = "magic";
  game.solution = solution;
  game.dueAt = options.now + 60 * 60 * 1000;
  return game;
}

function magicView(game, id) {
  const player = game.players.find(entry => entry.id === id);
  const active = game.phase === "work" && !game.order.includes(id);
  const used = new Set(player.cells);
  const surface = player.cells.map((block, cell) => ({
    text: block, tone: block === 1 ? "amber" : block ? "ivory" : "mosaic-recess",
    ...(active && block !== 1 ? { drop: { type: "place", cell } } : {}),
    ...(active && block && block !== 1 ? { drag: { block } } : {}),
  }));
  return {
    title: personalStages.magic, phase: game.phase, round: 1, ...(active ? { dueAt: game.dueAt } : {}),
    help: player.message ?? "숫자 블록 1~49로 모든 가로·세로와 두 대각선을 175로 맞추세요. 1번 블록은 붙박이입니다.",
    boards: [{ label: "7×7 시험판", columns: 7, style: "mosaic", cells: surface }, raceStatus(game)],
    groups: active ? [{
      label: "숫자 블록",
      controls: range(magicCells).map(index => index + 1).filter(block => !used.has(block))
        .map(block => ({ label: String(block), tone: "ivory", drag: { block } })),
    }, {
      label: "시험판 조작",
      controls: [
        { label: "블록 보관함", detail: "끌어와 판에서 회수", tone: "muted", drop: { type: "retrieve" } },
        { label: "시험판 검증", action: { type: "buzz" } },
      ],
    }] : [],
  };
}

function magicAction(game, id, data) {
  const player = game.players.find(entry => entry.id === id);
  if (!player || !data || game.phase !== "work" || game.order.includes(id)) return false;
  if (data.type === "buzz") {
    return checkRace(game, player, player.cells.every(Boolean) &&
      magicLines.every(line => sum(line.map(index => player.cells[index])) === magicTotal));
  }
  const { block, cell } = data;
  if (!Number.isInteger(block) || block <= 1 || block > magicCells) return false;
  const previous = player.cells.indexOf(block);
  if (data.type === "retrieve") {
    if (previous === -1) return false;
    player.cells[previous] = null;
    return true;
  }
  if (data.type !== "place" || !Number.isInteger(cell) || cell < 0 || cell >= magicCells || player.cells[cell] === 1) return false;
  if (previous !== -1) player.cells[previous] = player.cells[cell];
  player.cells[cell] = block;
  player.message = undefined;
  return true;
}

function magicBot(game, player) {
  const cell = player.cells.findIndex((value, index) => value !== game.solution[index]);
  if (cell === -1) magicAction(game, player.id, { type: "buzz" });
  else magicAction(game, player.id, { type: "place", cell, block: game.solution[cell] });
}

const vaultPanel = (random) => layout(
  random.pick(vaultPaths),
  [2, 1, 3, 2, 3, 3, 2, 2, 2, 2, 1, 1], 6, 6, random,
);

function createVault(options) {
  const game = racePlayers(options, () => ({ work: null }));
  game.phase = "door";
  game.panels = [vaultPanel(game.random)];
  game.work = emptyLayout(game.panels);
  game.dueAt = options.now + 25 * 60 * 1000;
  game.position = 26;
  let position = game.position;
  const passage = new Set([position]);
  for (const step of game.random.shuffle([-6, -6, -6, -6, 1, 1, 1])) {
    position += step;
    passage.add(position);
  }
  const obstacles = range(30).filter(cell => !passage.has(cell));
  const number = options.difficulty === "hard" ? 16 : options.difficulty === "easy" ? 8 : 13;
  game.shelves = new Set(game.random.shuffle(obstacles).slice(0, number));
  return game;
}

function closeVault(game, won, message) {
  game.phase = "finished";
  const id = game.players[0].id;
  game.result = { scores: { [id]: won ? 1 : 0 }, messages: { [id]: message } };
  game.message = message;
}

function vaultAdjacent(a, b) {
  return Math.abs(a % 6 - b % 6) + Math.abs(Math.floor(a / 6) - Math.floor(b / 6)) === 1;
}

function vaultRoute(game) {
  const routes = [[game.position]];
  const seen = new Set([game.position]);
  for (let index = 0; index < routes.length; index += 1) {
    const route = routes[index];
    const current = route.at(-1);
    if (current === 5) return route[1];
    for (const cell of [current - 1, current + 1, current - 6, current + 6]) {
      if (cell < 0 || cell >= 30 || !vaultAdjacent(current, cell) || seen.has(cell) || game.shelves.has(cell)) continue;
      routes.push([...route, cell]);
      seen.add(cell);
    }
  }
  return null;
}

function vaultAction(game, id, move) {
  if (!move || game.phase === "finished" || game.players[0].id !== id) return false;
  if (move.type === "leave") {
    closeVault(game, false, "통로를 닫고 돌아왔습니다.");
  } else if (game.phase === "door" && move.type === "inspect") {
    if (move.part === "socket") game.phase = "key";
    else if (["panel", "pedestal"].includes(move.part)) game.message = "표면에 움직이는 부분이 없습니다. 거치대 아래에 덮개가 있습니다.";
    else return false;
  } else if (game.phase === "key") {
    if (move.type === "unlock") {
      if (!game.work[0].placed.every(Boolean)) return false;
      game.phase = "chamber";
      game.message = undefined;
    } else if (!workAction(game.panels, game.work, move, true)) return false;
  } else if (game.phase === "chamber" && move.type === "walk") {
    if (!Number.isInteger(move.cell) || move.cell < 0 || move.cell >= 30 || !vaultAdjacent(game.position, move.cell)) return false;
    if (game.shelves.has(move.cell)) closeVault(game, false, "돌탑의 종이 울렸습니다.");
    else if (move.cell === 5) closeVault(game, true, "종을 울리지 않고 토큰을 회수했습니다.");
    game.position = move.cell;
  } else return false;
  return true;
}

function vaultView(game) {
  const common = { phase: game.phase, round: 1, title: "생활동 비밀금고", ...(game.result ? {} : { dueAt: game.dueAt }) };
  const exit = { label: "통로 닫고 돌아가기", action: { type: "leave" }, tone: "muted" };
  if (game.phase === "door") return {
    ...common, help: game.message ?? "벽과 거치대를 살펴서 열쇠 홈을 찾으세요.",
    boards: [{ label: "생활동 정비 벽", columns: 3, style: "vault-wall", cells: [
      { text: "벽 패널", tone: "stone", action: { type: "inspect", part: "panel" } },
      { text: "송풍기 거치대", tone: "stone", action: { type: "inspect", part: "socket" } },
      { text: "선반", tone: "stone", action: { type: "inspect", part: "pedestal" } },
    ] }],
  };
  if (game.phase === "key" || game.phase === "finished" && !game.work[0].placed.every(Boolean)) {
    const { boards, groups } = assemblySurface(game.panels[0], game.work[0], 0, Boolean(game.result), true, "벽면 열쇠 홈");
    if (!game.result) groups.push({ label: "금고 통로", controls: [
      { label: "맞물린 열쇠 삽입", action: { type: "unlock" }, disabled: !game.work[0].placed.every(Boolean) }, exit,
    ] });
    return { ...common, help: game.message ?? "열쇠 홈에 열두 블록을 맞물려 조립하세요.", boards, groups };
  }
  const cells = range(30).map(cell => ({
    text: cell === game.position ? "현재" : cell === 5 ? "토큰" : "",
    tone: game.shelves.has(cell) ? "red" : cell === 5 ? "amber" : cell === game.position ? "mint" : "mosaic-recess",
    detail: game.shelves.has(cell) ? "종을 건 돌탑" : undefined,
    ...(!game.result && vaultAdjacent(game.position, cell) ? { action: { type: "walk", cell } } : {}),
  }));
  return {
    ...common, help: game.message ?? "통로의 안전한 칸으로 한 걸음씩 이동하세요. 종을 건 돌탑을 지나가면 시험이 끝납니다.",
    boards: [{ label: "토큰과 돌탑", columns: 6, style: "vault-wall", cells }],
    groups: game.result ? [] : [{ label: "금고 통로", controls: [exit] }],
  };
}

function vaultAdvance(game, now) {
  const player = game.players[0];
  while (!game.result && player.bot && player.next <= Math.min(now, game.dueAt)) {
    if (game.phase === "door") vaultAction(game, player.id, { type: "inspect", part: "socket" });
    else if (game.phase === "key") {
      const piece = game.work[0].placed.indexOf(null);
      if (piece === -1) vaultAction(game, player.id, { type: "unlock" });
      else {
        const { anchor, rotation } = game.panels[0].pieces[piece].solution;
        tryPlace(game.panels[0], game.work[0], piece, anchor, rotation, true);
      }
    } else {
      const safe = vaultRoute(game);
      if (safe === null) closeVault(game, false, "통로가 닫혔습니다.");
      else vaultAction(game, player.id, { type: "walk", cell: safe });
    }
    player.next += playerCourses[botLevel(player, game.botDifficulty)];
  }
  if (!game.result && now >= game.dueAt) closeVault(game, false, "금고 시간이 끝났습니다.");
}

export const pieceMatches = {
  "piece-fit": {
    create: options => createMosaic("piece-fit", options), view: mosaicView, act: mosaicAction,
    advance: (game, now) => raceAdvance(game, now, mosaicBot), leave: raceLeave,
  },
  symmetric: {
    create: options => createMosaic("symmetric", options), view: mosaicView, act: mosaicAction,
    advance: (game, now) => raceAdvance(game, now, mosaicBot), leave: raceLeave,
  },
  magic: {
    create: createMagic, view: magicView, act: magicAction,
    advance: (game, now) => raceAdvance(game, now, magicBot), leave: raceLeave,
  },
  vault: { create: createVault, view: vaultView, act: vaultAction, advance: vaultAdvance },
};
