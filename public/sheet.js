// The one sheet a player opens to consult what the screen put away: rules, standings, records, a board kept for reference.
// It rises from the bottom edge on a narrow screen and stands over the table on a wide one. While it is open it is the
// only thing that scrolls. What it shows is borrowed: the node goes back where it stood when the sheet closes.
let dialog, heading, body, shown;

function restore() {
  if (!shown) return;
  const { node, mark, onClose } = shown;
  shown = undefined;
  if (mark.isConnected) mark.replaceWith(node);
  else node.remove();
  onClose?.();
}

function build() {
  dialog = document.createElement("dialog");
  dialog.className = "sheet";
  dialog.setAttribute("aria-labelledby", "sheet-heading");
  const frame = document.createElement("div");
  frame.className = "sheet-frame";
  const head = document.createElement("header");
  head.className = "sheet-head";
  heading = document.createElement("h2");
  heading.id = "sheet-heading";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "sheet-close";
  close.textContent = "닫기";
  close.addEventListener("click", () => closeSheet());
  body = document.createElement("div");
  body.className = "sheet-body";
  head.append(heading, close);
  frame.append(head, body);
  dialog.append(frame);
  // A press on the dimmed table behind the sheet puts it away.
  dialog.addEventListener("click", event => { if (event.target === dialog) closeSheet(); });
  // The close event arrives late; by then another sheet may already be open.
  dialog.addEventListener("close", () => { if (!dialog.open) restore(); });
  document.body.append(dialog);
}

export function openSheet(title, node, onClose) {
  if (!dialog) build();
  closeSheet();
  const mark = document.createComment("sheet");
  node.replaceWith(mark);
  body.replaceChildren(node);
  heading.textContent = title;
  shown = { node, mark, onClose };
  dialog.showModal();
  body.scrollTop = 0;
}

// Closes the sheet, or only the sheet that shows this node.
export function closeSheet(node) {
  if (!shown || node && shown.node !== node) return;
  if (dialog.open) dialog.close();
  restore();
}

export const sheetShows = node => shown?.node === node;
