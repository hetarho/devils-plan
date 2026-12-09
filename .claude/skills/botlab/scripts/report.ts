// Builds the difficulty dashboard: one self-contained HTML file with the ladder levels.ts found, every candidate on
// one scale, the head-to-head matrix, the ways of making levels compared, time per decision, and a demo in which the
// reader plays the levels (or watches them play) inside the page.
//
//   node <kit>/report.ts --game <id> [--levels <levels.json>] [--out <dashboard.html>] [--lang ko|en]
//        [--title "…"] [--summary <summary.json>] [--seats 2,3] [--budget 100]
// --summary: optional headline facts written by the lab, shown as tiles and a table:
//        { "lead": "…", "facts": [{ "label", "value", "note" }], "layers": [{ "layer", "product", "result" }] }
// --seats: the table sizes the demo offers (the game model must start with each).
//
// The demo runs the lab's own code in the browser. By default that is model.ts (default export: the GameModel),
// players.ts (exports `resolve(spec, { load })`, engine-free) and, when present, view.ts (`draw`, `path`, optional
// `label`, `caption`, `colors`); without view.ts the page shows the model's text board and a button per legal turn.
// A lab whose levels live in its product engine writes demo.ts instead, and the page plays through that:
//   start(specs, random) → state     specs name who sits where, `@me` for the reader
//   model { over, turn, legal, key, play, utility, card.turn }   over that state
//   player(spec, { load }) → a strategy `{ decide(state, context) }`, or `{ move(state, context) → text }` for a
//                            seat the engine plays by itself
//   optional view, seen, seats (the table sizes offered)
// Sources are type-stripped and embedded; the lab's `kit.ts` is loaded as the kit's browser.ts. A module that needs
// Node (`node:` imports) cannot be embedded: the build stops and names the import chain.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { flags, labRoot } from './labs.ts';
import type { Strategy } from './types.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const labDir = resolve(labRoot(), 'games', game);
const levelsFile = args.get('levels') ?? resolve(labDir, 'results', 'levels.json');
const out = args.get('out') ?? resolve(labDir, 'results', 'dashboard.html');
const lang = args.get('lang') ?? 'ko';
const summaryFile = args.get('summary') ?? resolve(labDir, 'results', 'summary.json');
const budgetMs = Number(args.get('budget') ?? '100');
const kitDir = dirname(fileURLToPath(import.meta.url));

interface Levels {
  game: string;
  candidates: { name: string; spec: string }[];
}
const levels = JSON.parse(readFileSync(levelsFile, 'utf8')) as Levels;
const summary = existsSync(summaryFile) ? (JSON.parse(readFileSync(summaryFile, 'utf8')) as unknown) : null;

// ---- which candidates can play in a page, and which strategy files they need ----
const demoFile = resolve(labDir, 'demo.ts');
const playersFile = resolve(labDir, 'players.ts');
const custom = existsSync(demoFile);
const playable: string[] = [];
const files = new Set<string>();
let reason = '';
let seats = (args.get('seats') ?? '2').split(',').map(Number);
type Make = (spec: string, options: { load(file: string): Promise<unknown> }) => Promise<unknown>;
if (custom || (existsSync(playersFile) && existsSync(resolve(labDir, 'model.ts')))) {
  const source = (await import(pathToFileURL(custom ? demoFile : playersFile).href)) as { player?: Make; resolve?: Make; seats?: number[] };
  const make = custom ? source.player : source.resolve;
  if (!make) throw new Error(`report: ${custom ? 'demo.ts must export player' : 'players.ts must export resolve'}`);
  if (!args.has('seats') && source.seats) seats = source.seats;
  for (const candidate of levels.candidates) {
    const needed = new Set<string>();
    try {
      await make(candidate.spec, {
        load: (file) => {
          needed.add(file);
          return import(pathToFileURL(resolve(labDir, 'strategies', `${file}.ts`)).href);
        },
      });
      playable.push(candidate.spec);
      for (const file of needed) files.add(file);
    } catch {
      // a spec that needs Node or a model call (choose?…, direct?…): listed in the page as not playable
    }
  }
} else {
  reason = `No demo: ${relative(process.cwd(), labDir)} needs demo.ts, or model.ts (default export) with players.ts (export resolve).`;
}

