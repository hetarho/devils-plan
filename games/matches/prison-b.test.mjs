import assert from "node:assert/strict";
import test from "node:test";
import { advanceWallBoard, createWallBoard, leaveWallBoard, playWallBoard, wallBoardView } from "../wall-board.mjs";
import { advanceGomoku, createGomoku, gomokuView, leaveGomoku, playGomoku } from "../gomoku.mjs";
import { BOT_LEVEL_IDS } from "../../public/bot-levels.js";
import { botDueAt } from "../bot-level.mjs";
import { GOMOKU_FIELDS, GOMOKU_SIZE, gomokuLine, gomokuOptions, gomokuSpan, gomokuWins } from "../../public/gomoku-rules.js";

const humans = count => ["가", "나", "다"].slice(0, count).map((name, index) => ({ id: "h" + index, name, bot: false }));
const bots = count => ["가", "나", "다"].slice(0, count).map((name, index) => ({ id: "b" + index, name, bot: true }));
const cellOf = (x, y) => y * 7 + x;
const nonIncreasing = times => times.every((time, index) => index === 0 || time <= times[index - 1]);
const targets = (view, from) => view.moves.filter(move => move.from === from && !move.break).map(move => move.to).sort((a, b) => a - b);

// Lays walls between every pair of neighbouring cells with different labels, except the listed gaps.
function stage(game, label, gaps, pieces) {
  game.walls.clear();
  for (let cell = 0; cell < 49; cell += 1) {
    for (const other of [cell % 7 < 6 ? cell + 1 : -1, cell + 7 < 49 ? cell + 7 : -1]) {
      if (other >= 0 && label(cell % 7, Math.floor(cell / 7)) !== label(other % 7, Math.floor(other / 7))) game.walls.add(`${cell}:${other}`);
    }
  }
  for (const gap of gaps) game.walls.delete(gap);
  game.pieces = pieces.map(([id, kind, cell]) => ({ id, kind, cell, color: game.seats.find(seat => seat.id === id).color }));
}

function place(game, cells, now = 0) {
  for (const [id, cell, kind] of cells) assert.ok(playWallBoard(game, id, { action: "setup", cell, ...(kind && { kind }) }, now), `${id} places at ${cell}`);
}

function threeSeatBoard() {
  const game = createWallBoard(humans(3), 11, "normal", 0);
  const [first, second, third] = game.seats.map(seat => seat.id);
  place(game, [[first, 24, "circle"], [second, 1, "square"], [third, 6, "square"], [third, 42, "circle"], [second, 48, "circle"], [first, 0, "square"]]);
  return { game, first, second, third };
}

test("Wall Go round one lets each player choose which piece to place first and places the other in reverse order", () => {
  const game = createWallBoard(humans(3), 11, "normal", 0);
  const [first, second, third] = game.seats.map(seat => seat.id);
  let view = wallBoardView(game, first);
  assert.equal(view.size, 7);
  assert.equal(view.duel, false);
  assert.deepEqual(view.setupKinds, ["square", "circle"]);
  assert.ok(view.seats.every(seat => seat.breaker));
  assert.equal(playWallBoard(game, second, { action: "setup", cell: 3, kind: "circle" }, 0), false);
  assert.equal(playWallBoard(game, first, { action: "setup", cell: 3, kind: "triangle" }, 0), false);
  place(game, [[first, 24, "circle"], [second, 1, "square"], [third, 6, "square"]]);
  assert.equal(game.dueAt, 90000);
  view = wallBoardView(game, third);
  assert.equal(view.activeId, third);
  assert.deepEqual(view.setupKinds, ["circle"]);
  assert.equal(playWallBoard(game, third, { action: "setup", cell: 42, kind: "square" }, 0), false);
  assert.equal(playWallBoard(game, third, { action: "setup", cell: 6, kind: "circle" }, 0), false);
  place(game, [[third, 42, "circle"], [second, 48], [first, 0]]);
  assert.deepEqual(game.pieces.map(piece => [piece.id, piece.kind, piece.cell]), [
    [first, "circle", 24], [second, "square", 1], [third, "square", 6], [third, "circle", 42], [second, "circle", 48], [first, "square", 0],
  ]);
  view = wallBoardView(game, first);
  assert.equal(view.phase, "move");
  assert.equal(view.activeId, first);
});

