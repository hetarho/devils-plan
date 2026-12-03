import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createGameQuiz, memoryDuration, validAnswer } from "./games/engine.mjs";
import { GAMES } from "./public/catalog.js";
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

async function roomClient(t) {
  const server = createGameServer().listen(0, "127.0.0.1");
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

test("room discovery, solo capacity, shared numeric answers, and host progression", async t => {
  const request = await roomClient(t);
  assert.deepEqual(await request(""), []);
  const settings = { game: GAME_ID, title: "가족 퍼즐방", difficulty: "easy", rounds: 3, capacity: 2 };
  await request("", { ...settings, capacity: 7, name: "방장" }, null, 400);
  await request("", { ...settings, difficulty: "toString", name: "방장" }, null, 400);
  const owner = await request("", { ...settings, name: "방장" }, null, 201);
  const path = "/" + owner.state.code;
  assert.deepEqual(owner.state.settings, { ...settings, games: [GAME_ID] });
  assert.deepEqual(await request(""), [{ code: owner.state.code, title: settings.title, stage: "lobby", players: 1, capacity: 2 }]);
  await request(path + "/start", {}, owner.token, 409);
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
    const pending = await request(path + "/answer", { round, value }, owner.token);
    assert.equal(pending.stage, "question");
    await request(path + "/answer", { round, value: value + 1 }, owner.token, 409);
    const reveal = round === 0
      ? await request(path + "/reveal", { round }, owner.token)
      : await request(path + "/answer", { round, value }, guest.token);
    assert.equal(reveal.stage, "reveal");
    assert.equal(reveal.puzzle.answer, value);
    assert.equal(reveal.players.find(player => player.id === owner.state.selfId).score, round + 1);
    assert.equal(reveal.players.find(player => player.id === guest.state.selfId).score, round);
    await request(path + "/next", { round }, guest.token, 403);
    hostView = await request(path + "/next", { round }, owner.token);
    await request(path + "/next", { round }, owner.token, 409);
  }
  assert.equal(hostView.stage, "finished");
  const again = await request(path + "/rematch", {}, owner.token);
  assert.equal(again.stage, "lobby");
  assert.deepEqual(again.settings, { ...settings, games: [GAME_ID] });
  assert.ok(again.players.every(player => player.score === 0 && !player.submitted));

  const solo = await request("", { ...settings, title: "혼자 연습", capacity: 1, name: "연습" }, null, 201);
  const soloPath = "/" + solo.state.code;
  await request(soloPath + "/join", { name: "친구" }, null, 409);
  assert.equal((await request(soloPath + "/start", {}, solo.token)).stage, "question");
});

test("all 28 catalogue games produce valid samples and bounded grades", () => {
  assert.equal(GAMES.length, 28);
  assert.equal(new Set(GAMES.map(game => game.id)).size, GAMES.length);
  const episodes = GAMES.map(game => game.episode);
  assert.deepEqual(episodes, episodes.toSorted((a, b) => a - b));
  assert.deepEqual([...new Set(episodes)], Array.from({ length: 14 }, (_, index) => index + 1));
  assert.ok(GAMES.every(game => game.match.length > 0));
  for (const { id } of GAMES) {
    for (const difficulty of Object.keys(DIFFICULTIES)) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const puzzles = createGameQuiz(id, Math.imul(seed, 2654435761), { difficulty, rounds: 7 });
        for (const { sample, view, judge } of puzzles) {
          assert.ok(validAnswer(view.input, sample), `${id} seed ${seed}`);
          assert.equal(view.answer, undefined, id);
          const grade = judge(sample, [sample], 0);
          assert.ok(grade.points >= 0 && grade.points <= 1, id);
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
    let points = 0;
    for (let round = 0; round < settings.rounds; round += 1) {
      assert.equal(room.gameIndex, gameIndex);
      assert.equal(room.gameId, game);
      assert.equal(room.round, round);
      assert.equal(room.stage, "question");
      const { puzzle } = room;
      const value = game === GAME_ID ? puzzle.board.flat().reduce((sum, level) => sum + level, 0) : exampleAnswer(puzzle.input);
      const submission = { gameIndex, round, value };
      const observation = memoryDuration(puzzle);
      if (observation) await request(path + "/answer", submission, token, 409);
      now += observation;
      if (gameIndex) await request(path + "/answer", { ...submission, gameIndex: gameIndex - 1 }, token, 409);
      await request(path + "/answer", { ...submission, value: { bad: true } }, token, 400);
      const revealed = await request(path + "/answer", submission, token);
      assert.equal(revealed.stage, "reveal");
      assert.ok(revealed.feedback.points >= 0 && revealed.feedback.points <= 1, game);
      if (game === GAME_ID) assert.equal(revealed.feedback.points, 1);
      points += revealed.feedback.points;
      assert.deepEqual(revealed.players[0].gameScores, [...recorded, Math.round(points * 100 / settings.rounds)]);
      room = await request(path + "/next", { gameIndex, round }, token);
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

test("random difficulty is shared for each game and cleared for a rematch", async t => {
  const request = await roomClient(t);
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
      const answer = { gameIndex, round, value: room.puzzle.input.min };
      await request(path + "/answer", answer, host);
      await request(path + "/answer", answer, guest);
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
