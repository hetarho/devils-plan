import assert from "node:assert/strict";
import test from "node:test";
import { matches } from "./arena.mjs";
import { drawSpotScene } from "./spot-scenes.mjs";
import { randomSource, range } from "../toolkit.mjs";

const people = ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase(), bot: false }));
const setup = (id, count, extra = {}) => matches[id].create({ players: people.slice(0, count), difficulty: "normal", botDifficulty: "normal",
  now: 0, rounds: 3, seed: 4242, ...extra });
const controls = view => view.groups.flatMap(group => group.controls);
const button = (view, label) => controls(view).find(control => control.label === label && !control.disabled);
const press = (rule, game, id, label, now) => {
  const control = button(rule.view(game, id, now), label);
  return Boolean(control?.action) && rule.act(game, id, control.action, now);
};

// Runs a table of bots on a fake clock; nothing but advance() and views touch the game.
function botRun(id, count, seed, level = "normal") {
  const rule = matches[id];
  const players = range(count).map(index => ({ id: `bot${index}`, name: `봇${index}`, bot: true }));
  let now = 0;
  const game = rule.create({ players, difficulty: level, botDifficulty: level, now, rounds: 3, seed });
  for (let step = 0; step < 40000 && !game.result; step += 1) {
    now += 500;
    rule.advance(game, now);
    assert.equal(typeof rule.view(game, "bot0", now).title, "string");
    assert.equal(typeof rule.view(game, "audience", now).title, "string");
  }
  assert.ok(game.result, `${id} with ${count} bots must reach a result`);
  const { ranking, scores } = game.result;
  assert.deepEqual([...ranking].sort(), players.map(player => player.id).sort());
  for (let index = 1; index < ranking.length; index += 1) assert.ok(scores[ranking[index - 1]] >= scores[ranking[index]]);
  assert.equal(rule.act(game, "audience", { type: "lock" }, now), false);
  return game;
}

/* ───────── 달라진 그림 찾기 ───────── */

function spotScene(rule, game) {
  rule.advance(game, game.dueAt);
  assert.equal(game.phase, "curtain");
  rule.advance(game, game.dueAt);
  assert.equal(game.phase, "mark");
}

function spotMarks(rule, game, hits) {
  const ids = Object.keys(hits);
  for (const id of ids) {
    const view = rule.view(game, id, 0);
    for (const cell of game.changed.slice(0, hits[id])) assert.ok(rule.act(game, id, view.boards[0].cells[cell].action, 0));
    assert.ok(press(rule, game, id, "표식 고정", 0));
  }
}

test("spot scenes always change in five places and the players are told so", () => {
  const random = randomSource(11);
  for (let round = 0; round < 200; round += 1) {
    const { changed } = drawSpotScene({ seen: new Set() }, random, ["easy", "normal", "hard"][round % 3]);
    assert.equal(changed.length, 5);
  }
  const rule = matches["spot-diff"];
  const game = setup("spot-diff", 2);
  spotScene(rule, game);
  assert.match(rule.view(game, "a", 0).help, /모두 5곳/);
});

test("spot rounds wait ten seconds behind the curtain, cap marks at five and score one point per hit without penalty", () => {
  const rule = matches["spot-diff"];
  const game = setup("spot-diff", 2);
  assert.equal(game.phase, "observe");
  assert.equal(rule.view(game, "a", 0).boards[0].label.endsWith("원래 배치"), true);
  const curtainAt = game.dueAt;
  assert.equal(curtainAt, 180000);
  rule.advance(game, curtainAt);
  assert.equal(game.dueAt - curtainAt, 10000);
  assert.equal(rule.view(game, "a", curtainAt).boards.length, 0);
  rule.advance(game, game.dueAt);
  assert.equal(game.dueAt - curtainAt, 130000);
  const wrong = range(16).filter(cell => !game.changed.includes(cell));
  for (const cell of wrong.slice(0, 5)) assert.ok(rule.act(game, "a", { type: "mark", cell }, 0));
  assert.equal(rule.act(game, "a", { type: "mark", cell: game.changed[0] }, 0), false);
  assert.ok(rule.act(game, "a", { type: "mark", cell: wrong[0] }, 0));
  assert.ok(rule.act(game, "a", { type: "mark", cell: game.changed[0] }, 0));
  assert.equal(rule.view(game, "b", 0).boards[0].cells.filter(cell => cell.text === "×").length, 0);
  assert.equal(rule.view(game, "audience", 0).boards[0].cells.filter(cell => cell.text === "×").length, 0);
  assert.ok(press(rule, game, "a", "표식 고정", 0));
  const hits = Math.min(2, game.changed.length);
  spotMarks(rule, game, { b: hits });
  assert.equal(game.phase, "review");
  assert.deepEqual(game.seats.map(seat => seat.score), [1, hits]);
});

