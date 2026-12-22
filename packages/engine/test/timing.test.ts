import { describe, expect, it } from 'vitest';
import { cpuNow } from './timing.ts';

// The timing guards of the step tests stand on these two properties of the clock (T501).
describe('cpuNow', () => {
  it('leaves out the time this thread waits', () => {
    const wall = performance.now();
    const cpu = cpuNow();
    // A sleep stands in for a busy machine keeping the test off the CPU.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    expect(performance.now() - wall).toBeGreaterThanOrEqual(190);
    expect(cpuNow() - cpu).toBeLessThan(50);
  });

  it('counts the work this thread does', () => {
    const cpu = cpuNow();
    let sum = 0;
    for (let spin = 0; spin < 1e9 && cpuNow() - cpu < 20; spin += 1) sum += Math.sqrt(spin);
    expect(sum).toBeGreaterThan(0);
    expect(cpuNow() - cpu).toBeGreaterThanOrEqual(20);
  });
});
