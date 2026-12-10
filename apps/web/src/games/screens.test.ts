import { describe, expect, it } from 'vitest';
import { CUSTOM_SCREENS, screenFor } from './index.ts';
import { SCREEN_ENTRIES } from './screens.tsx';
import { gardenScreen } from './garden/screen.tsx';

describe('screen entries', () => {
  it('has one entry for every screen the games draw themselves', () => {
    for (const id of CUSTOM_SCREENS) expect(typeof SCREEN_ENTRIES[id]).toBe('function');
    expect(Object.keys(SCREEN_ENTRIES).sort()).toEqual([...CUSTOM_SCREENS].sort());
  });

  it('resolves a Garden stage inside Either Or to the Garden entry', () => {
    const screen = screenFor('either-or', { garden: { phase: 'placing' } });
    expect(screen).toEqual({ kind: 'custom', id: 'garden' });
    if (screen.kind !== 'custom') throw new Error('expected a custom screen');
    expect(SCREEN_ENTRIES[screen.id]).toBe(gardenScreen);
  });
});
