// Which picture stands for a place or a button the server sends without one. The server names moves, not pictures;
// this file is the only place that turns a kind of move into a drawn object, and it never changes what is sent.

export const PROPS_ATLAS = "/assets/matches/props-atlas.webp";
const GEMS_ATLAS = "/assets/matches/gems-atlas.webp";

// Frame order of props-atlas.json: a 4×4 sheet of square cells.
export const PROPS = Object.freeze(Object.fromEntries([
  "sealed-envelope", "open-envelope", "word-slip", "buzzer", "buzzer-lit", "reset-button", "piggy-bank", "piggy-bank-open",
  "black-coin", "white-coin", "card-face", "card-back", "card-slot", "card-deck", "chip", "chip-stack",
].map((name, index) => [name, index])));

const GEMS_PIECE_TOKEN = 8;

const prop = (name, overlay, lit) => ({ atlas: PROPS_ATLAS, frame: PROPS[name], prop: name, overlay, ...(lit && { lit: PROPS[lit] }) });

// `surface` is "cell" or "control"; `parent` is the board or group the model sits in.
// Returns { atlas, frame, prop, overlay[, lit, mark] }, or undefined to draw the place as before.
// `overlay` puts the label on the picture instead of under it; `lit` is the frame shown while pressed or hovered;
// `mark` is a short sign drawn on the picture itself (the number on an envelope's seal).
export function artFor(gameId, surface, model, parent) {
  if (surface !== "control" || !model) return undefined;
  const type = model.action?.type ?? model.drag?.type;
  // The envelope's number sits on its wax seal; the full label stays under the picture.
  if (type === "envelope") return { ...prop("sealed-envelope", false), ...(Number.isInteger(model.action?.index) && { mark: String(model.action.index + 1) }) };
  if (type === "choose" && gameId === "word-compass") return prop("word-slip", true);
  if (type === "buzz") return prop("buzzer", false, "buzzer-lit");
  // Doubt and dare are buzzers in coin-trace; elsewhere "challenge" names other moves, such as peeling a charm off.
  if (gameId === "coin-trace" && (type === "challenge" || type === "dare")) return prop("buzzer", false, "buzzer-lit");
  if (type === "use-piece" && gameId === "word-compass") return { atlas: GEMS_ATLAS, frame: GEMS_PIECE_TOKEN, prop: "piece-token", overlay: false };
  return undefined;
}
