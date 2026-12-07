import assert from "node:assert/strict";
import test from "node:test";
import { matches } from "./arena.mjs";
import { drawSpotScene, SPOT_SCENE_COUNT } from "./spot-scenes.mjs";
import { randomSource } from "../toolkit.mjs";

const players = [
  { id: "a", name: "하루", bot: false },
  { id: "b", name: "보라", bot: false },
];
const config = { players, difficulty: "normal", botDifficulty: "normal", now: 0, rounds: 3, seed: 2027 };

test("the exile rectangle game removes each correct player until one remains", () => {
  const rule = matches["rect-sum"];
  const game = rule.create({ ...config, matchVariant: "exile", players: players.concat({ id: "c", name: "채원" }) });
  assert.equal(game.phase, "race");
  assert.ok(rule.act(game, "a", { type: "buzz" }, 1));
  assert.ok(rule.act(game, "a", { type: "say", value: game.answer }, 2));
  rule.advance(game, game.dueAt);
  assert.equal(rule.act(game, "a", { type: "buzz" }, 2500), false);
  assert.ok(rule.act(game, "b", { type: "buzz" }, 2501));
  assert.ok(rule.act(game, "b", { type: "say", value: game.answer }, 2502));
  rule.advance(game, game.dueAt);
  assert.deepEqual(game.result.scores, { a: 1, b: 1, c: 0 });
});

test("a tie across the survival line gives only the tied seats the two-minute spot round", () => {
  const rule = matches["spot-diff"];
  const seats = players.concat([{ id: "c", name: "채원" }, { id: "d", name: "다희" }]);
  const game = rule.create({ ...config, players: seats });
  for (let round = 1; round <= 3; round += 1) {
    rule.advance(game, game.dueAt);
    rule.advance(game, game.dueAt);
    for (const [index, seat] of seats.entries()) {
      const now = game.dueAt - 1;
      for (const cell of game.changed.slice(0, [3, 2, 2, 1][index])) {
        assert.ok(rule.act(game, seat.id, { type: "mark", cell }, now));
      }
      assert.ok(rule.act(game, seat.id, { type: "lock" }, now));
    }
    const next = game.dueAt;
    rule.advance(game, next);
    if (round === 3) assert.equal(game.dueAt - next, 120000);
  }
  assert.equal(game.round, 4);
  assert.deepEqual([...game.tieSeats], ["b", "c"]);
  rule.advance(game, game.dueAt);
  rule.advance(game, game.dueAt);
  assert.equal(rule.act(game, "a", { type: "mark", cell: game.changed[0] }, 0), false);
  assert.ok(rule.act(game, "c", { type: "mark", cell: game.changed[0] }, 0));
  assert.ok(rule.act(game, "b", { type: "lock" }, 0));
  assert.ok(rule.act(game, "c", { type: "lock" }, 0));
  assert.ok(game.result.scores.c > game.result.scores.b);
});

test("rectangle buzzer grants exclusive speech, locks a wrong team and awards only a winner", () => {
  const rule = matches["rect-sum"];
  const game = rule.create(config);
  assert.equal(rule.act(game, "a", { type: "say", value: game.answer }, 0), false);
  assert.ok(rule.act(game, "a", { type: "buzz" }, 1));
  assert.equal(rule.act(game, "b", { type: "buzz" }, 2), false);
  assert.equal(rule.view(game, "b").entry, undefined);
  assert.ok(rule.view(game, "a").entry);
  assert.ok(rule.act(game, "a", { type: "say", value: game.answer + 1 }, 3));
  assert.equal(rule.act(game, "a", { type: "buzz" }, 4), false);
  assert.ok(rule.act(game, "b", { type: "buzz" }, 5));
  assert.ok(rule.act(game, "b", { type: "say", value: game.answer }, 6));
  assert.equal(game.phase, "point");
  rule.advance(game, game.dueAt);
  assert.ok(rule.act(game, "b", { type: "buzz" }, 2500));
  assert.ok(rule.act(game, "b", { type: "say", value: game.answer }, 2501));
  rule.advance(game, game.dueAt);
  assert.deepEqual(game.result.scores, { a: 0, b: 1 });
});

test("the rectangle numbers stay required reading before the buzz, while guessing and for the seat that may not answer", () => {
  const rule = matches["rect-sum"];
  const game = rule.create(config);
  const numbers = id => rule.view(game, id).boards.find(board => board.style === "paper");
  assert.equal(numbers("a").keep, true);
  assert.deepEqual(numbers("a").cells.map(cell => cell.text), game.numbers.map(value => value || undefined));
  assert.ok(rule.act(game, "a", { type: "buzz" }, 1));
  for (const id of ["a", "b"]) assert.equal(numbers(id).keep, true);
  assert.deepEqual(rule.view(game, "b").entry, undefined);
  assert.ok(rule.view(game, "a").entry);
});

