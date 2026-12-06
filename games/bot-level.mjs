import { BOT_LEVEL_IDS } from "../public/bot-levels.js";

const validLevel = value => typeof value === "string" && BOT_LEVEL_IDS.includes(value);

export function botLevel(seat, fallback = "normal") {
  if (validLevel(seat?.botDifficulty)) return seat.botDifficulty;
  return validLevel(fallback) ? fallback : "normal";
}

export function levelRank(level) {
  return BOT_LEVEL_IDS.indexOf(botLevel(undefined, level));
}

export const atLeast = (level, other) => levelRank(level) >= levelRank(other);
export const atMost = (level, other) => levelRank(level) <= levelRank(other);

// A table of values per level. A missing level throws, so an unconverted table never falls back silently.
export function levelTable(values) {
  if (!BOT_LEVEL_IDS.every(level => Object.hasOwn(values ?? {}, level))) {
    throw new Error("bot level table needs " + BOT_LEVEL_IDS.join(", "));
  }
  return Object.freeze(Object.fromEntries(BOT_LEVEL_IDS.map(level => [level, values[level]])));
}

export const byLevel = (table, seat, fallback) => table[botLevel(seat, fallback)];

// Extension rule for a module that adds the two extreme levels:
// - A bot delay: beginner = easy × 1.9/1.4 and expert = hard × .45/.65, rounded to 50 ms, unless the module has a floor.
// - A mistake or slip chance: beginner = easy + (easy − normal), clamped to the valid range.
//   expert = 0, or the lowest value that still lets the module's rules finish.
// - A search width or depth: expert = hard plus one step, at most about twice hard's compute so `npm test` time stays close.
// - Decision branches: `level === "easy"` becomes `atMost(level, "easy")` and `level === "hard"` becomes
//   `atLeast(level, "hard")`. Each extreme then gets its own step beyond its neighbour, such as more random slack at
//   beginner and no remaining random slip at expert.
// - When hard already plays the module's best rule with no slip left, expert keeps that rule and differs by timing and
//   by any wider read the module has. The module task records that case in its result.
// - An extreme never gains strength from hidden state. It only makes better or worse use of what its seat may see.
export const BOT_PACE = levelTable({ beginner: 1.9, easy: 1.4, normal: 1, hard: .65, expert: .45 });

export function scheduleBots(game, now, delay) {
  game.botStart = now;
  game.botAt = now + delay;
}

export function botDueAt(game, seat, fallback = game.botDifficulty) {
  const preferred = botLevel(seat, fallback);
  const baseline = botLevel(undefined, fallback);
  if (preferred === baseline || !Number.isFinite(game.botStart) || !Number.isFinite(game.botAt)) return game.botAt;
  const delay = (game.botAt - game.botStart) * BOT_PACE[preferred] / BOT_PACE[baseline];
  return Math.min(game.dueAt ?? Infinity, game.botStart + Math.round(delay));
}
