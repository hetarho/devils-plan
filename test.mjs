import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { createRoulette, playTurn, rouletteView } from "./games/roulette.mjs";
import { advanceWallBoard, createWallBoard, playWallBoard, wallBoardView } from "./games/wall-board.mjs";
import { createGameQuiz, memoryDuration } from "./games/engine.mjs";
import { matches } from "./games/matches/registry.mjs";
import { GAMES, GAME_BY_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID } from "./public/catalog.js";
import { GOMOKU_SIZE, gomokuOptions, gomokuWins } from "./public/gomoku-rules.js";
import { gardenPlacement, gardenTerrain, PARK_WIDTH, PARK_HEIGHT, parkCell } from "./public/garden-rules.js";
import { PIECE_BONUS } from "./public/pieces.js";
import { createGameServer, failRequest } from "./server.mjs";
import { createQuiz, DIFFICULTIES, GAME_ID, ROUND_OPTIONS } from "./public/puzzles.js";

test("generated solid assemblies have the correct count and inspectable layers", () => {
  for (const [difficulty, { size, height, min, max }] of Object.entries(DIFFICULTIES)) {
    for (let seed = 0; seed < 120; seed += 1) {
      const rounds = ROUND_OPTIONS[seed % ROUND_OPTIONS.length];
      const quiz = createQuiz(seed, { difficulty, rounds });
      assert.equal(quiz.length, rounds);
      for (const { board, answer } of quiz) {
        assert.equal(board.length, size);
        assert.ok(board.every(row => row.length === size));
        const cells = board.flat();
        assert.ok(cells.every(cell => Number.isInteger(cell) && cell >= 0 && cell <= height));
        assert.equal(answer, cells.reduce((total, cell) => total + cell, 0));
        assert.ok(answer >= min && answer <= max);
        for (let level = 1; level <= height; level += 1) {
          const columns = board.map((_, z) => board.map(row => row[z]));
          for (const line of [...board, ...columns]) {
            assert.ok(!line.map(cell => Number(cell >= level)).join("").match(/10+1/));
          }
        }
      }
    }
  }
});

