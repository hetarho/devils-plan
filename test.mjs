import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createArchiveServer } from "./server.mjs";
import { createQuiz, publicPuzzle, ROUND_COUNT } from "./public/puzzles.js";

test("each seeded quiz has five supported boards and exactly one correct choice per round", () => {
  const weights = [
    stack => Math.max(0, stack.length - 1),
    stack => Number(stack.length === 2),
    stack => Number(stack.at(-1) === "mint"),
    stack => Number(stack[0] === "violet" && stack[1] === "mint") + Number(stack[1] === "violet" && stack[2] === "mint"),
    stack => Number(stack[2] === "violet"),
  ];
  for (let seed = 0; seed < 100; seed += 1) {
    const quiz = createQuiz(seed, { demo: seed === 0 });
    assert.equal(quiz.length, ROUND_COUNT);
    quiz.forEach((puzzle, index) => {
      const cells = puzzle.board.flat();
      assert.equal(cells.length, 25);
      assert.ok(cells.every(stack => stack.length <= 3 && stack.every(color => ["violet", "mint"].includes(color))));
      assert.equal(puzzle.answer, cells.reduce((sum, stack) => sum + weights[index](stack), 0));
      assert.equal(new Set(puzzle.options).size, 4);
      assert.equal(puzzle.options.filter(value => value === puzzle.answer).length, 1);
      assert.equal(publicPuzzle(puzzle).answer, undefined);
    });
  }
});

test("room members share five rounds, advance as host, and can rematch", async t => {
  const server = createArchiveServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const site = `http://127.0.0.1:${server.address().port}`;

  async function request(path, payload, token, expected = 200) {
    const response = await fetch(site + "/api/rooms" + path, {
      method: payload === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token || ""}` },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    assert.equal(response.status, expected);
    return response.json();
  }

  const owner = await request("", { name: "방장" }, null, 201);
  const path = "/" + owner.state.code;
  await request(path + "/start", {}, owner.token, 409);
  const guest = await request(path + "/join", { name: "친구" }, null, 201);
  await request(path, undefined, undefined, 403);
  await request(path + "/start", {}, guest.token, 403);
  let hostView = await request(path + "/start", {}, owner.token);

  for (let round = 0; round < ROUND_COUNT; round += 1) {
    const guestView = await request(path, undefined, guest.token);
    assert.deepEqual(hostView.puzzle, guestView.puzzle);
    assert.equal(hostView.puzzle.answer, undefined);
    await request(path + "/answer", { round, value: -1 }, guest.token, 400);
    const value = hostView.puzzle.options[0];
    const pending = await request(path + "/answer", { round, value }, owner.token);
    assert.equal(pending.stage, "question");
    await request(path + "/answer", { round, value: hostView.puzzle.options[1] }, owner.token, 409);
    const reveal = round === 0
      ? await request(path + "/reveal", { round }, owner.token)
      : await request(path + "/answer", { round, value }, guest.token);
    assert.equal(reveal.stage, "reveal");
    assert.ok(reveal.puzzle.options.includes(reveal.puzzle.answer));
    assert.equal(reveal.players.find(player => player.id === guest.state.selfId).submitted, round !== 0);
    await request(path + "/next", { round }, guest.token, 403);
    hostView = await request(path + "/next", { round }, owner.token);
    await request(path + "/next", { round }, owner.token, 409);
  }
  assert.equal(hostView.stage, "finished");
  const again = await request(path + "/rematch", {}, owner.token);
  assert.equal(again.stage, "lobby");
  assert.ok(again.players.every(player => player.score === 0 && !player.submitted));
});
