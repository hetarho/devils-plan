import { botDueAt, botLevel, levelTable, scheduleBots } from "../bot-level.mjs";
import { randomSource } from "../toolkit.mjs";

// The table's bot pace for a stage. A seat with its own level is scaled from it by `botDueAt`.
export const botSchedule = levelTable({ beginner: 6100, easy: 4500, normal: 3000, hard: 1800, expert: 1250 });

export function makeGame({ players, seed, difficulty, botDifficulty, now }) {
  return {
    random: randomSource(seed),
    players: players.map(({ id, name, bot, botDifficulty }) => ({ id, name, botDifficulty, bot: Boolean(bot) })),
    difficulty, botDifficulty: botDifficulty ?? difficulty, now, round: 1, turn: 1,
  };
}

export function stage(game, phase, now, duration = 45000) {
  game.phase = phase;
  game.turn += 1;
  game.dueAt = now + duration;
  scheduleBots(game, now, botSchedule[botLevel(undefined, game.botDifficulty)]);
}

export const control = (label, action, detail, tone) => ({ label, action, detail, tone });
export const cell = (text, detail, tone, action) => ({ text, detail, tone, action });
export const board = (label, columns, cells) => ({ label, columns, cells });

export function finish(game, ranked, message, now = game.dueAt) {
  const best = ranked[0]?.value;
  const last = ranked.at(-1)?.value;
  const distance = best - last;
  const scores = Object.fromEntries(ranked.map(({ id, value }) => [id, distance ? (value - last) / distance : 1]));
  const messages = Object.fromEntries(ranked.map(row => [row.id, message(row)]));
  stage(game, "finished", now, 0);
  game.result = { scores, messages };
}

export function advanceGroup(game, now, isPending, act) {
  const phase = game.phase;
  const round = game.round;
  const turn = game.turn;
  const deadline = player => player.bot ? botDueAt(game, player) : game.dueAt;
  for (const player of [...game.players].sort((a, b) => deadline(a) - deadline(b))) {
    if (!isPending(player)) continue;
    const at = deadline(player);
    if (now >= at) act(game, player, at, player.bot);
    if (game.phase !== phase || game.round !== round || game.turn !== turn) break;
  }
}

export function int(value, lo, hi) {
  return Number.isInteger(value) && value >= lo && value <= hi;
}