test("Wall Go square pieces run one or two cells straight and round pieces step once with an optional sideways turn", () => {
  const { game, first } = threeSeatBoard();
  const view = wallBoardView(game, first);
  assert.deepEqual(targets(view, 24), [16, 17, 18, 23, 25, 30, 31, 32]);
  assert.deepEqual(targets(view, 0), [7, 14]);
  assert.equal(playWallBoard(game, first, { action: "move", from: 24, to: 10 }, 0), false);
  assert.equal(playWallBoard(game, first, { action: "move", from: 0, to: 2 }, 0), false);
  assert.equal(playWallBoard(game, first, { action: "move", from: 0, to: 8 }, 0), false);
  assert.equal(playWallBoard(game, first, { action: "move", from: 24, to: 24 }, 0), false);
  game.walls.add("17:24").add("23:24");
  assert.deepEqual(targets(wallBoardView(game, first), 24), [18, 25, 30, 31, 32]);
});

test("Wall Go gives one ninety-second clock for the move and the wall, then builds a random wall", () => {
  const { game, first, second } = threeSeatBoard();
  assert.equal(game.dueAt, 90000);
  assert.ok(playWallBoard(game, first, { action: "move", from: 24, to: 16 }, 30000));
  let view = wallBoardView(game, first);
  assert.equal(view.phase, "wall");
  assert.equal(view.dueAt, 90000);
  assert.deepEqual(view.borders.map(link => link.edge).sort(), ["15:16", "16:17", "16:23", "9:16"]);
  assert.equal(playWallBoard(game, first, { action: "wall", edge: "0:1" }, 30001), false);
  advanceWallBoard(game, 89999);
  assert.equal(game.phase, "wall");
  advanceWallBoard(game, 90000);
  assert.equal(game.walls.size, 1);
  assert.ok(["15:16", "16:17", "16:23", "9:16"].includes([...game.walls][0]));
  view = wallBoardView(game, second);
  assert.equal(view.phase, "move");
  assert.equal(view.activeId, second);
  assert.equal(view.dueAt, 180000);
  advanceWallBoard(game, 180000);
  assert.equal(game.walls.size, 2);
  assert.notEqual(wallBoardView(game, second).activeId, second);
});

test("Wall Go lets each round-one player break one wall on the path exactly once", () => {
  const { game, first } = threeSeatBoard();
  game.walls.add("0:7");
  let view = wallBoardView(game, first);
  assert.deepEqual(view.moves.filter(move => move.from === 0), [{ from: 0, to: 7, break: "0:7" }, { from: 0, to: 14, break: "0:7" }]);
  assert.equal(playWallBoard(game, first, { action: "move", from: 0, to: 7 }, 0), false);
  game.walls.add("7:14");
  assert.deepEqual(wallBoardView(game, first).moves.filter(move => move.from === 0), [{ from: 0, to: 7, break: "0:7" }]);
  assert.ok(playWallBoard(game, first, { action: "move", from: 0, to: 7, break: "0:7" }, 0));
  assert.equal(game.walls.has("0:7"), false);
  view = wallBoardView(game, first);
  assert.equal(view.seats.find(seat => seat.id === first).breaker, false);
  assert.ok(view.seats.filter(seat => seat.id !== first).every(seat => seat.breaker));
  assert.deepEqual(view.borders.map(link => link.edge).sort(), ["0:7", "7:8"]);
  assert.ok(playWallBoard(game, first, { action: "wall", edge: "0:7" }, 0));
  game.index = game.seats.findIndex(seat => seat.id === first);
  assert.deepEqual(wallBoardView(game, first).moves.filter(move => move.from === 7), [{ from: 7, to: 8 }, { from: 7, to: 9 }]);
});

