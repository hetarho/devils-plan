import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { advanceHeavyTable, createHeavyTable, heavyTableView, leaveHeavyTable, playHeavyTable } from "../heavy-table.mjs";
import { advanceRoulette, createRoulette, leaveRoulette, playTurn, rouletteView, TOOLS, validTurn } from "../roulette.mjs";
import { HEAVY_ID, ROULETTE_ID } from "../../public/catalog.js";
import { BOT_LEVEL_IDS } from "../../public/bot-levels.js";
import { botDueAt } from "../bot-level.mjs";
import { createGameServer } from "../../server.mjs";

const people = (count, bot = false) => Array.from({ length: count }, (_, index) => ({ id: "p" + index, name: "참가자 " + (index + 1), bot }));
const [RED, GREEN, BLUE, RAINBOW] = [0, 1, 2, 3];
// Game difficulty keeps three levels, so a table run at a bot extreme plays the normal game.
const gameLevel = level => ["easy", "normal", "hard"].includes(level) ? level : "normal";
const nonIncreasing = times => times.every((time, index) => index === 0 || time <= times[index - 1]);

// Seats are drawn from the seed, so tests address players by their seat at the table.
function heavyTable(count, options, seed = 7) {
  const game = createHeavyTable(people(count), seed, "normal", "normal", 0, undefined, options);
  return { game, ids: game.seats.map(seat => seat.id) };
}

function submitAll(game, picks) {
  for (const [index, [weight, tint]] of picks.entries()) {
    assert.ok(playHeavyTable(game, game.seats[index].id, { action: "select", weight, tint }, 0));
  }
}

// Plays the placement step. `passes` lists seats that pass on their first turn and `wild` maps a rainbow seat to a stand.
function placeAll(game, passes = [], wild = {}) {
  const round = game.round;
  while (game.phase === "place" && game.round === round) {
    const seat = game.queue[0];
    const number = game.seats.indexOf(seat) + 1;
    const move = passes.includes(number) && !seat.passed ? { action: "pass" } :
      { action: "place", stack: seat.choice.tint === RAINBOW ? wild[number] : seat.choice.tint };
    assert.ok(playHeavyTable(game, seat.id, move, 0), `seat ${number} ${JSON.stringify(move)}`);
  }
}

test("Heavy 13 deals the broadcast set at every level and gives three minutes for the hidden submission", () => {
  for (const level of BOT_LEVEL_IDS) {
    const game = createHeavyTable(people(7), 3, gameLevel(level), level, 1000);
    assert.deepEqual(game.stacks, [[], [], []], level);
    assert.equal(game.limit, 14);
    assert.equal(game.dueAt, 181000);
    assert.equal(game.first, game.seats[0].id);
    const view = heavyTableView(game, game.seats[2].id);
    assert.deepEqual(view.inventory, { chips: [2, 2, 2, 1], cards: [0, 1, 2, 3, 4, 5, 6] });
    assert.equal(view.firstId, game.seats[0].id);
  }
  const { game, ids } = heavyTable(3, { first: "p1" });
  assert.equal(game.first, "p1");
  assert.equal(playHeavyTable(game, ids[0], { action: "select", weight: 7, tint: RED }, 0), false);
  assert.equal(playHeavyTable(game, ids[0], { action: "select", weight: 3, tint: 4 }, 0), false);
  assert.equal(playHeavyTable(game, "stranger", { action: "select", weight: 3, tint: RED }, 0), false);
  submitAll(game, [[3, RED], [3, RED]]);
  assert.equal(game.phase, "select");
  advanceHeavyTable(game, 179999);
  assert.equal(game.phase, "select");
  advanceHeavyTable(game, 180000);
  assert.equal(game.phase, "reveal");
  assert.ok(game.seats[2].choice);
});

