import type { Art } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';
import './word-compass.css';

export const WORD_ATLAS = '/assets/matches/word-atlas.webp';

/** Order of the standalone marks in word-atlas.json (4×4 cells). */
export const WORD_FRAMES = [
  'setter-quill',
  'done-stamp',
  'threshold-ring',
  'stake-token',
  'open-envelope',
  'piece-token',
] as const;
type WordFrame = (typeof WORD_FRAMES)[number];

const mark = (name: WordFrame, prop: string = name): Art => ({
  atlas: WORD_ATLAS,
  frame: WORD_FRAMES.indexOf(name),
  prop,
  overlay: false,
});

// The shared prop renderer supplies the picture element. CSS draws the kit on it with border-image.
const kit = (name: string, prop: string): Art => ({
  atlas: `/assets/ui/${name}.webp`,
  frame: 0,
  prop,
  overlay: false,
});

export function wordCell(model: Model, parent: Surface | undefined): Art | undefined {
  const style = parent?.style;
  if (style === 'word-hints' || style === 'word-answers') {
    if (model.role === 'stage') return kit('brass-counter', 'stage-tab');
    if (model.role === 'hint')
      return kit('paper-card', model.tone === 'mint' ? 'hint-card-hot' : 'hint-card');
    if (model.role === 'answer')
      return kit('paper-slip', model.tone === 'mint' ? 'answer-slip-correct' : 'answer-slip');
  }
  if (model.role === 'secret' || model.role === 'last-answer') {
    return mark('open-envelope', 'word-envelope');
  }
  if (style === 'word-gauge') {
    if (model.role === 'count') return kit('brass-counter', 'hint-counter');
    if (model.role === 'threshold') return mark('threshold-ring');
    if (model.role === 'stake') return mark('stake-token');
  }
  if (style === 'word-players' && (model.role === 'seat' || model.role === 'me')) {
    const { state } = model as Model & { state?: unknown };
    if (state === 'setting') return kit('walnut-plate-lit', 'word-seat-setting');
    return kit('walnut-plate', state === 'done' ? 'word-seat-done' : 'word-seat');
  }
  if (style === 'word-result' && model.role === 'result') return kit('ribbon', 'result-banner');
  return undefined;
}
