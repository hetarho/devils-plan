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

// `frame` names the atlas frame when the prop's own name is a variant of it (a hidden card, the bank just passed).
const prop = (name, overlay, lit, frame = name) => ({ atlas: PROPS_ATLAS, frame: PROPS[frame], prop: name, overlay, ...(lit && { lit: PROPS[lit] }) });

// `surface` is "cell" or "control"; `parent` is the board or group the model sits in.
// Returns { atlas, frame, prop, overlay[, lit, mark] }, or undefined to draw the place as before.
// `overlay` puts the label on the picture instead of under it; `lit` is the frame shown while pressed or hovered;
// `mark` is a short sign drawn on the picture itself (the number on an envelope's seal).
export function artFor(gameId, surface, model, parent) {
  if (!model) return undefined;
  if (surface === "cell") return cellArt(gameId, model, parent);
  if (surface !== "control") return undefined;
  const type = model.action?.type ?? model.drag?.type;
  // The envelope's number sits on its wax seal; the full label stays under the picture.
  if (type === "envelope") return { ...prop("sealed-envelope", false), ...(Number.isInteger(model.action?.index) && { mark: String(model.action.index + 1) }) };
  if (type === "choose" && gameId === "word-compass") return prop("word-slip", true);
  if (type === "buzz") return prop("buzzer", false, "buzzer-lit");
  // Doubt and dare are buzzers in coin-trace; elsewhere "challenge" names other moves, such as peeling a charm off.
  if (gameId === "coin-trace" && (type === "challenge" || type === "dare")) return prop("buzzer", false, "buzzer-lit");
  if (gameId === "draw-limit") {
    if (type === "hit") return prop("card-deck", false);
    if (type === "fold") return prop("card-back", false);
    if (type === "call") return prop("chip", false);
    if (type === "raise") {
      const amounts = (parent?.controls ?? []).filter(other => other.action?.type === "raise").map(other => other.action.amount);
      if (model.action.amount === 1) return prop("chip", false);
      if (model.action.amount === Math.max(...amounts)) return prop("chip-stack", false);
    }
  }
  if (gameId === "coin-trace") {
    // Plus or minus and the colour name stay as the label on the coin; the count stays under it.
    if (type === "coin" && (model.action.index === 0 || model.action.index === 1)) return prop(model.action.index ? "white-coin" : "black-coin", true);
    // Only here is `vote` a reset request; in branch-choice it is a ballot.
    if (type === "vote") return prop("reset-button", false);
  }
  if (type === "use-piece" && gameId === "word-compass") return { atlas: GEMS_ATLAS, frame: GEMS_PIECE_TOKEN, prop: "piece-token", overlay: false };
  return undefined;
}

// Places on a board. Each rule is keyed by game id: Gradation also lays its cards on a `card-board`.
function cellArt(gameId, model, parent) {
  if (gameId === "draw-limit" && parent?.style === "card-board") {
    if (model.drop?.type === "reveal") return prop("card-slot", false);
    // My hand: shown to all on paper, hidden from the others on purple. The value sits on the card; whether it is
    // shown stays written under it, so the two are told apart without colour.
    if (!model.drop && (model.tone === "paper" || model.tone === "purple")) return prop(model.tone === "purple" ? "card-face-hidden" : "card-face", true, undefined, "card-face");
  }
  // A bank on the table: its number on the pig, its place under it. The bank just passed gets a ring as well as red.
  if (gameId === "coin-trace" && (model.tone === "amber" || model.tone === "red") && /^\d+번$/.test(String(model.text ?? ""))) {
    return prop(model.tone === "red" ? "piggy-bank-passed" : "piggy-bank", true, undefined, "piggy-bank");
  }
  return undefined;
}