test("Heavy 13 ends the submission early, shows chips before cards and keeps a spectator to public information", () => {
  const { game, ids } = heavyTable(3);
  const watcher = () => heavyTableView(game, "watcher");
  assert.equal(watcher().inventory, undefined);
  submitAll(game, [[6, RAINBOW], [2, BLUE]]);
  assert.deepEqual(watcher().seats.map(seat => [seat.locked, seat.chip, seat.choice]), [[true, undefined, undefined],
    [true, undefined, undefined], [false, undefined, undefined]]);
  assert.deepEqual(heavyTableView(game, ids[0]).seats[0].choice, { weight: 6, tint: RAINBOW });
  assert.ok(playHeavyTable(game, ids[2], { action: "select", weight: 4, tint: GREEN }, 5000));
  assert.equal(game.phase, "reveal");
  assert.ok(game.dueAt - 5000 < 10000);
  assert.deepEqual(watcher().seats.map(seat => [seat.chip, seat.choice]), [[RAINBOW, undefined], [BLUE, undefined], [GREEN, undefined]]);
  assert.deepEqual(heavyTableView(game, ids[1]).seats.map(seat => seat.choice?.weight), [undefined, 2, undefined]);
  assert.equal(watcher().activeId, null);
  assert.equal(playHeavyTable(game, ids[0], { action: "place", stack: RED }, 5001), false);
  advanceHeavyTable(game, game.dueAt - 1);
  assert.equal(game.phase, "reveal");
  advanceHeavyTable(game, game.dueAt);
  assert.equal(game.phase, "place");
  assert.deepEqual(watcher().seats.map(seat => seat.choice.weight), [6, 2, 4]);
  assert.deepEqual(watcher().order, [ids[0], ids[2], ids[1]]);
  assert.equal(watcher().inventory, undefined);
  assert.equal(playHeavyTable(game, "watcher", { action: "place", stack: RED }, 0), false);
});

test("Heavy 13 follows five rounds of the broadcast order, pass, clearing and first-player rulings", () => {
  const first = heavyTable(7).ids[3];
  const { game, ids } = heavyTable(7, { first });
  game.limit = 5;
  const rounds = [
    { picks: [[6, RED], [5, BLUE], [5, RED], [5, RED], [6, GREEN], [5, BLUE], [5, GREEN]], order: [5, 1, 4, 6, 7, 2, 3],
      placed: [5, 1, 4, 6, 7, 2, 3], stacks: [[5], [6, 5], [5, 5]], penalties: [0, 0, 2, 0, 0, 0, 0], next: 3 },
    { picks: [[3, BLUE], [3, GREEN], [6, RED], [2, BLUE], [1, RED], [1, GREEN], [2, RED]], order: [3, 1, 2, 4, 7, 5, 6],
      placed: [3, 1, 2, 4, 7, 5, 6], stacks: [[2, 1], [3, 1], [3, 2]], penalties: [2, 2, 2, 0, 0, 0, 2], next: 7 },
    { picks: [[4, RED], [6, RED], [4, RAINBOW], [4, RED], [5, BLUE], [6, RED], [6, BLUE]], order: [3, 7, 2, 6, 5, 1, 4],
      passes: [7, 6, 5, 1], wild: { 3: BLUE }, placed: [3, 2, 4, 1, 5, 6, 7], stacks: [[6], [3, 1], [5, 6]],
      penalties: [2, 2, 2, 3, 3, 2, 2], next: 6 },
    { picks: [[5, GREEN], [4, RED], [3, BLUE], [1, GREEN], [4, RED], [3, GREEN], [3, RAINBOW]], order: [7, 1, 2, 5, 6, 3, 4],
      passes: [2], wild: { 7: RED }, placed: [7, 1, 5, 6, 3, 4, 2], stacks: [[4, 4], [1], [3]],
      penalties: [2, 2, 4, 7, 5, 2, 2], next: 4 },
    { picks: [[2, GREEN], [2, GREEN], [2, GREEN], [3, RAINBOW], [0, GREEN], [4, RAINBOW], [1, GREEN]], order: [6, 4, 1, 2, 3, 7, 5],
      passes: [3], wild: { 6: GREEN, 4: GREEN }, placed: [6, 4, 1, 2, 7, 5, 3], stacks: [[4, 4], [1, 0, 2], [3]],
      penalties: [2, 2, 4, 7, 5, 2, 7], next: 7 },
  ];
  for (const [index, round] of rounds.entries()) {
    submitAll(game, round.picks);
    advanceHeavyTable(game, game.dueAt);
    assert.deepEqual(heavyTableView(game, ids[0]).order.map(id => ids.indexOf(id) + 1), round.order, `round ${index + 1} order`);
    placeAll(game, round.passes, round.wild);
    assert.deepEqual(game.placed.filter(entry => entry.round === index + 1).map(entry => ids.indexOf(entry.id) + 1), round.placed);
    assert.deepEqual(game.stacks, round.stacks, `round ${index + 1} stands`);
    assert.deepEqual(game.seats.map(seat => seat.penalty), round.penalties);
    assert.equal(ids.indexOf(game.nextFirst) + 1, round.next);
  }
  assert.deepEqual(game.result.ranking.map(id => ids.indexOf(id) + 1), [1, 2, 6, 3, 5, 4, 7]);
  assert.deepEqual(game.result.winners, [ids[0]]);
  assert.deepEqual(game.result.pieces, { [ids[0]]: 4 });
  const scores = game.result.ranking.map(id => game.result.scores[id]);
  assert.ok(scores.every((score, index) => score >= 0 && score <= 1 && (index === 0 || score < scores[index - 1])));
});

