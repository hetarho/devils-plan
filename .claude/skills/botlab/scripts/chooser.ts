// A chooser is a strategy that asks several other strategies for their turn and plays one of them: the one a
// hand-written rule names from the position's features, the one a model picks from the position's card, or a random
// one (the control). It is how a "decision AI" or an "LLM player" sits at the table: code proposes, the chooser picks.
//
// A game's lab resolves the player spec `choose?…` with `chooser(lab, params)`:
//   choose?set=<name in lab.sets>&by=rule:<name in lab.rules, or an inline rule>
//   choose?options=<spec>|<spec>|…&by=model:<model id>:<prompt name>[&labels=name=label;name=label]
// An option is a player spec, or alias=spec; rules and labels use the alias.
//   choose?set=…&by=random          choose?set=…&by=first
//   choose?set=…&by=judge:<playouts>   picks by Monte Carlo judging, as the decision table's perfect chooser does.
//                                      Seconds a decision: a check that the table's yardstick holds in real games,
//                                      not a player to ship.
// The options share the decision's time budget equally. What the chooser did is left in memo.report:
// { turns, splits (turns where the options disagreed), picks: {option: count}, failed (model gave no answer) }.
import { judge } from './judge.ts';
import { option } from './labs.ts';
import { ask, keyStatus } from './models.ts';
import { labelMap, question, type Candidate } from './question.ts';
import { ruleChoice } from './rules.ts';
import { seen, type GameLab, type Strategy } from './types.ts';

interface Report {
  turns: number;
  splits: number;
  picks: Record<string, number>;
  failed: number;
}

export async function chooser<State, Turn>(
  lab: GameLab<State, Turn>,
  params: Record<string, string>,
): Promise<Strategy<State, Turn>> {
  const entries = (params.set ? lab.sets?.[params.set] : params.options?.split('|').filter(Boolean))?.map(option);
  if (!entries || entries.length < 2) throw new Error(`choose: unknown set "${params.set ?? ''}" or fewer than two options`);
  const names = entries.map((entry) => entry.name);
  const by = params.by ?? 'first';
  const at = by.indexOf(':');
  const kind = at < 0 ? by : by.slice(0, at);
  const rest = at < 0 ? '' : by.slice(at + 1);
  const rule = kind === 'rule' ? (lab.rules?.[rest] ?? rest) : '';
  const modelId = kind === 'model' ? rest.slice(0, rest.lastIndexOf(':')) : '';
  const promptName = kind === 'model' ? rest.slice(rest.lastIndexOf(':') + 1) : '';
  if (!['rule', 'model', 'random', 'first', 'judge'].includes(kind)) throw new Error(`choose: unknown by "${by}"`);
  if (kind === 'model' && (!modelId || !lab.model.prompts[promptName])) throw new Error(`choose: by=model:<model id>:<prompt>, got "${by}"`);
  if (kind === 'model') {
    // a match with a dead key would quietly play the first option every turn
    const key = await keyStatus(modelId);
    if (!key.ok) throw new Error(`choose: the model key is not usable (${key.message})`);
  }
  const labels = labelMap(params.labels ?? '');
  const options = await Promise.all(entries.map((entry) => lab.strategy(entry.spec)));
  const { model } = lab;

  return {
    name: 'choose',
    async decide(state, context) {
      const memos = (context.memo.options ??= names.map(() => ({}))) as Record<string, unknown>[];
      const report = (context.memo.report ??= { turns: 0, splits: 0, picks: {}, failed: 0 }) as Report;
      const proposals: Candidate<Turn>[] = [];
      for (const [which, option] of options.entries()) {
        const turn = await option.decide(seen(model, state, context.seat), {
          ...context,
          budgetMs: context.budgetMs / options.length,
          memo: memos[which] as Record<string, unknown>,
        });
        proposals.push({ name: names[which] as string, turn });
      }
      report.turns += 1;
      const distinct = proposals.filter(
        (proposal, index) => proposals.findIndex((other) => model.key(other.turn) === model.key(proposal.turn)) === index,
      );
      let picked = proposals[0] as Candidate<Turn>;
      if (distinct.length > 1) {
        report.splits += 1;
        if (kind === 'rule') {
          const name = ruleChoice(model.features(state, context.seat), names, rule);
          picked = proposals.find((proposal) => proposal.name === name) ?? picked;
        } else if (kind === 'random') {
          picked = proposals[Math.floor(context.random() * proposals.length)] as Candidate<Turn>;
        } else if (kind === 'judge') {
          const values = judge(model, state, context.seat, distinct.map((candidate) => candidate.turn), Number(rest) || 40, context.random);
          picked = distinct[values.indexOf(Math.max(...values))] ?? picked;
        } else if (kind === 'model') {
          const { ask: request, listed } = question(model, state, context.seat, distinct, promptName, context.random, labels);
          const reply = await ask({ ...request, model: modelId, tag: `play:${lab.id}:${promptName}` });
          if (reply.choice) picked = listed[Number(reply.choice.slice(1)) - 1] ?? picked;
          else report.failed += 1;
        }
        // the name counted is the first option that proposed the picked turn
        const owner = proposals.find((proposal) => model.key(proposal.turn) === model.key(picked.turn)) as Candidate<Turn>;
        report.picks[owner.name] = (report.picks[owner.name] ?? 0) + 1;
      }
      return picked.turn;
    },
  };
}
