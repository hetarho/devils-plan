// Bot level calibration (GAMES-20): one bot seat against reference seats over seeded matches, per bot level.
// Usage: node games/calibration/simulate.mjs <game> [--matches 400] [--seed 1] [--levels beginner,normal] [--seats N] [--variant V]
// --seats applies to registry adapters (games/matches/registry.mjs, run through harness.mjs), the room quiz
// adapters cube-count and flag-memory and the table adapter shelf; --variant to registry adapters only.
// Not part of `npm test`; a full run takes minutes. The output depends only on the arguments.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { BOT_LEVEL_IDS } from "../../public/bot-levels.js";
import { randomSource } from "../toolkit.mjs";
import { advanceGomoku, createGomoku, gomokuView, playGomoku } from "../gomoku.mjs";
import { advanceWallBoard, createWallBoard, playWallBoard, wallBoardView } from "../wall-board.mjs";
import { advanceRoulette, createRoulette, playTurn, rouletteMoveError, rouletteView } from "../roulette.mjs";
import { advanceHeavyTable, createHeavyTable, heavyTableView, playHeavyTable } from "../heavy-table.mjs";
import { createHeavyReference } from "./reference-heavy.mjs";
import { createGomokuReference } from "./reference-gomoku.mjs";
import { createRouletteReference } from "./reference-roulette.mjs";
import { createWallReference } from "./reference-wall.mjs";
import { createGameQuiz, memoryDuration } from "../engine.mjs";
import { planBotAnswers } from "../bots.mjs";
import { createCubeReference, createFlagReference } from "./reference-quiz.mjs";
import { createGemReference, createHitReference } from "./reference-cards-trade.mjs";
import { createAuctionReference, createMarketReference } from "./reference-market-auction.mjs";
import { createRectReference, createSpotReference } from "./reference-arena-races.mjs";
import { createJanggiReference, createLinkReference } from "./reference-arena-duels.mjs";
import { createPiggyReference, createWordReference } from "./reference-bluff-word.mjs";
import { createEquationReference, createGradationReference } from "./reference-duels.mjs";
import { createPieceReference, createSymmetryReference } from "./reference-pieces.mjs";
import { createCardMemoryReference, createCodeReference } from "./reference-cards-memory.mjs";
import { createEitherReference } from "./reference-either.mjs";
import { createFenceReference, createTowerReference } from "./reference-logic.mjs";
import { BOT, meanInterval, playMatch, relativeRank, runRegistry, seatPlayers, winShare } from "./harness.mjs";

const steps = 20000;

// One adapter per game: create a table, let the server clock run, show a seat's view, act for a seat, read the outcome.
// outcome is 1 for a bot win, .5 for a shared win and 0 for a loss.
// A one-on-one bot seat leads in even matches and follows in odd ones.
const alternate = (adapter, game, players, seed, index) => adapter.lead(game, players, seed, index % 2 === 0);
// A registry adapter names its match in games/matches/registry.mjs and a reference factory; harness.mjs drives it.
// Optional: seats (calibration table), variant, settings for create, tick (ms), measure "rank" | "survival",
// scores(game) to override the outcome order, survived(game) and average(game) for survival.
const registry = (game, adapter) => ({ ...adapter, game, registry: true });
// A room quiz adapter replays a game of the room flow in server.mjs: play(level, seed, index, seats) returns the
// match scores by seat, and the bot's relative rank is read from them as in harness.mjs.
const quiz = (game, adapter) => ({ ...adapter, game, quiz: true });
// The room's piece ledger for one match: every seat starts with the room default of one piece (GAMES-6).
const startingPieces = (count = 1) => {
  const spent = new Map();
  return { available: id => count - (spent.get(id) ?? 0), spend: id => spent.set(id, (spent.get(id) ?? 0) + 1) };
};
// A registry adapter whose matches start from the room's piece ledger, fresh for each match.
const withPieces = adapter => Object.defineProperty(adapter, "settings", { get: () => ({ pieces: startingPieces() }), enumerable: true });
// A Rectangle Count table where every seat plays alone: the bot and every reference id a table can have (seatPlayers).
const everySeatSolo = adapter => Object.defineProperty(adapter, "settings",
  { get: () => ({ rectSolo: [BOT, ...Array.from({ length: 15 }, (_, index) => `r${index + 1}`)] }), enumerable: true });

