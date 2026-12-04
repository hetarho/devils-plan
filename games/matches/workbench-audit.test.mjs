import test from "node:test";
import assert from "node:assert/strict";
import { matches } from "./workbench.mjs";

const hour = 60 * 60 * 1000;
const seats = (count, bot = false) => Array.from({ length: count }, (_, index) => ({ id: "abcdefg"[index], name: `참가자 ${index + 1}`, bot }));

function start(id, options = {}) {
  const match = matches[id];
  return [match, match.create({ players: seats(2), seed: 7, now: 0, difficulty: "normal", ...options })];
}

const ok = (match, game, id, move, now = 1) => assert.equal(match.act(game, id, move, now), true, JSON.stringify(move));
const no = (match, game, id, move, now = 1) => assert.equal(match.act(game, id, move, now), false, JSON.stringify(move));
const models = view => [...(view.boards ?? []).flatMap(board => board.cells), ...(view.groups ?? []).flatMap(group => group.controls)];
const named = (view, name) => models(view).find(model => (model.label ?? model.text) === name);
const interactive = view => models(view).filter(model => model.action || model.drag || model.drop);

// Presses the button or cell with this name exactly as the page would.
function press(match, game, id, name, now = 1) {
  const model = named(match.view(game, id, now), name);
  assert.ok(model?.action, `${name} 버튼이 보여야 해요`);
  ok(match, game, id, model.action, now);
}

// Solves one piece through the tray, the turn and flip buttons and a board square.
function dragPiece(match, game, id, set, piece) {
  const panel = game.panels[set];
  const { solution, handed } = panel.pieces[piece];
  if (game.panels.length > 1) ok(match, game, id, { type: "panel", set });
  for (let turn = 0; turn < solution.rotation; turn += 1) press(match, game, id, `${piece + 1}번 돌리기`);
  assert.equal(Boolean(named(match.view(game, id), `${piece + 1}번 뒤집기`)), handed);
  if (solution.flip) press(match, game, id, `${piece + 1}번 뒤집기`);
  const view = match.view(game, id);
  const source = view.groups.find(group => group.label.endsWith("조각 받침")).controls[piece];
  const target = view.boards[0].cells[solution.anchor + source.drag.grabY * panel.width + source.drag.grabX];
  ok(match, game, id, { ...source.drag, ...target.drop });
}

function solveMosaic(match, game, id) {
  for (const [set, panel] of game.panels.entries()) for (const { piece } of panel.pieces) dragPiece(match, game, id, set, piece);
  press(match, game, id, "버저 누르기");
}

function assertRanking(game, ids) {
  const { ranking, scores } = game.result;
  assert.deepEqual([...ranking].sort(), [...ids].sort());
  for (const [place, id] of ranking.entries()) {
    assert.ok(scores[id] >= 0 && scores[id] <= 1);
    if (place) assert.ok(scores[ranking[place - 1]] >= scores[id]);
  }
}

test("Piece Puzzle gives eight pieces and passes a seat when it presses the buzzer on the finished shape", () => {
  const [match, game] = start("piece-fit", { players: seats(4) });
  assert.equal(game.panels.length, 1);
  assert.equal(game.panels[0].pieces.length, 8);
  assert.equal(interactive(match.view(game, "a")).some(model => model.action?.type === "buzz"), true);
  for (const { piece } of game.panels[0].pieces) dragPiece(match, game, "c", 0, piece);
  assert.deepEqual(game.order, [], "a finished shape waits for the buzzer");
  press(match, game, "c", "버저 누르기");
  assert.deepEqual(game.order, ["c"]);
  assert.equal(game.result, undefined);
  assert.equal(interactive(match.view(game, "c")).length, 0);
  solveMosaic(match, game, "a");
  assert.equal(game.result, undefined);
  solveMosaic(match, game, "b");
  assert.deepEqual(game.result.ranking, ["c", "a", "b", "d"]);
  assert.deepEqual(game.result.scores, { c: 1, a: 1 - .5 / 3, b: 1 - 1 / 3, d: 0 });
  no(match, game, "d", { type: "rotate", set: 0, piece: 0 });
});

