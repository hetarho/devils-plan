import { botLevel, levelTable, scheduleBots } from "../bot-level.mjs";
import { randomSource } from "../toolkit.mjs";

export const engineGame = ({ players, seed, difficulty, botDifficulty, rounds }, withHouse = false) => {
  const seats = players.map(({ id, name, bot, botDifficulty }) => ({ id, name, botDifficulty, bot: !!bot, points: 0 }));
  if (seats.length === 1 && withHouse) seats.push({ id: "house", name: "연습 상대", bot: true, house: true, points: 0 });
  return {
    seats, random: randomSource(seed), difficulty, botDifficulty,
    limit: Math.max(1, Math.min(rounds || 3, 7)), phase: "setup", round: 0, turn: 0,
  };
};

export function step(game, phase, now, duration, botDelay = 3000) {
  game.phase = phase;
  game.turn += 1;
  game.dueAt = now + duration;
  scheduleBots(game, now, botDelay);
}

// Room bot wait per level; each seat's own level scales it through botDueAt.
export const privateDelay = levelTable({ beginner: 7050, easy: 5200, normal: 3300, hard: 1900, expert: 1300 });
export const botDelay = game => privateDelay[botLevel(undefined, game.botDifficulty)];
export const seatFor = (game, id) => game.seats.find(seat => seat.id === id && !seat.left);
export const seatName = (game, id) => game.seats.find(seat => seat.id === id)?.name ?? "";
export const control = (label, action, tone, detail) => ({ label, action, tone, detail });
export const group = (label, controls) => ({ label, controls });
export const board = (label, columns, cells, style) => ({ label, columns, cells, style });

export function textEntry(label, action, submitLabel, maxLength = 20) {
  return { label, type: "text", action, field: "value", submitLabel, maxLength };
}

export function numberEntry(label, action, submitLabel, min, max) {
  return { label, type: "number", action, field: "value", submitLabel, min, max };
}

export function publicScores(game, suffix = "점") {
  return board("참가자", Math.min(4, game.seats.length), game.seats.map(seat => ({
    text: seat.name, detail: seat.left ? "자리 비움" : `${seat.points}${suffix}`, tone: seat.left ? "empty" : "blue",
  })));
}

export function finish(game, scores, messages) {
  game.phase = "finished";
  game.turn += 1;
  game.result = {
    scores: Object.fromEntries(game.seats.filter(seat => !seat.house && !seat.left).map(seat => [seat.id, scores[seat.id] ?? 0])),
    messages,
  };
}

export function finishByPoints(game) {
  const entries = game.seats.filter(seat => !seat.left);
  const top = Math.max(...entries.map(seat => seat.points));
  const bottom = Math.min(...entries.map(seat => seat.points));
  finish(game, Object.fromEntries(entries.map(seat => [
    seat.id, top === bottom ? Number(top > 0) : (seat.points - bottom) / (top - bottom),
  ])), Object.fromEntries(entries.map(seat => [seat.id, `최종 ${seat.points}점`])));
}

export function finishOpponent(game, departed) {
  const seat = seatFor(game, departed);
  if (!seat) return;
  seat.left = true;
  finish(game, Object.fromEntries(game.seats.map(player => [player.id, Number(!player.left)])));
}

export const validIndex = (value, length) => Number.isInteger(value) && value >= 0 && value < length;
