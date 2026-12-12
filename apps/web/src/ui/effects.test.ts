import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function particles() {
  let now = 0;
  let next = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
    frames.set(next, run);
    return next++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const tick = () => {
    now += 16;
    const ready = [...frames.values()];
    frames.clear();
    for (const run of ready) run(now);
  };

  const media = Object.assign(new EventTarget(), { matches: false });
  const viewport = Object.assign(new EventTarget(), {
    innerWidth: 320,
    innerHeight: 640,
    devicePixelRatio: 1.5,
    matchMedia: vi.fn(() => media),
  });
  vi.stubGlobal('window', viewport);
  const context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
  };
  const canvas = { width: 0, height: 0, setAttribute: vi.fn(), getContext: () => context };
  vi.stubGlobal('document', { createElement: () => canvas, body: { append: vi.fn() } });
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void;
      set src(_url: string) {
        this.onload?.();
      }
    },
  );
  const { burst, rain, setQuietPresentation } = await import('./effects.ts');
  const tap = () => {
    burst({ x: 80, y: 100 }, 'tap');
  };
  return { tap, rain, setQuietPresentation, media, viewport, canvas, context, tick, frames };
}

it.each(['images', 'quiet', 'motion'])('stops a running tap on suppression (%s)', async (mode) => {
  const { tap, rain, setQuietPresentation, media, context, tick, frames } = await particles();
  const suppress = (on: boolean) => {
    if (mode === 'motion') {
      media.matches = on;
      media.dispatchEvent(Object.assign(new Event('change'), { matches: on }));
    } else setQuietPresentation(on && mode === 'quiet', !on || mode !== 'images');
  };
  tap();
  tick();
  expect(context.drawImage).toHaveBeenCalledTimes(5);
  expect(frames.size).toBe(1);
  suppress(true);
  expect(context.clearRect).toHaveBeenCalledTimes(2);
  expect(context.clearRect).toHaveBeenLastCalledWith(0, 0, 320, 640);
  tap();
  rain();
  expect(frames.size).toBe(0);
  tick();
  expect(context.drawImage).toHaveBeenCalledTimes(5);
  suppress(false);
  tap();
  tick();
  expect(context.drawImage).toHaveBeenCalledTimes(10);
  expect(frames.size).toBe(1);
});

it('sizes only while active and reuses one loop and one motion listener', async () => {
  const { tap, setQuietPresentation, media, viewport, canvas, context, tick, frames } =
    await particles();
  const motionListener = vi.spyOn(media, 'addEventListener');
  const resizeListener = vi.spyOn(viewport, 'addEventListener');
  tap();
  setQuietPresentation(true, false);
  expect(frames.size).toBe(0); // The first frame id is zero.
  setQuietPresentation(false, true);
  tap();
  for (let i = 0; i < 25; i++) tick();
  expect(context.drawImage).toHaveBeenCalledTimes(120); // 5 particles for 24 frames, then expiry at 400 ms.
  expect(frames.size).toBe(0);
  viewport.innerWidth = 390;
  viewport.devicePixelRatio = 3;
  viewport.dispatchEvent(new Event('resize'));
  expect(canvas.width).toBe(480);
  tap();
  tap();
  expect(canvas.width).toBe(780);
  expect(context.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
  viewport.innerHeight = 844;
  viewport.dispatchEvent(new Event('resize'));
  viewport.dispatchEvent(new Event('resize'));
  expect(canvas.height).toBe(1688);
  expect(context.setTransform).toHaveBeenCalledTimes(3);
  expect(viewport.matchMedia).toHaveBeenCalledOnce();
  expect(motionListener).toHaveBeenCalledOnce();
  expect(resizeListener).toHaveBeenCalledOnce();
  expect(frames.size).toBe(1);
});
