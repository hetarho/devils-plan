import assert from "node:assert/strict";
import test from "node:test";
import { either } from "./economy-either.mjs";
import { rectangles } from "./arena.mjs";
import { cardMatches } from "./private-cards.mjs";
import { advanceGarden, createGarden, gardenActor, gardenPending, gardenView, playGarden } from "../garden.mjs";
import {
  GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, gardenPlacement, gardenRivalLimit, gardenTerrain, parkCell, tileContact, validGardenTrim,
} from "../../public/garden-rules.js";

const poker = cardMatches["memory-hands"];
const seats = (count, bot = false) => Array.from({ length: count }, (_, index) => ({ id: "p" + index, name: "참가 " + index, bot }));
const base = { seed: 9041, difficulty: "normal", botDifficulty: "normal", rounds: 3, now: 0 };
const ok = (game, id, move, now = 5) => assert.equal(either.act(game, id, move, now), true, `${id} ${JSON.stringify(move)}`);
const no = (game, id, move, now = 5) => assert.equal(either.act(game, id, move, now), false, `${id} ${JSON.stringify(move)}`);
const points = game => Object.fromEntries(game.players.map(row => [row.id, row.points]));

// Everyone answers a numbered choice; `picks` maps an id to option 0 or 1, the rest take `other`.
// Choice 3 opens in steps, so the seats are asked again until nobody new can answer.
function vote(game, picks = {}, other = 1, now = 5) {
  const index = game.ballot;
  for (let asked = true; asked;) {
    asked = false;
    for (const row of game.players) {
      if (game.phase === "vote" && game.ballot === index && row.choices[index] === undefined) {
        asked = either.act(game, row.id, { type: "vote", choice: picks[row.id] ?? other }, now) || asked;
      }
    }
  }
}

function solveCubes(game, order, now = 100) {
  for (const id of order) ok(game, id, { type: "count", value: game.cubes.answer }, now);
}

// One rectangle problem: `id` buzzes and gives the right answer, then the two-second pause runs out.
function solveRectangle(game, id, now) {
  ok(game, id, { type: "buzz" }, now);
  ok(game, id, { type: "say", value: game.child.state.answer }, now + 1);
  if (game.child) either.advance(game, game.child.state.dueAt);
}

function untilVote(game, index) {
  for (let step = 0; step < 4000 && !(game.phase === "vote" && game.ballot === index) && !game.result; step += 1) {
    either.advance(game, (game.now = (game.now ?? 0) + 1000));
  }
  assert.equal(game.ballot, index);
}

test("Either Or opens at zero points, keeps ballots private and locks a wrong cube count for twenty seconds", () => {
  const game = either.create({ ...base, players: seats(4) });
  assert.deepEqual(Object.values(points(game)), [0, 0, 0, 0]);
  assert.match(either.view(game, "p0", 0).title, /선택 1/);
  assert.deepEqual(either.view(game, "p0", 0).groups[0].controls.map(item => item.label), ["성과금", "보험금"]);
  ok(game, "p0", { type: "vote", choice: 0 });
  no(game, "p0", { type: "vote", choice: 1 });
  const peer = JSON.stringify(either.view(game, "p1", 1));
  assert.ok(peer.includes("선택 완료") && !peer.includes("'성과금' 선택"));
  assert.equal(either.view(game, "watcher", 1).groups.length, 0);
  no(game, "watcher", { type: "vote", choice: 0 });
  vote(game);
  assert.equal(game.phase, "cubes");
  assert.deepEqual(Object.values(points(game)), [0, 0, 0, 0]);

  ok(game, "p3", { type: "count", value: game.cubes.answer + 1 }, 1000);
  no(game, "p3", { type: "count", value: game.cubes.answer }, 20999);
  assert.equal(either.view(game, "p3", 5000).entry, undefined);
  assert.match(either.view(game, "p3", 5000).help, /16초 뒤/);
  ok(game, "p2", { type: "count", value: game.cubes.answer }, 2000);
  ok(game, "p3", { type: "count", value: game.cubes.answer }, 21000);
  assert.equal(game.phase, "cubes");
  ok(game, "p0", { type: "count", value: game.cubes.answer }, 22000);
  // Three of four solved: the stage ends and the seat still counting is last in priority.
  assert.equal(game.phase, "vote");
  assert.deepEqual(game.rank, ["p2", "p3", "p0", "p1"]);
  assert.match(either.view(game, "p1", 22000).title, /선택 2/);
});

function throughRectangles(count, teamIds) {
  const game = either.create({ ...base, players: seats(count) });
  vote(game);
  solveCubes(game, game.players.slice(0, -1).map(row => row.id));
  vote(game, Object.fromEntries(teamIds.map(id => [id, 0])));
  return game;
}

