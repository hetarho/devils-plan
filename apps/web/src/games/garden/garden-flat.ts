import {
  GARDEN_COLORS,
  PARK_HEIGHT,
  PARK_WIDTH,
  parkCell,
  parkLabelFits,
  parkLabelWidth,
  tileFootprint,
} from './garden-model.ts';
import type { ParkFeature, ParkPlacement, Preview } from './garden-model.ts';

/** What a park renderer gives the screen: the board it draws, the cell under a pointer, and its own teardown. */
export interface ParkRenderer {
  pick(clientX: number, clientY: number): { x: number; y: number } | null;
  setBoard(features: readonly ParkFeature[], placements: readonly ParkPlacement[]): void;
  setPreview(preview: Preview | null, color: number | undefined, tile: number | null): void;
  /** The 3D scene turns between a tilted and a straight-down view; the flat canvas has one view. */
  toggleAngle?(): boolean;
  destroy(): void;
}

/** The park drawn flat on a 2D canvas, for a browser without WebGL (legacy garden-flat.js). */
export function createGardenFlat(canvas: HTMLCanvasElement): ParkRenderer {
  const ctx = canvas.getContext('2d');
  let features: readonly ParkFeature[] = [];
  let pieces: readonly ParkPlacement[] = [];
  let preview: Preview | null = null;
  let cellSize = 1;
  let left = 0;
  let top = 0;

  function scale(clientWidth: number, clientHeight: number) {
    cellSize = Math.min(clientWidth / (PARK_WIDTH + 1.7), clientHeight / (PARK_HEIGHT + 1.6));
    left = (clientWidth - PARK_WIDTH * cellSize) / 2;
    top = (clientHeight - PARK_HEIGHT * cellSize) / 2;
  }

  function field(x: number, y: number, color: string, inset = 0) {
    if (!ctx) return;
    ctx.fillStyle = color;
    ctx.fillRect(
      left + x * cellSize + inset,
      top + y * cellSize + inset,
      cellSize - 2 * inset,
      cellSize - 2 * inset,
    );
  }

  function token(
    x: number,
    y: number,
    color: string,
    text: string | number | undefined,
    radius: number,
    ink = '#f8efda',
  ) {
    if (!ctx) return;
    const px = left + (x + 0.5) * cellSize;
    const py = top + (y + 0.5) * cellSize;
    // A square with no room for the words keeps the disc alone; a small one widens the disc to hold them.
    const label = text !== undefined && parkLabelFits(String(text), cellSize) ? String(text) : '';
    const holds = label ? Math.min(0.5, parkLabelWidth(label, cellSize) / 2) : 0;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(radius, holds) * cellSize, 0, 2 * Math.PI);
    ctx.fill();
    if (label) {
      ctx.fillStyle = ink;
      ctx.font = `700 ${String(Math.max(12, cellSize * 0.49))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px, py + 1);
    }
  }

  function draw() {
    if (!ctx) return;
    const { clientWidth, clientHeight } = canvas;
    scale(clientWidth, clientHeight);
    const pixelRatio = Math.min(devicePixelRatio, 2);
    const width = Math.round(clientWidth * pixelRatio);
    const height = Math.round(clientHeight * pixelRatio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    // A preview can extend past the board. Clear every backing pixel before drawing in CSS pixels.
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.fillStyle = '#513b2a';
    ctx.fillRect(left - 6, top - 6, PARK_WIDTH * cellSize + 12, PARK_HEIGHT * cellSize + 12);
    for (let y = 0; y < PARK_HEIGHT; y += 1) {
      for (let x = 0; x < PARK_WIDTH; x += 1) {
        if (parkCell(x, y)) field(x, y, (x + y) % 2 ? '#b2a990' : '#bdb39a', 0.55);
      }
    }
    for (const { x, y, kind } of features) {
      if (kind === 'tree') {
        token(x + 0.08, y + 0.09, '#394a32', undefined, 0.35);
        token(x, y, '#527946', undefined, 0.32);
      } else
        token(x, y, kind === 'plus' ? '#527967' : '#a05543', kind === 'plus' ? '+' : '−', 0.29);
    }
    for (const piece of pieces) {
      for (const cell of tileFootprint(piece.tile, piece.rotation, piece.trim)) {
        const x = piece.x + cell.x;
        const y = piece.y + cell.y;
        const color = GARDEN_COLORS[piece.color] ?? '#9acc61';
        if (cell.mark !== 'o') {
          field(x, y, color);
          field(x, y, (x + y) % 2 ? '#70904f' : '#779751', 2);
        }
        if (cell.mark === '@') token(x, y, color, piece.tile, 0.32, '#231d12');
      }
    }
    if (preview) {
      for (const cell of preview.cells) {
        if (cell.blocked || cell.mark !== 'o') {
          field(cell.x, cell.y, cell.blocked ? '#cf5245ba' : '#a9d564b5', 2);
        }
        if (preview.feature && !cell.blocked) {
          const kind = preview.feature;
          token(
            cell.x,
            cell.y,
            kind === 'minus' ? '#a05543' : '#527946',
            kind === 'tree' ? undefined : kind === 'plus' ? '+' : '−',
            0.29,
          );
        }
      }
    }
  }

  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  draw();
  return {
    pick(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - rect.left - left) / cellSize);
      const y = Math.floor((clientY - rect.top - top) / cellSize);
      return x >= 0 && x < PARK_WIDTH && y >= 0 && y < PARK_HEIGHT ? { x, y } : null;
    },
    setBoard(next, placed) {
      features = next;
      pieces = placed;
      draw();
    },
    setPreview(next) {
      preview = next;
      draw();
    },
    destroy() {
      observer.disconnect();
    },
  };
}