test("Heavy 13 allows one pass per round and places a rock that has nothing left to decide", () => {
  const { game, ids } = heavyTable(3);
  submitAll(game, [[6, RED], [5, RED], [4, RAINBOW]]);
  advanceHeavyTable(game, game.dueAt);
  const view = () => heavyTableView(game, ids[0]);
  assert.deepEqual(view().order, [ids[2], ids[0], ids[1]]);
  assert.ok(playHeavyTable(game, ids[2], { action: "pass" }, 0));
  assert.deepEqual([view().activeId, view().forced], [ids[0], false]);
  assert.equal(playHeavyTable(game, ids[0], { action: "place", stack: BLUE }, 0), false);
  assert.ok(playHeavyTable(game, ids[0], { action: "pass" }, 0));
  assert.deepEqual(view().order, [ids[1], ids[0], ids[2]]);
  assert.ok(playHeavyTable(game, ids[1], { action: "pass" }, 0));
  assert.deepEqual(view().order, [ids[1], ids[0], ids[2]]);
  assert.equal(playHeavyTable(game, ids[1], { action: "pass" }, 0), false);
  assert.equal(view().forced, true);
  const due = game.dueAt;
  advanceHeavyTable(game, game.botAt);
  assert.deepEqual(game.stacks[RED], [5]);
  advanceHeavyTable(game, game.botAt);
  assert.deepEqual(game.stacks[RED], [5, 6]);
  // The rainbow rock still needs its owner to name a stand.
  assert.deepEqual([view().activeId, view().forced], [ids[2], false]);
  assert.ok(game.dueAt > due);
  advanceHeavyTable(game, game.dueAt - 1);
  assert.equal(game.phase, "place");
  assert.ok(playHeavyTable(game, ids[2], { action: "place", stack: RED }, 0));
  assert.deepEqual(game.stacks[RED], [4]);
  assert.deepEqual(game.placed.at(-1), { id: ids[2], weight: 4, tint: RAINBOW, stack: RED, round: 1, penalty: 2 });
  assert.equal(game.round, 2);
  assert.equal(game.first, ids[2]);
});

test("Heavy 13 deals a second identical set after round seven without clearing the stands", () => {
  const { game, ids } = heavyTable(2);
  let carried;
  for (let round = 1; round <= 14; round += 1) {
    assert.equal(game.round, round);
    if (round === 8) {
      assert.deepEqual(game.stacks, carried);
      assert.deepEqual(heavyTableView(game, ids[1]).inventory, { chips: [2, 2, 2, 1], cards: [0, 1, 2, 3, 4, 5, 6] });
    }
    for (const seat of game.seats) {
      const move = { action: "select", weight: seat.cards[0], tint: seat.chips.findIndex(Boolean) };
      assert.ok(playHeavyTable(game, seat.id, move, 0));
    }
    if (round === 7) assert.deepEqual(game.seats.map(seat => [seat.cards.length, seat.chips.join("")]), [[0, "0000"], [0, "0000"]]);
    advanceHeavyTable(game, game.dueAt);
    placeAll(game, [], { 1: RED, 2: RED });
    if (round === 7) carried = structuredClone(game.stacks);
  }
  assert.equal(game.phase, "finished");
  assert.equal(carried.flat().length > 0, true);
  assert.equal(game.result.ranking.length, 2);
  assert.equal(heavyTableView(game, "watcher").result.ranking.length, 2);
});

test("Heavy 13 shares four pieces between level winners and ranks the latest penalty lower", () => {
  const finish = (count, penalties) => {
    const { game, ids } = heavyTable(count);
    game.round = 14;
    for (const [index, [penalty, latestPenalty]] of penalties.entries()) Object.assign(game.seats[index], { penalty, latestPenalty });
    game.strikes = 9;
    submitAll(game, penalties.map((_, index) => [1, index % 3]));
    advanceHeavyTable(game, game.dueAt);
    placeAll(game);
    return { result: game.result, ids };
  };
  const pair = finish(4, [[3, 2], [0, 0], [3, 1], [0, 0]]);
  assert.deepEqual(pair.result.winners, [pair.ids[1], pair.ids[3]]);
  assert.deepEqual(pair.result.ranking, [pair.ids[1], pair.ids[3], pair.ids[2], pair.ids[0]]);
  assert.deepEqual(pair.result.pieces, { [pair.ids[1]]: 2, [pair.ids[3]]: 2 });
  assert.deepEqual(pair.result.ranking.map(id => pair.result.scores[id]), [1, 1, 1 - 2 / 3, 0]);
  const trio = finish(4, [[0, 0], [0, 0], [5, 3], [0, 0]]);
  assert.deepEqual(Object.values(trio.result.pieces), [1, 1, 1]);
  const solo = finish(3, [[2, 5], [2, 4], [6, 1]]);
  assert.deepEqual(solo.result.ranking, [solo.ids[1], solo.ids[0], solo.ids[2]]);
  assert.deepEqual(solo.result.pieces, { [solo.ids[1]]: 4 });
});