test("spot the difference uses actual props, enforces the blackout and only shows private marks before scoring", () => {
  const rule = matches["spot-diff"];
  const game = rule.create(config);
  const imageKey = cell => `${cell.sprite}/${cell.imageTurn}`;
  const first = rule.view(game, "a").boards[0].cells.map(imageKey);
  assert.equal(first.length, 16);
  const scene = rule.view(game, "b").boards[0].cells;
  assert.ok(scene.some(cell => cell.image?.endsWith(".webp")));
  assert.ok(scene.some(cell => !cell.image && cell.ariaLabel.includes("빈자리")));
  assert.equal(rule.act(game, "a", { type: "mark", cell: 0 }, 1), false);
  rule.advance(game, game.dueAt);
  assert.equal(rule.view(game, "a").boards.length, 0);
  rule.advance(game, game.dueAt);
  const second = rule.view(game, "a").boards[0].cells.map(imageKey);
  const count = game.changed.length;
  assert.ok(count >= 3 && count <= 5);
  assert.equal(first.filter((cell, index) => cell !== second[index]).length, count);
  for (const cell of game.changed) assert.ok(rule.act(game, "a", { type: "mark", cell }, 3));
  assert.equal(rule.view(game, "a").boards[0].cells.filter(cell => cell.text === "×").length, count);
  assert.equal(rule.view(game, "b").boards[0].cells.filter(cell => cell.text === "×").length, 0);
  assert.ok(rule.act(game, "a", { type: "lock" }, 4));
  assert.ok(rule.act(game, "b", { type: "lock" }, 5));
  assert.equal(game.seats[0].score, count);
});

test("spot scenes exhaust a room deck without repetition and each pair differs in exactly five places", () => {
  const seen = new Set();
  const deck = { seen };
  const random = randomSource(1729);
  let previousTheme;
  for (let round = 0; round < SPOT_SCENE_COUNT * 2; round += 1) {
    const { key, theme, before, after, changed } = drawSpotScene(deck, random, ["easy", "normal", "hard"][round % 3]);
    assert.equal(seen.size, round % SPOT_SCENE_COUNT + 1);
    assert.ok(seen.has(key));
    assert.notEqual(theme.id, previousTheme);
    previousTheme = theme.id;
    assert.equal(before.length, 16);
    assert.equal(after.length, 16);
    assert.equal(changed.length, 5);
    assert.deepEqual(before.flatMap((item, index) =>
      item?.prop === after[index]?.prop && item?.turn === after[index]?.turn ? [] : [index]), changed);
    assert.ok(after.filter(Boolean).every(item => Number.isInteger(item.prop)));
    assert.equal(changed.filter(index => before[index] === null).length, 1);
    assert.equal(changed.filter(index => after[index] === null).length, 1);
    assert.equal(new Set(after.filter(Boolean).map(item => item.prop)).size, after.filter(Boolean).length);
  }
  assert.ok(SPOT_SCENE_COUNT >= 50);
});

test("card janggi masks programmed cards and moves a real pawn on both boards", () => {
  const rule = matches["card-program"];
  const game = rule.create(config);
  const first = game.order[0].id;
  const second = game.order[1].id;
  for (const [seat, order] of [[first, [0, 3, 2, 4, 1]], [second, [1, 2, 3, 4]]]) {
    for (const card of order) assert.ok(rule.act(game, seat, { type: "card", card }, 1));
    assert.ok(rule.act(game, seat, { type: "seal" }, 2));
  }
  assert.equal(game.phase, "move");
  const view = rule.view(game, first);
  const otherView = rule.view(game, second);
  assert.ok(view.groups.some(group => group.label === "공개 이동 카드"));
  assert.ok(!otherView.groups.some(group => group.label.includes("나만 보는")));
  const from = view.boards[0].cells.findIndex(cell => cell.drag);
  const move = [-1, 1, -5, 5].map(offset => from + offset).find(to => to >= 0 && to < 30 &&
    !game.pawns.some(piece => piece.cell === to && piece.id === first) &&
    (Math.abs(to % 5 - from % 5) + Math.abs(Math.floor(to / 5) - Math.floor(from / 5)) === 1));
  assert.equal(rule.act(game, second, { type: "move", from, to: move }, 3), false);
  assert.ok(rule.act(game, first, { type: "move", from, to: move }, 4));
  assert.equal(game.pawns.find(pawn => pawn.cell === move).id, first);
});

test("color link accepts a contested route with six contiguous cells and a placed matching end", () => {
  const rule = matches["color-path"];
  const game = rule.create(config);
  // This route is checked on a board without the black and white pairs some rounds start with.
  for (const pair of game.pairs) pair.ends = [];
  const opening = game.active;
  const mover = players[opening].id;
  const rival = players[1 - opening].id;
  assert.ok(rule.act(game, mover, { type: "place", color: 0, cell: 1 }, 1));
  assert.equal(rule.act(game, mover, { type: "place", color: 1, cell: 2 }, 2), false);
  assert.ok(rule.act(game, rival, { type: "challenge" }, 2));
  assert.ok(rule.act(game, mover, { type: "trace-color", color: 0 }, 3));
  assert.equal(rule.act(game, mover, { type: "trace", cell: 21 }, 4), false);
  for (const cell of [2, 3, 4, 5, 6]) assert.ok(rule.act(game, mover, { type: "trace", cell }, 5));
  assert.ok(rule.act(game, mover, { type: "end-trace" }, 6));
  // The next round's board is dealt at once so the loser can choose the order; the proven board stays on show.
  assert.deepEqual(game.last.pairs[0].ends, [1, 6]);
  assert.deepEqual(game.last.paths[0], [1, 2, 3, 4, 5, 6]);
  assert.equal(game.seats[opening].score, 1);
  assert.equal(game.seats[game.active].id, rival);
});