test("choice 2 seats exact teams of three and choice 3 splits by the rectangle result", () => {
  const game = throughRectangles(8, ["p0", "p1", "p2", "p3", "p4", "p5", "p6"]);
  assert.equal(game.phase, "rectangles");
  const child = game.child.state;
  assert.equal(child.phase, "teams");
  assert.equal(child.tables, 2);
  no(game, "p7", { type: "join", team: 0 });
  for (const id of ["p0", "p1", "p2"]) ok(game, id, { type: "join", team: 0 });
  no(game, "p3", { type: "join", team: 0 });
  no(game, "p0", { type: "join", team: 1 });
  ok(game, "p3", { type: "join", team: 1 });
  ok(game, "p4", { type: "join", team: 1 });
  assert.equal(child.phase, "teams");
  ok(game, "p5", { type: "join", team: 1 });
  // p6 chose a team but no third table of three can form: the game starts and p6 plays alone.
  assert.equal(child.phase, "race");
  assert.deepEqual(child.teams.map(unit => unit.members.length).sort(), [1, 1, 3, 3]);
  assert.equal(child.needed, 2);

  ok(game, "p4", { type: "buzz" }, 10);
  no(game, "p0", { type: "buzz" }, 11);
  ok(game, "p4", { type: "say", value: child.answer + 1 }, 12);
  no(game, "p3", { type: "buzz" }, 13);
  solveRectangle(game, "p1", 20);
  solveRectangle(game, "p1", 3000);
  no(game, "p0", { type: "buzz" }, 6000);
  solveRectangle(game, "p7", 6000);
  solveRectangle(game, "p7", 9000);
  assert.equal(game.phase, "captain");
  assert.deepEqual(points(game), { p0: 0, p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: -3, p7: 7 });

  ok(game, "p0", { type: "captain", target: "p0" });
  no(game, "p0", { type: "captain", target: "p1" });
  no(game, "p6", { type: "captain", target: "p6" });
  no(game, "p3", { type: "captain", target: "p0" });
  for (const id of ["p1", "p2"]) ok(game, id, { type: "captain", target: "p1" });
  for (const id of ["p3", "p4", "p5"]) ok(game, id, { type: "captain", target: "p5" });
  assert.equal(game.phase, "vote");
  assert.deepEqual(game.squads.map(squad => squad.captain), ["p1", "p5"]);
  // The broadcast order: the winning team chooses first, then the losing captain. Both team results are revealed
  // together, and only then do the solo seats choose.
  assert.match(either.view(game, "p0", 0).title, /선택 3-1/);
  for (const id of ["p5", "p6"]) {
    assert.equal(either.view(game, id, 0).groups.length, 0);
    assert.match(either.view(game, id, 0).help, /승리 팀이 선택 3-1/);
    no(game, id, { type: "vote", choice: 0 });
  }
  // Winning team: two of three pick 독식.
  for (const [id, choice] of [["p0", 0], ["p1", 0], ["p2", 1]]) ok(game, id, { type: "vote", choice });
  assert.deepEqual(points(game), { p0: 0, p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: -3, p7: 7 }, "nothing is revealed yet");
  assert.match(either.view(game, "p5", 0).title, /선택 3-2/);
  assert.equal(either.view(game, "p3", 0).groups.length, 0);
  for (const id of ["p3", "p6"]) no(game, id, { type: "vote", choice: 0 });
  // Losing team: the captain alone picks 질책.
  ok(game, "p5", { type: "vote", choice: 1 });
  assert.deepEqual(points(game), { p0: 1, p1: 5, p2: 1, p3: -2, p4: -2, p5: 0, p6: -3, p7: 7 });
  assert.match(either.view(game, "p6", 0).title, /선택 3-3/);
  // Solo seats: one 도전, one 안전.
  vote(game, { p6: 1, p7: 0 });
  assert.deepEqual(points(game), { p0: 1, p1: 5, p2: 1, p3: -2, p4: -2, p5: 0, p6: -4, p7: 7 });
  assert.deepEqual(game.awards, { p7: 3 });
  assert.equal(game.ballot, 3);
});

test("devotion, sacrifice and a contested extra duel follow the choice 3 table", () => {
  const game = throughRectangles(8, ["p0", "p1", "p2", "p3", "p4", "p5"]);
  for (const id of ["p0", "p1", "p2"]) ok(game, id, { type: "join", team: 0 });
  for (const id of ["p3", "p4", "p5"]) ok(game, id, { type: "join", team: 1 });
  for (const now of [10, 3000]) solveRectangle(game, "p2", now);
  for (const now of [6000, 9000]) solveRectangle(game, "p6", now);
  either.advance(game, 60000);
  // Nobody voted for a captain: the member with the most correct answers stands, then priority order.
  assert.deepEqual(game.squads.map(squad => squad.captain), ["p2", "p3"]);
  vote(game, { p0: 1, p1: 1, p2: 0, p3: 0, p6: 0, p7: 0 });
  assert.deepEqual(points(game), { p0: 3, p1: 3, p2: 1, p3: -3, p4: 0, p5: 0, p6: 7, p7: -3 });
  assert.equal(game.phase, "duel");
  assert.deepEqual(game.child.state.seats.map(seat => seat.id), ["p6", "p7"]);
  no(game, "p0", { type: "buzz" }, 61000);
  assert.ok(either.view(game, "p0", 61000).title.includes("추가 대결"));
  solveRectangle(game, "p7", 61000);
  assert.deepEqual(game.awards, { p7: 3 });
  assert.equal(points(game).p6, 4);
  assert.equal(points(game).p7, -3);
  assert.equal(game.ballot, 3);
});

test("choice 4 needs a strict majority, choice 5 trades five points for a private preview", () => {
  const game = throughRectangles(4, []);
  solveRectangle(game, "p0", 10);
  solveRectangle(game, "p0", 3000);
  solveRectangle(game, "p1", 6000);
  solveRectangle(game, "p1", 9000);
  vote(game);
  assert.deepEqual(points(game), { p0: 6, p1: 6, p2: -4, p3: -4 });
  assert.match(either.view(game, "p0", 0).groups[0].controls[0].detail, /과반\(3명 이상\)/);
  vote(game, { p0: 0, p1: 0 });
  assert.equal(game.prize, false);
  assert.deepEqual(points(game), { p0: 6, p1: 6, p2: 1, p3: 1 });
  vote(game, { p3: 1 }, 0);
  assert.deepEqual(points(game), { p0: 11, p1: 11, p2: 6, p3: 1 });
  assert.equal(game.phase, "garden");
  assert.equal(either.view(game, "p3", 0).garden.seats.find(seat => seat.id === "p3").informed, true);
  assert.equal(either.view(game, "p0", 0).garden.seats.find(seat => seat.id === "p3").informed, undefined);
  // Lowest points drafts first; ties go to the better cube priority.
  assert.deepEqual(game.garden.draftOrder.map(seat => seat.id), ["p3", "p2", "p0", "p1"]);
});

test("the public-good token is won with a majority and pays no points", () => {
  const game = throughRectangles(4, []);
  for (const [id, now] of [["p0", 10], ["p0", 3000], ["p1", 6000], ["p1", 9000]]) solveRectangle(game, id, now);
  vote(game);
  vote(game, { p0: 0, p1: 0, p2: 0 });
  assert.equal(game.prize, true);
  assert.deepEqual(points(game), { p0: 6, p1: 6, p2: -4, p3: 1 });
});

test("the park keeps 114 squares and the seven broadcast tile numbers", () => {
  const cells = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, index) => parkCell(index % PARK_WIDTH, Math.floor(index / PARK_WIDTH)));
  assert.equal(cells.filter(Boolean).length, 114);
  assert.deepEqual(GARDEN_TILES.map(tile => tile.value), [3, 4, 6, 7, 9, 11, 13]);
  assert.deepEqual([2, 4, 8, 16].map(gardenRivalLimit), [1, 2, 5, 9]);
});

test("a defender may cut two touching squares but not the number, a middle gap or a split", () => {
  assert.equal(validGardenTrim(4, [3]), true);
  assert.equal(validGardenTrim(4, [2, 3]), true);
  assert.equal(validGardenTrim(4, [0]), false, "numbered square");
  assert.equal(validGardenTrim(4, [1, 3]), false, "the two squares must touch");
  assert.equal(validGardenTrim(4, [1]), false, "splits the tile");
  assert.equal(validGardenTrim(9, [1, 2]), true);
  assert.equal(validGardenTrim(9, [0, 1, 2]), false, "three squares");
  assert.equal(validGardenTrim(9, [4]), false, "a hole in the middle");
  assert.equal(validGardenTrim(13, [6]), false, "a hole in the middle");
  assert.equal(validGardenTrim(13, [1, 6]), true, "a notch that reaches the edge");
});

