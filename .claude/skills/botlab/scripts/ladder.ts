// Reads a decision table and builds the chooser ladder.
//
// A decision table has one row per position: the position's features, and for every option (a strategy, a style, a
// ranked candidate) the turn it would play there with two independent estimates `a` and `b` of how good that turn is.
// From it, without playing one more game, this answers:
//   - how good is each option when always followed (the fixed choosers),
//   - how much a perfect chooser would gain over the best fixed one (the headroom a decision model plays for),
//   - how much of that headroom a simple rule learned from the features captures (cross-validated),
//   - how much a model's recorded picks capture (files written by a game's ask script).
//
//   node <kit>/ladder.ts <table.jsonl> [--by <feature>[:cut1,cut2]] [--learn <depth>] [--choices label=file,label=file]
//        [--rule "lead>2:defensive;lead<-2:aggressive;neutral"]   a hand-written rule: the first clause that holds
//        names the option (a clause's option matches by name or by the end of the name); the last entry is the default.
//        Several rules: separate them with " | ".
//        [--where feature=value[,feature=value]]   only rows whose features match (one kind of decision)
// A table built against several playout rivals also shows each option's value against its worst rival.
import { readFileSync } from 'node:fs';
import { ruleChoice } from './rules.ts';
import { meanInterval, percent, table } from './stats.ts';

export interface Option {
  name: string;
  key: string;
  a: number;
  b: number;
  /** With several playout rivals: the value against the rival this option does worst against. */
  worst?: number;
}
export interface Row {
  id: string;
  features: Record<string, unknown>;
  options: Option[];
}

export const readTable = (file: string): Row[] =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Row);

const mid = (option: { a: number; b: number }): number => (option.a + option.b) / 2;
const at = (row: Row, which: number): Option => row.options[which] as Option;

/**
 * What a perfect chooser is worth on a row. It picks by one estimate and is paid by the other, both ways, so the
 * noise of the estimates does not count as skill (picking the maximum of noisy numbers and reading the same numbers
 * back would overstate it).
 */
export function oracle(row: Row): number {
  const byA = row.options.reduce((best, option) => (option.a > best.a ? option : best));
  const byB = row.options.reduce((best, option) => (option.b > best.b ? option : best));
  return (byA.b + byB.a) / 2;
}

// ---- a small decision tree over the features: which option to follow where ----

interface Leaf {
  pick: number;
}
interface Test {
  feature: string;
  /** Numeric: go left when value < cut. Otherwise: go left when String(value) === equals. */
  cut?: number;
  equals?: string;
}
interface Split extends Test {
  left: Tree;
  right: Tree;
}
type Tree = Leaf | Split;

function bestFixed(rows: readonly Row[], count: number): { pick: number; total: number } {
  let pick = 0;
  let total = -Infinity;
  for (let which = 0; which < count; which += 1) {
    const sum = rows.reduce((value, row) => value + mid(at(row, which)), 0);
    if (sum > total) {
      total = sum;
      pick = which;
    }
  }
  return { pick, total };
}

const MIN_LEAF = 12;

function goesLeft(test: Test, row: Row): boolean {
  const value = row.features[test.feature];
  return test.cut !== undefined ? (value as number) < test.cut : String(value) === test.equals;
}

function grow(rows: readonly Row[], count: number, depth: number): Tree {
  const here = bestFixed(rows, count);
  if (depth === 0 || rows.length < MIN_LEAF * 2) return { pick: here.pick };
  let best: { gain: number; test: Test; left: Row[]; right: Row[] } | null = null;
  for (const feature of Object.keys(rows[0]?.features ?? {})) {
    const values = rows.map((row) => row.features[feature]);
    const candidates: Test[] = [];
    if (values.every((value) => typeof value === 'number')) {
      const sorted = [...new Set(values as number[])].sort((x, y) => x - y);
      // at most a dozen cuts, at evenly spaced ranks, between neighbouring distinct values
      const step = Math.max(1, Math.floor(sorted.length / 12));
      for (let index = step; index < sorted.length; index += step) {
        candidates.push({ feature, cut: ((sorted[index - 1] as number) + (sorted[index] as number)) / 2 });
      }
    } else {
      for (const value of new Set(values.map(String))) candidates.push({ feature, equals: value });
    }
    for (const test of candidates) {
      const left: Row[] = [];
      const right: Row[] = [];
      for (const row of rows) (goesLeft(test, row) ? left : right).push(row);
      if (left.length < MIN_LEAF || right.length < MIN_LEAF) continue;
      const gain = bestFixed(left, count).total + bestFixed(right, count).total - here.total;
      if (!best || gain > best.gain) best = { gain, test, left, right };
    }
  }
  if (!best || best.gain <= 1e-9) return { pick: here.pick };
  return { ...best.test, left: grow(best.left, count, depth - 1), right: grow(best.right, count, depth - 1) };
}

