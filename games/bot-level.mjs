const pace = { easy: 1.4, normal: 1, hard: .65 };

export function botLevel(seat, fallback = "normal") {
  if (Object.hasOwn(pace, seat?.botDifficulty)) return seat.botDifficulty;
  return Object.hasOwn(pace, fallback) ? fallback : "normal";
}

export function scheduleBots(game, now, delay) {
  game.botStart = now;
  game.botAt = now + delay;
}

export function botDueAt(game, seat, fallback = game.botDifficulty) {
  const preferred = botLevel(seat, fallback);
  const baseline = botLevel(undefined, fallback);
  if (preferred === baseline || !Number.isFinite(game.botStart) || !Number.isFinite(game.botAt)) return game.botAt;
  const delay = (game.botAt - game.botStart) * pace[preferred] / pace[baseline];
  return Math.min(game.dueAt ?? Infinity, game.botStart + Math.round(delay));
}
