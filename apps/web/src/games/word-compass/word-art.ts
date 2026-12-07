// Hidden Word's table drawn as objects (DESIGN-11): which picture of word-atlas, or of the props atlas, stands under
// each place the server sends. It reads only the roles, tones and states the view already names, never changes what
// is sent, and every word and number stays text over its picture (word-compass.css cuts and lays the pictures).

import { PROPS, PROPS_ATLAS, type Art } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';
import './word-compass.css';

export const WORD_ATLAS = '/assets/matches/word-atlas.webp';

/** Frame order of word-atlas.json: a 4×4 sheet of 512px cells, the last three spare. */
export const WORD_FRAMES = [
  'hint-card',
  'hint-card-hot',
  'stage-tab',
  'answer-slip',
  'answer-slip-correct',
  'word-seat-plate',
  'word-seat-plate-lit',
  'setter-quill',
  'done-stamp',
  'hint-counter',
  'threshold-ring',
  'stake-token',
  'result-banner',
] as const;
type WordFrame = (typeof WORD_FRAMES)[number];

// The picture lies under the words, out of flow (word-compass.css), so it never takes a line of its own.
const wordProp = (name: string, frame: WordFrame = name as WordFrame): Art => ({
  atlas: WORD_ATLAS,
  frame: WORD_FRAMES.indexOf(frame),
  prop: name,
  overlay: false,
});

/**
 * Each hint on a card (the hot card at the threshold) and each stage opened by its tab, each answer on a slip (the
 * marked slip when right), my word and the last answer on a slip in the opened envelope, the count on its counter,
 * the threshold by its ring, a stake by its token, each seat on its plate (lit for the seat setting now, its state
 * naming the mark beside its caption) and the outcome of a reveal on its banner.
 */
export function wordCell(model: Model, parent: Surface | undefined): Art | undefined {
  const style = parent?.style;
  if (style === 'word-hints' || style === 'word-answers') {
    if (model.role === 'stage') return wordProp('stage-tab');
    if (model.role === 'hint')
      return wordProp(model.tone === 'mint' ? 'hint-card-hot' : 'hint-card');
    if (model.role === 'answer')
      return wordProp(model.tone === 'mint' ? 'answer-slip-correct' : 'answer-slip');
  }
  if (model.role === 'secret' || model.role === 'last-answer') {
    return {
      atlas: PROPS_ATLAS,
      frame: PROPS['open-envelope'],
      prop: 'word-envelope',
      overlay: false,
    };
  }
  if (style === 'word-gauge') {
    if (model.role === 'count') return wordProp('hint-counter');
    if (model.role === 'threshold') return wordProp('threshold-ring');
    if (model.role === 'stake') return wordProp('stake-token');
  }
  if (style === 'word-players' && (model.role === 'seat' || model.role === 'me')) {
    const { state } = model as Model & { state?: unknown };
    const marked = state === 'setting' || state === 'done';
    return wordProp(
      marked ? `word-seat-${state}` : 'word-seat',
      state === 'setting' ? 'word-seat-plate-lit' : 'word-seat-plate',
    );
  }
  if (style === 'word-result' && model.role === 'result') return wordProp('result-banner');
  return undefined;
}
