// A deliberately wrong declaration gives the bots chances to score and brings the table to a result.
export function moves(view, acts) {
  const probe = acts === 0 ? [{ type: "golden-probe" }] : [];
  const controls = (view.groups ?? []).flatMap(group => group.controls ?? []).filter(control => control.action && !control.disabled);
  const pass = (view.boards ?? []).flatMap(board => board.cells ?? []).find(cell => cell?.action?.type === "pass");
  const deposit = controls.find(({ action }) => action.type === "coin" && action.delta === 1);
  const response = controls.find(({ action }) => action.type === "trust" || action.type === "decline");
  const declaration = view.entry?.action?.type === "claim"
    ? { ...view.entry.action, [view.entry.field]: view.entry.max }
    : null;
  const action = pass?.action ?? deposit?.action ?? declaration ?? response?.action;
  return action ? [...probe, action] : probe;
}
