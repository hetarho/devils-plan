import { animate, sound } from "./effects.js";
import { arrive } from "./motion.js";

function element(tag, value, className) {
  const result = document.createElement(tag);
  if (value !== undefined && value !== null) result.textContent = String(value);
  if (className) result.className = className;
  return result;
}

const token = value => typeof value === "string" && /^[a-z][a-z0-9-]+$/.test(value) ? value : "";
const words = value => Array.isArray(value) ? value.join(" ") : value;
const onJanggiTable = style => style === "janggi-board" || style === "janggi-seats";
// The name a surface label opens with, without the counts and notes that change from turn to turn.
const stem = label => label.split(" · ")[0].replace(/\d+/g, "");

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

function appendDiagram(parent, destinations) {
  const diagram = element("span", undefined, "match-diagram");
  diagram.setAttribute("aria-hidden", "true");
  for (const position of [12, ...destinations]) {
    const mark = element("i", undefined, position === 12 ? "match-diagram-origin" : "match-diagram-landing");
    mark.style.gridArea = `${Math.floor(position / 5) + 1} / ${position % 5 + 1}`;
    diagram.append(mark);
  }
  parent.append(diagram);
}

// What stands in a place apart from its small print: the piece itself, with and without its colour.
function looks(model, tone) {
  const face = [String(model.text ?? model.label ?? ""), model.image, model.sprite, model.shape, model.symbol, model.diagram];
  const empty = !face[0].length && !model.image && !model.shape?.length && !model.symbol;
  return { sign: JSON.stringify([...face, tone, model.detail]), tone, face: empty ? "" : JSON.stringify([...face, tone]), bare: empty ? "" : JSON.stringify(face) };
}

// Pieces that left one place and turned up in another between two drawings, as new place → old place.
// A piece that only changed colour where it stands has not moved.
function relocated(before, after) {
  const moves = new Map();
  const taken = new Set();
  const left = [...before].filter(([key, old]) => old.bare && after.get(key)?.bare !== old.bare);
  const came = [...after].filter(([key, now]) => now.bare && before.get(key)?.bare !== now.bare);
  for (const look of ["face", "bare"]) {
    const gone = new Map();
    for (const [key, old] of left) if (!taken.has(key)) gone.set(old[look], [...gone.get(old[look]) ?? [], key]);
    for (const [key, now] of came) {
      const from = !moves.has(key) && gone.get(now[look])?.shift();
      if (!from) continue;
      moves.set(key, from);
      taken.add(from);
    }
  }
  // When far more appeared and vanished than moved, the table was laid out anew and the look-alikes are a coincidence.
  if (left.length + came.length - moves.size * 2 > Math.max(6, moves.size * 2)) moves.clear();
  // A place that shows something else right after is a number ticking over, unless that something moved in too.
  for (let settled = false; !settled;) {
    settled = true;
    for (const [key, from] of moves) {
      if (!after.get(from)?.face || moves.has(from)) continue;
      moves.delete(key);
      settled = false;
    }
  }
  return moves;
}

