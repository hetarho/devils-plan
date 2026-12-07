import assert from "node:assert/strict";
import test from "node:test";
import { matches } from "./private.mjs";

const people = [["a", "다람쥐"], ["b", "문어"], ["c", "고래"], ["d", "여우"], ["e", "수달"], ["f", "참새"]].map(([id, name]) => ({ id, name }));
const minute = 60000;
const start = (key, count, options = {}) => {
  const engine = matches[key];
  const game = engine.create({ players: people.slice(0, count), seed: 61, now: 0, difficulty: "normal", botDifficulty: "normal", rounds: 3, ...options });
  return { engine, game };
};
const boardOf = (view, label) => view.boards.find(board => board.label.startsWith(label));
const expire = (engine, game) => engine.advance(game, game.dueAt + 1);
const seatOf = (game, id) => game.seats.find(seat => seat.id === id);
const legalTray = tray => tray.length === 7 && tray.every((value, index) => Number.isInteger(value) && value >= 0 && value <= 9 &&
  (!index || tray[index - 1] <= value) && tray.filter(other => other === value).length <= 2) && tray.reduce((a, b) => a + b, 0) <= 30;

// Runs a bot-only table on a fake clock and checks the outsider's view at every step.
function botTable(key, count, seed, botDifficulty = "normal") {
  const engine = matches[key];
  const players = people.slice(0, count).map(player => ({ ...player, bot: true }));
  const game = engine.create({ players, seed, now: 0, difficulty: "normal", botDifficulty, rounds: 3 });
  for (let now = 1000; !game.result; now += 1000) {
    assert.ok(now < 600 * minute, `${key} with ${count} seats should not stall in ${game.phase}`);
    engine.advance(game, now);
    const outside = engine.view(game, "ghost", now);
    assert.equal(outside.groups?.length ?? 0, 0);
    assert.equal(outside.entry, undefined);
    assert.equal(engine.act(game, "ghost", { type: "lock" }, now), false);
  }
  const { ranking, scores } = game.result;
  assert.deepEqual([...ranking].sort(), players.map(player => player.id));
  ranking.slice(1).forEach((id, index) => assert.ok(scores[ranking[index]] >= scores[id]));
  return game;
}

const strong = [1, 2, 3, 4, 5, 6, 9];
const weak = [0, 0, 1, 1, 2, 2, 3];

function arrange(engine, game, id, cubes) {
  for (const value of cubes) assert.equal(engine.act(game, id, { type: "add", value }, 1), true);
  assert.equal(engine.act(game, id, { type: "lock" }, 1), true);
}

// One whole duel in which both sides submit the same tube position every round; `winner` takes all seven.
function duel(engine, game, winner) {
  const pair = [...game.duel];
  for (const id of pair) arrange(engine, game, id, winner === null ? strong : id === winner ? strong : weak);
  for (let round = 0; round < 7; round += 1) {
    assert.equal(game.phase, "play-cup");
    assert.equal(game.actor, game.leading);
    for (const id of [game.leading, pair.find(other => other !== game.leading)]) {
      assert.equal(engine.act(game, id, { type: "cup", index: round }, 2), true);
    }
    assert.equal(game.phase, "reveal-cups");
    expire(engine, game);
  }
}

test("gradation gives five private minutes to fill seven tubes from two copies of 0-9, sorted, 30 or less", () => {
  const { engine, game } = start("gradation", 3);
  const [lead, rival] = game.duel;
  const waiting = game.queue[0];
  assert.equal(game.phase, "set-cups");
  assert.equal(game.dueAt, 5 * minute);
  assert.equal(boardOf(engine.view(game, lead, 0), "내 가림막").cells.length, 7);
  assert.equal(engine.view(game, lead, 0).groups[0].controls.length, 10);
  assert.equal(boardOf(engine.view(game, waiting, 0), "내 가림막"), undefined);
  assert.equal(engine.act(game, waiting, { type: "add", value: 1 }, 1), false);
  for (const value of [9, 0, 9]) assert.equal(engine.act(game, lead, { type: "add", value }, 1), true);
  assert.equal(engine.act(game, lead, { type: "add", value: 9 }, 1), false, "only two cubes of each number exist");
  assert.equal(engine.act(game, lead, { type: "add", value: 8 }, 1), true);
  assert.equal(engine.act(game, lead, { type: "add", value: 8 }, 1), false, "0+8+8+9+9 can no longer stay within 30");
  assert.deepEqual(game.entries[lead].tray, [0, 8, 9, 9], "cubes always sit in ascending order from the left");
  assert.equal(engine.view(game, lead, 0).groups[0].controls[8].disabled, true);
  assert.equal(engine.act(game, lead, { type: "remove", index: 1 }, 1), true);
  assert.deepEqual(game.entries[lead].tray, [0, 9, 9]);
  assert.equal(engine.act(game, lead, { type: "lock" }, 1), false, "every tube needs a cube");
  for (const value of [0, 1, 5, 6]) assert.equal(engine.act(game, lead, { type: "add", value }, 1), true);
  assert.deepEqual(boardOf(engine.view(game, lead, 0), "내 가림막").cells.map(cell => cell.text), [0, 0, 1, 5, 6, 9, 9]);
  assert.deepEqual(boardOf(engine.view(game, lead, 0), "내 가림막").cells.map(cell => cell.detail),
    ["먹빛", "짙은 회색", "밝은 회색", "백색", "밝은 회색", "짙은 회색", "먹빛"]);
  assert.equal(JSON.stringify(engine.view(game, rival, 0)).includes("내 가림막 · 7칸, 합 30"), false);
  assert.equal(engine.act(game, lead, { type: "lock" }, 1), true);
  assert.equal(game.phase, "set-cups", "the rival is still arranging");
  // The rival runs out of time with two cubes placed: the tray is completed around them.
  for (const value of [7, 7]) assert.equal(engine.act(game, rival, { type: "add", value }, 1), true);
  expire(engine, game);
  assert.equal(game.phase, "play-cup");
  assert.ok(legalTray(game.entries[rival].tray));
  assert.equal(game.entries[rival].tray.filter(value => value === 7).length, 2);
});