test("A piece lying face down has to be turned over, and plain pieces have no other face", () => {
  let checked = 0;
  for (let seed = 1; seed < 40 && checked < 5; seed += 1) {
    const [match, game] = start("piece-fit", { seed });
    const [panel] = game.panels;
    const turned = panel.pieces.find(piece => piece.solution.flip);
    const plain = panel.pieces.find(piece => !piece.handed);
    if (plain) no(match, game, "a", { type: "flip", set: 0, piece: plain.piece });
    if (!turned) continue;
    checked += 1;
    assert.equal(turned.handed, true);
    const before = JSON.stringify(match.view(game, "a").groups[0].controls[turned.piece].shape);
    ok(match, game, "a", { type: "flip", set: 0, piece: turned.piece });
    assert.notEqual(JSON.stringify(match.view(game, "a").groups[0].controls[turned.piece].shape), before);
    ok(match, game, "a", { type: "flip", set: 0, piece: turned.piece });
    solveMosaic(match, game, "a");
    assert.deepEqual(game.result.ranking, ["a", "b"]);
  }
  assert.ok(checked >= 3);
});

test("A placed piece comes back through the retrieval bin", () => {
  const [match, game] = start("piece-fit");
  dragPiece(match, game, "a", 0, 0);
  const view = match.view(game, "a");
  const held = view.boards[0].cells.find(cell => cell.drag?.piece === 0);
  ok(match, game, "a", { ...held.drag, ...named(view, "조각 회수함").drop });
  assert.equal(match.view(game, "a").boards[0].cells.some(cell => cell.drag), false);
});

test("When the site clock runs out, unfinished seats are ranked by how far they got", () => {
  const [match, game] = start("piece-fit", { players: seats(3) });
  for (const piece of [0, 1, 2]) dragPiece(match, game, "a", 0, piece);
  for (const piece of [0, 1, 2, 3, 4]) dragPiece(match, game, "b", 0, piece);
  match.advance(game, 15 * 60 * 1000 - 1);
  assert.equal(game.result, undefined);
  match.advance(game, 15 * 60 * 1000);
  assert.deepEqual(game.result.ranking, ["b", "a", "c"]);
  assert.deepEqual(game.result.scores, { b: 0, a: 0, c: 0 });
});

test("A seat that leaves ranks last and the race stops once one seat is still working", () => {
  for (const id of ["piece-fit", "symmetric", "loop-fence"]) {
    const [match, game] = start(id, { players: seats(3) });
    match.leave(game, "a", 5);
    assert.equal(game.result, undefined, id);
    no(match, game, "a", { type: "panel", set: 0 });
    no(match, game, "a", { type: "tool", tool: "cross" });
    assert.equal(interactive(match.view(game, "a")).length, 0);
    match.leave(game, "c", 6);
    assert.deepEqual(game.result.ranking, ["b", "c", "a"], id);
    assert.deepEqual(game.result.scores, { b: 1, c: 0, a: 0 }, id);
  }
  const [match, game] = start("piece-fit", { players: seats(3) });
  match.leave(game, "c", 5);
  solveMosaic(match, game, "b");
  assert.deepEqual(game.result.ranking, ["b", "a", "c"]);
  assert.deepEqual(game.result.scores, { b: 1, a: 0, c: 0 });
});

function customSymmetry(first, second) {
  const [match, game] = start("symmetric");
  const corner = [[0, 0], [1, 0], [0, 1]];
  game.panels = [{
    width: 8, height: 6, target: new Set(),
    pieces: [0, 1].map(piece => ({ piece, shape: corner, handed: false, tint: "blue", solution: { anchor: 0, rotation: 0, flip: false } })),
  }];
  for (const player of game.players) {
    player.work = [{ placed: [null, null], rotations: [0, 0], flips: [false, false] }];
    player.panel = 0;
  }
  for (const [piece, { turns, anchor }] of [first, second].entries()) {
    for (let turn = 0; turn < turns; turn += 1) ok(match, game, "a", { type: "rotate", set: 0, piece });
    ok(match, game, "a", { type: "place", set: 0, piece, anchor });
  }
  ok(match, game, "a", { type: "buzz" });
  return game;
}

