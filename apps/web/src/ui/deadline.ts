/** Whole seconds left, never below zero. */
export const secondsLeft = (deadline: number, now: number): number =>
  Math.max(0, Math.ceil((deadline - now) / 1000));

/** Show the current second immediately and wake at each change until expiry or cancellation. */
export function startCountdown(
  remaining: number,
  show: (seconds: number) => void,
  onExpire?: () => void,
): () => void {
  const deadline = performance.now() + remaining;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function tick() {
    const seconds = secondsLeft(deadline, performance.now());
    show(seconds);
    if (seconds === 0) {
      onExpire?.();
      return;
    }
    // A late callback skips missed seconds. Round the delay up so a fractional ms never becomes zero.
    const nextChange = deadline - (seconds - 1) * 1000;
    timer = setTimeout(tick, Math.max(1, Math.ceil(nextChange - performance.now())));
  }

  tick();
  return () => {
    clearTimeout(timer);
  };
}