test("gradation ends the distribution as soon as both duelists close their screens", () => {
  const { engine, game } = start("gradation", 2);
  for (const id of game.duel) arrange(engine, game, id, strong);
  assert.equal(game.phase, "play-cup");
  assert.equal(game.actor, game.duel[0]);
});

test("gradation shows the rival only the tube colour, scores the larger cube and keeps the lead on a draw", () => {
  const { engine, game } = start("gradation", 3);
  const [lead, rival] = game.duel;
  const waiting = game.queue[0];
  arrange(engine, game, lead, [0, 2, 2, 4, 5, 6, 9]);
  arrange(engine, game, rival, [1, 2, 3, 3, 5, 8, 8]);
  assert.equal(engine.act(game, rival, { type: "cup", index: 0 }, 2), false, "the lead submits first");
  assert.equal(engine.act(game, lead, { type: "cup", index: 0 }, 2), true);
  for (const viewer of [rival, waiting, "ghost"]) {
    const cell = boardOf(engine.view(game, viewer, 2), "공개 대결 받침").cells[0];
    assert.equal(cell.text, "먹빛");
    assert.equal(cell.tone, "dark");
  }
  assert.equal(boardOf(engine.view(game, lead, 2), "공개 대결 받침").cells[0].text, "0");
  assert.equal(engine.act(game, rival, { type: "cup", index: 0 }, 2), true);
  assert.deepEqual(boardOf(engine.view(game, "ghost", 2), "공개 대결 받침").cells.map(cell => cell.text), ["0", "1"]);
  assert.equal(game.entries[rival].captures, 1);
  expire(engine, game);
  assert.equal(game.actor, rival, "the round winner leads the next round");
  assert.equal(engine.act(game, rival, { type: "cup", index: 0 }, 2), false, "a tube is used once");
  assert.equal(engine.act(game, rival, { type: "cup", index: 1 }, 2), true);
  assert.equal(engine.act(game, lead, { type: "cup", index: 1 }, 2), true);
  assert.deepEqual([game.entries[lead].captures, game.entries[rival].captures], [0, 1], "a draw scores nothing");
  expire(engine, game);
  assert.equal(game.actor, rival, "a draw keeps the lead");
  assert.equal(engine.act(game, rival, { type: "cup", index: 2 }, 2), true);
  assert.equal(engine.act(game, lead, { type: "cup", index: 6 }, 2), true);
  assert.deepEqual([game.entries[lead].captures, game.entries[rival].captures], [1, 1]);
  expire(engine, game);
  assert.equal(game.actor, lead);
  const left = boardOf(engine.view(game, waiting, 2), "남은 컵 색").cells.map(cell => cell.text);
  assert.deepEqual(left.slice(0, 4), ["먹빛 0개", "짙은 회색 1개", "밝은 회색 2개", "백색 1개"]);
  assert.equal(boardOf(engine.view(game, waiting, 2), "공개 컵 기록").cells.length, 6);
});

