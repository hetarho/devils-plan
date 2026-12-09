// Turns the toolkit's task templates (assets/tasks/) into task files of a gusta project, one per lab stage, so that
// `/gusta-start` runs the whole lab for one game: profile, core, referee and gates, game model, contest, decision
// tables, model choosers, difficulty ladder, dashboard, product change request.
//
//   node <kit>/tasks.ts --game <id> [--dir spec/tasks] [--state spec/STATE.md | --no-state] [--dry]
//        [--title "Wall Go"]               the game's name in task titles (default: the id)
//        [--ssot "GAMES-14 GAMES-11"]      the spec decisions the game's bots are bound by (default: -)
//        [--base "GAMES@40"]               default: each cited domain at its current rev in STATE; with no --ssot, ARCH
//        [--run claude/sonnet@medium]      the run recommendation of every task (default: -)
//        [--ids T301,T302,…]               ids reserved with `vibe task reserve`; default: the next free numbers
//        [--entrants search,rollout,…]     one entrant task per named kind of strategy; without it the contest task
//                                          writes the entrants itself
//        [--models yes|no]                 default: read `model-stages:` in <lab>/games/<id>/INTAKE.md; a missing
//                                          intake or `none` leaves the model task out
// A template's first line names its slug, the slugs it depends on and when it applies; dependencies are rewritten to
// the ids given here. --dry prints the plan and writes nothing. Task files are written only when none of them
// exists yet; STATE gets one row per task at the end of its `## tasks` table.
//
// This is a stopgap until gusta links a task collection itself: it does not run `vibe plan-sync`, `vibe task reserve`
// or `vibe plan-push`, and it does not touch STATE `## next`. See assets/tasks/README.md.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flags, labRoot } from './labs.ts';

const args = flags(process.argv.slice(2));
const game = args.get('game');
if (!game) throw new Error('missing --game');
const dir = resolve(args.get('dir') ?? 'spec/tasks');
const dry = args.has('dry');
const title = args.get('title') ?? game;
const ssot = (args.get('ssot') ?? '-').trim() || '-';
const run = args.get('run') ?? '-';
const entrants = (args.get('entrants') ?? '').split(',').map((name) => name.trim()).filter(Boolean);
const stateFile = args.has('no-state') ? null : resolve(args.get('state') ?? join(dirname(dir), 'STATE.md'));
const state = stateFile && existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : null;

for (const ref of ssot === '-' ? [] : ssot.split(/\s+/)) {
  if (!/^[A-Z]{2,6}-\d+$/.test(ref)) throw new Error(`tasks: --ssot takes decision ids such as GAMES-14, not "${ref}"`);
}
for (const name of entrants) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`tasks: an entrant name is a file name in strategies/ (lower case, digits, hyphens), not "${name}"`);
}

