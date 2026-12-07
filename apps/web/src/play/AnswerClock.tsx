import { useEffect, useState } from 'react';
import { clockText, lockText, secondsLeft } from './play-model.ts';
import type { ClockModel } from './play-model.ts';

/**
 * The status strip's clock (PLAY-12). A public turn is the first item of the strip on a narrow screen; the
 * element keeps its place (hidden, but taking its room) while no clock shows, so a turn change moves nothing.
 * `remaining` is the time left as of the view; `epoch` changes with each new view so the count restarts.
 */
export function AnswerClock({
  clock,
  epoch,
  onExpire,
}: {
  clock: ClockModel;
  epoch: unknown;
  onExpire?: (() => void) | undefined;
}) {
  const [seconds, setSeconds] = useState<number | undefined>(
    clock.remaining === undefined ? undefined : secondsLeft(clock.remaining, 0),
  );
  useEffect(() => {
    if (clock.remaining === undefined) {
      setSeconds(undefined);
      return;
    }
    const deadline = performance.now() + clock.remaining;
    let expired = false;
    const tick = () => {
      const now = performance.now();
      setSeconds(secondsLeft(deadline, now));
      if (now >= deadline && !expired) {
        expired = true;
        onExpire?.();
      }
    };
    tick();
    const timer = setInterval(tick, 200);
    return () => {
      clearInterval(timer);
    };
    // The count restarts with each new view, not when the callback changes.
  }, [clock.remaining, epoch]);

  const shown = clock.remaining !== undefined && seconds !== undefined;
  const text = shown ? (clock.locked ? lockText(seconds) : clockText(seconds)) : clockText(0);
  const urgent = shown && !clock.locked && seconds <= 5 && seconds > 0;
  return (
    <p
      id="answer-clock"
      className="observation-clock"
      hidden={!shown}
      data-public-turn={clock.publicTurn && shown ? '' : undefined}
      data-urgent={urgent ? '' : undefined}
      data-idle={!shown && clock.reserve ? '' : undefined}
    >
      {shown || clock.reserve ? text : ''}
    </p>
  );
}
