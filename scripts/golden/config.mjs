// Seeds, seats and bot levels for the golden records (T133, ARCH-13).
export const GOLDEN_CONFIG = {
  seeds: [20261207],
  seatCounts: [2, 3],
  botLevels: ["easy", "hard"],
  difficulty: "normal",
  start: Date.UTC(2026, 11, 7),
  stepMs: 1000,
  maxSteps: 4000,
  maxFixtureBytes: 2_000_000,
};