test("spot observation ends early only when every player is ready", () => {
  const rule = matches["spot-diff"];
  const game = setup("spot-diff", 3);
  assert.ok(press(rule, game, "a", "다 외웠어요", 5));
  assert.equal(press(rule, game, "a", "다 외웠어요", 6), false);
  assert.ok(press(rule, game, "b", "다 외웠어요", 7));
  assert.equal(game.phase, "observe");
  assert.equal(rule.act(game, "audience", { type: "ready" }, 8), false);
  assert.ok(press(rule, game, "c", "다 외웠어요", 9));
  assert.equal(game.phase, "curtain");
  assert.equal(game.dueAt, 10009);
});

test("spot ties across the elimination line are replayed by the tied seats until they separate", () => {
  const rule = matches["spot-diff"];
  const game = setup("spot-diff", 4);
  for (let round = 1; round <= 3; round += 1) {
    spotScene(rule, game);
    spotMarks(rule, game, { a: 3, b: 2, c: 2, d: 1 });
    if (round < 3) rule.advance(game, game.dueAt);
  }
  assert.equal(game.result, undefined);
  assert.deepEqual([...game.tieSeats], ["b", "c"]);
  rule.advance(game, game.dueAt);
  assert.equal(game.round, 4);
  spotScene(rule, game);
  assert.equal(rule.act(game, "a", { type: "mark", cell: game.changed[0] }, 0), false);
  assert.equal(rule.act(game, "d", { type: "lock" }, 0), false);
  spotMarks(rule, game, { b: 2, c: 2 });
  assert.equal(game.result, undefined);
  rule.advance(game, game.dueAt);
  assert.equal(game.round, 5);
  spotScene(rule, game);
  spotMarks(rule, game, { b: 1, c: 3 });
  assert.deepEqual(game.result.ranking, ["a", "c", "b", "d"]);
  const { scores } = game.result;
  assert.ok(scores.a > scores.c && scores.c > scores.b && scores.b > scores.d);
  assert.deepEqual(game.seats.map(seat => seat.score), [9, 6, 6, 3]);
});

test("spot ties away from the elimination line keep seat order and smaller tables keep one survivor", () => {
  const rule = matches["spot-diff"];
  const play = (count, hits, extra) => {
    const game = setup("spot-diff", count, extra);
    for (let round = 1; round <= 3 && !game.result; round += 1) {
      spotScene(rule, game);
      spotMarks(rule, game, hits);
      if (!game.result) rule.advance(game, game.dueAt);
    }
    return game;
  };
  assert.deepEqual(play(4, { a: 3, b: 3, c: 1, d: 1 }).result.ranking, ["a", "b", "c", "d"]);
  assert.deepEqual(play(3, { a: 3, b: 2, c: 2 }).result.ranking, ["a", "b", "c"]);
  const three = play(3, { a: 2, b: 1, c: 2 });
  assert.equal(three.result, undefined);
  assert.deepEqual([...three.tieSeats], ["a", "c"]);
  const two = play(2, { a: 2, b: 2 });
  assert.equal(two.result, undefined);
  assert.equal(two.round, 4);
  assert.deepEqual(play(1, { a: 2 }).result.ranking, ["a"]);
  // A host that eliminates a different number moves the line, and the replay follows it.
  assert.deepEqual(play(4, { a: 3, b: 2, c: 2, d: 1 }, { losers: 1 }).result.ranking, ["a", "b", "c", "d"]);
  assert.deepEqual([...play(4, { a: 3, b: 2, c: 1, d: 1 }, { losers: 1 }).tieSeats], ["c", "d"]);
  assert.deepEqual([...play(4, { a: 3, b: 2, c: 1, d: 1 }, { stakes: { out: 1 } }).tieSeats], ["c", "d"]);
  assert.deepEqual([...play(4, { a: 2, b: 2, c: 1, d: 1 }, { stakes: { life: 2, out: 3 } }).tieSeats], ["a", "b"]);
});

test("spot players who leave rank last and the others keep playing", () => {
  const rule = matches["spot-diff"];
  const game = setup("spot-diff", 4);
  spotScene(rule, game);
  spotMarks(rule, game, { a: 3, b: 2 });
  rule.leave(game, "a", 0);
  assert.equal(game.result, undefined);
  spotMarks(rule, game, { c: 1, d: 0 });
  for (let round = 2; round <= 3; round += 1) {
    rule.advance(game, game.dueAt);
    spotScene(rule, game);
    spotMarks(rule, game, { b: 2, c: 1, d: 0 });
  }
  assert.deepEqual(game.result.ranking, ["b", "c", "d", "a"]);
  assert.equal(game.result.scores.a, 0);
  // Nobody has scored yet: the one who walked out still ends below the one who stayed.
  const duo = setup("spot-diff", 2);
  rule.leave(duo, "b", 0);
  assert.deepEqual(duo.result.ranking, ["a", "b"]);
  assert.ok(duo.result.scores.a > 0 && duo.result.scores.b === 0);
});

test("spot bots finish alone and at a full table", () => {
  for (const count of [1, 4]) {
    const game = botRun("spot-diff", count, 97 + count);
    assert.ok(game.round >= 3);
  }
});

