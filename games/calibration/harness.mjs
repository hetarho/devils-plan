// Shared calibration harness (GAMES-20) for the matches in games/matches/registry.mjs: one bot seat among reference
// seats, driven through the match's own create, view, act and advance as the room server does.
// A reference: createReference(id, seed, options) returns { plan(view, now) }. plan returns null or { at, move }, where
// at ≥ now is when the seat acts. A reference sees only rules.view(game, id, now) of its own seat.

import { randomSource } from "../toolkit.mjs";
import { matches as registry } from "../matches/registry.mjs";
import { percent, signed, wilson } from "./simulate.mjs";

export const BOT = "bot";
const stepCap = 200000;
const defaultTick = 500;

// The bot's relative rank from a match's scores: the seats it beats plus half the seats it ties, over the other seats.
// With two seats this is the win rate with draws counting half.
export function relativeRank(scores, id = BOT) {
  const own = scores[id];
  const others = Object.entries(scores).filter(([seat]) => seat !== id).map(([, score]) => score);
  if (!others.length) throw new Error("a relative rank needs at least two seats");
  return others.reduce((total, score) => total + (own > score ? 1 : own === score ? .5 : 0), 0) / others.length;
}

// The bot's share of first place, split between the seats tied for it.
export function winShare(scores, id = BOT) {
  const values = Object.values(scores);
  const high = Math.max(...values);
  return scores[id] === high ? 1 / values.filter(value => value === high).length : 0;
}

// Mean of per-match values with a normal 95% interval: mean ± 1.96 × sd / √n.
export function meanInterval(values, z = 1.96) {
  const n = values.length;
  const mean = values.reduce((total, value) => total + value, 0) / n;
  const variance = n > 1 ? values.reduce((total, value) => total + (value - mean) ** 2, 0) / (n - 1) : 0;
  const spread = z * Math.sqrt(variance / n);
  return { mean, low: Math.max(0, mean - spread), high: Math.min(1, mean + spread) };
}

// The bot sits at index `match % seats`; the reference seats r1… fill the others in order.
export function seatPlayers(seats, level, match) {
  const references = Array.from({ length: seats - 1 }, (_, index) => ({ id: `r${index + 1}`, name: `r${index + 1}`, bot: false }));
  const players = [...references];
  players.splice(match % seats, 0, { id: BOT, name: BOT, bot: true, botDifficulty: level });
  return players;
}

function rejected(context, id, move, reason) {
  return new Error(`${context}: reference ${id} move ${JSON.stringify(move)} rejected${reason ? `: ${reason}` : ""}`);
}

// Plays one match. The clock moves to the earliest of the references' planned times, any seat view's dueAt and
// now + tick; the match advances to it, then each due reference acts on its current view. Stops at game.result.
export function playMatch(adapter, { level, seed, index, seats, variant }) {
  const rules = registry.get(adapter.game);
  const players = adapter.players?.(seats, level, index) ?? seatPlayers(seats, level, index);
  const settings = { players, seed, difficulty: "normal", botDifficulty: level, now: 0, ...adapter.settings,
    ...(variant && { matchVariant: variant }) };
  const game = rules.create(settings);
  adapter.prepare?.(rules, game, players, index);
  const context = `${adapter.game} match ${seed} at ${level}`;
  const references = players.filter(player => !player.bot)
    .map((player, order) => [player.id, adapter.reference(player.id, seed * 7 + order + 1, { seats, variant })]);
  const tick = adapter.tick ?? defaultTick;
  let now = 0;
  for (let step = 0; step < stepCap; step += 1) {
    rules.advance?.(game, now);
    if (game.result) return game;
    const due = [rules.view(game, BOT, now).dueAt];
    let acted = false;
    const later = [];
    for (const [id, reference] of references) {
      const view = rules.view(game, id, now);
      due.push(view.dueAt);
      const plan = reference.plan(view, now);
      if (!plan) continue;
      if (plan.at > now) {
        later.push(plan.at);
        continue;
      }
      let reason = "";
      const ok = rules.act(game, id, plan.move, now, message => { reason = message; return false; });
      if (!ok) throw rejected(context, id, plan.move, reason);
      acted = true;
      if (game.result) return game;
    }
    // A reference that acted lets the match settle at the same moment before the clock moves.
    if (acted) continue;
    now = Math.min(now + tick, ...later, ...due.filter(at => Number.isFinite(at) && at > now));
  }
  throw new Error(`${context} did not finish in ${stepCap} steps`);
}

// Runs every level over the same match seeds and prints each level's measure against its target.
// measure "rank" (default): relative rank from game.result.scores, or adapter.scores(game) when the adapter overrides it.
// measure "survival": adapter.survived(game) for the bot seat against adapter.average(game), the table's survival share.
export function runRegistry(adapter, { name, matches, seed, levels, seats = adapter.seats, variant = adapter.variant }) {
  const rules = registry.get(adapter.game);
  if (!rules) throw new Error(`${adapter.game} is not in games/matches/registry.mjs`);
  if (!Number.isInteger(seats) || seats < 2) throw new Error("a calibration table needs at least two seats");
  const teamSize = adapter.teamSize;
  if (teamSize && seats !== adapter.seats) throw new Error(`${name} ${variant} requires ${adapter.seats} seats`);
  const units = teamSize ? seats / teamSize : seats;
  const table = teamSize ? `${seats} seats, ${teamSize} bots vs ${teamSize} reference players, rotating seats and tables` :
    `${seats} seats, bot seat index rotates 0–${seats - 1} among ${seats - 1} reference seats`;
  const source = randomSource(seed);
  const seeds = Array.from({ length: matches }, () => source.int(1, 2147483646));
  const measure = adapter.measure ?? "rank";
  const lines = [`game ${name} (${adapter.game}${variant ? ` ${variant}` : ""}) | matches ${matches} per level | seed ${seed} | ` +
    `${table} | measure ${measure}`];
  if (measure === "survival") lines.push("level     survived  rate target   diff   95% interval");
  else lines.push(`level      rate target   95% interval${units > 2 ? "   1/N wins share" : ""}`);
  for (const level of levels) {
    const runs = seeds.map((match, index) => playMatch(adapter, { level, seed: match, index, seats, variant }));
    if (measure === "survival") {
      const survived = runs.filter(game => adapter.survived(game)).length;
      const rate = survived / matches;
      const target = runs.reduce((total, game) => total + adapter.average(game), 0) / matches;
      const [low, high] = wilson(rate, matches);
      lines.push(`${level.padEnd(9)} ${String(survived).padStart(8)} ${percent(rate)}% ${percent(target)}% ${signed(rate - target)} ${percent(low)}–${percent(high)}%`);
      continue;
    }
    const scores = runs.map(game => adapter.scores?.(game) ?? game.result.scores);
    const { mean, low, high } = meanInterval(scores.map(row => relativeRank(row)));
    let line = `${level.padEnd(9)} ${percent(mean)}% ${percent(.5)}% ${percent(low)}–${percent(high)}%`;
    if (units > 2) line += ` ${percent(scores.reduce((total, row) => total + winShare(row), 0) / matches)}% ${percent(1 / units)}%`;
    lines.push(line);
  }
  return lines.join("\n");
}