function follow(tree: Tree, row: Row): number {
  let node = tree;
  while (!('pick' in node)) node = goesLeft(node, row) ? node.left : node.right;
  return node.pick;
}

function describe(tree: Tree, names: readonly string[], indent = ''): string {
  if ('pick' in tree) return `${indent}→ ${names[tree.pick] ?? '?'}`;
  const test = tree.cut !== undefined ? `${tree.feature} < ${String(tree.cut)}` : `${tree.feature} is ${tree.equals ?? ''}`;
  return [`${indent}if ${test}:`, describe(tree.left, names, `${indent}  `), `${indent}else:`, describe(tree.right, names, `${indent}  `)].join('\n');
}

/** Values a learned rule earns on rows it was not fitted on (k-fold), one per row, in row order. */
export function learned(rows: readonly Row[], depth: number, folds = 5): number[] {
  const count = rows[0]?.options.length ?? 0;
  const trees = Array.from({ length: folds }, (_, fold) =>
    grow(rows.filter((_, index) => index % folds !== fold), count, depth),
  );
  return rows.map((row, index) => mid(at(row, follow(trees[index % folds] as Tree, row))));
}

/** A hand-written rule as a chooser (see rules.ts for the syntax): one value per row, undefined where it names nothing. */
export function ruled(rows: readonly Row[], rule: string): (number | undefined)[] {
  return rows.map((row) => {
    const name = ruleChoice(row.features, row.options.map((option) => option.name), rule);
    const option = row.options.find((candidate) => candidate.name === name);
    return option ? mid(option) : undefined;
  });
}

// ---- reports ----

function fixedReport(rows: readonly Row[], title: string): void {
  const names = (rows[0]?.options ?? []).map((option) => option.name);
  const differ = rows.filter((row) => new Set(row.options.map((option) => option.key)).size > 1).length / rows.length;
  console.log(`\n### ${title}: ${String(rows.length)} positions; options differ on ${percent(differ)}\n`);
  const rivals = rows.some((row) => row.options.some((option) => option.worst !== undefined));
  console.log(
    table(
      ['option', 'mean value', '95% interval', 'is the best option on', ...(rivals ? ['against its worst rival'] : [])],
      names.map((name, which) => {
        const interval = meanInterval(rows.map((row) => mid(at(row, which))));
        const top = rows.filter((row) => mid(at(row, which)) >= Math.max(...row.options.map(mid)) - 1e-9).length;
        const worst = rows.reduce((sum, row) => sum + (at(row, which).worst ?? mid(at(row, which))), 0) / rows.length;
        return [name, percent(interval.mean), `${percent(Math.max(0, interval.low))} – ${percent(Math.min(1, interval.high))}`, percent(top / rows.length), ...(rivals ? [percent(worst)] : [])];
      }),
    ),
  );
}

interface Chooser {
  label: string;
  /** One value per row, aligned with the rows; undefined where the chooser has no pick. */
  values: (number | undefined)[];
}

