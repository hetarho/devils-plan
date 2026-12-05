// Screen effects shared by every game: sprite particles, banners, flashes and short synthesized sounds.

const FX_ATLAS = "/assets/fx/fx-atlas.webp";
export const FX = Object.freeze({
  sparkle: 0, glow: 1, ribbonRed: 2, ribbonTeal: 3, ribbonGold: 4, coin: 5, crown: 6, trophy: 7, laurel: 8, cracked: 9,
  key: 10, prison: 11, living: 12, exile: 13, swords: 14, burst: 15,
});
const CELL = 512;
const soundKey = "brain-games-sound";
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const rand = (min, max) => min + Math.random() * (max - min);
const pick = list => list[Math.floor(Math.random() * list.length)];

// A square picture cut from a 4×4 atlas.
export function atlasSprite(url, frame, className = "") {
  const node = document.createElement("i");
  node.className = ("sprite " + className).trim();
  node.style.backgroundImage = `url("${url}")`;
  node.style.backgroundPosition = `${frame % 4 * 100 / 3}% ${Math.floor(frame / 4) * 100 / 3}%`;
  node.setAttribute("aria-hidden", "true");
  return node;
}

export const fxSprite = (frame, className) => atlasSprite(FX_ATLAS, frame, className);

let canvas, canvasRatio, context, atlas, atlasReady = false, running = false, last = 0;
const particles = [];
const oneShots = new WeakMap();

function stage() {
  if (canvas) return;
  canvas = document.createElement("canvas");
  canvas.className = "fx-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  context = canvas.getContext("2d");
  atlas = new Image();
  atlas.onload = () => { atlasReady = true; };
  atlas.src = FX_ATLAS;
  const resize = () => {
    const ratio = Math.min(2, devicePixelRatio || 1);
    const width = Math.round(innerWidth * ratio);
    const height = Math.round(innerHeight * ratio);
    // Setting the size clears and reallocates the canvas; a resize that keeps it (as a phone toolbar can) does nothing.
    if (canvas.width === width && canvas.height === height && ratio === canvasRatio) return;
    canvasRatio = ratio;
    canvas.width = width;
    canvas.height = height;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  };
  addEventListener("resize", resize);
  resize();
}