/* ───────── 카드 장기 ───────── */

const janggiProgram = (rule, game, id, cards) => {
  for (const card of cards) assert.ok(rule.act(game, id, controls(rule.view(game, id, 0))[card].action, 0));
  assert.ok(press(rule, game, id, "카드 뒷면으로 고정", 0));
};
const janggiDuel = (extra, firstCards = [0, 1, 2, 3, 4], secondCards = [0, 1, 2, 3]) => {
  const rule = matches["card-program"];
  const game = setup("card-program", 2, extra);
  const [first, second] = game.order;
  janggiProgram(rule, game, first.id, firstCards);
  janggiProgram(rule, game, second.id, secondCards);
  return { rule, game, first, second };
};
const targets = view => view.boards[0].cells.flatMap((cell, index) => cell.drop ? [index] : []);
const drag = (rule, game, id, from, to, now) => {
  const { cells } = rule.view(game, id, now).boards[0];
  return Boolean(cells[from].drag && cells[to].drop) && rule.act(game, id, { ...cells[from].drag, ...cells[to].drop }, now);
};

test("card janggi starts with the big piece on the middle of the back row and three small pieces around it", () => {
  const game = setup("card-program", 2);
  const layout = faction => game.pawns.filter(pawn => pawn.faction === faction);
  assert.deepEqual(layout(0).map(pawn => pawn.cell).sort((a, b) => a - b), [1, 2, 3, 7]);
  assert.deepEqual(layout(1).map(pawn => pawn.cell).sort((a, b) => a - b), [22, 26, 27, 28]);
  assert.deepEqual(game.pawns.filter(pawn => pawn.royal).map(pawn => pawn.cell), [2, 27]);
  const { cells } = matches["card-program"].view(game, "a", 0).boards[0];
  assert.equal(cells.length, 30);
  assert.deepEqual(cells.filter(cell => cell.text).map(cell => cell.text), ["王", "王"]);
  assert.equal(cells.filter(cell => cell.symbol?.endsWith("-pawn")).length, 6);
});

test("card janggi cards move one step, a knight jump, to any neighbour, one or two diagonals, or two straight", () => {
  const position = (card, extra = []) => {
    const duel = janggiDuel({}, [card, ...range(5).filter(other => other !== card)]);
    const faction = seat => duel.game.seats.indexOf(seat);
    duel.game.pawns = [{ faction: faction(duel.first), cell: 12, royal: true, id: duel.first.id },
      { faction: faction(duel.second), cell: 29, royal: true, id: duel.second.id },
      ...extra.map(([seat, cell]) => ({ faction: faction(duel[seat]), cell, royal: false, id: duel[seat].id }))];
    return duel;
  };
  const open = [
    [7, 11, 13, 17],
    [6, 7, 8, 11, 13, 16, 17, 18],
    [2, 10, 14, 22],
    [1, 3, 5, 9, 15, 19, 21, 23],
    [0, 4, 6, 8, 16, 18, 20, 24],
  ];
  // Rival pieces on the upper-left diagonal and straight above, an own piece on the lower-right diagonal.
  const crowded = [
    [7, 11, 13, 17],
    [6, 7, 8, 11, 13, 16, 17],
    [2, 10, 14, 22],
    [1, 3, 5, 9, 15, 19, 21, 23],
    [4, 6, 8, 16, 20],
  ];
  for (const card of range(5)) {
    const { rule, game, first } = position(card);
    assert.deepEqual(targets(rule.view(game, first.id, 0)), open[card]);
    const reached = range(30).filter(to => {
      const duel = position(card, [["second", 6], ["second", 7], ["first", 18]]);
      return duel.rule.act(duel.game, duel.first.id, { type: "move", from: 12, to }, 0);
    });
    assert.deepEqual(reached, crowded[card]);
  }
});

