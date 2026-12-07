// The act seat of the vault room: probes, then follows the room clues up to the key; the key is left unbuilt.
export function moves(_view, acts) {
  if (acts > 0) return [];
  return [{ type: "golden-probe" }, { type: "insert" }, { type: "inspect", part: "vanity" }, { type: "tear", part: "outlet" },
    { type: "insert" }, { type: "tear", part: "wall" }, { type: "challenge" }];
}
