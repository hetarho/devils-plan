// The act seat of color link: probes, then on its placing turn drops the first open colour on the first empty cell;
// otherwise it presses the first enabled button (the lead choice, a proof step).
function walk(value, found = []) {
  if (Array.isArray(value)) for (const item of value) walk(item, found);
  else if (value && typeof value === "object") {
    found.push(value);
    for (const key of Object.keys(value)) walk(value[key], found);
  }
  return found;
}

export function moves(view, acts) {
  const probe = acts === 0 ? [{ type: "golden-probe" }] : [];
  const nodes = walk(view);
  const drag = nodes.find(node => node.drag?.type === "place" && !node.disabled)?.drag;
  const drop = nodes.find(node => node.drop && typeof node.drop.cell === "number")?.drop;
  if (drag && drop) return [...probe, { ...drag, ...drop }];
  const press = nodes.find(node => node.action?.type && node.action.type !== "concede" && !node.disabled)?.action;
  return [...probe, ...(press ? [press] : [])];
}