test("Wall Go skips a player who cannot move any piece", () => {
  const { game, first, second, third } = threeSeatBoard();
  stage(game, (x, y) => x === 6 && y === 0 ? "pen" : "open", [], [
    [first, "circle", 24], [first, "square", 1], [third, "square", 7], [third, "circle", 42], [second, "square", 0], [second, "circle", 6],
  ]);
  game.seats.find(seat => seat.id === second).breaker = false;
  assert.ok(playWallBoard(game, first, { action: "move", from: 24, to: 25 }, 0));
  assert.ok(playWallBoard(game, first, { action: "wall", edge: "25:26" }, 0));
  const view = wallBoardView(game, third);
  assert.equal(view.activeId, third);
  assert.deepEqual(view.skipped, [second]);
  assert.equal(view.phase, "move");
});

test("three-player Wall Go ends the moment every player is walled apart, then the two who did not win play one on one", () => {
  const { game, first, second, third } = threeSeatBoard();
  stage(game, x => x === 0 ? "west" : x < 3 ? "middle" : "east", ["0:1"], [
    [first, "square", 14], [first, "circle", 42], [second, "square", 8], [second, "circle", 37], [third, "square", 27], [third, "circle", 45],
  ]);
  assert.ok(playWallBoard(game, first, { action: "move", from: 14, to: 0 }, 1000));
  assert.equal(game.round, 1);
  assert.ok(playWallBoard(game, first, { action: "wall", edge: "0:1" }, 2000));
  assert.equal(game.result, null);
  let view = wallBoardView(game, third);
  assert.equal(view.round, 2);
  assert.equal(view.duel, true);
  assert.equal(view.survivor, third);
  assert.deepEqual(view.standings, [{ id: third, points: 28, biggest: 28 }, { id: second, points: 14, biggest: 14 }, { id: first, points: 7, biggest: 7 }]);
  assert.deepEqual(view.walls, []);
  assert.ok(view.seats.every(seat => !seat.breaker));
  assert.deepEqual(view.pieces.map(piece => [piece.id, piece.kind, piece.cell]), [
    [second, "circle", 8], [second, "circle", 40], [first, "circle", 12], [first, "circle", 36],
  ]);
  assert.equal(view.phase, "setup");
  assert.deepEqual(view.setupKinds, ["square"]);
  assert.equal(playWallBoard(game, third, { action: "setup", cell: 24 }, 2000), false);
  assert.equal(playWallBoard(game, second, { action: "setup", cell: 8 }, 2000), false);
  assert.equal(playWallBoard(game, second, { action: "setup", cell: 24, kind: "circle" }, 2000), false);
  for (const [id, cell] of [[second, 24], [first, 0], [first, 48], [second, 3]]) {
    assert.equal(wallBoardView(game, id).activeId, id);
    assert.ok(playWallBoard(game, id, { action: "setup", cell }, 2000));
  }
  view = wallBoardView(game, second);
  assert.equal(view.phase, "move");
  assert.equal(view.activeId, second);
  assert.ok(view.moves.length > 0 && view.moves.every(move => !move.break));
  game.walls.add("24:25");
  assert.ok(wallBoardView(game, second).moves.every(move => !(move.from === 24 && [25, 26].includes(move.to))));

  stage(game, (x, y) => y < 3 || (y === 3 && x < 3) ? "north" : y === 3 && x === 3 ? "empty" : y === 6 || (y === 5 && x === 0) ? "strip" : "south", ["23:30"], [
    [second, "square", 21], [second, "square", 0], [second, "circle", 8], [second, "circle", 12],
    [first, "square", 31], [first, "circle", 33], [first, "circle", 40], [first, "square", 45],
  ]);
  assert.ok(playWallBoard(game, second, { action: "move", from: 21, to: 23 }, 3000));
  assert.ok(playWallBoard(game, second, { action: "wall", edge: "23:30" }, 3000));
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.result.ranking, [third, second, first]);
  assert.deepEqual(game.result.winners, [third, second]);
  assert.deepEqual(game.result.pieces, { [third]: 1, [second]: 1 });
  assert.deepEqual(game.result.scores, [
    { id: third, points: 28, biggest: 28 }, { id: second, points: 24, biggest: 24 }, { id: first, points: 24, biggest: 16 },
  ]);
  assert.equal(game.survivor, third);
  assert.equal(wallBoardView(game, "watcher").result.ranking.length, 3);
});

