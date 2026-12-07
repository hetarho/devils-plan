import assert from "node:assert/strict";
import test from "node:test";
import { cardMatches } from "./private-cards.mjs";
import { infoMatches } from "./private-info.mjs";
import { towerMatch } from "./workbench-tower.mjs";

const code = cardMatches["secret-code"];
const poker = cardMatches["memory-hands"];
const banks = infoMatches["coin-trace"];
const people = (count, bot = false) => ["a", "b", "c", "d"].slice(0, count).map(id => ({ id, name: `참가자 ${id}`, bot }));
const start = (engine, count, options = {}) => engine.create({
  players: people(count, options.bot), seed: 91, now: 0, difficulty: "normal", botDifficulty: "normal", rounds: 3, ...options,
});
const board = (view, label) => view.boards.find(entry => entry.label.startsWith(label));
const strict = result => assert.equal(new Set(result.ranking).size, result.ranking.length);

function botRun(engine, count, options = {}) {
  const game = start(engine, count, { bot: true, ...options });
  let now = 0;
  for (let tick = 0; tick < 40000 && !game.result; tick += 1) {
    now += 1000;
    engine.advance(game, now);
    const watcher = engine.view(game, "watcher", now);
    assert.equal(watcher.entry, undefined);
    assert.equal((watcher.groups ?? []).length, 0);
    assert.equal(engine.act(game, "watcher", { type: "buzz" }, now), false);
  }
  assert.ok(game.result, `${count} bots finish`);
  assert.deepEqual([...game.result.ranking].sort(), people(count).map(seat => seat.id));
  strict(game.result);
  const scores = game.result.ranking.map(id => game.result.scores[id]);
  assert.ok(scores.every((score, index) => score >= 0 && score <= 1 && (!index || score <= scores[index - 1])));
  return game;
}

// Secret Code

const sayCode = (game, id, value, now = 1000) => {
  assert.equal(code.act(game, id, { type: "buzz" }, now), true);
  const { entry } = code.view(game, id, now);
  assert.equal(entry.maxLength, 4);
  return code.act(game, id, { ...entry.action, [entry.field]: value }, now + 1);
};
const wrongCode = game => game.layout.solution === "ABCD" ? "ABCE" : "ABCD";

