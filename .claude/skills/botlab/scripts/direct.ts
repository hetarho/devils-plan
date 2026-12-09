// A direct model player: the model is shown every legal turn (each with what the position looks like after it) and
// names one. No search proposes or filters anything. It answers "how strong is the model by itself at this game",
// the reference point that shows what a shortlist from a bot is worth.
//
// A game's lab resolves the player spec `direct?model=<model id>&prompt=<prompt name>[&cap=60]` with
// `direct(lab, params)`. Above `cap` legal turns a seeded random subset is shown. memo.report counts
// { turns, failed (no usable answer: a random listed turn is played) }.
import { ask, keyStatus } from './models.ts';
import { question } from './question.ts';
import type { GameLab, Strategy } from './types.ts';

export async function direct<State, Turn>(
  lab: GameLab<State, Turn>,
  params: Record<string, string>,
): Promise<Strategy<State, Turn>> {
  const modelId = params.model;
  const promptName = params.prompt ?? 'blind';
  const cap = Number(params.cap ?? '60');
  if (!modelId || !lab.model.prompts[promptName]) throw new Error('direct: needs model=<model id> and a known prompt');
  const key = await keyStatus(modelId);
  if (!key.ok) throw new Error(`direct: the model key is not usable (${key.message})`);
  const { model } = lab;
  return {
    name: 'direct',
    async decide(state, context) {
      const report = (context.memo.report ??= { turns: 0, failed: 0 }) as { turns: number; failed: number };
      report.turns += 1;
      let turns = model.legal(state);
      if (turns.length === 1) return turns[0] as Turn;
      if (turns.length > cap) {
        // a seeded random subset, kept in listing order
        const keep = new Set<number>();
        while (keep.size < cap) keep.add(Math.floor(context.random() * turns.length));
        turns = turns.filter((_, index) => keep.has(index));
      }
      const candidates = turns.map((turn, index) => ({ name: `t${String(index)}`, turn }));
      const { ask: request, listed } = question(model, state, context.seat, candidates, promptName, context.random);
      const reply = await ask({ ...request, model: modelId, tag: `direct:${lab.id}:${promptName}`, timeoutMs: 30000 });
      const picked = reply.choice ? listed[Number(reply.choice.slice(1)) - 1] : undefined;
      if (!picked) {
        report.failed += 1;
        return (turns[Math.floor(context.random() * turns.length)] as Turn);
      }
      return picked.turn;
    },
  };
}
