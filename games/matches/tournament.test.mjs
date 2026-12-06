import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { GAME_BY_ID } from "../../public/catalog.js";
import { GAME_ID } from "../../public/puzzles.js";
import { createGameServer } from "../../server.mjs";
import {
  EXILE_CAPACITY, FINAL_GAMES, TOURNAMENT_DAYS, canTryTrial, createTournament, dropPlayer, settleStage, startTrial,
  tournamentView, useToken,
} from "../tournament.mjs";

const seats = Object.fromEntries(Array.from(GAME_BY_ID.values(), game => [game.id, { min: game.minSeats, max: game.seats }]));
seats["rect-sum:exile"] = { min: 2, max: 3 };
const ids = count => Array.from({ length: count }, (_, index) => "p" + (index + 1));

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = state * 1664525 + 1013904223 >>> 0;
    return state / 2 ** 32;
  };
}

function shuffled(list, next) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(next() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

// Plays every pending decision and match with the given ranking rule and returns the stages that were played.
function play(game, rank, onStage) {
  const stages = [];
  for (let guard = 0; guard < 200 && game.phase !== "done"; guard += 1) {
    if (game.token) {
      assert.ok(useToken(game, game.token.holder, game.token.candidates[0]));
      continue;
    }
    const stage = game.stage;
    assert.ok(stage, "a running tournament always has a pending stage or token");
    stages.push({ ...stage, day: game.day, exile: game.exile.length });
    onStage?.(stage);
    settleStage(game, rank(stage.participants));
  }
  assert.equal(game.phase, "done");
  return stages;
}

test("every field from 2 to 16 reaches one champion without breaking a seat limit", () => {
  for (let count = 2; count <= 16; count += 1) {
    for (let seed = 1; seed <= 25; seed += 1) {
      const next = random(count * 1000 + seed);
      const game = createTournament(ids(count), { seats });
      const stages = play(game, list => shuffled(list, next), stage => {
        const limit = seats[stage.variant ? `${stage.gameId}:${stage.variant}` : stage.gameId];
        assert.ok(stage.participants.length >= limit.min && stage.participants.length <= limit.max,
          `${count} players: ${stage.kind} ${stage.gameId} seats ${stage.participants.length}`);
        assert.ok(game.exile.length <= EXILE_CAPACITY);
      });
      assert.ok(game.champion);
      assert.equal(game.out.length, count - 1);
      assert.equal(new Set(game.out.map(entry => entry.id)).size, count - 1);
      assert.ok(!game.out.some(entry => entry.id === game.champion));
      assert.deepEqual(tournamentView(game).standings[0], game.champion);
      assert.equal(tournamentView(game).standings.length, count);
      const finals = stages.filter(stage => stage.kind === "final");
      assert.ok(finals.length >= 2 && finals.length <= 3);
      assert.deepEqual(finals.map(stage => stage.gameId), FINAL_GAMES.slice(0, finals.length));
    }
  }
});

test("a full field follows the broadcast ladder of sixteen, twelve, nine, seven and five", () => {
  const game = createTournament(ids(16), { seats });
  const mains = [];
  const stages = play(game, list => list, stage => {
    if (stage.kind === "main") mains.push([stage.gameId, stage.participants.length, stage.losers]);
  });
  assert.deepEqual(mains.slice(0, 5), [
    ["branch-choice", 16, 2], ["market", 12, 1], ["gem-exchange", 9, 1], ["auction-mosaic", 7, 1], ["word-compass", 5, 1],
  ]);
  assert.deepEqual(mains.at(-1), ["draw-limit", 4, 0]);
  assert.deepEqual(stages.filter(stage => stage.kind === "prison").map(stage => stage.gameId),
    TOURNAMENT_DAYS.map(day => day.prison));
  // The exile duel sends one player back before the last main match.
  const duel = stages.findIndex(stage => stage.kind === "exile-final");
  assert.ok(duel > 0 && stages[duel + 1].kind === "main" && stages[duel + 1].gameId === "draw-limit");
  assert.equal(stages[duel].participants.length, 2);
});

test("the main winner moves one prison player and must do so when the prison table is too small", () => {
  const game = createTournament(ids(16), { seats });
  settleStage(game, ids(16));
  assert.equal(game.phase, "token");
  assert.equal(game.stage, null);
  assert.deepEqual(game.exile, ["p15", "p16"]);
  assert.equal(game.living.length, 6);
  assert.equal(game.prison.length, 8);
  assert.deepEqual(game.token, { holder: "p1", candidates: game.prison, required: true });
  assert.equal(useToken(game, "p2", "p9"), false);
  assert.equal(useToken(game, "p1", "p3"), false);
  assert.equal(useToken(game, "p1", null), false);
  assert.equal(useToken(game, "p1", "p9"), true);
  assert.ok(game.living.includes("p9"));
  assert.equal(game.stage.kind, "prison");
  assert.equal(game.stage.participants.length, 7);

  const small = createTournament(ids(9), { seats });
  settleStage(small, ids(9));
  assert.equal(small.token.required, false);
  assert.equal(useToken(small, "p1", null), true);
  assert.equal(small.stage.kind, "prison");
});

test("a main match that seats players itself decides the zones and may spare the bottom player", () => {
  const game = createTournament(ids(9), { seats });
  assert.deepEqual(game.stage.stakes, { life: 3, out: 1 });
  const zones = Object.fromEntries(ids(9).map((id, index) => [id, index < 3 || id === "p6" ? "life" : "jail"]));
  const entry = settleStage(game, ids(9), { zones });
  assert.deepEqual(entry.exiled, []);
  assert.deepEqual(game.living, ["p1", "p2", "p3", "p6"]);
  assert.deepEqual(game.prison, ["p4", "p5", "p7", "p8", "p9"]);
  assert.equal(game.token, null);
  assert.equal(game.stage.kind, "prison");

  const full = createTournament(ids(16), { seats });
  assert.deepEqual(full.stage.stakes, { life: 6, out: 2 });
  const marks = Object.fromEntries(ids(16).map((id, index) => [id, index < 6 ? "life" : index < 13 ? "jail" : "out"]));
  const result = settleStage(full, ids(16), { zones: marks });
  // Three were marked out but the day allows two, and the prison table of seven sends its best player up.
  assert.deepEqual(result.exiled, ["p15", "p16"]);
  assert.deepEqual(full.living, ["p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
  assert.equal(full.prison.length, 7);
  assert.equal(full.stage.kind, "prison");
});

test("one exiled player may take the trial once, returning on a pass and leaving on a failure", () => {
  const setup = () => {
    const game = createTournament(ids(9), { seats });
    settleStage(game, ids(9));
    useToken(game, game.token.holder, null);
    settleStage(game, game.stage.participants);
    return game;
  };
  const game = setup();
  assert.equal(game.day, 2);
  const [exiled] = game.exile;
  assert.ok(canTryTrial(game, exiled));
  assert.equal(canTryTrial(game, game.alive[0]), false);
  assert.ok(startTrial(game, exiled));
  assert.deepEqual(game.stage.participants, [exiled]);
  const alive = game.alive.length;
  settleStage(game, [exiled], { passed: true });
  assert.ok(game.alive.includes(exiled));
  assert.equal(game.alive.length, alive + 1);
  assert.equal(game.stage.kind, "main");
  assert.ok(game.stage.participants.includes(exiled));
  assert.equal(game.exile.some(id => canTryTrial(game, id)), false);

  const failed = setup();
  const [first, second] = failed.exile;
  assert.ok(startTrial(failed, first));
  settleStage(failed, [first], { passed: false });
  assert.ok(failed.out.some(entry => entry.id === first && entry.stage === "trial"));
  assert.equal(canTryTrial(failed, first), false);
  // The trial takes one challenger a day, so the next exile waits for the following day.
  assert.equal(canTryTrial(failed, second), false);
  const today = failed.day;
  for (let step = 0; step < 6 && failed.day === today; step += 1) {
    if (failed.token) useToken(failed, failed.token.holder, null);
    else settleStage(failed, failed.stage.participants);
  }
  assert.equal(failed.day, today + 1);
  assert.ok(failed.exile.includes(second));
  assert.ok(canTryTrial(failed, second));
});

test("a player who leaves is removed and the pending match is planned again", () => {
  const game = createTournament(ids(6), { seats });
  assert.equal(game.stage.participants.length, 6);
  assert.equal(dropPlayer(game, "p3"), true);
  assert.equal(game.stage.kind, "main");
  assert.deepEqual(game.stage.participants, ["p1", "p2", "p4", "p5", "p6"]);
  assert.ok(game.out.some(entry => entry.id === "p3" && entry.stage === "left"));
  const next = random(7);
  play(game, list => shuffled(list, next));
  assert.ok(game.champion && game.champion !== "p3");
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

test("practice rooms stay private and seat computers for games that need opponents", async t => {
  const now = Date.now();
  const request = await roomClient(t, () => now);
  await request("", { title: "연습", name: "혼자", mode: "nope" }, undefined, 400);
  await request("", { title: "연습", name: "혼자", mode: "practice", game: GAME_ID }, undefined, 400);
  const { state, token } = await request("", { title: "연습", name: "혼자", mode: "practice" }, undefined, 201);
  const path = "/" + state.code;
  assert.equal(state.mode, "practice");
  assert.deepEqual(await request(""), []);
  await request(path + "/join", { name: "친구" }, undefined, 409);

  await request(path + "/start", { game: "market", difficulty: "hard", botDifficulty: "random" }, token, 400);
  const unchanged = await request(path, undefined, token);
  assert.equal(unchanged.stage, "lobby");
  assert.equal(unchanged.players.length, 1);
  assert.equal(unchanged.settings.botDifficulty, "normal");
  let room = await request(path + "/start", { game: "market", difficulty: "hard", botDifficulty: "beginner" }, token);
  assert.equal(room.stage, "question");
  assert.equal(room.settings.difficulty, "hard");
  assert.equal(room.settings.botDifficulty, "beginner");
  assert.equal(room.players.length, 4);
  assert.deepEqual(room.players.map(player => player.bot), [false, true, true, true]);
  await request(path + "/leave", {}, token);

  const solo = await request("", { title: "연습", name: "혼자", mode: "practice" }, undefined, 201);
  room = await request("/" + solo.state.code + "/start", { game: GAME_ID }, solo.token);
  assert.equal(room.players.length, 1);
  assert.equal(room.settings.rounds, 1);
});

test("a finished practice game replays at a chosen difficulty in one request", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token } = await request("", { title: "연습", name: "혼자", mode: "practice" }, undefined, 201);
  const path = "/" + state.code;
  await request(path + "/replay", { difficulty: "hard" }, token, 409);

  let room = await request(path + "/start", { game: GAME_ID, difficulty: "easy" }, token);
  const firstMatch = room.matchId;
  await request(path + "/replay", { difficulty: "hard" }, token, 409);
  const value = room.puzzle.board.flat().reduce((count, stack) => count + stack, 0);
  await request(path + "/answer", { round: 0, gameIndex: 0, matchId: room.matchId, value }, token);
  now += 3000;
  room = await request(path, undefined, token);
  assert.equal(room.stage, "finished");
  assert.ok(room.players[0].totalScore > 0);

  await request(path + "/replay", { difficulty: "random" }, token, 400);
  await request(path + "/replay", {}, token, 400);
  assert.equal((await request(path, undefined, token)).stage, "finished");

  room = await request(path + "/replay", { difficulty: "hard" }, token);
  assert.equal(room.stage, "question");
  assert.notEqual(room.matchId, firstMatch);
  assert.equal(room.settings.game, GAME_ID);
  assert.equal(room.settings.difficulty, "hard");
  assert.equal(room.players[0].totalScore, 0);
  assert.equal(room.players[0].pieces, room.settings.startingPieces);
  assert.equal(room.players.length, 1);

  // A game with opponents seats its computers again at the room bot level. Circuit closes on its timers alone.
  const other = await request("", { title: "연습", name: "혼자", mode: "practice" }, undefined, 201);
  const otherPath = "/" + other.state.code;
  room = await request(otherPath + "/start", { game: "circuit", difficulty: "easy", botDifficulty: "expert" }, other.token);
  for (let step = 0; step < 60 && room.stage !== "finished"; step += 1) {
    now += 60000;
    room = await request(otherPath, undefined, other.token);
  }
  assert.equal(room.stage, "finished");
  room = await request(otherPath + "/replay", { difficulty: "normal" }, other.token);
  assert.equal(room.stage, "question");
  assert.equal(room.settings.game, "circuit");
  assert.equal(room.settings.difficulty, "normal");
  assert.deepEqual(room.players.map(player => player.bot), [false, true, true, true]);
  assert.equal(room.settings.botDifficulty, "expert");
  for (let step = 0; step < 60 && room.stage !== "finished"; step += 1) {
    now += 60000;
    room = await request(otherPath, undefined, other.token);
  }
  assert.equal(room.stage, "finished");
  const picker = await request(otherPath + "/rematch", {}, other.token);
  assert.equal(picker.settings.botDifficulty, "expert");
  room = await request(otherPath + "/start", { game: "boundary" }, other.token);
  assert.equal(room.settings.botDifficulty, "expert");
});

test("replay is refused outside practice rooms", async t => {
  const now = Date.now();
  const request = await roomClient(t, () => now);
  const owner = await request("", { title: "대기실", name: "방장", mode: "casual" }, undefined, 201);
  const path = "/" + owner.state.code;
  await request(path + "/start", { game: GAME_ID }, owner.token);
  await request(path + "/replay", { difficulty: "hard" }, owner.token, 409);
});

test("a wrong cube answer locks the terminal for twenty seconds and the last unsolved player ranks last", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const owner = await request("", { title: "큐브", name: "방장", mode: "casual" }, undefined, 201);
  const path = "/" + owner.state.code;
  const guest = await request(path + "/join", { name: "친구" }, undefined, 201);
  const third = await request(path + "/join", { name: "셋째" }, undefined, 201);
  let room = await request(path + "/start", { game: GAME_ID }, owner.token);
  const position = { round: 0, gameIndex: 0, matchId: room.matchId };
  const value = room.puzzle.board.flat().reduce((count, stack) => count + stack, 0);

  const wrong = await request(path + "/answer", { ...position, value: value + 1 }, owner.token);
  assert.equal(wrong.submitted, false);
  assert.equal(wrong.lockedUntil, now + 20000);
  await request(path + "/answer", { ...position, value }, owner.token, 409);
  now += 19999;
  await request(path + "/answer", { ...position, value }, owner.token, 409);
  room = await request(path + "/answer", { ...position, value }, guest.token);
  assert.equal(room.stage, "question");
  now += 1;
  room = await request(path + "/answer", { ...position, value }, owner.token);
  assert.equal(room.lockedUntil, undefined);
  // Two of three have solved it, so the round closes without the last player.
  assert.equal(room.stage, "countdown");
  await request(path + "/answer", { ...position, value }, third.token, 409);
  now += 3000;
  room = await request(path, undefined, owner.token);
  assert.equal(room.stage, "finished");
  const rank = Object.fromEntries(room.players.map(player => [player.name, player.solveRank]));
  assert.deepEqual(rank, { 방장: 2, 친구: 1, 셋째: null });
  const scores = Object.fromEntries(room.players.map(player => [player.name, player.totalScore]));
  assert.ok(scores.친구 > scores.방장 && scores.방장 > scores.셋째);
});

test("a tournament room runs day by day and an idle host still gets a champion", async t => {
  let now = Date.now();
  const request = await roomClient(t, () => now);
  const { state, token } = await request("", { title: "토너먼트", name: "방장", mode: "tournament" }, undefined, 201);
  const path = "/" + state.code;
  assert.equal(state.mode, "tournament");
  await request(path + "/start", {}, token, 409);
  for (let slot = 2; slot <= 6; slot += 1) await request(path + "/seats", { slot, occupied: true }, token);
  let room = await request(path + "/start", {}, token);
  assert.equal(room.stage, "interlude");
  assert.equal(room.tournament.stage.kind, "main");
  assert.equal(room.tournament.stage.gameId, "branch-choice");
  assert.equal(room.tournament.stage.participants.length, 6);
  await request(path + "/tournament", { type: "settle" }, token, 409);
  await request(path + "/tournament", { type: "nope" }, token, 400);

  const kinds = new Set();
  for (let step = 0; step < 60000 && !room.tournament?.champion; step += 1) {
    if (room.stage === "interlude") {
      const { token: pending, stage } = room.tournament;
      if (pending) {
        assert.equal(pending.holder, room.selfId);
        room = await request(path + "/tournament", { type: "token", target: pending.candidates[0] }, token);
      } else {
        kinds.add(stage.kind);
        room = await request(path + "/tournament", { type: "begin" }, token);
        if (room.stage !== "interlude") {
          assert.equal(room.playing, stage.participants.includes(room.selfId));
          assert.equal(room.players.filter(player => player.playing).length, stage.participants.length);
        }
      }
    } else if (room.stage === "finished") {
      room = await request(path + "/tournament", { type: "settle" }, token);
      assert.ok(room.tournament.lastResult.ranking.length);
    } else if (room.stage === "reveal") {
      room = await request(path + "/next", { round: room.round, gameIndex: room.gameIndex, matchId: room.matchId }, token);
    } else {
      now += 5000;
      room = await request(path, undefined, token);
    }
  }
  const game = room.tournament;
  assert.ok(game.champion, "the tournament finished");
  assert.equal(game.phase, "done");
  assert.equal(game.out.length, 5);
  assert.ok(kinds.has("main") && kinds.has("final"));
  assert.equal(game.standings[0], game.champion);
  room = await request(path + "/rematch", {}, token);
  assert.equal(room.stage, "lobby");
  assert.equal(room.tournament, undefined);
  assert.equal(room.players.length, 6);
});
