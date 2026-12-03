import { botDueAt } from "../bot-level.mjs";
import { range } from "../toolkit.mjs";
import { advanceGarden, createGarden, gardenActor, playGarden } from "../garden.mjs";
import { createQuiz } from "../../public/puzzles.js";
import { GARDEN_TILES, PARK_WIDTH, PARK_HEIGHT, gardenPlacement, gardenTerrain, parkCell, tileFootprint } from "../../public/garden-rules.js";
import { rectangles } from "./arena.mjs";
import { cardMatches } from "./private-cards.mjs";
import { advanceGroup, board, cell, control, finish, int, makeGame, stage } from "./economy-shared.mjs";

const ballots = [
  { title: "첫 봉투", choices: ["성과 약속", "위험 보험"], details: ["상위 구역으로 가면 피스 1개.", "그 밖의 구역으로 가면 피스 2개."] },
  { title: "네모 세기 참가 방식", choices: ["팀 테이블", "개인 테이블"], details: ["같은 선택끼리 세 명까지 짝을 이룹니다. 사각형 승부에서 팀 점수를 받습니다.", "혼자 참가하고 성적에 따라 7점 또는 −3점을 받습니다."] },
  { title: "네모 세기 정산", choices: ["대표 보상 · 개인 도전", "균등 보상 · 개인 안전"], details: ["팀에서는 선두 몫을 늘립니다. 개인은 변동이 큰 보상을 받습니다.", "팀에서는 보상을 함께 나눕니다. 개인은 1점을 확정합니다."] },
  { title: "시장 공동기금", choices: ["공동기금", "내 몫"], details: ["과반이 모으면 공동 보상으로 2점과 피스 1개를 받습니다.", "내 점수가 즉시 5점 올라갑니다."] },
  { title: "딜러룸 제안", choices: ["점수 받기", "배치 규칙 미리 보기"], details: ["즉시 5점을 받습니다.", "다음 두 선택의 조건과 보상 정보를 내 화면에서 먼저 읽습니다."] },
  { title: "공원 배치 태세", choices: ["공격", "수비"], details: ["성공한 잔디 점수를 두 배로 받습니다. 실패하면 3점을 잃습니다.", "기본 배치 점수와 안전 보장 1점을 받습니다."] },
  { title: "공원 이웃", choices: ["상호 협력", "견제"], details: ["협력석의 짝과 타일이 맞닿으면 변마다 1점.", "배치에 성공하고 성공자 수가 절반 이하면 4점."] },
  { title: "공원 설치물", choices: ["가로수", "맨홀"], details: ["가로수 1개를 먼저 놓을 자리를 정합니다.", "보너스 맨홀과 벌점 맨홀을 공원에 하나씩 놓습니다."] },
  { title: "피스 기금", choices: ["피스 1개 납부", "피스 보존"], details: ["절반 이상 함께 내면 하위 위험석을 한 자리 줄입니다.", "피스는 남지만 공동 보상에는 기여하지 않습니다."] },
  { title: "마지막 카드 대결", choices: ["점수 순 사다리", "우선권 순 사다리"], details: ["누적 점수로 첫 대진을 정합니다.", "첫 승부에서 받은 우선권으로 첫 대진을 정합니다."] },
];

function create(options) {
  const game = makeGame(options);
  game.seed = options.seed;
  game.events = [];
  game.features = [];
  game.priority = game.random.shuffle(game.players.map(row => row.id));
  game.rank = [];
  game.pairs = [];
  game.fee = false;
  for (const player of game.players) Object.assign(player, { points: 5, tokens: 1, choices: [], cube: false, team: null });
  vote(game, 0, options.now);
  return game;
}

const playerFor = (game, id) => game.players.find(row => row.id === id);
const orderOf = (game, id) => {
  const hit = game.rank.indexOf(id);
  return hit === -1 ? game.rank.length + game.priority.indexOf(id) : hit;
};
const rankedPlayers = game => [...game.players].sort((a, b) => b.points - a.points || orderOf(game, a.id) - orderOf(game, b.id));

function note(game, text) {
  game.events.push(text);
  if (game.events.length > 12) game.events.shift();
}

function vote(game, index, now) {
  game.ballot = index;
  game.round = index + 1;
  stage(game, "vote", now, 44000);
}

function beginCubes(game, now) {
  game.cubes = createQuiz(game.seed, { rounds: 1, difficulty: game.difficulty })[0];
  stage(game, "cubes", now, 65000);
}