test("two-player Wall Go plays the one-on-one rules directly", () => {
  const game = createWallBoard(humans(2), 5, "normal", 0);
  const [first, second] = game.seats.map(seat => seat.id);
  let view = wallBoardView(game, first);
  assert.equal(view.duel, true);
  assert.deepEqual(view.setupKinds, ["square"]);
  assert.ok(view.seats.every(seat => !seat.breaker));
  assert.deepEqual(view.pieces.map(piece => [piece.id, piece.kind, piece.cell]), [
    [first, "circle", 8], [first, "circle", 40], [second, "circle", 12], [second, "circle", 36],
  ]);
  place(game, [[first, 24], [second, 0], [second, 6], [first, 48]]);
  view = wallBoardView(game, first);
  assert.equal(view.activeId, first);
  assert.deepEqual(targets(view, 8), [1, 2, 7, 9, 14, 15, 16]);
  stage(game, x => x < 3 ? "west" : "east", ["44:45"], [
    [first, "square", 43], [first, "square", 0], [first, "circle", 8], [first, "circle", 15],
    [second, "square", 6], [second, "square", 48], [second, "circle", 12], [second, "circle", 40],
  ]);
  assert.ok(playWallBoard(game, first, { action: "move", from: 43, to: 44 }, 0));
  assert.ok(playWallBoard(game, first, { action: "wall", edge: "44:45" }, 0));
  assert.deepEqual(game.result.ranking, [second, first]);
  assert.deepEqual(game.result.winners, [second]);
  assert.deepEqual(game.result.pieces, { [second]: 1 });
  assert.deepEqual(game.result.scores, [{ id: second, points: 28, biggest: 28 }, { id: first, points: 21, biggest: 21 }]);
  assert.equal(game.survivor, undefined);
  assert.equal(playWallBoard(game, second, { action: "move", from: 6, to: 5 }, 0), false);
});

test("Wall Go ranks players who leave last and lets the remaining players finish", () => {
  const trio = threeSeatBoard();
  leaveWallBoard(trio.game, trio.first, 0);
  assert.equal(trio.game.result, null);
  assert.equal(wallBoardView(trio.game, trio.second).activeId, trio.second);
  assert.ok(trio.game.pieces.every(piece => piece.id !== trio.first));
  leaveWallBoard(trio.game, trio.third, 0);
  assert.deepEqual(trio.game.result.ranking, [trio.second, trio.third, trio.first]);
  assert.deepEqual(trio.game.result.winners, [trio.second]);
  leaveWallBoard(trio.game, "stranger", 0);

  const rematch = threeSeatBoard();
  stage(rematch.game, x => x === 0 ? "west" : x < 3 ? "middle" : "east", ["0:1"], [
    [rematch.first, "square", 14], [rematch.first, "circle", 42], [rematch.second, "square", 8], [rematch.second, "circle", 37],
    [rematch.third, "square", 27], [rematch.third, "circle", 45],
  ]);
  playWallBoard(rematch.game, rematch.first, { action: "move", from: 14, to: 0 }, 0);
  playWallBoard(rematch.game, rematch.first, { action: "wall", edge: "0:1" }, 0);
  assert.equal(rematch.game.round, 2);
  leaveWallBoard(rematch.game, rematch.second, 0);
  assert.deepEqual(rematch.game.result.ranking, [rematch.third, rematch.first, rematch.second]);
  assert.deepEqual(rematch.game.result.winners, [rematch.third, rematch.first]);
  assert.deepEqual(rematch.game.result.pieces, { [rematch.third]: 1, [rematch.first]: 1 });

  const duel = createWallBoard(humans(2), 5, "normal", 0);
  const [first, second] = duel.seats.map(seat => seat.id);
  leaveWallBoard(duel, first, 0);
  assert.deepEqual(duel.result.ranking, [second, first]);
  assert.deepEqual(duel.result.winners, [second]);
});

