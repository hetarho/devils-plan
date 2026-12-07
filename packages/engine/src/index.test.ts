import { describe, expect, it } from 'vitest';
import { ENGINE_PACKAGE } from './index.ts';

describe('engine package', () => {
  it('exports its entry point', () => {
    expect(ENGINE_PACKAGE).toBe('engine');
  });
});
