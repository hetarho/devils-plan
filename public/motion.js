// Movement shared by the game tables: pieces slide, fly and settle into place instead of jumping.

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const GLIDE = "cubic-bezier(.3, .1, .3, 1)";
const shift = point => `${point.x}px ${point.y}px`;

export const still = () => calm.matches;

// Runs keyframes on a node. Nothing moves for viewers who asked for less motion.
export function play(node, keyframes, options = {}) {
  if (!node?.animate || calm.matches) return null;
  return node.animate(keyframes, { duration: 320, easing: GLIDE, ...options });
}

export function center(box) {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

// How far `from` lies from `to`, both given as boxes on screen.
export function gap(from, to) {
  const a = center(from);
  const b = center(to);
  return { x: a.x - b.x, y: a.y - b.y };
}

// Carries a piece to its resting place through offsets measured from that place, lifted off the board on the way.
export function travel(node, path, { step = 170, lift = 1.16 } = {}) {
  const duration = 130 + step * path.length;
  const rise = 60 / duration;
  const land = 1 - 70 / duration;
  const frames = [
    { translate: shift(path[0]), scale: 1, offset: 0, easing: "ease-out" },
    { translate: shift(path[0]), scale: lift, offset: rise, easing: "ease-in-out" },
  ];
  for (const [index, point] of path.slice(1).entries()) {
    frames.push({ translate: shift(point), scale: lift, offset: rise + (land - rise) * (index + 1) / path.length, easing: "ease-in-out" });
  }
  frames.push({ translate: "0px 0px", scale: lift, offset: land, easing: "ease-in" }, { translate: "0px 0px", scale: 1, offset: 1 });
  return play(node, frames, { duration, easing: "linear" });
}

// A piece falling into the place it was just put.
export function drop(node, { height = 26, delay = 0, duration = 420 } = {}) {
  return play(node, [
    { translate: `0 ${-height}px`, scale: 1.25, opacity: 0 },
    { translate: "0 0", scale: 1, opacity: 1, offset: .62 },
    { translate: "0 0", scale: 1.08, offset: .8 },
    { translate: "0 0", scale: 1 },
  ], { duration, delay, easing: "cubic-bezier(.3, .7, .4, 1)", fill: "backwards" });
}

// A copy of a node crossing the screen from one box to another. The copy is removed when it lands.
export function fly(node, from, to, { duration = 360, delay = 0, arc = 0, lift = 1.12, fade = false } = {}) {
  if (calm.matches || !node || !from.width || !to.width) return null;
  const ghost = node.cloneNode(true);
  ghost.removeAttribute("id");
  ghost.classList.add("motion-ghost");
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  document.body.append(ghost);
  const move = gap(to, from);
  const grow = Math.min(to.width / from.width, to.height / from.height);
  const flight = ghost.animate([
    { translate: "0px 0px", scale: 1, opacity: 1 },
    { translate: `${move.x / 2}px ${move.y / 2 - arc}px`, scale: Math.max(1, grow) * lift, opacity: 1 },
    { translate: shift(move), scale: grow, opacity: fade ? 0 : 1 },
  ], { duration, delay, easing: GLIDE, fill: "backwards" });
  const done = () => ghost.remove();
  flight.finished.then(done, done);
  return flight;
}

// Keeps a node unseen until something flying toward it lands.
export function conceal(node, duration, delay = 0) {
  return play(node, [{ opacity: 0 }, { opacity: 0, offset: .85 }, { opacity: 1 }], { duration: duration + delay, easing: "linear" });
}

// Where every keyed node is drawn now, so its next drawing can start from there.
export function places(nodes, key) {
  const boxes = new Map();
  for (const node of nodes) boxes.set(key(node), node.getBoundingClientRect());
  return boxes;
}

// Slides a node into its place from a box it was drawn in before. Answers nothing when it has not moved.
export function arrive(node, from, { scale = 1, ...options } = {}) {
  if (calm.matches || !from) return null;
  const move = gap(from, node.getBoundingClientRect());
  if (Math.abs(move.x) < 1 && Math.abs(move.y) < 1 && scale === 1) return null;
  return play(node, [{ translate: shift(move), scale }, { translate: "0px 0px", scale: 1 }], { duration: 300, ...options });
}

// Slides redrawn nodes from the places their keys had before.
export function resettle(nodes, before, key, options) {
  for (const node of nodes) arrive(node, before.get(key(node)), options);
}

// Lets a pressed piece follow the pointer. `release(true)` leaves it where it was let go, for the next drawing to pick up.
export function carry(node, event) {
  const start = { x: event.clientX, y: event.clientY };
  node.classList.add("motion-carried");
  return {
    move(next) {
      node.style.translate = `${next.clientX - start.x}px ${next.clientY - start.y}px`;
    },
    release(stay = false) {
      if (stay) return;
      const back = node.style.translate;
      node.style.translate = "";
      node.classList.remove("motion-carried");
      if (back) play(node, [{ translate: back }, { translate: "0px 0px" }], { duration: 220, easing: "cubic-bezier(.3, 1.3, .5, 1)" });
    },
  };
}
