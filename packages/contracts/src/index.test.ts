import { describe, expect, it } from 'vitest';
import { CONTRACTS_ENGINE, CONTRACTS_PACKAGE } from './index.ts';

describe('contracts package', () => {
  it('exports its entry point and reaches the engine package', () => {
    expect(CONTRACTS_PACKAGE).toBe('contracts');
    expect(CONTRACTS_ENGINE).toBe('engine');
  });
});
