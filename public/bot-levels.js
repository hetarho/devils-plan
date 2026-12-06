// The five computer levels in order (GAMES-11). The server, the game modules and the lobby share this one list.
export const BOT_LEVELS = Object.freeze([
  Object.freeze({ id: "beginner", label: "아주 쉬움" }),
  Object.freeze({ id: "easy", label: "쉬움" }),
  Object.freeze({ id: "normal", label: "보통" }),
  Object.freeze({ id: "hard", label: "어려움" }),
  Object.freeze({ id: "expert", label: "아주 어려움" }),
]);

export const BOT_LEVEL_IDS = Object.freeze(BOT_LEVELS.map(level => level.id));