test("gradation replays a drawn duel and needs two straight duel wins in the three-seat rotation", () => {
  const { engine, game } = start("gradation", 3);
  const [x, y] = game.duel;
  const z = game.queue[0];
  duel(engine, game, null);
  assert.equal(game.phase, "set-cups", "0:0 after seven rounds is replayed with a new distribution");
  assert.deepEqual(game.duel, [x, y]);
  assert.deepEqual(game.entries[x].tray, []);
  assert.equal(game.result, undefined);
  duel(engine, game, x);
  assert.deepEqual(game.duel, [x, z], "the winner stays, meets the waiting seat and leads the first round");
  assert.equal(seatOf(game, x).streak, 1);
  duel(engine, game, z);
  assert.deepEqual(game.duel, [z, y]);
  assert.deepEqual([x, y, z].map(id => seatOf(game, id).streak), [0, 0, 1]);
  duel(engine, game, y);
  assert.deepEqual(game.duel, [y, x]);
  duel(engine, game, x);
  assert.equal(seatOf(game, x).points, 2);
  assert.equal(game.result, undefined, "two wins that are not consecutive do not finish the match");
  assert.deepEqual(game.duel, [x, z]);
  duel(engine, game, x);
  assert.equal(game.phase, "finished");
  const others = game.seats.map(seat => seat.id).filter(id => id !== x);
  assert.deepEqual(game.result.ranking, [x, ...others]);
  assert.deepEqual(game.result.scores, { [x]: 1, [others[0]]: 0, [others[1]]: 0 });
  assert.equal(game.result.pieces, undefined);
  assert.equal(engine.view(game, "ghost", 0).title, "그라데이션 결과");
});

test("gradation with two seats repeats the same pairing until one side wins twice in a row", () => {
  const { engine, game } = start("gradation", 2);
  const [x, y] = game.duel;
  duel(engine, game, x);
  assert.deepEqual(game.duel, [x, y]);
  duel(engine, game, y);
  assert.deepEqual(game.duel, [y, x]);
  assert.equal(game.result, undefined);
  duel(engine, game, y);
  assert.deepEqual(game.result.ranking, [y, x]);
});

test("gradation treats a duelist who leaves as the loser of that duel and ranks leavers last", () => {
  const { engine, game } = start("gradation", 3);
  const [x, y] = game.duel;
  const z = game.queue[0];
  engine.leave(game, y, 5);
  assert.deepEqual(game.duel, [x, z]);
  assert.equal(seatOf(game, x).streak, 1);
  assert.equal(engine.act(game, y, { type: "add", value: 1 }, 6), false);
  assert.ok(engine.view(game, y, 6).title);
  engine.leave(game, z, 7);
  assert.deepEqual(game.result.ranking, [x, z, y]);
  assert.deepEqual(game.result.scores, { [x]: 1, [z]: 0, [y]: 0 });
});

test("gradation bots fill legal trays and finish at two and three seats on a fake clock", () => {
  for (const [count, seed, level] of [[2, 5, "easy"], [2, 6, "normal"], [3, 7, "normal"], [3, 8, "hard"]]) {
    const { engine, game } = start("gradation", count, { players: people.slice(0, count).map(player => ({ ...player, bot: true })), seed, botDifficulty: level });
    engine.advance(game, 30000);
    assert.equal(game.phase, "play-cup");
    for (const id of game.duel) assert.ok(legalTray(game.entries[id].tray), `${level} tray ${game.entries[id].tray}`);
    const done = botTable("gradation", count, seed, level);
    assert.equal(seatOf(done, done.result.ranking[0]).streak, 2);
  }
});

const seal = (engine, game, id, value) => engine.act(game, id, { type: "lock", value }, 1);
const sealable = value => {
  const { engine, game } = start("equation-code", 2);
  return seal(engine, game, "a", value);
};

test("equation traffic lights accept exactly the answers the rule card allows", () => {
  const { engine, game } = start("equation-code", 2);
  assert.equal(game.phase, "seal");
  assert.equal(game.dueAt, 5 * minute);
  assert.equal(game.length, 9);
  assert.equal(engine.view(game, "a", 0).groups[0].controls.length, 16);
  for (const value of ["2^2=4=2+2", "91×9^0=91", "2^3^2=512", "47=2^5+15", "0×12345=0", "7÷2×10=35", "3^98=9^49", "1-2=3-4+0", "９－８＝７－６＝１"]) {
    assert.equal(sealable(value), true, value);
  }
  for (const [value, reason] of [
    ["12+34=46", /정확히 채워/], ["12+34+5=5a", /정확히 채워/], ["123456789", /등호가 하나 이상 있어야/], ["91^1×0=91", /성립하지/],
    ["12+3×4=25", /성립하지/], ["10+-2+1=9", /맨 앞이나 맨 뒤/], ["-1+12=011", /맨 앞이나 맨 뒤/], ["1+02+3=06", /두 자리 이상/],
    ["12÷0+1=13", /계산할 수 없는/], ["0^0+10=11", /계산할 수 없는/],
  ]) {
    assert.equal(seal(engine, game, "a", value), false, value);
    assert.match(engine.view(game, "a", 1).help, reason, value);
    assert.doesNotMatch(engine.view(game, "b", 1).help, reason);
  }
  assert.equal(seal(engine, game, "a", "47=2^5+15"), true);
  assert.equal(seal(engine, game, "a", "12+3×4=24"), false, "one answer per seat");
  assert.equal(game.phase, "seal");
  for (const viewer of ["b", "ghost"]) assert.equal(JSON.stringify(engine.view(game, viewer, 1)).includes("47"), false);
  assert.equal(seal(engine, game, "b", "91×9^0=91"), true);
  assert.equal(game.phase, "signals", "sealing ends as soon as both answers are in");
  assert.equal(game.dueAt, 1 + 5 * minute);
});

