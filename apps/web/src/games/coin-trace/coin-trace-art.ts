// Piggy Bank's table and buttons drawn as objects (DESIGN-11): which picture stands for each control and each place
// the server sends. It reads only the types, roles and tones the view already names and never changes what is sent.

import { prop, num, type Art } from '../../match/match-art.ts';
import { frames } from '../../match/frames.ts';
import type { Model, Surface } from '../../match/match-model.ts';

// Piggy Bank's own objects. Frame order of bank-atlas.json, the same 4×4 sheet of square cells. The marks on a seat
// and the crops of the wide frames are drawn by match.css from this sheet, under the words that stay text.
const BANK_ATLAS = '/assets/matches/bank-atlas.webp';
const BANK = frames([
  'bank-seat-plate',
  'bank-seat-plate-lit',
  'lead-marker',
  'reset-flag',
  'pass-hand',
  'bank-cradle',
  'coin-tray',
  'call-plaque',
  'reset-button-pressed',
] as const);
type BankFrame = keyof typeof BANK;

const bankProp = (name: string, frame: BankFrame = name as BankFrame): Art => ({
  atlas: BANK_ATLAS,
  frame: BANK[frame],
  prop: name,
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
    return bankProp('reset-button-pressed');
  // The coins I am putting in, counted on their tray.
  if (model.appearance === 'bank-count') return bankProp('coin-tray');
  return undefined;
}

// Each seat on its nameplate, lit for the turn; the lead's seat is its own prop so match.css sets the brass token
// beside its 선; an empty place is a cradle; an opened bank is the open pig; the announcement and the answer sit on a
// plaque. The names, points, counts and verdicts stay text over the pictures.
export function coinTraceCell(model: Model, parent: Surface | undefined): Art | undefined {
  if (model.role === 'seat')
    return bankProp(
      model.lead ? 'bank-seat-lead' : 'bank-seat',
      model.tone === 'gold' ? 'bank-seat-plate-lit' : 'bank-seat-plate',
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
  if (model.role === 'bank' && model.tone === 'empty') return bankProp('bank-cradle');
  // The banks a dare opened before the reset, and the latest opening in the notice row.
  if (parent?.style === 'bank-dare' || (model.role === 'opened' && model.tone !== 'empty'))
    return prop('piggy-bank-open', false);
  if ((model.role === 'said' || model.role === 'answer') && model.tone !== 'empty')
    return bankProp('call-plaque');
  return undefined;
}
