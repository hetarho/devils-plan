// Statistics the reports use. Nothing here knows about any game.

/** 95% Wilson score interval for a rate over n trials. */
export function wilson(rate: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const center = rate + (z * z) / (2 * n);
  const spread = z * Math.sqrt((rate * (1 - rate)) / n + (z * z) / (4 * n * n));
  const scale = 1 + (z * z) / n;
  return [Math.max(0, (center - spread) / scale), Math.min(1, (center + spread) / scale)];
}

/** Mean with a normal 95% interval. */
export function meanInterval(values: readonly number[], z = 1.96): { mean: number; low: number; high: number; n: number } {
  const n = values.length;
  if (n === 0) return { mean: NaN, low: NaN, high: NaN, n };
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const variance = n > 1 ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1) : 0;
  const spread = z * Math.sqrt(variance / n);
  return { mean, low: mean - spread, high: mean + spread, n };
}

/**
 * Paired comparison: each pair is the same opening played once from each side, so its two scores are summed.
 * Returns the mean score of A per game with an interval that respects the pairing.
 */
export function pairedScore(pairs: readonly number[]): { mean: number; low: number; high: number; n: number } {
  const { mean, low, high, n } = meanInterval(pairs.map((sum) => sum / 2));
  return { mean, low: Math.max(0, low), high: Math.min(1, high), n };
}

/** Elo difference implied by a score rate. */
export const elo = (rate: number): number =>
  rate <= 0 ? -Infinity : rate >= 1 ? Infinity : -400 * Math.log10(1 / rate - 1);

/**
 * Bradley–Terry strengths from a table of scores (wins[i][j] = points i took off j, draws as halves),
 * as Elo-like ratings centred on 0. A small prior keeps unbeaten or winless players finite.
 */
export function ratings(names: readonly string[], wins: readonly (readonly number[])[], prior = 0.5): number[] {
  const n = names.length;
  let strength = Array<number>(n).fill(1);
  for (let round = 0; round < 400; round += 1) {
    const next = strength.map((_, i) => {
      let won = prior;
      let denom = (prior * 2) / ((strength[i] as number) + 1);
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        const games = (wins[i]?.[j] ?? 0) + (wins[j]?.[i] ?? 0);
        if (!games) continue;
        won += wins[i]?.[j] ?? 0;
        denom += games / ((strength[i] as number) + (strength[j] as number));
      }
      return won / denom;
    });
    const scale = Math.exp(next.reduce((sum, value) => sum + Math.log(value), 0) / n);
    strength = next.map((value) => value / scale);
  }
  return strength.map((value) => 400 * Math.log10(value));
}

export const percent = (value: number, digits = 1): string =>
  Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—';

/** A markdown table. */
export function table(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  const cells = [header.map(String), ...rows.map((row) => row.map(String))];
  const width = header.map((_, column) => Math.max(...cells.map((row) => (row[column] ?? '').length)));
  const line = (row: readonly string[]): string =>
    `| ${row.map((cell, column) => cell.padEnd(width[column] as number)).join(' | ')} |`;
  return [line(cells[0] as string[]), `|${width.map((size) => '-'.repeat(size + 2)).join('|')}|`, ...cells.slice(1).map(line)].join('\n');
}
