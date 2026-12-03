import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createRoulette, playTurn, rouletteView } from "./games/roulette.mjs";
import { createGameQuiz, memoryDuration, validAnswer } from "./games/engine.mjs";
import { GAMES, GARDEN_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID } from "./public/catalog.js";
import { GOMOKU_SIZE, gomokuOptions, gomokuWins } from "./public/gomoku-rules.js";
import { gardenPlacement, gardenTerrain, PARK_WIDTH, PARK_HEIGHT, parkCell } from "./public/garden-rules.js";
import { PIECE_BONUS } from "./public/pieces.js";
import { createGameServer } from "./server.mjs";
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

test("all catalogue quizzes produce valid samples and bounded grades", () => {
  assert.equal(GAMES.length, 28);
  assert.equal(new Set(GAMES.map(game => game.id)).size, GAMES.length);
  const episodes = GAMES.map(game => game.episode);
  assert.deepEqual(episodes, episodes.toSorted((a, b) => a - b));
  assert.deepEqual([...new Set(episodes)], Array.from({ length: 14 }, (_, index) => index + 1));
  assert.ok(GAMES.every(game => game.match.length > 0));
  const exactGames = new Set([GAME_ID, "rect-sum", "memory-hands", "spot-diff", "secret-code", "piece-fit",
    "loop-fence", "coin-trace", "magic", "symmetric", "flag-memory", "equation-tower", "card-program", "color-path", "equation-code"]);
  for (const { id } of GAMES.filter(game => ![GARDEN_ID, GOMOKU_ID, HEAVY_ID, ROULETTE_ID, WALL_ID].includes(game.id))) {
    for (const difficulty of Object.keys(DIFFICULTIES)) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const puzzles = createGameQuiz(id, Math.imul(seed, 2654435761), { difficulty, rounds: 7 });
        for (const { sample, view, judge } of puzzles) {
          assert.ok(validAnswer(view.input, sample), `${id} seed ${seed}`);
          assert.equal(view.answer, undefined, id);
          const grade = judge(sample, [sample], 0);
          assert.ok(grade.points >= 0 && grade.points <= 1, id);
          if (exactGames.has(id)) assert.equal(grade.points, 1, id + " seed " + seed);
          if (id === "secret-code") {
            assert.deepEqual(sample, [...sample].sort());
            assert.equal(judge([...sample].reverse()).points, 0);
            if (difficulty === "normal") assert.equal(view.input.options.length, 26);
          }
          assert.ok(grade.message.length > 0, id);
          for (const board of view.grids) assert.equal(board.cells.length % board.columns, 0, id);
          if (view.input.embedded) {
            const actions = view.grids.flatMap(board => board.cells).filter(cell => cell.action !== undefined);
            assert.deepEqual(new Set(actions.map(cell => cell.action)), new Set(view.input.options.map(option => option.value)), id);
          }
        }
      }
    }
  }
});

test("normal difficulty increases the playable load over easy", () => {
  const sizes = [
    [GAME_ID, puzzle => puzzle.view.board.length],
    ["rect-sum", puzzle => puzzle.view.grids[0].columns],
    ["memory-hands", puzzle => puzzle.view.memory[0].grids[0].cells.length],
    ["secret-code", puzzle => puzzle.view.input.options.length],
    ["loop-fence", puzzle => puzzle.view.grids[0].columns],
    ["piece-fit", puzzle => puzzle.view.input.fields.length],
    ["spot-diff", puzzle => puzzle.view.input.max],
    ["magic", puzzle => puzzle.view.grids[0].columns],
    ["flag-memory", puzzle => puzzle.view.input.options.length],
    ["equation-tower", puzzle => puzzle.view.input.fields.length],
    ["equation-code", puzzle => puzzle.sample.length],
    ["market", puzzle => puzzle.view.input.fields.length],
    ["color-path", puzzle => puzzle.view.grids[0].columns],
  ];
  for (const [game, measure] of sizes) {
    const load = Object.keys(DIFFICULTIES).map(difficulty => measure(createGameQuiz(game, 849, { rounds: 1, difficulty })[0]));
    assert.ok(load[0] < load[1] && load[1] < load[2], game + ": " + load.join(" < "));
  }
});