/** The rows of one `## <name>` table in STATE, as cells. */
function rows(name: string): string[][] {
  if (!state) return [];
  const lines = state.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${name}`);
  if (start < 0) return [];
  const out: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    if (!line.startsWith('|') || /^\|\s*-/.test(line)) continue;
    out.push(line.split('|').slice(1, -1).map((cell) => cell.trim()));
  }
  return out.slice(1);
}

// ---- base: the rev each cited domain has now ----
const revs = new Map(rows('ssot').map((row) => [row[0] as string, row[1] as string]));
const domains = ssot === '-' ? [] : [...new Set(ssot.split(/\s+/).map((ref) => ref.slice(0, ref.indexOf('-'))))];
const base =
  args.get('base') ??
  ((domains.length ? domains : ['ARCH'])
    .filter((domain) => revs.has(domain))
    .map((domain) => `${domain}@${revs.get(domain) as string}`)
    .join(' ') ||
    '-');

// ---- which templates apply ----
const intakeFile = resolve(labRoot(), 'games', game, 'INTAKE.md');
const stages = existsSync(intakeFile) ? (/^\s*-?\s*model-stages:\s*(\w+)/m.exec(readFileSync(intakeFile, 'utf8'))?.[1] ?? null) : null;
const models = args.has('models') ? args.get('models') === 'yes' : stages !== null && stages !== 'none';

interface Template {
  slug: string;
  deps: string[];
  when: string;
  body: string;
}
const templateDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'tasks');
const templates: Template[] = readdirSync(templateDir)
  .filter((file) => /^\d+\..+\.md$/.test(file))
  .sort()
  .map((file) => {
    const text = readFileSync(join(templateDir, file), 'utf8');
    const end = text.indexOf('\n');
    const meta = /^<!-- botlab-task slug=(\S+) dep=(\S+) when=(\S+) -->$/.exec(text.slice(0, end));
    if (!meta) throw new Error(`tasks: ${file} does not start with a "<!-- botlab-task slug=… dep=… when=… -->" line`);
    return { slug: meta[1] as string, deps: meta[2] === '-' ? [] : (meta[2] as string).split(','), when: meta[3] as string, body: text.slice(end + 1) };
  });

interface Task {
  key: string;
  template: Template;
  strand: string;
}
const planned: Task[] = [];
for (const template of templates) {
  if (template.when === 'models' && !models) continue;
  if (template.when === 'entrant') for (const strand of entrants) planned.push({ key: `entrant:${strand}`, template, strand });
  else planned.push({ key: template.slug, template, strand: '' });
}

// ---- ids ----
const numbered = (folder: string): number[] =>
  existsSync(folder) ? readdirSync(folder).flatMap((file) => (/^T(\d+)\./.exec(file) ? [Number(/^T(\d+)\./.exec(file)?.[1])] : [])) : [];
const taken = [...numbered(dir), ...numbered(join(dir, 'done')), ...rows('tasks').flatMap((row) => (/^T\d+$/.test(row[0] ?? '') ? [Number((row[0] as string).slice(1))] : []))];
const given = (args.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean);
if (given.length && given.length < planned.length) throw new Error(`tasks: ${String(planned.length)} tasks need ${String(planned.length)} ids, --ids has ${String(given.length)}`);
for (const id of given) {
  if (!/^T\d{3,}$/.test(id)) throw new Error(`tasks: "${id}" is not a task id`);
  if (taken.includes(Number(id.slice(1)))) throw new Error(`tasks: ${id} is already used in ${dir} or STATE`);
}
const first = Math.max(0, ...taken) + 1;
const ids = new Map(planned.map((task, at) => [task.key, given[at] ?? `T${String(first + at).padStart(3, '0')}`]));

// ---- fill ----
const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => values[name] ?? whole);
const files = planned.map((task) => {
  const deps = task.template.deps.flatMap((slug) =>
    slug === 'entrant*' ? planned.filter((other) => other.template.when === 'entrant').map((other) => ids.get(other.key) as string) : ids.has(slug) ? [ids.get(slug) as string] : [],
  );
  const id = ids.get(task.key) as string;
  const text = fill(task.template.body, { id, game, title, ssot, base, run, strand: task.strand, dep: deps.join(' ') || '-' });
  const left = /\{\{\w+\}\}/.exec(text);
  if (left) throw new Error(`tasks: template ${task.template.slug} has a placeholder this script does not know: ${left[0]}`);
  const heading = /^# (T\d+) (.+)$/m.exec(text);
  if (!heading) throw new Error(`tasks: template ${task.template.slug} has no "# {{id}} <title>" line`);
  const name = `${id}.${game}-bot-${task.template.slug}${task.strand ? `-${task.strand}` : ''}.md`;
  return { id, name, text, deps, heading: heading[2] as string };
});
const row = (file: (typeof files)[number]): string => `| ${file.id} | ${file.heading} | ${domains.join(' ') || '-'} | ${file.deps.join(' ') || '-'} | todo | - |`;

// ---- write ----
console.log(`${dry ? 'Plan' : 'Tasks'} for ${game} (${String(files.length)}), in dependency order:`);
for (const file of files) console.log(`  ${file.id}  dep ${file.deps.join(' ') || '-'}  ${join(dir, file.name)}`);
if (!models) {
  console.log(
    `The model task is left out: ${stages === null ? `${intakeFile} is missing or has no model-stages line` : 'INTAKE says model-stages: none'}. Answer stage 0 of the skill and run again with --models yes to add it.`,
  );
}
if (!entrants.length) console.log('No entrant tasks: the contest task writes the entrants itself. --entrants a,b,c gives each kind its own task.');
if (dry) {
  console.log(`\nRows for the \`## tasks\` table of ${stateFile ?? 'STATE'}:`);
  for (const file of files) console.log(row(file));
} else {
  const existing = files.filter((file) => existsSync(join(dir, file.name)));
  if (existing.length) throw new Error(`tasks: ${existing.map((file) => file.name).join(', ')} already exist in ${dir}; nothing was written`);
  mkdirSync(dir, { recursive: true });
  for (const file of files) writeFileSync(join(dir, file.name), file.text);
  if (state && stateFile) {
    const lines = state.split('\n');
    const start = lines.findIndex((line) => line.trim() === '## tasks');
    if (start < 0) console.log(`${stateFile} has no \`## tasks\` table: add these rows yourself.\n${files.map(row).join('\n')}`);
    else {
      let last = start;
      for (let at = start + 1; at < lines.length && !(lines[at] as string).startsWith('## '); at += 1) if ((lines[at] as string).startsWith('|')) last = at;
      lines.splice(last + 1, 0, ...files.map(row));
      writeFileSync(stateFile, lines.join('\n'));
      console.log(`${stateFile}: ${String(files.length)} rows added to \`## tasks\`.`);
    }
  } else console.log(`No STATE file at ${stateFile ?? '(--no-state)'}: add these rows to its \`## tasks\` table.\n${files.map(row).join('\n')}`);
}
console.log(`\nssot ${ssot} · base ${base} · run ${run}.`);
console.log('Not done here: `vibe plan-sync` before, `vibe task reserve` for the ids, the spec-only commit and `vibe plan-push` after, and STATE `## next`. Run the spec lint before /gusta-start.');
