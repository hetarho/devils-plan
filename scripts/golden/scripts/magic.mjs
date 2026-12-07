// The act seat of the magic square: probes, then sets a few blocks on the first cells, some of which the board refuses.
export function moves(_view, acts) {
  if (acts > 0) return [];
  return [{ type: "golden-probe" }, ...[2, 3, 4, 5, 6, 7].map((block, cell) => ({ type: "place", block, cell }))];
}
