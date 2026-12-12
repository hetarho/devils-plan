import { afterEach, expect, it, vi } from 'vitest';
import { createGardenFlat } from './garden-flat.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reuses the canvas while moving a preview and keeps picking in CSS pixels', () => {
  let resize: () => void = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(draw: () => void) {
        resize = draw;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  vi.stubGlobal('devicePixelRatio', 1.25);
  const rects: number[][] = [];
  let ratio = 1;
  const context = {
    resetTransform() {
      ratio = 1;
    },
    clearRect: vi.fn((...bounds: number[]) => {
      expect(ratio).toBe(1);
      expect(bounds).toEqual([0, 0, canvas.width, canvas.height]);
      rects.length = 0;
    }),
    setTransform(x: number, _b: number, _c: number, y: number) {
      expect(y).toBe(x);
      ratio = x;
    },
    fillRect: (...rect: number[]) => rects.push(rect),
  };
  const canvas = {
    width: 0,
    height: 0,
    clientWidth: 274,
    clientHeight: 232,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
  };
  const writes: PropertyKey[] = [];
  const tracked = new Proxy(canvas, {
    set(target, key, value) {
      writes.push(key);
      return Reflect.set(target, key, value);
    },
  });
  const park = createGardenFlat(tracked as unknown as HTMLCanvasElement);
  expect([canvas.width, canvas.height]).toEqual([343, 290]);
  writes.length = 0;
  for (let i = 0; i < 100; i++) {
    const y = i % 10;
    const cells = [{ x: -1, y, mark: '@', blocked: true }];
    park.setPreview({ x: -1, y, valid: false, cells }, 0, 3);
    expect(ratio).toBe(1.25);
    expect(rects.at(-1)).toEqual([-1, 18 + 20 * y, 16, 16]);
    expect(park.pick(89, 126)).toEqual({ x: 3, y: 4 });
  }
  expect(context.clearRect).toHaveBeenCalledTimes(101);
  park.setPreview(null, undefined, null);
  expect(rects).toHaveLength(115); // Frame and 114 park cells.
  expect(writes).toEqual([]);

  canvas.clientWidth += 20;
  resize();
  expect(writes).toEqual(['width']);
  expect(park.pick(89, 126)).toEqual({ x: 2, y: 4 });
  canvas.clientHeight += 20;
  resize();
  expect(writes).toEqual(['width', 'height']);
  vi.stubGlobal('devicePixelRatio', 3);
  resize();
  expect([canvas.width, canvas.height, ratio]).toEqual([588, 504, 2]);
  park.destroy();
  expect(disconnect).toHaveBeenCalledOnce();
});