// ---- the modules of the demo, dependencies first ----
interface Module {
  id: string;
  code: string;
  deps: [string, string][];
}
const modules: Module[] = [];
const done = new Map<string, string>();
const entryPath = resolve(labDir, '__demo__.ts');
const hop = resolve(labRoot(), 'kit.ts');
const hasView = existsSync(resolve(labDir, 'view.ts'));
const names = [...files];
const load = 'const load = (file) => { if (!files[file]) throw new Error(`strategy ${file} is not in this page`); return files[file]; };';
const entrySource = [
  ...(custom
    ? ["import * as demo from './demo.ts';", "import { seeded, seen as kitSeen } from '../../kit.ts';"]
    : [
        "import model from './model.ts';",
        "import { resolve } from './players.ts';",
        "import { seeded, seen } from '../../kit.ts';",
        hasView ? "import * as view from './view.ts';" : 'const view = null;',
      ]),
  ...names.map((file, at) => `import * as file${String(at)} from './strategies/${file}.ts';`),
  `const files = { ${names.map((file, at) => `${JSON.stringify(file)}: file${String(at)}`).join(', ')} };`,
  load,
  ...(custom
    ? [
        'export const model = demo.model, view = demo.view ?? null, start = demo.start ?? null, seen = demo.seen ?? kitSeen;',
        'export { seeded };',
        'export const player = (spec) => demo.player(spec, { load });',
      ]
    : ['export const start = null;', 'export { model, view, seeded, seen };', 'export const player = (spec) => resolve(spec, { load });']),
].join('\n');

function add(path: string, chain: readonly string[]): string {
  const known = done.get(path);
  if (known !== undefined) return known;
  if (chain.includes(path)) throw new Error(`report: import cycle, which a page cannot load: ${[...chain, path].map((entry) => relative(process.cwd(), entry)).join(' → ')}`);
  const source = path === entryPath ? entrySource : readFileSync(path, 'utf8');
  // types out; an import that named only types is no import at all
  let code = path === entryPath ? source : stripTypeScriptTypes(source, { mode: 'strip' });
  code = code.replace(/\bimport\s*\{\s*\}\s*from\s*(['"])[^'"\n]+\1;?/g, '');
  const deps: [string, string][] = [];
  code = code.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])((?:\.{1,2}\/|node:)[^'"\n]+)\2/g, (_, lead: string, quote: string, specifier: string) => {
    const trail = [...chain, path].map((entry) => relative(process.cwd(), entry)).join(' → ');
    if (specifier.startsWith('node:')) throw new Error(`report: ${trail} imports ${specifier}, which a page cannot load. Keep Node-only code out of model.ts, players.ts, view.ts and the strategies they load.`);
    let target = resolve(dirname(path), specifier);
    if (target === hop) target = resolve(kitDir, 'browser.ts');
    if (!existsSync(target)) throw new Error(`report: ${trail} imports ${specifier}, which does not exist`);
    const id = add(target, [...chain, path]);
    const token = `__BOTLAB_MODULE_${id}__`;
    if (!deps.some(([known]) => known === token)) deps.push([token, id]);
    return `${lead}${quote}${token}${quote}`;
  });
  const id = String(modules.length);
  modules.push({ id, code, deps });
  done.set(path, id);
  return id;
}
let entry = '';
if (!reason) {
  if (!playable.length) reason = 'No demo: none of the candidates can be played in a page.';
  else entry = add(entryPath, []);
}

// ---- the page ----
const template = readFileSync(resolve(kitDir, '..', 'assets', 'dashboard.html'), 'utf8');
const embed = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');
const title = args.get('title') ?? '';
const fill: Record<string, string> = {
  __LANG__: lang,
  __TITLE__: (title || `${levels.game} difficulty`).replace(/[<&]/g, ''),
  __DATA__: embed({ lang, title, levels, summary }),
  __MODULES__: embed({ modules: reason ? [] : modules, entry, playable, seats, budgetMs, reason }),
};
const page = template.replace(/__LANG__|__TITLE__|__DATA__|__MODULES__/g, (key) => fill[key] as string);
writeFileSync(out, page);
const cannot = levels.candidates.filter((candidate) => !playable.includes(candidate.spec)).map((candidate) => candidate.name);
console.log(`${out}: ${(page.length / 1024).toFixed(0)} KB, ${String(modules.length)} modules embedded, ${String(playable.length)} of ${String(levels.candidates.length)} candidates playable in the page.`);
if (cannot.length) console.log(`Not playable in the page (they need Node or a model call): ${cannot.join(', ')}.`);
if (reason) console.log(reason);