test("Heavy 13 keeps playing when a seat leaves and ranks the leaver last", () => {
  const { game, ids } = heavyTable(4, { first: heavyTable(4).ids[1] });
  leaveHeavyTable(game, "watcher", 0);
  submitAll(game, [[6, RED], [5, RED], [4, RED]]);
  leaveHeavyTable(game, ids[3], 0);
  assert.equal(game.phase, "reveal");
  leaveHeavyTable(game, ids[1], 0);
  assert.equal(game.first, ids[2]);
  advanceHeavyTable(game, game.dueAt);
  assert.deepEqual(heavyTableView(game, ids[1]).order, [ids[0], ids[2]]);
  assert.equal(playHeavyTable(game, ids[1], { action: "place", stack: RED }, 0), false);
  placeAll(game);
  assert.equal(game.round, 2);
  leaveHeavyTable(game, ids[0], 0);
  assert.deepEqual(game.result.ranking, [ids[2], ids[0], ids[1], ids[3]]);
  assert.deepEqual(game.result.winners, [ids[2]]);
  assert.equal(game.result.scores[ids[3]], 0);
  leaveHeavyTable(game, ids[2], 0);
});

test("Heavy 13 bots finish fourteen rounds at every table size", () => {
  for (const count of [1, 2, 3, 4, 5, 6, 7]) {
    for (const level of BOT_LEVEL_IDS) {
      const game = createHeavyTable(people(count, true), 40 + count, gameLevel(level), level, 0);
      let now = 0;
      for (let step = 0; !game.result && step < 12000; step += 1) {
        now += 350;
        advanceHeavyTable(game, now);
        heavyTableView(game, "watcher");
      }
      assert.ok(game.result, `${count} seats ${level} stopped in ${game.phase}`);
      assert.equal(game.round, 14);
      assert.equal(game.placed.length, 14 * count);
      assert.deepEqual([...game.result.ranking].sort(), game.seats.map(seat => seat.id).sort());
      const order = game.result.ranking.map(id => game.seats.find(seat => seat.id === id));
      assert.ok(order.every((seat, index) => index === 0 || order[index - 1].penalty < seat.penalty ||
        (order[index - 1].penalty === seat.penalty && order[index - 1].latestPenalty <= seat.latestPenalty)));
      for (const entry of game.placed.filter(entry => entry.penalty)) assert.ok(entry.penalty >= 1);
      assert.ok(game.stacks.every(stack => stack.reduce((total, rock) => total + rock, 0) < 13));
    }
  }
});

test("Heavy 13 bots choose no later at each higher level for the same seed and stands", () => {
  for (let seed = 1; seed <= 4; seed += 1) {
    const roomLevel = BOT_LEVEL_IDS.map(level => {
      const game = createHeavyTable(people(4, true), seed, "normal", level, 0);
      return botDueAt(game, game.seats[0]);
    });
    assert.ok(nonIncreasing(roomLevel), `seed ${seed} ${roomLevel}`);
    const players = BOT_LEVEL_IDS.map((botDifficulty, index) => ({ id: "p" + index, name: "봇", bot: true, botDifficulty }));
    const mixed = createHeavyTable(players, seed, "normal", "normal", 0);
    const seats = players.map(player => mixed.seats.find(seat => seat.id === player.id));
    assert.ok(nonIncreasing(seats.map(seat => botDueAt(mixed, seat))), `seed ${seed} mixed seats`);
  }
});

function roulette(count, seed = 5, bot = false) {
  const game = createRoulette(people(count, bot), seed, "normal", 0);
  return { game, ids: game.seats.map(seat => seat.id) };
}

test("roulette seats are drawn, start with sixteen private credits and face the six tiles in order", () => {
  const firsts = new Set();
  for (let seed = 1; seed <= 30; seed += 1) firsts.add(roulette(6, seed).ids[0]);
  assert.ok(firsts.size > 3);
  const { game, ids } = roulette(6);
  assert.equal(game.hazards.length, 6);
  assert.equal(game.hazards.filter(Boolean).length, 2);
  assert.ok(game.seats.every(seat => seat.credits === 16));
  assert.equal(game.dueAt, 60000);
  const view = rouletteView(game, ids[4]);
  assert.deepEqual([view.credits, view.activeId, view.round, view.tileCount, view.penaltyCount, view.exhaustionLimit], [16, ids[0], 1, 6, 2, 3]);
  assert.deepEqual(view.seats.map(seat => seat.tile), [1, 2, 3, 4, 5, 6]);
  assert.ok(view.seats.every(seat => !("credits" in seat)));
  assert.ok(!JSON.stringify(view).includes("hazards") && view.opened === undefined);
  const watcher = rouletteView(game, "watcher");
  assert.deepEqual([watcher.credits, watcher.choosing, watcher.log.length], [undefined, false, 0]);
});

