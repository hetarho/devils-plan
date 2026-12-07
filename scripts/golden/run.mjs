// Records seeded matches of the legacy engines as golden fixtures: `node scripts/golden/run.mjs [id...]`.
// Seat 0 is driven through `act`; the other seats are legacy computer seats played inside `advance`.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { legacyGames, unavailable } from "./legacy.mjs";
import { GOLDEN_CONFIG } from "./config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "packages/engine/test/golden");
const plain = value => value === undefined ? null : JSON.parse(JSON.stringify(value));
const pieces = () => ({ available: () => 0, spend() {} });

async function scriptFor(id) {
  const file = resolve(root, "scripts/golden/scripts", `${id}.mjs`);
  if (existsSync(file)) return (await import(pathToFileURL(file).href)).moves;
  // Without a script the act seat sends one unknown move, so every record still exercises a rejection.
  return (_view, acts) => acts === 0 ? [{ type: "golden-probe" }] : [];
}

function recordMatch(id, rules, seats, botLevel, seed, moves) {
  const { start, stepMs, maxSteps, difficulty } = GOLDEN_CONFIG;
  const players = Array.from({ length: seats }, (_, seat) => ({
    id: `p${seat}`, name: `seat${seat}`, bot: seat !== 0, botDifficulty: seat === 0 ? undefined : botLevel }));
  const options = { players, seed, rounds: 1, difficulty, botDifficulty: botLevel };
  let now = start;
  const game = rules.create({ ...options, now, pieces: pieces(), spotDeck: { seen: new Set() } });
  const snapshot = () => ({
    views: Object.fromEntries([...players.map((player, seat) => [String(seat), plain(rules.view(game, player.id, now))]),
      ["spectator", plain(rules.view(game, null, now))]]),
    result: plain(game.result ?? null),
  });
  const steps = [{ now, input: { kind: "create" }, ...snapshot() }];
  const pending = [];
  for (let index = 0; index < maxSteps && !game.result; index += 1) {
    if (!pending.length) pending.push(...moves(plain(rules.view(game, "p0", now)), steps.filter(step => step.input.kind === "act").length));
    const action = pending.shift();
    if (action !== undefined) {
      let reason;
      const ok = rules.act(game, "p0", action, now, message => { reason = message; return false; });
      steps.push({ now, input: { kind: "act", seat: 0, action: plain(action) }, accepted: ok ? true : reason ?? unavailable, ...snapshot() });
      continue;
    }
    const due = Number.isFinite(game.dueAt) && game.dueAt > now ? game.dueAt : now + stepMs;
    now = due;
    rules.advance?.(game, now);
    steps.push({ now, input: { kind: "advance" }, ...snapshot() });
  }
  return { id, options, seed, seats: players.map(({ name, bot, botDifficulty }) => ({ name, bot, ...(botDifficulty && { botDifficulty }) })), actSeat: 0, steps };
}

const only = process.argv.slice(2);
mkdirSync(out, { recursive: true });
for (const [id, { rules, minSeats, maxSeats }] of legacyGames) {
  if (only.length && !only.includes(id)) continue;
  const moves = await scriptFor(id);
  const records = [];
  for (const seed of GOLDEN_CONFIG.seeds)
    for (const seats of new Set(GOLDEN_CONFIG.seatCounts.map(count => Math.min(maxSeats, Math.max(minSeats, count)))))
      for (const level of GOLDEN_CONFIG.botLevels) records.push(recordMatch(id, rules, seats, level, seed, moves));
  let body = gzipSync(JSON.stringify({ id, records }), { level: 9 });
  while (body.length > GOLDEN_CONFIG.maxFixtureBytes && records.length > 1) {
    records.pop();
    body = gzipSync(JSON.stringify({ id, records }), { level: 9 });
  }
  writeFileSync(resolve(out, `${id}.json.gz`), body);
  console.log(`${id}: ${records.length} records, ${records.reduce((sum, record) => sum + record.steps.length, 0)} steps, ${body.length} bytes`);
}