test("equation traffic lights colour free-form rows the way the final's rows were coloured", () => {
  const { engine, game } = start("equation-code", 2);
  seal(engine, game, "a", "47=2^5+15");
  seal(engine, game, "b", "91×9^0=91");
  const colour = { 초: "mint", 노: "amber", 빨: "red" };
  const rows = [
    ["34=5×6+78", "빨빨노빨노빨빨빨빨", "0×+−÷12^3", "빨빨노빨빨노노노빨"],
    ["9^21÷−=20", "초노빨노빨빨초빨노", "4^5+78+96", "초노노빨노빨초빨빨"],
    ["9^1×10=91", "초노노노빨초초초초", "11^2=5+77", "노빨노초노초초노빨"],
  ];
  for (const [index, [fromA, marksA, fromB, marksB]] of rows.entries()) {
    assert.equal(seal(engine, game, "a", fromA), true, "a row needs no equals sign and may put symbols side by side");
    assert.equal(game.history.length, index * 2, "nothing is coloured before both rows are in");
    assert.equal(JSON.stringify(engine.view(game, "b", 1)).includes(fromA[0] + fromA[1] + fromA[2]), false);
    assert.equal(seal(engine, game, "b", fromB), true);
    const [a, b] = game.history.slice(-2);
    assert.deepEqual(a.marks, [...marksA].map(mark => colour[mark]), fromA);
    assert.deepEqual(b.marks, [...marksB].map(mark => colour[mark]), fromB);
  }
  assert.equal(seal(engine, game, "a", "12345678"), false, "a row fills all nine cells");
  assert.equal(seal(engine, game, "a", "91^1×0=91"), true);
  assert.equal(seal(engine, game, "b", "47=2^5+15"), true);
  assert.deepEqual(game.history.at(-2).marks, [..."초초노빨노초초초초"].map(mark => colour[mark]));
  assert.deepEqual(game.result.ranking, ["b", "a"]);
  assert.deepEqual(game.result.scores, { b: 1, a: 0 });
  const end = engine.view(game, "ghost", 2);
  assert.equal(end.boards.filter(board => board.label.endsWith("정답 수식")).length, 2);
  assert.equal(boardOf(end, "다람쥐의 제시 수식").cells.length, 36);
});

test("equation traffic lights follow the two worked examples for repeated symbols", () => {
  const { engine, game } = start("equation-code", 2);
  seal(engine, game, "a", "2+2+39=43");
  seal(engine, game, "b", "13×21=273");
  seal(engine, game, "a", "2+239=241");
  seal(engine, game, "b", "3+2×22=47");
  assert.deepEqual(game.history[0].marks, ["amber", "red", "red", "amber", "red", "mint", "mint", "red", "amber"]);
  assert.deepEqual(game.history[1].marks, ["amber", "mint", "mint", "red", "amber", "red", "mint", "mint", "red"]);
});

test("equation traffic lights skip the colours of a late row and replay a simultaneous finish", () => {
  const { engine, game } = start("equation-code", 2);
  seal(engine, game, "a", "12+3×4=24");
  seal(engine, game, "b", "10+9×2=28");
  assert.equal(seal(engine, game, "a", "20+4×2=28"), true);
  expire(engine, game);
  assert.equal(game.round, 2);
  assert.equal(game.history.find(line => line.id === "b").marks, undefined);
  assert.equal(boardOf(engine.view(game, "a", 0), "문어의 제시 수식").cells[0].detail, "미제출");
  assert.equal(seal(engine, game, "a", "10+9×2=28"), true);
  assert.equal(seal(engine, game, "b", "12+3×4=24"), true);
  assert.equal(game.phase, "rematch");
  assert.equal(game.result, undefined);
  expire(engine, game);
  assert.equal(game.phase, "seal");
  assert.deepEqual([game.hidden, game.history], [{}, []]);
  // An absent seat gets a legal answer sealed for it so the final can go on.
  expire(engine, game);
  assert.equal(game.phase, "signals");
  for (const id of ["a", "b"]) assert.equal(sealable(game.hidden[id]), true);
  engine.leave(game, "a", 9);
  assert.deepEqual(game.result.ranking, ["b", "a"]);
});

