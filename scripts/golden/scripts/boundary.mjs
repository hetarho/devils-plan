// The act seat of the wall board: sets pawns on the first free cell, takes its listed moves in turn and walls the first open edge.
export function moves(view, acts) {
  if (acts === 0) return [{ action: "golden-probe" }];
  if (view.activeId !== "p0") return [];
  if (view.phase === "setup") {
    const taken = new Set(view.pieces.map(piece => piece.cell));
    const cell = Array.from({ length: view.size * view.size }, (_, index) => index).find(index => !taken.has(index));
    return [{ action: "setup", kind: view.setupKind, cell }];
  }
  if (view.phase === "move" && view.moves?.length) {
    const { from, to, break: wall } = view.moves[acts % view.moves.length];
    return [{ action: "move", from, to, ...(wall && { break: wall }) }];
  }
  if (view.phase === "wall" && view.borders?.length) return [{ action: "wall", edge: view.borders[0].edge }];
  return [];
}
