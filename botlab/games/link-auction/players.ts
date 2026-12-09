// Player specs that need no engine: the ported levels and their variants, strategy files, and wrappers around
// other specs. lab.ts adds the specs that need the real engine or a model call; a demo page loads this file alone.
import { weaken, type Strategy } from '../../kit.ts';
import { legalTurns, type Board, type Turn } from './core.ts';
import { LEVELS, botTurn, drawFrom, type Level } from './expert.ts';
import model from './model.ts';

type GomokuStrategy = Strategy<Board, Turn>;
type Made = GomokuStrategy | ((params: Record<string, string>) => GomokuStrategy);

export interface Resolving {
  /** Gives a strategy file's module. Default: import it from strategies/ (a demo page hands in its own table). */
  load?: (file: string) => Promise<{ default: Made }> | { default: Made };
  /** Resolves a spec nested inside another (default: this resolver), so a lab can add its own kinds. */
  outer?: (spec: string) => Promise<GomokuStrategy>;
}

const randomStrategy: GomokuStrategy = {
  name: 'random',
  decide(board, { random }) {
    const turns = legalTurns(board);
    return turns[Math.floor(random() * turns.length)] as Turn;
  },
};

/**
 * `random`, `core:<level>[?field=value&…]` (the ported bot; any field of expert.ts `Level` may be overridden),
 * `weaken?p=…&of=<spec>` (the kit's weaken.ts), or `<file>[?key=value&…]` in strategies/.
 */
export async function resolve(spec: string, options: Resolving = {}): Promise<GomokuStrategy> {
  const outer = options.outer ?? ((inner: string) => resolve(inner, options));
  if (spec === 'random') return randomStrategy;
  if (spec.startsWith('weaken?')) return weaken(model, spec.slice(7), outer);
  if (spec.startsWith('core:')) {
    const [name = '', query = ''] = spec.slice(5).split('?');
    const base = LEVELS[name];
    if (!base) throw new Error(`unknown level ${name}`);
    const level: Level = { ...base };
    for (const [field, value] of new URLSearchParams(query)) (level as unknown as Record<string, number>)[field] = Number(value);
    return { name: spec, decide: (board, { random }) => botTurn(board, level, drawFrom(random)) };
  }
  const [file, query = ''] = spec.split('?');
  const load = options.load ?? ((name: string) => import(new URL(`./strategies/${name}.ts`, import.meta.url).href) as Promise<{ default: Made }>);
  const module = await load(String(file));
  const made = typeof module.default === 'function' ? module.default(Object.fromEntries(new URLSearchParams(query))) : module.default;
  return { ...made, name: spec };
}