test("roulette charges the broadcast cost for each action and refuses what a seat cannot pay", () => {
  const { game } = roulette(6);
  assert.deepEqual(Object.values(TOOLS).map(tool => tool.cost ?? [tool.min, tool.max]), [1, 2, 3, 4, [1, 3]]);
  for (const [move, cost] of [[{ tool: "public", tile: 0 }, 1], [{ tool: "private", tile: 5 }, 2], [{ tool: "rotate1" }, 3],
    [{ tool: "rotate2" }, 4], [{ tool: "swap", amount: 1 }, 1], [{ tool: "swap", amount: 2 }, 2]]) {
    const seat = game.seats[game.current];
    assert.ok(validTurn(game, move));
    playTurn(game, move, 0);
    assert.equal(seat.credits, 16 - cost, move.tool);
  }
  for (const move of [{ tool: "swap", amount: 4 }, { tool: "swap", amount: 0 }, { tool: "swap" }, { tool: "public" },
    { tool: "public", tile: 6 }, { tool: "private", tile: -1 }, { tool: "pass" }, { tool: "swap", amount: 1, tile: 9 }, null, "rotate1"]) {
    assert.equal(validTurn(game, move), false, JSON.stringify(move));
  }
  game.seats[game.current].credits = 2;
  assert.deepEqual(["public", "private", "rotate1", "rotate2"].map(tool => validTurn(game, { tool, tile: 0 })), [true, true, false, false]);
  assert.deepEqual([1, 2, 3].map(amount => validTurn(game, { tool: "swap", amount })), [true, true, false]);
});

test("roulette shows public checks to everyone and keeps private checks, deposits and passes with their owner", () => {
  const { game, ids } = roulette(6);
  game.hazards = [true, false, false, false, false, true];
  playTurn(game, { tool: "public", tile: 5 }, 0);
  playTurn(game, { tool: "private", tile: 0 }, 0);
  playTurn(game, { tool: "swap", amount: 2 }, 0);
  const hidden = turn => ({ turn, actor: ids[turn - 1], name: game.seats[turn - 1].name, label: "비공개 행동" });
  for (const viewer of [ids[3], "watcher"]) {
    const { log } = rouletteView(game, viewer);
    assert.deepEqual(log[0].tiles, [{ tile: 6, penalty: true }, { tile: 1, penalty: true }]);
    assert.deepEqual(log.slice(1), [hidden(2), hidden(3)]);
  }
  assert.deepEqual(rouletteView(game, ids[1]).log[1].tiles, [{ tile: 1, penalty: true }, { tile: 2, penalty: false }]);
  assert.deepEqual(rouletteView(game, ids[1]).log[2], hidden(3));
  const own = rouletteView(game, ids[2]).log[2];
  assert.deepEqual([own.amount, own.swapped, own.tiles], [2, false, undefined]);
  assert.deepEqual([ids[1], ids[2], ids[3]].map(id => rouletteView(game, id).credits), [14, 14, 16]);
});

test("roulette turns the ring clockwise and moves the first seat one place each round", () => {
  const { game, ids } = roulette(6);
  for (const seat of [0, 1, 2]) playTurn(game, { tool: "public", tile: seat }, 0);
  assert.equal(game.current, 3);
  playTurn(game, { tool: "rotate2" }, 0);
  // After two steps the tile that faced seat 1 faces seat 3, as on the broadcast table.
  assert.deepEqual(rouletteView(game, ids[0]).seats.map(seat => seat.tile), [5, 6, 1, 2, 3, 4]);
  assert.deepEqual(rouletteView(game, ids[5]).log.at(-1), { turn: 4, actor: ids[3], name: game.seats[3].name, tool: "rotate2", label: "두 칸 회전" });
  playTurn(game, { tool: "rotate1" }, 0);
  assert.deepEqual(rouletteView(game, ids[0]).positions, [4, 5, 6, 1, 2, 3]);
  playTurn(game, { tool: "public", tile: 0 }, 0);
  assert.deepEqual([game.turn, game.current, rouletteView(game, ids[0]).round], [7, 1, 2]);
  for (let turn = 0; turn < 6; turn += 1) playTurn(game, { tool: "public", tile: 0 }, 0);
  assert.deepEqual([game.current, rouletteView(game, ids[0]).round], [2, 3]);
});