test("Either Or draws distinct situations and scores the choices that were submitted", () => {
  const situations = new Map();
  const firstRounds = new Set();
  for (let index = 0; index < 60; index += 1) {
    const seed = Math.imul(index, 2654435761);
    for (const rounds of ROUND_OPTIONS) {
      const settings = { difficulty: "normal", rounds };
      const quiz = createGameQuiz("branch-choice", seed, settings);
      assert.equal(quiz.length, rounds);
      assert.equal(new Set(quiz.map(({ view }) => view.prompt)).size, rounds);
      assert.equal(new Set(quiz.map(({ view }) => view.input.options.map(({ label }) => label).join("/"))).size, rounds);
      assert.deepEqual(quiz.map(({ view }) => view), createGameQuiz("branch-choice", seed, settings).map(({ view }) => view));
      firstRounds.add(quiz[0].view.prompt);
      for (const puzzle of quiz) situations.set(puzzle.view.prompt, puzzle);
    }
  }
  assert.equal(situations.size, 10);
  assert.ok(firstRounds.size > 1);

  for (const { view, judge } of situations.values()) {
    const { options } = view.input;
    assert.equal(options.length, 2);
    assert.ok(options.every(({ detail }) => detail.includes("점")));
    assert.equal(validAnswer(view.input, options.map(({ value }) => value)), false);
    const [first, second] = options.map(({ value }) => [value]);
    for (let players = 1; players <= 6; players += 1) {
      for (let firstCount = 0; firstCount <= players; firstCount += 1) {
        const entries = Array.from({ length: players }, (_, index) => index < firstCount ? first : second);
        for (const answer of new Set(entries)) {
          const { points, message } = judge(answer, entries);
          assert.ok(points >= 0 && points <= 1);
          assert.ok(message.includes(`${options[0].label} ${firstCount}명 · ${options[1].label} ${players - firstCount}명`));
        }
      }
    }
  }

  const paths = situations.get("등대에 물자를 보내려면 어느 길로 갈까요?");
  const [coast, forest] = paths.view.input.options.map(({ value }) => [value]);
  assert.equal(paths.judge(coast, [coast, forest, forest]).points, 1);
  assert.equal(paths.judge(forest, [coast, forest, forest]).points, 0.2);
  assert.equal(paths.judge(coast, [coast, forest]).points, 0.5);

  const crossing = situations.get("강 건너로 짐을 옮길 때 무엇을 이용할까요?");
  const [boat, bridge] = crossing.view.input.options.map(({ value }) => [value]);
  assert.equal(crossing.judge(boat, [boat, boat, bridge]).points, 1);
  assert.equal(crossing.judge(boat, [boat, boat, boat]).points, 0.1);
  assert.equal(crossing.judge(boat, [boat]).points, 0.1);
  assert.equal(crossing.judge(bridge, [boat, bridge]).points, 0.4);
});

function exampleAnswer(input) {
  if (input.mode === "number") return input.min;
  if (input.mode === "text") return "테스트";
  if (input.mode === "fields") return input.fields.map(field => field.options[0].value);
  return input.options.slice(0, input.min).map(option => option.value);
}