function frame(now) {
  const step = Math.min(.05, (now - last) / 1000);
  last = now;
  context.clearRect(0, 0, innerWidth, innerHeight);
  for (let index = particles.length - 1; index >= 0; index -= 1) {
    const p = particles[index];
    p.age += step;
    if (p.age >= p.life || p.y > innerHeight + 120) {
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
    if (!atlasReady) continue;
    const progress = p.age / p.life;
    const alpha = Math.min(1, p.age / p.rise) * (progress > p.hold ? 1 - (progress - p.hold) / (1 - p.hold) : 1);
    const size = p.size * (1 + p.grow * progress);
    context.save();
    context.globalAlpha = Math.max(0, alpha) * p.alpha;
    context.globalCompositeOperation = p.light ? "lighter" : "source-over";
    context.translate(p.x, p.y);
    context.rotate(p.turn);
    if (p.flip) context.scale(Math.cos(p.age * p.flip + p.phase), 1);
    context.drawImage(atlas, p.frame % 4 * CELL, Math.floor(p.frame / 4) * CELL, CELL, CELL, -size / 2, -size / 2, size, size);
    context.restore();
  }
  if (particles.length) requestAnimationFrame(frame);
  else running = false;
}

function emit(options) {
  stage();
  particles.push({
    x: 0, y: 0, vx: 0, vy: 0, gravity: 0, drag: 0, turn: 0, spin: 0, size: 32, life: 1, age: 0, frame: FX.sparkle,
    rise: .08, hold: .55, grow: 0, alpha: 1, light: false, flip: 0, sway: 0, drift: 0, phase: rand(0, 6.28), ...options,
  });
  if (particles.length > 520) particles.splice(0, particles.length - 520);
  if (!running) {
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }
}

function point(target) {
  if (!target) return { x: innerWidth / 2, y: innerHeight / 2 };
  if (typeof target.x === "number") return target;
  const box = target.getBoundingClientRect();
  if (!box.width && !box.height) return { x: innerWidth / 2, y: innerHeight / 2 };
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

const ribbons = [FX.ribbonRed, FX.ribbonTeal, FX.ribbonGold];

function radial(x, y, count, speed, extra) {
  for (let index = 0; index < count; index += 1) {
    const angle = rand(0, Math.PI * 2);
    const power = rand(speed * .35, speed);
    emit({ x, y, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power, ...extra() });
  }
}

const kinds = {
  tap({ x, y }) {
    radial(x, y, 5, 190, () => ({ size: rand(14, 26), life: rand(.3, .5), drag: 4, light: true, spin: rand(-3, 3) }));
  },
  sparkle({ x, y }) {
    emit({ x, y, frame: FX.burst, size: 90, grow: 2.2, life: .55, light: true, hold: .2, spin: 1.2 });
    emit({ x, y, frame: FX.glow, size: 120, grow: 1.4, life: .5, light: true, hold: .1, alpha: .7 });
    radial(x, y, 18, 460, () => ({ size: rand(18, 44), life: rand(.55, 1), drag: 3.2, light: true, spin: rand(-4, 4) }));
  },
  coins({ x, y }) {
    emit({ x, y, frame: FX.glow, size: 110, grow: 1.2, life: .45, light: true, hold: .1, alpha: .6 });
    for (let index = 0; index < 14; index += 1) {
      emit({ x: x + rand(-14, 14), y, vx: rand(-260, 260), vy: rand(-760, -420), gravity: 1700, frame: FX.coin,
        size: rand(26, 40), life: rand(1, 1.4), flip: rand(9, 15), spin: rand(-2, 2), hold: .8, age: -index * .025 });
    }
    radial(x, y, 8, 300, () => ({ size: rand(14, 28), life: rand(.4, .8), drag: 3, light: true }));
  },
  confetti({ x, y }) {
    emit({ x, y, frame: FX.burst, size: 110, grow: 2, life: .5, light: true, hold: .2 });
    for (let index = 0; index < 46; index += 1) {
      const angle = rand(-Math.PI, 0) + rand(-.4, .4);
      const power = rand(260, 900);
      emit({ x, y, vx: Math.cos(angle) * power, vy: Math.sin(angle) * power - 160, gravity: 900, drag: 1.5, frame: pick(ribbons),
        size: rand(22, 46), life: rand(1.5, 2.4), spin: rand(-7, 7), flip: rand(3, 8), sway: rand(3, 6), drift: 60, hold: .75 });
    }
  },
  shatter({ x, y }) {
    emit({ x, y, frame: FX.cracked, size: 96, life: 1.3, vy: -120, gravity: 900, spin: rand(-2.4, 2.4), hold: .6 });
    radial(x, y, 10, 260, () => ({ frame: FX.glow, size: rand(18, 40), life: rand(.4, .7), drag: 3, light: true, alpha: .45 }));
  },
  crown({ x, y }) {
    emit({ x, y, frame: FX.burst, size: 180, grow: 2.4, life: .9, light: true, hold: .25, spin: .8 });
    emit({ x, y: y + 20, frame: FX.crown, size: 110, vy: -70, life: 1.6, hold: .7, drag: 1.4 });
    radial(x, y, 26, 560, () => ({ size: rand(20, 50), life: rand(.7, 1.3), drag: 2.6, light: true, spin: rand(-4, 4) }));
  },
};

export function burst(target, kind = "sparkle") {
  if (calm.matches) return;
  kinds[kind]?.(point(target));
}

// Ribbons falling over the whole screen for a celebration.
export function rain(seconds = 2.4, extras = []) {
  if (calm.matches) return;
  const frames = [...ribbons, ...ribbons, ...extras];
  const count = Math.round(seconds * 46);
  for (let index = 0; index < count; index += 1) {
    const frameIndex = pick(frames);
    emit({ x: rand(0, innerWidth), y: rand(-80, -20), vx: rand(-40, 40), vy: rand(170, 420), gravity: 60, frame: frameIndex,
      size: frameIndex === FX.sparkle ? rand(18, 34) : rand(24, 50), light: frameIndex === FX.sparkle,
      life: rand(2.6, 4.2), spin: rand(-5, 5), flip: frameIndex === FX.coin ? rand(8, 13) : rand(2, 6),
      sway: rand(2, 5), drift: rand(40, 110), hold: .85, age: -rand(0, seconds) });
  }
}

export function flash(tone = "gold") {
  if (calm.matches) return;
  const node = document.createElement("div");
  node.className = "fx-flash";
  node.dataset.tone = tone;
  node.setAttribute("aria-hidden", "true");
  document.body.append(node);
  node.addEventListener("animationend", () => node.remove());
  setTimeout(() => node.remove(), 900);
}

// Restarts a one-shot animation class on an element.
export function animate(node, name) {
  if (!node) return;
  const replay = node.classList.contains(name);
  oneShots.get(node)?.get(name)?.();
  if (calm.matches) return;
  if (replay) {
    node.classList.remove(name);
    void node.offsetWidth;
  }

  let runs = oneShots.get(node);
  if (!runs) {
    runs = new Map();
    oneShots.set(node, runs);
  }

  // Stone landings and the countdown use different keyframe and class names.
  const pseudo = name === "gomoku-landed" ? "::before" : "";
  let keyframes = name;
  if (pseudo) keyframes = "gomoku-land";
  else if (name === "fx-pop" && node.id === "round-countdown") keyframes = "fx-count";

  function started(event) {
    if (event.target !== node || event.animationName !== keyframes || event.pseudoElement !== pseudo) return;
    const animation = node.getAnimations({ subtree: Boolean(pseudo) }).find(candidate =>
      candidate.animationName === keyframes && candidate.effect?.target === node &&
      (candidate.effect.pseudoElement ?? "") === pseudo);
    if (!animation) return;
    node.removeEventListener("animationstart", started);
    // A finished or cancelled animation can only release the run that captured it.
    animation.finished.then(done, done);
  }

  function done() {
    if (runs.get(name) !== done) return;
    clearTimeout(timer);
    node.removeEventListener("animationstart", started);
    runs.delete(name);
    if (!runs.size) oneShots.delete(node);
    node.classList.remove(name);
  }

  const timer = setTimeout(done, 1400);
  runs.set(name, done);
  node.addEventListener("animationstart", started);
  node.classList.add(name);
}

const queue = [];
let showing = false;

function nextBanner() {
  const item = queue.shift();
  if (!item) {
    showing = false;
    return;
  }
  showing = true;
  const { title, detail, icon, tone = "gold", hold = 1150, sound: cue, effect } = item;
  const node = document.createElement("div");
  node.className = "fx-banner";
  node.dataset.tone = tone;
  node.setAttribute("aria-hidden", "true");
  const plate = document.createElement("div");
  plate.className = "fx-banner-plate";
  if (Number.isInteger(icon)) plate.append(fxSprite(icon, "fx-banner-icon"));
  const text = document.createElement("div");
  const strong = document.createElement("strong");
  strong.className = "display-text";
  strong.textContent = title;
  text.append(strong);
  if (detail) {
    const small = document.createElement("span");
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
  if (effect) setTimeout(() => (typeof effect === "function" ? effect(crest) : burst(effect === "shatter" ? foot : crest, effect)), 140);
  setTimeout(() => node.classList.add("leaving"), hold);
  setTimeout(() => {
    node.remove();
    nextBanner();
  }, hold + 320);
}

// A short announcement across the middle of the screen. Announcements queue up and never block input.
// `fresh` drops announcements still waiting, so news about the last screen never plays over a new one.
// `after` holds the announcement back while the table plays out its own ending.
export function banner(item) {
  if (item.after) {
    setTimeout(() => banner({ ...item, after: 0 }), item.after);
    return;
  }
  if (item.fresh) queue.length = 0;
  if (queue.length > 3) queue.splice(0, queue.length - 3);
  queue.push(typeof item === "string" ? { title: item } : item);
  if (!showing) nextBanner();
}

let audio, master;
let muted = false;
try { muted = localStorage.getItem(soundKey) === "off"; } catch { /* Sound stays on for this tab. */ }

function voice(frequency, start, length, { type = "triangle", gain = .16, slide } = {}) {
  const oscillator = audio.createOscillator();
  const envelope = audio.createGain();
  const at = audio.currentTime + start;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, at);
  if (slide) oscillator.frequency.exponentialRampToValueAtTime(slide, at + length);
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(gain, at + .012);
  envelope.gain.exponentialRampToValueAtTime(.0008, at + length);
  oscillator.connect(envelope).connect(master);
  oscillator.start(at);
  oscillator.stop(at + length + .03);
}

const cues = {
  tap: () => voice(720, 0, .06, { gain: .07 }),
  place: () => { voice(300, 0, .08, { type: "sine", gain: .2, slide: 180 }); voice(900, .01, .05, { gain: .05 }); },
  flip: () => voice(520, 0, .09, { type: "square", gain: .04, slide: 880 }),
  tick: () => voice(980, 0, .05, { type: "square", gain: .045 }),
  turn: () => { voice(587, 0, .14); voice(880, .11, .22); },
  good: () => { voice(660, 0, .12); voice(880, .09, .12); voice(1320, .18, .28); },
  bad: () => { voice(196, 0, .28, { type: "sawtooth", gain: .1, slide: 120 }); voice(147, .05, .3, { type: "square", gain: .05 }); },
  coin: () => { voice(1319, 0, .08, { type: "square", gain: .06 }); voice(1760, .07, .26, { type: "square", gain: .06 }); },
  reveal: () => { voice(392, 0, .1); voice(523, .08, .1); voice(659, .16, .1); voice(784, .24, .3); },
  drum: () => { voice(130, 0, .34, { type: "sine", gain: .34, slide: 46 }); voice(90, .0, .2, { type: "triangle", gain: .2, slide: 40 }); },
  win: () => {
    [523, 659, 784, 1047].forEach((note, index) => voice(note, index * .13, .2, { gain: .15 }));
    [1047, 1319, 1568].forEach(note => voice(note, .56, .9, { gain: .1 }));
  },
  lose: () => { voice(392, 0, .22); voice(330, .2, .22); voice(262, .4, .55, { slide: 196 }); },
  out: () => { voice(220, 0, .5, { type: "sawtooth", gain: .09, slide: 70 }); voice(110, .05, .7, { type: "sine", gain: .28, slide: 45 }); },
};

export function sound(name) {
  if (muted || !cues[name]) return;
  try {
    if (!audio) {
      audio = new (window.AudioContext || window.webkitAudioContext)();
      master = audio.createGain();
      master.gain.value = .55;
      master.connect(audio.destination);
    }
    if (audio.state === "suspended") audio.resume();
    if (audio.state === "running") cues[name]();
  } catch { /* The game stays playable without sound. */ }
}

export const soundOn = () => !muted;

export function setSound(on) {
  muted = !on;
  try { localStorage.setItem(soundKey, on ? "on" : "off"); } catch { /* Kept for this tab only. */ }
  if (on) sound("good");
}

// Press feedback for every button in the app.
export function installEffects() {
  document.addEventListener("pointerdown", event => {
    const control = event.target.closest?.("button, .game-choice, .mode-card");
    if (!control || control.disabled) return;
    sound("tap");
    if (control.matches(".primary, .mode-card, .match-cell, .match-control, .game-choice, [data-spark]")) {
      burst({ x: event.clientX, y: event.clientY }, "tap");
    }
  }, { passive: true });
}
