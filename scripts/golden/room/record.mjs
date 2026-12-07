// Records the observation games (cube count, flags), which live in the server.mjs room flow, by running that server
// in process with a fixed clock and the seeded crypto. Seat 0 is the host and acts through the room requests; the
// other seats are the room's computer seats.
import "./hooks.mjs";
import { memoryDuration } from "../../../games/engine.mjs";
import { planBotAnswers } from "../../../games/bots.mjs";

const { createGameServer, goldenRoomState } = await import("../../../server.mjs");
const { goldenSeed } = await import("./seeded-crypto.mjs");

// Room fields that belong to the lobby around the game, not to the game's view.
const shell = ["code", "openLobby", "settings", "hostId", "selfId", "mode", "tournament", "matchId", "serverTime", "pieceTarget", "gameIndex"];
const cubeLockMs = 20000;

export async function recordRoom(id, seats, botLevel, seed, { start, stepMs, maxSteps, difficulty }) {
  goldenSeed(seed);
  let now = start;
  const server = createGameServer({ clock: () => now });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}/api/rooms`;
  const call = async (path, body, token) => {
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { ok: response.ok, data: await response.json() };
  };
  try {
    const created = await call("", { title: "golden", name: "seat0", mode: "casual", botDifficulty: botLevel });
    const { token } = created.data;
    const code = `/${created.data.state.code}`;
    for (let slot = 2; slot <= seats; slot += 1) await call(`${code}/seats`, { slot, occupied: true }, token);
    const room = globalThis.goldenRooms.get(code.slice(1));
    const started = await call(`${code}/start`, { game: id, difficulty }, token);
    if (!started.ok) throw new Error(`${id}: ${started.data.message}`);
    const host = room.players[0];
    // Player IDs are random hex in the room; the record names them by seat.
    const seatIds = text => room.players.reduce((out, player, seat) => out.replaceAll(player.id, `p${seat}`), text);
    const viewOf = self => {
      const view = goldenRoomState(room, self, now);
      for (const key of shell) delete view[key];
      return JSON.parse(seatIds(JSON.stringify(view)));
    };
    const snapshot = () => ({
      views: Object.fromEntries([...room.players.map((player, seat) => [String(seat), viewOf(player)]),
        ["spectator", viewOf({ id: null, answer: null, feedback: null })]]),
      result: room.stage === "finished"
        ? room.players.map(player => ({ score: player.score, piecesEarned: player.piecesEarned, message: player.feedback?.message ?? null }))
        : null,
    });
    const steps = [{ now, input: { kind: "create" }, ...snapshot() }];
    const act = async (request, value) => {
      const body = { matchId: room.matchId, round: room.round, gameIndex: room.gameIndex, ...(value !== undefined && { value }) };
      const reply = await call(`${code}/${request}`, body, token);
      steps.push({ now, input: { kind: "act", seat: 0, action: { request, ...(value !== undefined && { value }) } },
        accepted: reply.ok ? true : reply.data.message, ...snapshot() });
    };
    // The act seat answers on the legacy computer policy, planned per round, after one early probe per round.
    let planned = null;
    let plan = [];
    const rounds = room.roundLimit;
    while (steps.length < maxSteps && room.stage !== "finished") {
      const key = `${room.matchId}/${room.round}`;
      if (room.stage === "question" && planned !== key) {
        planned = key;
        const puzzle = room.quiz[room.round];
        const readyAt = room.startedAt + memoryDuration(puzzle.view);
        plan = planBotAnswers([{ id: host.id, bot: true }], puzzle, botLevel, seed + room.round, readyAt, room.cubeOrder ? cubeLockMs : 0);
        await act("answer", "golden-probe");
        continue;
      }
      if (room.stage === "reveal") { await act("next"); continue; }
      if (room.stage === "question" && host.answer === null && plan[0]?.at <= now) {
        await act("answer", plan.shift().value);
        continue;
      }
      const wakes = [room.answerUntil, room.nextAt, room.botAnswers?.[0]?.at, plan[0]?.at, host.cubeLockUntil,
        room.quiz?.[room.round] && room.startedAt + memoryDuration(room.quiz[room.round].view)];
      const due = Math.min(...wakes.filter(time => Number.isFinite(time) && time > now), Infinity);
      now = Number.isFinite(due) ? due : now + stepMs;
      await call(code, undefined, token);
      steps.push({ now, input: { kind: "advance" }, ...snapshot() });
    }
    const options = { seed, rounds, difficulty, botDifficulty: botLevel };
    return { id, options, seed, seats: room.players.map((player, seat) => ({ name: `seat${seat}`, bot: Boolean(player.bot),
      ...(player.bot && { botDifficulty: botLevel }) })), actSeat: 0, steps };
  } finally {
    await new Promise(done => server.close(done));
  }
}