const gardenSeats = (count, scores = []) => seats(count).map((seat, index) => ({ ...seat, priority: index + 1, gameScores: [scores[index] ?? 0] }));
const plant = (game, id, move) => assert.equal(playGarden(game, id, move, 1), true, `${id} ${JSON.stringify(move)}`);

test("garden choices 6 to 8 are sealed together and scored as on the show", () => {
  const game = createGarden(gardenSeats(4, [3, 0, 0, 5]), 42, "normal", 0);
  // Lowest score first, priority breaks the tie.
  assert.deepEqual(game.draftOrder.map(seat => seat.id), ["p1", "p2", "p0", "p3"]);
  assert.equal(playGarden(game, "p0", { action: "choose", tile: 3 }, 1), false);
  assert.equal(playGarden(game, "p1", { action: "choose", tile: 5 }, 1), false);
  plant(game, "p1", { action: "choose", tile: 4 });
  plant(game, "p2", { action: "choose", tile: 3 });
  plant(game, "p0", { action: "choose", tile: 3 });
  plant(game, "p3", { action: "choose", tile: 4 });
  assert.equal(game.phase, "stance");
  const turn = game.turn;
  plant(game, "p3", { action: "decide", value: "attack" });
  plant(game, "p0", { action: "decide", value: "attack" });
  assert.equal(game.turn, turn, "sealed choices do not move the turn");
  assert.equal(gardenView(game, "p0").seats.find(seat => seat.id === "p3").stance, undefined);
  assert.equal(gardenView(game, "p3").seats.find(seat => seat.id === "p3").stance, "attack");
  assert.deepEqual(gardenView(game, "p1").pending, ["p1", "p2"]);
  assert.equal(gardenView(game, "p1").activeId, "p1");
  assert.equal(gardenView(game, "p0").activeId, null);
  assert.equal(gardenView(game, "watcher").activeId, null);
  plant(game, "p1", { action: "decide", value: "defend" });
  plant(game, "p2", { action: "decide", value: "defend" });
  assert.equal(game.phase, "alliance");
  plant(game, "p0", { action: "decide", value: "pair" });
  plant(game, "p1", { action: "decide", value: "pair" });
  plant(game, "p2", { action: "decide", value: "rival" });
  plant(game, "p3", { action: "decide", value: "rival" });
  // Only two seats chose partners, so they are paired on the spot.
  assert.equal(game.phase, "equipment");
  assert.equal(gardenView(game, "p3").seats.find(seat => seat.id === "p0").partner, "p1");
  plant(game, "p0", { action: "decide", value: "manholes" });
  plant(game, "p1", { action: "decide", value: "tree" });
  plant(game, "p2", { action: "decide", value: "tree" });
  plant(game, "p3", { action: "decide", value: "manholes" });
  // Manholes go down first, then trees; both in tile order (number, then priority): p0(3) p2(3) p1(4) p3(4).
  assert.equal(game.phase, "install");
  assert.deepEqual(game.install.map(item => [item.seat.id, item.kind]),
    [["p0", "plus"], ["p0", "minus"], ["p3", "plus"], ["p3", "minus"], ["p2", "tree"], ["p1", "tree"]]);
  plant(game, "p0", { action: "install", x: 2, y: 1 });
  plant(game, "p0", { action: "install", x: 9, y: 8 });
  plant(game, "p3", { action: "install", x: 8, y: 5 });
  plant(game, "p3", { action: "install", x: 8, y: 6 });
  assert.equal(playGarden(game, "p2", { action: "install", x: 2, y: 1 }, 1), false, "no tree on a manhole");
  plant(game, "p2", { action: "install", x: 5, y: 5 });
  plant(game, "p1", { action: "install", x: 10, y: 3 });
  assert.equal(game.phase, "place");
  assert.deepEqual(game.order.map(seat => seat.id), ["p0", "p2", "p1", "p3"]);
  // p0 attacks with tile 3 over the +1 manhole: 3 x 2 + 1.
  plant(game, "p0", { action: "place", x: 2, y: 1, rotation: 0 });
  assert.equal(game.seats[0].points, 7);
  assert.equal(playGarden(game, "p2", { action: "place", x: 3, y: 1, rotation: 0 }, 1), false, "overlap");
  assert.equal(playGarden(game, "p2", { action: "place", x: 5, y: 5, rotation: 0 }, 1), false, "grass on a tree");
  plant(game, "p2", { action: "pass" });
  // p1 defends tile 4 (@## / ..#) with the corner cut off, touching p0's tile along one edge.
  assert.equal(playGarden(game, "p1", { action: "place", x: 4, y: 1, rotation: 0, trim: [2] }, 1), false, "illegal cut");
  plant(game, "p1", { action: "place", x: 4, y: 1, rotation: 0, trim: [3] });
  assert.equal(game.seats[1].points, 4);
  assert.equal(playGarden(game, "p3", { action: "place", x: 7, y: 5, rotation: 0, trim: [1] }, 1), false, "attackers cannot cut");
  // p3 attacks tile 4 over both manholes: 4 x 2 + 1 - 1, and is one of three placed (limit 2) so no check bonus.
  plant(game, "p3", { action: "place", x: 7, y: 4, rotation: 1 });
  assert.equal(game.seats[3].points, 8);
  assert.equal(game.rivalBonus, false);
  assert.equal(game.phase, "share");
  assert.equal(game.shares[0].points, tileContact(game.placements[0], game.placements[1]));
  assert.equal(game.shares[0].points, 1);
  plant(game, "p0", { action: "share-offer", points: 0 });
  plant(game, "p1", { action: "share-accept" });
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.seats.map(seat => seat.points), [8, 4, 0, 8]);
});

test("the check bonus needs my own placement and at most nine-sixteenths of the table placed", () => {
  const game = createGarden(gardenSeats(4), 7, "normal", 0);
  for (const seat of game.draftOrder.slice()) plant(game, seat.id, { action: "choose", tile: 3 });
  for (const [index, seat] of game.seats.entries()) plant(game, seat.id, { action: "decide", value: index === 3 ? "attack" : "defend" });
  for (const seat of game.seats) plant(game, seat.id, { action: "decide", value: "rival" });
  for (const seat of game.seats) plant(game, seat.id, { action: "decide", value: "tree" });
  for (const [index, seat] of game.seats.entries()) plant(game, seat.id, { action: "install", x: 2 + index, y: 0 });
  plant(game, "p0", { action: "place", x: 1, y: 2, rotation: 0 });
  plant(game, "p1", { action: "place", x: 4, y: 2, rotation: 0 });
  plant(game, "p2", { action: "pass" });
  plant(game, "p3", { action: "pass" });
  assert.equal(game.phase, "finished");
  // Two of four placed (limit 2): placed checkers get 3 + 5, a failed checker 0, a failed attacker -4.
  assert.deepEqual(game.seats.map(seat => seat.points), [8, 8, 0, -4]);
});

