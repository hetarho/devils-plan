import { assetImage } from '../themes/assets.ts';
// Screen effects shared by every game: sprite particles, banners, flashes and short synthesized sounds.
// Ported from the legacy effects.js; the class names are those of the copied effects.css.

import { synthCues } from './sound.ts';

export const FX_ATLAS = '/assets/fx/fx-atlas.webp';
export const FX = Object.freeze({
  sparkle: 0,
  glow: 1,
  ribbonRed: 2,
  ribbonTeal: 3,
  ribbonGold: 4,
  coin: 5,
  crown: 6,
  trophy: 7,
  laurel: 8,
  cracked: 9,
  key: 10,
  prison: 11,
  living: 12,
  exile: 13,
  swords: 14,
  burst: 15,
});

const CELL = 512;
const COLUMNS = 4;
const SOUND_KEY = 'brain-games-sound';
const SOUND_VOLUME = 0.55;

let quietPresentation = false;
let imageEffects = true;
let reducedMotion: MediaQueryList | undefined;
const motionPreference = () =>
  (reducedMotion ??= window.matchMedia('(prefers-reduced-motion: reduce)'));
const calm = () => quietPresentation || motionPreference().matches;
const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;

/** Where a frame of a 4×4 atlas sits, as a CSS background position. */
export function atlasPosition(frame: number): string {
  const column = frame % COLUMNS;
  const row = Math.floor(frame / COLUMNS);
  return `${String((column * 100) / (COLUMNS - 1))}% ${String((row * 100) / (COLUMNS - 1))}%`;
}

/** A square picture cut from a 4×4 atlas. */
export function atlasSprite(url: string, frame: number, className = ''): HTMLElement {
  const node = document.createElement('i');
  node.className = `sprite ${className}`.trim();
  node.style.backgroundImage = assetImage(url);
  node.style.backgroundPosition = atlasPosition(frame);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export const fxSprite = (frame: number, className?: string) =>
  atlasSprite(FX_ATLAS, frame, className);

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  turn: number;
  spin: number;
  size: number;
  life: number;
  age: number;
  frame: number;
  rise: number;
  hold: number;
  grow: number;
  alpha: number;
  light: boolean;
  flip: number;
  sway: number;
  drift: number;
  phase: number;
}

let canvas: HTMLCanvasElement | undefined;
let canvasRatio = 0;
let context: CanvasRenderingContext2D | null = null;
let atlas: HTMLImageElement | undefined;
let atlasReady = false;
let frameId: number | undefined;
let last = 0;
const particles: Particle[] = [];

function stopParticles() {
  if (frameId === undefined) return;
  cancelAnimationFrame(frameId);
  frameId = undefined;
  particles.length = 0;
  if (canvas) context?.clearRect(0, 0, canvas.width / canvasRatio, canvas.height / canvasRatio);
}

function resizeCanvas() {
  if (!canvas || !particles.length) return;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.round(window.innerWidth * ratio);
  const height = Math.round(window.innerHeight * ratio);
  // A phone toolbar resize can leave the backing size unchanged. Avoid clearing it then.
  if (canvas.width === width && canvas.height === height && ratio === canvasRatio) return;
  canvasRatio = ratio;
  canvas.width = width;
  canvas.height = height;
  context?.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function stage() {
  if (canvas) return;
  canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);
  context = canvas.getContext('2d');
  atlas = new Image();
  atlas.onload = () => {
    atlasReady = true;
  };
  atlas.src = FX_ATLAS;
  window.addEventListener('resize', resizeCanvas);
  motionPreference().addEventListener('change', (event) => {
    if (event.matches) stopParticles();
  });
}