test("Wall Go spectators see only the public board and cannot act", () => {
  for (const count of [1, 2, 3]) {
    const game = createWallBoard(bots(count), 77 + count, "normal", 0);
    const phases = new Set();
    for (let now = 0; !game.result && now < 600000; now += 500) {
      advanceWallBoard(game, now);
      const view = wallBoardView(game, "watcher");
      phases.add(view.phase);
      assert.deepEqual(view.moves, []);
      assert.deepEqual(view.borders, []);
      assert.equal(playWallBoard(game, "watcher", { action: "setup", cell: 20 }, now), false);
      assert.equal(playWallBoard(game, "watcher", { action: "move", from: 0, to: 1 }, now), false);
      assert.equal(playWallBoard(game, "watcher", { action: "wall", edge: "0:1" }, now), false);
      assert.equal(JSON.stringify(view).includes("plan"), false);
    }
    assert.deepEqual([...phases].sort(), ["finished", "move", "setup", "wall"]);
  }
});

test("Wall Go bots finish every seat count on a fake clock with an exact ranking", () => {
  for (const [count, level, seed] of [[1, "normal", 3], [2, "easy", 4], [2, "hard", 5], [3, "normal", 6], [3, "hard", 7],
    [2, "beginner", 8], [3, "beginner", 9], [2, "expert", 10], [3, "expert", 11]]) {
    const players = bots(count);
    const game = createWallBoard(players, seed, level, 0);
    let now = 0;
    for (let step = 0; !game.result && step < 3000; step += 1) {
      now += 500;
      advanceWallBoard(game, now);
    }
    assert.ok(game.result, `${count} seats at ${level} ended in ${game.phase}`);
    const { ranking, winners, scores, pieces } = game.result;
    assert.deepEqual([...ranking].sort(), players.map(player => player.id).sort());
    assert.deepEqual(scores.map(score => score.id), ranking);
    if (count === 3) {
      assert.equal(game.round, 2);
      assert.equal(ranking[0], game.survivor);
      assert.deepEqual(winners, ranking.slice(0, 2));
      assert.deepEqual(pieces, { [ranking[0]]: 1, [ranking[1]]: 1 });
      assert.ok(game.standings[0].id === game.survivor && game.standings.length === 3);
    } else if (count === 1) assert.equal(game.turns, 8);
    else assert.ok(scores[0].points > scores[1].points || (scores[0].points === scores[1].points && scores[0].biggest >= scores[1].biggest));
  }
});

test("Wall Go bots act no later at each higher level for the same seed and board", () => {
  for (let seed = 1; seed <= 4; seed += 1) {
    const times = BOT_LEVEL_IDS.map(level => createWallBoard(bots(2), seed, level, 0).dueAt);
    assert.ok(nonIncreasing(times), `seed ${seed} ${times}`);
    const seated = BOT_LEVEL_IDS.map(botDifficulty => createWallBoard(bots(2).map(bot => ({ ...bot, botDifficulty })), seed, "normal", 0).dueAt);
    assert.ok(nonIncreasing(seated), `seed ${seed} seat levels ${seated}`);
  }
});

const stones = (game, color, cells) => { for (const cell of cells) game.board[cell] = color; };
const point = (x, y) => y * GOMOKU_SIZE + x;

function gomokuPair() {
  const game = createGomoku(humans(2), 9, "normal", 0);
  const [first, second] = game.seats.map(seat => seat.id);
  return { game, first, second };
}

function round(game, start, end, bids, now = 0) {
  const selector = game.seats[game.selector].id;
  assert.ok(playGomoku(game, selector, { action: "target", start, end }, now));
  for (const seat of game.seats) assert.ok(playGomoku(game, seat.id, { action: "bid", coins: bids[seat.id] }, now));
}