test("card janggi lets the second player set four cards first, reveals both first cards together and refills with five", () => {
  const rule = matches["card-program"];
  const game = setup("card-program", 2);
  const [first, second] = game.order;
  assert.equal(game.dueAt, 180000);
  assert.match(rule.view(game, second.id, 0).groups[0].label, /0\/4/);
  assert.match(rule.view(game, first.id, 0).groups[0].label, /0\/5/);
  assert.equal(press(rule, game, first.id, "마지막 카드 빼기", 0), false);
  assert.ok(rule.act(game, first.id, { type: "card", card: 3 }, 0));
  assert.ok(press(rule, game, first.id, "마지막 카드 빼기", 0));
  assert.match(rule.view(game, first.id, 0).groups[0].label, /0\/5/);
  janggiProgram(rule, game, first.id, [0, 1, 2, 3, 4]);
  assert.equal(game.phase, "program");
  assert.equal(rule.view(game, second.id, 0).groups.some(group => group.label === "공개 이동 카드"), false);
  for (const card of [1, 0, 2, 3]) assert.ok(rule.act(game, second.id, { type: "card", card }, 0));
  assert.equal(rule.act(game, second.id, { type: "card", card: 4 }, 0), false);
  assert.ok(rule.act(game, second.id, { type: "seal" }, 0));
  assert.equal(game.phase, "move");
  assert.equal(game.dueAt, 90000);
  const shown = rule.view(game, "audience", 0).groups.find(group => group.label === "공개 이동 카드").controls.map(control => control.detail);
  assert.match(shown[game.seats.indexOf(first)], /^수달/);
  assert.match(shown[game.seats.indexOf(second)], /^청설모/);
  assert.equal(JSON.stringify(rule.view(game, "audience", 0)).includes("사슴"), false);
  // Eight plies use up the second player's four cards; that player re-plans five within three minutes.
  let now = 0;
  for (let ply = 0; ply < 8; ply += 1) {
    const seat = game.order[game.active];
    const { cells } = rule.view(game, seat.id, now).boards[0];
    now += 1000;
    // Any quiet move will do: an empty square that is not a start cell.
    assert.ok(cells.some((origin, from) => origin.drag && cells.some((spot, to) => spot.drop && ![2, 27].includes(to) &&
      !game.pawns.some(pawn => pawn.cell === to) && rule.act(game, seat.id, { ...origin.drag, ...spot.drop }, now))));
  }
  assert.equal(game.phase, "reorder");
  assert.equal(game.order[game.active], second);
  assert.equal(game.dueAt - now, 180000);
  assert.match(rule.view(game, second.id, now).groups[0].label, /0\/5/);
  assert.equal(rule.act(game, first.id, { type: "card", card: 0 }, now), false);
  janggiProgram(rule, game, second.id, [4, 3, 2, 1, 0]);
  assert.equal(game.phase, "move");
  assert.equal(game.order[game.active], first);
  assert.match(rule.view(game, first.id, now).groups.find(group => group.label === "공개 이동 카드").controls[game.seats.indexOf(second)].detail, /^산양/);
});

test("card janggi inserts, exchanges and returns cards only in the owner's unlocked program", () => {
  const rule = matches["card-program"];
  const game = setup("card-program", 2);
  const [first, second] = game.order;
  const play = (type, details) => rule.act(game, second.id, { type, ...details }, 1);
  const place = (card, index, from) => play("place-card", { card, index, from });

  assert.equal(place(0, 2), false);
  assert.equal(place(0, 0), true);
  assert.equal(place(1, 0), true);
  assert.equal(place(2, 2), true);
  assert.deepEqual(second.program, [1, 0, 2]);
  const queue = rule.view(game, second.id).groups.find(group => group.style === "janggi-queue").controls;
  assert.deepEqual(queue[0].dropFrom, [1, 2, null]);
  assert.deepEqual(queue[3].dropFrom, [0, 1, null]);
  assert.equal(place(0, 0), false);
  assert.equal(place(2, 0, 2), true);
  assert.deepEqual(second.program, [2, 0, 1]);
  assert.equal(place(2, 3, 0), true);
  assert.equal(place(2, 3, 2), false);
  assert.deepEqual(second.program, [0, 1, 2]);
  assert.equal(play("return-card", { card: 2, from: 1 }), false);
  assert.equal(play("return-card", { card: 1, from: 1 }), true);
  assert.equal(place(4, 2), true);
  assert.equal(place(3, 0), true);
  assert.equal(place(1, 0), false);
  assert.equal(place(3, 1, 0), true);
  assert.deepEqual(second.program, [0, 3, 2, 4]);
  assert.ok(!rule.view(game, first.id).groups.some(group => group.style === "janggi-queue" &&
    group.controls.some(control => control.drag)));
  assert.equal(play("seal"), true);
  assert.equal(play("return-card", { card: 4, from: 3 }), false);
  janggiProgram(rule, game, first.id, [1, 2, 3, 4, 0]);
  const revealed = rule.view(game, "spectator").groups.find(group => group.style === "janggi-revealed");
  assert.match(revealed.controls[game.seats.indexOf(second)].detail, /^수달/);
  assert.deepEqual(revealed.controls[game.seats.indexOf(second)].diagram, [13, 11, 17, 7]);
});

test("card janggi hands a late player's move to the rival, using the late player's card and pieces", () => {
  const { rule, game, first, second } = janggiDuel();
  const before = game.pawns.filter(pawn => pawn.id === second.id).map(pawn => pawn.cell).sort();
  rule.advance(game, 90000);
  assert.equal(game.phase, "force");
  assert.equal(game.dueAt, 180000);
  assert.equal(targets(rule.view(game, first.id, 90000)).length, 0);
  const view = rule.view(game, second.id, 90000);
  const from = view.boards[0].cells.findIndex(cell => cell.drag);
  assert.equal(game.pawns.find(pawn => pawn.cell === from).id, first.id);
  assert.equal(rule.act(game, first.id, { type: "move", from, to: targets(view)[0] }, 90001), false);
  assert.ok(drag(rule, game, second.id, from, targets(view)[0], 90002));
  assert.equal(game.phase, "move");
  assert.equal(game.order[game.active], second);
  assert.equal(first.program.length, 4);
  assert.deepEqual(game.pawns.filter(pawn => pawn.id === second.id).map(pawn => pawn.cell).sort(), before);
  assert.match(game.log.at(-1), /대신 이동/);
});

