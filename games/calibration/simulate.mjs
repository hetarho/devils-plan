// Bot level calibration (GAMES-20): one bot seat against reference seats over seeded matches, per bot level.
// Usage: node games/calibration/simulate.mjs <game> [--matches 400] [--seed 1] [--levels beginner,normal] [--seats N] [--variant V]
// --seats and --variant apply to registry adapters (games/matches/registry.mjs, run through harness.mjs).
// Not part of `npm test`; a full run takes minutes. The output depends only on the arguments.

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { BOT_LEVEL_IDS } from "../../public/bot-levels.js";
import { randomSource } from "../toolkit.mjs";
import { advanceGomoku, createGomoku, gomokuView, playGomoku } from "../gomoku.mjs";
import { advanceWallBoard, createWallBoard, playWallBoard, wallBoardView } from "../wall-board.mjs";
import { advanceRoulette, createRoulette, playTurn, rouletteMoveError, rouletteView } from "../roulette.mjs";
import { createGomokuReference } from "./reference-gomoku.mjs";
import { createRouletteReference } from "./reference-roulette.mjs";
import { createWallReference } from "./reference-wall.mjs";
import { BOT, runRegistry } from "./harness.mjs";

const steps = 20000;

// One adapter per game: create a table, let the server clock run, show a seat's view, act for a seat, read the outcome.
// outcome is 1 for a bot win, .5 for a shared win and 0 for a loss.
// A one-on-one bot seat leads in even matches and follows in odd ones.
const alternate = (adapter, game, players, seed, index) => adapter.lead(game, players, seed, index % 2 === 0);
// A registry adapter names its match in games/matches/registry.mjs and a reference factory; harness.mjs drives it.
// Optional: seats (calibration table), variant, settings for create, tick (ms), measure "rank" | "survival",
// scores(game) to override the outcome order, survived(game) and average(game) for survival.
const registry = (game, adapter) => ({ ...adapter, game, registry: true });

// Demo reference for the harness: on each turn it plays the first control its own view offers, and waits otherwise.
// It shows the loop works; it is not an average player and its rates are not calibration results.
const createFirstControlReference = () => ({
  plan(view, now) {
    const control = (view.groups ?? []).flatMap(group => group.controls ?? []).find(control => control.action && !control.disabled);
    return control ? { at: now, move: control.action } : null;
  },
});

const adapters = {
  // HIT, STAY draws its dealer from the seed among the seats, so the first turn moves with the seed while the bot's
  // seat index rotates.
  demo: registry("draw-limit", { seats: 4, reference: createFirstControlReference }),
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
  if (flags.seats !== undefined && !adapters[game].registry) throw new Error("--seats applies to registry adapters only");
  if (flags.variant !== undefined && !adapters[game].registry) throw new Error("--variant applies to registry adapters only");
  return { game, matches: Number(flags.matches), seed: Number(flags.seed), levels,
    ...(flags.seats !== undefined && { seats: Number(flags.seats) }), ...(flags.variant !== undefined && { variant: flags.variant }) };
}

export const percent = value => (value * 100).toFixed(1).padStart(5);
export const signed = value => (value >= 0 ? "+" : "-") + (Math.abs(value) * 100).toFixed(1).padStart(4);

export function simulate({ game, matches, seed, levels, seats, variant }) {
  const adapter = adapters[game];
  if (adapter.registry) return runRegistry(adapter, { name: game, matches, seed, levels, seats, variant });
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