// Rectangle Count places as scores: a winner scores above every seat that did not win, the earlier winner higher.
const rectPlaces = game => Object.fromEntries(game.seats.map(seat => {
  const team = game.teams.find(entry => entry.id === seat.team);
  return [seat.id, seat.left ? -1 : team.won ? 1000 - team.won : team.score];
}));

// Two complete three-person teams, one all bots and one all reference players. Rotate the seats and table numbers.
const rectTeams = registry("rect-sum", {
  seats: 6, teamSize: 3, reference: createRectReference,
  players(seats, level, index) {
    const players = [BOT, "r1", "bot2", "r2", "bot3", "r3"];
    const from = index % seats;
    return [...players.slice(from), ...players.slice(0, from)].map(id => ({
      id, name: id, bot: id.startsWith(BOT), botDifficulty: level,
    }));
  },
  prepare(rules, game, players, index) {
    for (const player of players) {
      const team = (Number(player.bot) + index) % 2;
      if (!rules.act(game, player.id, { type: "join", team }, 0)) throw new Error(`Could not seat ${player.id}`);
    }
  },
  scores: game => Object.fromEntries(game.teams.map(team => [
    team.members.some(player => player.id === BOT) ? BOT : "reference",
    team.won ? 1000 - team.won : team.score,
  ])),
});

// Demo reference for the harness: on each turn it plays the first control its own view offers, and waits otherwise.
// It shows the loop works; it is not an average player and its rates are not calibration results.
const createFirstControlReference = () => ({
  plan(view, now) {
    const control = (view.groups ?? []).flatMap(group => group.controls ?? []).find(control => control.action && !control.disabled);
    return control ? { at: now, move: control.action } : null;
  },
});

// Cube Count and Flags Around the World run in the room flow of server.mjs, not the match registry. These replays copy
// only its race and scoring rules for a lobby room at room difficulty `normal`; the HTTP room layer is not replayed.
// The bot queue is the server's own planBotAnswers.
const cubeLockMs = 20000; // server.mjs cubeLockMs

// Cube Count, one shared board (catalogue: one puzzle). A wrong answer locks that seat for 20 s. The board closes once
// all but one seat have solved it. Points follow server.mjs submitCube: 1 − (solve rank − 1) / seats, unsolved 0,
// so the relative rank is the solve order with the unsolved seat last.
function playCube(level, seed, index, seats) {
  const players = seatPlayers(seats, level, index);
  const [puzzle] = createGameQuiz("cube-count", seed, { difficulty: "normal", rounds: 1, cubeHistory: [] });
  const queue = planBotAnswers(players, puzzle, "normal", seed * 13 + 5, 0, cubeLockMs);
  const references = new Map(players.filter(player => !player.bot)
    .map((player, order) => [player.id, { reference: createCubeReference(seed * 7 + order + 1), rejected: [] }]));
  for (const [id, seat] of references) queue.push({ id, ...seat.reference.plan(puzzle.view, 0) });
  const position = id => players.findIndex(player => player.id === id);
  const order = [];
  const lockedUntil = {};
  while (queue.length && order.length < Math.max(1, seats - 1)) {
    queue.sort((first, second) => first.at - second.at || position(first.id) - position(second.id));
    const { id, at, value } = queue.shift();
    if (order.includes(id)) continue;
    if (lockedUntil[id] > at) throw new Error(`cube match ${seed} at ${level}: ${id} answered while locked`);
    if (value === puzzle.sample) {
      order.push(id);
      continue;
    }
    lockedUntil[id] = at + cubeLockMs;
    const seat = references.get(id);
    if (seat) {
      seat.rejected.push(value);
      queue.push({ id, ...seat.reference.plan(puzzle.view, at, seat.rejected) });
    }
  }
  return Object.fromEntries(players.map(({ id }) => [id, order.includes(id) ? 1 - order.indexOf(id) / seats : 0]));
}

