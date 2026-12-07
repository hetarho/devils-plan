// Checks the shape of every golden fixture: `node scripts/golden/check.mjs`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GOLDEN_CONFIG } from "./config.mjs";
import { legacyGames } from "./legacy.mjs";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../packages/engine/test/golden");
const problems = [];
const files = new Set(readdirSync(dir).filter(name => name.endsWith(".json.gz")));
for (const id of legacyGames.keys()) {
  const name = `${id}.json.gz`;
  if (!files.has(name)) { problems.push(`${id}: no fixture`); continue; }
  if (statSync(resolve(dir, name)).size > GOLDEN_CONFIG.maxFixtureBytes) problems.push(`${id}: over maxFixtureBytes`);
  const { records } = JSON.parse(gunzipSync(readFileSync(resolve(dir, name))).toString("utf8"));
  for (const [index, record] of records.entries()) {
    const where = `${id}#${index}`;
    for (const key of ["options", "seed", "seats", "actSeat", "steps"]) if (!(key in record)) problems.push(`${where}: no ${key}`);
    if (record.steps[0]?.input.kind !== "create") problems.push(`${where}: does not start with create`);
    if (!record.steps.some(step => step.input.kind === "act" && step.input.seat === record.actSeat)) problems.push(`${where}: no act step`);
    if (record.steps.at(-1)?.result == null) problems.push(`${where}: does not reach a result`);
    for (const step of record.steps) {
      const viewers = Object.keys(step.views ?? {});
      if (viewers.length !== record.seats.length + 1 || !viewers.includes("spectator")) problems.push(`${where}: step at ${step.now} lacks a viewer`);
      if (step.input.kind === "act" && step.accepted === undefined) problems.push(`${where}: act at ${step.now} lacks acceptance`);
      if (!("result" in step) || typeof step.now !== "number") problems.push(`${where}: step lacks now or result`);
    }
  }
}
console.log(problems.length ? problems.join("\n") : `${legacyGames.size} games checked`);
process.exitCode = problems.length ? 1 : 0;
