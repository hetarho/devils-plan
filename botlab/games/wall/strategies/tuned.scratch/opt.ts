// Joint tuning by self-play against a fixed opponent (default: the expert), fresh mirrored openings every round.
//   node opt.ts cem  --dims 'openBorder:log:0.1:3,clutter:log:0.05:5' [--base 'plies=8-5-4'] [--pop 8] [--k 40] [--gens 10]
//   node opt.ts spsa --dims ... [--k 40] [--iters 30] [--c 0.25] [--a 0.5]
// Dims: name:log|lin:lo:hi[:init]. Coordinates are normalised to [0,1] over lo..hi (log scale for `log`).
import { measure, parse, range, stop, type Params } from './pool.ts';
import { EXPERT_KNOBS } from '../tuned.ts';

const argv = process.argv.slice(2);
const mode = argv.shift() ?? 'cem';
const flag = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : (argv[i + 1] as string);
};
const game = flag('game', 'duel') as 'duel' | 'trio';
const base = parse(flag('base', ''));
const vs = parse(flag('vs', 'style=expert'));
const k = Number(flag('k', '40'));
const seed0 = Number(flag('seed', '20000'));
const prefix = flag('prefix', '');
const firstOnly = flag('first', '0') === '1';
const metric = (s: { mean: number; firstRate: number }): number => (firstOnly ? s.firstRate : s.mean);

interface Dim {
  name: string;
  log: boolean;
  lo: number;
  hi: number;
  init: number;
}
const dims: Dim[] = flag('dims', '')
  .split(',')
  .map((text) => {
    const [name = '', kind, lo, hi, init] = text.split(':');
    const key = name.replace(/^[dt]\./, '');
    const fallback = (EXPERT_KNOBS as unknown as Record<string, number>)[key] ?? Number(lo);
    return { name, log: kind === 'log', lo: Number(lo), hi: Number(hi), init: init === undefined ? fallback : Number(init) };
  });
const toUnit = (d: Dim, v: number): number =>
  d.log ? Math.log(v / d.lo) / Math.log(d.hi / d.lo) : (v - d.lo) / (d.hi - d.lo);
const fromUnit = (d: Dim, u: number): number => {
  const c = Math.min(1, Math.max(0, u));
  return d.log ? d.lo * (d.hi / d.lo) ** c : d.lo + c * (d.hi - d.lo);
};
const round = (v: number): string => String(Number(v.toPrecision(3)));
const paramsOf = (u: number[]): Params => {
  const p: Params = { ...base };
  dims.forEach((d, i) => {
    p[prefix + d.name] = round(fromUnit(d, u[i] as number));
  });
  return p;
};
const show = (p: Params): string => new URLSearchParams(p).toString();

let rng = 12345;
const rand = (): number => {
  rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
  return rng / 4294967296;
};
const gauss = (): number => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());

let nextSeed = seed0;
const fresh = (): number[] => {
  const seeds = range(nextSeed, k);
  nextSeed += k;
  return seeds;
};

if (mode === 'cem') {
  const pop = Number(flag('pop', '8'));
  const gens = Number(flag('gens', '10'));
  const elite = Number(flag('elite', String(Math.max(2, Math.floor(pop / 3)))));
  let mu = dims.map((d) => toUnit(d, d.init));
  let sigma = dims.map(() => Number(flag('sigma', '0.2')));
  for (let gen = 0; gen < gens; gen += 1) {
    const seeds = fresh();
    const cands: number[][] = [mu.slice()];
    while (cands.length < pop) cands.push(mu.map((m, i) => Math.min(1, Math.max(0, m + (sigma[i] as number) * gauss()))));
    const scored: { u: number[]; score: number }[] = [];
    for (const u of cands) {
      const s = await measure(game, paramsOf(u), vs, seeds, 'book', firstOnly);
      scored.push({ u, score: metric(s) });
      console.log(`  gen ${gen} ${(100 * metric(s)).toFixed(1)}% ${show(paramsOf(u))}`);
    }
    scored.sort((x, y) => y.score - x.score);
    const top = scored.slice(0, elite);
    const newMu = dims.map((_, i) => top.reduce((s, c) => s + (c.u[i] as number), 0) / top.length);
    const newSigma = dims.map((_, i) =>
      Math.max(0.03, Math.sqrt(top.reduce((s, c) => s + ((c.u[i] as number) - (newMu[i] as number)) ** 2, 0) / top.length)),
    );
    mu = mu.map((m, i) => 0.3 * m + 0.7 * (newMu[i] as number));
    sigma = sigma.map((s, i) => 0.3 * s + 0.7 * (newSigma[i] as number));
    console.log(`gen ${gen}: mean-candidate ${(100 * (scored.find((c) => c.u === cands[0])?.score ?? 0)).toFixed(1)}%, best ${(100 * (scored[0]?.score ?? 0)).toFixed(1)}% → mu ${show(paramsOf(mu))} sigma ${sigma.map((s) => s.toFixed(2)).join(',')}`);
  }
  console.log(`FINAL ${show(paramsOf(mu))}`);
} else if (mode === 'spsa') {
  const iters = Number(flag('iters', '30'));
  const c0 = Number(flag('c', '0.15'));
  const a0 = Number(flag('a', '0.6'));
  let theta = dims.map((d) => toUnit(d, d.init));
  const avg = theta.slice();
  for (let it = 0; it < iters; it += 1) {
    const c = c0 / (it + 1) ** 0.101;
    const a = a0 / (it + 1 + iters / 10) ** 0.602;
    const delta = dims.map(() => (rand() < 0.5 ? -1 : 1));
    const plus = theta.map((t, i) => t + c * (delta[i] as number));
    const minus = theta.map((t, i) => t - c * (delta[i] as number));
    const seeds = fresh();
    const sp = await measure(game, paramsOf(plus), vs, seeds, 'book', firstOnly);
    const sm = await measure(game, paramsOf(minus), vs, seeds, 'book', firstOnly);
    const diff = metric(sp) - metric(sm);
    theta = theta.map((t, i) => Math.min(1, Math.max(0, t + (a * diff) / (2 * c) * (delta[i] as number))));
    theta.forEach((t, i) => {
      avg[i] = 0.8 * (avg[i] as number) + 0.2 * t;
    });
    console.log(`it ${it}: + ${(100 * metric(sp)).toFixed(1)}% − ${(100 * metric(sm)).toFixed(1)}% → ${show(paramsOf(theta))}`);
  }
  console.log(`FINAL ${show(paramsOf(theta))}\nAVG ${show(paramsOf(avg))}`);
}
stop();
