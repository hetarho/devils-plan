// A match worker: reads one MatchSpec per line on stdin, plays it, writes one MatchResult per line on stdout.
import { createInterface } from 'node:readline';
import { loadLab } from './labs.ts';
import type { MatchSpec } from './types.ts';

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  if (!line.trim()) continue;
  const spec = JSON.parse(line) as MatchSpec;
  try {
    const result = await (await loadLab(spec.game)).play(spec);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({ id: spec.id, game: spec.game, players: spec.players, seed: spec.seed, opening: spec.opening, score: [], detail: {}, decisions: [], meanMs: [], maxMs: [], faults: [], error: error instanceof Error ? (error.stack ?? error.message) : String(error) })}\n`,
    );
  }
}