// Flags Around the World, three rounds (catalogue). Each round shows the observation slides, then the answer grid for
// the answer window. Every seat's picks are judged with the puzzle's own judge (a fraction per correct pick); picks
// still unsent when the window closes count as made by then. The extra round for tied lowest seats adds no score in a
// lobby room, so it is not replayed.
function playFlags(level, seed, index, seats, rounds = 3) {
  const players = seatPlayers(seats, level, index);
  const quizRounds = createGameQuiz("flag-memory", seed, { difficulty: "normal", rounds, flagHistory: [] });
  const references = players.filter(player => !player.bot)
    .map((player, order) => [player.id, createFlagReference(seed * 7 + order + 1)]);
  const scores = Object.fromEntries(players.map(({ id }) => [id, 0]));
  let now = 0;
  quizRounds.forEach((puzzle, round) => {
    const readyAt = now + memoryDuration(puzzle.view);
    const closeAt = readyAt + puzzle.view.answerWindow;
    const answers = new Map(planBotAnswers(players, puzzle, "normal", seed * 13 + round + 5, readyAt, 0)
      .filter(answer => answer.at <= closeAt).map(answer => [answer.id, answer.value]));
    for (const [id, reference] of references) {
      const { picks } = reference.plan(puzzle.view, readyAt, closeAt);
      if (picks.length) answers.set(id, picks.map(entry => entry.value));
    }
    for (const [id, value] of answers) scores[id] += puzzle.judge(value).points;
    now = closeAt;
  });
  return scores;
}

// Heavy 13 runs on its own table engine (games/heavy-table.mjs), not the match registry. The server advances the table
// on its clock and seats act through playHeavyTable, as here; the HTTP room layer is not replayed. The bot sits
// `index % seats` places clockwise from the first-player marker of round one, so every offset gets the same share of
// matches: the table is created once to learn the seed's seat draw, then again with the marker on the matching seat.
// The references act as soon as their view offers a decision; the clock then moves to the table's next deadline or
// the bot's due time. The outcome is game.result.scores: the sole or shared leaders on fewest penalties (the earlier
// latest penalty ranking higher) score 1 and every other seat 1 − place / (seats − 1), so the measure is the bot's
// relative rank with tied first places shared, and the 1/N share of first places is printed beside it.
const heavySteps = 2000;

function playHeavy(level, seed, index, seats) {
  const players = seatPlayers(seats, level, index);
  const drawn = createHeavyTable(players, seed, "normal", level, 0).seats.map(seat => seat.id);
  const first = drawn[(drawn.indexOf(BOT) - index % seats + seats) % seats];
  const game = createHeavyTable(players, seed, "normal", level, 0, undefined, { first });
  const references = players.filter(player => !player.bot)
    .map((player, order) => [player.id, createHeavyReference(player.id, seed * 7 + order + 1)]);
  let now = 0;
  for (let step = 0; step < heavySteps; step += 1) {
    advanceHeavyTable(game, now);
    if (game.result) return game.result.scores;
    let acted = false;
    for (const [id, reference] of references) {
      const move = reference.move(heavyTableView(game, id));
      if (!move) continue;
      let reason = "";
      if (!playHeavyTable(game, id, move, now, message => { reason = message; return false; })) {
        throw new Error(`shelf match ${seed} at ${level}: reference ${id} move ${JSON.stringify(move)} rejected: ${reason}`);
      }
      acted = true;
      if (game.result) return game.result.scores;
    }
    if (!acted) now = Math.min(game.dueAt, game.botAt > now ? game.botAt : Infinity);
  }
  throw new Error(`shelf match ${seed} at ${level} did not finish in ${heavySteps} steps`);
}

function runQuiz(adapter, { name, matches, seed, levels, seats = adapter.seats }) {
  if (!Number.isInteger(seats) || seats < 2) throw new Error("a calibration table needs at least two seats");
  const source = randomSource(seed);
  const seeds = Array.from({ length: matches }, () => source.int(1, 2147483646));
  const lines = [`game ${name} (${adapter.replay ?? "room flow replay"}) | matches ${matches} per level | seed ${seed} | ` +
    `${seats} seats, bot seat index rotates 0–${seats - 1} among ${seats - 1} reference seats | measure ${adapter.measure}`,
  "level      rate target   95% interval   1/N wins share"];
  for (const level of levels) {
    const scores = seeds.map((match, index) => adapter.play(level, match, index, seats));
    const { mean, low, high } = meanInterval(scores.map(row => relativeRank(row)));
    const wins = scores.reduce((total, row) => total + winShare(row), 0) / matches;
    lines.push(`${level.padEnd(9)} ${percent(mean)}% ${percent(.5)}% ${percent(low)}–${percent(high)}% ${percent(wins)}% ${percent(1 / seats)}%`);
  }
  return lines.join("\n");
}

