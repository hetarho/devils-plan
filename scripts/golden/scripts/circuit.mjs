// The act seat of the roulette table: on its turn it cycles through the tools, one move per turn.
const turns = [{ tool: "public", tile: 0 }, { tool: "swap", tile: 1, amount: 2 }, { tool: "rotate1" }, { tool: "private", tile: 1 }];

export function moves(view, acts) {
  if (acts === 0) return [{ tool: "golden-probe" }];
  return view.activeId === "p0" ? [turns[acts % turns.length]] : [];
}