function ladder(rows: readonly Row[], choosers: readonly Chooser[]): void {
  const count = rows[0]?.options.length ?? 0;
  const base = bestFixed(rows, count).pick;
  const names = (rows[0]?.options ?? []).map((option) => option.name);
  const baseline = rows.map((row) => mid(at(row, base)));
  const top = rows.map(oracle);
  const room = meanInterval(top.map((value, index) => value - (baseline[index] as number)));
  // a share of the headroom means something only when there is headroom: its interval must clear zero
  const headroom = room.low > 0 ? room.mean : 0;
  const line = (label: string, values: (number | undefined)[]): string[] => {
    const used: { value: number; base: number }[] = [];
    values.forEach((value, index) => {
      if (value !== undefined) used.push({ value, base: baseline[index] as number });
    });
    const mean = used.reduce((sum, entry) => sum + entry.value, 0) / used.length;
    const gain = meanInterval(used.map((entry) => entry.value - entry.base));
    const share = headroom > 1e-9 ? `${((100 * gain.mean) / headroom).toFixed(0)}%` : 'n/a';
    return [
      label,
      String(used.length),
      percent(mean),
      `${(100 * gain.mean).toFixed(1)} (${(100 * gain.low).toFixed(1)} … ${(100 * gain.high).toFixed(1)})`,
      share,
    ];
  };
  console.log(`\n### Chooser ladder (baseline: always ${names[base] ?? '?'})\n`);
  console.log(
    table(
      ['chooser', 'positions', 'value', 'points over baseline (95%)', 'share of headroom'],
      [
        ...names.map((name, which) => line(`always ${name}`, rows.map((row) => mid(at(row, which))))),
        line('uniform random', rows.map((row) => row.options.reduce((sum, option) => sum + mid(option), 0) / row.options.length)),
        ...choosers.map((chooser) => line(chooser.label, chooser.values)),
        line('perfect chooser', top),
      ],
    ),
  );
}

if (process.argv[1]?.endsWith('ladder.ts')) {
  const file = process.argv[2] as string;
  const args = new Map<string, string>();
  for (let i = 3; i < process.argv.length; i += 2) args.set((process.argv[i] as string).slice(2), process.argv[i + 1] as string);
  const where = (args.get('where') ?? '').split(',').filter(Boolean).map((pair) => pair.split('=') as [string, string]);
  const rows = readTable(file).filter((row) => where.every(([feature, value]) => String(row.features[feature]) === value));
  if (rows.length === 0) throw new Error('no rows: check the table file and --where');
  const names = (rows[0]?.options ?? []).map((option) => option.name);
  fixedReport(rows, 'All positions');

  const by = args.get('by');
  if (by) {
    const [feature, cuts] = by.split(':') as [string, string | undefined];
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const value = row.features[feature];
      let label = String(value);
      if (cuts && typeof value === 'number') {
        const edges = cuts.split(',').map(Number);
        const index = edges.findIndex((edge) => value < edge);
        label = index === 0 ? `< ${String(edges[0])}` : index < 0 ? `≥ ${String(edges.at(-1))}` : `${String(edges[index - 1])} … ${String(edges[index])}`;
      }
      groups.set(label, [...(groups.get(label) ?? []), row]);
    }
    for (const [label, group] of groups) fixedReport(group, `${feature} ${label}`);
  }

  const choosers: Chooser[] = [];
  const depth = Number(args.get('learn') ?? '0');
  for (let level = 1; level <= depth; level += 1) {
    choosers.push({ label: `learned rule, depth ${String(level)} (held out)`, values: learned(rows, level) });
  }
  for (const entry of (args.get('choices') ?? '').split(',').filter(Boolean)) {
    const [label, path] = entry.includes('=') ? (entry.split('=') as [string, string]) : [entry, entry];
    const picked = new Map(
      readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const pick = JSON.parse(line) as { id: string; name: string };
          return [pick.id, pick.name] as const;
        }),
    );
    choosers.push({
      label,
      values: rows.map((row) => {
        const option = row.options.find((candidate) => candidate.name === picked.get(row.id));
        return option ? mid(option) : undefined;
      }),
    });
  }
  for (const rule of (args.get('rule') ?? '').split('|').map((entry) => entry.trim()).filter(Boolean)) {
    choosers.push({ label: `rule ${rule}`, values: ruled(rows, rule) });
  }
  ladder(rows, choosers);
  if (depth > 0) {
    console.log(`\nRule fitted on all positions (depth ${String(depth)}), for reading only; its score above is from held-out folds:\n`);
    console.log(describe(grow(rows, names.length, depth), names));
  }
}