test("roulette pools exchange deposits, lets the seat that reaches six pick two neighbours and drops the excess", () => {
  const { game, ids } = roulette(6);
  game.hazards = [true, false, false, true, false, false];
  playTurn(game, { tool: "swap", amount: 3 }, 100);
  playTurn(game, { tool: "swap", amount: 2 }, 200);
  assert.deepEqual([game.pool, game.pending, game.turn], [5, null, 3]);
  const before = rouletteView(game, ids[0]);
  assert.ok(validTurn(game, { tool: "swap", amount: 3 }));
  playTurn(game, { tool: "swap", amount: 3 }, 300);
  assert.deepEqual([game.pool, game.current, game.seats[2].credits, game.turn], [0, 2, 13, 3.5]);
  assert.deepEqual(game.hazards, [true, false, false, true, false, false]);
  const chooser = rouletteView(game, ids[2]);
  assert.deepEqual([chooser.choosing, chooser.turn, chooser.activeId, chooser.dueAt], [true, 3.5, ids[2], 30300]);
  for (const viewer of [ids[0], "watcher"]) {
    const other = rouletteView(game, viewer);
    assert.deepEqual([other.choosing, other.turn, other.activeId, other.dueAt, other.log.length],
      [false, 3, ids[2], before.dueAt, 2]);
  }
  for (const move of [{ tool: "public", tile: 0 }, { tool: "rotate1" }, { tool: "swap", amount: 1 }, { tool: "swap", tile: 6 }]) {
    assert.equal(validTurn(game, move), false, JSON.stringify(move));
  }
  assert.ok(validTurn(game, { tool: "swap", tile: 5 }));
  playTurn(game, { tool: "swap", tile: 5 }, 400);
  assert.deepEqual(game.hazards, [false, false, false, true, false, true]);
  assert.deepEqual([game.pending, game.turn, game.current, game.seats[2].credits], [null, 4, 3, 13]);
  const own = rouletteView(game, ids[2]).log[2];
  assert.deepEqual([own.turn, own.amount, own.swapped, own.pair, own.tiles], [3, 3, true, [6, 1], undefined]);
  assert.deepEqual(rouletteView(game, ids[3]).log[2], { turn: 3, actor: ids[2], name: game.seats[2].name, label: "비공개 행동" });
  // The next deposits start from an empty pool: one credit over six was lost.
  playTurn(game, { tool: "swap", amount: 3 }, 500);
  assert.deepEqual([game.pool, game.pending], [3, null]);
});

test("roulette drops an exchange that is not chosen in time and lets computers name the tiles at once", () => {
  const { game, ids } = roulette(6);
  game.pool = 5;
  const hazards = [...game.hazards];
  playTurn(game, { tool: "swap", amount: 1 }, 0);
  assert.equal(rouletteView(game, ids[0]).choosing, true);
  advanceRoulette(game, game.dueAt - 1);
  assert.ok(game.pending);
  advanceRoulette(game, game.dueAt);
  assert.deepEqual([game.pending, game.current, game.turn, game.hazards], [null, 1, 2, hazards]);
  assert.deepEqual([game.log[0].swapped, game.log[0].forfeited, game.seats[0].credits], [false, true, 15]);
  game.pool = 5;
  playTurn(game, { tool: "swap", amount: 2, tile: 0 }, 0);
  assert.deepEqual([game.pending, game.pool, game.log[1].swapped, game.log[1].pair], [null, 0, true, [1, 2]]);
  assert.deepEqual(game.hazards, [hazards[1], hazards[0], ...hazards.slice(2)]);
});

