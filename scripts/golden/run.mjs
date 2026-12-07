// Records seeded matches of the legacy engines as golden fixtures: `node scripts/golden/run.mjs [id...]`.
// Seat 0 is driven through `act`; the other seats are legacy computer seats played inside `advance`.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { legacyGames, unavailable } from "./legacy.mjs";
import { GOLDEN_CONFIG } from "./config.mjs";
import { botDueAt } from "../../games/bot-level.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "packages/engine/test/golden");
const plain = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const pieces = () => ({ available: () => 0, spend() {} });

async function scriptFor(id) {
  const file = resolve(root, "scripts/golden/scripts", `${id}.mjs`);
  if (existsSync(file)) return (await import(pathToFileURL(file).href)).moves;
  return pressControls;
}

// Without a script the act seat first sends one unknown move, so every record exercises a rejection, then presses
// the enabled controls its view offers in turn, as a player would.
function pressControls(view, acts) {
  const probe = acts === 0 ? [{ type: "golden-probe" }] : [];
  const controls = (view?.groups ?? []).flatMap(group => group.controls ?? []).filter(control => control.action && !control.disabled);
  const entry = view?.entry?.action && view.entry.field
    ? [{ action: { ...view.entry.action, [view.entry.field]: view.entry.max ?? view.entry.min ?? 0 } }] : [];
  // A drag control is dropped on a board cell that accepts it; a board cell with its own action is pressed like a control.
  const cells = (view?.boards ?? []).flatMap(board => board.cells ?? []);
  const drop = cells.find(cell => cell?.drop)?.drop;
  const drags = drop ? (view?.groups ?? []).flatMap(group => group.controls ?? [])
    .filter(control => control.drag && !control.disabled).map(control => ({ action: { ...control.drag, ...drop } })) : [];
  const choices = [...controls, ...entry, ...drags, ...cells.filter(cell => cell?.action)];
  return [...probe, ...(choices.length ? [choices[acts % choices.length].action] : [])];
}

function recordMatch(id, rules, seats, botLevel, seed, moves) {
  const { start, stepMs, maxSteps, difficulty } = GOLDEN_CONFIG;
  const players = Array.from({ length: seats }, (_, seat) => ({
    id: `p${seat}`, name: `seat${seat}`, bot: seat !== 0, botDifficulty: seat === 0 ? undefined : botLevel,
    ...rules.player?.(seat, seats) }));
  const options = { players, seed, rounds: 1, difficulty, botDifficulty: botLevel };
  let now = start;
  const game = rules.create({ ...options, now, pieces: pieces(), spotDeck: { seen: new Set() } });
  const snapshot = () => ({
    views: Object.fromEntries([...players.map((player, seat) => [String(seat), plain(rules.view(game, player.id, now))]),
      ["spectator", plain(rules.view(game, null, now))]]),
    result: plain(rules.result ? rules.result(game) : game.result ?? null),
  });
  const steps = [{ now, input: { kind: "create" }, ...snapshot() }];
  const pending = [];
  for (let index = 0; index < maxSteps && !(rules.result ? rules.result(game) : game.result); index += 1) {
    // A move script is asked once after each create or advance; the moves it returns are played before the next advance.
    // A staged game, whose next turn can fall to the act seat right after its own move, is asked after every step.
    if (!pending.length && (rules.askAfterAct || steps.at(-1).input.kind !== "act"))
      pending.push(...moves(plain(rules.view(game, "p0", now)), steps.filter(step => step.input.kind === "act").length));
    const action = pending.shift();
    if (action !== undefined) {
      let reason;
      const ok = rules.act(game, "p0", action, now, message => { reason = message; return false; });
      steps.push({ now, input: { kind: "act", seat: 0, action: plain(action) }, accepted: ok ? true : reason ?? unavailable, ...snapshot() });
      continue;
    }
    // Step to the earliest of the turn deadline and the computer seats' wake times, so bots move before a turn times out.
    const wakes = [game.dueAt, game.botAt, ...(Array.isArray(game.seats) ? game.seats.map(seat => botDueAt(game, seat)) : [])];
    const due = Math.min(...wakes.filter(time => Number.isFinite(time) && time > now), Infinity);
    now = Number.isFinite(due) ? due : now + stepMs;
    rules.advance?.(game, now);
    steps.push({ now, input: { kind: "advance" }, ...snapshot() });
  }
  return { id, options, seed, seats: players.map(({ name, bot, botDifficulty }) => ({ name, bot, ...(botDifficulty && { botDifficulty }) })), actSeat: 0, steps };
}

const only = process.argv.slice(2);
mkdirSync(out, { recursive: true });
for (const [id, { rules, room, minSeats, maxSeats, seatCounts = GOLDEN_CONFIG.seatCounts, botLevels = GOLDEN_CONFIG.botLevels }] of legacyGames) {
  if (only.length && !only.includes(id)) continue;
  const moves = room ? null : await scriptFor(id);
  const recordRoom = room ? (await import("./room/record.mjs")).recordRoom : null;
  const records = [];
  for (const seed of GOLDEN_CONFIG.seeds)
    for (const seats of new Set(seatCounts.map(count => Math.min(maxSeats, Math.max(minSeats, count)))))
      for (const level of botLevels)
        records.push(room ? await recordRoom(id, seats, level, seed, GOLDEN_CONFIG) : recordMatch(id, rules, seats, level, seed, moves));
  let body = gzipSync(JSON.stringify({ id, records }), { level: 9 });
  while (body.length > GOLDEN_CONFIG.maxFixtureBytes && records.length > 1) {
    records.pop();
    body = gzipSync(JSON.stringify({ id, records }), { level: 9 });
  }
  writeFileSync(resolve(out, `${id}.json.gz`), body);
  console.log(`${id}: ${records.length} records, ${records.reduce((sum, record) => sum + record.steps.length, 0)} steps, ${body.length} bytes`);
}