test("the colours left, the showdown, the prior signals and my own equation stay on the table only while a decision rests on them", () => {
  const cups = start("gradation", 3);
  const [lead, rival] = cups.game.duel;
  arrange(cups.engine, cups.game, lead, strong);
  arrange(cups.engine, cups.game, rival, weak);
  const kept = (engine, game, viewer, label) => boardOf(engine.view(game, viewer, 2), label)?.keep === true;
  assert.equal(kept(cups.engine, cups.game, lead, "남은 컵 색"), true);
  assert.equal(kept(cups.engine, cups.game, lead, "공개 대결 받침"), true);
  assert.equal(kept(cups.engine, cups.game, rival, "남은 컵 색"), false, "the seat waiting for the lead has no choice to make");
  assert.equal(kept(cups.engine, cups.game, "ghost", "남은 컵 색"), false);
  cups.engine.act(cups.game, lead, { type: "cup", index: 0 }, 2);
  assert.equal(kept(cups.engine, cups.game, rival, "공개 대결 받침"), true);
  cups.engine.act(cups.game, rival, { type: "cup", index: 0 }, 2);
  assert.equal(cups.game.phase, "reveal-cups");
  for (const viewer of [lead, rival, "ghost"]) assert.equal(kept(cups.engine, cups.game, viewer, "공개 대결 받침"), true, "the showdown is the outcome of the round");
  assert.equal(kept(cups.engine, cups.game, lead, "남은 컵 색"), false);

  const { engine, game } = start("equation-code", 2);
  assert.equal(kept(engine, game, "a", "내 조립 슬롯"), true);
  seal(engine, game, "a", "12+3×4=24");
  seal(engine, game, "b", "10+9×2=28");
  assert.equal(game.phase, "signals");
  assert.equal(seal(engine, game, "a", "20+4×2=28"), true);
  expire(engine, game);
  assert.equal(game.phase, "signals");
  const view = viewer => engine.view(game, viewer, 3);
  assert.deepEqual(["a", "b"].map(viewer => [kept(engine, game, viewer, "내 봉인 수식"), kept(engine, game, viewer, "내 조립 슬롯"),
    kept(engine, game, viewer, "다람쥐의 제시 수식"), kept(engine, game, viewer, "문어의 제시 수식")]).flat(), [true, true, true, true, true, true, true, true]);
  assert.equal(boardOf(view("ghost"), "내 봉인 수식"), undefined, "a watcher never sees a sealed equation");
  assert.equal(boardOf(view("ghost"), "다람쥐의 제시 수식").keep, undefined);
  assert.equal(JSON.stringify(view("ghost")).includes("12+3×4=24"), false);
});

test("equation bots seal legal answers and crack powers and double equals signs", () => {
  for (const [level, secret, seed] of [["hard", "2^2=4=2+2", 3], ["normal", "47=2^5+15", 4], ["easy", "12+3×4=24", 5]]) {
    const { engine, game } = start("equation-code", 2, { players: [people[0], { ...people[1], bot: true }], seed, botDifficulty: level });
    assert.equal(seal(engine, game, "a", secret), true);
    engine.advance(game, 60000);
    assert.equal(game.phase, "signals");
    assert.equal(sealable(game.hidden.b), true, game.hidden.b);
    for (let turn = 0; turn < 40 && !game.result; turn += 1) expire(engine, game);
    assert.deepEqual(game.result?.ranking, ["b", "a"], `${level} bot should find ${secret}`);
    const rows = game.history.filter(line => line.id === "b").map(line => line.guess);
    if (level === "hard") assert.equal(new Set(rows[0] + rows[1]).size, 16, "the hard bot opens by testing every symbol");
  }
  botTable("equation-code", 2, 21, "easy");
  botTable("equation-code", 2, 22, "hard");
});

function wordTable(count, options) {
  const { engine, game } = start("word-compass", count, options);
  assert.equal(game.dueAt, 45000);
  game.seats.forEach((seat, index) => assert.equal(engine.act(game, seat.id, { type: "envelope", index }, 1), true));
  return { engine, game };
}

const pickWords = (engine, game) => {
  for (const seat of game.seats.filter(seat => !seat.left)) {
    assert.equal(engine.act(game, seat.id, { type: "choose", value: engine.view(game, seat.id, 2).groups[0].controls[0].label }, 2), true);
  }
};

test("hidden word shows similarity on the broadcast scale: half steps, 95 only for the closest nouns", () => {
  const { engine, game } = wordTable(2);
  const similarity = engine.similarity;
  for (const words of game.envelopes.slice(0, 2)) for (const secret of words) {
    const near = game.envelopes.flat().filter(word => word !== secret).map(word => similarity(secret, word));
    assert.ok(near.every(score => Number.isInteger(score * 2) && score >= 0 && score < 100), secret);
    assert.equal(similarity(secret, secret), 100);
  }
  assert.equal(similarity("구름", "힣힣힣휅"), undefined);
  assert.ok(similarity("구름", "먹구름") >= 95);
  assert.ok(similarity("구름", "날씨") < 95 && similarity("구름", "날씨") > 70);
  assert.ok(similarity("두부", "자동차") < 15);
  assert.ok(similarity("기차", "열차") > similarity("기차", "여행") && similarity("기차", "여행") > similarity("기차", "돌"));
});