test("Symmetry means one joined shape that folds onto itself along a line in any direction", () => {
  // A staircase that only matches itself after a half turn is not a fold.
  assert.equal(customSymmetry({ turns: 1, anchor: 0 }, { turns: 3, anchor: 10 }).result, undefined);
  // Two mirrored halves that do not touch are not one shape.
  assert.equal(customSymmetry({ turns: 1, anchor: 0 }, { turns: 0, anchor: 3 }).result, undefined);
  // Left-right, top-bottom and diagonal folds all count.
  assert.deepEqual(customSymmetry({ turns: 1, anchor: 0 }, { turns: 0, anchor: 2 }).result.ranking, ["a", "b"]);
  assert.deepEqual(customSymmetry({ turns: 3, anchor: 0 }, { turns: 0, anchor: 16 }).result.ranking, ["a", "b"]);
  assert.deepEqual(customSymmetry({ turns: 0, anchor: 0 }, { turns: 0, anchor: 9 }).result.ranking, ["a", "b"]);
});

test("Symmetry Puzzle needs every colour finished and ranks seats by finish order", () => {
  const [match, game] = start("symmetric", { players: seats(3) });
  assert.equal(game.panels.length, 3);
  assert.equal(interactive(match.view(game, "a")).some(model => model.action?.type === "buzz"), true);
  // As on the broadcast, the pieces turn but cannot be flipped over.
  assert.equal(models(match.view(game, "a")).some(model => model.label?.endsWith("뒤집기")), false);
  no(match, game, "a", { type: "flip", set: 0, piece: 0 });
  for (const set of [0, 1]) for (const { piece } of game.panels[set].pieces) dragPiece(match, game, "b", set, piece);
  assert.ok(!JSON.stringify(match.view(game, "b")).includes("대칭 완성"), "the device does not judge a colour for the player");
  press(match, game, "b", "버저 누르기");
  assert.equal(game.order.length, 0, "two colours are not enough");
  assert.match(match.view(game, "b").help, /아직 통과가 아니에요/);
  for (const { piece } of game.panels[2].pieces) dragPiece(match, game, "b", 2, piece);
  assert.deepEqual(game.order, [], "the buzzer has to be pressed");
  press(match, game, "b", "버저 누르기");
  assert.deepEqual(game.order, ["b"]);
  solveMosaic(match, game, "c");
  assert.deepEqual(game.result.ranking, ["b", "c", "a"]);
  assert.deepEqual(game.result.scores, { b: 1, c: .75, a: 0 });
});

function drawLoop(match, game, id) {
  for (const code of game.outer) {
    const [from, to] = code.split(".").map(Number);
    const cell = match.view(game, id).boards[0].cells.find(model => model.action?.from === from && model.action?.to === to);
    ok(match, game, id, cell.action);
  }
}

test("Loop Fence checks submitted answers, lets a wrong one try again and ranks by finish order", () => {
  const [match, game] = start("loop-fence", { players: seats(4) });
  press(match, game, "b", "답안 제출");
  assert.equal(game.result, undefined);
  assert.deepEqual(game.order, []);
  drawLoop(match, game, "d");
  assert.deepEqual(game.order, []);
  press(match, game, "d", "답안 제출");
  drawLoop(match, game, "b");
  press(match, game, "b", "답안 제출");
  assert.equal(game.result, undefined);
  drawLoop(match, game, "a");
  press(match, game, "a", "답안 제출");
  assert.deepEqual(game.result.ranking, ["d", "b", "a", "c"]);
  assertRanking(game, ["a", "b", "c", "d"]);
  assert.equal(game.result.scores.c, 0);
});

test("Loop Fence accepts only one closed loop without branches, crossings or a second loop", () => {
  const square = corner => [[corner, corner + 1], [corner, corner + 6], [corner + 1, corner + 7], [corner + 6, corner + 7]];
  const attempt = corners => {
    const [match, game] = start("loop-fence");
    game.hints = new Map();
    for (const [from, to] of corners.flatMap(square)) ok(match, game, "a", { type: "edge", from, to });
    ok(match, game, "a", { type: "buzz" });
    return game.order.length;
  };
  assert.equal(attempt([0]), 1);
  assert.equal(attempt([0, 14]), 0);
  assert.equal(attempt([0, 7]), 0);
  const [match, game] = start("loop-fence");
  game.hints = new Map();
  for (const [from, to] of [...square(0), [1, 2]]) ok(match, game, "a", { type: "edge", from, to });
  ok(match, game, "a", { type: "buzz" });
  assert.deepEqual(game.order, []);
  no(match, game, "a", { type: "edge", from: 0, to: 7 });
});

