// A weaker version of any player, for difficulty levels: with probability p it plays something else than the
// wrapped player's turn. `how=policy` (default) plays the game's cheap playout policy at `noise`: a plausible but
// shallow turn, the kind of slip a person makes. `how=random` plays any legal turn.
//   weaken?p=0.3[&how=policy|random][&noise=0.5]&of=<player spec>
// `of=` comes last: everything after it is the wrapped spec, so that spec may carry its own `?` and `&`.
import { seen, type GameModel, type Strategy } from './types.ts';

export async function weaken<State, Turn>(
  model: GameModel<State, Turn>,
  text: string,
  resolve: (spec: string) => Promise<Strategy<State, Turn>>,
): Promise<Strategy<State, Turn>> {
  const at = text.indexOf('of=');
  if (at < 0) throw new Error('weaken: needs of=<player spec> as its last parameter');
  const params = new URLSearchParams(text.slice(0, at));
  const p = Number(params.get('p') ?? '0.3');
  const how = params.get('how') ?? 'policy';
  const noise = Number(params.get('noise') ?? '0.5');
  if (!(p >= 0 && p <= 1) || !['policy', 'random'].includes(how)) throw new Error(`weaken: p in 0…1 and how=policy|random, got "${text}"`);
  const inner = await resolve(text.slice(at + 3));
  return {
    name: `weaken?${text}`,
    async decide(state, context) {
      // the wrapped player keeps its own memory under its own key, and is asked only when its turn is used
      if (context.random() >= p) {
        const memo = (context.memo.inner ??= {}) as Record<string, unknown>;
        return inner.decide(state, { ...context, memo });
      }
      if (how === 'random') {
        const turns = model.legal(state);
        return turns[Math.floor(context.random() * turns.length)] as Turn;
      }
      return model.policy(seen(model, state, context.seat), context.random, noise);
    },
  };
}
