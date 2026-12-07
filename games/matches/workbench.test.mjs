import test from "node:test";
import assert from "node:assert/strict";
import { matches } from "./workbench.mjs";

const players = [
  { id: "a", name: "도전자", bot: false },
  { id: "b", name: "상대", bot: false },
];

function setup(id, overrides = {}) {
  const match = matches[id];
  return [match, match.create({ players, seed: 42, now: 0, difficulty: "normal", ...overrides })];
}

function perform(match, game, move, id = "a", now = 1) {
  assert.equal(match.act(game, id, move, now), true, JSON.stringify(move));
}

function placePiece(match, game, set, piece) {
  const { solution } = game.panels[set].pieces[piece];
  for (let turns = 0; turns < solution.rotation; turns += 1) perform(match, game, { type: "rotate", set, piece });
  if (solution.flip) perform(match, game, { type: "flip", set, piece });
  perform(match, game, { type: "place", set, piece, anchor: solution.anchor });
}

function placePanels(match, game, skip = () => false) {
  for (const [set, panel] of game.panels.entries()) {
    for (const { piece } of panel.pieces) if (!skip(set, piece)) placePiece(match, game, set, piece);
  }
}

function assembleKey(match, game) {
  for (const { piece, solution } of game.panels[0].pieces) {
    while (game.hand.rotation !== solution.rotation) perform(match, game, { type: "turn" });
    if (game.hand.flip !== solution.flip) perform(match, game, { type: "mirror" });
    perform(match, game, { type: "place", set: 0, piece, anchor: solution.anchor });
  }
}

test("Piece Puzzle rotates and places the actual eight connected pieces on private boards", () => {
  const [match, game] = setup("piece-fit");
  assert.equal(game.panels[0].pieces.length, 8);
  assert.equal(match.act(game, "a", { type: "place", set: 0, piece: 0, anchor: -1 }, 1), false);
  assert.equal(match.act(game, "a", { type: "place", set: 0, piece: 100, anchor: 5 }, 1), false);
  placePanels(match, game, (set, piece) => piece === 7);
  // The buzzer on an unfinished shape passes nobody.
  perform(match, game, { type: "buzz" });
  assert.match(match.view(game, "a").help, /아직 완성이 아니에요/);
  assert.equal(game.result, undefined);
  assert.equal(match.view(game, "b").boards[0].cells.some(entry => entry.text), false);
  perform(match, game, { type: "lift", set: 0, piece: 0 });
  const { anchor } = game.panels[0].pieces[0].solution;
  perform(match, game, { type: "place", set: 0, piece: 0, anchor });
  assert.equal(game.result, undefined);
  placePiece(match, game, 0, 7);
  assert.equal(match.view(game, "a").boards[0].cells.filter(entry => entry.tone !== "mosaic-void" && entry.tone !== "mosaic-recess").length, 27);
  assert.equal(game.result, undefined, "the finished shape is checked only at the buzzer");
  perform(match, game, { type: "buzz" });
  assert.deepEqual(game.result.scores, { a: 1, b: 0 });
  assert.deepEqual(game.result.ranking, ["a", "b"]);
});

test("Piece Puzzle uses an occupied grab point even when the shape origin is outside the recess", () => {
  let offset = 0;
  for (let seed = 1; seed < 20; seed += 1) {
    const [match, game] = setup("piece-fit", { seed });
    const panel = game.panels[0];
    for (const { piece } of panel.pieces) {
      perform(match, game, { type: "rotate", set: 0, piece });
      const view = match.view(game, "a");
      const source = view.groups[0].controls[piece];
      const anchor = [...panel.target].map(cell => cell - source.drag.grabY * panel.width - source.drag.grabX).find(corner =>
        corner >= 0 && !panel.target.has(corner) && source.shape.every(([x, y]) =>
          corner % panel.width + x < panel.width && panel.target.has(corner + y * panel.width + x)));
      if (anchor === undefined) continue;
      const landing = anchor + source.drag.grabY * panel.width + source.drag.grabX;
      perform(match, game, { ...source.drag, ...view.boards[0].cells[landing].drop });
      assert.equal(match.view(game, "a").boards[0].cells[landing].text, piece + 1);
      offset += 1;
      break;
    }
  }
  assert.ok(offset > 0);
  for (let seed = 1; seed < 20; seed += 1) {
    const [match, game] = setup("piece-fit", { seed });
    const panel = game.panels[0];
    for (const { piece, solution } of panel.pieces) {
      for (let turns = 0; turns < solution.rotation; turns += 1) {
        perform(match, game, { type: "rotate", set: 0, piece });
      }
      if (solution.flip) perform(match, game, { type: "flip", set: 0, piece });
      const view = match.view(game, "a");
      const source = view.groups[0].controls[piece];
      const landing = solution.anchor + source.drag.grabY * panel.width + source.drag.grabX;
      const target = view.boards[0].cells[landing];
      assert.ok(target.drop);
      perform(match, game, { ...source.drag, ...target.drop });
      assert.equal(match.view(game, "a").boards[0].cells[landing].text, piece + 1);
    }
    perform(match, game, { type: "buzz" });
    assert.equal(game.result.scores.a, 1);
  }
});