function nest(game, type, descriptor, now, extras = {}) {
  const players = game.players.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty, gameScores: [] }));
  const setup = { players, seed: game.random.int(1, 2147483647), difficulty: game.difficulty, rounds: 3, now,
    botDifficulty: game.botDifficulty, ...extras };
  game.child = { type, descriptor, state: descriptor.create(setup) };
  stage(game, type, now, 90000);
}

function settleVotes(game, now) {
  const index = game.ballot;
  const a = game.players.filter(row => row.choices[index] === 0);
  note(game, ballots[index].title + " · " + a.length + ":" + (game.players.length - a.length));
  if (index === 0) return beginCubes(game, now);
  if (index === 1) {
    const team = a.sort((first, next) => orderOf(game, first.id) - orderOf(game, next.id)).slice(0, 12);
    for (const [seat, row] of team.entries()) {
      if (game.players.length >= 3 && team.length > 1 && (seat % 3 !== 0 || seat + 1 < team.length)) row.team = (seat / 3 | 0) + 1;
    }
    nest(game, "rectangles", rectangles, now);
    for (const row of game.players) {
      if (game.child.state.phase === "teams") rectangles.act(game.child.state, row.id, { type: "join", team: row.team === null ? "solo" : row.team - 1 }, now);
    }
    return;
  }
  if (index === 2) {
    for (const row of game.players) {
      if (row.team === null) row.points += row.choices[2] ? 1 : row.rect > .5 ? 4 : -2;
      else {
        const team = game.players.filter(other => other.team === row.team);
        const center = team.filter(other => other.choices[2] === 1).length > team.length / 2;
        if (center) row.points += row.rect > .5 ? 2 : 1;
        else if (row.id === team[0].id) row.points += row.rect > .5 ? 4 : -2;
      }
    }
  }
  if (index === 3) {
    const common = a.length > game.players.length / 2;
    for (const row of game.players) {
      if (row.choices[index]) row.points += 5;
      else if (common) { row.points += 2; row.tokens += 1; }
    }
  }
  if (index === 4) for (const row of a) row.points += 5;
  if (index === 6) {
    const partners = [...a].sort((first, next) => orderOf(game, first.id) - orderOf(game, next.id));
    for (let position = 0; position + 1 < partners.length; position += 2) {
      game.pairs.push([partners[position].id, partners[position + 1].id]);
    }
  }
  if (index === 7) {
    const manholes = game.players.filter(row => row.choices[7] === 1);
    const trees = a;
    game.install = [
      ...manholes.map(row => ({ id: row.id, kind: "plus" })),
      ...manholes.map(row => ({ id: row.id, kind: "minus" })),
      ...trees.map(row => ({ id: row.id, kind: "tree" })),
    ];
    game.installAt = 0;
    return installNext(game, now);
  }
  if (index === 8) {
    let paid = 0;
    for (const row of a) if (row.tokens > 0) { row.tokens -= 1; paid += 1; }
    game.fee = paid >= Math.ceil(game.players.length / 2);
    note(game, "피스 기금 " + paid + "개 · " + (game.fee ? "위험석 감소" : "정원 유지"));
  }
  if (index === 9) {
    if (game.players.length < 2) return settleMatch(game, now);
    const initialLadder = (a.length >= game.players.length / 2
      ? rankedPlayers(game)
      : [...game.players].sort((first, next) => orderOf(game, first.id) - orderOf(game, next.id))).map(row => row.id);
    return nest(game, "poker", cardMatches["memory-hands"], now, { initialLadder });
  }
  vote(game, index + 1, now);
}

function settleRectangles(game, now) {
  for (const row of game.players) row.rect = game.child.state.result.scores[row.id] ?? 0;
  for (const row of game.players) {
    const success = row.team === null ? row.rect : Math.max(...game.players.filter(other => other.team === row.team).map(other => other.rect));
    row.points += success > .5 ? 7 : row.team === null ? -3 : -2;
  }
  game.child = null;
  vote(game, 2, now);
}

function setupGarden(game, now) {
  const players = game.players.map(row => ({ ...row, gameScores: [row.points] }));
  game.garden = createGarden(players, game.random.int(1, 2147483647), game.difficulty, game.botDifficulty, now);
  game.garden.features = game.features;
  game.rotation = 0;
  stage(game, "garden", now, 90000);
}

function installNext(game, now) {
  if (game.installAt >= game.install.length) return setupGarden(game, now);
  stage(game, "landscape", now, 35000);
}

function borderOf(piece) {
  if (!piece) return new Set();
  return new Set(tileFootprint(piece.tile, piece.rotation).filter(square => square.mark !== "o")
    .map(({ x, y }) => (x + piece.x) + "," + (y + piece.y)));
}