test("card janggi bots moving a late rival's piece never pick the move that wins for the rival", () => {
  const rule = matches["card-program"];
  for (let seed = 1; seed <= 12; seed += 1) {
    const players = [{ id: "a", name: "A", bot: false }, { id: "bot", name: "봇", bot: true }];
    const game = rule.create({ players, difficulty: "normal", botDifficulty: "hard", now: 0, rounds: 3, seed });
    const human = game.seats.find(seat => !seat.bot);
    const bot = game.seats.find(seat => seat.bot);
    Object.assign(game, { order: [human, bot], active: 0, phase: "move", dueAt: 90000 });
    human.program = [0, 1, 2];
    bot.program = [1, 2, 3];
    const gate = [2, 27][game.seats.indexOf(bot)];
    const step = gate < 15 ? 5 : -5;
    // The human's big piece stands one step from the bot's start cell and the clock runs out.
    game.pawns = [{ faction: game.seats.indexOf(human), cell: gate + step, royal: true, id: human.id },
      { faction: game.seats.indexOf(bot), cell: gate + 3 * step + 1, royal: true, id: bot.id }];
    rule.advance(game, 90000);
    assert.equal(game.phase, "force");
    rule.advance(game, 95000);
    assert.equal(game.phase, "move");
    assert.equal(human.score, 0);
    assert.equal(human.program.length, 2);
    assert.notEqual(game.pawns.find(pawn => pawn.id === human.id).cell, gate + step);
  }
});

test("card janggi rounds are won by taking the big piece or entering its start cell, first to two of three", () => {
  const { rule, game, first, second } = janggiDuel();
  const faction = seat => game.seats.indexOf(seat);
  const camp = [2, 27];
  // Round 1: the first player's big piece steps onto the rival's start cell.
  const gate = camp[1 - faction(first)];
  game.pawns = [{ faction: faction(first), cell: gate + (gate < 15 ? 5 : -5), royal: true, id: first.id },
    { faction: faction(second), cell: 14, royal: true, id: second.id }];
  assert.ok(drag(rule, game, first.id, game.pawns[0].cell, gate, 10));
  assert.equal(first.score, 1);
  assert.equal(game.phase, "between");
  rule.advance(game, game.dueAt);
  assert.equal(game.round, 2);
  assert.equal(game.order[0], second);
  janggiProgram(rule, game, second.id, [0, 1, 2, 3, 4]);
  janggiProgram(rule, game, first.id, [0, 1, 2, 3]);
  // Round 2: a small piece captures the big piece.
  game.pawns = [{ faction: faction(second), cell: 12, royal: false, id: second.id }, { faction: faction(second), cell: 29, royal: true, id: second.id },
    { faction: faction(first), cell: 13, royal: true, id: first.id }];
  assert.ok(drag(rule, game, second.id, 12, 13, 20));
  assert.equal(second.score, 1);
  rule.advance(game, game.dueAt);
  assert.equal(game.order[0], first);
  janggiProgram(rule, game, first.id, [0, 1, 2, 3, 4]);
  janggiProgram(rule, game, second.id, [0, 1, 2, 3]);
  game.pawns = [{ faction: faction(first), cell: 12, royal: true, id: first.id }, { faction: faction(second), cell: 17, royal: true, id: second.id }];
  assert.ok(drag(rule, game, first.id, 12, 17, 30));
  assert.deepEqual(game.result.ranking, [first.id, second.id]);
  assert.equal(game.result.scores[first.id], 1);
  assert.equal(game.result.scores[second.id], .5);
});

test("card janggi keeps programs private, serves spectators and ranks a leaver last", () => {
  const { rule, game, first, second } = janggiDuel({}, [4, 3, 2, 1, 0], [3, 2, 1, 0]);
  const mine = rule.view(game, first.id, 0).groups.find(group => group.label === "내 남은 카드 순서");
  assert.deepEqual(mine.controls.map(control => control.label), ["두루미", "사슴", "청설모", "수달"]);
  assert.equal(rule.view(game, second.id, 0).groups.find(group => group.label === "내 남은 카드 순서").controls.length, 3);
  const audience = rule.view(game, "audience", 0);
  assert.equal(audience.groups.some(group => group.label === "내 남은 카드 순서"), false);
  assert.equal(audience.boards[0].cells.some(cell => cell.drag || cell.drop), false);
  assert.equal(rule.act(game, "audience", { type: "move", from: 1, to: 0 }, 0), false);
  rule.leave(game, first.id, 5);
  assert.deepEqual(game.result.ranking, [second.id, first.id]);
  assert.deepEqual(game.result.scores, { [second.id]: 1, [first.id]: 0 });
});