const adapters = {
  // HIT, STAY draws its dealer from the seed among the seats, so the first turn moves with the seed while the bot's
  // seat index rotates.
  demo: registry("draw-limit", { seats: 4, reference: createFirstControlReference }),
  // HIT, STAY turns each piece into a chip before the first hand (31 chips each); Gem Black Market opens with the
  // first-seat auction and lets a seat peek for a piece.
  "draw-limit": withPieces(registry("draw-limit", { seats: 4, reference: createHitReference })),
  "gem-exchange": withPieces(registry("gem-exchange", { seats: 4, reference: createGemReference })),
  // Mystery Exchange: 24 rounds, each seat with the room default of one piece for research or cash. Auction Bingo: seven
  // named-box auctions over the public card; a piece can be changed into a 1-won coin.
  market: withPieces(registry("market", { seats: 4, reference: createMarketReference })),
  "auction-mosaic": withPieces(registry("auction-mosaic", { seats: 4, reference: createAuctionReference })),
  // Rectangle Count, individual: every seat plays alone (`rectSolo`), two correct calls win, the match ends when half
  // of the seats have won. Ranked by the match's own order (result.ranking): winners by the order they won, then the
  // others by correct calls. The seat index that breaks the last ties in result.ranking is left out, so those ties are
  // shared. result.scores alone would tie the first and second winner. `--variant exile` swaps in the exile match:
  // one correct call survives, all but one seat survive, measured as survival against that share.
  // Team mode measures a two-team win rate, a tie counting half.
  "rect-sum": everySeatSolo(registry("rect-sum", { seats: 4, reference: createRectReference, scores: rectPlaces,
    variants: { team: rectTeams, exile: registry("rect-sum", { seats: 4, reference: createRectReference, measure: "survival",
      survived: game => game.result.scores[BOT] >= 1, average: game => game.needed / game.seats.length }) } })),
  // Spot the Difference: three scenes, five changed cells each, the two lowest seats out, a tie on the line replayed.
  "spot-diff": registry("spot-diff", { seats: 4, reference: createSpotReference }),
  // Card Janggi, best of three, and Color Link, best of five (catalogue formats); the measure is the match winner.
  // `leadSeated` keeps the seat order, so the bot (seat index `match % 2`) leads round one in even matches.
  "card-program": registry("card-program", { seats: 2, reference: createJanggiReference, settings: { leadSeated: true } }),
  "color-path": registry("color-path", { seats: 2, reference: createLinkReference, settings: { leadSeated: true } }),
  // Piggy Bank: passes, declarations and doubts until a seat holds 5 points and one seat is alone in last place. The
  // clock steps by at most 1 s: a beginner match can run past 50 000 s of table time, and a finer step would pass the
  // harness step cap.
  "coin-trace": registry("coin-trace", { seats: 4, reference: createPiggyReference, tick: 1000 }),
  // Hidden Word: two rounds, every seat presents once per round, up to three stages per word. Each seat starts with the
  // room default of one piece for a second answer; the references never spend it.
  "word-compass": withPieces(registry("word-compass", { seats: 4, reference: createWordReference, tick: 1000 })),
  // Gradation, three seats (catalogue): duels of seven cups, the duel winner stays and meets the seat that waited
  // longest, two straight duel wins end the match. The winner scores 1, the others 0, so the measure is the relative
  // rank from those scores (target 50%, a third of the wins).
  gradation: registry("gradation", { seats: 3, reference: createGradationReference }),
  // Equation Signal, one on one: both seats guess at the same time each round, so no seat leads; the first sole full
  // green row wins and a shared one is replayed. The measure is the win rate.
  "equation-code": registry("equation-code", { seats: 2, reference: createEquationReference }),
  // Piece Puzzle (four seats) and Symmetry Puzzle (three seats, the catalogue cap): exile races where every match deals
  // its own board, so N matches are N legal boards. The measure is the relative rank of the finish order (closeRace
  // scores finishers 1 − place / 2 / (seats − 1) and unfinished seats 0). The clock steps by at most 250 ms, so a
  // computer step lands at most 250 ms late; the references act at their own planned times.
  "piece-fit": registry("piece-fit", { seats: 4, reference: createPieceReference, tick: 250 }),
  symmetric: registry("symmetric", { seats: 3, reference: createSymmetryReference, tick: 250 }),
  // Loop Fence (four seats, the catalogue cap): an exile race where every match deals its own board, so N matches are
  // N legal boards; measured like the races above. Every computer step is stamped by the match's own advance, which
  // runs before the references act at a moment, so the clock can jump straight to the next reference action.
  "loop-fence": registry("loop-fence", { seats: 4, reference: createFenceReference, tick: Infinity }),
  // Equation Tower (three seats, the catalogue cap): rounds of bid, declare and build on the shared tower until a seat
  // reaches 7 points; the measure is the relative rank of the match scores. The computer acts at its own stamped
  // times inside advance; the clock steps by at most 1 s, so a reference sees a new phase at most 1 s late.
  "equation-tower": registry("equation-tower", { seats: 3, reference: createTowerReference, tick: 1000 }),
  // Memory Poker, four seats: a ladder vote, then duels of the two lowest ranks until nobody new falls into them; the
  // ladder order scores the seats. Secret Code, four seats (the broadcast table): three rounds, the first right code of
  // each round survives, the measure is the relative rank of the survival order. The clock steps by at most 250 ms, so
  // a computer step lands at most 250 ms late; the references act at their own planned times.
  "memory-hands": registry("memory-hands", { seats: 4, reference: createCardMemoryReference, tick: 250 }),
  "secret-code": registry("secret-code", { seats: 4, reference: createCodeReference, tick: 250 }),
  // Either Or, four seats (create accepts them, and every stage plays at four: Garden scales its rivalry limit to 2):
  // ten votes, the cube stage, Rectangle Count (team or solo, and the challenge duel), Garden after selection five and
  // Memory Poker, each seat with the room default of one piece. The match measure is the relative rank of the final
  // ranking; `stages` adds the bot's rank in the cube stage (its solve order, unsolved seats last in the match's own
  // shuffled order) and in Garden (its settled Garden points). The clock steps by at most 250 ms, so a computer step
  // lands at most 250 ms late.
  "branch-choice": withPieces(registry("branch-choice", { seats: 4, reference: createEitherReference, tick: 250, stages: {
    cube: game => Object.fromEntries(game.rank.map((id, index) => [id, -index])),
    garden: game => Object.fromEntries(game.garden.seats.map(seat => [seat.id, seat.points])),
  } })),
  "cube-count": quiz("cube-count", { seats: 4, play: playCube, measure: "rank by solve order" }),
  "flag-memory": quiz("flag-memory", { seats: 3, play: playFlags, measure: "rank by match score" }),
  // Heavy 13, four seats: two sets of seven rounds on three shared stands, ranked by fewest penalties.
  shelf: quiz("shelf", { seats: 4, play: playHeavy, replay: "table engine", measure: "rank by penalties and their order" }),
  wall: {
    seats: 2,
    reference: createWallReference,
    create: (players, seed) => createWallBoard(players, seed, "normal", 0),
    // Seat 0 leads the one-on-one. The draw is a coin flip of the seed, so reversing the input flips the order.
    lead(game, players, seed, botFirst) {
      return (game.seats[0].id === BOT) === botFirst ? game : this.create(players.slice().reverse(), seed);
    },
    place: alternate,
    active: game => wallBoardView(game, null).activeId,
    finished: game => game.result !== null,
    advance: game => advanceWallBoard(game, game.dueAt),
    view: (game, id) => wallBoardView(game, id),
    act(game, id, move) {
      let reason = "";
      const ok = playWallBoard(game, id, move, game.dueAt ?? 0, message => { reason = message; return false; });
      if (!ok) throw new Error(`illegal reference move ${JSON.stringify(move)}: ${reason}`);
    },
    outcome({ result }) {
      if (!result.winners.includes(BOT)) return 0;
      return result.winners.length === 1 ? 1 : .5;
    },
  },
  gomoku: {
    seats: 2,
    reference: createGomokuReference,
    create: (players, seed, first) => createGomoku(players, seed, "normal", 0, undefined, first ? { first } : {}),
    // Seat 0 marks first. The draw comes from the seed; when it does not give the wanted order, the same seed names the first.
    lead(game, players, seed, botFirst) {
      return (game.seats[0].id === BOT) === botFirst ? game : this.create(players, seed, botFirst ? BOT : players[1].id);
    },
    // The selector acts while points are marked. While bids are open the reference bids first; its bid stays hidden.
    place: alternate,
    active: game => game.phase === "target" ? game.seats[game.selector].id :
      game.phase === "bid" ? game.seats.find(seat => !seat.bot && !seat.bid)?.id ?? null : null,
    finished: game => game.result !== null,
    advance: game => advanceGomoku(game, game.dueAt),
    view: (game, id) => gomokuView(game, id),
    act(game, id, move) {
      let reason = "";
      const ok = playGomoku(game, id, move, game.dueAt ?? 0, message => { reason = message; return false; });
      if (!ok) throw new Error(`illegal reference move ${JSON.stringify(move)}: ${reason}`);
    },
    // Two winners (a shared finish or no line left) or none count as a draw.
    outcome({ result }) {
      if (result.winners.length !== 1) return .5;
      return result.winners[0] === BOT ? 1 : 0;
    },
  },
  // Six seats: one bot seat among five reference seats. The seat draw comes from the seed; the bot then trades seats so
  // that it sits at seat index `match % 6` and every seat index gets the same share of matches.
  roulette: {
    seats: 6,
    reference: createRouletteReference,
    create: (players, seed) => createRoulette(players, seed, "normal", 0),
    place(adapter, game, players, seed, index) {
      const target = index % game.seats.length;
      const at = game.seats.findIndex(seat => seat.id === BOT);
      [game.seats[at], game.seats[target]] = [game.seats[target], game.seats[at]];
      return game;
    },
    active: game => rouletteView(game, null).activeId,
    finished: game => game.result !== null,
    advance: game => advanceRoulette(game, game.dueAt),
    view: (game, id) => rouletteView(game, id),
    act(game, id, move) {
      const reason = rouletteMoveError(game, move);
      if (reason) throw new Error(`illegal reference move ${JSON.stringify(move)}: ${reason}`);
      playTurn(game, move, game.dueAt);
    },
    // Survival of the bot seat. The table's average survival is its share of safe tiles.
    outcome: ({ result }) => Number(result.find(entry => entry.id === BOT).survived),
    average: game => 1 - rouletteView(game, null).penaltyCount / game.size,
  },
};