function solveColor(match, game, set, skip = -1) {
  perform(match, game, { type: "panel", set });
  const { width, height } = match.view(game, "a").bench;
  const angle = 37 * Math.PI / 180;
  for (const [piece, { home }] of game.sets[set].pieces.entries()) {
    if (piece === skip) continue;
    perform(match, game, { type: "pose", set, piece, angle: home.angle + 37,
      x: width * .52 + home.x * Math.cos(angle) - home.y * Math.sin(angle),
      y: height * .48 + home.x * Math.sin(angle) + home.y * Math.cos(angle) });
  }
}

test("Symmetry checks all three private shapes only at the buzzer", () => {
  const [match, game] = setup("symmetric");
  const original = match.view(game, "b").bench.pieces;
  assert.equal(match.act(game, "a", { type:"flip", set:0, piece:0 }), false);
  for (const angle of [Infinity, NaN, "45"]) {
    assert.equal(match.act(game, "a", { type:"pose", set:0, piece:0, x:60, y:60, angle }), false);
  }
  solveColor(match, game, 0, 0);
  solveColor(match, game, 1);
  solveColor(match, game, 2);
  perform(match, game, { type:"buzz" });
  assert.equal(game.result, undefined);
  assert.match(match.view(game, "a").help, /아직 통과/);
  solveColor(match, game, 0);
  assert.equal(game.result, undefined);
  assert.deepEqual(match.view(game, "b").bench.pieces, original);
  assert.ok(!JSON.stringify(match.view(game,"b")).includes('"home"'));
  perform(match, game, { type:"buzz" });
  assert.deepEqual(game.result.scores, { a:1, b:0 });
});

test("one invalid colour keeps the whole symmetry buzzer open, with the same feedback", () => {
  const [match, game] = setup("symmetric", { seed: 7 });
  assert.equal(game.sets[0].id, "brook");
  solveColor(match, game, 1);
  solveColor(match, game, 2);
  perform(match, game, { type: "panel", set: 0 });
  const { width, height } = match.view(game, "a").bench;
  // The blue set consists of two equal-height strips. Slide the first strip sideways to
  // make a connected staggered outline with half-turn symmetry and no mirror line.
  const messages = new Set();
  for (const [dx, dy] of [[0, -8], [0, 8], [22, 0], [0, 0]]) {
    for (const [piece, { home }] of game.sets[0].pieces.entries()) {
      perform(match, game, { type: "pose", set: 0, piece, angle: home.angle,
        x: width / 2 + home.x + (piece < 2 ? dx : 0),
        y: height / 2 + home.y + (piece < 2 ? dy : 0) });
    }
    perform(match, game, { type: "buzz" });
    if (dx || dy) {
      assert.equal(game.result, undefined);
      messages.add(match.view(game, "a").help);
    } else assert.equal(game.result.scores.a, 1);
  }
  assert.equal(messages.size, 1);
});

