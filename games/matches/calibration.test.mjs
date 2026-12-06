import assert from "node:assert/strict";
import test from "node:test";
import { BOT, relativeRank, seatPlayers, winShare } from "../calibration/harness.mjs";

test("the calibration relative rank shares tied places", () => {
  assert.equal(relativeRank({ [BOT]: 1, r1: 0 }), 1);
  assert.equal(relativeRank({ [BOT]: 0, r1: 1 }), 0);
  // Three seats with a tie: the bot beats one seat and ties the other.
  assert.equal(relativeRank({ [BOT]: .5, r1: .5, r2: 0 }), .75);
  assert.equal(winShare({ [BOT]: .5, r1: .5, r2: 0 }), .5);
  // Everyone tied: half of every other seat, and an equal share of first place.
  assert.equal(relativeRank({ [BOT]: .3, r1: .3, r2: .3, r3: .3 }), .5);
  assert.equal(winShare({ [BOT]: .3, r1: .3, r2: .3, r3: .3 }), .25);
});

test("a one-on-one relative rank is the win rate with draws counting half", () => {
  const matches = [{ [BOT]: 1, r1: 0 }, { [BOT]: 0, r1: 1 }, { [BOT]: .5, r1: .5 }, { [BOT]: 1, r1: .2 }];
  const wins = 2;
  const draws = 1;
  const mean = matches.reduce((total, scores) => total + relativeRank(scores), 0) / matches.length;
  assert.equal(mean, (wins + draws / 2) / matches.length);
});

test("the bot seat index rotates with the match index", () => {
  for (let match = 0; match < 8; match += 1) {
    const players = seatPlayers(4, "normal", match);
    assert.equal(players.findIndex(player => player.id === BOT), match % 4);
    assert.deepEqual(players.filter(player => !player.bot).map(player => player.id), ["r1", "r2", "r3"]);
  }
});