async function roomClient(t, clock) {
  const server = createGameServer({ clock }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const site = `http://127.0.0.1:${server.address().port}`;

  return async function request(path, payload, token, expected = 200) {
    const response = await fetch(site + "/api/rooms" + path, {
      method: payload === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${path} ${JSON.stringify(payload)}: ${data.message ?? ""}`);
    return data;
  };
}

test("room discovery, solo capacity, unlimited cube retries, live rankings and countdown", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  assert.deepEqual(await request(""), []);
  const settings = { game: GAME_ID, title: "가족 퍼즐방", difficulty: "easy", rounds: 3, capacity: 2 };
  await request("", { ...settings, capacity: 17, name: "방장" }, null, 400);
  await request("", { ...settings, difficulty: "toString", name: "방장" }, null, 400);
  const owner = await request("", { ...settings, name: "방장" }, null, 201);
  const path = "/" + owner.state.code;
  assert.deepEqual(owner.state.settings, { ...settings, games: [GAME_ID], startingPieces: 0 });
  assert.deepEqual(await request(""), [{ code: owner.state.code, title: settings.title, stage: "lobby", players: 1, capacity: 2 }]);
  const guest = await request(path + "/join", { name: "친구" }, null, 201);
  await request(path + "/join", { name: "세 번째" }, null, 409);
  await request(path, undefined, undefined, 403);
  await request(path + "/start", {}, guest.token, 403);
  let hostView = await request(path + "/start", {}, owner.token);
  assert.equal((await request(""))[0].stage, "question");
  assert.equal(hostView.gameDifficulty, "easy");

  for (let round = 0; round < settings.rounds; round += 1) {
    const guestView = await request(path, undefined, guest.token);
    assert.deepEqual(hostView.puzzle, guestView.puzzle);
    assert.equal(hostView.startedAt, guestView.startedAt);
    assert.equal(guestView.puzzle.answer, undefined);
    await request(path + "/answer", { round, value: 0 }, guest.token, 400);
    const value = hostView.puzzle.board.flat().reduce((count, stack) => count + stack, 0);
    const incorrect = await request(path + "/answer", { round, value: 1 }, owner.token);
    assert.equal(incorrect.stage, "question");
    assert.equal(incorrect.submitted, false);
    assert.match(incorrect.feedback.message, /틀렸어요/);
    assert.equal((await request(path, undefined, guest.token)).feedback, null);
    const pending = await request(path + "/answer", { round, value }, owner.token);
    assert.equal(pending.stage, "question");
    assert.equal((await request(path, undefined, guest.token)).players[0].solveRank, 1);
    await request(path + "/answer", { round, value: value + 1 }, owner.token, 409);
    await request(path + "/reveal", { round }, owner.token, 409);
    await request(path + "/next", { round }, owner.token, 409);
    const countdown = await request(path + "/answer", { round, value }, guest.token);
    assert.equal(countdown.stage, "countdown");
    assert.equal(countdown.nextAt, now + 3000);
    assert.equal(countdown.puzzle.answer, value);
    assert.deepEqual(countdown.players.map(player => player.solveRank), [1, 2]);
    assert.deepEqual(countdown.players.map(player => player.score), [round + 1, (round + 1) / 2]);
    now += 2999;
    assert.equal((await request(path, undefined, owner.token)).stage, "countdown");
    now += 1;
    hostView = await request(path, undefined, owner.token);
    await request(path + "/next", { round }, owner.token, 409);
  }
  assert.equal(hostView.stage, "finished");
  const again = await request(path + "/rematch", {}, owner.token);
  assert.equal(again.stage, "lobby");
  assert.deepEqual(again.settings, { ...settings, games: [GAME_ID], startingPieces: 0 });
  assert.ok(again.players.every(player => player.score === 0 && !player.submitted));

  const solo = await request("", { ...settings, title: "혼자 연습", capacity: 1, name: "연습" }, null, 201);
  const soloPath = "/" + solo.state.code;
  await request(soloPath + "/join", { name: "친구" }, null, 409);
  assert.equal((await request(soloPath + "/start", {}, solo.token)).stage, "question");
});

test("every selectable game has its own cover artwork", async () => {
  const owners = new Map();
  for (const game of GAMES) {
    const image = await readFile(new URL(`./public${game.cover}`, import.meta.url));
    const digest = createHash("sha256").update(image).digest("hex");
    assert.ok(!owners.has(digest), `${game.name} shares a cover with ${owners.get(digest)}`);
    owners.set(digest, game.name);
  }
});

test("every catalogue entry starts its own game and former substitutes reject answer submission", async t => {
  const request = await roomClient(t);
  assert.equal(GAMES.length, 27);
  assert.equal(new Set(GAMES.map(game => game.id)).size, GAMES.length);
  assert.equal(matches.size, 21);
  const dedicated = new Map([[GOMOKU_ID, "gomoku"], [HEAVY_ID, "heavy"], [ROULETTE_ID, "roulette"], [WALL_ID, "wall"]]);
  for (const { id, minSeats, seats } of GAMES) {
    const { state, token } = await request("", { title: id, name: "방장" }, undefined, 201);
    const path = "/" + state.code;
    if (minSeats === 2) {
      await request(path + "/start", { game: id }, token, 409);
      await request(path + "/seats", { slot: 2, occupied: true }, token);
    }
    const started = await request(path + "/start", { game: id, difficulty: "normal", rounds: 3 }, token);
    assert.equal(started.gameId, id);
    assert.equal(started.players.length, minSeats);
    assert.ok(seats >= minSeats);
    if (matches.has(id)) {
      assert.equal(matches.get(id).minimumPlayers ?? 1, minSeats, id);
      assert.ok(started.match.title, id);
      assert.equal(started.puzzle, undefined, id);
    } else if (dedicated.has(id)) assert.ok(started[dedicated.get(id)]);
    else {
      assert.ok(started.puzzle);
      assert.equal(started.roundLimit, id === GAME_ID ? 1 : 3, id);
    }
    const board = started.match ?? started[dedicated.get(id)];
    const position = { gameIndex: started.gameIndex, matchId: started.matchId };
    if (board) {
      assert.equal((await request(path + "/answer", { ...position, round: 0, value: 3 }, token, 409)).code, "stale_turn", id);
      const stale = await request(path + "/turn", { ...position, turn: "stale", value: { type: "move" } }, token, 409);
      assert.equal(stale.code, "stale_turn", id);
      const rejected = await request(path + "/turn", { ...position, turn: board.turn, value: [] }, token, 400);
      assert.equal(rejected.code, "invalid_move", id);
      assert.match(rejected.message, /화면에서 다시 선택/, id);
    }
    await request(path + "/leave", {}, token);
  }
});

test("all converted matches settle with a full table at both normal and hard difficulty", () => {
  for (const [id, rules] of matches) {
    const players = Array.from({ length: GAME_BY_ID.get(id).seats }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
    for (const [seed, difficulty] of [[413, "normal"], [1024, "hard"]]) {
      const game = rules.create({ players, seed, difficulty, botDifficulty: difficulty, rounds: 5, now: 1000 });
      let now = 1000;
      for (let step = 0; !game.result && step < 1100; step += 1) {
        const dueAt = rules.view(game, players[0].id, now).dueAt;
        now += Math.max(3000, Math.min(15000, Number.isFinite(dueAt) ? dueAt - now : 5000));
        rules.advance(game, now);
      }
      assert.ok(game.result, `${id} ${difficulty} ended in ${game.phase}`);
      if (id === "branch-choice") {
        assert.equal(game.garden.seats.length, 16);
        assert.equal(game.garden.events.filter(event => event.action === "choose").length, 16);
        assert.equal(game.garden.events.filter(event => event.action === "place" || event.action === "pass").length, 16);
        assert.ok(game.garden.placements.length > 0);
      }
      for (const player of players) {
        const score = game.result.scores[player.id];
        assert.ok(Number.isFinite(score) && score >= 0 && score <= 1, `${id} ${difficulty} score for ${player.id}`);
      }
      assert.ok(rules.view(game, players[0].id, now).title);
    }
  }
});

test("normal counting and flag rounds use a larger field than easy", () => {
  const cubeSizes = Object.keys(DIFFICULTIES).map(difficulty => createGameQuiz(GAME_ID, 849, { rounds: 1, difficulty })[0].view.board.length);
  const flagSizes = Object.keys(DIFFICULTIES).map(difficulty => createGameQuiz("flag-memory", 849, { rounds: 1, difficulty })[0].view.input.options.length);
  for (const values of [cubeSizes, flagSizes]) assert.ok(values[0] < values[1] && values[1] < values[2]);
});

test("repeated seeds avoid recent cubes and flags while retaining a valid observation set", () => {
  const cubeHistory = [];
  const cubes = { difficulty: "easy", rounds: 1, cubeHistory };
  const first = createGameQuiz(GAME_ID, 230, cubes);
  const second = createGameQuiz(GAME_ID, 230, cubes);
  assert.notDeepEqual(first[0].view.board, second[0].view.board);

  const flagHistory = [];
  for (let round = 0; round < 5; round += 1) {
    const [puzzle] = createGameQuiz("flag-memory", 250, { difficulty: "normal", rounds: 1, flagHistory });
    const images = new Set(puzzle.view.memory.flatMap(slide => slide.grids.flatMap(grid => grid.cells.map(cell => cell.image))));
    const shownAnswers = puzzle.view.grids[0].cells.filter(cell => images.has(cell.image));
    assert.equal(images.size, 10);
    assert.equal(puzzle.view.grids[0].cells.length, 25);
    // The broadcast board holds five of the ten flags that were shown, never all of them.
    assert.equal(shownAnswers.length, 5);
    assert.deepEqual(new Set(shownAnswers.map(cell => cell.action)), new Set(puzzle.sample));
    assert.equal(new Set(flagHistory.flat()).size, flagHistory.flat().length);
  }
});

test("the same lobby deals sixty distinct spot scenes across twenty games", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token } = await request("", { title: "장면 검증", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const scenes = new Set();
  let lastTheme;
  async function expire(room) {
    now = room.match.dueAt;
    return request(path, undefined, token);
  }
  for (let match = 0; match < 20; match += 1) {
    let room = await request(path + "/start", { game: "spot-diff" }, token);
    for (let round = 0; round < 3; round += 1) {
      const board = room.match.boards[0];
      const empty = board.cells.flatMap((cell, index) => cell.image ? [] : [index]);
      const key = board.scene + "/" + empty.join(",");
      assert.ok(!scenes.has(key), key);
      assert.notEqual(board.scene, lastTheme);
      scenes.add(key);
      lastTheme = board.scene;
      for (const phase of ["curtain", "mark", round === 2 ? "finished" : "review"]) {
        room = await expire(room);
        assert.equal(room.match.phase, phase);
      }
      if (round < 2) room = await expire(room);
    }
    assert.equal(room.stage, "finished");
    await request(path + "/rematch", {}, token);
  }
  assert.equal(scenes.size, 60);
});

test("computer seats use a separate difficulty across puzzle rounds, roulette, and rematch", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const settings = {
    games: [GAME_ID, ROULETTE_ID], title: "봇 연습", name: "컴퓨터 1", rounds: 3, capacity: 4,
    difficulty: "hard", botDifficulty: "easy",
  };
  for (const botDifficulty of ["random", "toString", null]) {
    await request("", { ...settings, botDifficulty }, undefined, 400);
  }
  for (const botDifficulty of ["beginner", "normal", "hard", "expert"]) {
    const created = await request("", { ...settings, botDifficulty }, undefined, 201);
    assert.equal(created.state.settings.botDifficulty, botDifficulty);
  }
  const { state, token } = await request("", settings, undefined, 201);
  const path = "/" + state.code;
  assert.equal(state.players.length, 1);
  assert.equal(state.settings.botDifficulty, "easy");
  await request(path + "/seats", { slot: 2, occupied: true }, token);
  await request(path + "/seats", { slot: 4, occupied: true }, token);
  let room = await request(path + "/start", {}, token);
  assert.equal(room.gameDifficulty, "hard");
  assert.equal(room.puzzle.board.length, DIFFICULTIES.hard.size);
  assert.deepEqual(room.players.map(player => player.name), ["컴퓨터 1", "컴퓨터 2", "컴퓨터 3"]);
  assert.deepEqual(room.players.map(player => player.bot), [false, true, true]);
  await request(path, undefined, undefined, 403);
  for (let round = 0; round < 3; round += 1) {
    const step = await request(path + "/answer", { gameIndex: 0, round, value: cubeCount(room.puzzle) }, token);
    assert.equal(step.stage, "question");
    now = step.startedAt + 11500;
    const waiting = await request(path, undefined, token);
    assert.ok(waiting.players.filter(player => player.bot).every(player => !player.submitted));
    now = step.startedAt + 20000;
    room = await request(path, undefined, token);
    if (room.stage === "countdown") {
      now = room.nextAt;
      room = await request(path, undefined, token);
    }
  }
  assert.equal(room.stage, "reveal");
  assert.equal(room.players.filter(player => player.bot && player.gameScores[0] > 0).length, 2);

  room = await request(path + "/next", { gameIndex: 0, round: 2 }, token);
  assert.equal(room.roulette.seats.filter(seat => seat.bot).length, 2);
  assert.ok(room.players.filter(player => player.bot).every(player => room.roulette.seats.some(seat => seat.id === player.id)));
  while (room.stage === "question") {
    now = room.roulette.dueAt;
    room = await request(path, undefined, token);
  }
  await request(path + "/next", { gameIndex: 1, round: 0 }, token);
  const again = await request(path + "/rematch", {}, token);
  assert.equal(again.players.length, 3);
  assert.deepEqual(again.players.map(player => player.slot), [1, 2, 4]);
  assert.equal(again.settings.botDifficulty, "easy");
  assert.equal(again.settings.difficulty, "hard");
  await request(path + "/join", { name: "친구" }, undefined, 201);
});

test("roulette tools are turn-bound, shared actions are public, and private tools are redacted", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token: host } = await request("", {
    game: ROULETTE_ID, title: "룰렛", name: "방장", rounds: 3, capacity: 6, difficulty: "normal",
  }, undefined, 201);
  const path = "/" + state.code;
  const { state: guestState, token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  for (const slot of [3, 4, 5, 6]) await request(path + "/seats", { slot, occupied: true }, host);
  let room = await request(path + "/start", {}, host);
  assert.equal(room.roulette.credits, 16);
  assert.equal(room.roulette.tileCount, 6);
  assert.equal(room.roulette.seats.filter(seat => seat.bot).length, 4);
  assert.ok(room.roulette.seats.every(seat => !("credits" in seat)));
  // Seats are drawn, so wait for the host's turn instead of assuming the host opens the match.
  const waitFor = async id => {
    while (room.roulette.activeId !== id) {
      now = room.roulette.dueAt;
      room = await request(path, undefined, host);
    }
  };
  await waitFor(state.selfId);
  const first = { gameIndex: 0, turn: room.roulette.turn, value: { tool: "private", tile: 5 } };
  const unavailable = await request(path + "/turn", first, guest, 409);
  assert.equal(unavailable.code, "unavailable_move");
  assert.match(unavailable.message, /내 차례에만/);
  await request(path + "/turn", { ...first, value: { tool: ["private"], tile: 5 } }, host, 400);
  room = await request(path + "/turn", first, host);
  assert.equal(room.roulette.credits, 14);
  assert.deepEqual(room.roulette.log.at(-1).tiles.map(tile => tile.tile), [6, 1]);
  const peer = await request(path, undefined, guest);
  assert.deepEqual(peer.roulette.log.at(-1), { turn: first.turn, actor: state.selfId, name: "방장", label: "비공개 행동" });
  await request(path + "/turn", first, host, 409);
  await waitFor(guestState.selfId);
  const publicTurn = { gameIndex: 0, turn: room.roulette.turn, value: { tool: "public", tile: 0 } };
  const result = await request(path + "/turn", publicTurn, guest);
  room = await request(path, undefined, host);
  assert.deepEqual(room.roulette.log.at(-1), result.roulette.log.at(-1));
  assert.equal(room.roulette.log.at(-1).tiles.length, 2);
  await waitFor(state.selfId);
  const beforeRotation = room.roulette.seats.map(seat => seat.tile);
  room = await request(path + "/turn", { gameIndex: 0, turn: room.roulette.turn, value: { tool: "rotate2" } }, host);
  assert.deepEqual(room.roulette.seats.map(seat => seat.tile), beforeRotation.map(tile => ((tile - 1 + 4) % 6) + 1));
  while (room.stage === "question") {
    now = room.roulette.dueAt;
    room = await request(path, undefined, host);
  }
  assert.equal(room.roulette.result.length, 6);
  assert.equal(room.roulette.result.filter(seat => !seat.survived).length, 2);
  assert.equal((await request(path + "/next", { gameIndex: 0, round: 0 }, host)).stage, "finished");
});

test("roulette rotates the first seat each round and counts skipped seats in the order", () => {
  const people = Array.from({ length: 6 }, (_, index) => ({ id: String(index), name: String(index) }));
  const game = createRoulette(people, 4, "normal", 0);
  const order = [
    [0, 1, 2, 3, 4, 5],
    [1, 2, 3, 4, 5, 0],
    [2, 3, 4, 5, 0, 1],
    [3, 4, 5, 0, 1, 2],
    [4, 5, 0, 1, 2, 3],
  ];
  const first = game.seats[0].id;
  const peer = game.seats[1].id;
  while (!game.result && game.turn <= order.length * people.length) {
    const actor = game.seats[game.current].id;
    playTurn(game, actor === first ? { tool: "rotate2" } : { tool: "public", tile: 0 }, 0);
  }
  const selfView = rouletteView(game, first);
  assert.deepEqual(selfView.log.map(event => event.actor), order.flat().map(index => game.seats[index].id));
  assert.equal(selfView.round, 6);
  assert.equal(selfView.activeId, game.seats[5].id);
  assert.deepEqual(selfView.log.filter(event => event.tool === "pass").map(event => event.turn), [27]);
  assert.deepEqual(rouletteView(game, peer).log[26], {
    turn: 27, actor: first, name: game.seats[0].name, label: "비공개 행동",
  });
});

test("roulette exchange combines different players' deposits and keeps them private", () => {
  const people = Array.from({ length: 6 }, (_, index) => ({ id: String(index), name: String(index) }));
  const game = createRoulette(people, 9, "normal", 0);
  const first = game.seats[0];
  const second = game.seats[1];
  const before = [...game.hazards];
  const tile = before.findIndex((penalty, i) => penalty !== before[(i + 1) % before.length]);
  playTurn(game, { tool: "swap", tile, amount: 3 }, 0);
  assert.deepEqual(game.hazards, before);
  playTurn(game, { tool: "swap", tile, amount: 3 }, 0);
  assert.equal(game.pool, 0);
  assert.equal(game.hazards[tile], !before[tile]);
  // The exchange only swaps the two tiles: the seat that made it is told which pair moved, not what they hold.
  const own = rouletteView(game, second.id).log[1];
  assert.deepEqual([own.swapped, own.pair, own.tiles], [true, [tile + 1, (tile + 1) % 6 + 1], undefined]);
  assert.equal(rouletteView(game, first.id).log[1].label, "비공개 행동");
});

test("flag observation hides the answer grid and saved selections score at the deadline", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token } = await request("", {
    game: "flag-memory", title: "국기", name: "방장", rounds: 3, capacity: 1, difficulty: "normal",
  }, undefined, 201);
  const path = "/" + state.code;
  const observing = await request(path + "/start", {}, token);
  const images = observing.puzzle.memory.flatMap(slide => slide.grids.flatMap(board => board.cells.map(cell => cell.image)));
  assert.equal(new Set(images).size, 10);
  assert.equal(images.length, 30);
  assert.deepEqual(observing.puzzle.input.options, []);
  assert.deepEqual(observing.puzzle.grids, []);
  // Thirty seconds of flags and the broadcast's five-second wait.
  assert.equal(memoryDuration(observing.puzzle), 35000);

  now += 35000;
  const choosing = await request(path, undefined, token);
  assert.equal(choosing.puzzle.phase, "choose");
  assert.deepEqual(choosing.puzzle.memory, []);
  const options = choosing.puzzle.grids[0].cells;
  assert.equal(options.length, 25);
  const target = options.find(cell => images.includes(cell.image));
  const decoy = options.find(cell => !images.includes(cell.image));
  const value = [target.action, decoy.action];
  await request(path + "/draft", { round: 0, value }, token);
  assert.deepEqual((await request(path, undefined, token)).puzzle.draft, value);
  now += 60000;
  const reveal = await request(path, undefined, token);
  assert.equal(reveal.stage, "reveal");
  assert.equal(reveal.feedback.points, 0.2);
  assert.equal(reveal.puzzle.grids[0].cells.find(cell => cell.image === target.image).result, "matched");
  await request(path + "/answer", { round: 0, value }, token, 409);
});

test("three flag rounds expose real points and invite only the bottom tie to one tiebreak", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token: host } = await request("", { title: "국기 결정전", name: "선두" }, undefined, 201);
  const path = "/" + state.code;
  const { token: a } = await request(path + "/join", { name: "동점 A" }, undefined, 201);
  const { token: b } = await request(path + "/join", { name: "동점 B" }, undefined, 201);
  let match = await request(path + "/start", { game: "flag-memory", rounds: 7 }, host);
  const position = () => ({ round: match.round, matchId: match.matchId });
  async function observe() {
    const images = new Set(match.puzzle.memory.flatMap(slide => slide.grids.flatMap(board => board.cells.map(cell => cell.image))));
    now += memoryDuration(match.puzzle);
    const { puzzle } = await request(path, undefined, host);
    return puzzle.grids[0].cells.find(cell => images.has(cell.image)).action;
  }
  for (let round = 0; round < 3; round += 1) {
    assert.equal(match.round, round);
    assert.equal(match.roundLimit, 3);
    const choice = await observe();
    await request(path + "/answer", { ...position(), value: [choice] }, host);
    now += 60000;
    match = await request(path, undefined, host);
    assert.deepEqual(match.players.map(player => player.flagHits), [round + 1, 0, 0]);
    match = await request(path + "/next", position(), host);
  }
  assert.equal(match.flagTiebreak, "watching");
  assert.equal((await request(path, undefined, a)).flagTiebreak, "playing");
  const choice = await observe();
  await request(path + "/draft", { ...position(), value: [choice] }, host, 409);
  await request(path + "/answer", { ...position(), value: [choice] }, host, 409);
  await request(path + "/answer", { ...position(), value: [choice] }, a);
  now += 60000;
  match = await request(path, undefined, b);
  assert.deepEqual(match.players.map(player => player.flagTieHits), [undefined, 1, 0]);
  assert.equal((await request(path + "/next", position(), host)).stage, "finished");
});

test("random difficulty is shared for each game and cleared for a rematch", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const games = [GAME_ID, "flag-memory"];
  const { state, token: host } = await request("", {
    games, title: "랜덤 대결", difficulty: "random", rounds: 3, capacity: 2, name: "방장",
  }, undefined, 201);
  const path = "/" + state.code;
  const { token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  assert.equal(state.settings.difficulty, "random");
  assert.equal(state.gameDifficulty, undefined);

  let room = await request(path + "/start", {}, host);
  for (const [gameIndex, id] of games.entries()) {
    const level = room.gameDifficulty;
    assert.ok(Object.hasOwn(DIFFICULTIES, level));
    for (let round = 0; round < 3; round += 1) {
      assert.equal(room.gameId, id);
      assert.equal(room.gameDifficulty, level);
      const peer = await request(path, undefined, guest);
      assert.deepEqual(peer.puzzle, room.puzzle);
      assert.equal(peer.gameDifficulty, level);
      const position = { gameIndex, round };
      if (id === GAME_ID) {
        const value = cubeCount(room.puzzle);
        await request(path + "/answer", { ...position, value }, host);
        await request(path + "/answer", { ...position, value }, guest);
        now += 3000;
        room = await request(path, undefined, host);
        if (round === 2) room = await request(path + "/next", position, host);
      } else {
        now += memoryDuration(room.puzzle);
        room = await request(path, undefined, host);
        const value = room.puzzle.input.options.slice(0, room.puzzle.input.min).map(option => option.value);
        await request(path + "/answer", { ...position, value }, host);
        await request(path + "/answer", { ...position, value }, guest);
        room = await request(path + "/next", position, host);
      }
    }
  }
  assert.equal(room.stage, "finished");
  const again = await request(path + "/rematch", {}, host);
  assert.equal(again.stage, "lobby");
  assert.equal(again.settings.difficulty, "random");
  assert.equal(again.gameDifficulty, undefined);
  const restarted = await request(path + "/start", {}, host);
  assert.ok(Object.hasOwn(DIFFICULTIES, restarted.gameDifficulty));
  assert.equal(restarted.puzzle.board.length, DIFFICULTIES[restarted.gameDifficulty].size);
});

function cubeCount(puzzle) {
  return puzzle.board.flat().reduce((total, stack) => total + stack, 0);
}

function observedFlagCodes(puzzle) {
  return new Set(puzzle.memory.flatMap(slide => slide.grids.flatMap(grid => grid.cells.map(cell => cell.image.split("/").at(-1).replace(".png", "")))));
}

function flagChoices(puzzle, seen, correct) {
  return puzzle.input.options.filter(option => seen.has(option.value) === correct).slice(0, puzzle.input.max).map(option => option.value);
}

test("earned pieces carry to the next game and optional spending affects rankings once", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const settings = {
    games: [GAME_ID, "flag-memory"], title: "피스 검증", difficulty: "easy",
    rounds: 3, capacity: 3, startingPieces: 1, name: "방장",
  };
  for (const invalid of [-1, 11, 1.5, null, "1"]) {
    await request("", { ...settings, startingPieces: invalid }, undefined, 400);
  }
  const { state, token: host } = await request("", settings, undefined, 201);
  const path = "/" + state.code;
  const { token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  const { token: other } = await request(path + "/join", { name: "가족" }, undefined, 201);
  const book = (token, gameIndex, use, expected) => request(path + "/pieces", { gameIndex, use }, token, expected);
  const step = (action, token, position, value, expected) => request(path + "/" + action, { ...position, value }, token, expected);
  const balances = view => view.players.map(player => player.pieces);
  const rewards = view => view.players.map(player => player.piecesEarned);

  await book(guest, 0, true);
  const booked = await book(guest, 0, true);
  assert.deepEqual(balances(booked), [1, 1, 1]);
  assert.equal(booked.players[1].pieceReserved, true);
  assert.equal((await book(guest, 0, false)).players[1].pieceReserved, false);

  let room = await request(path + "/start", {}, host);
  assert.deepEqual(balances(room), [1, 1, 1]);
  await book(guest, 0, true, 409);
  for (let round = 0; round < 3; round += 1) {
    const position = { gameIndex: 0, round };
    const correct = cubeCount(room.puzzle);
    await step("answer", host, position, correct);
    await step("answer", guest, position, correct);
    await step("answer", other, position, correct);
    await book(host, 1, true, 409);
    now += 3000;
    room = await request(path, undefined, host);
    if (round < 2) assert.deepEqual(rewards(room), [0, 0, 0]);
  }

  assert.equal(room.pieceTarget, 1);
  assert.deepEqual(rewards(room), [2, 1, 0]);
  assert.deepEqual(balances(room), [3, 2, 1]);
  await step("answer", host, { gameIndex: 0, round: 2 }, 1, 409);
  await book(host, 0, true, 409);
  assert.deepEqual(balances(await book(host, 1, true)), [3, 2, 1]);
  room = await step("next", host, { gameIndex: 0, round: 2 });
  assert.deepEqual(balances(room), [2, 2, 1]);
  assert.deepEqual(rewards(room), [0, 0, 0]);
  assert.deepEqual(room.players.map(player => player.pieceBonus), [PIECE_BONUS, 0, 0]);
  assert.ok(room.players.every(player => !player.pieceReserved));

  for (let round = 0; round < 3; round += 1) {
    const position = { gameIndex: 1, round };
    const seen = observedFlagCodes(room.puzzle);
    now += memoryDuration(room.puzzle);
    room = await request(path, undefined, host);
    const correct = flagChoices(room.puzzle, seen, true);
    const wrong = flagChoices(room.puzzle, seen, false);
    await step("answer", host, position, round === 0 ? correct : wrong);
    await step("answer", guest, position, round === 0 ? correct : wrong);
    room = await step("answer", other, position, wrong);
    room = await step("next", host, position);
  }
  assert.equal(room.stage, "finished");
  assert.deepEqual(room.players.map(player => player.gameScores), [[100, 33 + PIECE_BONUS], [67, 33], [33, 0]]);
  assert.deepEqual(room.players.map(player => player.totalScore), [133 + PIECE_BONUS, 100, 33]);
  assert.deepEqual(balances(room), [4, 3, 1]);
  assert.equal(room.pieceTarget, null);
  const rematch = await request(path + "/rematch", {}, host);
  assert.deepEqual(balances(rematch), [1, 1, 1]);
  assert.ok(rematch.players.every(player => !player.pieceBonus && !player.piecesEarned && !player.pieceReserved));
});

test("a score bonus is capped at 100 and joint winners receive the same pieces", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token: host } = await request("", {
    game: "flag-memory", title: "공동 순위 검증", difficulty: "easy", rounds: 3, capacity: 2, startingPieces: 1, name: "방장",
  }, undefined, 201);
  const path = "/" + state.code;
  const { token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  await request(path + "/pieces", { gameIndex: 0, use: true }, host);
  let room = await request(path + "/start", {}, host);
  for (let round = 0; round < 3; round += 1) {
    const seen = observedFlagCodes(room.puzzle);
    now += memoryDuration(room.puzzle);
    room = await request(path, undefined, host);
    const value = flagChoices(room.puzzle, seen, true);
    await request(path + "/answer", { round, value }, host);
    await request(path + "/answer", { round, value }, guest);
    room = await request(path + "/next", { round }, host);
  }
  assert.equal(room.stage, "finished");
  assert.deepEqual(room.players.map(player => player.totalScore), [100, 100]);
  assert.deepEqual(room.players.map(player => player.piecesEarned), [2, 2]);
  assert.deepEqual(room.players.map(player => player.pieces), [2, 3]);
});

function matchMove(room, value) {
  return { gameIndex: room.gameIndex, matchId: room.matchId, turn: room.match.turn, value };
}

test("equation seal errors explain the invalid equation and preserve the private draft", async t => {
  const request = await roomClient(t, () => 0);
  const { state, token: host } = await request("", { title: "수식 신호등", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const { token: guest } = await request(path + "/join", { name: "참가자" }, undefined, 201);
  let room = await request(path + "/start", { game: "equation-code" }, host);
  for (const token of "3^3/13=40") {
    room = await request(path + "/turn", matchMove(room, { type: "tile", token }), host);
  }
  const invalid = await request(path + "/turn", matchMove(room, { type: "lock" }), host, 400);
  assert.equal(invalid.code, "invalid_move");
  assert.match(invalid.message, /등호로 나눈 식을 계산했을 때 모두 같은 값/);
  assert.equal(room.match.entry.submitLabel, "입력한 수식 봉인");
  const after = await request(path, undefined, host);
  assert.equal(after.match.phase, "seal");
  assert.equal(after.match.boards.find(board => board.label === "내 조립 슬롯").cells.map(cell => cell.text).join(""), "3^3÷13=40");
  assert.doesNotMatch((await request(path, undefined, guest)).match.help, /등식이 성립하지/);
  const sealed = await request(path + "/turn", matchMove(after, { type: "lock", value: "3^3+13=40" }), host);
  assert.equal(sealed.match.entry, undefined);
  assert.equal(sealed.match.boards.find(board => board.label === "내 봉인 수식").cells.map(cell => cell.text).join(""), "3^3+13=40");
});

test("rejected board moves explain the rule, and stale actions leave the board alone", async t => {
  const request = await roomClient(t, () => 0);
  const { state, token: host } = await request("", { title: "울타리", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const { token: guest } = await request(path + "/join", { name: "참가자" }, undefined, 201);
  const room = await request(path + "/start", { game: "loop-fence" }, host);
  const diagonal = await request(path + "/turn", matchMove(room, { type: "edge", from: 0, to: 2 }), host, 400);
  assert.equal(diagonal.code, "invalid_move");
  assert.match(diagonal.message, /가로나 세로로 바로 이웃/);
  const stale = await request(path + "/turn", { ...matchMove(room, { type: "edge", from: 0, to: 1 }), turn: "stale" }, host, 409);
  assert.equal(stale.code, "stale_turn");
  assert.deepEqual((await request(path, undefined, host)).match, room.match);
  assert.doesNotMatch((await request(path, undefined, guest)).match.help, /가로나 세로로 바로 이웃한 두 점/);
  const accepted = await request(path + "/turn", matchMove(room, { type: "edge", from: 0, to: 1 }), host);
  assert.notDeepEqual(accepted.match, room.match);
});

function gardenMove(room, move) {
  return matchMove(room, { type: "garden", gardenTurn: room.match.garden.turn, move });
}

function rectangleAnswer(board) {
  const size = board.columns;
  const tiles = board.cells.map(cell => Number(cell.text ?? 0));
  const target = Number(board.label.match(/합이 (-?\d+)/)[1]);
  let hits = 0;
  for (let top = 0; top < size; top += 1) for (let left = 0; left < size; left += 1) {
    for (let bottom = top; bottom < size; bottom += 1) for (let right = left; right < size; right += 1) {
      let total = 0;
      for (let row = top; row <= bottom; row += 1) {
        total += tiles.slice(row * size + left, row * size + right + 1).reduce((sum, value) => sum + value, 0);
      }
      if (total === target) hits += 1;
    }
  }
  return hits;
}

function firstPlacement(view, tile, rotation = 0) {
  const terrain = gardenTerrain(view.features, view.placements);
  for (let y = 0; y < PARK_HEIGHT; y += 1) {
    for (let x = 0; x < PARK_WIDTH; x += 1) {
      if (gardenPlacement(tile, rotation, x, y, terrain).valid) return { action: "place", x, y, rotation };
    }
  }
}

test("open lobby seats stay empty unless the host adds a bot, and game choice follows the group", async t => {
  const request = await roomClient(t);
  const { state, token: host } = await request("", { title: "공원 모임", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  assert.equal(state.settings.capacity, 16);
  assert.equal(state.gameId, undefined);
  await request(path + "/start", {}, host, 400);
  await request(path + "/seats", { slot: 16, occupied: true }, host);
  const { token: guest, state: joined } = await request(path + "/join", { name: "친구" }, undefined, 201);
  assert.deepEqual(joined.players.map(player => player.slot), [1, 16, 2]);
  await request(path + "/seats", { slot: 9, occupied: true }, guest, 403);
  await request(path + "/start", { game: "card-program" }, host, 409);
  await request(path + "/seats", { slot: 1, occupied: false }, host, 409);
  await request(path + "/seats", { slot: 16, occupied: false }, host);
  for (const difficulty of ["random", "toString", null, undefined]) await request(path + "/bot-level", { difficulty }, host, 400);
  await request(path + "/bot-level", { difficulty: "expert" }, host);
  await request(path + "/bot-level", { difficulty: "hard" }, host);
  const match = await request(path + "/start", { game: "branch-choice" }, host);
  assert.equal(match.players.length, 2);
  assert.equal(match.settings.botDifficulty, "hard");
  assert.ok(match.players.every(seat => !seat.bot));
});

test("Either Or is the Garden entry point, with shared installation, draft and placement", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state: owner, token: host } = await request("", { title: "공원", name: "방장" }, undefined, 201);
  const path = "/" + owner.code;
  const { state: friend, token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  const tokens = new Map([[owner.selfId, host], [friend.selfId, guest]]);
  await request(path + "/start", { game: "garden" }, host, 400);
  await request("", { title: "공원 단독", name: "방장", game: "garden" }, undefined, 400);
  let room = await request(path + "/start", { game: "branch-choice" }, host);
  const act = async (action, token) => { room = await request(path + "/turn", matchMove(room, action), token); };
  const vote = async () => {
    for (const token of tokens.values()) await act({ type: "vote", choice: 1 }, token);
  };
  await vote();
  // The cube stage sends the pile itself, as stack heights, for the turning 3D view.
  const cubes = room.match.cube.board.flat().reduce((sum, height) => sum + height, 0);
  // The cube stage closes as soon as all but one seat has the answer, and that order is the priority order.
  await act({ type: "count", value: cubes }, host);
  assert.match(room.match.title, /선택 2/);
  await request(path + "/turn", matchMove(room, { type: "count", value: cubes }), guest, 400);
  await vote();
  for (let puzzle = 0; puzzle < 2; puzzle += 1) {
    const count = rectangleAnswer(room.match.boards.find(board => /합이/.test(board.label)));
    await act({ type: "buzz" }, host);
    await request(path + "/turn", matchMove(room, { type: "buzz" }), guest, 400);
    await act({ type: "say", value: count }, host);
    now = room.match.dueAt;
    room = await request(path, undefined, host);
  }
  for (let choice = 3; choice <= 5; choice += 1) await vote();
  const turn = (room, move, token = tokens.get(room.match.garden.activeId), status = 200) =>
    request(path + "/turn", gardenMove(room, move), token, status);
  assert.equal(room.puzzle, undefined);
  assert.equal(Array.from({ length: PARK_HEIGHT * PARK_WIDTH }, (_, i) => parkCell(i % PARK_WIDTH, Math.floor(i / PARK_WIDTH))).filter(Boolean).length, 114);
  assert.equal(room.match.garden.phase, "choose");
  // The seat with fewer points (the guest lost the rectangle game) drafts first.
  const chooser = room.match.garden.activeId;
  assert.equal(chooser, friend.selfId);
  const other = [...tokens.keys()].find(id => id !== chooser);
  await turn(room, { action: "choose", tile: 3 }, tokens.get(other), 400);
  await turn(room, { action: "choose", tile: 5 }, tokens.get(chooser), 400);
  room = await turn(room, { action: "choose", tile: 3 });
  assert.equal(room.match.garden.seats.find(seat => seat.id === chooser).tile, 3);
  room = await turn(room, { action: "choose", tile: 3 });
  assert.equal(room.match.garden.phase, "stance");
  assert.deepEqual(room.match.garden.features, []);
  // Choices 6 to 8 are sealed by both seats at once: neither answer moves the turn or shows to the other seat.
  const [attacker, defender] = [chooser, other];
  assert.deepEqual(room.match.garden.pending.toSorted(), [chooser, other].toSorted());
  const sealed = room.match.garden.turn;
  room = await turn(room, { action: "decide", value: "attack" }, tokens.get(attacker));
  assert.equal(room.match.garden.turn, sealed);
  assert.equal(room.match.garden.seats.find(seat => seat.id === attacker).stance, "attack");
  await turn(room, { action: "decide", value: "defend" }, tokens.get(attacker), 400);
  const waiting = await request(path, undefined, tokens.get(defender));
  assert.equal(waiting.match.garden.seats.find(seat => seat.id === attacker).stance, undefined);
  assert.equal(waiting.match.garden.activeId, defender);
  room = await turn(waiting, { action: "decide", value: "defend" }, tokens.get(defender));
  assert.equal(room.match.garden.phase, "alliance");
  for (const id of tokens.keys()) room = await turn(room, { action: "decide", value: "rival" }, tokens.get(id));
  assert.equal(room.match.garden.phase, "equipment");
  room = await turn(room, { action: "decide", value: "tree" }, tokens.get(other));
  room = await turn(room, { action: "decide", value: "manholes" }, tokens.get(chooser));
  assert.equal(room.match.garden.phase, "install");
  assert.equal(room.match.garden.feature, "plus");
  assert.equal(room.match.garden.activeId, chooser);
  await turn(room, { action: "install", x: 2, y: 0 }, tokens.get(other), 400);
  room = await turn(room, { action: "install", x: 2, y: 0 });
  assert.equal(room.match.garden.activeId, chooser);
  assert.equal(room.match.garden.feature, "minus");
  await turn(room, { action: "install", x: 2, y: 0 }, tokens.get(chooser), 400);
  room = await turn(room, { action: "install", x: 3, y: 0 });
  assert.equal(room.match.garden.activeId, other);
  assert.equal(room.match.garden.feature, "tree");
  room = await turn(room, { action: "install", x: 4, y: 0 });
  assert.deepEqual(room.match.garden.features.map(({ id, kind }) => [id, kind]), [[chooser, "plus"], [chooser, "minus"], [other, "tree"]]);
  assert.equal(room.match.garden.phase, "place");
  const firstActor = room.match.garden.activeId;
  const secondActor = firstActor === chooser ? other : chooser;
  const first = firstPlacement(room.match.garden, 3, 1);
  if (firstActor === attacker) await turn(room, { ...first, trim: [1] }, tokens.get(attacker), 400);
  room = await turn(room, firstActor === defender ? { ...first, trim: [1] } : first);
  const peer = await request(path, undefined, tokens.get(secondActor));
  assert.deepEqual(peer.match.garden.placements, room.match.garden.placements);
  assert.equal(peer.match.garden.placements[0].rotation, 1);
  await turn(room, first, tokens.get(secondActor), 400);
  await request(path + "/answer", { round: 0, value: 3, matchId: room.matchId }, host, 409);
  const second = firstPlacement(room.match.garden, 3, 2);
  room = await turn(room, secondActor === defender ? { ...second, trim: [1] } : second);
  assert.equal(room.match.garden.phase, "finished");
  assert.equal(room.match.garden.placements.length, 2);
  assert.deepEqual(room.match.garden.placements.find(piece => piece.id === defender).trim, [1]);
  // Tile 3 scores double for the attacker; both seats placed (limit 1 of 2), so the check bonus lapses.
  assert.equal(room.match.garden.seats.find(seat => seat.id === attacker).points, 6);
  assert.equal(room.match.garden.seats.find(seat => seat.id === defender).points, 3);
  assert.equal(room.match.garden.rivalBonus, false);
  now = room.match.dueAt;
  room = await request(path, undefined, host);
  assert.match(room.match.title, /선택 9/);
});

test("two bot seats use different levels during the same match and keep their choices in the lobby", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token } = await request("", { title: "봇 난이도", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  await request(path + "/seats", { slot: 2, occupied: true }, token);
  await request(path + "/seats", { slot: 3, occupied: true }, token);
  await request(path + "/bot-level", { slot: 1, difficulty: "hard" }, token, 409);
  for (const difficulty of ["random", "toString", "mythic"]) await request(path + "/bot-level", { slot: 2, difficulty }, token, 400);
  await request(path + "/bot-level", { slot: 2, difficulty: "beginner" }, token);
  const lobby = await request(path + "/bot-level", { slot: 3, difficulty: "expert" }, token);
  assert.equal(lobby.settings.botDifficulty, "normal");
  assert.deepEqual(lobby.players.map(player => player.botDifficulty), [undefined, "beginner", "expert"]);
  const start = await request(path + "/start", { game: GAME_ID, difficulty: "normal", rounds: 7 }, token);
  assert.equal(start.roundLimit, 1);
  now += 11500;
  const running = await request(path, undefined, token);
  assert.equal(running.players.find(player => player.slot === 2).solveRank, null);
  // The expert computer has answered by now. A wrong guess locks it for 20 seconds like anyone else, so it is
  // either first or still waiting to answer again.
  const hardRank = running.players.find(player => player.slot === 3).solveRank;
  assert.ok(hardRank === 1 || hardRank === null);
  const value = start.puzzle.board.flat().reduce((sum, cell) => sum + cell, 0);
  const answer = await request(path + "/answer", { matchId: start.matchId, round: 0, value }, token);
  assert.equal(answer.players.find(player => player.slot === 1).solveRank, hardRank ? 2 : 1);
  now = start.startedAt + (hardRank ? 21500 : 46000);
  assert.equal((await request(path, undefined, token)).stage, "finished");
  const returned = await request(path + "/rematch", {}, token);
  assert.deepEqual(returned.players.map(player => player.botDifficulty), [undefined, "beginner", "expert"]);
  const reset = await request(path + "/bot-level", { slot: 2, difficulty: null }, token);
  assert.deepEqual(reset.players.map(player => player.botDifficulty), [undefined, null, "expert"]);
});

test("Point Gomoku puts auctioned stones on a shared board and keeps coin bids private", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token: host } = await request("", { title: "오목", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const { state: friend, token: guest } = await request(path + "/join", { name: "상대" }, undefined, 201);
  const tokens = new Map([[state.selfId, host], [friend.selfId, guest]]);
  let room = await request(path + "/start", { game: GOMOKU_ID }, host);
  const turn = (player, value, expected = 200) => request(path + "/turn", {
    gameIndex: room.gameIndex, matchId: room.matchId, turn: room.gomoku.turn, value,
  }, tokens.get(player), expected);
  const first = room.gomoku.activeId;
  const other = [...tokens.keys()].find(id => id !== first);
  let [start, middle, end] = gomokuOptions(room.gomoku.board)[0];
  await turn(other, { action: "target", start, end }, 400);
  await turn(first, { action: "target", start, end: middle }, 400);
  room = await turn(first, { action: "target", start, end });
  await turn(first, { action: "bid", coins: [1, 0, 1] }, 400);
  room = await turn(first, { action: "bid", coins: [5, 1, 1] });
  const waiting = await request(path, undefined, tokens.get(other));
  assert.ok(waiting.gomoku.seats.find(seat => seat.id === first).locked);
  assert.equal(JSON.stringify(waiting.gomoku).includes("[5,1,1]"), false);
  assert.equal(waiting.gomoku.board[start], null);
  await turn(first, { action: "bid", coins: [1, 1, 1] }, 400);
  room = await turn(other, { action: "bid", coins: [1, 2, 1] });
  assert.equal(room.gomoku.round, 2);
  const { color } = room.gomoku.seats.find(seat => seat.id === first);
  assert.equal(room.gomoku.activeId, other);
  assert.deepEqual([start, middle, end].map(cell => room.gomoku.board[cell]), [color, 1 - color, 1 - color]);
  assert.equal(room.gomoku.coins, 13);
  assert.equal((await request(path, undefined, tokens.get(first))).gomoku.coins, 11);
  [start, , end] = gomokuOptions(room.gomoku.board).find(line => !line.includes(middle));
  now += 100;
  await turn(other, { action: "target", start, end });
  const result = await request(path + "/leave", {}, tokens.get(first));
  assert.deepEqual(result, {});
  assert.deepEqual((await request(path, undefined, tokens.get(other))).gomoku.result.winners, [other]);
});

test("Point Gomoku counts maximal lines of exactly five stones", () => {
  const board = Array(GOMOKU_SIZE ** 2).fill(null);
  const start = GOMOKU_SIZE * 5 + 3;
  for (let offset = 0; offset < 5; offset += 1) board[start + offset] = 0;
  assert.equal(gomokuWins(board, 0).length, 1);
  board[start + 5] = 0;
  assert.equal(gomokuWins(board, 0).length, 0);
});

test("Wall Go places pieces in forward and reverse order, moves a piece and builds a shared wall", async t => {
  const request = await roomClient(t);
  const { state, token: host } = await request("", { title: "영역 대결", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const { state: friend, token: guest } = await request(path + "/join", { name: "상대" }, undefined, 201);
  const tokens = new Map([[state.selfId, host], [friend.selfId, guest]]);
  let room = await request(path + "/start", { game: WALL_ID }, host);
  const first = room.wall.activeId;
  const second = [...tokens.keys()].find(id => id !== first);
  const turn = (player, value, expected = 200) => request(path + "/turn", {
    gameIndex: room.gameIndex, matchId: room.matchId, turn: room.wall.turn, value,
  }, tokens.get(player), expected);
  await turn(second, { action: "setup", cell: 24 }, 400);
  for (const [player, cell] of [[first, 24], [second, 0], [second, 7], [first, 23]]) {
    assert.equal(room.wall.activeId, player);
    room = await turn(player, { action: "setup", cell });
  }
  assert.equal(room.wall.phase, "move");
  await turn(first, { action: "move", from: 24, to: 23 }, 400);
  room = await turn(first, { action: "move", from: 24, to: 25 });
  assert.equal(room.wall.phase, "wall");
  assert.equal(room.wall.moved, 25);
  await turn(first, { action: "wall", edge: "2:3" }, 400);
  room = await turn(first, { action: "wall", edge: "25:26" });
  assert.deepEqual(room.wall.walls, ["25:26"]);
  const shared = await request(path, undefined, tokens.get(second));
  assert.deepEqual(shared.wall.walls, room.wall.walls);
  assert.deepEqual(shared.wall.pieces, room.wall.pieces);
  assert.equal(shared.wall.activeId, second);
});

test("three-player Wall Go reserves the first survivor and starts a wall-free rematch", () => {
  const players = [{ id: "a" }, { id: "b" }, { id: "c" }].map(player => ({ ...player, name: player.id, bot: true }));
  const game = createWallBoard(players, 131, "hard", 0);
  for (let step = 0; game.round < 2 && step < 400; step += 1) advanceWallBoard(game, game.dueAt);
  assert.equal(game.round, 2);
  const view = wallBoardView(game, game.survivor);
  assert.equal(view.phase, "setup");
  assert.notEqual(view.activeId, view.survivor);
  assert.equal(view.setupKind, "square");
  assert.deepEqual(view.walls, []);
  assert.equal(view.pieces.length, 4);
  assert.ok(view.pieces.every(piece => piece.kind === "circle" && piece.id !== view.survivor));
  assert.ok(view.seats.every(seat => !seat.breaker));
  for (let step = 0; !game.result && step < 400; step += 1) advanceWallBoard(game, game.dueAt);
  assert.equal(game.result.winners.length, 2);
  assert.equal(game.result.winners[0], view.survivor);
});

test("Wall Go ends a board once the rivals left sharing an area cannot move", () => {
  const line = [21, 22, 23, 24, 25, 26, 27].map(cell => `${cell}:${cell + 7}`);
  const pawn = (seat, cell, kind = "square") => ({ id: seat.id, color: seat.color, kind, cell });
  const corner = (game, extra) => {
    game.walls = new Set(["0:7", "1:8", "2:9", "2:3", ...line, ...extra]);
    game.phase = "move";
    game.index = 1;
    const mover = game.seats[1];
    assert.ok(playWallBoard(game, mover.id, { action: "move", from: 2, to: 1 }, 0));
    assert.ok(playWallBoard(game, mover.id, { action: "wall", edge: "1:2" }, 0));
  };

  const duel = createWallBoard([{ id: "a", name: "a" }, { id: "b", name: "b" }], 7, "normal", 0);
  const [top, bottom] = duel.seats;
  duel.pieces = [pawn(top, 0), pawn(top, 10), pawn(top, 12, "circle"), pawn(top, 16, "circle"),
    pawn(bottom, 2), pawn(bottom, 30), pawn(bottom, 38, "circle"), pawn(bottom, 40, "circle")];
  corner(duel, []);
  assert.equal(duel.phase, "finished");
  assert.deepEqual(duel.result.scores.map(({ id, points }) => [id, points]), [[top.id, 25], [bottom.id, 21]]);
  assert.deepEqual(duel.result.winners, [top.id]);

  for (const breaker of [true, false]) {
    const trio = createWallBoard(["a", "b", "c"].map(id => ({ id, name: id })), 7, "normal", 0);
    const [first, second, third] = trio.seats;
    for (const seat of trio.seats) seat.breaker = breaker;
    trio.pieces = [pawn(first, 0), pawn(first, 10, "circle"), pawn(second, 2), pawn(second, 30, "circle"), pawn(third, 33), pawn(third, 41, "circle")];
    corner(trio, ["31:32", "38:39", "45:46"]);
    if (breaker) {
      assert.equal(trio.round, 1);
      assert.equal(wallBoardView(trio, third.id).activeId, third.id);
    } else {
      assert.equal(trio.round, 2);
      assert.deepEqual(trio.standings.map(({ id, points }) => [id, points]), [[first.id, 25], [second.id, 12], [third.id, 9]]);
    }
  }
});

test("Wall Go computers end a board they win and keep the land they have settled", () => {
  const size = 7;
  const edge = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;
  const around = cell => [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([dx, dy]) => [cell % size + dx, Math.floor(cell / size) + dy])
    .filter(([x, y]) => x >= 0 && y >= 0 && x < size && y < size).map(([x, y]) => y * size + x);
  const lands = (walls, pieces) => {
    const area = Array(size * size).fill(-1);
    const sizes = [];
    for (let first = 0; first < area.length; first += 1) {
      if (area[first] >= 0) continue;
      const cells = [first];
      area[first] = sizes.length;
      for (const cell of cells) {
        for (const next of around(cell)) {
          if (area[next] >= 0 || walls.has(edge(cell, next))) continue;
          area[next] = sizes.length;
          cells.push(next);
        }
      }
      sizes.push(cells.length);
    }
    const owners = sizes.map(() => new Set());
    for (const piece of pieces) owners[area[piece.cell]].add(piece.id);
    const points = new Map();
    owners.forEach((ids, index) => ids.size === 1 && points.set([...ids][0], (points.get([...ids][0]) ?? 0) + sizes[index]));
    return { points, apart: owners.every(ids => ids.size < 2) };
  };
  const tables = [["easy", "easy"], ["normal", "normal"], ["hard", "hard"], ["easy", "normal", "hard"]];
  for (const levels of tables) {
    for (let seed = 1; seed <= 2; seed += 1) {
      const players = levels.map((botDifficulty, index) => ({ id: "p" + index, name: "p" + index, bot: true, botDifficulty }));
      const game = createWallBoard(players, seed * 7919, "normal", 0);
      const label = `${levels.join("/")} seed ${seed * 7919}`;
      let turns = 0;
      for (let step = 0; game.phase !== "finished" && step < 2000; step += 1) {
        if (game.phase !== "move") {
          advanceWallBoard(game, game.dueAt);
          continue;
        }
        const id = wallBoardView(game, null).activeId;
        const view = wallBoardView(game, id);
        const walls = new Set(view.walls);
        const before = lands(walls, view.pieces).points.get(id) ?? 0;
        const others = view.seats.filter(seat => seat.id !== id && view.pieces.some(piece => piece.id === seat.id));
        let keeps = false;
        let wins = false;
        for (const move of view.moves) {
          const pieces = view.pieces.map(piece => piece.cell === move.from ? { ...piece, cell: move.to } : piece);
          const base = new Set(walls);
          base.delete(move.break);
          for (const side of around(move.to).map(cell => edge(move.to, cell)).filter(side => !base.has(side))) {
            const { points, apart } = lands(new Set(base).add(side), pieces);
            const mine = points.get(id) ?? 0;
            keeps ||= mine >= before;
            wins ||= apart && others.every(seat => mine > (points.get(seat.id) ?? 0));
          }
        }
        const round = game.round;
        advanceWallBoard(game, game.dueAt);
        if (game.phase === "wall") advanceWallBoard(game, game.dueAt);
        turns += 1;
        const over = game.phase === "finished" || game.round !== round;
        assert.ok(over || !wins, `${label}: turn ${turns} passed up a winning end`);
        const after = over ? before : lands(new Set(game.walls), game.pieces).points.get(id) ?? 0;
        assert.ok(after >= before || !keeps, `${label}: turn ${turns} gave up settled land`);
        if (over) {
          const scores = game.round !== round ? game.standings : game.result.scores.filter(score => score.id !== game.firstResult?.id);
          const settled = scores.reduce((sum, score) => sum + score.points, 0);
          assert.ok(turns <= 70, `${label}: a board took ${turns} turns`);
          assert.ok(settled >= 18, `${label}: a board ended with ${settled} settled cells`);
          turns = 0;
        }
      }
      assert.equal(game.phase, "finished", label);
    }
  }
});

test("Heavy 13 keeps hands private and clears the shared stack at thirteen", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token: host } = await request("", { title: "받침대 대결", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const { state: friend, token: guest } = await request(path + "/join", { name: "상대" }, undefined, 201);
  const tokens = new Map([[state.selfId, host], [friend.selfId, guest]]);
  let room = await request(path + "/start", { game: HEAVY_ID, difficulty: "easy" }, host);
  assert.equal(room.heavy.limit, 14);
  const turn = (player, value, expected = 200) => request(path + "/turn", {
    gameIndex: room.gameIndex, matchId: room.matchId, turn: room.heavy.turn, value,
  }, tokens.get(player), expected);
  room = await turn(state.selfId, { action: "select", weight: 6, tint: 0 });
  const privateView = await request(path, undefined, guest);
  const privateSeat = privateView.heavy.seats.find(seat => seat.id === state.selfId);
  assert.equal(privateSeat.locked, true);
  assert.equal(privateSeat.choice, undefined);
  assert.ok(privateView.heavy.inventory.cards.includes(6));
  room = await turn(friend.selfId, { action: "select", weight: 6, tint: 0 });
  // Chips are shown before the cards: the placement order appears when that step ends.
  const cardsUp = async () => {
    assert.equal(room.heavy.phase, "reveal");
    assert.deepEqual(room.heavy.seats.find(seat => seat.id === state.selfId).chip, 0);
    assert.equal(room.heavy.seats.find(seat => seat.id === state.selfId).choice, undefined);
    now = room.heavy.dueAt;
    return request(path, undefined, host);
  };
  room = await cardsUp();
  const first = room.heavy.activeId;
  const second = room.heavy.order[1];
  await turn(second, { action: "place", stack: 0 }, 400);
  room = await turn(first, { action: "pass" });
  assert.equal(room.heavy.activeId, second);
  await turn(second, { action: "place", stack: 1 }, 400);
  room = await turn(second, { action: "place", stack: 0 });
  room = await turn(first, { action: "place", stack: 0 });
  assert.deepEqual(room.heavy.stacks[0], [6, 6]);
  await turn(state.selfId, { action: "select", weight: 6, tint: 0 }, 400);
  room = await turn(state.selfId, { action: "select", weight: 1, tint: 0 });
  room = await turn(friend.selfId, { action: "select", weight: 0, tint: 0 });
  room = await cardsUp();
  assert.equal(room.heavy.activeId, state.selfId);
  room = await turn(state.selfId, { action: "place", stack: 0 });
  assert.deepEqual(room.heavy.stacks[0], [1]);
  assert.equal(room.heavy.seats.find(seat => seat.id === state.selfId).penalty, 2);
  const peer = await request(path, undefined, guest);
  assert.deepEqual(peer.heavy.stacks, room.heavy.stacks);
  assert.equal(peer.heavy.placed.at(-1).penalty, 2);
});

test("an error after the response headers were sent drops that connection and the server keeps answering", async t => {
  const server = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.write("partial");
    if (request.url === "/late") failRequest(response, new Error("late failure"));
    else response.end("ok");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const logged = t.mock.method(console, "error", () => {});
  const site = `http://127.0.0.1:${server.address().port}`;
  const rejected = await fetch(site + "/late").then(response => response.text()).then(() => false, () => true);
  assert.ok(rejected, "the half-sent response is cut off, not completed");
  assert.equal(await (await fetch(site + "/next")).text(), "partialok");
  assert.equal(logged.mock.calls.length, 1, "the late failure is logged once");
  assert.equal(logged.mock.calls[0].arguments[0].message, "late failure");
  logged.mock.resetCalls();
  let destroyed = 0;
  failRequest({ headersSent: true, writableEnded: true, destroy: () => { destroyed++; } }, new Error("after end"));
  assert.equal(destroyed, 0, "a response that already ended is not destroyed");
  assert.equal(logged.mock.calls.length, 1);
});

const CHILD_WAIT_MS = 5000;

test("the started server survives a stray rejection and closes on SIGTERM", { timeout: 3 * CHILD_WAIT_MS }, async t => {
  const stray = "setTimeout(() => Promise.reject(new Error('stray rejection')), 100)";
  const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(stray)}`, "server.mjs"], {
    cwd: new URL(".", import.meta.url), env: { ...process.env, HOST: "127.0.0.1", PORT: "0" }, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill("SIGKILL"));
  let output = "";
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start in time: " + errors)), CHILD_WAIT_MS);
    t.after(() => clearTimeout(timer));
    child.once("exit", () => reject(new Error("server exited before listening: " + errors)));
    child.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
  });
  const site = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(site + "/api/rooms")).status, 200);
  const waitUntil = Date.now() + CHILD_WAIT_MS;
  while (!errors.includes("stray rejection") && Date.now() < waitUntil) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(errors.includes("stray rejection"), "the stray rejection is logged: " + errors);
  assert.equal(child.exitCode, null, "the process is still running after the rejection");
  assert.equal((await fetch(site + "/api/rooms")).status, 200);

  const stopped = once(child, "exit");
  const started = Date.now();
  child.kill("SIGTERM");
  const [code] = await stopped;
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 2000);
  await assert.rejects(fetch(site + "/api/rooms"));
});