test("a ring square lets a tree through but still occupies its square", () => {
  const features = [{ x: 5, y: 4, kind: "tree" }];
  const terrain = gardenTerrain(features, []);
  assert.equal(gardenPlacement(9, 0, 4, 3, terrain).valid, true, "the ring of tile 9 sits over the tree");
  assert.equal(gardenPlacement(9, 0, 5, 3, terrain).valid, false, "grass may not");
  const placed = gardenTerrain([], [{ tile: 11, rotation: 0, x: 2, y: 2, trim: [] }]);
  assert.equal(placed.get(3 * PARK_WIDTH + 3), "ring");
  assert.equal(gardenPlacement(3, 0, 3, 3, placed).valid, false, "no tile may reuse a ring square");
});

test("partners pair by mutual request and leftovers are matched in placement order when the clock ends", () => {
  const game = createGarden(gardenSeats(6), 3, "normal", 0);
  for (const seat of game.draftOrder.slice()) plant(game, seat.id, { action: "choose", tile: 6 });
  for (const seat of game.seats) plant(game, seat.id, { action: "decide", value: "defend" });
  for (const seat of game.seats) plant(game, seat.id, { action: "decide", value: seat.id === "p5" ? "rival" : "pair" });
  assert.equal(game.phase, "pairing");
  const turn = game.turn;
  assert.equal(playGarden(game, "p5", { action: "propose", target: "p0" }, 1), false, "a checker has no partner to ask");
  assert.equal(playGarden(game, "p0", { action: "propose", target: "p5" }, 1), false);
  assert.equal(playGarden(game, "p0", { action: "propose", target: "p0" }, 1), false);
  plant(game, "p0", { action: "propose", target: "p3" });
  assert.equal(gardenView(game, "p3").seats.find(seat => seat.id === "p0").asksMe, true);
  assert.equal(gardenView(game, "p1").seats.find(seat => seat.id === "p0").asksMe, undefined);
  plant(game, "p3", { action: "propose", target: "p0" });
  assert.equal(gardenView(game, "watcher").seats.find(seat => seat.id === "p0").partner, "p3");
  assert.equal(game.turn, turn);
  assert.deepEqual(gardenPending(game).map(seat => seat.id), ["p1", "p2", "p4"]);
  advanceGarden(game, game.dueAt);
  assert.equal(game.phase, "equipment");
  assert.deepEqual(game.pairs.map(pair => [pair.first.id, pair.second.id]), [["p0", "p3"], ["p1", "p2"]]);
  assert.equal(game.seats[4].partner, undefined, "the odd seat plays on without a partner");
  assert.equal(gardenActor(game), undefined);

  const four = createGarden(gardenSeats(4), 3, "normal", 0);
  for (const seat of four.draftOrder.slice()) assert.equal(playGarden(four, seat.id, { action: "choose", tile: 6 }, 1), true);
  for (const value of ["defend", "pair"]) for (const seat of four.seats) assert.equal(playGarden(four, seat.id, { action: "decide", value }, 1), true);
  assert.equal(playGarden(four, "p1", { action: "propose", target: "p2" }, 1), true);
  assert.equal(playGarden(four, "p2", { action: "propose", target: "p1" }, 1), true);
  // The last two partners have nobody else to ask.
  assert.equal(four.phase, "equipment");
  assert.deepEqual(four.pairs.map(pair => [pair.first.id, pair.second.id]), [["p1", "p2"], ["p0", "p3"]]);
});

function throughGarden(count, pieces, extra = {}) {
  const game = either.create({ ...base, players: seats(count), pieces, ...extra });
  vote(game, { p0: 0, p1: 1, p2: 0, p3: 1 });
  solveCubes(game, game.players.slice(0, -1).map(row => row.id));
  vote(game);
  // Everyone plays alone; the first half of the table wins two problems each.
  let now = 10;
  for (const row of game.players.slice(0, Math.floor(count / 2))) {
    for (let hit = 0; hit < 2; hit += 1, now += 3000) solveRectangle(game, row.id, now);
  }
  vote(game);
  vote(game);
  vote(game, {}, 0);
  assert.equal(game.phase, "garden");
  const garden = game.garden;
  const move = (id, value) => ok(game, id, { type: "garden", gardenTurn: garden.turn, move: value }, now);
  for (const seat of garden.draftOrder.slice()) move(seat.id, { action: "choose", tile: 3 });
  for (const step of ["defend", "rival", "tree"]) for (const seat of garden.seats) move(seat.id, { action: "decide", value: step });
  for (const [index, seat] of garden.order.slice().entries()) move(seat.id, { action: "install", x: 2 + index, y: 0 });
  for (const seat of garden.order.slice()) move(seat.id, { action: "pass" });
  assert.equal(garden.phase, "finished");
  either.advance(game, game.dueAt);
  assert.equal(game.ballot, 8);
  return game;
}

test("choice 9 pools pieces through the tournament purse and refunds a short pool", () => {
  const purse = { p0: 2, p1: 1, p2: 0, p3: 3, p4: 1, p5: 1 };
  const spent = [];
  const hook = { available: id => purse[id] ?? 0, spend: id => { purse[id] -= 1; spent.push(id); } };
  const game = throughGarden(6, hook);
  const view = either.view(game, "p0", 0);
  assert.match(view.title, /선택 9 · 1명 또는 2명/);
  assert.deepEqual(view.groups[0].controls.map(item => item.label), ["1명 · 피스 0개 내기", "1명 · 피스 1개 내기", "1명 · 피스 2개 내기", "2명"]);
  no(game, "p0", { type: "vote", choice: 0, pieces: 3 });
  no(game, "p2", { type: "vote", choice: 0, pieces: 1 });
  ok(game, "p0", { type: "vote", choice: 0, pieces: 2 });
  ok(game, "p3", { type: "vote", choice: 0, pieces: 1 });
  vote(game);
  // Six seats need three pieces: 2 + 1 arrive, so only the last seat is eliminated.
  assert.equal(game.spared, true);
  assert.deepEqual(spent, ["p0", "p0", "p3"]);
  assert.equal(game.ballot, 9);

  const short = throughGarden(6, { available: id => purse[id] ?? 0, spend: id => spent.push("late " + id) });
  ok(short, "p3", { type: "vote", choice: 0, pieces: 2 });
  vote(short);
  assert.equal(short.spared, false);
  assert.equal(spent.length, 3, "a short pool spends nothing");

  const bare = throughGarden(6);
  assert.deepEqual(either.view(bare, "p0", 0).groups[0].controls.map(item => item.label), ["1명 · 피스 0개 내기", "2명"]);
  no(bare, "p0", { type: "vote", choice: 0, pieces: 1 });
});