test("hidden word gives a private similarity terminal during the 30-minute preparation only", () => {
  const { engine, game } = wordTable(3);
  const [a, b] = game.seats;
  assert.equal(game.phase, "choose");
  assert.equal(game.dueAt, 1 + 30 * minute);
  const first = engine.view(game, a.id, 2);
  assert.equal(first.groups[0].controls.length, 5);
  assert.equal(first.entry.action.type, "probe");
  assert.equal(engine.act(game, a.id, { ...first.entry.action, value: "바다" }, 2), true);
  assert.equal(engine.act(game, a.id, { type: "probe", value: "힣힣힣휅" }, 2), true);
  assert.equal(engine.act(game, a.id, { type: "probe", value: "sea" }, 2), false);
  const notes = boardOf(engine.view(game, a.id, 2), "내 유사도 확인 기록");
  assert.equal(notes.columns, 6);
  assert.deepEqual(notes.cells.slice(1, 6).map(cell => cell.text), game.envelopes[a.envelope]);
  assert.equal(notes.cells[6].text, "바다");
  assert.deepEqual(notes.cells.slice(7, 12).map(cell => cell.text), game.envelopes[a.envelope].map(word => `${engine.similarity(word, "바다").toFixed(1)}%`));
  assert.equal(notes.cells[12].detail, "유사도 데이터 없음");
  assert.equal(notes.role, "info");
  for (const value of ["하늘", "가나다라마바사아자차카타파하거"]) assert.equal(engine.act(game, a.id, { type: "probe", value }, 2), true);
  const recent = boardOf(engine.view(game, a.id, 2), "최근 확인한 단어");
  assert.deepEqual([recent.style, recent.role, recent.columns], ["word-recent", "table", 5]);
  assert.deepEqual(recent.cells.slice(0, 5).map(cell => cell.text), game.envelopes[a.envelope]);
  // Newest first, three at most: each checked word on its own line, then its five scores (none without data).
  assert.deepEqual(recent.cells.filter(cell => cell.role === "probe").map(cell => cell.text), ["가나다라마바사아자차카타파하거", "하늘", "힣힣힣휅"]);
  const sky = recent.cells.findIndex(cell => cell.text === "하늘");
  assert.deepEqual(recent.cells.slice(sky + 1, sky + 6).map(cell => cell.text), game.envelopes[a.envelope].map(word => `${engine.similarity(word, "하늘").toFixed(1)}%`));
  assert.equal(boardOf(engine.view(game, a.id, 2), "내 유사도 확인 기록").cells.length, 6 * 5, "the whole record keeps every check");
  for (const viewer of [b.id, "ghost"]) {
    const seen = JSON.stringify(engine.view(game, viewer, 2));
    for (const word of ["바다", "하늘", "가나다라마바사아자차카타파하거"]) assert.equal(seen.includes(word), false);
    assert.equal(boardOf(engine.view(game, viewer, 2), "최근 확인한 단어"), undefined);
  }
  assert.equal(engine.act(game, "ghost", { type: "probe", value: "바다" }, 2), false);
  pickWords(engine, game);
  assert.equal(game.phase, "hints", "the preparation ends once every seat has chosen");
  assert.equal(game.dueAt, 2 + 15 * minute);
  assert.equal(engine.act(game, a.id, { type: "probe", value: "하늘" }, 3), false);
  assert.equal(Boolean(boardOf(engine.view(game, a.id, 3), "내 유사도 확인 기록")), game.speaker === a.id, "notes stay with the presenter");
  assert.equal(boardOf(engine.view(game, a.id, 3), "최근 확인한 단어"), undefined, "the table shows the checks only in the preparation");
  expire(engine, game);
  assert.equal(game.phase, "guesses");
  assert.equal(game.dueAt - (2 + 15 * minute + 1), 5 * minute);
});

test("hidden word seats show points, my seat, the seat setting and the seats that have set, never the order still to come", () => {
  const { engine, game } = wordTable(4);
  const seatsOf = id => boardOf(engine.view(game, id, 2), "자리");
  const before = seatsOf(game.seats[0].id);
  assert.deepEqual([before.style, before.role], ["word-players", "table"]);
  assert.deepEqual(before.cells.map(cell => [cell.text, cell.detail, cell.role, cell.caption]),
    game.seats.map((seat, index) => [seat.name, "0점", index ? "seat" : "me", index ? undefined : "나"]));
  pickWords(engine, game);
  const [first, second] = game.order;
  while (game.speaker === first) expire(engine, game);
  assert.equal(game.speaker, second);
  game.seats.find(seat => seat.id === first).points = 3;
  for (const viewer of game.seats) {
    const seats = seatsOf(viewer.id);
    assert.deepEqual(seats.cells.map(cell => cell.text), game.seats.map(seat => seat.name), "seat order, not the drawn order");
    const mark = seat => seat.id === second ? "출제 중" : seat.id === first ? "출제 완료" : undefined;
    assert.deepEqual(seats.cells.map(cell => cell.caption), game.seats.map(seat =>
      seat === viewer ? ["나", mark(seat)].filter(Boolean).join(" · ") : mark(seat)));
    assert.equal(seats.cells.find(cell => cell.role === "me").text, viewer.name);
    assert.equal(seats.cells[game.seats.findIndex(seat => seat.id === first)].detail, "3점");
  }
});