test("card janggi keeps the board with the cards I place and with my upcoming cards, for both seats", () => {
  const rule = matches["card-program"];
  const game = setup("card-program", 2);
  const [first, second] = game.order;
  const kept = (view, style) => [...view.boards, ...view.groups].find(entry => entry.style === style)?.keep;
  // Planning: the board stays with the hand and the queue; the live cards are only put away while I still order mine.
  for (const seat of [first, second]) {
    const view = rule.view(game, seat.id, 0);
    assert.equal(kept(view, "janggi-board"), true);
    assert.ok(view.groups.some(group => group.style === "janggi-queue"));
    assert.equal(view.groups.some(group => group.style === "janggi-remaining"), false);
  }
  janggiProgram(rule, game, first.id, [0, 1, 2, 3, 4]);
  janggiProgram(rule, game, second.id, [0, 1, 2, 3]);
  // Move: the board, the live cards and my upcoming cards are required reading; the rival's view hides my upcoming cards.
  for (const seat of [first, second]) {
    const view = rule.view(game, seat.id, 0);
    assert.equal(kept(view, "janggi-board"), true);
    assert.equal(kept(view, "janggi-revealed"), true);
    assert.equal(kept(view, "janggi-remaining"), true);
    assert.equal(view.groups.find(group => group.style === "janggi-remaining").controls.length, seat.program.length - 1);
  }
  assert.equal(kept(rule.view(game, "spectator", 0), "janggi-remaining"), undefined);
});

test("card janggi bots finish alone and as a duel at every level", () => {
  botRun("card-program", 1, 5);
  for (const level of ["easy", "normal", "hard"]) {
    const game = botRun("card-program", 2, 31, level);
    assert.equal(Math.max(...game.seats.map(seat => seat.score)), 2);
  }
});

/* ───────── 컬러 링크 ───────── */

const linkDuel = extra => {
  const rule = matches["color-path"];
  const game = setup("color-path", 2, extra);
  for (const pair of game.pairs) pair.ends = [];
  return { rule, game };
};
const place = (rule, game, id, label, cell, now = 0) => {
  const view = rule.view(game, id, now);
  const piece = controls(view).find(control => control.label === label);
  const spot = view.boards[0].cells[cell];
  return Boolean(piece?.drag && !piece.disabled && spot.drop) && rule.act(game, id, { ...piece.drag, ...spot.drop }, now);
};
const trace = (rule, game, id, label, cells, now = 0) => {
  assert.ok(press(rule, game, id, label, now));
  for (const cell of cells) assert.ok(rule.act(game, id, rule.view(game, id, now).boards[0].cells[cell].action, now), `trace ${label} ${cell}`);
};

test("color link offers fourteen lettered colors in pairs and a different board each round", () => {
  const rule = matches["color-path"];
  const game = setup("color-path", 2);
  const mover = game.seats[game.active].id;
  const rack = controls(rule.view(game, mover, 0)).filter(control => control.drag);
  assert.deepEqual(rack.map(control => control.label).join(""), "ABCDEFGHIJKLMN");
  assert.ok(rack.every(control => control.detail === "2개"));
  assert.equal(rule.view(game, mover, 0).boards[0].cells.length, 49);
  assert.equal(rule.act(game, mover, { type: "place", color: 14, cell: 24 }, 0), false);
  const boards = new Set();
  let now = 0;
  for (let round = 1; round <= 5 && !game.result; round += 1) {
    const fixed = game.pairs.filter(pair => pair.fixed).map(pair => pair.ends);
    assert.ok(fixed.every(ends => ends.length === 0 || ends.length === 2));
    boards.add(JSON.stringify(fixed));
    const shown = rule.view(game, "audience", now).boards[0].cells.filter(cell => cell.text === "X" || cell.text === "Y").length;
    assert.equal(shown, fixed.flat().length);
    for (const seat of game.seats) seat.score = 0;
    now += 180000;
    rule.advance(game, now);
    if (!game.result) assert.ok(rule.act(game, game.seats[game.active].id, { type: "lead", first: true }, now));
  }
  assert.equal(boards.size, 5);
  assert.ok([...boards].some(board => board === "[[],[]]") && [...boards].some(board => !board.includes("[]")));
});

test("color link keeps the grid on the table for the colour pieces, the route proof and the lead choice", () => {
  const { rule, game } = linkDuel();
  const mover = game.seats[game.active].id;
  for (const id of [mover, "audience"]) assert.equal(rule.view(game, id, 0).boards[0].keep, true);
  rule.advance(game, 180000);
  assert.equal(game.phase, "lead");
  const view = rule.view(game, game.seats[game.active].id, 180000);
  assert.equal(view.boards[0].keep, true);
  assert.equal(view.boards[1].keep, undefined);
  assert.ok(view.groups.some(group => group.label === "이번 판 순서"));
});

