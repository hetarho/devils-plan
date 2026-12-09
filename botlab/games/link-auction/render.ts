// Prints one fully rendered model question (state text, instructions, options) from a decision table row, without
// calling any model and without a key. The kit has no such preview (ask.ts stops when there is no key), so this
// reads the kit's question builder directly; it is the one file of this lab that does not go through botlab/kit.ts.
//   node botlab/games/link-auction/render.ts <table.jsonl> [--prompt stance] [--row 0] [--phase bid|mark]
//        [--labels "balanced=balanced;cautious=cautious;bold=bold"]
import { readFileSync } from 'node:fs';
import { seeded } from '../../kit.ts';
import { labelMap, question, type Candidate } from '../../../.claude/skills/botlab/scripts/question.ts';
import { BID, type Turn } from './core.ts';
import model from './model.ts';

const [file = '', ...rest] = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const at = rest.indexOf(`--${name}`);
  return at >= 0 ? (rest[at + 1] ?? fallback) : fallback;
};
const prompt = flag('prompt', 'stance');
const phase = flag('phase', 'bid');
const labels = labelMap(flag('labels', ''));
interface Row {
  id: string;
  seat: number;
  state: unknown;
  options: { name: string; key: string }[];
}
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row);
// rows of the asked phase where the options really differ (a model is never asked the others)
const usable = rows.filter((row) => (model.unpack(row.state).phase === BID) === (phase === 'bid') && new Set(row.options.map((option) => option.key)).size > 1);
const row = usable[Number(flag('row', '0'))];
if (!row) throw new Error('no such row');
const state = model.unpack(row.state);
const candidates: Candidate<Turn>[] = [];
for (const option of row.options) {
  if (!candidates.some((candidate) => model.key(candidate.turn) === option.key)) candidates.push({ name: option.name, turn: model.turnOf(state, option.key) });
}
const { ask, listed } = question(model, state, row.seat, candidates, prompt, seeded(5), labels);
console.log(`=== position ${row.id}, prompt "${prompt}" ===\n\n--- state ---\n${ask.state}\n\n--- instructions ---\n${ask.instructions}\n\n--- options ---`);
for (const [name, text] of Object.entries(ask.options)) console.log(`${name}: ${text}`);
console.log(`\n(listed order → option names: ${listed.map((candidate) => candidate.name).join(', ')}; ${String(ask.state.length + ask.instructions.length + Object.values(ask.options).join('').length)} characters)`);