function adjacency(a, b) {
  let count = 0;
  for (const point of a) {
    const [x, y] = point.split(",").map(Number);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (b.has((x + dx) + "," + (y + dy))) count += 1;
    }
  }
  return count;
}

function settleGarden(game, now) {
  const planted = game.garden.seats.filter(row => row.status === "placed").length;
  for (const [a, b] of game.pairs) {
    const bonus = adjacency(borderOf(game.garden.placements.find(piece => piece.id === a)),
      borderOf(game.garden.placements.find(piece => piece.id === b)));
    playerFor(game, a).points += bonus;
    playerFor(game, b).points += bonus;
  }
  for (const seat of game.garden.seats) {
    const row = playerFor(game, seat.id);
    const success = seat.status === "placed";
    if (row.choices[5] === 0) row.points += success ? seat.points * 2 : -3;
    else row.points += seat.points + 1;
    if (row.choices[6] === 1 && success && planted <= Math.ceil(game.players.length / 2)) row.points += 4;
  }
  note(game, "잔디 배치 완료 · " + planted + "명 성공");
  vote(game, 8, now);
}

function settleMatch(game, now) {
  const ranking = rankedPlayers(game);
  const upper = Math.max(1, Math.ceil(ranking.length / 3));
  const bottom = game.fee ? 1 : 2;
  for (const [index, row] of ranking.entries()) {
    row.zone = index < upper ? "전망실" : index >= ranking.length - bottom ? "하위석" : "다음 대진석";
    if (row.zone === "전망실" && row.choices[0] === 0) row.tokens += 1;
    else if (row.zone !== "전망실" && row.choices[0] === 1) row.tokens += 2;
  }
  const standings = ranking.map((row, index) => ({ ...row, value: ranking.length - index }));
  finish(game, standings, row => row.zone + " · " + row.points + "점 · 피스 " + row.tokens + "개", now);
}

function syncGarden(game, now) {
  if (game.garden.phase === "finished") {
    settleGarden(game, now);
  } else {
    game.rotation = 0;
    game.turn += 1;
  }
}

function act(game, id, move, now) {
  const player = playerFor(game, id);
  if (!player || !move) return false;
  if (game.phase === "vote" && move.type === "vote" && int(move.choice, 0, 1) &&
      player.choices[game.ballot] === undefined && (game.ballot !== 8 || move.choice === 1 || player.tokens > 0)) {
    player.choices[game.ballot] = move.choice;
    if (game.players.every(row => row.choices[game.ballot] !== undefined)) settleVotes(game, now);
    return true;
  }
  if (game.phase === "cubes" && move.type === "count" && int(move.value, 1, 250) && !player.cube) {
    if (move.value === game.cubes.answer) {
      player.cube = true;
      game.rank.push(id);
      note(game, player.name + " · 우선권 " + game.rank.length + "위");
      if (game.players.every(row => row.cube)) vote(game, 1, now);
    } else player.cubeError = true;
    return true;
  }
  if (game.phase === "landscape" && move.type === "feature" && int(move.x, 0, PARK_WIDTH - 1) &&
      int(move.y, 0, PARK_HEIGHT - 1) && parkCell(move.x, move.y) && game.install[game.installAt].id === id &&
      !game.features.some(row => row.x === move.x && row.y === move.y)) {
    game.features.push({ x: move.x, y: move.y, kind: game.install[game.installAt].kind });
    game.installAt += 1;
    installNext(game, now);
    return true;
  }
  if (game.phase === "garden" && gardenActor(game.garden)?.id === id) {
    const garden = game.garden;
    if (move.type === "turn-tile" && garden.phase === "place") {
      game.rotation = (game.rotation + 1) % 4;
      return true;
    }
    const action = move.type === "place-tile" ? { action: "place", x: move.x, y: move.y, rotation: game.rotation } :
      move.type === "pick-tile" ? { action: "choose", tile: move.tile } :
      move.type === "pass-tile" ? { action: "pass" } : null;
    if (!action || !playGarden(garden, action, now)) return false;
    syncGarden(game, now);
    return true;
  }
  if (game.child && ["rectangles", "poker"].includes(game.phase)) {
    const child = game.child;
    const before = child.state.turn;
    const round = child.state.round;
    const phase = child.state.phase;
    if (!child.descriptor.act(child.state, id, move, now)) return false;
    if (child.state.result) finishChild(game, now);
    else if (before !== child.state.turn || round !== child.state.round || phase !== child.state.phase) game.turn += 1;
    return true;
  }
  return false;
}

