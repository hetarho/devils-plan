import assert from "node:assert/strict";
import test from "node:test";
import { BOT_LEVELS, BOT_LEVEL_IDS } from "../../public/bot-levels.js";
import { GAME_BY_ID } from "../../public/catalog.js";
import { GAME_ID } from "../../public/puzzles.js";
import { atLeast, atMost, BOT_PACE, botLevel, byLevel, levelRank, levelTable } from "../bot-level.mjs";
import { planBotAnswers } from "../bots.mjs";
import { createGameQuiz } from "../engine.mjs";
import { createGarden } from "../garden.mjs";
import { botSchedule } from "./economy-shared.mjs";
import { privateDelay } from "./private-common.mjs";
import { fenceDelay } from "./workbench-fence.mjs";
import { pieceCourses, playerCourses, symmetryCourses } from "./workbench-pieces.mjs";
import { botBidDelay, misreadOdds } from "./workbench-tower.mjs";
import { matches } from "./registry.mjs";

const fullTable = level => Object.fromEntries(BOT_LEVEL_IDS.map(id => [id, `${id}-${level}`]));

test("the five bot levels keep one order and resolve invalid seats to the fallback, then normal", () => {
  assert.deepEqual(BOT_LEVEL_IDS, ["beginner", "easy", "normal", "hard", "expert"]);
  assert.deepEqual(BOT_LEVELS.map(level => level.label), ["아주 쉬움", "쉬움", "보통", "어려움", "아주 어려움"]);
  for (const level of BOT_LEVEL_IDS) assert.equal(botLevel({ botDifficulty: level }, "easy"), level);
  for (const invalid of ["random", "toString", "hasOwnProperty", null, undefined, 2, ["hard"]]) {
    assert.equal(botLevel({ botDifficulty: invalid }, "hard"), "hard", String(invalid));
    assert.equal(botLevel({ botDifficulty: invalid }, "expert"), "expert", String(invalid));
    assert.equal(botLevel({ botDifficulty: invalid }, "toString"), "normal", String(invalid));
  }
  assert.equal(botLevel({}, undefined), "normal");
  assert.equal(botLevel(undefined), "normal");
  assert.deepEqual(BOT_LEVEL_IDS.map(levelRank), [0, 1, 2, 3, 4]);
  assert.ok(atMost("beginner", "easy") && atMost("easy", "easy") && !atMost("normal", "easy"));
  assert.ok(atLeast("expert", "hard") && atLeast("hard", "hard") && !atLeast("normal", "hard"));
  assert.ok(BOT_LEVEL_IDS.every((level, index) => index === 0 || BOT_PACE[level] < BOT_PACE[BOT_LEVEL_IDS[index - 1]]));
});

test("a level table needs all five levels", () => {
  const table = levelTable(fullTable("x"));
  assert.ok(Object.isFrozen(table));
  assert.equal(byLevel(table, { botDifficulty: "expert" }, "easy"), "expert-x");
  assert.equal(byLevel(table, { botDifficulty: "random" }, "beginner"), "beginner-x");
  for (const missing of BOT_LEVEL_IDS) {
    const { [missing]: _, ...partial } = fullTable("x");
    assert.throws(() => levelTable(partial), { message: "bot level table needs beginner, easy, normal, hard, expert" }, missing);
  }
  assert.throws(() => levelTable({ easy: 1, normal: 1, hard: 1 }), /bot level table needs/);
});

// One answer summary per level over fixed seeds: the mean time of the answer that counts and the share that is right.
function answerStats(game, level) {
  const players = Array.from({ length: 8 }, (_, slot) => ({ id: "b" + slot, bot: true, botDifficulty: level }));
  let time = 0;
  let right = 0;
  let count = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const [puzzle] = createGameQuiz(game, seed * 7919, { rounds: 1, difficulty: "normal" });
    const queue = planBotAnswers(players, puzzle, "normal", seed, 0, game === GAME_ID ? 20000 : 0);
    for (const { id } of players) {
      const answers = queue.filter(answer => answer.id === id);
      const final = answers.at(-1);
      time += final.at;
      if (game === GAME_ID) right += Number(answers[0].value === puzzle.sample);
      else right += final.value.filter(value => puzzle.sample.includes(value)).length / final.value.length;
      count += 1;
    }
  }
  return { time: time / count, right: right / count };
}

