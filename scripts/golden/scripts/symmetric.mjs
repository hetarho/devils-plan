// The act seat of the symmetry puzzle: probes, poses pieces of the first two colours (one pose with a flip, which the
// bench refuses), then buzzes on unfinished work, which passes nobody, all before the computer seats finish the race.
const plan = [
  { type: "golden-probe" },
  { type: "pose", set: 0, piece: 0, x: 400, y: 300, angle: 0 },
  { type: "pose", set: 0, piece: 1, x: 460, y: 300, angle: 90 },
  { type: "pose", set: 0, piece: 1, x: 460, y: 300, angle: 90, flip: true },
  { type: "panel", set: 1 },
  { type: "pose", set: 1, piece: 0, x: 380, y: 320, angle: 45 },
  { type: "buzz" },
];

export function moves(_view, acts) {
  return acts === 0 ? plan : [];
}