test("hidden word ranks by points with seat order on ties, gives first place four pieces and repeats the drawn order", () => {
  const { engine, game } = wordTable(3);
  pickWords(engine, game);
  const order = [...game.order];
  const speakers = [];
  let scored = false;
  while (!game.result) {
    if (game.phase === "hints" && game.stage === 1 && !game.hints.length) speakers.push(`${game.round}${game.speaker}`);
    if (game.phase === "choose") assert.equal(game.dueAt - game.botStart, 45000, "the second word has the short site window");
    if (game.phase === "guesses" && game.round === 2 && game.stage === 2 && !scored && game.speaker !== "c") {
      const outside = engine.view(game, "ghost", game.dueAt - 5);
      // A compound clue can contain the secret without exposing it as a standalone value.
      assert.equal(JSON.stringify(outside).includes(JSON.stringify(game.secret)), false);
      assert.equal(boardOf(outside, "내 비밀 단어"), undefined);
      scored = engine.act(game, "c", { type: "guess", value: game.secret }, game.dueAt - 5);
      assert.equal(engine.act(game, "c", { type: "use-piece" }, game.dueAt - 5), false, "no pieces without the room hook");
    }
    expire(engine, game);
  }
  assert.deepEqual(speakers, [...order.map(id => `1${id}`), ...order.map(id => `2${id}`)]);
  // Unanswered stages pay the presenter 1+2+3, doubled in round two; c's doubled hit ended one rival's turn after stage one.
  assert.deepEqual(game.seats.map(seat => seat.points).sort((x, y) => x - y), [8, 18, 20]);
  assert.equal(seatOf(game, "c").points, 20);
  const ranking = game.result.ranking;
  assert.equal(ranking[0], "c");
  assert.deepEqual(game.result.pieces, { c: 4 });
  assert.deepEqual(ranking.map(id => game.result.scores[id]), [1, 10 / 12, 0]);

  const tied = wordTable(4);
  pickWords(tied.engine, tied.game);
  tied.engine.leave(tied.game, "b", 3);
  while (!tied.game.result) expire(tied.engine, tied.game);
  assert.deepEqual(tied.game.result.ranking, ["a", "c", "d", "b"], "equal points keep seat order and the leaver is last");
  assert.deepEqual(tied.game.result.pieces, { a: 4 });
  assert.deepEqual(tied.game.result.scores, { a: 1, c: 1, d: 1, b: 0 });
});

test("hidden word bots play both rounds at the smallest and the largest table", () => {
  for (const [count, seed, level] of [[2, 31, "easy"], [6, 32, "normal"], [6, 33, "hard"]]) {
    const game = botTable("word-compass", count, seed, level);
    assert.equal(game.round, 2);
    assert.deepEqual(game.result.pieces, { [game.result.ranking[0]]: 4 });
    const points = game.result.ranking.map(id => seatOf(game, id).points);
    assert.deepEqual(points, [...points].sort((x, y) => y - x));
  }
});

// The client sends a control's action on click, or a held drag payload merged with the drop payload of the target.
const press = (engine, game, id, model, now = 1) => engine.act(game, id, model.action, now);
const carry = (engine, game, id, from, to, now = 1) => engine.act(game, id, { ...from.drag, ...to.drop }, now);
const type = (engine, game, id, entry, value, now = 1) => engine.act(game, id, { ...entry.action, [entry.field]: value }, now);
const button = (view, label) => view.groups.flatMap(group => group.controls).find(control => control.label.startsWith(label));

