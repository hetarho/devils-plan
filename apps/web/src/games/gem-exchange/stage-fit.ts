import { useEffect, useLayoutEffect } from 'react';
import type { RefObject } from 'react';

// A picture table that stands taller than the stage is drawn smaller, the way a game scales its board to the screen,
// down to a size that still reads (DESIGN-7); only below that does the stage scroll. This is the legacy `fitStage`
// of public/app.js, kept here because the game's table is the one picture that needs it: the zoom goes on the
// shell's table box and `--stage-zoom` on the stage, where the play CSS reads it. The words of the table keep their size
// on screen (DESIGN-21): play.css divides the text steps of the table box by the zoom, so only the rest shrinks.

/** The smallest the table is drawn before the stage scrolls instead. */
export const MIN_ZOOM = 0.72;
const STEPS = 4;

/** A zoom and how tall the table stood on screen with it. */
interface Drawn {
  zoom: number;
  content: number;
}

/**
 * The next smaller zoom for a table that stands `content` tall on a stage of `stage`, never under the floor. The first
 * guess takes the whole table as shrinking. The words do not, so with an earlier drawing the next guess follows how much
 * the table really gave; a table that gave nothing goes to the floor.
 */
export function nextZoom(zoom: number, stage: number, content: number, before?: Drawn): number {
  const gave = before ? before.content - content : 0;
  const fits = !before
    ? (zoom * stage) / content
    : gave > 0
      ? zoom - ((content - stage) * (before.zoom - zoom)) / gave
      : MIN_ZOOM;
  return Math.max(MIN_ZOOM, Math.floor(fits * 100 - 1) / 100);
}

/** Draws a table smaller until it fits its stage, in at most `STEPS` steps; the last one is the floor. */
export function settleZoom(stage: number, draw: (zoom: number) => number): number {
  let zoom = 1;
  let content = draw(zoom);
  let before: Drawn | undefined;
  for (let step = 1; step <= STEPS && zoom > MIN_ZOOM && content > stage + 1; step += 1) {
    const next = step === STEPS ? MIN_ZOOM : nextZoom(zoom, stage, content, before);
    before = { zoom, content };
    zoom = next;
    content = draw(zoom);
  }
  return zoom;
}

function fit(box: HTMLElement, stage: HTMLElement) {
  settleZoom(stage.clientHeight, (zoom) => {
    box.style.zoom = zoom === 1 ? '' : String(zoom);
    stage.style.setProperty('--stage-zoom', String(zoom));
    return stage.scrollHeight;
  });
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