test("one room can play all 28 games in order, including memory rounds and a cross-game rematch", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const request = await roomClient(t);
  const games = GAMES.map(game => game.id);
  const settings = { games, title: "전종목 연습", difficulty: "easy", rounds: 3, capacity: 1, name: "연습자" };
  for (const invalid of [[], [games[0], games[0]], ["unknown"]]) {
    await request("", { ...settings, games: invalid }, undefined, 400);
  }
  const { state: lobby, token } = await request("", settings, undefined, 201);
  const path = "/" + lobby.code;
  let room = await request(path + "/start", {}, token);
  const recorded = [];

  for (const [gameIndex, game] of games.entries()) {
    if (game === ROULETTE_ID) {
      assert.equal(room.roundLimit, 1);
      assert.equal(room.roulette.seats.length, 1);
      while (room.stage === "question") {
        now = room.roulette.dueAt;
        room = await request(path, undefined, token);
      }
      recorded.push(room.players[0].gameScores[gameIndex]);
      assert.equal(room.roulette.result.length, 1);
      room = await request(path + "/next", { gameIndex, round: 0 }, token);
      continue;
    }
    if (game === GARDEN_ID) {
      assert.equal(room.roundLimit, 1);
      room = await request(path + "/turn", gardenMove(room, { action: "choose", tile: 3 }), token);
      room = await request(path + "/turn", gardenMove(room, { action: "pass" }), token);
      assert.equal(room.stage, "reveal");
      recorded.push(0);
      room = await request(path + "/next", { gameIndex, round: 0 }, token);
      continue;
    }
    if ([GOMOKU_ID, HEAVY_ID, WALL_ID].includes(game)) {
      assert.equal(room.roundLimit, 1);
      while (room.stage === "question") {
        now = (room.gomoku ?? room.heavy ?? room.wall).dueAt;
        room = await request(path, undefined, token);
      }
      assert.equal(room.stage, "reveal");
      recorded.push(room.players[0].gameScores[gameIndex]);
      room = await request(path + "/next", { gameIndex, round: 0 }, token);
      continue;
    }
    let points = 0;
    for (let round = 0; round < settings.rounds; round += 1) {
      assert.equal(room.gameIndex, gameIndex);
      assert.equal(room.gameId, game);
      assert.equal(room.round, round);
      assert.equal(room.stage, "question");
      let { puzzle } = room;
      const observation = memoryDuration(puzzle);
      if (observation) await request(path + "/answer", { gameIndex, round, value: null }, token, 409);
      now += observation;
      if (puzzle.phase === "observe") ({ puzzle } = await request(path, undefined, token));
      const value = game === GAME_ID ? cubeCount(puzzle) : exampleAnswer(puzzle.input);
      const submission = { gameIndex, round, value };
      if (gameIndex) await request(path + "/answer", { ...submission, gameIndex: gameIndex - 1 }, token, 409);
      await request(path + "/answer", { ...submission, value: { bad: true } }, token, 400);
      const revealed = await request(path + "/answer", submission, token);
      assert.equal(revealed.stage, game === GAME_ID ? "countdown" : "reveal");
      assert.ok(revealed.feedback.points >= 0 && revealed.feedback.points <= 1, game);
      if (game === GAME_ID) assert.equal(revealed.feedback.points, 1);
      points += revealed.feedback.points;
      assert.deepEqual(revealed.players[0].gameScores, [...recorded, Math.round(points * 100 / settings.rounds)]);
      if (game === GAME_ID) {
        now += 3000;
        room = await request(path, undefined, token);
        if (room.stage === "reveal") room = await request(path + "/next", { gameIndex, round }, token);
      } else room = await request(path + "/next", { gameIndex, round }, token);
    }
    recorded.push(Math.round(points * 100 / settings.rounds));
  }

  assert.equal(room.stage, "finished");
  assert.deepEqual(room.players[0].gameScores, recorded);
  assert.equal(room.players[0].totalScore, recorded.reduce((sum, score) => sum + score, 0));
  const rematch = await request(path + "/rematch", {}, token);
  assert.equal(rematch.stage, "lobby");
  assert.deepEqual(rematch.settings.games, games);
  assert.deepEqual(rematch.players[0].gameScores, []);
  assert.equal(rematch.players[0].totalScore, 0);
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
    game: ROULETTE_ID, title: "룰렛", name: "방장", rounds: 3, capacity: 2, difficulty: "normal",
  }, undefined, 201);
  const path = "/" + state.code;
  const { state: guestState, token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  let room = await request(path + "/start", {}, host);
  assert.equal(room.roulette.credits, 16);
  assert.equal(room.roulette.seats.filter(seat => seat.bot).length, 0);
  assert.ok(room.roulette.seats.every(seat => !("credits" in seat)));
  const first = { gameIndex: 0, turn: 1, value: { tool: "private", tile: 5 } };
  await request(path + "/turn", first, guest, 409);
  await request(path + "/turn", { ...first, value: { tool: ["private"], tile: 5 } }, host, 400);
  room = await request(path + "/turn", first, host);
  assert.equal(room.roulette.credits, 14);
  assert.deepEqual(room.roulette.log[0].tiles.map(tile => tile.tile), [6, 1]);
  const peer = await request(path, undefined, guest);
  assert.deepEqual(peer.roulette.log[0], { turn: 1, actor: state.selfId, name: "방장", label: "비공개 행동" });
  assert.equal(peer.roulette.credits, 16);
  await request(path + "/turn", first, host, 409);
  while (room.roulette.activeId !== guestState.selfId) {
    now = room.roulette.dueAt;
    room = await request(path, undefined, host);
  }
  const publicTurn = { gameIndex: 0, turn: room.roulette.turn, value: { tool: "public", tile: 0 } };
  const result = await request(path + "/turn", publicTurn, guest);
  room = await request(path, undefined, host);
  assert.deepEqual(room.roulette.log.at(-1), result.roulette.log.at(-1));
  assert.equal(room.roulette.log.at(-1).tiles.length, 2);
  while (room.roulette.activeId !== state.selfId) {
    now = room.roulette.dueAt;
    room = await request(path, undefined, host);
  }
  const beforeRotation = room.roulette.seats.map(seat => seat.tile);
  room = await request(path + "/turn", { gameIndex: 0, turn: room.roulette.turn, value: { tool: "rotate2" } }, host);
  assert.deepEqual(room.roulette.seats.map(seat => seat.tile), beforeRotation.map(tile => ((tile - 1 + 4) % 6) + 1));
  while (room.stage === "question") {
    now = room.roulette.dueAt;
    room = await request(path, undefined, host);
  }
  assert.equal(room.roulette.result.length, 2);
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
  assert.deepEqual(rouletteView(game, second.id).log[1].tiles.map(entry => entry.penalty), [!before[tile], before[tile]]);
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

test("random difficulty is shared for each game and cleared for a rematch", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const games = [GAME_ID, "rect-sum"];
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
      const guestView = await request(path, undefined, guest);
      assert.equal(guestView.gameDifficulty, level);
      assert.deepEqual(guestView.puzzle, room.puzzle);
      const dimensions = id === GAME_ID ? room.puzzle.board.length : room.puzzle.grids[0].columns;
      assert.equal(dimensions, DIFFICULTIES[level].size);
      const answer = { gameIndex, round, value: id === GAME_ID ? cubeCount(room.puzzle) : room.puzzle.input.min };
      await request(path + "/answer", answer, host);
      await request(path + "/answer", answer, guest);
      if (id === GAME_ID) {
        now += 3000;
        room = await request(path, undefined, host);
        if (round < 2) continue;
      }
      room = await request(path + "/next", { gameIndex, round }, host);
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

function rectangleCount(puzzle) {
  const { columns, cells } = puzzle.grids[0];
  const sumGoal = Number(puzzle.prompt.match(/\d+/)[0]);
  let count = 0;
  for (let top = 0; top < columns; top += 1) {
    for (let left = 0; left < columns; left += 1) {
      for (let bottom = top; bottom < columns; bottom += 1) {
        for (let right = left; right < columns; right += 1) {
          let total = 0;
          for (let row = top; row <= bottom; row += 1) {
            for (let col = left; col <= right; col += 1) total += Number(cells[row * columns + col].text);
          }
          count += Number(total === sumGoal);
        }
      }
    }
  }
  return count;
}

test("earned pieces carry to the next game and optional spending affects rankings once", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const settings = {
    games: [GAME_ID, "rect-sum"], title: "피스 검증", difficulty: "easy",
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
    const correct = rectangleCount(room.puzzle);
    const wrong = (correct + 1) % 1000;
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
  const request = await roomClient(t);
  const { state, token: host } = await request("", {
    game: "rect-sum", title: "공동 순위 검증", difficulty: "easy", rounds: 3, capacity: 2, startingPieces: 1, name: "방장",
  }, undefined, 201);
  const path = "/" + state.code;
  const { token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  await request(path + "/pieces", { gameIndex: 0, use: true }, host);
  let room = await request(path + "/start", {}, host);
  for (let round = 0; round < 3; round += 1) {
    const value = rectangleCount(room.puzzle);
    await request(path + "/answer", { round, value }, host);
    await request(path + "/answer", { round, value }, guest);
    room = await request(path + "/next", { round }, host);
  }
  assert.equal(room.stage, "finished");
  assert.deepEqual(room.players.map(player => player.totalScore), [100, 100]);
  assert.deepEqual(room.players.map(player => player.piecesEarned), [2, 2]);
  assert.deepEqual(room.players.map(player => player.pieces), [2, 3]);
});

function gardenMove(room, value) {
  return { gameIndex: room.gameIndex, matchId: room.matchId, turn: room.garden.turn, value };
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
  await request(path + "/bot-level", { difficulty: "hard" }, host);
  const garden = await request(path + "/start", { game: GARDEN_ID }, host);
  assert.equal(garden.garden.seats.length, 2);
  assert.equal(garden.settings.botDifficulty, "hard");
  assert.equal(garden.garden.seats.filter(seat => seat.bot).length, 0);
});

test("one Garden table locks draft picks, rejects overlaps, stays visible at the end and reopens the same lobby", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state: owner, token: host } = await request("", { title: "공원", name: "방장" }, undefined, 201);
  const path = "/" + owner.code;
  const { state: friend, token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
  const tokens = new Map([[owner.selfId, host], [friend.selfId, guest]]);
  const turn = (room, move, token = tokens.get(room.garden.activeId), status = 200) =>
    request(path + "/turn", gardenMove(room, move), token, status);
  let room = await request(path + "/start", { game: GARDEN_ID }, host);
  assert.equal(room.puzzle, undefined);
  assert.equal(Array.from({ length: PARK_HEIGHT * PARK_WIDTH }, (_, i) => parkCell(i % PARK_WIDTH, Math.floor(i / PARK_WIDTH))).filter(Boolean).length, 114);
  assert.equal(room.garden.phase, "choose");
  const chooser = room.garden.activeId;
  const other = [...tokens.keys()].find(id => id !== chooser);
  await turn(room, { action: "choose", tile: 3 }, tokens.get(other), 409);
  room = await turn(room, { action: "choose", tile: 3 });
  assert.equal(room.garden.seats.find(seat => seat.id === chooser).tile, 3);
  await turn(room, { action: "choose", tile: 5 }, tokens.get(chooser), 409);
  room = await turn(room, { action: "choose", tile: 3 });
  assert.equal(room.garden.phase, "place");
  assert.equal(room.garden.activeId, chooser);
  const first = firstPlacement(room.garden, 3, 1);
  room = await turn(room, first);
  const peer = await request(path, undefined, tokens.get(other));
  assert.deepEqual(peer.garden.placements, room.garden.placements);
  assert.equal(peer.garden.placements[0].rotation, 1);
  await turn(room, first, tokens.get(other), 400);
  await request(path + "/answer", { round: 0, value: 3, matchId: room.matchId }, host, 409);
  const second = firstPlacement(room.garden, 3, 2);
  const finished = await turn(room, second);
  assert.equal(finished.stage, "finished");
  assert.equal(finished.garden.placements.length, 2);
  assert.ok(finished.garden.seats.every(seat => seat.points > 0));
  const waiting = await request(path + "/rematch", {}, host);
  assert.equal(waiting.stage, "lobby");
  assert.equal(waiting.code, owner.code);
  assert.equal(waiting.gameId, undefined);
  assert.deepEqual(waiting.players.map(player => player.id), [owner.selfId, friend.selfId]);
  now += 1;
  const roulette = await request(path + "/start", { game: ROULETTE_ID }, host);
  assert.equal(roulette.roulette.seats.length, 2);
  assert.equal(roulette.garden, undefined);
  let final = roulette;
  while (final.stage === "question") {
    now = final.roulette.dueAt;
    final = await request(path, undefined, host);
  }
  assert.equal(final.stage, "finished");
  assert.equal(final.roulette.result.length, 2);
  assert.equal((await request(path + "/rematch", {}, host)).stage, "lobby");
});

test("Garden accepts all sixteen occupied seats and advances chosen bot moves", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token } = await request("", { title: "공원", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  for (let slot = 2; slot <= 16; slot += 1) await request(path + "/seats", { slot, occupied: true }, token);
  let room = await request(path + "/start", { game: GARDEN_ID }, token);
  assert.equal(room.garden.seats.length, 16);
  for (let step = 0; step < 33 && room.stage === "question"; step += 1) {
    if (room.garden.activeId === state.selfId && room.garden.phase === "choose") {
      room = await request(path + "/turn", gardenMove(room, { action: "choose", tile: 3 }), token);
    } else if (room.garden.activeId === state.selfId) {
      room = await request(path + "/turn", gardenMove(room, firstPlacement(room.garden, 3) ?? { action: "pass" }), token);
    } else {
      now = room.garden.dueAt;
      room = await request(path, undefined, token);
    }
  }
  assert.equal(room.stage, "finished");
  assert.equal(room.garden.events.filter(event => event.action === "choose").length, 16);
  assert.equal(room.garden.events.filter(event => ["place", "pass"].includes(event.action)).length, 16);
  assert.ok(room.garden.placements.length > 0);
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

test("Heavy 13 keeps hands private and clears the shared stack at thirteen", async t => {
  const request = await roomClient(t);
  const { state, token: host } = await request("", { title: "받침대 대결", name: "방장" }, undefined, 201);
  const path = "/" + state.code;
  const { state: friend, token: guest } = await request(path + "/join", { name: "상대" }, undefined, 201);
  const tokens = new Map([[state.selfId, host], [friend.selfId, guest]]);
  let room = await request(path + "/start", { game: HEAVY_ID, difficulty: "easy" }, host);
  assert.equal(room.heavy.limit, 7);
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
  assert.equal(room.heavy.activeId, state.selfId);
  room = await turn(state.selfId, { action: "place", stack: 0 });
  assert.deepEqual(room.heavy.stacks[0], [1]);
  assert.equal(room.heavy.seats.find(seat => seat.id === state.selfId).penalty, 2);
  const peer = await request(path, undefined, guest);
  assert.deepEqual(peer.heavy.stacks, room.heavy.stacks);
  assert.equal(peer.heavy.placed.at(-1).penalty, 2);
});