test("Point Gomoku uses an open 19 by 19 board and takes three empty points in a row, column or diagonal", () => {
  const { game, first, second } = gomokuPair();
  assert.equal(GOMOKU_SIZE, 19);
  assert.equal(game.board.length, 361);
  assert.ok(game.board.every(cell => cell === null));
  assert.equal(gomokuOptions(game.board).length, 2 * 19 * 17 + 2 * 17 * 17);
  const view = gomokuView(game, first);
  assert.equal(view.size, 19);
  assert.equal(view.activeId, first);
  assert.equal(view.selectorId, first);
  assert.equal(view.coins, 10);
  assert.equal(playGomoku(game, second, { action: "target", start: 0, end: 2 }, 0), false);
  for (const [start, end] of [[0, 1], [0, 3], [0, 2 * 19 + 1], [18, 20], [0, 0], [-1, 1], [0, 361]]) {
    assert.equal(playGomoku(game, first, { action: "target", start, end }, 0), false, `${start}-${end}`);
  }
  game.board[point(4, 4)] = 1;
  assert.equal(playGomoku(game, first, { action: "target", start: point(3, 3), end: point(5, 5) }, 0), false);
  assert.equal(gomokuLine(game.board, point(5, 3), point(3, 5)), null);
  assert.deepEqual(gomokuSpan(game.board, point(9, 9), point(10, 10)), [point(9, 9), point(10, 10), point(11, 11)]);
  assert.deepEqual(gomokuSpan(game.board, point(17, 0), point(18, 0)), [point(16, 0), point(17, 0), point(18, 0)]);
  assert.equal(gomokuSpan(game.board, point(9, 9), point(11, 10)), null);
  assert.ok(playGomoku(game, first, { action: "target", start: point(0, 18), end: point(2, 16) }, 0));
  assert.deepEqual(game.marks, [point(2, 16), point(1, 17), point(0, 18)]);
  assert.equal(gomokuView(game, second).activeId, null);
  assert.equal(gomokuView(game, second).selectorId, first);
});

test("Point Gomoku gives each point to the higher bid, ties to the player who did not choose, and carries half the unused chips", () => {
  const { game, first, second } = gomokuPair();
  const colors = Object.fromEntries(game.seats.map(seat => [seat.id, seat.color]));
  assert.ok(playGomoku(game, first, { action: "target", start: point(8, 9), end: point(10, 9) }, 0));
  for (const coins of [[1, 0, 1], [9, 1, 1], [1, 1], [1, 1, 1.5], "111"]) {
    assert.equal(playGomoku(game, first, { action: "bid", coins }, 0), false);
  }
  assert.ok(playGomoku(game, first, { action: "bid", coins: [3, 2, 1] }, 100));
  assert.equal(playGomoku(game, first, { action: "bid", coins: [1, 1, 1] }, 100), false);
  assert.equal(game.phase, "bid");
  assert.deepEqual(gomokuView(game, first).bid, [3, 2, 1]);
  const hidden = gomokuView(game, second);
  assert.equal(hidden.bid, null);
  assert.equal(JSON.stringify(hidden).includes("[3,2,1]"), false);
  assert.equal(JSON.stringify(gomokuView(game, "watcher")).includes("[3,2,1]"), false);
  assert.ok(hidden.seats.find(seat => seat.id === first).locked);
  assert.ok(playGomoku(game, second, { action: "bid", coins: [1, 2, 2] }, 200));
  assert.deepEqual([8, 9, 10].map(x => game.board[point(x, 9)]), [colors[first], colors[second], colors[second]]);
  assert.equal(game.round, 2);
  assert.equal(game.phase, "target");
  assert.equal(game.dueAt, 200 + 90000);
  assert.equal(gomokuView(game, first).coins, 12);
  assert.equal(gomokuView(game, second).coins, 12);
  assert.equal(gomokuView(game, "watcher").coins, undefined);
  assert.equal(gomokuView(game, second).activeId, second);
  round(game, point(8, 3), point(10, 3), { [first]: [4, 4, 4], [second]: [4, 1, 1] });
  assert.deepEqual([8, 9, 10].map(x => game.board[point(x, 3)]), [colors[first], colors[first], colors[first]]);
  assert.equal(gomokuView(game, first).coins, 10);
  assert.equal(gomokuView(game, second).coins, 13);
  assert.equal(gomokuView(game, first).activeId, first);
  assert.deepEqual(gomokuView(game, first).last, { cells: [point(8, 3), point(9, 3), point(10, 3)], round: 2 });
});

