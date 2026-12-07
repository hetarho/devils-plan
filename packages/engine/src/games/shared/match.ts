// Shared pieces of the server-driven match ports (games/matches/*.mjs): the legacy refusal text, seat ids,
// the copy every engine call changes, and the conversion of a legacy result into the room's per-seat result.

/** The legacy server's reply when a game refuses a move without its own reason. */
export const UNAVAILABLE =
  '지금은 이 행동을 할 수 없어요. 내 차례와 화면에 표시된 선택지를 확인해 주세요.';

/** The id a legacy match gave seat `index`; results and rankings are keyed by it. */
export const seatId = (index: number): string => `p${String(index)}`;

/** A deep copy of plain state; `act`, `advance` and `leave` change the copy only (ARCH-7). */
export const cloneState = <State>(state: State): State =>
  JSON.parse(JSON.stringify(state)) as State;

/** A legacy match result: values keyed by seat id. */
export interface LegacyResult {
  ranking?: string[];
  scores: Record<string, number>;
  messages?: Record<string, string>;
}

/** The room's result by seat index (apps/server MatchResult), read from a legacy result. */
export function resultBySeat(
  result: LegacyResult | undefined,
  seats: number,
): { scores: number[]; messages: (string | null)[] } | null {
  if (!result) return null;
  const ids = Array.from({ length: seats }, (_, index) => seatId(index));
  return {
    scores: ids.map((id) => result.scores[id] ?? 0),
    messages: ids.map((id) => result.messages?.[id] ?? null),
  };
}

/** The earliest of the given times after `now`, or null. */
export function nextAfter(now: number, times: readonly (number | undefined)[]): number | null {
  const future = times.filter(
    (time): time is number => time !== undefined && Number.isFinite(time) && time > now,
  );
  return future.length ? Math.min(...future) : null;
}
