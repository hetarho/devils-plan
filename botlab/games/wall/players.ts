// Player specs that need no engine: the ported expert and its variants, strategy files, and wrappers around other
// specs. lab.ts adds the specs that need the real engine or a model call; a demo page loads this file alone.
import { weaken, type Strategy } from '../../kit.ts';
import { MOVE, legalTurns, type Board, type Turn } from './core.ts';
import { expertTurn, search } from './expert.ts';
import model from './model.ts';

type WallStrategy = Strategy<Board, Turn>;
type Made = WallStrategy | ((params: Record<string, string>) => WallStrategy);

export interface Resolving {
  /** Gives a strategy file's module. Default: import it from strategies/ (a demo page hands in its own table). */
  load?: (file: string) => Promise<{ default: Made }> | { default: Made };
  /** Resolves a spec nested inside another (default: this resolver), so a lab can add its own kinds. */
  outer?: (spec: string) => Promise<WallStrategy>;
}

const randomStrategy: WallStrategy = {
  name: 'random',
  decide(board, { random }) {
    const turns = legalTurns(board);
    return turns[Math.floor(random() * turns.length)] as Turn;
  },
};
const coreExpert: WallStrategy = {
  name: 'core:expert',
  decide: (board, { random }) => expertTurn(board, random),
};

/**
 * `random`, `core:expert`, `core:rank?k=N`, `core:mix?p=…`, `split?trio=<spec>&duel=<spec>`,
 * `weaken?p=…&of=<spec>` (the kit's weaken.ts), or `<file>[?key=value&…]` in strategies/.
 */
export async function resolve(spec: string, options: Resolving = {}): Promise<WallStrategy> {
  const outer = options.outer ?? ((inner: string) => resolve(inner, options));
  if (spec === 'random') return randomStrategy;
  if (spec === 'core:expert') return coreExpert;
  if (spec.startsWith('weaken?')) return weaken(model, spec.slice(7), outer);
  if (spec.startsWith('split?')) {
    // one strategy on the three-seat first board, another on one-on-one boards: `split?trio=<spec>&duel=<spec>`
    // (a spec with its own `?` or `&` cannot be nested here: use plain file names)
    const params = new URLSearchParams(spec.slice(6));
    const [trio, duel] = await Promise.all([outer(params.get('trio') ?? 'core:expert'), outer(params.get('duel') ?? 'core:expert')]);
    return {
      name: spec,
      decide(board, context) {
        const memo = (context.memo[board.seats === 3 ? 'trio' : 'duel'] ??= {}) as Record<string, unknown>;
        return (board.seats === 3 ? trio : duel).decide(board, { ...context, memo });
      },
    };
  }
  if (spec.startsWith('core:rank?')) {
    // the expert's k-th option by its exact three-turn value (k=1 is its own choice); placements as the expert
    const k = Number(new URLSearchParams(spec.slice(10)).get('k') ?? '1');
    return {
      name: spec,
      decide(board, { random }) {
        if (board.phase !== MOVE) return expertTurn(board, random);
        const ranked = search(board, board.turn, undefined, true).sort((a, b) => b.value - a.value);
        return (ranked[Math.min(k, ranked.length) - 1] as { turn: Turn }).turn;
      },
    };
  }
  if (spec.startsWith('core:mix?')) {
    // the expert, except that with probability p it plays its second option: a dial for "how much does a small
    // loss per decision cost over a game"
    const p = Number(new URLSearchParams(spec.slice(9)).get('p') ?? '0.3');
    return {
      name: spec,
      decide(board, { random }) {
        if (board.phase !== MOVE) return expertTurn(board, random);
        const ranked = search(board, board.turn, undefined, true).sort((a, b) => b.value - a.value);
        return (ranked[random() < p && ranked.length > 1 ? 1 : 0] as { turn: Turn }).turn;
      },
    };
  }
  const [file, query = ''] = spec.split('?');
  const load = options.load ?? ((name: string) => import(new URL(`./strategies/${name}.ts`, import.meta.url).href) as Promise<{ default: Made }>);
  const module = await load(String(file));
  const made = typeof module.default === 'function' ? module.default(Object.fromEntries(new URLSearchParams(query))) : module.default;
  return { ...made, name: spec };
}