function finishChild(game, now) {
  if (game.phase === "rectangles") settleRectangles(game, now);
  else {
    for (const row of game.players) row.points += Math.round((game.child.state.result.scores[row.id] ?? 0) * 8);
    note(game, "카드 대결 순위 보너스 정산");
    settleMatch(game, now);
  }
}

function advance(game, now) {
  for (let index = 0; index < 75 && game.phase !== "finished"; index += 1) {
    const turn = game.turn;
    if (game.phase === "vote") {
      advanceGroup(game, now, row => row.choices[game.ballot] === undefined, (_match, row, at, bot) => {
        const choice = game.ballot === 8 && !row.tokens ? 1 : bot ? game.random.int(0, 1) : 1;
        act(game, row.id, { type: "vote", choice }, at);
      });
    } else if (game.phase === "cubes") {
      for (const [index, player] of game.players.entries()) {
        if (player.bot && !player.cube && now >= botDueAt(game, player) + index * 300) {
          act(game, player.id, { type: "count", value: game.cubes.answer }, botDueAt(game, player) + index * 300);
          if (game.phase !== "cubes") break;
        }
      }
      if (game.phase === "cubes" && now >= game.dueAt) vote(game, 1, game.dueAt);
    } else if (game.phase === "landscape") {
      const installer = playerFor(game, game.install[game.installAt].id);
      const at = installer.bot ? botDueAt(game, installer) : game.dueAt;
      if (now >= at) {
        const open = range(PARK_WIDTH * PARK_HEIGHT).map(position => ({ x: position % PARK_WIDTH, y: position / PARK_WIDTH | 0 }))
          .filter(({ x, y }) => parkCell(x, y) && !game.features.some(cell => cell.x === x && cell.y === y));
        const feature = game.random.pick(open);
        if (feature) act(game, installer.id, { type: "feature", ...feature }, at);
      }
    } else if (game.phase === "garden") {
      const before = game.garden.turn;
      advanceGarden(game.garden, now);
      if (before !== game.garden.turn) syncGarden(game, now);
    } else if (game.child) {
      const child = game.child;
      const before = child.state.turn;
      const round = child.state.round;
      const phase = child.state.phase;
      child.descriptor.advance?.(child.state, now);
      if (child.state.result) finishChild(game, now);
      else if (before !== child.state.turn || round !== child.state.round || phase !== child.state.phase) {
        game.turn += 1;
        if (child.state.dueAt > now) break;
      }
    }
    if (turn === game.turn) break;
  }
}

function fieldInfo(game, self) {
  const garden = game.garden;
  const actor = garden ? gardenActor(garden) : game.install[game.installAt];
  const local = actor?.id === self;
  const terrain = gardenTerrain(game.features, garden?.placements ?? []);
  const owned = garden?.placements.flatMap(placement => tileFootprint(placement.tile, placement.rotation)
    .filter(square => square.mark !== "o").map(square => [square.x + placement.x + "," + (square.y + placement.y),
      { ...placement, mark: square.mark }])) ?? [];
  const pieceCells = new Map(owned);
  let tilePattern;
  if (garden?.phase === "place" && local) {
    const shape = tileFootprint(actor.tile, game.rotation).filter(square => square.mark !== "o").map(({ x, y }) => [x, y]);
    tilePattern = board("내 타일 · " + actor.tile + "점", 1, [{
      ...cell("잔디 타일을 집기", null, "mint"), shape, drag: { type: "place-tile" },
    }]);
    tilePattern.style = "mosaic";
  }
  const surface = { ...board("공유 공원 판", PARK_WIDTH, range(PARK_WIDTH * PARK_HEIGHT).map(index => {
    const x = index % PARK_WIDTH;
    const y = index / PARK_WIDTH | 0;
    if (!parkCell(x, y)) return cell("", null, "blocked");
    const feature = terrain.get(index);
    const piece = pieceCells.get(x + "," + y);
    const legal = local && (game.phase === "landscape" && !feature ||
      garden?.phase === "place" && gardenPlacement(actor.tile, game.rotation, x, y, terrain).valid);
    const text = piece ? piece.mark === "@" ? playerFor(game, piece.id).name : "" : feature === "tree" ? "수목" :
      feature === "plus" ? "+1" : feature === "minus" ? "−1" : "";
    const tone = piece ? "mint" : feature === "tree" ? "wood" :
      feature === "plus" ? "gold" : feature === "minus" ? "red" : legal ? "target" : "paper";
    const action = legal ? { type: garden ? "place-tile" : "feature", x, y } : undefined;
    return { ...cell(text, null, tone, action), ...(action && garden && { drop: { x, y } }) };
  })), style: "mosaic" };
  const groups = [];
  if (local && garden?.phase === "choose") groups.push({ label: "선택한 타일의 숫자가 배치 순서와 기본 점수입니다",
    controls: GARDEN_TILES.map(tile => ({
      ...control(tile.value + "점 타일", { type: "pick-tile", tile: tile.value }, null, "mint"),
      shape: tile.cells.filter(square => square.mark !== "o").map(({ x, y }) => [x, y]),
    })) });
  if (local && garden?.phase === "place") groups.push({ label: "타일 배치", controls: [
    control("90° 회전", { type: "turn-tile" }, game.rotation * 90 + "°"),
    control("이번 배치 패스", { type: "pass-tile" }),
  ] });
  return { boards: [...(tilePattern ? [tilePattern] : []), surface], groups,
    help: !actor ? "공원 설치를 마쳤습니다." : playerFor(game, actor.id).name + " 차례 · " +
      (garden ? garden.phase === "choose" ? "잔디 타일 공개 선택" : "타일을 끌어 놓거나 가능한 기준 칸을 누르세요." :
        actor.kind === "tree" ? "가로수를 놓을 칸" : actor.kind === "plus" ? "+1 맨홀을 놓을 칸" : "−1 맨홀을 놓을 칸") };
}