test("choice 10 picks the ladder mode and the ladder alone decides the final ranking and rewards", () => {
  const game = throughGarden(6);
  vote(game);
  // Three of six is half: naming wins. (Four would be needed for the staircase.)
  vote(game, { p0: 0, p1: 0, p2: 0 });
  assert.equal(game.mode, "pick");
  assert.equal(game.phase, "poker");
  const child = game.child.state;
  // Points: solo winners 7 - 1 + 5 + 5 = 16, losers -3 - 1 + 5 + 5 = 6; priority breaks the ties.
  assert.deepEqual(child.ladder, ["p0", "p1", "p2", "p3", "p4", "p5"]);
  assert.equal(child.challenger, "p4");
  assert.deepEqual(either.view(game, "p4", 0).groups[0].controls.map(item => item.action.target), ["p0", "p1", "p2", "p3"]);
  no(game, "p5", { type: "name", target: "p0" });
  ok(game, "p4", { type: "name", target: "p0" });
  assert.deepEqual(child.duel, ["p4", "p0"]);
  either.advance(game, child.dueAt);
  assert.equal(child.phase, "mark");
  const [best, worst] = rankedPairs(child);
  for (const index of best) ok(game, "p4", { type: "mark", index });
  for (const index of worst) ok(game, "p0", { type: "mark", index });
  ok(game, "p4", { type: "lock" });
  ok(game, "p0", { type: "lock" });
  // The challenger climbs one step and the named loser drops one step.
  assert.deepEqual(child.ladder, ["p1", "p0", "p2", "p4", "p3", "p5"]);
  either.advance(game, child.dueAt);
  assert.equal(child.phase, "pick");
  assert.equal(child.challenger, "p4");
  assert.deepEqual(child.options, ["p1", "p2"], "the same opponent cannot be named twice");
  ok(game, "p4", { type: "name", target: "p2" });
  either.advance(game, child.dueAt);
  const [strong, weak] = rankedPairs(child);
  for (const index of weak) ok(game, "p4", { type: "mark", index });
  for (const index of strong) ok(game, "p2", { type: "mark", index });
  ok(game, "p4", { type: "lock" });
  ok(game, "p2", { type: "lock" });
  assert.deepEqual(child.pieces, { p2: 1 }, "a named seat that wins earns one piece");
  for (let step = 0; step < 400 && game.phase === "poker"; step += 1) either.advance(game, child.dueAt ?? 0);
  // p5 and p3 (new to the bottom two) run out their clocks: the lowest open name is called for them and they
  // lose without a hand, so the ladder stands and the seats they named (p3, then p4) earn a piece each.
  assert.equal(game.phase, "token");
  assert.deepEqual(game.ladder, ["p1", "p0", "p2", "p4", "p3", "p5"]);
  assert.equal(either.view(game, "p0", 0).groups.length, 0);
  assert.deepEqual(either.view(game, "p1", 0).groups[0].controls.map(item => item.label), ["참가 2", "참가 4", "쓰지 않기"]);
  no(game, "p0", { type: "token", target: "p2" });
  no(game, "p1", { type: "token", target: "p5" });
  ok(game, "p1", { type: "token", target: "p2" });
  const { ranking, pieces, eliminated, zones, scores } = game.result;
  assert.deepEqual(ranking, ["p1", "p0", "p2", "p4", "p3", "p5"]);
  assert.deepEqual(eliminated, ["p3", "p5"]);
  assert.deepEqual(zones, { p1: "life", p0: "life", p2: "life", p4: "jail", p3: "out", p5: "out" });
  // Choice 1: p0 and p2 took 성과금 and live upstairs (p2 through the alliance token) for one piece each;
  // p1 took 보험금 but lives upstairs, p4 took 보험금 in the prison for two; defence wins add p2 +1, p3 +1, p4 +1.
  assert.deepEqual(pieces, { p0: 1, p2: 2, p3: 1, p4: 3 });
  assert.equal(scores.p1, 1);
  assert.equal(scores.p5, 0);
  assert.ok(ranking.every((id, index) => index === 0 || scores[ranking[index - 1]] > scores[id]));
  // p0 and p1 finished level on points: the ladder, not the points table, set the order.
  assert.equal(game.players.find(row => row.id === "p1").points, game.players.find(row => row.id === "p0").points);
  assert.equal(either.view(game, "watcher", 0).phase, "finished");
});