function frame(now: number) {
  const step = Math.min(0.05, (now - last) / 1000);
  last = now;
  context?.clearRect(0, 0, window.innerWidth, window.innerHeight);
  for (let index = particles.length - 1; index >= 0; index -= 1) {
    const p = particles[index];
    if (!p) continue;
    p.age += step;
    if (p.age >= p.life || p.y > window.innerHeight + 120) {
      particles.splice(index, 1);
      continue;
    }
    if (p.age < 0) continue;
    p.vy += p.gravity * step;
    const drag = Math.exp(-p.drag * step);
    p.vx *= drag;
    p.vy *= drag;
    p.x += (p.vx + Math.sin(p.age * p.sway + p.phase) * p.drift) * step;
    p.y += p.vy * step;
    p.turn += p.spin * step;
    if (!atlasReady || !context || !atlas) continue;
    const progress = p.age / p.life;
    const alpha =
      Math.min(1, p.age / p.rise) *
      (progress > p.hold ? 1 - (progress - p.hold) / (1 - p.hold) : 1);
    const size = p.size * (1 + p.grow * progress);
    context.save();
    context.globalAlpha = Math.max(0, alpha) * p.alpha;
    context.globalCompositeOperation = p.light ? 'lighter' : 'source-over';
    context.translate(p.x, p.y);
    context.rotate(p.turn);
    if (p.flip) context.scale(Math.cos(p.age * p.flip + p.phase), 1);
    context.drawImage(
      atlas,
      (p.frame % COLUMNS) * CELL,
      Math.floor(p.frame / COLUMNS) * CELL,
      CELL,
      CELL,
      -size / 2,
      -size / 2,
      size,
      size,
    );
    context.restore();
  }
  frameId = particles.length ? requestAnimationFrame(frame) : undefined;
}

function emit(options: Partial<Particle>) {
  particles.push({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    gravity: 0,
    drag: 0,
    turn: 0,
    spin: 0,
    size: 32,
    life: 1,
    age: 0,
    frame: FX.sparkle,
    rise: 0.08,
    hold: 0.55,
    grow: 0,
    alpha: 1,
    light: false,
    flip: 0,
    sway: 0,
    drift: 0,
    phase: rand(0, 6.28),
    ...options,
  });
  if (particles.length > 520) particles.splice(0, particles.length - 520);
  if (frameId === undefined) {
    stage();
    resizeCanvas();
    last = performance.now();
    frameId = requestAnimationFrame(frame);
  }
}

interface Point {
  x: number;
  y: number;
}
export type Target = Point | Element | null | undefined;