function play(adapter, level, seed, index) {
  const players = Array.from({ length: adapter.seats }, (_, index) => index === 0 ?
    { id: BOT, name: "bot", bot: true, botDifficulty: level } : { id: `ref${index}`, name: `ref${index}`, bot: false });
  const game = adapter.place(adapter, adapter.create(players, seed), players, seed, index);
  const references = new Map(players.filter(player => !player.bot).map((player, index) => [player.id, adapter.reference(seed * 7 + index + 1)]));
  for (let step = 0; step < steps; step += 1) {
    if (adapter.finished(game)) return { outcome: adapter.outcome(game), average: adapter.average?.(game) };
    const id = adapter.active(game);
    const decide = references.get(id);
    if (decide) adapter.act(game, id, decide(adapter.view(game, id), id));
    else adapter.advance(game);
  }
  throw new Error(`match ${seed} at ${level} did not finish in ${steps} steps`);
}

// 95% Wilson score interval for a rate over n matches.
export function wilson(rate, n, z = 1.96) {
  const center = rate + z * z / (2 * n);
  const spread = z * Math.sqrt(rate * (1 - rate) / n + z * z / (4 * n * n));
  const scale = 1 + z * z / n;
  return [Math.max(0, (center - spread) / scale), Math.min(1, (center + spread) / scale)];
}

