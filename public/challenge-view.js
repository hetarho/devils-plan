function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function createChallengeView(board, controls, form, cubeHelp) {
  let timer;
  let ready = false;
  let allowed = false;
  let response;
  let canSubmit;
  let compactLayout;
  let syncSelection;
  const submit = form.querySelector("button[type=submit]");

  function showForm() {
    form.hidden = !ready || !allowed;
    cubeHelp.hidden = form.hidden || !compactLayout;
    submit.disabled = Boolean(canSubmit && !canSubmit());
  }

  function renderPuzzle(view, onPick) {
    const content = document.createDocumentFragment();
    if (view.notes.length) {
      const notes = element("ul", "", "puzzle-notes");
      for (const line of view.notes) notes.append(element("li", line));
      content.append(notes);
    }

    for (const { columns, cells, label, layout } of view.grids) {
      const block = element("section", "", "puzzle-grid-block");
      if (label) block.append(element("h3", label));
      const grid = element("div", "", "puzzle-grid");
      grid.style.setProperty("--columns", columns);
      if (layout) grid.dataset.layout = layout;
      grid.classList.toggle("flag-grid", cells.some(cell => cell.image));
      grid.classList.toggle("is-observation", columns === 1);
      for (const [index, cell] of cells.entries()) {
        const interactive = cell.action !== undefined;
        const entry = element(interactive ? "button" : "div", cell.text, "puzzle-tile");
        if (cell.tone) entry.dataset.tone = cell.tone;
        if (cell.result) entry.dataset.result = cell.result;
        if (cell.image) {
          const img = element("img");
          img.alt = "";
          img.src = cell.image;
          entry.append(img);
        }
        if (interactive) {
          entry.type = "button";
          entry.dataset.pick = cell.action;
          entry.setAttribute("aria-pressed", "false");
          entry.setAttribute("aria-label", `${Math.floor(index / columns) + 1}행 ${index % columns + 1}열 ${cell.text}`);
          entry.addEventListener("click", () => onPick(cell.action));
        }
        grid.append(entry);
      }
      block.append(grid);
      content.append(block);
    }
    board.replaceChildren(content);
  }

  function mount(view, elapsed, onChange) {
    clearTimeout(timer);
    controls.replaceChildren();
    board.replaceChildren();
    canSubmit = undefined;
    syncSelection = undefined;
    compactLayout = Boolean(view.board);
    const input = view.input;
    const selection = [...(view.draft ?? [])];
    let onPick;

    if (input.mode === "number") {
      const field = element("input");
      field.id = "answer";
      field.required = true;
      field.autocomplete = "off";
      field.type = "number";
      field.inputMode = "numeric";
      field.min = input.min;
      field.max = input.max;
      field.step = 1;
      const label = element("label", "전체 큐브 개수");
      label.htmlFor = field.id;
      controls.append(label, field);
      response = () => field.valueAsNumber;
    } else {
      const status = element("p", "", "subtle pick-status");
      status.setAttribute("aria-live", "polite");
      const clear = element("button", "선택 지우기", "muted-button");
      clear.type = "button";
      const clearSelection = () => {
        selection.length = 0;
        updateSelection();
        onChange?.([]);
      };
      clear.addEventListener("click", clearSelection);
      canSubmit = () => selection.length >= input.min;
      response = () => canSubmit() ? [...selection] : undefined;

      function updateSelection() {
        for (const button of board.querySelectorAll("[data-pick]")) {
          const selected = selection.includes(button.dataset.pick);
          button.setAttribute("aria-pressed", selected);
          button.disabled = !allowed || (!selected && selection.length === input.max);
        }
        status.textContent = `${selection.length}개 선택 · 최대 ${input.max}개`;
        clear.hidden = !selection.length;
        showForm();
      }

      onPick = id => {
        if (!allowed || !ready) return;
        const index = selection.indexOf(id);
        if (index >= 0) selection.splice(index, 1);
        else if (selection.length < input.max) selection.push(id);
        updateSelection();
        onChange?.([...selection]);
      };
      controls.append(status, clear);
      syncSelection = updateSelection;
    }

    ready = false;
    for (const src of new Set(view.memory.flatMap(slide => slide.grids.flatMap(grid => grid.cells.map(cell => cell.image))))) {
      if (src) new Image().src = src;
    }
    const start = performance.now() - Math.max(0, elapsed);
    const clock = element("p", "", "observation-clock");
    let lastSlide;
    function tick() {
      let offset = performance.now() - start;
      const slide = view.memory.find(item => {
        if (offset < item.duration) return true;
        offset -= item.duration;
        return false;
      });
      if (slide) {
        if (slide !== lastSlide) {
          lastSlide = slide;
          renderPuzzle(slide);
          board.prepend(clock);
        }
        const remaining = slide.duration - offset;
        if (view.answerWindow) clock.textContent = slide.grids.length ? "" : "보기 준비 중";
        else clock.textContent = `관찰 중 · ${Math.ceil(remaining / 1000)}초`;
        clock.hidden = !clock.textContent;
        timer = setTimeout(tick, Math.min(remaining + 5, 250));
      } else {
        ready = true;
        if (!compactLayout) renderPuzzle(view, onPick);
        syncSelection?.();
        showForm();
      }
    }
    tick();
    showForm();
  }

  return {
    mount,
    enable(next) {
      allowed = next;
      syncSelection?.();
      showForm();
    },
    read: () => ready && allowed ? response?.() : undefined,
    focus() {
      if (!form.hidden) (controls.querySelector("input, button") || submit).focus({ preventScroll: true });
    },
    clear() {
      clearTimeout(timer);
      ready = allowed = false;
      syncSelection = undefined;
    },
  };
}
