/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROPS, PROPS_ATLAS, artFor } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';
import { WORD_ATLAS, WORD_FRAMES } from './word-art.ts';

// Which picture each place of the Hidden Word table gets (T176): read from the roles, tones and states the view
// sends, in the frame order of word-atlas.json.

const manifest = JSON.parse(
  readFileSync(new URL('../../../public/assets/matches/word-atlas.json', import.meta.url), 'utf8'),
) as { cell: number; columns: number; frames: string[] };

const cell = (model: Model, style?: string) => {
  const parent: Surface | undefined = style ? { style } : undefined;
  const art = artFor('word-compass', 'cell', model, parent);
  return art && { atlas: art.atlas, frame: art.frame, prop: art.prop };
};
const word = (name: (typeof WORD_FRAMES)[number], prop: string = name) => ({
  atlas: WORD_ATLAS,
  frame: manifest.frames.indexOf(name),
  prop,
});

describe('Hidden Word art', () => {
  it('names its frames in the order of the atlas manifest', () => {
    expect(manifest).toMatchObject({ cell: 512, columns: 4 });
    expect(manifest.frames).toEqual([...WORD_FRAMES, 'spare', 'spare', 'spare']);
  });

  it('draws hints on cards, stages on tabs and answers on slips, hot or marked when mint', () => {
    expect(cell({ role: 'hint', text: '바다' }, 'word-hints')).toEqual(word('hint-card'));
    expect(cell({ role: 'hint', tone: 'mint' }, 'word-hints')).toEqual(word('hint-card-hot'));
    expect(cell({ role: 'stage', tone: 'muted' }, 'word-hints')).toEqual(word('stage-tab'));
    expect(cell({ role: 'stage', tone: 'muted' }, 'word-answers')).toEqual(word('stage-tab'));
    expect(cell({ role: 'answer' }, 'word-answers')).toEqual(word('answer-slip'));
    expect(cell({ role: 'answer', tone: 'mint' }, 'word-answers')).toEqual(
      word('answer-slip-correct'),
    );
  });

  it('lays my word and the last answer in the opened envelope of the props atlas', () => {
    const envelope = { atlas: PROPS_ATLAS, frame: PROPS['open-envelope'], prop: 'word-envelope' };
    expect(cell({ role: 'secret', tone: 'gold' }, 'word-secret')).toEqual(envelope);
    expect(cell({ role: 'last-answer', tone: 'gold' })).toEqual(envelope);
  });

  it('draws the gauge, the seats with their marks and the reveal banner', () => {
    expect(cell({ role: 'count' }, 'word-gauge')).toEqual(word('hint-counter'));
    expect(cell({ role: 'threshold' }, 'word-gauge')).toEqual(word('threshold-ring'));
    expect(cell({ role: 'stake' }, 'word-gauge')).toEqual(word('stake-token'));
    expect(cell({ role: 'seat' }, 'word-players')).toEqual(word('word-seat-plate', 'word-seat'));
    const setting = { role: 'me', state: 'setting' } as Model;
    expect(cell(setting, 'word-players')).toEqual(word('word-seat-plate-lit', 'word-seat-setting'));
    const done = { role: 'seat', state: 'done' } as Model;
    expect(cell(done, 'word-players')).toEqual(word('word-seat-plate', 'word-seat-done'));
    expect(cell({ role: 'result' }, 'word-result')).toEqual(word('result-banner'));
    expect(cell({ role: 'gain' }, 'word-result')).toBeUndefined();
  });

  it('leaves other games and other places alone', () => {
    expect(artFor('draw-limit', 'cell', { role: 'hint' }, { style: 'word-hints' })).toBeUndefined();
    expect(cell({ role: 'seat' }, 'word-gauge')).toBeUndefined();
    expect(cell({ text: '참가자' })).toBeUndefined();
  });
});