function options(argv) {
  const [game, ...rest] = argv;
  const flags = { matches: 400, seed: 1, levels: BOT_LEVEL_IDS.join(","), seats: undefined, variant: undefined };
  for (let index = 0; index < rest.length; index += 2) {
    const name = rest[index].replace(/^--/, "");
    if (!Object.hasOwn(flags, name)) throw new Error(`unknown option ${rest[index]}`);
    flags[name] = rest[index + 1];
  }
  const levels = String(flags.levels).split(",");
  if (!adapters[game]) throw new Error(`unknown game ${game}; known: ${Object.keys(adapters).join(", ")}`);
  if (levels.some(level => !BOT_LEVEL_IDS.includes(level))) throw new Error(`levels are ${BOT_LEVEL_IDS.join(", ")}`);
  if (flags.seats !== undefined && !adapters[game].registry && !adapters[game].quiz) throw new Error("--seats applies to registry and room quiz adapters only");
  if (flags.variant !== undefined && !adapters[game].registry) throw new Error("--variant applies to registry adapters only");
  return { game, matches: Number(flags.matches), seed: Number(flags.seed), levels,
    ...(flags.seats !== undefined && { seats: Number(flags.seats) }), ...(flags.variant !== undefined && { variant: flags.variant }) };
}

export const percent = value => (value * 100).toFixed(1).padStart(5);
export const signed = value => (value >= 0 ? "+" : "-") + (Math.abs(value) * 100).toFixed(1).padStart(4);