test("color link opens with one piece, then two of different colors, and a missed clock loses the round", () => {
  const { rule, game } = linkDuel();
  const [mover, rival] = [game.seats[game.active].id, game.seats[1 - game.active].id];
  assert.equal(game.dueAt, 180000);
  assert.equal(button(rule.view(game, mover, 0), "불가능 선언"), undefined);
  assert.equal(place(rule, game, rival, "A", 0), false);
  assert.ok(place(rule, game, mover, "A", 0));
  assert.equal(game.seats[game.active].id, rival);
  assert.equal(game.dueAt, 180000);
  assert.ok(place(rule, game, rival, "A", 5, 10));
  assert.equal(place(rule, game, rival, "A", 6, 11), false);
  assert.equal(place(rule, game, rival, "B", 5, 11), false);
  assert.equal(button(rule.view(game, rival, 11), "불가능 선언"), undefined);
  assert.equal(game.seats[game.active].id, rival);
  assert.ok(place(rule, game, rival, "B", 6, 12));
  assert.equal(game.seats[game.active].id, mover);
  assert.ok(place(rule, game, mover, "C", 20, 20));
  // C still has a piece left, but the second piece of a turn must be another color.
  assert.equal(rule.act(game, mover, { type: "place", color: 2, cell: 21 }, 21), false);
  assert.ok(controls(rule.view(game, mover, 21)).find(control => control.label === "C").disabled);
  rule.advance(game, 12 + 180000);
  assert.equal(game.phase, "lead");
  assert.deepEqual(game.seats.map(seat => seat.score), game.seats.map(seat => Number(seat.id === rival)));
  assert.equal(game.seats[game.active].id, mover);
  assert.equal(game.dueAt, 12 + 360000);
});

test("color link proof must join every color, fixed pairs and lone pieces included, with six cells or more", () => {
  const { rule, game } = linkDuel();
  const [mover, rival] = [game.seats[game.active].id, game.seats[1 - game.active].id];
  game.pairs[14].ends = [0, 6];
  assert.ok(place(rule, game, mover, "A", 14));
  assert.ok(place(rule, game, rival, "B", 28));
  assert.ok(place(rule, game, rival, "A", 16));
  assert.ok(press(rule, game, mover, "불가능 선언", 100));
  assert.equal(game.phase, "proof");
  assert.equal(game.dueAt, 300100);
  assert.equal(game.seats[game.prover].id, rival);
  assert.deepEqual(controls(rule.view(game, rival, 100)).filter(control => control.action?.type === "trace-color").map(control => control.label), ["A", "B", "X"]);
  assert.equal(controls(rule.view(game, mover, 100)).length, 0);
  // A is two cells apart: the short way is refused, a six-cell loop is accepted.
  assert.ok(press(rule, game, rival, "A", 100));
  assert.ok(rule.act(game, rival, { type: "trace", cell: 15 }, 100));
  assert.equal(rule.act(game, rival, { type: "trace", cell: 16 }, 100), false);
  assert.ok(press(rule, game, rival, "한 칸 되돌리기", 100));
  for (const cell of [21, 22, 23, 24, 17]) assert.ok(rule.act(game, rival, { type: "trace", cell }, 100));
  assert.ok(rule.act(game, rival, rule.view(game, rival, 100).boards[0].cells[16].action, 100));
  assert.deepEqual(game.paths[0], [14, 21, 22, 23, 24, 17, 16]);
  // B stands alone: five cells are not enough, the sixth cell receives its partner.
  trace(rule, game, rival, "B", [35, 42, 43, 44]);
  assert.equal(press(rule, game, rival, "여기에 짝 놓고 연결", 100), false);
  assert.equal(rule.act(game, rival, { type: "end-trace" }, 100), false);
  assert.equal(rule.act(game, rival, { type: "trace", cell: 22 }, 100), false);
  assert.ok(rule.act(game, rival, { type: "trace", cell: 45 }, 100));
  assert.ok(press(rule, game, rival, "여기에 짝 놓고 연결", 100));
  assert.deepEqual(game.pairs[1].ends, [28, 45]);
  assert.ok(press(rule, game, rival, "B 경로 지우기", 100));
  assert.deepEqual(game.pairs[1].ends, [28]);
  trace(rule, game, rival, "B", [29, 30, 31, 32, 33]);
  assert.ok(press(rule, game, rival, "여기에 짝 놓고 연결", 100));
  assert.equal(game.phase, "proof");
  trace(rule, game, rival, "X", [1, 2, 3, 4, 5, 6]);
  assert.equal(game.phase, "lead");
  assert.deepEqual(game.seats.map(seat => seat.score), game.seats.map(seat => Number(seat.id === rival)));
  assert.equal(game.seats[game.active].id, mover);
  const lead = rule.view(game, mover, 200);
  assert.equal(lead.boards.length, 2);
  assert.ok(button(lead, "상대가 먼저 놓기"));
  assert.ok(press(rule, game, mover, "상대가 먼저 놓기", 200));
  assert.equal(game.phase, "place");
  assert.equal(game.seats[game.active].id, rival);
  assert.equal(game.needed, 1);
});

