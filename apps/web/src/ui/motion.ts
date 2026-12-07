import { animate } from 'motion';
import type { AnimationPlaybackControls, Easing } from 'motion';

// Movement shared by the game tables: pieces slide, fly and settle into place instead of jumping.
// Ported from the legacy motion.js onto Motion; the timings and curves are the legacy ones.

export interface Point {
  x: number;
  y: number;
}
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const GLIDE: Easing = [0.3, 0.1, 0.3, 1];
const SECOND = 1000;

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** True when the viewer asked for less motion: nothing here moves then. */
export const still = calm;

interface Playing {
  x?: number[];
  y?: number[];
  scale?: number[];
  opacity?: number[];
  times?: number[];
  ease?: Easing | Easing[];
  duration: number;
  delay?: number;
}

// Runs keyframes on a node. Nothing moves for viewers who asked for less motion.
function play(node: Element, frames: Playing): AnimationPlaybackControls | null {
  if (calm()) return null;
  const { duration, delay, times, ease, ...values } = frames;
  return animate(node, values, {
    duration: duration / SECOND,
    ...(delay ? { delay: delay / SECOND } : {}),
    ...(times ? { times } : {}),
    ease: ease ?? GLIDE,
  });
}

export function center(box: Box): Point {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** How far `from` lies from `to`, both given as boxes on screen. */
export function gap(from: Box, to: Box): Point {
  const a = center(from);
  const b = center(to);
  return { x: a.x - b.x, y: a.y - b.y };
}

export interface TravelOptions {
  step?: number;
  lift?: number;
}

/** The keyframes of a piece carried to its resting place through offsets measured from that place. */
export function travelFrames(
  path: readonly Point[],
  { step = 170, lift = 1.16 }: TravelOptions = {},
) {
  const first = path[0];
  if (!first) throw new Error('A travel needs at least one point');
  const duration = 130 + step * path.length;
  const rise = 60 / duration;
  const land = 1 - 70 / duration;
  const points = [first, first, ...path.slice(1), { x: 0, y: 0 }, { x: 0, y: 0 }];
  const times = [
    0,
    rise,
    ...path.slice(1).map((_, index) => rise + ((land - rise) * (index + 1)) / path.length),
    land,
    1,
  ];
  const ease: Easing[] = ['easeOut', ...path.map((): Easing => 'easeInOut'), 'easeIn'];
  return {
    x: points.map((point) => point.x),
    y: points.map((point) => point.y),
    scale: [1, ...points.slice(1, -1).map(() => lift), 1],
    times,
    ease,
    duration,
  };
}

/** Carries a piece to its resting place, lifted off the board on the way. */
export function travel(node: Element, path: readonly Point[], options?: TravelOptions) {
  return play(node, travelFrames(path, options));
}

export interface DropOptions {
  height?: number;
  delay?: number;
  duration?: number;
}

/** A piece falling into the place it was just put. */
export function drop(node: Element, { height = 26, delay = 0, duration = 420 }: DropOptions = {}) {
  return play(node, {
    y: [-height, 0, 0, 0],
    scale: [1.25, 1, 1.08, 1],
    opacity: [0, 1, 1, 1],
    times: [0, 0.62, 0.8, 1],
    ease: [0.3, 0.7, 0.4, 1],
    duration,
    delay,
  });
}

export interface FlyOptions {
  duration?: number;
  delay?: number;
  arc?: number;
  lift?: number;
  fade?: boolean;
}

/** A copy of a node crossing the screen from one box to another. The copy is removed when it lands. */
export function fly(
  node: Element | null,
  from: Box,
  to: Box,
  { duration = 360, delay = 0, arc = 0, lift = 1.12, fade = false }: FlyOptions = {},
) {
  if (calm() || !node || !from.width || !to.width) return null;
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.removeAttribute('id');
  ghost.classList.add('motion-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    left: `${String(from.left)}px`,
    top: `${String(from.top)}px`,
    width: `${String(from.width)}px`,
    height: `${String(from.height)}px`,
  });
  document.body.append(ghost);
  const move = gap(to, from);
  const grow = Math.min(to.width / from.width, to.height / from.height);
  const flight = animate(
    ghost,
    {
      x: [0, move.x / 2, move.x],
      y: [0, move.y / 2 - arc, move.y],
      scale: [1, Math.max(1, grow) * lift, grow],
      opacity: [1, 1, fade ? 0 : 1],
    },
    { duration: duration / SECOND, delay: delay / SECOND, ease: GLIDE },
  );
  const done = () => {
    ghost.remove();
  };
  flight.then(done, done);
  return flight;
}

/** Keeps a node unseen until something flying toward it lands. */
export function conceal(node: Element, duration: number, delay = 0) {
  return play(node, {
    opacity: [0, 0, 1],
    times: [0, 0.85, 1],
    ease: 'linear',
    duration: duration + delay,
  });
}

/** Where every keyed node is drawn now, so its next drawing can start from there. */
export function places<T>(nodes: Iterable<Element>, key: (node: Element) => T): Map<T, DOMRect> {
  const boxes = new Map<T, DOMRect>();
  for (const node of nodes) boxes.set(key(node), node.getBoundingClientRect());
  return boxes;
}

export interface ArriveOptions {
  scale?: number;
  duration?: number;
  delay?: number;
}

/** Slides a node into its place from a box it was drawn in before. Answers nothing when it has not moved. */
export function arrive(
  node: Element,
  from: Box | undefined,
  { scale = 1, ...options }: ArriveOptions = {},
) {
  if (calm() || !from) return null;
  const move = gap(from, node.getBoundingClientRect());
  if (Math.abs(move.x) < 1 && Math.abs(move.y) < 1 && scale === 1) return null;
  return play(node, {
    x: [move.x, 0],
    y: [move.y, 0],
    scale: [scale, 1],
    duration: 300,
    ...options,
  });
}

/** Slides redrawn nodes from the places their keys had before. */
export function resettle<T>(
  nodes: Iterable<Element>,
  before: ReadonlyMap<T, Box>,
  key: (node: Element) => T,
  options?: ArriveOptions,
) {
  for (const node of nodes) arrive(node, before.get(key(node)), options);
}

export interface Carry {
  move(next: { clientX: number; clientY: number }): void;
  release(stay?: boolean): void;
}

/** Lets a pressed piece follow the pointer. `release(true)` leaves it where it was let go, for the next drawing to pick up. */
export function carry(node: HTMLElement, event: { clientX: number; clientY: number }): Carry {
  const start = { x: event.clientX, y: event.clientY };
  node.classList.add('motion-carried');
  return {
    move(next) {
      node.style.translate = `${String(next.clientX - start.x)}px ${String(next.clientY - start.y)}px`;
    },
    release(stay = false) {
      if (stay) return;
      const back = node.style.translate;
      node.style.translate = '';
      node.classList.remove('motion-carried');
      if (!back || calm()) return;
      const [x = '0', y = '0'] = back.split(' ');
      animate(
        node,
        { x: [parseFloat(x), 0], y: [parseFloat(y), 0] },
        { duration: 0.22, ease: [0.3, 1.3, 0.5, 1] },
      );
    },
  };
}