test("cube and flag bot answers come sooner and are right more often at each higher level", () => {
  for (const game of [GAME_ID, "flag-memory"]) {
    const stats = Object.fromEntries(BOT_LEVEL_IDS.map(level => [level, answerStats(game, level)]));
    // Every adjacent pair, since the calibrated `normal` (T087) moved easy and beginner to keep the order.
    for (const [lower, higher] of BOT_LEVEL_IDS.slice(1).map((level, index) => [BOT_LEVEL_IDS[index], level])) {
      assert.ok(stats[higher].time < stats[lower].time, `${game} ${higher} answers sooner than ${lower}`);
      assert.ok(stats[higher].right > stats[lower].right, `${game} ${higher} is right more often than ${lower}`);
    }
  }
});

const privateMatches = ["memory-hands", "secret-code", "coin-trace", "word-compass", "gradation", "equation-code"];
const raceMatches = ["piece-fit", "magic", "vault", "symmetric", "loop-fence"];

test("arena and Garden bot waits get no later from beginner to expert for the same seed", () => {
  const players = Array.from({ length: 6 }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
  for (const id of ["rect-sum", "spot-diff", "card-program", "color-path"]) {
    const waits = BOT_LEVEL_IDS.map(botDifficulty => {
      const game = matches.get(id).create({ players: players.slice(0, GAME_BY_ID.get(id).seats), seed: 777, difficulty: "normal", botDifficulty, rounds: 5, now: 1000 });
      // Rectangle Count seats each bot at a table after its own wait; the other three keep one table wait.
      return id === "rect-sum" ? game.seats[0].sitAt - 1000 : game.botWait;
    });
    assert.ok(waits.every((wait, index) => index === 0 || wait < waits[index - 1]), id + " " + waits);
  }
  const gardenWaits = BOT_LEVEL_IDS.map(botDifficulty => createGarden(players.map(seat => ({ ...seat, botDifficulty })), 777, "normal", 1000).dueAt - 1000);
  assert.ok(gardenWaits.every((wait, index) => index === 0 || wait < gardenWaits[index - 1]), "garden " + gardenWaits);
});

test("the shared economy bot schedule gets no later from beginner to expert for the same seed", () => {
  assert.ok(BOT_LEVEL_IDS.every((level, index) => index === 0 || botSchedule[level] < botSchedule[BOT_LEVEL_IDS[index - 1]]));
  for (const id of ["draw-limit", "gem-exchange", "market", "auction-mosaic"]) {
    const players = Array.from({ length: 4 }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
    const delays = BOT_LEVEL_IDS.map(botDifficulty => {
      const game = matches.get(id).create({ players, seed: 777, difficulty: "normal", botDifficulty, rounds: 5, now: 1000 });
      return game.botAt - game.botStart;
    });
    assert.deepEqual(delays, BOT_LEVEL_IDS.map(level => botSchedule[level]), id);
  }
});

test("private duel and Hidden Word bot waits get no later from beginner to expert for the same seed", () => {
  assert.ok(BOT_LEVEL_IDS.every((level, index) => index === 0 || privateDelay[level] < privateDelay[BOT_LEVEL_IDS[index - 1]]));
  for (const id of privateMatches) {
    const players = Array.from({ length: Math.min(4, GAME_BY_ID.get(id).seats) }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
    const waits = BOT_LEVEL_IDS.map(botDifficulty => {
      const game = matches.get(id).create({ players, seed: 777, difficulty: "normal", botDifficulty, rounds: 5, now: 1000 });
      return game.botAt - game.botStart;
    });
    assert.ok(waits.every((wait, index) => index === 0 || wait < waits[index - 1]), id + " " + waits);
  }
});

const descending = table => BOT_LEVEL_IDS.every((level, index) => index === 0 || table[level] < table[BOT_LEVEL_IDS[index - 1]]);

test("workbench race and Equation Tower bot steps get no later from beginner to expert and keep normal", () => {
  assert.ok([playerCourses, pieceCourses, symmetryCourses, fenceDelay, botBidDelay].every(descending));
  // GAMES-20: magic and the vault keep the shared normal step; Piece Puzzle and Symmetry Puzzle take their own (T097),
  // Loop Fence its calibrated step plus the shared start offset (T098).
  const normal = { "piece-fit": 9400, magic: 11000, vault: 11000, symmetric: 15800, "loop-fence": 8150 + 8500 };
  for (const id of raceMatches) {
    const players = Array.from({ length: Math.min(4, GAME_BY_ID.get(id).seats) }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
    const steps = BOT_LEVEL_IDS.map(botDifficulty => {
      const game = matches.get(id).create({ players, seed: 777, difficulty: "normal", botDifficulty, rounds: 5, now: 1000 });
      return (id === "vault" ? game.next : game.players[0].next) - 1000;
    });
    assert.ok(steps.every((wait, index) => index === 0 || wait < steps[index - 1]), id + " " + steps);
    assert.equal(steps[BOT_LEVEL_IDS.indexOf("normal")], normal[id], id);
  }
  const players = Array.from({ length: 4 }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
  const bids = BOT_LEVEL_IDS.map(botDifficulty => {
    const game = matches.get("equation-tower").create({ players, seed: 777, difficulty: "normal", botDifficulty, now: 1000 });
    return game.botAt - game.botStart;
  });
  assert.ok(bids.every((wait, index) => index === 0 || wait < bids[index - 1]), "equation-tower " + bids);
  // GAMES-20: the calibrated normal bid delay (T098), before the round's 0–3 s draw.
  assert.equal(botBidDelay.normal, 139000);
  // Misread odds are one in N declarations: beginner more often than easy, normal and above never.
  assert.ok(1 / misreadOdds.beginner > 1 / misreadOdds.easy && misreadOdds.easy > 0);
  assert.deepEqual(["normal", "hard", "expert"].map(level => misreadOdds[level]), [0, 0, 0]);
});

test("every match settles with all-bot tables at beginner, easy and expert while the game stays normal", () => {
  for (const [id, rules] of matches) {
    const players = Array.from({ length: GAME_BY_ID.get(id).seats }, (_, slot) => ({ id: "p" + slot, name: "봇 " + slot, bot: true }));
    for (const [seed, botDifficulty] of [[2048, "beginner"], [3072, "easy"], [4096, "expert"]]) {
      const game = rules.create({ players, seed, difficulty: "normal", botDifficulty, rounds: 5, now: 1000 });
      let now = 1000;
      for (let step = 0; !game.result && step < 1100; step += 1) {
        const dueAt = rules.view(game, players[0].id, now).dueAt;
        now += Math.max(3000, Math.min(15000, Number.isFinite(dueAt) ? dueAt - now : 5000));
        rules.advance(game, now);
      }
      assert.ok(game.result, `${id} ${botDifficulty} ended in ${game.phase}`);
      if (id === "branch-choice") {
        assert.equal(game.garden.seats.length, 16);
        assert.equal(game.garden.events.filter(event => event.action === "choose").length, 16);
        assert.equal(game.garden.events.filter(event => event.action === "place" || event.action === "pass").length, 16);
        assert.ok(game.garden.placements.length > 0);
      }
      for (const player of players) {
        const score = game.result.scores[player.id];
        assert.ok(Number.isFinite(score) && score >= 0 && score <= 1, `${id} ${botDifficulty} score for ${player.id}`);
      }
      assert.ok(rules.view(game, players[0].id, now).title);
    }
  }
});
