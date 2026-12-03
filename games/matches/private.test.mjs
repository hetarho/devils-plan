import assert from "node:assert/strict";
import test from "node:test";
import { matches } from "./private.mjs";

const duo = [{ id: "a", name: "다람쥐" }, { id: "b", name: "문어" }];
const setup = (name, options = {}) => {
  const engine = matches[name];
  const game = engine.create({ players: duo, seed: 37, now: 0, difficulty: "normal", botDifficulty: "normal", rounds: 3, ...options });
  return { engine, game };
};
const titles = (view, label) => view.boards.find(board => board.label.startsWith(label));
const act = (engine, game, id, type, props = {}) => engine.act(game, id, { type, ...props }, 100);
const expire = (engine, game) => engine.advance(game, game.dueAt + 1);

test("memory poker exposes the cards only during observation, conceals rival markers and advances the ladder", () => {
  const { engine, game } = setup("memory-hands", { initialLadder: ["a", "b"] });
  assert.equal(engine.view(game, "a", 0).boards[1].cells.length, 16);
  assert.equal(game.duel[0], "b");
  expire(engine, game);
  assert.equal(game.phase, "mark");
  assert.equal(engine.view(game, "a", 30000).boards[1].cells[0].text, 1);
  assert.equal(act(engine, game, "a", "mark", { index: 0 }), true);
  assert.equal(act(engine, game, "a", "mark", { index: 3 }), true);
  assert.equal(act(engine, game, "a", "lock"), true);
  assert.equal(act(engine, game, "a", "mark", { index: 4 }), false);
  assert.equal(engine.view(game, "b", 30000).boards[1].cells[0].text, 1);
  for (const index of [6, 7]) assert.equal(act(engine, game, "b", "mark", { index }), true);
  assert.equal(act(engine, game, "b", "lock"), true);
  assert.equal(game.phase, "reveal");
  assert.equal(titles(engine.view(game, "a", 700), "다람쥐 승")?.cells.length ?? game.last.finalHands.length, 2);
  for (let step = 0; step < 100 && !game.result; step += 1) expire(engine, game);
  assert.ok(game.result, "the ladder eventually ends");
});

test("secret code requires the exclusive buzzer and the four ordered private markers", () => {
  const { engine, game } = setup("secret-code");
  const code = game.layout.solution;
  assert.equal(act(engine, game, "a", "lock"), false);
  for (const [index, card] of [...code].entries()) assert.equal(act(engine, game, "a", "place", { index, card }), true);
  assert.equal(titles(engine.view(game, "b", 0), "내 등록대").cells.every(cell => cell.text === "빈 슬롯"), true);
  assert.equal(act(engine, game, "a", "buzz"), true);
  assert.equal(act(engine, game, "b", "buzz"), false);
  assert.equal(act(engine, game, "a", "lock"), true);
  assert.equal(game.activity.correct, true);
  expire(engine, game);
  assert.equal(game.result.scores.a, 1);
  assert.equal(game.result.scores.b, 0);
});

test("piggy banks pass hidden totals and award only a successful live challenge", () => {
  const { engine, game } = setup("coin-trace");
  const sender = game.active;
  const recipient = duo.find(seat => seat.id !== sender).id;
  assert.equal(act(engine, game, recipient, "coin", { index: 0, delta: 1 }), false);
  assert.equal(act(engine, game, sender, "coin", { index: 0, delta: 1 }), true);
  assert.equal(act(engine, game, sender, "pass", { to: recipient }), true);
  assert.equal(titles(engine.view(game, sender, 100), "전달된 저금통").cells[0].detail, "내용 비공개");
  assert.equal(act(engine, game, recipient, "claim", { value: 3 }), true);
  assert.equal(act(engine, game, recipient, "challenge"), false);
  assert.equal(act(engine, game, sender, "challenge"), true);
  assert.equal(game.seats.find(seat => seat.id === sender).points, 1);
  assert.equal(game.seats.find(seat => seat.id === recipient).points, -1);
  assert.ok(titles(engine.view(game, sender, 100), "공개 전달 기록").cells.some(row => row.detail?.includes("검정 2")));
  for (let step = 0; step < 150; step += 1) expire(engine, game);
  assert.ok(game.round > 36);
  assert.equal(game.result, undefined);
  while (game.phase !== "deposit") expire(engine, game);
  const depositor = game.active;
  const claimant = duo.find(seat => seat.id !== depositor).id;
  game.seats.find(seat => seat.id === depositor).points = 4;
  assert.equal(act(engine, game, depositor, "coin", { index: 0, delta: 1 }), true);
  assert.equal(act(engine, game, depositor, "pass", { to: claimant }), true);
  assert.equal(act(engine, game, claimant, "claim", { value: game.banks.find(row => row.id === game.passed).coins[game.color] + 1 }), true);
  assert.equal(act(engine, game, depositor, "challenge"), true);
  assert.equal(game.result.scores[depositor], 1);
});