test("Secret Code shows 26 lettered cards and one four-letter code at every difficulty", () => {
  for (const difficulty of ["easy", "normal", "hard"]) for (const seed of [3, 4, 5]) {
    const game = start(code, 4, { difficulty, seed });
    const { deck, rules, solution } = game.layout;
    assert.equal(deck.length, 26);
    assert.equal(deck.map(card => card.id).sort().join(""), "ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    assert.ok(deck.every(card => Number.isInteger(card.number) && Number.isInteger(card.form) && Number.isInteger(card.color)));
    assert.match(solution, /^[A-Z]{4}$/);
    assert.equal([...solution].sort().join(""), solution);
    const ordered = [...deck].sort((a, b) => a.number - b.number);
    const fits = [];
    for (let a = 0; a < 23; a += 1) for (let b = a + 1; b < 24; b += 1) for (let c = b + 1; c < 25; c += 1) for (let d = c + 1; d < 26; d += 1) {
      const cards = [ordered[a], ordered[b], ordered[c], ordered[d]];
      if (rules.every(rule => rule.evaluate(cards) === rule.value)) fits.push(cards.map(card => card.id).sort().join(""));
    }
    assert.deepEqual(fits, [solution]);
    assert.equal(board(code.view(game, "a", 0), "단서 카드").cells.length, rules.length);
    assert.equal(board(code.view(game, "a", 0), "공개 카드").cells.length, 26);
  }
});

test("the dealt clues, the shared cards and the live ranking are kept on the table while a decision rests on them", () => {
  const game = start(code, 4);
  assert.equal(board(code.view(game, "a", 0), "단서 카드").keep, true);
  assert.equal(board(code.view(game, "watcher", 0), "단서 카드").keep, undefined);
  const duel = start(poker, 4, { ladderMode: "pick" });
  assert.equal(duel.phase, "pick");
  assert.equal(board(poker.view(duel, duel.challenger, 0), "순위 사다리").keep, true);
  poker.act(duel, duel.challenger, { type: "name", target: duel.options[0] }, 1000);
  assert.equal(duel.phase, "observe");
  assert.equal(board(poker.view(duel, duel.challenger, 0), "공유 카드"), undefined);
  duel.dueAt = 0;
  poker.advance(duel, 2000);
  assert.equal(duel.phase, "mark");
  assert.deepEqual(["공유 카드", "순위 사다리"].map(label => board(poker.view(duel, duel.challenger, 0), label).keep), [true, undefined]);
});

test("Secret Code locks a wrong answer out of that problem only and keeps the round open until somebody is right", () => {
  const game = start(code, 4);
  assert.equal(sayCode(game, "a", wrongCode(game)), true);
  assert.equal(game.phase, "deduce");
  assert.equal(code.act(game, "a", { type: "buzz" }, 2000), false);
  assert.equal(code.view(game, "a", 2000).groups.length, 0);
  assert.equal(code.act(game, "b", { type: "buzz" }, 2000), true);
  assert.equal(code.act(game, "c", { type: "buzz" }, 2001), false);
  assert.equal(game.dueAt, 12000);
  code.advance(game, 12000);
  assert.equal(game.waiting.has("b"), true, "silence for ten seconds is a wrong answer");
  for (const id of ["c", "d"]) assert.equal(sayCode(game, id, wrongCode(game), 13000), true);
  assert.equal(game.phase, "pause");
  const first = game.layout;
  code.advance(game, game.dueAt);
  assert.notEqual(game.layout, first);
  assert.equal(game.round, 1, "a new problem, not a new round");
  assert.equal(game.result, undefined);
  assert.equal(game.waiting.size, 0);
  assert.equal(code.act(game, "a", { type: "buzz" }, game.dueAt - 1), true);
});

test("Secret Code plays three rounds, each ended by one survivor, and the last unsolved player ranks last", () => {
  const game = start(code, 4);
  for (const [index, id] of ["c", "a", "d"].entries()) {
    assert.equal(game.round, index + 1);
    assert.equal(sayCode(game, id, game.layout.solution.toLowerCase(), 5000 * index + 100), true);
    assert.equal(game.seats.find(seat => seat.id === id).solved, true);
    assert.equal(game.phase, "pause");
    assert.equal(code.act(game, id, { type: "buzz" }, game.dueAt), false);
    code.advance(game, game.dueAt);
  }
  assert.deepEqual(game.result.ranking, ["c", "a", "d", "b"]);
  assert.equal(game.result.scores.b, 0);
  assert.ok(game.result.scores.c > game.result.scores.a && game.result.scores.a > game.result.scores.d && game.result.scores.d > 0);
});

test("Secret Code accepts the registered cards only in alphabetical order, replaces a stale problem, and scales to fewer players", () => {
  const game = start(code, 3);
  const letters = [...game.layout.solution];
  for (const [index, card] of [...letters].reverse().entries()) assert.equal(code.act(game, "a", { type: "place", index, card }, 10), true);
  assert.equal(code.act(game, "a", { type: "buzz" }, 20), true);
  assert.equal(code.act(game, "a", { type: "lock" }, 30), true);
  assert.equal(game.activity.correct, false);
  for (const id of ["b", "c"]) {
    const skip = code.view(game, id, 40).groups[0].controls.find(control => control.action?.type === "skip");
    assert.equal(code.act(game, id, skip.action, 40), true);
  }
  assert.equal(code.view(game, "a", 40).groups.length, 0, "a locked player has no say in skipping");
  assert.equal(game.phase, "pause", "everyone still allowed to answer asked for another problem");
  code.advance(game, game.dueAt);
  const stale = game.layout;
  code.advance(game, game.dueAt);
  code.advance(game, game.dueAt);
  assert.notEqual(game.layout, stale, "the five-minute site cap swaps the problem");
  assert.equal(game.round, 1);
  assert.equal(sayCode(game, "b", game.layout.solution, game.dueAt - 50000), true);
  code.advance(game, game.dueAt);
  assert.equal(game.round, 2);
  code.leave(game, "a", game.dueAt - 1000);
  assert.deepEqual(game.result.ranking, ["b", "c", "a"], "the player who left ranks below the one still unsolved");
  const solo = start(code, 1);
  assert.equal(sayCode(solo, "a", solo.layout.solution), true);
  code.advance(solo, solo.dueAt);
  assert.deepEqual(solo.result.ranking, ["a"]);
  assert.equal(solo.result.scores.a, 1);
});

test("Secret Code runs to a full ranking with bots only", () => {
  for (const count of [1, 2, 4]) {
    const game = botRun(code, count);
    assert.equal(game.seats.filter(seat => seat.solved).length, Math.max(1, count - 1));
    assert.equal(game.round, Math.max(1, count - 1));
  }
});

// Piggy Bank

const seated = game => game.order.map(id => game.seats.find(seat => seat.id === id));
const put = (game, id, black, white) => {
  for (const [index, amount] of [black, white].entries()) {
    for (let coin = 0; coin < amount; coin += 1) assert.equal(banks.act(game, id, { type: "coin", index, delta: 1 }, 100), true);
  }
};
const hand = (game, from, to, black, white) => {
  put(game, from, black, white);
  const button = seatCells(banks.view(game, from, 100)).find(cell => cell.action?.to === to);
  assert.equal(banks.act(game, from, button.action, 100), true);
};
const answer = (game, id, value) => {
  const { entry } = banks.view(game, id, 200);
  return banks.act(game, id, { ...entry.action, [entry.field]: value }, 200);
};
const seatCells = view => board(view, "테이블").cells.filter(cell => cell.role === "seat");
const notice = (view, role) => view.boards.find(entry => entry.style === "bank-notice").cells.filter(cell => cell.role === role && cell.text);
const truth = game => game.banks.find(bank => bank.id === game.passed).coins[game.color];
const points = game => seated(game).map(seat => seat.points);

test("Piggy Bank deals numbered banks in draw order and puts the spare bank on the lead player's upper slot", () => {
  const leads = new Set();
  for (let seed = 1; seed <= 20; seed += 1) {
    const game = start(banks, 4, { seed });
    leads.add(game.order[0]);
    assert.deepEqual([...game.order].sort(), ["a", "b", "c", "d"]);
    assert.deepEqual(seated(game).map(seat => seat.lower), [1, 2, 3, 4]);
    assert.deepEqual(seated(game).map(seat => seat.upper), [5, null, null, null]);
    assert.equal(game.active, game.order[0]);
    assert.deepEqual(game.banks.map(bank => bank.coins), Array(5).fill([1, 1]));
  }
  assert.ok(leads.size > 1, "the order is drawn");
  assert.equal(start(banks, 2).banks.length, 3);
  assert.equal(start(banks, 3).banks.length, 4);
});

test("Piggy Bank feeds the lower bank, announces the coins once, and lets the passer pick anybody", () => {
  const game = start(banks, 4);
  const [first, second, third] = game.order;
  assert.equal(banks.act(game, second, { type: "coin", index: 0, delta: 1 }, 100), false);
  assert.equal(banks.act(game, first, { type: "pass", to: third }, 100), false, "at least one coin");
  put(game, first, 3, 2);
  assert.equal(banks.act(game, first, { type: "coin", index: 1, delta: 1 }, 100), false, "five coins at most");
  const offer = banks.view(game, first, 100);
  const targets = seatCells(offer).filter(cell => cell.action?.type === "pass");
  assert.deepEqual(targets.map(cell => cell.action.to).sort(), game.order.slice(1).sort());
  assert.ok(targets.every(cell => cell.badge === "건네기" && cell.ariaLabel === `${cell.text}에게 건네기`));
  assert.equal(offer.groups.flatMap(entry => entry.controls).some(control => control.action?.type === "pass"), false, "no separate row of pass buttons");
  assert.equal(banks.act(game, first, { type: "pass", to: third }, 100), true);
  assert.deepEqual(game.banks.find(bank => bank.id === 1).coins, [4, 3]);
  assert.deepEqual(game.banks.find(bank => bank.id === 5).coins, [1, 1]);
  const [lead, , receiver] = seated(game);
  assert.deepEqual([lead.upper, lead.lower], [null, 5]);
  assert.deepEqual([receiver.upper, receiver.lower], [1, 3]);
  assert.equal(game.phase, "claim");
  assert.equal(game.dueAt, 20100);
  for (const viewer of [...game.order, "watcher"]) {
    const view = banks.view(game, viewer, 150);
    assert.deepEqual(notice(view, "said").map(cell => cell.text), ["검정 3 · 흰색 2"]);
    assert.equal(/검정 4|흰색 3개/.test(JSON.stringify(view)), false, "totals stay inside the bank");
  }
  assert.equal(answer(game, third, 4), true);
  assert.equal(game.dueAt, 10200);
  for (const id of game.order.filter(seat => seat !== third)) {
    const [doubt, trust] = banks.view(game, id, 300).groups[0].controls;
    assert.deepEqual([doubt.action.type, trust.action.type], ["challenge", "trust"]);
    assert.equal(banks.act(game, id, trust.action, 300), true);
  }
  assert.equal(game.phase, "deposit", "the doubt window closes once everybody declined");
  assert.equal(game.active, third);
  hand(game, third, second, 0, 1);
  assert.deepEqual(game.banks.find(bank => bank.id === 3).coins, [1, 2], "the receiver feeds the bank already on the lower slot");
  assert.deepEqual([receiver.upper, receiver.lower], [null, 1]);
  assert.equal(notice(banks.view(game, first, 400), "said").length, 1, "no running history");
  assert.equal(game.color, 1, "black, then white");
  assert.match(banks.view(game, second, 400).entry.label, /흰색/);
});

test("Piggy Bank shows a pass to the whole table for five seconds of server time and only the latest one", () => {
  const game = start(banks, 4);
  const [first, second, third, fourth] = game.order;
  assert.equal(seatCells(banks.view(game, first, 50)).some(cell => cell.action), false, "no seat is a button before a coin is in");
  put(game, first, 1, 0);
  assert.equal(seatCells(banks.view(game, second, 50)).some(cell => cell.action), false, "nor outside my turn");
  assert.equal(seatCells(banks.view(game, first, 50)).find(cell => cell.action?.to === first), undefined, "my own seat is no target");
  assert.equal(banks.act(game, first, { type: "pass", to: third }, 1000), true);
  for (const viewer of [first, third, fourth, "watcher"]) {
    assert.deepEqual(notice(banks.view(game, viewer, 5999), "said").map(cell => cell.text), ["검정 1 · 흰색 0"]);
    assert.deepEqual(notice(banks.view(game, viewer, 6000), "said"), [], "gone at the deadline");
    assert.equal(/검정 1 · 흰색 0/.test(JSON.stringify(banks.view(game, viewer, 6000))), false, "nowhere else either");
  }
  assert.equal(banks.view(game, first, 3000).boards.filter(entry => entry.keep).length, 2, "the table and the notice row are kept");
  assert.equal(game.dueAt, 21000, "the answer timer is independent of the notice");
  assert.equal(banks.act(game, third, { type: "claim", value: 2 }, 2000), true);
  assert.equal(game.dueAt, 12000, "the doubt window is independent of the notice");
  const doubt = banks.view(game, fourth, 3000);
  assert.deepEqual(notice(doubt, "answer").map(cell => [cell.text, cell.detail]), [["검정 2개", `${seated(game)[2].name} · 1번`]]);
  for (const id of [first, second, fourth]) banks.act(game, id, { type: "trust" }, 3000);
  hand(game, third, second, 0, 2);
  assert.deepEqual(notice(banks.view(game, fourth, 100), "said").map(cell => cell.text), ["검정 0 · 흰색 2"], "a newer pass replaces it");
  assert.equal(banks.act(game, first, { type: "vote" }, 150), true);
  assert.equal(banks.act(game, third, { type: "vote" }, 150), true);
  assert.equal(banks.act(game, fourth, { type: "vote" }, 150), true);
  assert.equal(game.phase, "reset");
  assert.deepEqual(notice(banks.view(game, fourth, 160), "said"), [], "starting a reset clears it");
});

test("Piggy Bank shows the reset challenge's question and only the latest answer, for five seconds", () => {
  const game = start(banks, 4);
  const [first, second, third, fourth] = game.order;
  for (const id of [first, third, fourth]) assert.equal(banks.act(game, id, { type: "vote" }, 100), true);
  assert.equal(banks.act(game, second, { type: "dare" }, 200), true);
  const asked = view => board(view, "테이블").cells.filter(cell => cell.role === "asked").map(cell => cell.text);
  for (const viewer of [first, second, "watcher"]) {
    const view = banks.view(game, viewer, 300);
    assert.deepEqual(asked(view), ["1번"]);
    assert.deepEqual(notice(view, "said").map(cell => [cell.text, cell.detail]), [["1번 검정", "질문 1/10"]]);
    assert.deepEqual(notice(view, "answer"), []);
  }
  assert.equal(banks.act(game, second, { type: "count", value: 7 }, 1000), true);
  assert.equal(banks.act(game, second, { type: "count", value: 4 }, 2000), true);
  for (const viewer of [first, second, "watcher"]) {
    const view = banks.view(game, viewer, 6999);
    assert.deepEqual(notice(view, "answer").map(cell => cell.text), ["4개"], "only the latest answer");
    assert.equal(/7개|"7"/.test(JSON.stringify(view)), false, "no answer history");
    assert.equal(/정답|틀림|맞음/.test(JSON.stringify(view)), false, "no correctness during the challenge");
    assert.deepEqual(asked(view), ["2번"]);
    assert.equal(notice(view, "said")[0].detail, "질문 3/10");
    assert.deepEqual(notice(banks.view(game, viewer, 7000), "answer"), [], "expired after five seconds");
  }
  for (let spot = 2; spot < 10; spot += 1) banks.act(game, second, { type: "count", value: 1 }, 3000);
  assert.equal(game.phase, "deposit");
  const after = banks.view(game, first, 3001);
  assert.deepEqual(notice(after, "answer"), [], "the result replaces the answer");
  assert.match(notice(after, "opened")[0].text, /도전 실패 −2/);
});

test("Piggy Bank opens a doubted bank, moves one point each way and restarts from the penalised player with a new number", () => {
  const game = start(banks, 4);
  const [first, second, third, fourth] = game.order;
  hand(game, first, third, 2, 1);
  assert.equal(answer(game, third, truth(game)), true);
  assert.equal(banks.act(game, third, { type: "challenge" }, 300), false);
  assert.equal(banks.act(game, second, { type: "challenge" }, 300), true);
  assert.deepEqual(points(game), [0, -1, 0, 0], "a failed doubt costs only the doubter");
  assert.equal(game.banks.some(bank => bank.id === 1), false, "the opened bank leaves the game");
  assert.deepEqual([seated(game)[1].upper, seated(game)[1].lower], [6, 2]);
  assert.equal(seated(game)[2].upper, null);
  assert.equal(game.active, second);
  assert.match(notice(banks.view(game, "watcher", 300), "opened")[0].text, /1번 · 검정 3 · 흰색 2/);
  assert.equal(notice(banks.view(game, "watcher", 300), "said").length, 0, "opening the bank clears the announcement");
  hand(game, second, fourth, 1, 0);
  assert.equal(game.color, 1);
  assert.equal(answer(game, fourth, truth(game) + 1), true);
  assert.equal(banks.act(game, first, { type: "challenge" }, 300), true);
  assert.equal(banks.act(game, third, { type: "challenge" }, 300), false, "only the first buzzer doubts");
  assert.deepEqual(points(game), [1, -1, 0, -1]);
  assert.deepEqual([seated(game)[3].upper, seated(game)[3].lower], [7, 4]);
  assert.equal(game.active, fourth);
  assert.equal(game.lead, fourth);
  hand(game, fourth, first, 1, 1);
  banks.advance(game, game.dueAt);
  assert.equal(game.claim, null, "no answer within twenty seconds");
  banks.advance(game, game.dueAt);
  assert.equal(game.phase, "deposit", "ten seconds without a buzzer");
  assert.equal(game.active, first);
  assert.deepEqual(points(game), [1, -1, 0, -1]);
});

test("Piggy Bank puts each colour's count and the total against five between the coins and marks a full bank", () => {
  const game = start(banks, 4);
  const [first] = game.order;
  const coins = () => banks.view(game, first, 100).groups.find(entry => entry.style === "bank-coins");
  const read = entry => entry.controls.map(item => [item.label, item.action ? `${item.action.index}${item.action.delta > 0 ? "+" : "-"}` : null, !!item.disabled]);
  put(game, first, 2, 1);
  assert.deepEqual(read(coins()), [["−", "0-", false], ["2", null, false], ["+", "0+", false], ["3/5", null, false],
    ["−", "1-", false], ["1", null, false], ["+", "1+", false]]);
  assert.equal(coins().label, `아래 칸 ${seated(game)[0].lower}번에 넣을 동전`, "the total is among the coins, not in the caption");
  assert.deepEqual(coins().controls.filter(item => !item.action).map(item => item.appearance), ["bank-count", "bank-count", "bank-count"]);
  put(game, first, 1, 1);
  const full = coins().controls;
  assert.deepEqual(read(coins()).map(([label, , disabled]) => [label, disabled]), [["−", false], ["3", false], ["가득", true], ["5/5", false],
    ["−", false], ["2", false], ["가득", true]]);
  assert.match(full[2].ariaLabel, /더 넣을 수 없어요/);
  assert.equal(banks.act(game, first, full[2].action, 100), false, "the server still rejects a sixth coin");
  assert.equal(banks.act(game, first, full[4].action, 100), true, "a coin can still come out");
});

test("Piggy Bank's opening names the outcome and the points a doubt moved", () => {
  let game;
  for (let seed = 1; !game || game.order.join("") !== "abcd"; seed += 1) {
    game = banks.create({ players: [["a", "가나다라마바사아자차카타파하거너더"], ["b", "SuperGamer99"], ["c", "다"], ["d", "라"]].map(([id, name]) => ({ id, name })),
      seed, now: 0, difficulty: "normal", botDifficulty: "normal" });
  }
  hand(game, "a", "b", 1, 0);
  assert.equal(answer(game, "b", truth(game)), true);
  assert.equal(banks.act(game, "c", { type: "challenge" }, 300), true);
  const failed = notice(banks.view(game, "watcher", 300), "opened")[0];
  assert.match(failed.text, /^1번 · 검정 2 · 흰색 1$/);
  assert.equal(failed.detail, "의심 실패 · 다 −1");
  hand(game, "c", "b", 0, 1);
  assert.equal(answer(game, "b", truth(game) + 1), true);
  assert.equal(banks.act(game, "a", { type: "challenge" }, 300), true);
  const success = notice(banks.view(game, "watcher", 300), "opened")[0];
  assert.equal(success.detail, "의심 성공 · SuperG… −1 · 가나다라마바… +1", "long names are cut so the points stay on the line");
  assert.match(success.ariaLabel, /SuperGamer99 −1 · 가나다라마바사아자차카타파하거너더 \+1/);
  assert.deepEqual(["a", "b", "c", "d"].map(id => game.seats.find(seat => seat.id === id).points), [1, -1, -1, 0]);
});

test("Piggy Bank keeps the score that ends the game on the table in every phase and computes nothing against it", () => {
  const game = start(banks, 4);
  const [first, second, third, fourth] = game.order;
  const goal = viewer => board(banks.view(game, viewer, 100), "테이블").cells.filter(cell => cell.role === "goal");
  const line = [{ text: "누군가 5점에 도달하고 단독 최하위가 정해지면 끝", role: "goal" }];
  const seen = new Set();
  const look = () => { seen.add(game.phase); for (const viewer of [...game.order, "watcher"]) assert.deepEqual(goal(viewer), line); };
  look();
  hand(game, first, third, 1, 0);
  look();
  assert.equal(answer(game, third, 2), true);
  look();
  seated(game)[1].points = 4;
  for (const id of [first, second, fourth]) banks.act(game, id, { type: "vote" }, 300);
  look();
  banks.act(game, third, { type: "dare" }, 400);
  look();
  assert.deepEqual([...seen], ["deposit", "claim", "challenge", "reset", "recite"]);
});

test("Piggy Bank follows the broadcast table through nine passes and the first doubt", () => {
  let game;
  for (let seed = 1; !game || game.order.join("") !== "abcd"; seed += 1) game = start(banks, 4, { seed });
  const passes = [["a", "d", 3, 2, 1, [4, 3]], ["d", "b", 1, 3, 4, [2, 4]], ["b", "d", 2, 3, 2, [3, 4]], ["d", "c", 2, 2, 1, [6, 5]],
    ["c", "b", 2, 2, 3, [3, 3]], ["b", "d", 1, 4, 4, [3, 8]], ["d", "b", 3, 1, 2, [6, 5]], ["b", "a", 1, 1, 3, [4, 4]], ["a", "d", 4, 1, 5, [5, 2]]];
  for (const [index, [from, to, black, white, fed, total]] of passes.entries()) {
    assert.equal(game.active, from);
    hand(game, from, to, black, white);
    assert.equal(game.passed, fed, `pass ${index + 1} feeds the bank on the lower slot`);
    assert.deepEqual(game.banks.find(bank => bank.id === fed).coins, total);
    assert.equal(game.color, index % 2);
    if (index === 8) break;
    assert.equal(answer(game, to, truth(game)), true);
    banks.advance(game, game.dueAt);
  }
  assert.equal(answer(game, "d", 4), true);
  assert.equal(banks.act(game, "b", { type: "challenge" }, 300), true);
  assert.deepEqual(["a", "b", "c", "d"].map(id => game.seats.find(seat => seat.id === id).points), [0, 1, 0, -1]);
  assert.equal(game.active, "d");
  assert.equal(game.result, undefined);
});

test("Piggy Bank keeps the same rules at every difficulty", () => {
  for (const difficulty of ["easy", "normal", "hard"]) {
    const game = start(banks, 4, { difficulty, botDifficulty: difficulty });
    assert.equal(game.banks.length, 5);
    assert.equal(banks.view(game, game.active, 0).groups.at(-1).label, "리셋 신청 0/3명");
    hand(game, game.active, game.order[1], 5, 0);
    assert.equal(game.dueAt - 100, 20000);
    assert.equal(answer(game, game.order[1], 6), true);
    assert.equal(game.dueAt - 200, 10000);
    const tower = start(towerMatch, 3, { difficulty, botDifficulty: difficulty });
    assert.equal(tower.dueAt, 300000);
    assert.equal(tower.stacks.flat().length, 8);
  }
});

test("Piggy Bank resets on the third request and first lets the player who did not press dare for +3 or -2", () => {
  for (const [knows, change] of [[true, 3], [false, -2]]) {
    const game = start(banks, 4);
    const [first, second, third, fourth] = game.order;
    hand(game, first, second, 2, 2);
    const reset = banks.view(game, first, 300).groups.at(-1);
    assert.equal(reset.label, "리셋 신청 0/3명");
    assert.equal(banks.act(game, first, reset.controls[0].action, 300), true);
    assert.equal(banks.act(game, first, { type: "vote" }, 300), false, "a request cannot be pressed twice or withdrawn");
    assert.equal(banks.view(game, first, 300).groups.at(-1).controls[0].disabled, true);
    assert.equal(banks.act(game, third, { type: "vote" }, 300), true);
    assert.equal(game.phase, "claim");
    assert.equal(banks.act(game, fourth, { type: "vote" }, 300), true);
    assert.equal(game.phase, "reset");
    assert.equal(banks.act(game, first, { type: "dare" }, 400), false);
    assert.equal(banks.view(game, first, 400).groups.length, 0);
    assert.deepEqual(banks.view(game, second, 400).groups[0].controls.map(control => control.action.type), ["dare", "decline"]);
    assert.equal(banks.act(game, second, { type: "dare" }, 400), true);
    const coins = [...game.banks].sort((a, b) => a.id - b.id).flatMap(bank => bank.coins);
    assert.equal(coins.length, 10);
    for (const [index, value] of coins.entries()) {
      const { entry } = banks.view(game, second, 500);
      assert.match(entry.label, new RegExp(`^${(index >> 1) + 1}번 저금통 · ${index % 2 ? "흰색" : "검정"}`));
      assert.equal(banks.act(game, second, { ...entry.action, value: value + Number(!knows && index === 9) }, 500), true);
    }
    assert.deepEqual(points(game), [0, change, 0, 0]);
    assert.equal(game.phase, "deposit");
    assert.equal(game.votes.size, 0);
    assert.deepEqual(game.banks.map(bank => [bank.id, ...bank.coins]), [[1, 1, 1], [2, 1, 1], [3, 1, 1], [4, 1, 1], [5, 1, 1]]);
    assert.deepEqual(seated(game).map(seat => seat.upper), [5, null, null, null]);
  }
  const quiet = start(banks, 3);
  const [first, second, third] = quiet.order;
  assert.equal(banks.act(quiet, second, { type: "vote" }, 300), true);
  assert.equal(banks.act(quiet, third, { type: "vote" }, 300), true);
  assert.equal(quiet.phase, "reset", "with three players two requests fix the reset");
  assert.equal(banks.act(quiet, first, { type: "decline" }, 300), true);
  assert.equal(quiet.phase, "deposit");
  assert.deepEqual(points(quiet), [0, 0, 0]);
});

test("Piggy Bank ends at 5 points only once a single player is last, and pays 3 pieces to first place", () => {
  const game = start(banks, 4);
  const [first, second, third, fourth] = game.order;
  const catchOut = (doubter, liar) => {
    hand(game, game.active, liar === game.active ? doubter : liar, 1, 0);
    const target = game.messenger;
    assert.equal(answer(game, target, truth(game) + 2), true);
    assert.equal(banks.act(game, target === doubter ? liar : doubter, { type: "challenge" }, 300), true);
  };
  seated(game)[0].points = 4;
  catchOut(first, second);
  assert.deepEqual(points(game), [5, -1, 0, 0]);
  assert.ok(game.result, "5 points with one player alone in last place");
  assert.deepEqual(game.result.ranking, [first, ...[third, fourth].sort(), second], "equal scores keep seat order");
  assert.deepEqual(game.result.pieces, { [first]: 3 });
  strict(game.result);

  const tied = start(banks, 4);
  const order = tied.order;
  const seats = seated(tied);
  [seats[0].points, seats[1].points, seats[2].points, seats[3].points] = [4, 4, 1, 0];
  const doubt = (doubter, target) => {
    hand(tied, tied.active, target, 1, 0);
    assert.equal(answer(tied, target, truth(tied) + 2), true);
    assert.equal(banks.act(tied, doubter, { type: "challenge" }, 300), true);
  };
  doubt(order[1], order[2]);
  assert.deepEqual(points(tied), [4, 5, 0, 0]);
  assert.equal(tied.result, undefined, "two players share last place, so play continues");
  assert.equal(tied.active, order[2]);
  doubt(order[0], order[3]);
  assert.deepEqual(points(tied), [5, 5, 0, -1]);
  assert.deepEqual(tied.result.ranking, [...[order[0], order[1]].sort(), order[2], order[3]]);
  assert.deepEqual(tied.result.pieces, { [order[0]]: 1, [order[1]]: 1 });
  assert.equal(tied.result.scores[order[3]], 0);
  assert.equal(tied.result.scores[order[0]], 1);
});

test("Piggy Bank ranks a player who leaves last and keeps watchers out", () => {
  const game = start(banks, 3);
  const [first, second, third] = game.order;
  seated(game)[2].points = 2;
  banks.leave(game, second, 500);
  assert.equal(game.result, undefined);
  assert.equal(game.banks.length, 3);
  assert.equal(banks.act(game, second, { type: "vote" }, 600), false);
  assert.equal(banks.act(game, "watcher", { type: "vote" }, 600), false);
  assert.equal(banks.view(game, "watcher", 600).groups.length, 0);
  banks.leave(game, first, 700);
  assert.deepEqual(game.result.ranking, [third, first, second]);
  assert.equal(game.result.pieces, undefined, "an abandoned table pays no pieces");
});

test("Piggy Bank runs to a full ranking with bots only", () => {
  for (const count of [2, 4]) {
    const game = botRun(banks, count);
    const seats = game.seats.map(seat => seat.points);
    assert.ok(Math.max(...seats) >= 5);
    assert.equal(seats.filter(value => value === Math.min(...seats)).length, 1);
  }
});

// Tower of Equations

const scoreOf = (game, id) => game.players.find(player => player.id === id).score;
const bid = (game, id, limit, now) => {
  assert.equal(towerMatch.act(game, id, { type: "buzz" }, now), true);
  const { entry } = towerMatch.view(game, id, now);
  return towerMatch.act(game, id, { ...entry.action, [entry.field]: limit }, now + 1);
};
const build = (game, id, route, now) => {
  for (const move of route) assert.equal(towerMatch.act(game, id, { type: "stack", ...move }, now), true);
};
const pass = (game, id, now) => towerMatch.act(game, id, towerMatch.view(game, id, now).groups[0].controls[1].action, now);

test("Tower opens with a 5-minute bid, then gives the others 2 minutes to undercut once, and only the lowest bidder builds", () => {
  const game = start(towerMatch, 3);
  const route = game.aim.route;
  assert.equal(game.dueAt, 300000);
  assert.equal(bid(game, "a", route.length + 2, 60000), true);
  assert.equal(game.dueAt, 60001 + 120000, "the 5 minutes end and a 2-minute window starts");
  assert.equal(towerMatch.act(game, "a", { type: "buzz" }, 61000), false, "the opening bidder cannot bid again");
  assert.equal(towerMatch.act(game, "b", { type: "buzz" }, 62000), true);
  assert.equal(towerMatch.act(game, "b", { type: "limit", limit: route.length + 2 }, 62001), false, "an undercut must be lower");
  assert.equal(towerMatch.act(game, "b", { type: "limit", limit: route.length + 1 }, 62002), true);
  assert.equal(towerMatch.act(game, "b", { type: "buzz" }, 63000), false, "one undercut per player");
  assert.equal(game.phase, "bid");
  assert.equal(bid(game, "c", route.length, 64000), true);
  assert.equal(game.phase, "build");
  assert.equal(game.builder.id, "c");
  assert.equal(game.dueAt, 64001 + 120000);
  assert.equal(towerMatch.act(game, "a", { type: "stack", ...route[0] }, 65000), false);
  build(game, "c", route, 65000);
  assert.deepEqual(["a", "b", "c"].map(id => scoreOf(game, id)), [0, 0, 2], "an undercut is worth 2");
  assert.equal(game.round, 2);
});

test("Tower scores +1 or -1 for the opening bidder, -2 for a failed undercut, and keeps the tower between rounds", () => {
  const game = start(towerMatch, 2);
  const first = game.aim.route;
  assert.equal(bid(game, "a", first.length, 1000), true);
  assert.equal(pass(game, "b", 2000), true);
  assert.equal(game.phase, "build", "the 2 minutes end as soon as everyone else declines");
  build(game, "a", first, 3000);
  assert.equal(scoreOf(game, "a"), 1);
  const kept = JSON.stringify(game.stacks);
  assert.equal(towerMatch.view(game, "b", 3000).boards[0].cells.filter(cell => cell.text && cell.detail !== "받침").length, 8);
  assert.equal(bid(game, "a", 3, 4000), true);
  assert.equal(bid(game, "b", 2, 5000), true);
  assert.equal(game.builder.id, "b");
  assert.equal(JSON.stringify(game.stacks), kept, "the next problem starts from the tower as it was left");
  towerMatch.advance(game, game.dueAt);
  assert.equal(scoreOf(game, "b"), -2, "running out of the 2 minutes fails the undercut");
  assert.equal(bid(game, "b", 1, game.dueAt - 1000), true);
  assert.equal(game.phase, "build", "1 move cannot be undercut");
  assert.equal(towerMatch.act(game, "b", { type: "pass" }, game.dueAt - 500), true);
  assert.equal(scoreOf(game, "b"), -3);
});

test("Tower needs exactly the declared number of moves, a bare number on top and the target height", () => {
  const prepare = (stacks, aim, limit) => {
    const game = start(towerMatch, 2);
    game.stacks = stacks;
    game.aim = { ...aim, route: [] };
    assert.equal(bid(game, "a", limit, 1000), true);
    assert.equal(game.phase, limit > 1 ? "bid" : "build");
    if (limit > 1) assert.equal(pass(game, "b", 2000), true);
    return game;
  };
  const ready = () => [["3", "+4"], ["×2"], ["5", "−1"], [], []];
  let game = prepare(ready(), { value: 11, floors: 3 }, 1);
  assert.equal(towerMatch.act(game, "a", { type: "stack", from: 0, to: 1, count: 2 }, 3000), true);
  assert.equal(scoreOf(game, "a"), 1, "3 + 4 × 2 read from the top down");
  assert.deepEqual(game.stacks[1], ["3", "+4", "×2"]);
  game = prepare(ready(), { value: 11, floors: 3 }, 2);
  assert.equal(towerMatch.act(game, "a", { type: "stack", from: 0, to: 1, count: 2 }, 3000), true);
  assert.equal(game.phase, "build", "the declared second move is still owed");
  assert.equal(towerMatch.act(game, "a", { type: "stack", from: 2, to: 2, count: 1, flip: true }, 3000), false);
  assert.equal(towerMatch.act(game, "a", { type: "select", from: 2, count: 2 }, 3000), true);
  assert.equal(towerMatch.act(game, "a", { type: "reverse" }, 3000), true);
  assert.equal(towerMatch.act(game, "a", { type: "place", to: 2 }, 3000), true);
  assert.deepEqual(game.stacks[2], ["−1", "5"], "turning a bundle over in place is one move");
  assert.equal(scoreOf(game, "a"), 1);
  game = prepare([["+4", "3"], ["×2"], [], [], []], { value: 11, floors: 3 }, 1);
  assert.equal(towerMatch.act(game, "a", { type: "stack", from: 0, to: 1, count: 2 }, 3000), true);
  assert.equal(scoreOf(game, "a"), -1, "an operator block on top is not a tower");
  game = prepare(ready(), { value: 7, floors: 3 }, 1);
  assert.equal(towerMatch.act(game, "a", { type: "stack", from: 1, to: 3, count: 1 }, 3000), true);
  assert.equal(scoreOf(game, "a"), -1, "3 + 4 is 7, but on two floors instead of three");
});

test("Tower voids a problem nobody bids on and carries on to the next round", () => {
  const game = start(towerMatch, 2);
  const stacks = JSON.stringify(game.stacks);
  towerMatch.advance(game, 299999);
  assert.equal(game.round, 1);
  towerMatch.advance(game, 300000);
  assert.equal(game.round, 2);
  assert.deepEqual(game.players.map(player => player.score), [0, 0]);
  assert.equal(JSON.stringify(game.stacks), stacks);
  assert.equal(pass(game, "a", 301000), true);
  assert.equal(game.round, 2);
  assert.equal(towerMatch.view(game, "a", 301000).groups[0].controls[1].disabled, true);
  assert.equal(pass(game, "b", 302000), true);
  assert.equal(game.round, 3, "everyone asked to void, so nobody waits five minutes");
});

test("Tower ends at 7 points, sends a tie for last into overtime to 7, and ranks every seat", () => {
  const win = (game, id, now) => {
    const route = game.aim.route;
    assert.equal(bid(game, id, route.length, now), true);
    for (const other of game.players) if (other.id !== id) towerMatch.act(game, other.id, { type: "skip" }, now + 2);
    build(game, id, route, now + 3);
  };
  const game = start(towerMatch, 3);
  [game.players[0].score, game.players[1].score, game.players[2].score] = [5, 6, 6];
  win(game, "a", 1000);
  assert.equal(game.result, undefined);
  win(game, "a", 2000);
  assert.equal(scoreOf(game, "a"), 7);
  assert.equal(game.result, undefined, "last place is tied");
  assert.match(towerMatch.view(game, "a", 2500).title, /연장전/);
  assert.equal(towerMatch.act(game, "a", { type: "buzz" }, 3000), false, "the player on 7 is already safe");
  assert.equal(towerMatch.view(game, "a", 3000).groups.length, 0);
  assert.equal(bid(game, "b", 1, 4000), true);
  assert.equal(towerMatch.act(game, "b", { type: "pass" }, 4500), true);
  assert.equal(scoreOf(game, "b"), 5);
  assert.equal(game.result, undefined);
  win(game, "c", 5000);
  assert.deepEqual(game.result.ranking, ["a", "c", "b"]);
  assert.deepEqual(game.result.pieces, { a: 3 });
  assert.deepEqual(game.result.scores, { a: 1, c: .5, b: 0 });

  const clear = start(towerMatch, 3);
  [clear.players[0].score, clear.players[1].score, clear.players[2].score] = [2, 6, 4];
  win(clear, "b", 1000);
  assert.deepEqual(clear.result.ranking, ["b", "c", "a"]);
  assert.deepEqual(clear.result.pieces, { b: 3 });

  const left = start(towerMatch, 3);
  left.players[2].score = 3;
  towerMatch.leave(left, "b", 1000);
  assert.equal(left.result, undefined);
  assert.equal(towerMatch.act(left, "b", { type: "buzz" }, 2000), false);
  towerMatch.leave(left, "a", 3000);
  assert.deepEqual(left.result.ranking, ["c", "a", "b"]);
  assert.equal(left.result.pieces, undefined);
});

test("Tower runs to a full ranking with bots only", () => {
  for (const count of [1, 3]) {
    const game = botRun(towerMatch, count);
    assert.equal(scoreOf(game, game.result.ranking[0]), 7);
    assert.deepEqual(game.result.pieces, { [game.result.ranking[0]]: 3 });
  }
});