test("Point Gomoku lets the caller name who chooses first and otherwise draws it", () => {
  for (const id of ["h0", "h1"]) {
    for (let seed = 1; seed <= 6; seed += 1) {
      const game = createGomoku(humans(2), seed, "normal", 0, undefined, { first: id });
      assert.equal(gomokuView(game, id).activeId, id);
      assert.equal(game.seats[0].color, 0);
    }
  }
  const drawn = new Set(Array.from({ length: 12 }, (_, seed) => gomokuView(createGomoku(humans(2), (seed * 1000003 + 77) * 40503 >>> 0, "normal", 0), "h0").activeId));
  assert.equal(drawn.size, 2);
});

test("Point Gomoku ends on the first five, counts lines when both finish together and ranks the result", () => {
  const solo = gomokuPair();
  stones(solo.game, 0, [3, 4, 5, 6].map(y => point(5, y)));
  round(solo.game, point(5, 7), point(7, 7), { [solo.first]: [8, 1, 1], [solo.second]: [1, 1, 1] });
  assert.equal(solo.game.phase, "finished");
  assert.deepEqual(solo.game.result.winners, [solo.first]);
  assert.deepEqual(solo.game.result.ranking, [solo.first, solo.second]);
  assert.deepEqual(solo.game.result.pieces, { [solo.first]: 5 });
  assert.equal(solo.game.result.reason, "five");
  assert.deepEqual(solo.game.result.lines, [[3, 4, 5, 6, 7].map(y => point(5, y))]);
  assert.equal(solo.game.dueAt, null);
  assert.equal(playGomoku(solo.game, solo.second, { action: "target", start: 0, end: 2 }, 0), false);

  const more = gomokuPair();
  stones(more.game, 0, [3, 4, 5, 6].map(y => point(5, y)));
  stones(more.game, 1, [3, 4, 5, 6].map(y => point(7, y)));
  stones(more.game, 1, [1, 2, 3, 4].map(step => point(7 + step, 7 - step)));
  round(more.game, point(5, 7), point(7, 7), { [more.first]: [8, 1, 1], [more.second]: [1, 1, 8] });
  assert.deepEqual(more.game.result.winners, [more.second]);
  assert.deepEqual(more.game.result.ranking, [more.second, more.first]);
  assert.equal(more.game.result.lines.length, 3);
  assert.deepEqual(more.game.result.pieces, { [more.second]: 5 });

  const level = gomokuPair();
  stones(level.game, 0, [3, 4, 5, 6].map(y => point(5, y)));
  stones(level.game, 1, [3, 4, 5, 6].map(y => point(7, y)));
  round(level.game, point(5, 7), point(7, 7), { [level.first]: [8, 1, 1], [level.second]: [1, 1, 8] });
  assert.deepEqual(level.game.result.winners, [level.first, level.second]);
  assert.deepEqual(level.game.result.ranking, [level.first, level.second]);
  assert.deepEqual(level.game.result.pieces, {});
  assert.equal(level.game.result.reason, "tie");

  const long = gomokuPair();
  stones(long.game, 0, [2, 3, 4].map(y => point(5, y)));
  round(long.game, point(5, 5), point(5, 7), { [long.first]: [3, 3, 3], [long.second]: [1, 1, 1] });
  assert.equal(gomokuWins(long.game.board, 0).length, 0);
  assert.equal(long.game.phase, "target");
});