test("color link gives the point to the declarer when the proof is abandoned or runs out of time, first to three wins", () => {
  const { rule, game } = linkDuel();
  const [first, second] = [game.seats[game.active], game.seats[1 - game.active]];
  let now = 0;
  for (let round = 1; round <= 3; round += 1) {
    for (const pair of game.pairs) pair.ends = [];
    assert.equal(game.seats[game.active], first);
    assert.ok(place(rule, game, first.id, "A", 0, now));
    assert.ok(press(rule, game, second.id, "불가능 선언", now));
    if (round === 1) {
      now += 300000;
      rule.advance(game, now);
    } else assert.ok(press(rule, game, first.id, "증명 포기", now));
    assert.equal(second.score, round);
    if (round === 3) break;
    // The round's loser decides who opens the next board.
    assert.equal(game.phase, "lead");
    assert.equal(game.seats[game.active], first);
    assert.ok(press(rule, game, first.id, "내가 먼저 놓기", now));
  }
  assert.deepEqual(game.result.ranking, [second.id, first.id]);
  assert.deepEqual(game.result.scores, { [second.id]: 1, [first.id]: 0 });
  assert.equal(game.round, 3);
});

test("color link bots declare boards that cannot be joined and prove the boards they hand over", () => {
  const rule = matches["color-path"];
  const players = [{ id: "a", name: "A", bot: false }, { id: "bot", name: "봇", bot: true }];
  const fresh = () => {
    const game = rule.create({ players, difficulty: "normal", botDifficulty: "hard", now: 0, rounds: 5, seed: 7 });
    for (const pair of game.pairs) pair.ends = [];
    Object.assign(game, { active: 1, lastPlayer: 0, needed: 2, used: [] });
    return game;
  };
  const broken = {
    crossing: [[3, 45], [21, 27]],
    walled: [[0], [1], [7]],
    crowded: [...range(7).map(row => [row * 7, row * 7 + 6]), [24]],
    short: [[0, 1], [2, 9], [14, 15]],
  };
  for (const [name, ends] of Object.entries(broken)) {
    const game = fresh();
    ends.forEach((cells, color) => { game.pairs[color].ends = cells; });
    rule.advance(game, 60000);
    assert.equal(game.phase, "proof", name);
    assert.equal(game.challenger, 1, name);
  }
  // A board that can be joined: the bot places two different colors instead, and proves them when challenged.
  // A's pieces touch, so its route has to take the long way round to reach six cells.
  const game = fresh();
  [[0, 1], [21, 27], [45]].forEach((cells, color) => { game.pairs[color].ends = cells; });
  for (let now = 60000; game.active === 1 && now < 120000; now += 1000) rule.advance(game, now);
  assert.equal(game.phase, "place");
  assert.equal(game.active, 0);
  assert.equal(game.pairs.reduce((total, pair) => total + pair.ends.length, 0), 7);
  assert.ok(press(rule, game, "a", "불가능 선언", 130000));
  rule.advance(game, 200000);
  assert.equal(game.seats[1].score, 1);
  const used = new Set();
  for (const [color, pair] of game.last.pairs.entries()) {
    if (!pair.ends.length) continue;
    const route = game.last.paths[color];
    assert.equal(pair.ends.length, 2);
    assert.ok(route.length >= 6 && route[0] === pair.ends[0] && route.at(-1) === pair.ends[1]);
    route.forEach((cell, index) => {
      assert.ok(!used.has(cell));
      used.add(cell);
      if (index) assert.equal(Math.abs(cell % 7 - route[index - 1] % 7) + Math.abs(Math.floor(cell / 7) - Math.floor(route[index - 1] / 7)), 1);
    });
  }
});

test("color link serves spectators, ignores outsiders and ranks a leaver last", () => {
  const { rule, game } = linkDuel();
  const [mover, rival] = [game.seats[game.active].id, game.seats[1 - game.active].id];
  assert.equal(controls(rule.view(game, "audience", 0)).length, 0);
  assert.equal(rule.act(game, "audience", { type: "place", color: 0, cell: 0 }, 0), false);
  assert.ok(place(rule, game, mover, "A", 0));
  assert.equal(rule.act(game, "audience", { type: "challenge" }, 0), false);
  assert.ok(press(rule, game, rival, "불가능 선언", 0));
  assert.equal(controls(rule.view(game, "audience", 0)).length, 0);
  assert.equal(rule.act(game, "audience", { type: "concede" }, 0), false);
  rule.leave(game, rival, 1);
  assert.deepEqual(game.result.ranking, [mover, rival]);
  assert.deepEqual(game.result.scores, { [mover]: 1, [rival]: 0 });
});

test("color link bots finish alone and as a duel at every level", () => {
  botRun("color-path", 1, 3);
  for (const level of ["easy", "normal", "hard"]) {
    const game = botRun("color-path", 2, 17, level);
    assert.equal(Math.max(...game.seats.map(seat => seat.score)), 3);
    assert.ok(game.round >= 3 && game.round <= 5);
  }
});
