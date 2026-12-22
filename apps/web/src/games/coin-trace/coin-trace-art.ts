// Piggy Bank's table and buttons drawn as objects (DESIGN-11): which picture stands for each control and each place
// the server sends. It reads only the types, roles and tones the view already names and never changes what is sent.

import { prop, num, type Art } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';

const bankKit = (name: string, propName = name): Art => ({
  atlas: `/assets/ui/${name}.webp`,
  frame: 0,
  prop: propName,
  overlay: false,
});

export function coinTraceControl(
  type: string | undefined,
  model: Model,
  parent: Surface | undefined,
): Art | undefined {
  // Doubt and dare are buzzers here; elsewhere "challenge" names other moves, such as peeling a charm off.
  if (type === 'challenge' || type === 'dare') return prop('buzzer', false, 'buzzer-lit');
  const index = num(model.action?.index);
  // Plus or minus and the colour name stay as the label on the coin; the count stays under it.
  if (type === 'coin' && (index === 0 || index === 1))
    return prop(index ? 'white-coin' : 'black-coin', true);
  // Only here is `vote` a reset request; in branch-choice it is a ballot.
  if (type === 'vote') return prop('reset-button', false);
  // The reset I have asked for: the same button, pressed down. It sends nothing, so only its group names it.
  if (parent?.style === 'bank-reset' && model.disabled && !model.action)
    return {
      atlas: '/assets/matches/bank-atlas.webp',
      frame: 8,
      prop: 'reset-button-pressed',
      overlay: false,
    };
  // The coins I am putting in, counted on their tray.
  if (model.appearance === 'bank-count') return bankKit('bank-coin-tray', 'coin-tray');
  return undefined;
}

// Each seat on its nameplate, lit for the turn; the lead's seat is its own prop so match.css sets the brass token
// beside its 선, or before the name in a narrow seat; an empty place is a cradle; an opened bank is the open pig; the
// announcement and the answer sit on a plaque. The names, points, counts and verdicts stay text over the pictures.
export function coinTraceCell(model: Model, parent: Surface | undefined): Art | undefined {
  if (model.role === 'seat')
    return bankKit(
      model.tone === 'gold' ? 'bank-seat-lit' : 'bank-seat',
      model.lead ? 'bank-seat-lead' : 'bank-seat',
    );
  // A bank on the table: its number on the pig, its place under it. The bank just passed gets a ring as well as red.
  if (
    (model.tone === 'amber' || model.tone === 'red') &&
    /^\d+번$/.test(String(model.text ?? ''))
  ) {
    return prop(
      model.tone === 'red' ? 'piggy-bank-passed' : 'piggy-bank',
      true,
      undefined,
      'piggy-bank',
    );
  }
  if (model.role === 'bank' && model.tone === 'empty')
    return {
      atlas: '/assets/matches/bank-cradle.webp',
      frame: 0,
      prop: 'bank-cradle',
      overlay: false,
    };
  // The banks a dare opened before the reset, and the latest opening in the notice row.
  if (parent?.style === 'bank-dare' || (model.role === 'opened' && model.tone !== 'empty'))
    return prop('piggy-bank-open', false);
  if ((model.role === 'said' || model.role === 'answer') && model.tone !== 'empty')
    return bankKit('bank-call', 'call-plaque');
  return undefined;
}
