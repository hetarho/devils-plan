// Entry `tuned`: the built-in expert's search and evaluation shape, with every number read from params so that it can
// be tuned by self-play. `tuned?openBorder=0.9&plies=10-6-4` works as a player spec; `tuned?style=expert` is the
// expert itself (same turns, value for value). Keys without a prefix set both boards; `d.<key>` sets only the one-on-one
// board, `t.<key>` only the three-seat first board; `plies` / `tplies` are the reading widths on each.
import { SETUP, setupKinds, type Board, type Turn } from '../core.ts';
import { placements } from '../expert.ts';
import type { WallStrategy } from '../lab.ts';
import { EXPERT_KNOBS, bestOf, rank, type Clock, type Knobs } from './tuned.search.ts';

export { EXPERT_KNOBS, type Knobs };

export interface Config {
  duel: Knobs;
  trio: Knobs;
  plies: number[];
  trioPlies: number[];
  /** Placement draws from this many of the best cells by the expert's placement value (the expert: 2). */
  place: number;
  /** A reading stops widening its root after this many ms (the expert never stops). */
  guardMs: number;
}

const expertConfig = (): Config => ({
  duel: { ...EXPERT_KNOBS },
  trio: { ...EXPERT_KNOBS },
  plies: [8, 5, 4],
  trioPlies: [8, 5, 4],
  place: 2,
  guardMs: Infinity,
});

/**
 * Named settings, applied before any explicit key. `expert` is the built-in expert exactly (no clock guard). The others
 * read four turns deep on a one-on-one board and stop widening the root after `guard` ms. `neutral` is the best setting
 * found by self-play; `aggressive` and `defensive` lean from it toward growing / cutting in and toward sealing.
 */
export const STYLES: Record<string, Record<string, string>> = {
  expert: {},
  neutral: { plies: '8-5-4-3', guard: '60', 'd.openBorder': '0.3', 'd.clutter': '1.6' },
  aggressive: { plies: '8-5-4-3', guard: '60', 'd.openBorder': '0.15', 'd.clutter': '1.6', 'd.rivalBorder': '0.15', 'd.settled': '-0.15', 'd.closing': '-2' },
  defensive: { plies: '8-5-4-3', guard: '60', 'd.openBorder': '0.6', 'd.clutter': '1.6', 'd.settled': '0.2', 'd.closing': '2' },
};
export const DEFAULT_STYLE = 'neutral';

/** One decision under a config. Placements draw as the expert's do. */
export function tunedTurn(board: Board, random: () => number, cfg: Config): Turn {
  const seat = board.turn;
  if (board.phase === SETUP) {
    const kinds = setupKinds(board);
    const pool = placements(board, seat).slice(0, Math.max(1, cfg.place));
    return {
      kind: kinds[Math.floor(random() * kinds.length)] as number,
      place: (pool[Math.floor(random() * pool.length)] as { cell: number }).cell,
    };
  }
  const trio = board.seats >= 3;
  const clock: Clock | undefined = Number.isFinite(cfg.guardMs)
    ? { deadline: performance.now() + cfg.guardMs, out: false }
    : undefined;
  return bestOf(rank(board, seat, trio ? cfg.trioPlies : cfg.plies, trio ? cfg.trio : cfg.duel, clock));
}

const parsePlies = (text: string): number[] => {
  const plies = text.split(/[-,]/).map(Number);
  if (!plies.length || plies.some((width) => !Number.isInteger(width) || width < 1)) throw new Error(`bad plies ${text}`);
  return plies;
};

/** Builds a config from params: the `style` preset first, then every other key on top of it. */
export function configOf(params: Record<string, string>): Config {
  const cfg = expertConfig();
  const style = params.style ?? DEFAULT_STYLE;
  const preset = STYLES[style];
  if (!preset) throw new Error(`unknown style ${style}`);
  const apply = (key: string, value: string): void => {
    if (key === 'style') return;
    if (key === 'plies') cfg.plies = parsePlies(value);
    else if (key === 'tplies') cfg.trioPlies = parsePlies(value);
    else if (key === 'place') cfg.place = Number(value);
    else if (key === 'guard') cfg.guardMs = Number(value);
    else {
      const scope = key.startsWith('d.') ? 'd' : key.startsWith('t.') ? 't' : '';
      const name = scope ? key.slice(2) : key;
      if (!(name in EXPERT_KNOBS)) throw new Error(`unknown param ${key}`);
      const number = Number(value);
      if (!Number.isFinite(number)) throw new Error(`bad value ${key}=${value}`);
      if (scope !== 't') (cfg.duel as unknown as Record<string, number>)[name] = number;
      if (scope !== 'd') (cfg.trio as unknown as Record<string, number>)[name] = number;
    }
  };
  for (const [key, value] of Object.entries(preset)) apply(key, value);
  for (const [key, value] of Object.entries(params)) apply(key, value);
  return cfg;
}

export default function make(params: Record<string, string> = {}): WallStrategy {
  const cfg = configOf(params);
  return { name: 'tuned', decide: (board, { random }) => tunedTurn(board, random, cfg) };
}