test("Vault follows the outlet, the lit mark and the twelve-piece key before the single challenge", () => {
  const [match, game] = setup("vault", { players: players.slice(0, 1) });
  assert.equal(match.act(game, "a", { type: "tear", part: "wall" }, 1), false);
  assert.equal(match.act(game, "a", { type: "insert" }, 1), false);
  perform(match, game, { type: "inspect", part: "vanity" });
  perform(match, game, { type: "tear", part: "outlet" });
  assert.equal(match.act(game, "a", { type: "tear", part: "wall" }, 1), false);
  perform(match, game, { type: "insert" });
  perform(match, game, { type: "tear", part: "wall" });
  assert.equal(game.phase, "key");
  assert.equal(game.panels[0].pieces.length, 12);
  assert.equal(match.act(game, "a", { type: "challenge" }, 1), false);
  assembleKey(match, game);
  assert.equal(game.phase, "vault");
  perform(match, game, { type: "challenge" });
  perform(match, game, { type: "reach", way: "careful" });
  assert.equal(game.result, undefined);
  perform(match, game, { type: "reach", way: "topple" });
  assert.deepEqual(game.result.scores, { a: 1 });
  assert.deepEqual(game.result.curse, { by: "a", target: null });
});

test("Divine Test moves unique 1–49 blocks and validates every magic line", () => {
  const [match, game] = setup("magic", { players: players.slice(0, 1) });
  assert.equal(match.act(game, "a", { type: "place", block: 1, cell: 5 }, 1), false);
  assert.equal(game.solution.indexOf(1), 3);
  assert.equal(match.act(game, "a", { type: "place", block: 8, cell: 3 }, 1), false);
  for (const [cell, block] of game.solution.entries()) {
    assert.equal(game.phase, "work");
    if (block > 1) perform(match, game, { type: "place", cell, block });
  }
  assert.equal(new Set(game.players[0].cells).size, 49);
  assert.equal(game.players[0].cells.slice(0, 7).reduce((acc, value) => acc + value, 0), 175);
  assert.equal(game.phase, "reward");
  perform(match, game, { type: "reward", choice: "pieces" });
  assert.deepEqual(game.result.scores, { a: 1 });
});

test("seeded piece, symmetry, and magic boards have distinct valid solutions", () => {
  const unique = new Map(["piece-fit", "symmetric", "magic"].map(id => [id, new Set()]));
  for (let index = 1; index <= 32; index += 1) {
    const seed = Math.imul(index, 0x9e3779b1) >>> 0;
    for (const [id, signatures] of unique) {
      const [match, game] = setup(id, { seed });
      if (id === "magic") {
        signatures.add(game.solution.join(","));
        assert.equal(new Set(game.solution).size, 49);
        for (const [cell, block] of game.solution.entries()) {
          if (block !== 1) perform(match, game, { type: "place", cell, block });
        }
      } else if (id === "symmetric") {
        signatures.add(game.sets.map(set => set.id).join("/"));
        for (const set of game.sets.keys()) solveColor(match, game, set);
        perform(match, game, { type: "buzz" });
      } else {
        signatures.add(game.panels.map(panel => [...panel.target].sort((a, b) => a - b).join(",")).join("/"));
        for (const panel of game.panels) {
          for (const piece of panel.pieces) {
            const remaining = new Set(piece.shape.map(([x, y]) => x + y * 100));
            const visited = [remaining.values().next().value];
            remaining.delete(visited[0]);
            for (let i = 0; i < visited.length; i += 1) {
              const cell = visited[i];
              for (const next of [cell - 1, cell + 1, cell - 100, cell + 100]) {
                if (remaining.delete(next)) visited.push(next);
              }
            }
            assert.equal(remaining.size, 0, id);
          }
        }
        placePanels(match, game);
        perform(match, game, { type: "buzz" });
      }
      if (id === "magic") perform(match, game, { type: "reward", choice: "pieces" });
      assert.equal(game.result.scores.a, 1, id);
    }
  }
  for (const [id, signatures] of unique) assert.ok(signatures.size >= 10, id);
});

test("Loop Fence accepts a continuous loop of active segments, with visible marks only for the owner", () => {
  const [match, game] = setup("loop-fence");
  assert.equal(match.act(game, "a", { type: "edge", from: 0, to: 2 }, 1), false);
  perform(match, game, { type: "tool", tool: "cross" });
  perform(match, game, { type: "edge", from: 0, to: 1 });
  assert.equal(match.view(game, "a").boards[0].cells[1].text, "×");
  assert.equal(match.view(game, "b").boards[0].cells[1].text, "─");
  perform(match, game, { type: "tool", tool: "fence" });
  for (const code of game.outer) {
    const [from, to] = code.split(".").map(Number);
    perform(match, game, { type: "edge", from, to });
  }
  perform(match, game, { type: "buzz" });
  assert.deepEqual(game.result.scores, { a: 1, b: 0 });
});