test("Loop Fence ranks unfinished seats by satisfied numbers when the site clock runs out", () => {
  const [match, game] = start("loop-fence", { players: seats(3) });
  drawLoop(match, game, "c");
  match.advance(game, 15 * 60 * 1000);
  assert.deepEqual(game.result.ranking, ["c", "a", "b"]);
  assert.deepEqual(game.result.scores, { c: 0, a: 0, b: 0 });
});

function siamese() {
  const cells = Array(49).fill(0);
  let row = 0;
  let column = 3;
  for (let value = 1; value <= 49; value += 1) {
    cells[row * 7 + column] = value;
    const up = (row + 6) % 7;
    const right = (column + 1) % 7;
    if (cells[up * 7 + right]) row = (row + 1) % 7;
    else [row, column] = [up, right];
  }
  return cells;
}

function layTile(match, game, cell, block, now = 1) {
  const view = match.view(game, "a", now);
  ok(match, game, "a", { ...named(view, String(block)).drag, ...view.boards[0].cells[cell].drop }, now);
}

test("Divine Test fixes the 1 tile in the top middle and starts with nothing else on the board", () => {
  const lines = [...Array(7).keys()].flatMap(index => [
    [...Array(7).keys()].map(step => index * 7 + step), [...Array(7).keys()].map(step => step * 7 + index),
  ]).concat([[0, 8, 16, 24, 32, 40, 48], [6, 12, 18, 24, 30, 36, 42]]);
  for (let seed = 1; seed <= 60; seed += 1) {
    const [, game] = start("magic", { players: seats(1), seed: seed * 2654435761 });
    assert.deepEqual(game.players[0].cells.flatMap((value, cell) => value ? [[cell, value]] : []), [[3, 1]]);
    assert.equal(game.solution[3], 1);
    assert.deepEqual([...game.solution].sort((a, b) => a - b), [...Array(49).keys()].map(value => value + 1));
    for (const line of lines) assert.equal(line.reduce((total, cell) => total + game.solution[cell], 0), 175);
    const [, easy] = start("magic", { players: seats(1), seed, difficulty: "easy" });
    assert.equal(easy.players[0].cells.filter(Boolean).length, 15);
    assert.equal(easy.players[0].cells[3], 1);
  }
});

test("Divine Test passes the moment any correct square is laid and then offers the reward choice", () => {
  const [match, game] = start("magic", { players: seats(1) });
  const answer = siamese();
  assert.equal(answer[3], 1);
  assert.equal(interactive(match.view(game, "a")).some(model => model.action), false);
  no(match, game, "a", { type: "buzz" });
  no(match, game, "a", { type: "place", block: 1, cell: 10 });
  no(match, game, "a", { type: "place", block: 9, cell: 3 });
  assert.equal(match.view(game, "a").boards[0].cells[3].drag, undefined);
  const last = answer.findLastIndex(value => value > 1);
  for (const [cell, block] of answer.entries()) if (block > 1 && cell !== last) layTile(match, game, cell, block);
  // A full board that is not magic keeps the clock running. Dropping a tile on another swaps the two.
  ok(match, game, "a", { ...match.view(game, "a").boards[0].cells[0].drag, ...match.view(game, "a").boards[0].cells[1].drop });
  layTile(match, game, last, answer[last]);
  assert.equal(game.players[0].cells.filter(Boolean).length, 49);
  assert.equal(game.phase, "work");
  ok(match, game, "a", { ...match.view(game, "a").boards[0].cells[last].drag, ...named(match.view(game, "a"), "타일 보관함").drop });
  assert.equal(named(match.view(game, "a"), String(answer[last])).drag.block, answer[last]);
  layTile(match, game, last, answer[last]);
  assert.equal(game.phase, "work");
  ok(match, game, "a", { ...match.view(game, "a").boards[0].cells[1].drag, ...match.view(game, "a").boards[0].cells[0].drop }, 2000);
  assert.deepEqual(game.players[0].cells, answer);
  assert.equal(game.phase, "reward");
  assert.equal(game.result, undefined);
  assert.equal(match.view(game, "a", 2001).dueAt, 2000 + 30000);
  assert.equal(match.view(game, "a", 2001).boards[0].cells.some(cell => cell.drag || cell.drop), false);
  no(match, game, "a", { type: "place", cell: 5, block: 7 });
  press(match, game, "a", "상금의 징표 1개", 2500);
  assert.deepEqual(game.result.scores, { a: 1 });
  assert.deepEqual(game.result.ranking, ["a"]);
  assert.equal(game.result.reward, "token");
  assert.deepEqual(game.result.pieces, { a: 0 });
});

