// Scores each candidate (params text) against an opponent over a fixed opening set.
//   node sweep.ts [--game duel|trio] [--n 100] [--seed 1000] [--opening book|own] [--vs 'style=expert'] cand1 cand2 ...
import { measure, parse, range, stop } from './pool.ts';

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const value = argv[i + 1] as string;
  argv.splice(i, 2);
  return value;
};
const game = flag('game', 'duel') as 'duel' | 'trio';
const n = Number(flag('n', '100'));
const seed = Number(flag('seed', '1000'));
const opening = flag('opening', 'book') as 'book' | 'own';
const vs = flag('vs', 'style=expert');
const firstOnly = flag('first', '0') === '1';
for (const cand of argv.length ? argv : ['style=expert']) {
  const t = Date.now();
  const s = await measure(game, parse(cand), parse(vs), range(seed, n), opening, firstOnly);
  console.log(
    `${game} ${opening} n=${s.n} ${cand.padEnd(40)} score ${(100 * s.mean).toFixed(1)}% ±${(196 * s.se).toFixed(1)}` +
      (game === 'duel' ? ` margin ${s.margin >= 0 ? '+' : ''}${s.margin.toFixed(2)}` : '') +
      (game === 'trio' ? ` first ${(100 * s.firstRate).toFixed(1)}%` : '') +
      ` | ${s.ms.toFixed(1)} ms mean, ${s.maxMs.toFixed(0)} max | ${((Date.now() - t) / 1000).toFixed(0)} s`,
  );
}
stop();