export function createMatchView(target, onPlay) {
  const panel = element("section", undefined, "match-panel");
  const heading = element("h2", undefined, "match-action-heading");
  const help = element("p", undefined, "match-help");
  const surfaces = element("div", undefined, "match-surfaces");
  const janggiTable = element("div", undefined, "match-janggi-table");
  const janggiDesk = element("div", undefined, "match-janggi-desk");
  panel.append(heading, help, surfaces);
  target.replaceChildren(panel);

  let current, lastContent, holding, drag, pendingView, working = false;
  let suppressSource;
  let controls = new WeakMap();
  // The last drawing: every keyed place, its node, and the surfaces they stood on.
  let signatures = new Map();
  let drawn = new Map();
  let shown = new Map();
  let keyed = new Map();
  let surfaceIds = [];
  let serial = 0;
  // My own piece, left where the pointer let it go until the table is drawn with the move made.
  let launch;

  function land() {
    launch?.ghost.remove();
    launch = undefined;
  }

  async function send(trigger, action) {
    if (working || !action || current.phase === "finished") return;
    working = true;
    try {
      await onPlay(trigger, current.turn, action);
    } finally {
      working = false;
    }
  }

  const accepts = (model, payload) => model?.drop && (!model.dropFrom || model.dropFrom.includes(payload.from ?? null));

  function dropAt(event, source, payload) {
    const node = document.elementFromPoint(event.clientX, event.clientY)?.closest(".match-drop");
    if (node && node !== source && !node.disabled && accepts(controls.get(node), payload)) return node;
  }

  function highlight(payload) {
    panel.classList.toggle("match-holding", Boolean(payload));
    for (const node of panel.querySelectorAll(".match-drop")) {
      node.classList.toggle("match-drop-ready", Boolean(payload && accepts(controls.get(node), payload)));
    }
  }

  function release() {
    drag?.ghost?.remove();
    drag?.over?.classList.remove("match-drop-over");
    drag?.source.classList.remove("match-drag-source");
    drag = undefined;
    if (holding) holding.node.removeAttribute("aria-pressed");
    holding = undefined;
    highlight();
  }

  function activate(node, model) {
    if (model.disabled) return;
    if (holding && accepts(model, holding.payload) && node !== holding.node) {
      const { payload } = holding;
      release();
      void send(node, { ...payload, ...model.drop });
    } else if (model.drag) {
      if (holding?.node === node) release();
      else {
        release();
        holding = { node, payload: model.drag };
        node.setAttribute("aria-pressed", "true");
        highlight(holding.payload);
      }
    } else if (model.action && !(holding && model.dropFrom)) {
      release();
      void send(node, model.action);
    }
  }

  function control(model, type, index, identity) {
    const interactive = Boolean(model.action || model.drag || model.drop);
    const tone = token(model.tone);
    const appearance = token(model.appearance);
    const node = element(interactive || type === "control" && !appearance ? "button" : "div", undefined,
      [`match-${type}`, tone && `match-tone-${tone}`, model.drag && "match-draggable",
        model.drop && "match-drop", appearance && `match-${appearance}`].filter(Boolean).join(" "));
    if (model.home) node.dataset.home = token(model.home);
    if (identity) {
      node.dataset.matchKey = identity;
      drawn.set(identity, looks(model, tone));
      keyed.set(identity, node);
    }
    if (node.tagName === "BUTTON") {
      node.type = "button";
      node.disabled = Boolean(model.disabled || !interactive);
      node.addEventListener("click", () => activate(node, model));
    }
    if (interactive) controls.set(node, model);
    const name = model.text ?? model.label;
    if (model.badge !== undefined) {
      const badge = element("span", model.badge, "match-badge");
      badge.setAttribute("aria-hidden", "true");
      node.append(badge);
    }
    if (model.caption) node.append(element("small", model.caption, "match-card-caption"));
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
    if (model.symbol) {
      const shape = token(model.symbol);
      const mark = element("span", shape ? undefined : model.symbol, "match-card-symbol");
      if (shape) mark.dataset.shape = shape;
      mark.setAttribute("aria-hidden", "true");
      node.append(mark);
    }
    if (model.diagram) appendDiagram(node, model.diagram);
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
    if (!event.detail || !suppressSource?.contains(event.target)) return;
    suppressSource = undefined;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });
  panel.addEventListener("pointerdown", event => {
    suppressSource = undefined;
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
      const { width, height } = drag.source.getBoundingClientRect();
      drag.ghost = drag.source.cloneNode(true);
      drag.ghost.classList.add("match-drag-ghost");
      drag.ghost.setAttribute("aria-hidden", "true");
      drag.ghost.style.width = `${width}px`;
      drag.ghost.style.height = `${height}px`;
      document.body.append(drag.ghost);
      drag.source.classList.add("match-drag-source");
      highlight(drag.payload);
    }
    if (drag.ghost) {
      drag.ghost.style.left = `${event.clientX}px`;
      drag.ghost.style.top = `${event.clientY}px`;
      const over = dropAt(event, drag.source, drag.payload);
      if (over !== drag.over) {
        drag.over?.classList.remove("match-drop-over");
        drag.over = over;
        over?.classList.add("match-drop-over");
      }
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
      if (event.pointerType === "touch") {
        // Complete a tap on a captured pointer even when the browser omits its click.
        const model = controls.get(source);
        if (model) activate(source, model);
        suppressSource = source;
      }
      flush();
      return;
    }
    const destination = dropAt(event, source, payload);
    if (destination) {
      const model = controls.get(destination);
      land();
      launch = { key: source.dataset.matchKey, ghost };
      drag.ghost = undefined;
      release();
      void send(destination, { ...payload, ...model.drop }).finally(land);
    } else release();
    flush();
    // The pointer sequence has already performed the action.
    suppressSource = source;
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
    const previousControls = controls;
    controls = new WeakMap();
    drawn = new Map();
    keyed = new Map();
    if (current && current.title !== view.title) animate(heading, "fx-swap");
    lastContent = content;
    current = view;
    panel.dataset.matchLayout = token(view.layout);
    heading.textContent = view.title ?? "플레이";
    help.textContent = words(view.help) ?? "";
    help.hidden = !help.textContent;
    const nodes = [];
    const racks = [];
    // A surface is the same one as before when it kept its label, the name its label starts with,
    // or its place among those that were renamed.
    const spare = [...surfaceIds];
    const surfaceList = [...(view.boards ?? []).map(model => ({ kind: "board", model })), ...(view.groups ?? []).map(model => ({ kind: "group", model }))];
    for (const entry of surfaceList) entry.label = entry.model.label || entry.model.style || "";
    for (const same of [(a, b) => a === b, (a, b) => stem(a) === stem(b)]) {
      for (const entry of surfaceList) {
        const index = entry.id ? -1 : spare.findIndex(old => old.kind === entry.kind && same(old.label, entry.label));
        if (index >= 0) entry.id = spare.splice(index, 1)[0].id;
      }
    }
    const scrolls = new Map([...surfaces.querySelectorAll("[data-rack]")].map(element => [element.dataset.rack, element.scrollTop]));
    for (const kind of ["board", "group"]) {
      const renamed = surfaceList.filter(entry => entry.kind === kind && !entry.id);
      const left = spare.filter(entry => entry.kind === kind);
      for (const [index, entry] of renamed.entries()) {
        entry.fresh = left.length !== renamed.length;
        entry.id = entry.fresh ? `${kind}${serial += 1}` : left[index].id;
      }
    }
    const first = !surfaceIds.length;
    const previousSurfaces = new Map(surfaceIds.map(surface => [surface.id, surface]));
    function retainTableSection(surface) {
      if (view.layout !== "janggi" || !onJanggiTable(surface.model.style)) return false;
      const previous = previousSurfaces.get(surface.id);
      if (!previous || JSON.stringify(previous.model) !== JSON.stringify(surface.model)) return false;
      surface.section = previous.section;
      for (const node of surface.section.querySelectorAll("[data-match-key]")) {
        const key = node.dataset.matchKey;
        keyed.set(key, node);
        drawn.set(key, signatures.get(key));
        const model = previousControls.get(node);
        if (model) controls.set(node, model);
      }
      nodes.push(surface.section);
      return true;
    }
    for (const surface of surfaceList.filter(entry => entry.kind === "board")) {
      if (retainTableSection(surface)) continue;
      const board = surface.model;
      const section = element("section", undefined, "match-surface");
      surface.section = section;
      section.dataset.matchStyle = token(board.style) || "table";
      if (board.scene) section.dataset.matchScene = token(board.scene);
      if (board.label) section.append(element("h3", board.label, "match-caption"));
      const grid = element("div", undefined, "match-grid");
      if (board.label) grid.setAttribute("aria-label", board.label);
      const columns = Number.isInteger(board.columns) ? Math.max(1, Math.min(30, board.columns)) : 1;
      grid.style.setProperty("--match-columns", columns);
      if (board.compact) grid.classList.add("match-grid-compact");
      grid.append(...board.cells.map((cell, offset) => control(cell ?? {}, "cell", offset, `${surface.id}-${offset}`)));
      section.append(grid);
      nodes.push(section);
    }
    for (const [index, surface] of surfaceList.filter(entry => entry.kind === "group").entries()) {
      if (retainTableSection(surface)) continue;
      const group = surface.model;
      const row = element("section", undefined, "match-controls");
      surface.section = row;
      if (group.style) row.dataset.matchStyle = token(group.style);
      if (Number.isInteger(group.columns)) row.style.setProperty("--match-columns", Math.max(1, group.columns));
      if (group.label) row.append(element("h3", group.label, "match-caption"));
      const list = element("div", undefined, "match-control-list");
      list.append(...group.controls.map((model, offset) => control(model, "control", offset, `${surface.id}-${offset}`)));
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
    // Where the pieces that moved stood, measured while the last drawing is still on screen.
    const moves = relocated(signatures, drawn);
    // Pieces of a surface that was cleared away went with it.
    const standing = new Set(surfaceList.map(entry => entry.id));
    for (const [key, old] of moves) if (!standing.has(old.slice(0, old.lastIndexOf("-")))) moves.delete(key);
    const from = new Map([...moves].map(([key, old]) => [key, (launch?.key === old ? launch.ghost : shown.get(old))?.getBoundingClientRect()]));
    const vacated = new Set(moves.values());
    if (vacated.has(launch?.key)) land();
    const kept = new Set([...surfaces.querySelectorAll(".match-entry, .match-results")].map(node => node.classList[0]));
    if (view.layout === "janggi") {
      const tableRows = nodes.filter(node => onJanggiTable(node.dataset.matchStyle)).reverse();
      if (tableRows.length !== janggiTable.childElementCount ||
          tableRows.some((row, index) => row !== janggiTable.children[index])) janggiTable.replaceChildren(...tableRows);
      janggiDesk.replaceChildren(...racks, ...nodes.filter(node => !tableRows.includes(node)));
      if (janggiTable.parentNode !== surfaces) surfaces.replaceChildren(janggiTable, janggiDesk);
    } else surfaces.replaceChildren(...racks, ...nodes);
    // A new surface settles in as a whole. On one that stays, only the pieces that changed move.
    let stirred = 0;
    for (const { id, fresh, section } of surfaceList) {
      if (section === previousSurfaces.get(id)?.section) continue;
      const keys = [...drawn.keys()].filter(key => key.startsWith(id + "-"));
      const changed = keys.filter(key => signatures.get(key)?.sign !== drawn.get(key).sign);
      const turned = key => signatures.has(key) && (signatures.get(key).tone === "card-back") !== (drawn.get(key).tone === "card-back");
      const loose = changed.filter(key => !moves.has(key) && !turned(key));
      if (first || fresh || keys.length > 3 && loose.length > keys.length * .6) {
        section.classList.add("match-enter");
        continue;
      }
      stirred += changed.length;
      for (const key of changed) {
        const node = keyed.get(key);
        const old = signatures.get(key);
        if (glide(node, section, from.get(key)) || vacated.has(key) && !drawn.get(key).face) continue;
        node.classList.add(!old ? "match-arrive" : turned(key) ? "match-flipped" : "match-changed");
      }
    }
    for (const node of nodes) {
      if (node.matches(".match-entry, .match-results") && !kept.has(node.classList[0])) node.classList.add("match-enter");
    }
    if (stirred && stirred <= 8) sound("place");
    signatures = drawn;
    shown = keyed;
    surfaceIds = surfaceList.map(({ kind, label, id, model, section }) => ({ kind, label, id, model, section }));
    for (const list of surfaces.querySelectorAll("[data-rack]")) list.scrollTop = scrolls.get(list.dataset.rack) ?? 0;
    if (oldHolding) {
      const next = keyed.get(oldHolding.node.dataset.matchKey);
      if (next && !next.disabled && JSON.stringify(controls.get(next)?.drag) === JSON.stringify(oldHolding.payload)) {
        holding = { node: next, payload: oldHolding.payload };
        next.setAttribute("aria-pressed", "true");
        highlight(holding.payload);
      }
    }
    if (focusKey) (focusKey === "entry" ? surfaces.querySelector("input") : keyed.get(focusKey))?.focus({ preventScroll: true });
  }

  // Slides a piece in from where it stood, over whatever lies between. A surface that scrolls keeps its pieces inside.
  function glide(node, section, from) {
    if (!from || node.closest("[data-rack]") || section.scrollWidth > section.clientWidth + 1 || section.scrollHeight > section.clientHeight + 1) return false;
    const slide = arrive(node, from, { duration: 340 });
    if (!slide) return false;
    section.classList.add("match-lifted");
    node.classList.add("match-moving");
    const settle = () => {
      node.classList.remove("match-moving");
      if (!section.querySelector(".match-moving")) section.classList.remove("match-lifted");
    };
    slide.finished.then(settle, settle);
    return true;
  }

  return { update, destroy() { release(); land(); target.replaceChildren(); } };
}
