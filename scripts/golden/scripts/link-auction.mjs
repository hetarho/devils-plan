// The act seat of the line auction: picks the first open run of three in a row, and bids the minimum on each point.
export function moves(view, acts) {
  if (acts === 0) return [{ action: "golden-probe" }];
  if (view.phase === "target" && view.activeId === "p0") {
    for (let start = 0; start + 2 < view.board.length; start += 1) {
      const row = Math.floor(start / view.size) === Math.floor((start + 2) / view.size);
      if (row && [0, 1, 2].every(step => view.board[start + step] === null)) return [{ action: "target", start, end: start + 2 }];
    }
  }
  if (view.phase === "bid") return [{ action: "bid", coins: [1, 1, 1] }, { action: "bid", coins: [3, 3, 3] }];
  return [];
}
