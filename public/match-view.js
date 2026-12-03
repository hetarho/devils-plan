import { animate, sound } from "./effects.js";

function element(tag, value, className) {
  const result = document.createElement(tag);
  if (value !== undefined && value !== null) result.textContent = String(value);
  if (className) result.className = className;
  return result;
}

const token = value => typeof value === "string" && /^[a-z][a-z0-9-]+$/.test(value) ? value : "";
const words = value => Array.isArray(value) ? value.join(" ") : value;

function appendShape(parent, cells) {
  if (!Array.isArray(cells) || !cells.length) return;
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const shape = element("div", undefined, "match-shape");
  shape.style.setProperty("--piece-width", Math.max(...xs) - left + 1);
  shape.style.setProperty("--piece-height", Math.max(...ys) - top + 1);
  shape.setAttribute("aria-hidden", "true");
  for (const [x, y] of cells) {
    const block = element("i");
    block.style.gridArea = `${y - top + 1} / ${x - left + 1}`;
    shape.append(block);
  }
  parent.append(shape);
}

export function createMatchView(target, onPlay) {
  const panel = element("section", undefined, "match-panel");
  const heading = element("h2", undefined, "match-action-heading");
  const help = element("p", undefined, "match-help");
  const surfaces = element("div", undefined, "match-surfaces");
  panel.append(heading, help, surfaces);
  target.replaceChildren(panel);

  let current, lastContent, holding, drag, pendingView, working = false;
  let suppressSource;
  let controls = new WeakMap();
  let signatures = new Map();
  let drawn = new Map();

  async function send(trigger, action) {
    if (working || !action || current.phase === "finished") return;
    working = true;
    try {
      await onPlay(trigger, current.turn, action);
    } finally {
      working = false;
    }
  }

  function release() {
    drag?.ghost?.remove();
    drag = undefined;
    if (holding) holding.node.removeAttribute("aria-pressed");
    holding = undefined;
    panel.classList.remove("match-holding");
  }

  function activate(node, model) {
    if (model.disabled) return;
    if (holding && model.drop && node !== holding.node) {
      const { payload } = holding;
      release();
      void send(node, { ...payload, ...model.drop });
    } else if (model.drag) {
      if (holding?.node === node) release();
      else {
        release();
        holding = { node, payload: model.drag };
        node.setAttribute("aria-pressed", "true");
        panel.classList.add("match-holding");
      }
    } else if (model.action) {
      release();
      void send(node, model.action);
    }
  }

  function control(model, type, index, identity) {
    const interactive = Boolean(model.action || model.drag || model.drop);
    const tone = token(model.tone);
    const node = element(interactive || type === "control" ? "button" : "div", undefined,
      [`match-${type}`, tone && `match-tone-${tone}`, model.drag && "match-draggable",
        model.drop && "match-drop"].filter(Boolean).join(" "));
    if (identity) {
      node.dataset.matchKey = identity;
      drawn.set(identity, JSON.stringify([model.text ?? model.label, model.detail, tone, model.image, model.sprite, model.shape]));
    }
    if (node.tagName === "BUTTON") {
      node.type = "button";
      node.disabled = Boolean(model.disabled || !interactive);
      node.addEventListener("click", () => activate(node, model));
    }
    if (interactive) controls.set(node, model);
    const name = model.text ?? model.label;
    if (model.image?.startsWith("/") && !model.image.startsWith("//")) {
      const figure = element("div", undefined, "match-picture");
      if (Number.isInteger(model.sprite)) {
        figure.style.backgroundImage = `url("${model.image}")`;
        figure.style.backgroundSize = "400% 400%";
        figure.style.backgroundPosition = `${model.sprite % 4 * 100 / 3}% ${Math.floor(model.sprite / 4) * 100 / 3}%`;
      } else {
        const image = element("img");
        image.alt = "";
        image.src = model.image;
        image.draggable = false;
        figure.append(image);
      }
      if (Number.isInteger(model.imageTurn)) figure.style.rotate = `${model.imageTurn * 90}deg`;
      figure.setAttribute("aria-hidden", "true");
      node.append(figure);
    }
    appendShape(node, model.shape);
    if (name !== undefined && name !== null && String(name).length) node.append(element("span", name, "match-token-label"));
    if (model.detail !== undefined && model.detail !== null && String(model.detail).length) node.append(element("small", model.detail, "match-token-detail"));
    const accessibleName = model.ariaLabel ?? [name, model.detail].filter(value => value !== undefined && value !== null && String(value).length).join(" · ");
    if (interactive) node.setAttribute("aria-label", accessibleName || `자리 ${index + 1}`);
    else if (model.ariaLabel) {
      node.setAttribute("role", "img");
      node.setAttribute("aria-label", model.ariaLabel);
    }
    return node;
  }

  panel.addEventListener("click", event => {
    if (!suppressSource?.contains(event.target)) return;
    suppressSource = undefined;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  panel.addEventListener("pointerdown", event => {
    const source = event.target.closest(".match-draggable");
    if (!source || source.disabled || event.button !== 0 || working) return;
    const payload = controls.get(source)?.drag;
    if (!payload) return;
    drag = { source, payload, pointer: event.pointerId, startX: event.clientX, startY: event.clientY };
    source.setPointerCapture(event.pointerId);
  });
  panel.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.pointer) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 7) {
      drag.ghost = drag.source.cloneNode(true);
      drag.ghost.classList.add("match-drag-ghost");
      drag.ghost.setAttribute("aria-hidden", "true");
      document.body.append(drag.ghost);
      panel.classList.add("match-holding");
    }
    if (drag.ghost) {
      drag.ghost.style.left = `${event.clientX}px`;
      drag.ghost.style.top = `${event.clientY}px`;
    }
  });
  function flush() {
    if (!pendingView) return;
    const next = pendingView;
    pendingView = undefined;
    update(next);
  }

  panel.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.pointer) return;
    const { payload, ghost, source } = drag;
    if (!ghost) {
      drag = undefined;
      flush();
      return;
    }
    const destination = document.elementFromPoint(event.clientX, event.clientY)?.closest(".match-drop");
    const model = controls.get(destination);
    release();
    if (model?.drop && !destination.disabled) void send(destination, { ...payload, ...model.drop });
    flush();
    // The pointer sequence has already performed the action.
    suppressSource = source;
    setTimeout(() => { if (suppressSource === source) suppressSource = undefined; }, 0);
  });
  panel.addEventListener("pointercancel", () => { release(); flush(); });
  panel.addEventListener("keydown", event => { if (event.key === "Escape") { release(); flush(); } });

  function update(view) {
    const content = JSON.stringify(view);
    if (content === lastContent) return;
    const oldEntry = surfaces.querySelector("input");
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused?.dataset.matchKey;
    const matchTurn = view.turn === current?.turn;
    const sameEntry = matchTurn && JSON.stringify(view.entry) === JSON.stringify(current?.entry);
    const oldHolding = matchTurn && holding;
    if (drag && matchTurn) { pendingView = view; return; }
    pendingView = undefined;
    release();
    controls = new WeakMap();
    drawn = new Map();
    const fresh = !current || current.title !== view.title;
    if (current && fresh) animate(heading, "fx-swap");
    lastContent = content;
    current = view;
    heading.textContent = view.title ?? "플레이";
    help.textContent = words(view.help) ?? "";
    help.hidden = !help.textContent;
    const nodes = [];
    const racks = [];
    const scrolls = new Map([...surfaces.querySelectorAll("[data-rack]")].map(element => [element.dataset.rack, element.scrollTop]));
    for (const [index, board] of (view.boards ?? []).entries()) {
      const section = element("section", undefined, "match-surface");
      section.dataset.matchStyle = token(board.style) || "table";
      if (board.scene) section.dataset.matchScene = token(board.scene);
      if (board.label) section.append(element("h3", board.label, "match-caption"));
      const grid = element("div", undefined, "match-grid");
      if (board.label) grid.setAttribute("aria-label", board.label);
      const columns = Number.isInteger(board.columns) ? Math.max(1, Math.min(30, board.columns)) : 1;
      grid.style.setProperty("--match-columns", columns);
      if (board.compact) grid.classList.add("match-grid-compact");
      grid.append(...board.cells.map((cell, offset) => control(cell ?? {}, "cell", offset, `board-${index}-${offset}`)));
      section.append(grid);
      nodes.push(section);
    }
    for (const [index, group] of (view.groups ?? []).entries()) {
      const row = element("section", undefined, "match-controls");
      if (group.label) row.append(element("h3", group.label, "match-caption"));
      const list = element("div", undefined, "match-control-list");
      list.append(...group.controls.map((model, offset) => control(model, "control", offset, `group-${index}-${offset}`)));
      row.append(list);
      if (group.controls.some(model => model.drag)) {
        row.classList.add("match-rack");
        if (group.controls.length > 18) list.dataset.rack = String(index);
        racks.push(row);
      } else nodes.push(row);
    }
    if (view.entry) {
      const descriptor = view.entry;
      const form = element("form", undefined, "match-entry");
      const label = element("label", descriptor.label);
      const input = element("input");
      input.type = descriptor.type === "number" ? "number" : "text";
      input.required = true;
      input.autocomplete = "off";
      input.dataset.matchKey = "entry";
      if (descriptor.placeholder) input.placeholder = descriptor.placeholder;
      if (Number.isFinite(descriptor.min)) input.min = descriptor.min;
      if (Number.isFinite(descriptor.max)) input.max = descriptor.max;
      if (Number.isInteger(descriptor.maxLength) && input.type === "text") input.maxLength = descriptor.maxLength;
      input.value = sameEntry && oldEntry ? oldEntry.value : descriptor.value ?? "";
      const submit = element("button", descriptor.submitLabel, "frame primary");
      submit.type = "submit";
      form.addEventListener("submit", event => {
        event.preventDefault();
        const value = input.type === "number" ? input.valueAsNumber : input.value.trim();
        if (input.type === "text" && !value) return;
        void send(submit, { ...descriptor.action, [descriptor.field ?? "value"]: value });
      });
      label.append(input);
      form.append(label, submit);
      nodes.push(form);
    }
    if (Array.isArray(view.results) && view.results.length) {
      const list = element("ul", undefined, "match-results");
      list.append(...view.results.map(value => element("li", typeof value === "object" ? [value.label, value.detail, value.text].filter(Boolean).join(" · ") : value)));
      nodes.push(list);
    }
    surfaces.replaceChildren(...racks, ...nodes);
    // A new scene settles in as a whole. Within a scene only the pieces that changed light up.
    const changed = fresh ? [] : [...drawn].filter(([key, value]) => signatures.has(key) && signatures.get(key) !== value);
    if (fresh) for (const node of surfaces.children) node.classList.add("match-enter");
    else if (changed.length && changed.length <= Math.max(6, drawn.size * .4)) {
      for (const [key] of changed) surfaces.querySelector(`[data-match-key="${key}"]`)?.classList.add("match-changed");
      if (changed.length <= 8) sound("place");
    }
    signatures = drawn;
    for (const list of surfaces.querySelectorAll("[data-rack]")) list.scrollTop = scrolls.get(list.dataset.rack) ?? 0;
    if (oldHolding) {
      const next = surfaces.querySelector(`[data-match-key="${oldHolding.node.dataset.matchKey}"]`);
      if (next && JSON.stringify(controls.get(next)?.drag) === JSON.stringify(oldHolding.payload)) {
        holding = { node: next, payload: oldHolding.payload };
        next.setAttribute("aria-pressed", "true");
        panel.classList.add("match-holding");
      }
    }
    if (focusKey) surfaces.querySelector(`[data-match-key="${focusKey}"]`)?.focus({ preventScroll: true });
  }

  return { update, destroy() { release(); target.replaceChildren(); } };
}
