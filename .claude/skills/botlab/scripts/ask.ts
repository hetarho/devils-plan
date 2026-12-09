// Offline chooser test: for every row of a decision table, show a model the position's card and the turns the
// table's options proposed, and record which option it picks. ladder.ts then scores the picks (--choices). One model
// call a position instead of a whole game, so a prompt or a model is compared for cents.
//   node <kit>/ask.ts --game <id> --table <table.jsonl> --model <model id> --prompt <name> --out <choices.jsonl>
//        [--limit N] [--parallel 6] [--labels "spec=label;spec=label"] [--only a,b,c]
//        [--dry N]   print the first N questions exactly as a model would get them and stop: no key, no call, no
//        file. Read them before paying for answers (--model may be left out).
// --only keeps a subset of the table's options (by full name or by the end of the name).
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { flags, loadLab } from './labs.ts';
import { ask, keyStatus } from './models.ts';
import { labelMap, question, type Candidate } from './question.ts';
import { seeded } from './types.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const table = args.get('table');
if (!table) throw new Error('missing --table');
const dry = args.has('dry') ? Number(args.get('dry')) || 1 : 0;
const modelId = args.get('model');
if (!modelId && !dry) throw new Error('missing --model');
const promptName = args.get('prompt') ?? 'blind';
const out = args.get('out') ?? table.replace(/\.jsonl$/, `.choices-${promptName}.jsonl`);
const limit = Number(args.get('limit') ?? '1000000');
const parallel = Number(args.get('parallel') ?? '6');
const labels = labelMap(args.get('labels') ?? '');
const only = (args.get('only') ?? '').split(',').filter(Boolean);
const { model } = await loadLab(game);
if (!dry) {
  const key = await keyStatus(modelId);
  if (!key.ok) {
    console.error(`cannot ask: the model key is not usable (${key.message}). Nothing was written. (--dry N shows the questions without a key.)`);
    process.exit(1);
  }
}

interface Row {
  id: string;
  seat: number;
  state: unknown;
  options: { name: string; key: string }[];
}
const rows = readFileSync(table, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Row)
  .slice(0, limit);
if (!dry) writeFileSync(out, '');
let shown = 0;
let asked = 0;
let failed = 0;
let cost = 0;

async function one(row: Row, index: number): Promise<void> {
  const state = model.unpack(row.state);
  const kept = row.options.filter((option) => only.length === 0 || only.some((name) => option.name === name || option.name.endsWith(name)));
  // one candidate per distinct turn: the first option that proposed it stands for the others
  const candidates: Candidate<unknown>[] = [];
  const seen = new Set<string>();
  for (const option of kept) {
    if (seen.has(option.key)) continue;
    seen.add(option.key);
    candidates.push({ name: option.name, turn: model.turnOf(state, option.key) });
  }
  if (candidates.length < 2) {
    if (dry) return;
    appendFileSync(out, `${JSON.stringify({ id: row.id, name: candidates[0]?.name, asked: false })}\n`);
    return;
  }
  const { ask: request, listed } = question(model, state, row.seat, candidates, promptName, seeded(index * 977 + 5), labels);
  if (dry) {
    if (shown >= dry) return;
    shown += 1;
    const text = [request.state, `instructions: ${request.instructions}`, ...Object.entries(request.options).map(([key, value]) => `${key}: ${value}`)].join('\n\n');
    console.log(`===== ${row.id} (${String(text.length)} characters; options listed: ${listed.map((entry) => entry.name).join(', ')})\n${text}\n`);
    return;
  }
  const reply = await ask({ ...request, model: modelId as string, tag: `ask:${game as string}:${promptName}` });
  asked += 1;
  cost += reply.cost;
  if (!reply.choice) failed += 1;
  const picked = reply.choice ? listed[Number(reply.choice.slice(1)) - 1] : candidates[0];
  appendFileSync(
    out,
    `${JSON.stringify({ id: row.id, name: picked?.name, asked: true, slot: reply.choice, error: reply.error, probabilities: reply.probabilities })}\n`,
  );
}

let next = 0;
await Promise.all(
  Array.from({ length: dry ? 1 : parallel }, async () => {
    while (next < rows.length) {
      const index = next;
      next += 1;
      await one(rows[index] as Row, index);
    }
  }),
);
if (!dry) console.log(
  `${String(modelId)} · prompt ${promptName}: ${String(rows.length)} positions, asked ${String(asked)}, failed ${String(failed)}, cost $${cost.toFixed(5)} → ${out}`,
);