test("roulette passes an empty seat automatically and opens the tiles the moment a third seat runs out", () => {
  const { game, ids } = roulette(6);
  game.hazards = [true, false, false, true, false, false];
  game.seats[0].credits = 3;
  playTurn(game, { tool: "rotate1" }, 0);
  for (let turn = 0; turn < 10; turn += 1) playTurn(game, { tool: "public", tile: 2 }, 0);
  // Round 2 starts at seat 2 and ends with seat 1, who has nothing left and is passed over into round 3.
  assert.deepEqual([game.turn, game.current], [13, 2]);
  assert.deepEqual(game.log.filter(event => event.tool === "pass").map(event => [event.turn, event.actor]), [[12, ids[0]]]);
  assert.deepEqual(rouletteView(game, ids[1]).log.find(event => event.turn === 12), { turn: 12, actor: ids[0], name: game.seats[0].name, label: "비공개 행동" });
  game.seats[2].credits = 4;
  game.seats[3].credits = 1;
  playTurn(game, { tool: "rotate2" }, 0);
  assert.equal(game.result, null);
  playTurn(game, { tool: "public", tile: 0 }, 0);
  assert.ok(game.result);
  assert.equal(game.turn, 14);
  // Three steps in all: tile 1 faces seat 4 and tile 4 faces seat 1.
  assert.deepEqual(game.result.map(entry => entry.survived), [false, true, true, false, true, true]);
  assert.deepEqual(game.result.ranking, [ids[1], ids[2], ids[4], ids[5], ids[0], ids[3]]);
  assert.deepEqual(game.result.pieces, { [ids[1]]: 1, [ids[2]]: 1, [ids[4]]: 1, [ids[5]]: 1 });
  assert.deepEqual(game.result.ranking.map(id => game.result.scores[id]), [1, 1, 1, 1, 0, 0]);
  const view = rouletteView(game, "watcher");
  assert.equal(view.activeId, null);
  assert.deepEqual(view.opened.map(entry => [entry.tile, entry.id, entry.penalty]), [[1, ids[3], true], [2, ids[4], false],
    [3, ids[5], false], [4, ids[0], true], [5, ids[1], false], [6, ids[2], false]]);
  advanceRoulette(game, 1e9);
});

test("roulette uses a timed-out seat's cheapest action and ranks a seat that left last", () => {
  const { game, ids } = roulette(6);
  advanceRoulette(game, 59999);
  assert.equal(game.turn, 1);
  advanceRoulette(game, 60000);
  assert.deepEqual([game.turn, game.seats[0].credits, game.log[0].tool, game.log[0].timedOut], [2, 15, "public", true]);
  leaveRoulette(game, "watcher", 0);
  leaveRoulette(game, ids[1], 60000);
  assert.deepEqual([game.current, game.seats[1].credits], [2, 0]);
  game.pool = 5;
  playTurn(game, { tool: "swap", amount: 1 }, 60000);
  leaveRoulette(game, ids[2], 60000);
  assert.deepEqual([game.pending, game.current, game.log.at(-1).forfeited], [null, 3, true]);
  game.seats[3].credits = 1;
  playTurn(game, { tool: "public", tile: 0 }, 60000);
  assert.ok(game.result);
  assert.deepEqual(game.result.ranking.slice(-2), [ids[2], ids[1]]);
  assert.deepEqual([game.result.scores[ids[1]], game.result.pieces[ids[1]], game.result.pieces[ids[2]]], [0, undefined, undefined]);
});

test("roulette keeps one tile per seat at smaller tables so every penalty lands on a player", () => {
  const expected = { 2: [2, 1, 1], 3: [3, 1, 2], 4: [4, 1, 2], 5: [5, 2, 3], 6: [6, 2, 3] };
  for (const [count, [size, penalties, exhaustion]] of Object.entries(expected)) {
    for (const level of BOT_LEVEL_IDS) {
      for (let seed = 1; seed <= 6; seed += 1) {
        const game = createRoulette(people(Number(count), true), seed * 17, level, 0);
        assert.deepEqual([game.size, game.hazards.filter(Boolean).length, game.exhaustion], [size, penalties, exhaustion]);
        let now = 0;
        for (let step = 0; !game.result && step < 6000; step += 1) {
          now += 150;
          advanceRoulette(game, now);
          rouletteView(game, "watcher");
        }
        assert.ok(game.result, `${count} seats ${level} seed ${seed} stopped at turn ${game.turn}`);
        assert.equal(game.result.filter(entry => !entry.survived).length, penalties);
        assert.equal(game.seats.filter(seat => !seat.credits).length, exhaustion);
        assert.deepEqual([...game.result.ranking].sort(), game.seats.map(seat => seat.id).sort());
        const hit = game.result.ranking.map(id => !game.result.find(entry => entry.id === id).survived);
        assert.deepEqual(hit, [...Array(Number(count) - penalties).fill(false), ...Array(penalties).fill(true)]);
        assert.equal(Object.keys(game.result.pieces).length, Number(count) - penalties);
      }
    }
  }
  const solo = createRoulette(people(1, true), 3, "hard", 0);
  assert.deepEqual([solo.size, solo.hazards.filter(Boolean).length, solo.exhaustion], [6, 2, 1]);
  for (let now = 0; !solo.result && now < 600000; now += 150) advanceRoulette(solo, now);
  assert.deepEqual([solo.result.length, solo.result.ranking, solo.result.pieces], [1, ["p0"], {}]);
});