test("Divine Test pays ten pieces by default and fails for good after one hour", () => {
  const [match, game] = start("magic", { players: seats(1) });
  for (const [cell, block] of game.solution.entries()) if (block > 1) ok(match, game, "a", { type: "place", cell, block }, 5000);
  match.advance(game, 5000 + 29999);
  assert.equal(game.result, undefined);
  match.advance(game, 5000 + 30000);
  assert.deepEqual(game.result.scores, { a: 1 });
  assert.deepEqual(game.result.pieces, { a: 10 });
  const [, late] = start("magic", { players: seats(1) });
  for (const [cell, block] of late.solution.entries()) if (block > 2) ok(match, late, "a", { type: "place", cell, block });
  assert.equal(match.view(late, "a", 10).dueAt, hour);
  match.advance(late, hour - 1);
  assert.equal(late.result, undefined);
  match.advance(late, hour);
  assert.deepEqual(late.result.scores, { a: 0 });
  assert.deepEqual(late.result.ranking, ["a"]);
  assert.equal(late.result.pieces, undefined);
  no(match, late, "a", { type: "place", cell: late.solution.indexOf(2), block: 2 });
});

function openWall(match, game, id) {
  press(match, game, id, "침대 옆 화장대");
  press(match, game, id, "먹통 콘센트");
  press(match, game, id, "피스 모양 구멍");
  press(match, game, id, "물음표가 비친 벽");
}

function buildKey(match, game, ids) {
  for (const [turn, { piece, solution }] of game.panels[0].pieces.entries()) {
    const id = ids[turn % ids.length];
    while (game.hand.rotation !== solution.rotation) press(match, game, id, "돌리기");
    if (game.hand.flip !== solution.flip) press(match, game, id, "뒤집기");
    const view = match.view(game, id);
    const source = named(view, "피스");
    assert.equal(source.drag.piece, piece);
    ok(match, game, id, { ...source.drag, ...view.boards[0].cells[solution.anchor + source.drag.grabY * game.panels[0].width + source.drag.grabX].drop });
  }
}

test("Secret Vault is found in the broadcast order and its key is twelve identical pieces that are not spent", () => {
  let spent = 0;
  const pieces = { available: () => 1, spend: () => { spent += 1; } };
  for (const difficulty of ["easy", "normal", "hard"]) {
    const [match, game] = start("vault", { players: seats(1), difficulty, pieces });
    assert.equal(named(match.view(game, "a"), "물음표가 비친 벽"), undefined);
    no(match, game, "a", { type: "tear", part: "outlet" });
    no(match, game, "a", { type: "insert" });
    no(match, game, "a", { type: "tear", part: "wall" });
    press(match, game, "a", "소파");
    press(match, game, "a", "드레스룸 옆 벽");
    assert.equal(game.phase, "room");
    press(match, game, "a", "침대 옆 화장대");
    no(match, game, "a", { type: "insert" });
    press(match, game, "a", "먹통 콘센트");
    no(match, game, "a", { type: "tear", part: "wall" });
    press(match, game, "a", "피스 모양 구멍");
    press(match, game, "a", "물음표가 비친 벽");
    assert.equal(game.phase, "key");
    const [panel] = game.panels;
    assert.equal(panel.pieces.length, 12);
    assert.equal(new Set(panel.pieces.map(piece => JSON.stringify(piece.shape))).size, 1);
    assert.equal(panel.pieces.filter(piece => piece.upright).length, 6);
    assert.equal(panel.target.size, 12 * panel.pieces[0].shape.length);
    no(match, game, "a", { type: "challenge" });
    assert.equal(Boolean(named(match.view(game, "a"), "뒤집기")), difficulty !== "easy");
    buildKey(match, game, ["a"]);
    assert.equal(game.phase, "vault");
  }
  assert.equal(spent, 0);
});