test("Tower executes exactly the lowest declared bid and persistently transfers a top block group", () => {
  const [match, game] = setup("equation-tower");
  const route = game.aim.route;
  assert.ok(route.length >= 1);
  assert.equal(match.act(game, "a", { type: "stack", ...route[0] }, 1), false);
  perform(match, game, { type: "buzz" }, "a", 1);
  perform(match, game, { type: "limit", limit: route.length + 1 }, "a", 2);
  perform(match, game, { type: "buzz" }, "b", 3);
  assert.equal(match.act(game, "b", { type: "limit", limit: route.length + 1 }, 4), false);
  perform(match, game, { type: "limit", limit: route.length }, "b", 5);
  assert.equal(game.phase, "build");
  assert.equal(match.act(game, "a", { type: "stack", ...route[0] }, 6), false);
  const before = game.stacks.map(stack => stack.slice());
  for (const step of route) {
    perform(match, game, { type: "select", from: step.from, count: step.count }, "b", 7);
    if (step.flip) perform(match, game, { type: "reverse" }, "b", 7);
    perform(match, game, { type: "place", to: step.to }, "b", 8);
  }
  assert.notDeepEqual(game.stacks, before);
  assert.equal(game.players.find(player => player.id === "b").score, 2);
  assert.equal(game.round, 2);
});

test("Tower keeps the points and announced limits on the table through the bids and the build, and files them away at the end", () => {
  const [match, game] = setup("equation-tower");
  const scores = viewer => match.view(game, viewer).boards.find(board => board.style === "score-board");
  const seat = (viewer, id) => scores(viewer).cells[game.players.findIndex(player => player.id === id)];
  assert.deepEqual(["a", "b", "ghost"].map(viewer => scores(viewer).keep), [true, true, true]);
  assert.equal(seat("b", "a").detail, "0점");
  perform(match, game, { type: "buzz" }, "a", 1);
  assert.equal(scores("b").keep, true, "the declaring seat's rival waits with the points in view");
  perform(match, game, { type: "limit", limit: 4 }, "a", 2);
  assert.equal(seat("b", "a").detail, "0점 · 4회 선언");
  assert.equal(seat("b", "a").tone, "gold", "the standing limit is the one to undercut");
  assert.equal(seat("b", "b").tone, undefined);
  perform(match, game, { type: "buzz" }, "b", 3);
  perform(match, game, { type: "limit", limit: 3 }, "b", 4);
  assert.equal(game.phase, "build");
  game.players[0].score = -1;
  for (const viewer of ["a", "b"]) {
    assert.equal(scores(viewer).keep, true);
    assert.equal(seat(viewer, "b").detail, "0점 · 0/3회 이동");
    assert.equal(seat(viewer, "b").tone, "gold");
    assert.equal(seat(viewer, "a").detail, "-1점 · 4회 선언", "points and limits read the same for the builder and the watcher");
  }
  assert.deepEqual(match.view(game, "b").groups.map(group => group.style), ["tower-moves", "tower-moves"]);
  assert.deepEqual(match.view(game, "a").groups, [], "the seat waiting for the build has nothing to press");
  perform(match, game, { type: "pass" }, "b", 5);
  game.phase = "finished";
  game.result = { ranking: ["a", "b"] };
  assert.equal(scores("a").keep, false);
});

test("Every workbench game completes with bots and produces a final score under each difficulty", () => {
  for (const id of Object.keys(matches)) {
    for (const difficulty of ["easy", "normal", "hard"]) {
      const [match, game] = setup(id, { players: [{ ...players[0], bot: true }], difficulty });
      match.advance(game, 2 * 60 * 60 * 1000);
      assert.equal(game.phase, "finished", id + " " + difficulty);
      assert.equal(game.result.scores.a, 1, id + " " + difficulty);
    }
  }
});