test("Point Gomoku ends level when no three empty points in a line remain and ranks a leaver last", () => {
  const { game, first, second } = gomokuPair();
  for (let cell = 0; cell < GOMOKU_FIELDS; cell += 1) {
    const [x, y] = [cell % GOMOKU_SIZE, Math.floor(cell / GOMOKU_SIZE)];
    if (y > 0 || x > 2) game.board[cell] = Math.floor((x + 2 * y) / 2) % 2;
  }
  assert.equal(gomokuOptions(game.board).length, 1);
  round(game, 0, 2, { [first]: [1, 1, 1], [second]: [2, 2, 2] });
  assert.equal(game.phase, "finished");
  assert.equal(game.result.reason, "blocked");
  assert.deepEqual(game.result.winners, [first, second]);
  assert.deepEqual(game.result.ranking, [first, second]);
  assert.deepEqual(game.result.pieces, {});

  const left = gomokuPair();
  leaveGomoku(left.game, left.first);
  assert.deepEqual(left.game.result.winners, [left.second]);
  assert.deepEqual(left.game.result.ranking, [left.second, left.first]);
  assert.equal(left.game.result.reason, "left");
  assert.equal(left.game.phase, "finished");
});

test("Point Gomoku times out after ninety seconds with a random triple and one chip on each point", () => {
  const { game, first, second } = gomokuPair();
  assert.equal(game.dueAt, 90000);
  advanceGomoku(game, 89999);
  assert.equal(game.phase, "target");
  advanceGomoku(game, 90000);
  assert.equal(game.phase, "bid");
  assert.equal(game.marks.length, 3);
  assert.ok(gomokuLine(game.board, game.marks[0], game.marks[2]));
  assert.equal(game.dueAt, 180000);
  assert.ok(playGomoku(game, second, { action: "bid", coins: [1, 1, 2] }, 100000));
  advanceGomoku(game, 179999);
  assert.equal(game.phase, "bid");
  advanceGomoku(game, 180000);
  assert.equal(game.round, 2);
  const colors = Object.fromEntries(game.seats.map(seat => [seat.id, seat.color]));
  assert.deepEqual(game.past.cells.map(cell => game.board[cell]), [colors[second], colors[second], colors[second]]);
  assert.equal(gomokuView(game, first).coins, 13);
  assert.equal(gomokuView(game, second).coins, 13);
});

test("Point Gomoku spectators cannot act and bots finish one and two seats on a fake clock", () => {
  for (const [count, level, seed] of [[1, "normal", 21], [2, "easy", 22], [2, "normal", 23], [2, "hard", 24],
    [2, "beginner", 25], [2, "expert", 26]]) {
    const players = bots(count);
    const game = createGomoku(players, seed, level, 0);
    let now = 0;
    const phases = new Set();
    for (let step = 0; !game.result && step < 20000; step += 1) {
      now += 400;
      advanceGomoku(game, now);
      const view = gomokuView(game, "watcher");
      phases.add(view.phase);
      assert.equal(view.coins, undefined);
      assert.equal(view.bid, null);
      assert.equal(playGomoku(game, "watcher", { action: "target", start: 0, end: 2 }, now), false);
      assert.equal(playGomoku(game, "watcher", { action: "bid", coins: [1, 1, 1] }, now), false);
    }
    assert.ok(game.result, `${count} seats at ${level} ended in ${game.phase}`);
    assert.ok(phases.has("target") && phases.has("bid") && phases.has("finished"));
    assert.deepEqual([...game.result.ranking].sort(), players.map(player => player.id).sort());
    if (game.result.winners.length === 1) assert.equal(game.result.ranking[0], game.result.winners[0]);
    assert.ok(game.seats.every(seat => seat.coins >= 10 && seat.coins <= 16));
  }
});

test("Point Gomoku bots mark and bid no later at each higher level for the same seed and board", () => {
  for (let seed = 1; seed <= 4; seed += 1) {
    const marks = BOT_LEVEL_IDS.map(level => {
      const game = createGomoku(bots(2), seed, level, 0);
      return botDueAt(game, game.seats[game.selector], game.difficulty);
    });
    assert.ok(nonIncreasing(marks), `seed ${seed} ${marks}`);
    const players = bots(2);
    const mixed = createGomoku(players, seed, "normal", 0);
    const seated = BOT_LEVEL_IDS.map(botDifficulty => botDueAt(mixed, { ...mixed.seats[0], botDifficulty }, mixed.difficulty));
    assert.ok(nonIncreasing(seated), `seed ${seed} seat levels ${seated}`);
  }
});
