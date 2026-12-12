import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startCountdown } from './deadline.ts';

describe('whole-second countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(0);
    // Move the clock separately from timer delivery to simulate a suspended tab.
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows the initial time, then wakes once per second and stops at zero', () => {
    const shown: number[] = [];
    const expire = vi.fn();
    startCountdown(60_000, (seconds) => shown.push(seconds), expire);
    expect(shown).toEqual([60]);
    vi.advanceTimersByTime(60_000);
    expect(shown).toEqual(Array.from({ length: 61 }, (_, index) => 60 - index));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(shown).toHaveLength(61);
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it.each([1000.5, 1001])('rounds up both the display and the first wait for %s ms', (ms) => {
    const shown: number[] = [];
    startCountdown(ms, (seconds) => shown.push(seconds));
    vi.advanceTimersByTime(0);
    expect(shown).toEqual([2]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([2, 1]);
    vi.advanceTimersByTime(999);
    expect(shown).toEqual([2, 1]);
    vi.advanceTimersByTime(1);
    expect(shown).toEqual([2, 1, 0]);
  });

  it('expires an already elapsed view immediately without scheduling a timer', () => {
    const show = vi.fn();
    const expire = vi.fn();
    startCountdown(-50, show, expire);
    expect(show).toHaveBeenCalledExactlyOnceWith(0);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('skips missed seconds and resumes on the original deadline', () => {
    const shown: number[] = [];
    startCountdown(4000, (seconds) => shown.push(seconds));
    vi.setSystemTime(1800);
    vi.advanceTimersByTime(1000);
    expect(shown).toEqual([4, 2]);
    vi.advanceTimersByTime(200);
    expect(shown).toEqual([4, 2, 1]);
    vi.advanceTimersByTime(1000);
    expect(shown).toEqual([4, 2, 1, 0]);
  });

  it('cancels the old timer when a fresh view starts another countdown', () => {
    const shown: number[] = [];
    const show = (seconds: number) => shown.push(seconds);
    const oldExpiry = vi.fn();
    const cancel = startCountdown(2000, show, oldExpiry);
    vi.advanceTimersByTime(800);
    cancel();
    startCountdown(2000, show);
    vi.advanceTimersByTime(2000);
    expect(shown).toEqual([2, 2, 1, 0]);
    expect(oldExpiry).not.toHaveBeenCalled();
  });
});