test("Secret Vault key pieces can be pulled out again and the stage can be abandoned at the lock", () => {
  const [match, game] = start("vault", { players: seats(1) });
  openWall(match, game, "a");
  const [{ solution }] = game.panels[0].pieces;
  game.hand = { rotation: solution.rotation, flip: solution.flip };
  ok(match, game, "a", { type: "place", set: 0, piece: 0, anchor: solution.anchor });
  const view = match.view(game, "a");
  assert.equal(named(view, "피스").detail, "남은 11개");
  ok(match, game, "a", { ...view.boards[0].cells.find(cell => cell.drag).drag, ...named(view, "피스 빼기").drop });
  assert.equal(named(match.view(game, "a"), "피스").detail, "남은 12개");
  press(match, game, "a", "열쇠를 포기하고 돌아가기");
  assert.deepEqual(game.result.scores, { a: 0 });
  assert.equal(game.result.curse, null);
});

test("Secret Vault can be declined, and a careful hand never frees the token", () => {
  const [match, game] = start("vault", { players: seats(1) });
  openWall(match, game, "a");
  buildKey(match, game, ["a"]);
  assert.match(match.view(game, "a").help, /한 사람만/);
  press(match, game, "a", "도전하지 않고 돌아가기");
  assert.deepEqual(game.result.scores, { a: 0 });
  assert.equal(game.result.prizeTokens, 0);
  assert.equal(game.result.curse, null);

  const [, second] = start("vault", { players: seats(1) });
  openWall(match, second, "a");
  buildKey(match, second, ["a"]);
  press(match, second, "a", "부적을 떼고 도전하기");
  for (let attempt = 0; attempt < 5; attempt += 1) press(match, second, "a", "돌탑을 건드리지 않고 꺼내 보기");
  ok(match, second, "a", named(match.view(second, "a"), "상금의 징표").action);
  assert.equal(second.result, undefined);
  press(match, second, "a", "손을 빼고 돌아가기");
  assert.deepEqual(second.result.scores, { a: 0 });
  assert.equal(second.result.curse, null);

  // The curse belongs to the fallen towers, not to the token itself.
  const [, third] = start("vault", { players: seats(1) });
  openWall(match, third, "a");
  buildKey(match, third, ["a"]);
  press(match, third, "a", "부적을 떼고 도전하기");
  third.clear = true;
  press(match, third, "a", "돌탑을 건드리지 않고 꺼내 보기");
  assert.deepEqual(third.result.scores, { a: 1 });
  assert.equal(third.result.prizeTokens, 2);
  assert.equal(third.result.curse, null);
});

test("Secret Vault lets one resident challenge, curses the one who topples the towers and keeps it private", () => {
  const [match, game] = start("vault", { players: seats(3) });
  openWall(match, game, "c");
  buildKey(match, game, ["a", "b", "c"]);
  press(match, game, "a", "도전하지 않고 돌아가기");
  assert.equal(game.result, undefined);
  press(match, game, "b", "부적을 떼고 도전하기");
  no(match, game, "a", { type: "challenge" });
  no(match, game, "a", { type: "reach", way: "topple" });
  no(match, game, "c", { type: "leave" });
  assert.equal(interactive(match.view(game, "a")).length, 0);
  assert.deepEqual(match.view(game, "a").boards, []);
  press(match, game, "b", "돌탑을 무너뜨리고 꺼내기");
  assert.equal(game.phase, "curse");
  assert.equal(game.result, undefined);
  const choices = match.view(game, "b").groups[0].controls;
  assert.deepEqual(choices.map(choice => choice.action.target), ["a", "c"]);
  assert.deepEqual(match.view(game, "c").boards, []);
  no(match, game, "b", { type: "curse", target: "b" });
  no(match, game, "a", { type: "curse", target: "c" });
  press(match, game, "b", "참가자 3");
  assert.deepEqual(game.result.ranking, ["b", "a", "c"]);
  assert.deepEqual(game.result.scores, { b: 1, a: 1, c: 1 });
  assert.equal(game.result.prizeTokens, 2);
  assert.deepEqual(game.result.curse, { by: "b", target: "c" });
  assert.match(game.result.messages.b, /저주/);
  for (const id of ["a", "c"]) {
    assert.doesNotMatch(game.result.messages[id], /저주|참가자 3/);
    assert.doesNotMatch(match.view(game, id).help, /저주|참가자 3/);
  }
});

