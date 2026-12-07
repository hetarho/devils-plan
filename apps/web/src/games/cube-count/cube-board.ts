import type { CubeBoard } from '../../match/match-view.ts';
import { angleAt, facesOf } from './cube-geometry.ts';
import type { Board, Face } from './cube-geometry.ts';

// The turning cube assembly (DESIGN-4). A flat-shaded canvas draws it at once and in a browser without WebGL;
// the lit studio scene (./studio-board.ts, three.js) is loaded lazily with this screen only (ARCH-10) and
// replaces the canvas when it can start. Both turn from the same clock, so the swap never jumps.

const ELEVATION = Math.PI / 4;
const TILT_SIN = Math.sin(ELEVATION);
const TILT_COS = Math.cos(ELEVATION);

interface Mesh {
  faces: Face[];
  halfHeight: number;
  radius: number;
}

function createCanvasBoard(canvas: HTMLCanvasElement): CubeBoard {
  const context = canvas.getContext('2d');
  let mesh: Mesh | undefined;
  let frame: number | undefined;
  let clockStart = 0;
  let width = 0;
  let height = 0;
  let pixelRatio = 1;

  function draw(time: number) {
    if (!mesh || !context) return;
    frame = requestAnimationFrame(draw);
    if (!width || !height) return;
    const angle = angleAt(time - clockStart);
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const { faces, halfHeight, radius } = mesh;
    const verticalRadius = TILT_COS * halfHeight + TILT_SIN * radius;
    const scale = Math.min((width * 0.41) / radius, (height * 0.4) / verticalRadius, 69);
    const screenX = width / 2;
    const screenY = height * 0.49;

    const facing = ([x, y, z]: readonly [number, number, number]) =>
      TILT_SIN * y + TILT_COS * (cos * z - sin * x);
    const project = ([x, y, z]: readonly [number, number, number]): [number, number] => [
      screenX + (cos * x + sin * z) * scale,
      screenY - (TILT_COS * y - TILT_SIN * (cos * z - sin * x)) * scale,
    ];

    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    const visible = faces
      .filter((face) => facing(face.normal) > 0.0001)
      .map((face) => ({
        ...face,
        depth: face.points.reduce((sum, point) => sum + facing(point), 0) / 4,
      }))
      .sort((a, b) => a.depth - b.depth);

    for (const { points, fill } of visible) {
      const [first, ...rest] = points.map(project);
      if (!first) continue;
      context.beginPath();
      context.moveTo(...first);
      for (const point of rest) context.lineTo(...point);
      context.closePath();
      context.fillStyle = fill;
      context.fill();
      context.lineWidth = 1;
      context.strokeStyle = '#46372b';
      context.lineJoin = 'round';
      context.stroke();
    }
  }

  const observer = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
  });
  observer.observe(canvas);

  function clear() {
    mesh = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    context?.clearRect(0, 0, width, height);
  }

  return {
    set(board, elapsed) {
      const { faces, extent } = facesOf(board as Board);
      mesh = { faces, halfHeight: extent.halfHeight, radius: extent.radius };
      clockStart = performance.now() - Math.max(0, elapsed);
      frame ??= requestAnimationFrame(draw);
    },
    clear,
    dispose() {
      clear();
      observer.disconnect();
    },
  };
}

/**
 * The cube board on this canvas: the flat canvas first, the lit studio scene once it has loaded. The studio
 * replaces the canvas element (a canvas holds one kind of context), so the board is given a canvas its owner
 * does not render, as the match renderer's cube stage does.
 */
export function createCubeBoard(initial: HTMLCanvasElement): CubeBoard {
  let canvas = initial;
  let active = createCanvasBoard(canvas);
  canvas.dataset.renderer = 'canvas';
  let loading: Promise<void> | undefined;
  let round: { board: unknown; start: number } | undefined;
  let disposed = false;
  let lostListener: (() => void) | undefined;

  const renderCurrent = () => {
    if (round) active.set(round.board, performance.now() - round.start);
  };

  function loadStudio() {
    loading = import('./studio-board.ts')
      .then(({ createStudioBoard }) => {
        if (disposed) return;
        const next = canvas.cloneNode(false) as HTMLCanvasElement;
        const studio = createStudioBoard(next);
        if (!studio) return;
        next.dataset.renderer = 'studio';
        active.dispose();
        canvas.replaceWith(next);
        canvas = next;
        active = studio;
        // A lost WebGL context falls back to the flat canvas, which keeps the assembly turning.
        lostListener = () => {
          const replacement = next.cloneNode(false) as HTMLCanvasElement;
          replacement.dataset.renderer = 'canvas';
          studio.dispose();
          next.replaceWith(replacement);
          canvas = replacement;
          active = createCanvasBoard(canvas);
          renderCurrent();
        };
        next.addEventListener('webglcontextlost', lostListener, { once: true });
        renderCurrent();
      })
      .catch(() => {
        // The flat canvas stays when the lit scene cannot start.
      });
  }

  return {
    set(board, elapsed) {
      if (disposed) return;
      round = { board, start: performance.now() - Math.max(0, elapsed) };
      renderCurrent();
      if (!loading) loadStudio();
    },
    clear() {
      round = undefined;
      active.clear();
    },
    dispose() {
      disposed = true;
      round = undefined;
      if (lostListener) canvas.removeEventListener('webglcontextlost', lostListener);
      active.dispose();
    },
  };
}