test("hidden word offers a private envelope and only publishes the target after scoring", () => {
  const { engine, game } = setup("word-compass");
  const first = game.speaker;
  const guesser = duo.find(seat => seat.id !== first).id;
  const choice = game.offers[0];
  assert.equal(JSON.stringify(engine.view(game, guesser, 0)).includes(choice), false);
  assert.equal(act(engine, game, guesser, "choose", { value: choice }), false);
  assert.equal(act(engine, game, first, "choose", { value: choice }), true);
  assert.equal(titles(engine.view(game, guesser, 0), "내 비밀 단어"), undefined);
  assert.equal(act(engine, game, first, "hint", { value: choice }), false);
  expire(engine, game);
  assert.equal(act(engine, game, guesser, "guess", { value: choice }), true);
  assert.equal(game.phase, "scored");
  assert.equal(game.seats.find(seat => seat.id === guesser).points, 1);
  assert.ok(engine.view(game, guesser, 0).title.includes(choice));
  for (let step = 0; step < 95 && !game.result; step += 1) expire(engine, game);
  assert.ok(game.result);
});

test("gradation compares cups in turn after privately enforcing inventory, total and order", () => {
  const { engine, game } = setup("gradation");
  for (const value of [0, 1, 1, 3, 4, 6, 9]) assert.equal(act(engine, game, "a", "add", { value }), true);
  for (const value of [1, 2, 2, 3, 4, 5, 8]) assert.equal(act(engine, game, "b", "add", { value }), true);
  assert.equal(act(engine, game, "a", "add", { value: 9 }), false);
  assert.deepEqual(titles(engine.view(game, "b", 100), "내 가림막").cells.map(cell => cell.text), [1, 2, 2, 3, 4, 5, 8]);
  assert.equal(act(engine, game, "a", "lock"), true);
  assert.equal(act(engine, game, "b", "lock"), true);
  const moving = game.actor;
  const following = duo.find(seat => seat.id !== moving).id;
  assert.equal(act(engine, game, following, "cup", { index: 6 }), false);
  assert.equal(act(engine, game, moving, "cup", { index: 6 }), true);
  assert.equal(titles(engine.view(game, following, 100), "공개 대결 받침").cells[0].text, "먹빛");
  assert.equal(act(engine, game, following, "cup", { index: 6 }), true);
  assert.equal(titles(engine.view(game, following, 100), "공개 대결 받침").cells.length, 2);
  for (let step = 0; step < 150 && !game.result; step += 1) expire(engine, game);
  assert.ok(game.result);
});

test("equation traffic lights validate authored secrets and count repeated characters one time per copy", () => {
  const { engine, game } = setup("equation-code");
  assert.equal(act(engine, game, "a", "lock", { value: "12+3*4=25" }), false);
  assert.equal(act(engine, game, "a", "lock", { value: "12+3×4=24" }), true);
  assert.equal(titles(engine.view(game, "b", 100), "내 봉인 수식"), undefined);
  assert.equal(act(engine, game, "b", "lock", { value: "10+9×2=28" }), true);
  assert.equal(act(engine, game, "a", "lock", { value: "20+4×2=28" }), true);
  assert.equal(game.history.length, 0);
  assert.equal(act(engine, game, "b", "lock", { value: "14+2×3=20" }), true);
  assert.equal(game.history[0].marks[0], "red");
  assert.equal(act(engine, game, "a", "lock", { value: "10+9×2=28" }), true);
  assert.equal(act(engine, game, "b", "lock", { value: "13+2×4=21" }), true);
  assert.deepEqual(game.result.scores, { a: 1, b: 0 });
});

test("all six tables can reach settlement without a browser client taking actions", () => {
  const players = duo.map(player => ({ ...player, bot: true }));
  for (const key of Object.keys(matches)) {
    const { engine, game } = setup(key, { players, seed: 1199 });
    for (let step = 0; step < 180 && !game.result; step += 1) expire(engine, game);
    assert.ok(game.result, key + " should finish through automatic deadlines");
    assert.ok(Object.values(game.result.scores).every(score => Number.isFinite(score) && score >= 0 && score <= 1), key);
  }
});
