import { useEffect, useLayoutEffect } from 'react';
import type { RefObject } from 'react';

// A picture table that stands taller than the stage is drawn smaller, the way a game scales its board to the screen,
// down to a size that still reads (DESIGN-7); only below that does the stage scroll. This is the legacy `fitStage`
// of public/app.js, kept here because the game's table is the one picture that needs it: the zoom goes on the
// shell's table box and `--stage-zoom` on the stage, where the play CSS reads it.

/** The smallest the table is drawn before the stage scrolls instead. */
export const MIN_ZOOM = 0.72;
const STEPS = 4;

/** The next zoom for a table whose stage is `stage` tall and shows `content` of it: the one that fits, or the floor. */
export function nextZoom(zoom: number, stage: number, content: number): number {
  return Math.max(MIN_ZOOM, Math.floor(((zoom * stage) / content) * 100 - 1) / 100);
}

function fit(box: HTMLElement, stage: HTMLElement) {
  let zoom = 1;
  const draw = () => {
    box.style.zoom = zoom === 1 ? '' : String(zoom);
    stage.style.setProperty('--stage-zoom', String(zoom));
  };
  draw();
  for (
    let step = 0;
    step < STEPS && zoom > MIN_ZOOM && stage.scrollHeight > stage.clientHeight + 1;
    step += 1
  ) {
    zoom = nextZoom(zoom, stage.clientHeight, stage.scrollHeight);
    draw();
  }
}

/** Fits the table drawn in `table` to its stage after every drawing and whenever the stage changes size. */
export function useStageFit(table: RefObject<HTMLElement | null>, drawing: unknown) {
  useLayoutEffect(() => {
    const node = table.current;
    const box = node?.closest<HTMLElement>('#variant-board');
    const stage = node?.closest<HTMLElement>('#board-stage');
    if (box && stage) fit(box, stage);
  }, [table, drawing]);

  useEffect(() => {
    const node = table.current;
    const box = node?.closest<HTMLElement>('#variant-board');
    const stage = node?.closest<HTMLElement>('#board-stage');
    if (!box || !stage) return;
    let size = '';
    const watch = new ResizeObserver(() => {
      const now = `${String(stage.clientWidth)}x${String(stage.clientHeight)}`;
      if (now === size) return;
      size = now;
      fit(box, stage);
    });
    watch.observe(stage);
    return () => {
      watch.disconnect();
      box.style.zoom = '';
      stage.style.removeProperty('--stage-zoom');
    };
  }, [table]);
}
