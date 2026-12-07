// Seat 0 plays the Garden stage: one unknown move, then the draft, sealed choices, pairing, installations, one placement
// and the share when its turn comes (T139). Refused probes before the installation and the placement show the legacy reasons.
import { gardenFeatureAllowed, gardenPlacement, gardenTerrain, parkCell, tileContact, tileFootprint, validGardenTrim, PARK_HEIGHT, PARK_WIDTH } from "../../../public/garden-rules.js";

const me = "p0";

function placement(view, tile, stance) {
  const terrain = gardenTerrain(view.features, view.placements);
  const partnerId = view.seats.find(seat => seat.id === me)?.partner;
  const partner = view.placements.find(placed => placed.id === partnerId);
  // A defender cuts the first single cell it may, so a trimmed lawn is recorded.
  const cut = stance === "defend" ? tileFootprint(tile, 0).map(cell => [cell.index]).find(trim => validGardenTrim(tile, trim)) : undefined;
  let best;
  for (const trim of cut ? [cut, []] : [[]]) {
    for (let rotation = 0; rotation < 4; rotation += 1) {
      for (let y = -2; y < PARK_HEIGHT; y += 1) {
        for (let x = -2; x < PARK_WIDTH; x += 1) {
          const result = gardenPlacement(tile, rotation, x, y, terrain, trim);
          if (!result.valid) continue;
          const worth = result.bonus + tileContact({ tile, rotation, x, y, trim }, partner);
          if (!best || worth > best.worth) best = { worth, x, y, rotation, trim };
        }
      }
    }
    if (best) break;
  }
  return best && { action: "place", x: best.x, y: best.y, rotation: best.rotation, ...(best.trim.length && { trim: best.trim }) };
}

export function moves(view, acts) {
  const probe = acts === 0 ? [{ action: "golden-probe" }] : [];
  if (!view) return probe;
  const seats = view.seats.length;
  const self = view.seats.find(seat => seat.id === me);
  const waiting = view.pending.includes(me);
  const turn = view.activeId === me;
  switch (view.phase) {
    case "choose": return [...probe, ...(turn ? [{ action: "choose", tile: { 2: 9, 3: 6, 4: 7 }[seats] }] : [])];
    case "stance": return [...probe, ...(waiting ? [{ action: "decide", value: seats === 3 ? "attack" : "defend" }] : [])];
    case "alliance": return [...probe, ...(waiting ? [{ action: "decide", value: "pair" }] : [])];
    case "pairing": {
      const other = view.pending.find(id => id !== me);
      return [...probe, ...(waiting && other && !self.proposal ? [{ action: "propose", target: other }] : [])];
    }
    case "equipment": return [...probe, ...(waiting ? [{ action: "decide", value: seats === 4 ? "tree" : "manholes" }] : [])];
    case "install": {
      const terrain = gardenTerrain(view.features, view.placements);
      const open = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, cell) => ({ x: cell % PARK_WIDTH, y: Math.floor(cell / PARK_WIDTH) }))
        .find(({ x, y }) => parkCell(x, y) && gardenFeatureAllowed(x, y, terrain));
      return turn && open ? [...probe, { action: "install", x: -1, y: -1 }, { action: "install", ...open }] : probe;
    }
    case "place": {
      const move = turn && placement(view, self.tile, self.stance);
      return move ? [...probe, { action: "place", x: -5, y: -5, rotation: 0 }, move] : turn ? [...probe, { action: "pass" }] : probe;
    }
    case "share": {
      if (!turn || !view.share) return probe;
      return view.share.proposer === me
        ? [...probe, { action: "share-offer", points: view.share.points + 1 }, { action: "share-offer", points: Math.floor(view.share.points / 2) }]
        : [...probe, { action: "share-accept" }];
    }
    default: return probe;
  }
}