function view(game, id, now) {
  const player = playerFor(game, id);
  const leaderboard = board("공개 점수판", 4, rankedPlayers(game).map(row => cell(row.name,
    row.points + "점 · 피스 " + row.tokens + "개" + (row.zone ? " · " + row.zone : "") +
    (row.team ? " · " + row.team + "팀" : "") + (game.phase === "vote" && row.choices[game.ballot] !== undefined ? " · 선택 봉인" : ""), "gold")));
  const history = board("최근 선택 결과", 3, game.events.slice(-6).map(text => cell(text, null, "paper")));
  const result = { title: "양자택일", phase: game.phase, dueAt: game.dueAt, boards: [leaderboard, history], groups: [] };
  if (game.phase === "vote") {
    const ballot = ballots[game.ballot];
    result.title += " · " + (game.ballot + 1) + "번 선택 · " + ballot.title;
    if (player.choices[game.ballot] === undefined) {
      result.groups.push({ label: "비공개 봉투", controls: ballot.choices.map((choice, index) => ({
        ...control(choice, { type: "vote", choice: index }, ballot.details[index], index ? "mint" : "gold"),
        ...(game.ballot === 8 && index === 0 && !player.tokens && { disabled: true }),
      })) });
    }
    if (player.choices[4] === 1 && game.ballot < 6) {
      result.boards.push(board("내가 받은 딜러룸 정보", 2, [ballots[5], ballots[6]].map(next =>
        cell(next.title, next.details.join(" / "), "purple"))));
    }
    result.help = "각자 선택을 봉인하면 결과를 공개합니다. 점수와 피스, 좌석 우선권은 다음 경기로 이어집니다.";
  } else if (game.phase === "cubes") {
    const height = game.cubes.board;
    const layers = Math.max(...height.flat());
    result.title = "우선권 경기 · 큐브 세기";
    result.boards = [...range(layers).reverse().map(layer => ({ ...board((layer + 1) + "층", height.length,
      height.flat().map(count => cell("", count > layer ? "큐브" : null, count > layer ? "stone" : "blocked"))), style: "mosaic" })), leaderboard, history];
    result.help = player.cube ? "우선권 " + (game.rank.indexOf(id) + 1) + "위." :
      player.cubeError ? "오답입니다. 다시 셀 수 있습니다." : "층별 투영에 있는 모든 큐브 수를 세세요.";
    if (!player.cube) result.entry = { label: "큐브 수", type: "number", min: 1, max: 250, action: { type: "count" }, field: "value", submitLabel: "수 말하기" };
  } else if (game.phase === "landscape" || game.phase === "garden") {
    result.title = "공원 경기 · " + (game.phase === "landscape" ? "설치물 놓기" : "잔디 깔기");
    const field = fieldInfo(game, id);
    result.boards = [...field.boards, leaderboard, history];
    result.groups = field.groups;
    result.help = field.help;
    result.dueAt = game.garden?.dueAt ?? game.dueAt;
  } else if (game.child && ["rectangles", "poker"].includes(game.phase)) {
    const child = game.child.descriptor.view(game.child.state, id, now);
    return { ...child, title: "양자택일 · " + child.title, phase: game.phase, boards: [...(child.boards ?? []), leaderboard, history] };
  } else if (game.phase === "finished") {
    result.title = "양자택일 · 최종 구역";
  }
  return result;
}

export const either = { minimumPlayers: 2, create, act, advance, view };