test("Secret Vault closes without a prize when time runs out or the challenger leaves", () => {
  const [match, game] = start("vault", { players: seats(2) });
  openWall(match, game, "a");
  match.advance(game, 25 * 60 * 1000 - 1);
  assert.equal(game.result, undefined);
  match.advance(game, 25 * 60 * 1000);
  assert.deepEqual(game.result.scores, { a: 0, b: 0 });
  assertRanking(game, ["a", "b"]);

  const [, second] = start("vault", { players: seats(2) });
  openWall(match, second, "a");
  buildKey(match, second, ["a"]);
  press(match, second, "b", "부적을 떼고 도전하기");
  match.leave(second, "b", 9);
  assert.deepEqual(second.result.ranking, ["a", "b"]);
  assert.deepEqual(second.result.scores, { a: 0, b: 0 });
});

test("People who are not seated can watch every stage without seeing private boards or acting", () => {
  const checks = {
    "piece-fit": [{ type: "place", set: 0, piece: 0, anchor: 8 }, { type: "rotate", set: 0, piece: 0 }, { type: "buzz" }],
    symmetric: [{ type: "panel", set: 1 }, { type: "rotate", set: 0, piece: 0 }, { type: "buzz" }],
    "loop-fence": [{ type: "edge", from: 0, to: 1 }, { type: "buzz" }],
    magic: [{ type: "place", cell: 0, block: 5 }, { type: "reward", choice: "pieces" }],
    vault: [{ type: "inspect", part: "vanity" }, { type: "challenge" }, { type: "curse", target: "a" }],
  };
  for (const [id, moves] of Object.entries(checks)) {
    const count = ["magic", "vault"].includes(id) ? 1 : 2;
    const [match, game] = start(id, { players: seats(count, true) });
    const phases = new Set();
    for (let now = 0; now <= 2 * hour && !game.result; now += 2000) {
      match.advance(game, now);
      phases.add(game.phase);
      const view = match.view(game, "watcher", now);
      assert.equal(typeof view.title, "string", id);
      assert.equal(interactive(view).length, 0, id);
      assert.equal(view.entry, undefined, id);
      for (const move of moves) assert.equal(match.act(game, "watcher", move, now), false, id);
      if (id === "magic") assert.equal(view.boards.some(board => board.cells.length === 49), false);
      if (id === "vault") assert.deepEqual(view.boards, []);
    }
    assert.ok(game.result, id);
    assert.ok(phases.size >= 1, id);
    assert.equal(interactive(match.view(game, "watcher", 2 * hour)).length, 0, id);
    assert.equal(game.result.scores.watcher, undefined);
  }
});

test("Computer seats play every stage to a full ranking at the smallest and largest table", () => {
  const tables = { "piece-fit": [1, 4], symmetric: [1, 3], "loop-fence": [1, 4], magic: [1, 1], vault: [1, 1] };
  for (const [id, sizes] of Object.entries(tables)) {
    for (const size of new Set(sizes)) {
      for (const difficulty of ["easy", "normal", "hard"]) {
        const [match, game] = start(id, { players: seats(size, true), difficulty, seed: 31 * size + difficulty.length });
        let now = 0;
        while (!game.result && now <= 2 * hour) {
          now += 1000;
          match.advance(game, now);
          match.view(game, "a", now);
        }
        const label = `${id} ${size} ${difficulty}`;
        assert.ok(game.result, label);
        assert.ok(now < (id === "magic" ? hour : id === "vault" ? 25 * 60 * 1000 : 15 * 60 * 1000), label);
        assertRanking(game, seats(size).map(seat => seat.id));
        if (size === 1) assert.equal(game.result.scores.a, 1, label);
        else {
          assert.equal(game.result.scores[game.result.ranking[0]], 1, label);
          assert.equal(game.result.scores[game.result.ranking.at(-1)], 0, label);
          assert.equal(game.order.length, size - 1, label);
        }
        if (id === "magic") assert.deepEqual(game.result.pieces, { a: 10 }, label);
        if (id === "vault") assert.deepEqual(game.result.curse, { by: "a", target: null }, label);
      }
    }
  }
  // With housemates in the room the computer challenger also names one of them.
  const [match, game] = start("vault", { players: seats(3, true) });
  for (let now = 0; !game.result && now <= hour; now += 1000) match.advance(game, now);
  assert.equal(game.result.curse.by, "a");
  assert.ok(["b", "c"].includes(game.result.curse.target));
  assertRanking(game, ["a", "b", "c"]);
});