test("roulette bots take their turn no later at each higher level for the same seed and ring", () => {
  for (let seed = 1; seed <= 4; seed += 1) {
    const times = BOT_LEVEL_IDS.map(level => createRoulette(people(6, true), seed, level, 0).dueAt);
    assert.ok(nonIncreasing(times), `seed ${seed} ${times}`);
    const seated = BOT_LEVEL_IDS.map(botDifficulty => {
      const game = createRoulette(people(6, true).map(player => ({ ...player, botDifficulty })), seed, "normal", 0);
      return game.dueAt;
    });
    assert.ok(nonIncreasing(seated), `seed ${seed} seat levels ${seated}`);
  }
});

async function roomClient(t, clock) {
  const server = createGameServer({ clock }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const site = `http://127.0.0.1:${server.address().port}`;
  return async function request(path, payload, token, expected = 200) {
    const response = await fetch(site + "/api/rooms" + path, {
      method: payload === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const data = await response.json();
    assert.equal(response.status, expected, `${path} ${JSON.stringify(payload)}: ${data.message ?? ""}`);
    return data;
  };
}

test("a room plays the two-step exchange and the chip-first reveal through the turn route", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const open = async game => {
    const { state, token } = await request("", { game, title: "감옥 매치", name: "방장", capacity: 2, difficulty: "hard" }, undefined, 201);
    const path = "/" + state.code;
    const { state: friend, token: guest } = await request(path + "/join", { name: "친구" }, undefined, 201);
    return { path, tokens: new Map([[state.selfId, token], [friend.selfId, guest]]), room: await request(path + "/start", {}, token) };
  };

  const ring = await open(ROULETTE_ID);
  let room = ring.room;
  assert.equal(room.roulette.tileCount, 2);
  const act = (id, value, expected) => request(ring.path + "/turn", { gameIndex: 0, turn: room.roulette.turn, value }, ring.tokens.get(id), expected);
  const [first, second] = [room.roulette.activeId, room.roulette.seats.find(seat => seat.id !== room.roulette.activeId).id];
  await act(second, { tool: "swap", amount: 3 }, 409);
  room = await act(first, { tool: "swap", amount: 3 });
  assert.deepEqual([room.roulette.choosing, room.roulette.activeId, room.roulette.log[0].swapped], [false, second, false]);
  room = await act(second, { tool: "swap", amount: 3 });
  assert.deepEqual([room.roulette.choosing, room.roulette.turn, room.roulette.activeId, room.roulette.credits], [true, 2.5, second, 13]);
  const waiting = await request(ring.path, undefined, ring.tokens.get(first));
  assert.deepEqual([waiting.roulette.choosing, waiting.roulette.turn, waiting.roulette.log.length], [false, 2, 1]);
  await act(second, { tool: "public", tile: 0 }, 400);
  const tiles = room.roulette.seats.map(seat => seat.tile);
  room = await act(second, { tool: "swap", tile: 0 });
  // Round two starts one seat further round the table, so the second seat acts again.
  assert.deepEqual([room.roulette.choosing, room.roulette.turn, room.roulette.activeId], [false, 3, second]);
  assert.deepEqual([room.roulette.log[1].swapped, room.roulette.log[1].pair, room.roulette.seats.map(seat => seat.tile)], [true, [1, 2], tiles]);

  const stands = await open(HEAVY_ID);
  room = stands.room;
  assert.deepEqual(room.heavy.stacks, [[], [], []]);
  const [host, friend] = [...stands.tokens.keys()];
  const place = (id, value, expected) => request(stands.path + "/turn", {
    gameIndex: 0, matchId: room.matchId, turn: room.heavy.turn, value,
  }, stands.tokens.get(id), expected);
  room = await place(host, { action: "select", weight: 2, tint: 3 });
  room = await place(friend, { action: "select", weight: 6, tint: 1 });
  assert.equal(room.heavy.phase, "reveal");
  assert.deepEqual(room.heavy.seats.find(seat => seat.id === host), { id: host, name: "방장", bot: false, penalty: 0, passed: false,
    departed: false, locked: true, chip: 3 });
  await place(host, { action: "place", stack: 0 }, 400);
  now = room.heavy.dueAt;
  room = await request(stands.path, undefined, stands.tokens.get(host));
  assert.deepEqual([room.heavy.phase, room.heavy.activeId, room.heavy.firstId !== undefined], ["place", host, true]);
  room = await place(host, { action: "place", stack: 2 });
  assert.deepEqual([room.heavy.stacks[2], room.heavy.activeId, room.heavy.forced], [[2], friend, true]);
  now += 5000;
  room = await request(stands.path, undefined, stands.tokens.get(host));
  assert.deepEqual([room.heavy.stacks[1], room.heavy.round, room.heavy.phase], [[6], 2, "select"]);
});
