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

function placePanels(match, game) {
  for (const [set, panel] of game.panels.entries()) {
    for (const { piece, solution } of panel.pieces) {
      for (let turns = 0; turns < solution.rotation; turns += 1) {
        perform(match, game, { type: "rotate", set, piece });
      }
      perform(match, game, { type: "place", set, piece, anchor: solution.anchor });
    }
  }
}

test("Piece Puzzle rotates and places the actual eight connected pieces on private boards", () => {
  const [match, game] = setup("piece-fit");
  assert.equal(game.panels[0].pieces.length, 8);
  assert.equal(match.act(game, "a", { type: "place", set: 0, piece: 0, anchor: -1 }, 1), false);
  assert.equal(match.act(game, "a", { type: "place", set: 0, piece: 100, anchor: 5 }, 1), false);
  perform(match, game, { type: "buzz" });
  assert.equal(game.result, undefined);
  placePanels(match, game);
  assert.equal(match.view(game, "a").boards[0].cells.filter(entry => entry.tone !== "mosaic-void" && entry.tone !== "mosaic-recess").length, 27);
  assert.equal(match.view(game, "b").boards[0].cells.some(entry => entry.text), false);
  perform(match, game, { type: "lift", set: 0, piece: 0 });
  const { anchor } = game.panels[0].pieces[0].solution;
  perform(match, game, { type: "place", set: 0, piece: 0, anchor });
  perform(match, game, { type: "buzz" });
  assert.deepEqual(game.result.scores, { a: 1, b: 0 });
});

test("Piece Puzzle uses an occupied grab point even when the shape origin is outside the recess", () => {
  const [match, game] = setup("piece-fit", { seed: 1 });
  const panel = game.panels[0];
  const piece = 2;
  const anchor = 15;
  assert.equal(panel.target.has(anchor), false);
  perform(match, game, { type: "rotate", set: 0, piece });
  perform(match, game, { type: "rotate", set: 0, piece });
  const view = match.view(game, "a");
  const source = view.groups[0].controls[piece];
  const landing = anchor + source.drag.grabY * panel.width + source.drag.grabX;
  const target = view.boards[0].cells[landing];
  assert.ok(target.drop);
  perform(match, game, { ...source.drag, ...target.drop });
  assert.equal(match.view(game, "a").boards[0].cells[landing].text, piece + 1);
  for (let seed = 1; seed < 20; seed += 1) {
    const [match, game] = setup("piece-fit", { seed });
    const panel = game.panels[0];
    for (const { piece, solution } of panel.pieces) {
      for (let turns = 0; turns < solution.rotation; turns += 1) {
        perform(match, game, { type: "rotate", set: 0, piece });
      }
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

test("Symmetry requires all three completed and joined sets", () => {
  const [match, game] = setup("symmetric");
  perform(match, game, { type: "panel", set: 2 });
  assert.equal(match.view(game, "a").boards[0].label, "녹색 공방");
  placePanels(match, game);
  perform(match, game, { type: "lift", set: 0, piece: 0 });
  perform(match, game, { type: "buzz" });
  assert.equal(game.result, undefined);
  perform(match, game, { type: "place", set: 0, piece: 0, anchor: game.panels[0].pieces[0].solution.anchor });
  perform(match, game, { type: "buzz" });
  assert.deepEqual(game.result.scores, { a: 1, b: 0 });
});

test("Vault exposes the block recess after exploration and awards the token only past the stone path", () => {
  const [match, game] = setup("vault", { players: players.slice(0, 1) });
  assert.equal(match.view(game, "a").boards[0].cells.some(cell => cell.text === "토큰"), false);
  assert.equal(match.act(game, "a", { type: "unlock" }, 1), false);
  perform(match, game, { type: "inspect", part: "socket" });
  assert.equal(game.panels[0].pieces.length, 12);
  assert.equal(match.act(game, "a", { type: "unlock" }, 1), false);
  placePanels(match, game);
  perform(match, game, { type: "unlock" });
  assert.equal(match.act(game, "a", { type: "walk", cell: 5 }, 1), false);
  const paths = [[game.position]];
  const visited = new Set([game.position]);
  for (let i = 0; i < paths.length; i += 1) {
    const path = paths[i];
    const last = path.at(-1);
    if (last === 5) {
      for (const cell of path.slice(1)) perform(match, game, { type: "walk", cell });
      break;
    }
    for (const next of [last - 1, last + 1, last - 6, last + 6]) {
      if (next < 0 || next >= 30 || visited.has(next) || game.shelves.has(next)) continue;
      if (Math.abs(last % 6 - next % 6) + Math.abs(Math.floor(last / 6) - Math.floor(next / 6)) !== 1) continue;
      visited.add(next);
      paths.push([...path, next]);
    }
  }
  assert.deepEqual(game.result.scores, { a: 1 });
});

test("Divine Test moves unique 1–49 blocks and validates every magic line", () => {
  const [match, game] = setup("magic", { players: players.slice(0, 1) });
  assert.equal(match.act(game, "a", { type: "place", block: 1, cell: 5 }, 1), false);
  assert.equal(match.act(game, "a", { type: "place", block: 8, cell: game.solution.indexOf(1) }, 1), false);
  for (const [cell, block] of game.solution.entries()) {
    if (block > 1) perform(match, game, { type: "place", cell, block });
  }
  assert.equal(new Set(game.players[0].cells).size, 49);
  assert.equal(game.players[0].cells.slice(0, 7).reduce((acc, value) => acc + value, 0), 175);
  perform(match, game, { type: "buzz" });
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
      }
      perform(match, game, { type: "buzz" });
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