test("tournament stakes replace the scaled living-quarters and elimination counts", () => {
  const stakes = { life: 2, out: 3 };
  const opening = either.create({ ...base, players: seats(6), stakes });
  assert.match(either.view(opening, "p0", 0).groups[0].controls[0].detail, /상위 2명/);
  assert.match(either.view(either.create({ ...base, players: seats(6) }), "p0", 0).groups[0].controls[0].detail, /상위 2명/);
  assert.match(either.view(either.create({ ...base, players: seats(16) }), "p0", 0).groups[0].controls[0].detail, /상위 6명/);

  const purse = { p5: 3 };
  const game = throughGarden(6, { available: id => purse[id] ?? 0, spend: id => { purse[id] -= 1; } }, { stakes });
  assert.match(either.view(game, "p0", 0).title, /선택 9 · 2명 또는 3명/);
  ok(game, "p5", { type: "vote", choice: 0, pieces: 3 });
  vote(game);
  assert.equal(game.spared, true);
  assert.equal(purse.p5, 0);
  vote(game);
  assert.equal(game.mode, "stairs");
  const child = game.child.state;
  for (let step = 0; step < 400 && game.phase === "poker"; step += 1) either.advance(game, child.dueAt ?? 0);
  // Nobody marked a card, so each challenger lost and the points order stands: two upstairs, two (3 - 1 paid) out.
  assert.equal(game.phase, "token");
  assert.deepEqual(either.view(game, "p0", 0).groups[0].controls.map(item => item.label), ["참가 2", "참가 3", "쓰지 않기"]);
  ok(game, "p0", { type: "token", target: "p3" });
  assert.deepEqual(game.result.ranking, ["p0", "p1", "p2", "p3", "p4", "p5"]);
  assert.deepEqual(game.result.zones, { p0: "life", p1: "life", p2: "jail", p3: "life", p4: "out", p5: "out" });
  assert.deepEqual(game.result.eliminated, ["p4", "p5"]);
  // Choice 1: p0 took 성과금 upstairs (+1), p2 took 성과금 in the prison (0), p3 took 보험금 but was pulled upstairs (0).
  assert.deepEqual(game.result.pieces, { p0: 1 });

  // No eliminations: choice 9 still appears but takes no pieces and spares nobody.
  const safe = throughGarden(5, { available: () => 4, spend: () => assert.fail("nothing to pay for") }, { stakes: { life: 2, out: 0 } });
  const ballot = either.view(safe, "p0", 0);
  assert.match(ballot.title, /선택 9 · 탈락 인원/);
  assert.deepEqual(ballot.groups[0].controls.map(item => item.label), ["피스 모으기", "그대로"]);
  assert.match(ballot.groups[0].controls[1].detail, /아무도 탈락하지 않아요/);
  no(safe, "p0", { type: "vote", choice: 0, pieces: 1 });
  vote(safe, {}, 0);
  assert.equal(safe.spared, false);
  vote(safe);
  for (let step = 0; step < 400 && safe.phase === "poker"; step += 1) either.advance(safe, safe.child.state.dueAt ?? 0);
  ok(safe, "p0", { type: "token", target: null });
  assert.deepEqual(safe.result.zones, { p0: "life", p1: "life", p2: "jail", p3: "jail", p4: "jail" });
  assert.deepEqual(safe.result.eliminated, []);

  // Counts that do not fit the table are clamped: first place is never eliminated and life + out never exceeds the seats.
  for (const [wish, wanted] of [
    [{ life: 9, out: 9 }, ["life", "out", "out", "out"]],
    [{ life: 9, out: 1 }, ["life", "life", "life", "out"]],
    [{ life: 0, out: 2 }, ["jail", "jail", "out", "out"]],
    [{ life: 1, out: -4 }, ["life", "jail", "jail", "jail"]],
  ]) {
    const table = throughGarden(4, undefined, { stakes: wish });
    vote(table);
    vote(table);
    for (let step = 0; step < 400 && table.phase === "poker"; step += 1) either.advance(table, table.child.state.dueAt ?? 0);
    // The alliance token only appears when first place lives upstairs and somebody is bound for the prison.
    assert.equal(table.phase, wanted[0] === "life" && wanted.includes("jail") ? "token" : "finished", JSON.stringify(wish));
    if (table.phase === "token") ok(table, "p0", { type: "token", target: null });
    const { ranking, zones, eliminated } = table.result;
    assert.deepEqual(ranking, ["p0", "p1", "p2", "p3"]);
    assert.deepEqual(ranking.map(id => zones[id]), wanted, JSON.stringify(wish));
    assert.deepEqual(eliminated, ranking.filter(id => zones[id] === "out"));
  }
});

test("a seat leaving while the alliance token is pending cannot stall the table", () => {
  const table = () => {
    const game = throughGarden(6, undefined, { stakes: { life: 3, out: 2 } });
    vote(game);
    vote(game);
    for (let step = 0; step < 400 && game.phase === "poker"; step += 1) either.advance(game, game.child.state.dueAt ?? 0);
    assert.equal(game.phase, "token");
    assert.deepEqual(either.view(game, "p0", 0).groups[0].controls.map(item => item.label), ["참가 3", "쓰지 않기"]);
    return game;
  };
  // The only prison-bound seat walks out: nobody is left to rescue, so the match settles at once.
  const first = table();
  either.leave(first, "p3", 1);
  assert.deepEqual(first.result.ranking, ["p0", "p1", "p2", "p4", "p5", "p3"]);
  assert.deepEqual(first.result.zones, { p0: "life", p1: "life", p2: "life", p4: "out", p5: "out", p3: "left" });
  // First place walks out holding the token: it goes unused and that seat ranks last.
  const second = table();
  either.leave(second, "p0", 1);
  assert.deepEqual(second.result.ranking, ["p1", "p2", "p3", "p4", "p5", "p0"]);
  assert.deepEqual(second.result.zones, { p1: "life", p2: "life", p3: "life", p4: "out", p5: "out", p0: "left" });
  assert.equal(second.result.scores.p0, 0);
});

// Independent hand evaluator: [category, ...tiebreak ranks], compared left to right.
function strength(cards) {
  const ranks = cards.map(card => card.rank).sort((a, b) => b - a);
  const counts = [...new Set(ranks)].map(rank => [ranks.filter(value => value === rank).length, rank]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const flush = cards.every(card => card.suit === cards[0].suit);
  const wheel = ranks.join() === "14,5,4,3,2";
  const straight = counts.length === 5 && (ranks[0] - ranks[4] === 4 || wheel);
  const shape = counts.map(([count]) => count).join("");
  const category = straight && flush ? 8 : shape === "41" ? 7 : shape === "32" ? 6 : flush ? 5 : straight ? 4 :
    shape === "311" ? 3 : shape === "221" ? 2 : shape === "2111" ? 1 : 0;
  return [category, ...(straight ? [wheel ? 5 : ranks[0]] : counts.map(([, rank]) => rank))];
}
const stronger = (a, b) => {
  const at = a.findIndex((value, index) => value !== b[index]);
  return at === -1 ? 0 : a[at] - b[at];
};
function rankedPairs(state) {
  const pairs = [];
  for (let a = 0; a < 16; a += 1) for (let b = a + 1; b < 16; b += 1) pairs.push([a, b]);
  const worth = pair => strength([...state.shared, ...pair.map(index => state.open[index])]);
  pairs.sort((a, b) => stronger(worth(b), worth(a)));
  assert.ok(stronger(worth(pairs[0]), worth(pairs.at(-1))) > 0);
  return [pairs[0], pairs.at(-1)];
}

function duel(game, winner, now) {
  poker.advance(game, game.dueAt);
  assert.equal(game.phase, "mark");
  const [best, worst] = rankedPairs(game);
  for (const id of game.duel) {
    for (const index of id === winner ? best : worst) assert.equal(poker.act(game, id, { type: "mark", index }, now), true);
    assert.equal(poker.act(game, id, { type: "lock" }, now), true);
  }
  assert.equal(game.phase, "reveal");
  assert.equal(game.last.winner, winner);
  poker.advance(game, game.dueAt);
}

test("the staircase ladder replays the broadcast order of challengers and final ranks", () => {
  const names = ["장", "신", "김", "현", "원", "유", "홍", "규", "하", "오", "서", "스", "존", "재", "넉", "이"];
  const players = names.map(name => ({ id: name, name }));
  const game = poker.create({ ...base, players, initialLadder: names, ladderMode: "stairs" });
  const pairing = () => game.duel.join(" vs ");
  // Round 1: the fifteenth seat starts, draws the first set, wins the second and loses to the thirteenth.
  assert.equal(pairing(), "넉 vs 재");
  poker.advance(game, game.dueAt);
  for (const id of game.duel) {
    for (const index of [0, 1]) poker.act(game, id, { type: "mark", index }, 1);
    poker.act(game, id, { type: "lock" }, 1);
  }
  assert.equal(game.last.winner, null);
  assert.equal(game.set, 1);
  poker.advance(game, game.dueAt);
  assert.equal(pairing(), "넉 vs 재");
  duel(game, "넉", 2);
  assert.equal(game.set, 2);
  assert.equal(pairing(), "넉 vs 존");
  duel(game, "존", 3);
  // Round 2: the sixteenth seat, then round 3: the seat pushed down into fifteenth.
  assert.equal(pairing(), "이 vs 재");
  duel(game, "재", 4);
  assert.equal(pairing(), "재 vs 넉");
  duel(game, "재", 5);
  for (const rival of ["존", "스", "서"]) {
    assert.equal(pairing(), "재 vs " + rival);
    duel(game, "재", 6);
  }
  assert.equal(pairing(), "재 vs 오");
  duel(game, "오", 7);
  // 넉 fell back to fifteenth but has already had a run, so nobody new is left.
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.result.ranking, ["장", "신", "김", "현", "원", "유", "홍", "규", "하", "오", "재", "서", "스", "존", "넉", "이"]);
  assert.deepEqual(game.result.pieces, {});
  assert.equal(game.result.scores["장"], 1);
  assert.equal(game.result.scores["이"], 0);
});