test("every seat action of the three games is reachable from what the view offers", () => {
  const cups = start("gradation", 2);
  const [lead, rival] = cups.game.duel;
  for (const id of [lead, rival]) {
    for (const value of [9, 0, 3, 0, 6, 5, 7, 4]) {
      const view = cups.engine.view(cups.game, id, 1);
      const tray = boardOf(view, "내 가림막");
      if (value === 4) assert.equal(press(cups.engine, cups.game, id, tray.cells.find(cell => cell.text === 7)), true, "a filled tube gives its cube back");
      const next = cups.engine.view(cups.game, id, 1);
      assert.equal(carry(cups.engine, cups.game, id, button(next, String(value)), boardOf(next, "내 가림막").cells[6]), true);
    }
    assert.deepEqual(cups.game.entries[id].tray, [0, 0, 3, 4, 5, 6, 9]);
    assert.equal(press(cups.engine, cups.game, id, button(cups.engine.view(cups.game, id, 1), "오른쪽 끝")), true);
    const view = cups.engine.view(cups.game, id, 1);
    assert.equal(carry(cups.engine, cups.game, id, button(view, "9"), boardOf(view, "내 가림막").cells[0]), true);
    assert.equal(press(cups.engine, cups.game, id, button(cups.engine.view(cups.game, id, 1), "가림막 닫기")), true);
  }
  for (const id of [lead, rival]) {
    const view = cups.engine.view(cups.game, id, 2);
    const cup = boardOf(view, "내 가림막").cells[3];
    assert.equal(carry(cups.engine, cups.game, id, cup, boardOf(view, "공개 대결 받침").cells.at(-1), 2), true);
  }
  assert.equal(cups.game.phase, "reveal-cups");
  assert.equal(cups.game.samples[0].winner, null);

  const code = start("equation-code", 2);
  for (const [id, text] of [["a", "12+3*4=24"], ["b", "2^2=4=2+2"]]) {
    for (const token of `9${text}`) {
      const tile = code.engine.view(code.game, id, 1).groups[0].controls.find(control => control.action.token === token);
      const room = code.game.drafts[id].length < 9;
      assert.equal(press(code.engine, code.game, id, tile), room, "the tenth tile does not fit");
    }
    assert.equal(press(code.engine, code.game, id, button(code.engine.view(code.game, id, 1), "수식 봉인")), false, "912+3×4=2 is not an equation");
    assert.equal(press(code.engine, code.game, id, boardOf(code.engine.view(code.game, id, 1), "내 조립 슬롯").cells[0]), true);
    assert.equal(press(code.engine, code.game, id, code.engine.view(code.game, id, 1).groups[0].controls.find(control => control.action.token === text[8])), true);
    assert.equal(press(code.engine, code.game, id, button(code.engine.view(code.game, id, 1), "수식 봉인")), true);
  }
  assert.equal(code.game.phase, "signals");
  assert.deepEqual(code.game.hidden, { a: "12+3*4=24", b: "2^2=4=2+2" });
  assert.equal(type(code.engine, code.game, "a", code.engine.view(code.game, "a", 2).entry, "0×+−÷12^3", 2), true);
  assert.equal(type(code.engine, code.game, "b", code.engine.view(code.game, "b", 2).entry, "12+3×4=24", 2), true);
  assert.deepEqual(code.game.result.ranking, ["b", "a"]);

  const balances = new Map(people.slice(0, 3).map(seat => [seat.id, 1]));
  const words = start("word-compass", 3, { pieces: { available: id => balances.get(id), spend: id => balances.set(id, balances.get(id) - 1) } });
  for (const seat of words.game.seats) assert.equal(press(words.engine, words.game, seat.id, words.engine.view(words.game, seat.id, 1).groups[0].controls[0]), true);
  for (const seat of words.game.seats) {
    const view = words.engine.view(words.game, seat.id, 2);
    assert.equal(type(words.engine, words.game, seat.id, view.entry, "바다", 2), true);
    assert.equal(press(words.engine, words.game, seat.id, view.groups[0].controls[4], 2), true);
  }
  const presenter = words.game.speaker;
  const [first, second] = words.game.seats.map(seat => seat.id).filter(id => id !== presenter);
  const strongHint = words.game.envelopes.flat().concat(["하늘", "바다", "음식", "악기", "학교", "과일"])
    .find(word => words.engine.similarity(words.game.secret, word) < 95);
  assert.equal(type(words.engine, words.game, presenter, words.engine.view(words.game, presenter, 3).entry, strongHint, 3), true);
  assert.equal(words.engine.view(words.game, first, 3).entry, undefined, "guessers wait during the hints");
  words.engine.advance(words.game, words.game.dueAt);
  assert.equal(words.game.hints.at(-1).automatic, true);
  const at = words.game.dueAt - 10;
  assert.equal(press(words.engine, words.game, first, button(words.engine.view(words.game, first, at), "피스 1개로"), at), true);
  assert.equal(type(words.engine, words.game, first, words.engine.view(words.game, first, at).entry, "나무", at), true);
  assert.equal(type(words.engine, words.game, first, words.engine.view(words.game, first, at).entry, words.game.secret, at), true);
  assert.equal(type(words.engine, words.game, second, words.engine.view(words.game, second, at).entry, "사람", at), true);
  assert.equal(words.game.phase, "scored");
  assert.equal(balances.get(first), 0);
  assert.equal(seatOf(words.game, first).points, 1);
  assert.equal(seatOf(words.game, presenter).points, 0);
});