function point(target: Target): Point {
  const middle = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  if (!target) return middle;
  if ('x' in target) return target;
  const box = target.getBoundingClientRect();
  if (!box.width && !box.height) return middle;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

const ribbons = [FX.ribbonRed, FX.ribbonTeal, FX.ribbonGold];

function radial({ x, y }: Point, count: number, speed: number, extra: () => Partial<Particle>) {
  for (let index = 0; index < count; index += 1) {
    const angle = rand(0, Math.PI * 2);
    const power = rand(speed * 0.35, speed);
    emit({ x, y, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power, ...extra() });
  }
}

const kinds = {
  tap(at: Point) {
    radial(at, 5, 190, () => ({
      size: rand(14, 26),
      life: rand(0.3, 0.5),
      drag: 4,
      light: true,
      spin: rand(-3, 3),
    }));
  },
  sparkle(at: Point) {
    const { x, y } = at;
    emit({
      x,
      y,
      frame: FX.burst,
      size: 90,
      grow: 2.2,
      life: 0.55,
      light: true,
      hold: 0.2,
      spin: 1.2,
    });
    emit({
      x,
      y,
      frame: FX.glow,
      size: 120,
      grow: 1.4,
      life: 0.5,
      light: true,
      hold: 0.1,
      alpha: 0.7,
    });
    radial(at, 18, 460, () => ({
      size: rand(18, 44),
      life: rand(0.55, 1),
      drag: 3.2,
      light: true,
      spin: rand(-4, 4),
    }));
  },
  coins(at: Point) {
    const { x, y } = at;
    emit({
      x,
      y,
      frame: FX.glow,
      size: 110,
      grow: 1.2,
      life: 0.45,
      light: true,
      hold: 0.1,
      alpha: 0.6,
    });
    for (let index = 0; index < 14; index += 1) {
      emit({
        x: x + rand(-14, 14),
        y,
        vx: rand(-260, 260),
        vy: rand(-760, -420),
        gravity: 1700,
        frame: FX.coin,
        size: rand(26, 40),
        life: rand(1, 1.4),
        flip: rand(9, 15),
        spin: rand(-2, 2),
        hold: 0.8,
        age: -index * 0.025,
      });
    }
    radial(at, 8, 300, () => ({ size: rand(14, 28), life: rand(0.4, 0.8), drag: 3, light: true }));
  },
  confetti({ x, y }: Point) {
    emit({ x, y, frame: FX.burst, size: 110, grow: 2, life: 0.5, light: true, hold: 0.2 });
    for (let index = 0; index < 46; index += 1) {
      const angle = rand(-Math.PI, 0) + rand(-0.4, 0.4);
      const power = rand(260, 900);
      emit({
        x,
        y,
        vx: Math.cos(angle) * power,
        vy: Math.sin(angle) * power - 160,
        gravity: 900,
        drag: 1.5,
        frame: pick(ribbons),
        size: rand(22, 46),
        life: rand(1.5, 2.4),
        spin: rand(-7, 7),
        flip: rand(3, 8),
        sway: rand(3, 6),
        drift: 60,
        hold: 0.75,
      });
    }
  },
  shatter(at: Point) {
    const { x, y } = at;
    emit({
      x,
      y,
      frame: FX.cracked,
      size: 96,
      life: 1.3,
      vy: -120,
      gravity: 900,
      spin: rand(-2.4, 2.4),
      hold: 0.6,
    });
    radial(at, 10, 260, () => ({
      frame: FX.glow,
      size: rand(18, 40),
      life: rand(0.4, 0.7),
      drag: 3,
      light: true,
      alpha: 0.45,
    }));
  },
  crown(at: Point) {
    const { x, y } = at;
    emit({
      x,
      y,
      frame: FX.burst,
      size: 180,
      grow: 2.4,
      life: 0.9,
      light: true,
      hold: 0.25,
      spin: 0.8,
    });
    emit({ x, y: y + 20, frame: FX.crown, size: 110, vy: -70, life: 1.6, hold: 0.7, drag: 1.4 });
    radial(at, 26, 560, () => ({
      size: rand(20, 50),
      life: rand(0.7, 1.3),
      drag: 2.6,
      light: true,
      spin: rand(-4, 4),
    }));
  },
};
export type BurstKind = keyof typeof kinds;

export function burst(target: Target, kind: BurstKind = 'sparkle') {
  if (!imageEffects || calm()) return;
  kinds[kind](point(target));
}

/** Ribbons falling over the whole screen for a celebration. */
export function rain(seconds = 2.4, extras: readonly number[] = []) {
  if (!imageEffects || calm()) return;
  const frames = [...ribbons, ...ribbons, ...extras];
  const count = Math.round(seconds * 46);
  for (let index = 0; index < count; index += 1) {
    const chosen = pick(frames);
    emit({
      x: rand(0, window.innerWidth),
      y: rand(-80, -20),
      vx: rand(-40, 40),
      vy: rand(170, 420),
      gravity: 60,
      frame: chosen,
      size: chosen === FX.sparkle ? rand(18, 34) : rand(24, 50),
      light: chosen === FX.sparkle,
      life: rand(2.6, 4.2),
      spin: rand(-5, 5),
      flip: chosen === FX.coin ? rand(8, 13) : rand(2, 6),
      sway: rand(2, 5),
      drift: rand(40, 110),
      hold: 0.85,
      age: -rand(0, seconds),
    });
  }
}

export type FlashTone = 'gold' | 'red' | 'green';

export function flash(tone: FlashTone = 'gold') {
  if (calm()) return;
  const node = document.createElement('div');
  node.className = 'fx-flash';
  node.dataset.tone = tone;
  node.setAttribute('aria-hidden', 'true');
  document.body.append(node);
  node.addEventListener('animationend', () => {
    node.remove();
  });
  setTimeout(() => {
    node.remove();
  }, 900);
}

/** Restarts a one-shot animation class on an element, and drops the class when the animation ends. */
export function animateClass(node: HTMLElement | null, name: string) {
  if (!node) return;
  if (calm()) return;
  if (node.classList.contains(name)) {
    node.classList.remove(name);
    node.getBoundingClientRect(); // forces a reflow so the animation restarts
  }
  const done = () => {
    node.classList.remove(name);
  };
  const timer = setTimeout(done, 1400);
  node.addEventListener(
    'animationend',
    (event) => {
      if (event.target !== node) return;
      clearTimeout(timer);
      done();
    },
    { once: true },
  );
  node.classList.add(name);
}

export interface BannerItem {
  title: string;
  detail?: string;
  icon?: number;
  tone?: FlashTone;
  hold?: number;
  sound?: SoundName;
  effect?: BurstKind | ((at: Point) => void);
  /** Drops announcements still waiting, so news about the last screen never plays over a new one. */
  fresh?: boolean;
  /** Holds the announcement back, in ms, while the table plays out its own ending. */
  after?: number;
}

const queue: BannerItem[] = [];
let showing = false;

function nextBanner() {
  const item = queue.shift();
  if (!item) {
    showing = false;
    return;
  }
  showing = true;
  const { title, detail, icon, tone = 'gold', hold = 1150, sound: cue, effect } = item;
  const node = document.createElement('div');
  node.className = 'fx-banner';
  node.dataset.tone = tone;
  node.setAttribute('aria-hidden', 'true');
  const plate = document.createElement('div');
  plate.className = 'fx-banner-plate';
  if (icon !== undefined) plate.append(fxSprite(icon, 'fx-banner-icon'));
  const text = document.createElement('div');
  const strong = document.createElement('strong');
  strong.className = 'display-text';
  strong.textContent = title;
  text.append(strong);
  if (detail) {
    const small = document.createElement('span');
    small.textContent = detail;
    text.append(small);
  }
  plate.append(text);
  node.append(plate);
  document.body.append(node);
  if (cue) sound(cue);
  // Effects burst from just outside the plate, so a crown or falling shards never cover the words.
  const middle = plate.offsetLeft + plate.offsetWidth / 2;
  const crest = { x: middle, y: plate.offsetTop - 66 };
  const foot = { x: middle, y: plate.offsetTop + plate.offsetHeight + 46 };
  if (effect) {
    setTimeout(() => {
      if (typeof effect === 'function') effect(crest);
      else burst(effect === 'shatter' ? foot : crest, effect);
    }, 140);
  }
  setTimeout(() => {
    node.classList.add('leaving');
  }, hold);
  setTimeout(() => {
    node.remove();
    nextBanner();
  }, hold + 320);
}

/** A short announcement across the middle of the screen. Announcements queue up and never block input. */
export function banner(item: BannerItem | string) {
  const entry = typeof item === 'string' ? { title: item } : item;
  if (entry.after) {
    setTimeout(() => {
      banner({ ...entry, after: 0 });
    }, entry.after);
    return;
  }
  if (entry.fresh) queue.length = 0;
  if (queue.length > 3) queue.splice(0, queue.length - 3);
  queue.push(entry);
  if (!showing) nextBanner();
}

export type SoundName = keyof typeof synthCues;

let audio: AudioContext | undefined;
let master: GainNode | undefined;
let muted = false;
try {
  muted = localStorage.getItem(SOUND_KEY) === 'off';
} catch {
  /* Sound stays on for this tab. */
}

export function sound(name: SoundName) {
  if (muted || quietPresentation) return;
  try {
    if (!audio) {
      const prefixed = window as { webkitAudioContext?: typeof AudioContext };
      const Context = prefixed.webkitAudioContext ?? window.AudioContext;
      audio = new Context();
      master = audio.createGain();
      master.gain.value = SOUND_VOLUME;
      master.connect(audio.destination);
    }
    if (audio.state === 'suspended') void audio.resume();
    if (audio.state === 'running' && master) synthCues[name](audio, master);
  } catch {
    /* The game stays playable without sound. */
  }
}

export const soundOn = () => !muted;

/** Quiet presentation also silences cues already playing, without altering the saved sound preference. */
export function setQuietPresentation(quiet: boolean, images: boolean) {
  quietPresentation = quiet;
  imageEffects = images;
  if (quiet || !images) stopParticles();
  if (master) master.gain.value = quiet ? 0 : SOUND_VOLUME;
}

export function setSound(on: boolean) {
  muted = !on;
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    /* Kept for this tab only. */
  }
  if (on) sound('good');
}

/** Press feedback for every button in the app. Returns the function that removes it. */
export function installEffects(): () => void {
  const onPress = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const control = target.closest<HTMLButtonElement>('button, .game-choice, .mode-card');
    if (!control || control.disabled) return;
    sound('tap');
    if (
      control.matches(
        '.primary, .mode-card, .match-cell, .match-control, .game-choice, [data-spark]',
      )
    ) {
      burst({ x: event.clientX, y: event.clientY }, 'tap');
    }
  };
  document.addEventListener('pointerdown', onPress, { passive: true });
  return () => {
    document.removeEventListener('pointerdown', onPress);
  };
}