test("memory poker shows sixteen cards for twenty seconds and hides marks from everyone else", () => {
  const players = seats(4);
  const game = poker.create({ ...base, players, initialLadder: players.map(row => row.id) });
  assert.equal(game.phase, "mode");
  assert.equal(poker.act(game, "watcher", { type: "mode", value: "pick" }, 1), false);
  for (const [index, row] of players.entries()) poker.act(game, row.id, { type: "mode", value: index < 2 ? "pick" : "stairs" }, 1);
  assert.equal(game.mode, "pick", "half of the table is enough for naming");
  assert.equal(game.challenger, "p2");
  assert.equal(poker.act(game, "p2", { type: "name", target: "p3" }, 2), false, "only higher ranks can be named");
  assert.equal(poker.act(game, "p2", { type: "name", target: "p1" }, 2), true);
  assert.equal(game.dueAt - 2, 20000);
  const open = poker.view(game, "watcher", 3).boards[1];
  assert.equal(open.cells.length, 16);
  assert.ok(open.cells.every(cell => /[♠♥♣♦]/.test(cell.symbol)));
  assert.deepEqual(open.cells.map(cell => cell.detail).join(""), "ABCDEFGHIJKLMNOP");
  poker.advance(game, game.dueAt);
  const hidden = poker.view(game, "p1", 3);
  assert.deepEqual(hidden.boards[1].cells.map(cell => cell.text).join(""), "ABCDEFGHIJKLMNOP");
  assert.ok(hidden.boards[1].cells.every(cell => !cell.symbol));
  assert.equal(hidden.boards[2].cells.length, 3);
  assert.equal(poker.act(game, "p0", { type: "mark", index: 0 }, 4), false);
  assert.equal(poker.act(game, "p2", { type: "mark", index: 5 }, 4), true);
  assert.ok(poker.view(game, "p2", 4).boards[1].cells[5].text.includes("내 말"));
  assert.equal(poker.view(game, "p2", 4).boards[1].cells[5].symbol, "marker");
  assert.equal(poker.view(game, "p1", 4).boards[1].cells[5].text, "F");
  assert.equal(poker.view(game, "p1", 4).boards[1].cells[5].symbol, undefined);
  assert.equal(poker.view(game, "watcher", 4).boards[1].cells[5].text, "F");
  assert.equal(poker.view(game, "watcher", 4).groups.length, 0);
  assert.ok(poker.view(game, "watcher", 4).boards[1].cells.every(cell => !cell.action));
  assert.equal(poker.view(game, "p2", 4).boards[1].cells.filter(cell => cell.action).length, 16);
  assert.equal(poker.act(game, "p2", { type: "mark", index: 9 }, 4), true);
  // With both markers down only those two squares stay clickable (to lift a marker); a third square is refused.
  assert.deepEqual(poker.view(game, "p2", 4).boards[1].cells.flatMap((cell, index) => cell.action ? [index] : []), [5, 9]);
  assert.equal(poker.act(game, "p2", { type: "mark", index: 1 }, 4), false);
  assert.deepEqual(poker.view(game, "p2", 4).groups[0].controls.map(item => item.action.type), ["lock"]);

  const stairs = poker.create({ ...base, players, initialLadder: players.map(row => row.id) });
  poker.act(stairs, "p0", { type: "mode", value: "pick" }, 1);
  poker.advance(stairs, stairs.dueAt);
  assert.equal(stairs.mode, "stairs", "one vote of four is not half");
  assert.deepEqual(stairs.duel, ["p2", "p1"]);
});

test("the engine's poker ranking agrees with an independent evaluator on every pair of a deal", () => {
  const players = seats(2);
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    const game = poker.create({ ...base, seed, players, initialLadder: ["p0", "p1"], ladderMode: "stairs" });
    duel(game, seed % 2 ? "p0" : "p1", 1);
    assert.deepEqual(game.result.ranking, seed % 2 ? ["p0", "p1"] : ["p1", "p0"]);
  }
  assert.ok(stronger(strength([{ rank: 14, suit: "a" }, { rank: 14, suit: "b" }, { rank: 9, suit: "a" }, { rank: 5, suit: "a" }, { rank: 2, suit: "a" }]),
    strength([{ rank: 14, suit: "c" }, { rank: 14, suit: "d" }, { rank: 8, suit: "a" }, { rank: 7, suit: "a" }, { rank: 6, suit: "a" }])) > 0);
});

const rect = { ...base, now: 0 };
function answer(game, id, now, value = game.answer) {
  assert.equal(rectangles.act(game, id, { type: "buzz" }, now), true);
  assert.equal(rectangles.act(game, id, { type: "say", value }, now + 1), true);
  rectangles.advance(game, game.dueAt);
}

