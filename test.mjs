import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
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

test("room discovery, solo capacity, shared numeric answers, and host progression", async t => {
  const server = createGameServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const site = `http://127.0.0.1:${server.address().port}`;

  async function request(path, payload, token, expected = 200) {
    const response = await fetch(site + "/api/rooms" + path, {
      method: payload === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    assert.equal(response.status, expected);
    return response.json();
  }

  assert.deepEqual(await request(""), []);
  const settings = { game: GAME_ID, title: "가족 퍼즐방", difficulty: "easy", rounds: 3, capacity: 2 };
  await request("", { ...settings, capacity: 7, name: "방장" }, null, 400);
  await request("", { ...settings, difficulty: "toString", name: "방장" }, null, 400);
  const owner = await request("", { ...settings, name: "방장" }, null, 201);
  const path = "/" + owner.state.code;
  assert.deepEqual(owner.state.settings, settings);
  assert.deepEqual(await request(""), [{ code: owner.state.code, title: settings.title, stage: "lobby", players: 1, capacity: 2 }]);
  await request(path + "/start", {}, owner.token, 409);
  const guest = await request(path + "/join", { name: "친구" }, null, 201);
  await request(path + "/join", { name: "세 번째" }, null, 409);
  await request(path, undefined, undefined, 403);
  await request(path + "/start", {}, guest.token, 403);
  let hostView = await request(path + "/start", {}, owner.token);
  assert.equal((await request(""))[0].stage, "question");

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
  assert.deepEqual(again.settings, settings);
  assert.ok(again.players.every(player => player.score === 0 && !player.submitted));

  const solo = await request("", { ...settings, title: "혼자 연습", capacity: 1, name: "연습" }, null, 201);
  const soloPath = "/" + solo.state.code;
  await request(soloPath + "/join", { name: "친구" }, null, 409);
  assert.equal((await request(soloPath + "/start", {}, solo.token)).stage, "question");
});
