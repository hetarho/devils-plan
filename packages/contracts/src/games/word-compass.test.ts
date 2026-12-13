/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { isRejection, loadEngine } from '@archive/engine';
import { registerWordEdition } from '@archive/engine/word-data';
import { type ControlGroup as ViewGroup, entrySchema, matchViewSchema } from '../match-view.ts';
import * as wordCompass from './word-compass.ts';

// The views of the engine's golden records (every phase, every viewer) are the evidence of what the engine sends.
const fixture = JSON.parse(
  gunzipSync(
    readFileSync(new URL('../../../engine/test/golden/word-compass.json.gz', import.meta.url)),
  ).toString('utf8'),
) as { records: { steps: { views: Record<string, unknown> }[] }[] };

describe('word-compass views', () => {
  it('parse in every phase of the recorded matches', () => {
    const phases = new Set<string>();
    for (const record of fixture.records) {
      for (const step of record.steps) {
        for (const view of Object.values(step.views)) {
          expect(wordCompass.view.safeParse(view).error).toBeUndefined();
          phases.add((view as { phase: string }).phase);
        }
      }
    }
    expect([...phases].sort()).toEqual([
      'choose',
      'envelopes',
      'finished',
      'guesses',
      'hints',
      'practice',
      'scored',
    ]);
  });

  it('parse as the shared match view the app checks, for a guesser who holds a piece', async () => {
    // The app drops a whole room view that fails roomViewSchema, whose `match` is the shared schema. The recorded
    // matches hold no pieces; with one, a guesser gets the second-answer group without a label, and on the site
    // that guesser's screen froze from the guesses on and a reload never got past reconnecting.
    registerWordEdition();
    const engine = await loadEngine('word-compass');
    const seats = [
      { name: '1', bot: false },
      { name: '2', bot: false },
    ];
    let now = Date.UTC(2026, 11, 8);
    const viewOf = (state: unknown, seat: number) =>
      engine.view(state, seat) as { phase: string; groups?: ViewGroup[]; entry?: unknown };
    const play = (state: unknown, seat: number, action: unknown) => {
      const step = engine.act(state, seat, action, now);
      if (isRejection(step)) throw new Error(step.reason);
      return step;
    };
    let step = engine.create({ difficulty: 'normal', pieces: [1, 1] }, 11, seats, now);
    expect(entrySchema.parse(viewOf(step.state, 0).entry).fields).toMatchObject([
      { field: 'answer', label: '테스트할 정답' },
      { field: 'hint', label: '테스트할 문제' },
    ]);
    step = play(step.state, 0, { type: 'practice-done' });
    step = play(step.state, 1, { type: 'practice-done' });
    step = play(step.state, 0, { type: 'envelope', index: 0 });
    step = play(step.state, 1, { type: 'envelope', index: 1 });
    for (const seat of [0, 1]) {
      step = play(step.state, seat, viewOf(step.state, seat).groups?.[0]?.controls[0]?.action);
    }
    expect(viewOf(step.state, 0).phase).toBe('hints');
    // The hint time runs out: the closest word is shown and the guesses open.
    now = step.deadline ?? now;
    step = engine.advance(step.state, now);
    const guesser = viewOf(step.state, 0).entry ? 0 : 1;
    const view = viewOf(step.state, guesser);
    expect(view.phase).toBe('guesses');
    expect(view.groups?.some((group) => group.label === undefined)).toBe(true);
    // The server adds the turn key and the round to the engine's view (apps/server runningMatch).
    const sent = { ...view, turn: 'guesses/1/0', round: 1 };
    expect(matchViewSchema.safeParse(sent).error).toBeUndefined();
  });

  it('accepts the moves and refuses an unknown one or a missing index', () => {
    expect(wordCompass.action.safeParse({ type: 'envelope', index: 2 }).success).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'hint', value: '나무' }).success).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'use-piece' }).success).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'practice-done' }).success).toBe(true);
    expect(
      wordCompass.action.safeParse({ type: 'practice', answer: '나무', hint: '숲' }).success,
    ).toBe(true);
    expect(wordCompass.action.safeParse({ type: 'probe', value: '숲' }).success).toBe(false);
    expect(wordCompass.action.safeParse({ type: 'envelope' }).success).toBe(false);
    expect(wordCompass.action.safeParse({ type: 'other' }).success).toBe(false);
  });
});