test("standalone rectangles seat exact threes, end at half the units and rank winners by finishing order", () => {
  const game = rectangles.create({ ...rect, players: seats(7) });
  assert.equal(game.phase, "teams");
  assert.equal(game.tables, 2);
  for (const id of ["p0", "p1"]) assert.equal(rectangles.act(game, id, { type: "join", team: 0 }, 1), true);
  assert.equal(rectangles.act(game, "p2", { type: "join", team: 1 }, 1), true);
  assert.equal(rectangles.act(game, "p2", { type: "join", team: 0 }, 2), true, "a seat may move until its table is full");
  assert.equal(rectangles.act(game, "p0", { type: "join", team: 1 }, 3), false, "a full table is fixed");
  assert.equal(rectangles.act(game, "p3", { type: "join", team: "solo" }, 3), true);
  assert.equal(rectangles.act(game, "p4", { type: "join", team: 1 }, 3), true);
  assert.equal(game.phase, "teams");
  rectangles.advance(game, game.dueAt);
  // p4 sat alone at a table of three: everyone outside the full table plays solo. Five units, two winners needed.
  assert.equal(game.phase, "race");
  assert.deepEqual(game.teams.map(unit => unit.members.map(seat => seat.id).join("")), ["p0p1p2", "p3", "p4", "p5", "p6"]);
  assert.equal(game.needed, 2);
  assert.equal(game.deadline - game.raceAt, 300000);
  answer(game, "p6", 61000);
  answer(game, "p1", 64000);
  answer(game, "p6", 67000);
  assert.equal(rectangles.act(game, "p6", { type: "buzz" }, 70000), false, "winners leave the game");
  assert.equal(rectangles.act(game, "p5", { type: "buzz" }, 70000), true);
  rectangles.advance(game, 70000 + 10000);
  assert.equal(game.phase, "race", "ten silent seconds count as a wrong answer");
  assert.equal(rectangles.act(game, "p5", { type: "buzz" }, 81000), false);
  answer(game, "p2", 81000);
  assert.equal(game.phase, "finished");
  assert.deepEqual(game.result.ranking, ["p6", "p1", "p2", "p0", "p3", "p4", "p5"]);
  assert.deepEqual(game.result.scores, { p0: 1, p1: 1, p2: 1, p3: 0, p4: 0, p5: 0, p6: 1 });
  assert.ok(rectangles.view(game, "watcher").title);
});

test("the exile rectangle game keeps one-answer survival and the day one board rules", () => {
  const game = rectangles.create({ ...rect, players: seats(3), matchVariant: "exile" });
  assert.equal(game.phase, "race");
  assert.ok(game.numbers.every(value => value >= 0));
  answer(game, "p1", 10);
  assert.equal(rectangles.act(game, "p1", { type: "buzz" }, 3000), false);
  assert.equal(rectangles.act(game, "p0", { type: "buzz" }, 3000), true);
  assert.equal(rectangles.act(game, "p0", { type: "say", value: game.answer + 1 }, 3001), true);
  assert.equal(game.phase, "race");
  assert.equal(rectangles.act(game, "p0", { type: "buzz" }, 3100), false, "a wrong answer locks the seat for this board");
  answer(game, "p2", 3200);
  assert.deepEqual(game.result.ranking, ["p1", "p2", "p0"]);
  assert.deepEqual(game.result.scores, { p0: 0, p1: 1, p2: 1 });
});

test("some rectangle boards have no matching rectangle, so zero is a correct answer", () => {
  let zero;
  for (let seed = 1; seed < 400 && !zero; seed += 1) {
    const game = rectangles.create({ ...rect, seed, players: seats(1) });
    if (game.answer === 0) zero = game;
  }
  assert.ok(zero, "a board with answer 0 exists");
  answer(zero, "p0", 5, 0);
  assert.equal(zero.teams[0].score, 1);
});

test("an untouched rectangle table ends after two silent boards instead of looping forever", () => {
  const game = rectangles.create({ ...rect, players: seats(2) });
  for (let step = 0; step < 20 && !game.result; step += 1) rectangles.advance(game, game.dueAt);
  assert.ok(game.result);
  assert.equal(game.round, 2);
});

test("a seat that leaves Either Or mid-game is ranked last and the table plays on", () => {
  const game = either.create({ ...base, players: [...seats(2), ...seats(5, true).slice(2)] });
  vote(game);
  either.leave(game, "p1", 10);
  assert.equal(game.phase, "cubes");
  no(game, "p1", { type: "count", value: game.cubes.answer }, 11);
  let now = 0;
  for (let step = 0; step < 6000 && !game.result; step += 1) {
    now += 1000;
    either.advance(game, now);
    const view = either.view(game, "p0", now);
    if (game.phase === "cubes" && view.entry) either.act(game, "p0", { type: "count", value: game.cubes.answer }, now);
    assert.ok(either.view(game, "p1", now).title);
  }
  assert.ok(game.result, "ended in " + game.phase);
  assert.equal(game.result.ranking.at(-1), "p1");
  assert.equal(game.result.ranking.length, 5);
  assert.equal(game.result.scores.p1, 0);
  assert.equal(game.result.zones.p1, "left");
});

test("bot tables finish Either Or at every supported size with a strict ranking", () => {
  for (const count of [2, 3, 5, 9, 16]) {
    const players = seats(count, true);
    const game = either.create({ ...base, seed: 300 + count, players });
    let now = 0;
    const phases = new Set();
    for (let step = 0; step < 9000 && !game.result; step += 1) {
      now += 1000;
      either.advance(game, now);
      phases.add(game.phase);
      assert.ok(either.view(game, "p0", now).title);
      assert.ok(either.view(game, "watcher", now).title);
    }
    assert.ok(game.result, `${count} seats ended in ${game.phase}`);
    for (const phase of ["vote", "cubes", "rectangles", "garden", "poker"]) assert.ok(phases.has(phase), `${count} seats skipped ${phase}`);
    const { ranking, scores, eliminated } = game.result;
    assert.deepEqual([...ranking].sort(), players.map(row => row.id).sort());
    assert.ok(ranking.every((id, index) => index === 0 || scores[ranking[index - 1]] > scores[id]));
    assert.ok(eliminated.length <= (count >= 5 ? 2 : 1));
    assert.ok(game.players.every(row => row.choices.length === 10));
  }
});

test("the standings stay on the table only while a vote is open", () => {
  const game = either.create({ ...base, players: seats(16) });
  const standings = (viewer, now = 0) => either.view(game, viewer, now).boards.find(board => board.label === "승점 현황");
  for (const viewer of ["p0", "p15", "watcher"]) {
    assert.equal(standings(viewer).keep, true, viewer);
    assert.equal(standings(viewer).style, "standings");
  }
  assert.equal(standings("p0").cells.length, 16, "every seat's points stay in view at the largest table");
  assert.match(standings("p0").cells[0].detail, /^0점/);
  vote(game);
  assert.equal(game.phase, "cubes");
  assert.equal(standings("p0", 100).keep, undefined, "the records go back to the game information outside a vote");
  assert.notEqual(standings("p0", 100).style, "standings");
});