export function simulate({ game, matches, seed, levels, seats, variant }) {
  // A variant with its own measure has its own adapter.
  const adapter = adapters[game].variants?.[variant] ?? adapters[game];
  if (adapter.stages) return runStages(adapter, { name: game, matches, seed, levels, seats });
  if (adapter.registry) return runRegistry(adapter, { name: game, matches, seed, levels, seats, variant });
  if (adapter.quiz) return runQuiz(adapter, { name: game, matches, seed, levels, seats });
  const source = randomSource(seed);
  // Every level meets the same match seeds, so the levels differ only in the bot.
  const seeds = Array.from({ length: matches }, () => source.int(1, 2147483646));
  if (adapter.average) return survival(adapter, { game, matches, seed, levels, seeds });
  const lines = [`game ${game} | matches ${matches} per level | seed ${seed} | bot seat alternates first and second`,
    "level     wins draws losses  rate   95% interval"];
  for (const level of levels) {
    let wins = 0;
    let draws = 0;
    for (const [index, match] of seeds.entries()) {
      const { outcome } = play(adapter, level, match, index);
      if (outcome === 1) wins += 1;
      else if (outcome > 0) draws += 1;
    }
    const rate = (wins + draws / 2) / matches;
    const [low, high] = wilson(rate, matches);
    lines.push(`${level.padEnd(9)} ${String(wins).padStart(4)} ${String(draws).padStart(5)} ${String(matches - wins - draws).padStart(6)} ${percent(rate)}% ${percent(low)}–${percent(high)}%`);
  }
  return lines.join("\n");
}

// A registry match with measured stages: per level the match rank (as runRegistry) and the bot's rank in each stage.
function runStages(adapter, { name, matches, seed, levels, seats = adapter.seats }) {
  const source = randomSource(seed);
  const seeds = Array.from({ length: matches }, () => source.int(1, 2147483646));
  const lines = [`game ${name} | matches ${matches} per level | seed ${seed} | ${seats} seats, bot seat index rotates ` +
    `0–${seats - 1} among ${seats - 1} reference seats | measure rank, stages ${Object.keys(adapter.stages).join(", ")}`,
  "level     measure    rate target   95% interval   1/N wins share"];
  for (const level of levels) {
    const runs = seeds.map((match, index) => playMatch(adapter, { level, seed: match, index, seats }));
    for (const [measure, scoresOf] of [["match", game => game.result.scores], ...Object.entries(adapter.stages)]) {
      const scores = runs.map(scoresOf);
      const { mean, low, high } = meanInterval(scores.map(row => relativeRank(row)));
      const wins = scores.reduce((total, row) => total + winShare(row), 0) / matches;
      lines.push(`${level.padEnd(9)} ${measure.padEnd(8)} ${percent(mean)}% ${percent(.5)}% ${percent(low)}–${percent(high)}% ${percent(wins)}% ${percent(1 / seats)}%`);
    }
  }
  return lines.join("\n");
}

// A table game: the bot seat's survival rate against the table's average survival rate.
function survival(adapter, { game, matches, seed, levels, seeds }) {
  const lines = [`game ${game} | matches ${matches} per level | seed ${seed} | bot seat index rotates 0–${adapter.seats - 1} among ${adapter.seats - 1} reference seats`,
    "level     survived  rate  table   diff   95% interval"];
  for (const level of levels) {
    let survived = 0;
    let average = 0;
    for (const [index, match] of seeds.entries()) {
      const run = play(adapter, level, match, index);
      survived += run.outcome;
      average += run.average;
    }
    const rate = survived / matches;
    const table = average / matches;
    const [low, high] = wilson(rate, matches);
    lines.push(`${level.padEnd(9)} ${String(survived).padStart(8)} ${percent(rate)}% ${percent(table)}% ${signed(rate - table)} ${percent(low)}–${percent(high)}%`);
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) console.log(simulate(options(process.argv.slice(2))));
