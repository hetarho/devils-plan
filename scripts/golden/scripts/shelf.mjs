// The act seat of the weight table: picks its cards in turn with the first chip left, then tries the stands in order.
export function moves(view, acts) {
  if (acts === 0) return [{ action: "golden-probe" }];
  const { cards = [], chips = [] } = view.inventory ?? {};
  if (view.phase === "select" && cards.length) {
    const tint = chips.findIndex(count => count > 0);
    return [{ action: "select", weight: cards[acts % cards.length], tint }];
  }
  if (view.phase === "place" && view.activeId === "p0") return [0, 1, 2, 3].map(stack => ({ action: "place", stack }));
  return [];
}
