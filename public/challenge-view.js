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

    if (["number", "text"].includes(input.mode)) {
      const numeric = input.mode === "number";
      const field = element("input");
      field.id = "answer";
      field.required = true;
      field.autocomplete = "off";
      field.type = numeric ? "number" : "text";
      const label = element("label", compactLayout ? "전체 큐브 개수" : numeric ? "숫자 답안" : "답안");
      label.htmlFor = field.id;
      if (numeric) {
        field.inputMode = "numeric";
        field.min = input.min;
        field.max = input.max;
        field.step = 1;
      } else field.maxLength = input.max;
      controls.append(label, field);
      response = () => numeric ? field.valueAsNumber : field.value.trim();
    } else if (input.mode === "fields") {
      const fields = input.fields.map((field, index) => {
        const wrapper = element("div", "", "puzzle-field");
        const label = element("label", field.label);
        const select = element("select");
        select.id = `puzzle-field-${index + 1}`;
        label.htmlFor = select.id;
        select.required = true;
        select.append(new Option("선택해 주세요", ""));
        for (const option of field.options) select.add(new Option(option.label, option.value));
        wrapper.append(label, select);
        controls.append(wrapper);
        return select;
      });
      response = () => fields.map(field => field.value);
    } else {
      const options = new Map(input.options.map(option => [option.value, option]));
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
        const buttons = [...board.querySelectorAll("[data-pick]"), ...controls.querySelectorAll("[data-pick]")];
        for (const button of buttons) {
          const index = selection.indexOf(button.dataset.pick);
          button.setAttribute("aria-pressed", index >= 0);
          button.disabled = !allowed || index < 0 && selection.length === input.max && input.max !== 1;
          if (input.ordered && index >= 0) button.dataset.order = index + 1;
          else delete button.dataset.order;
        }
        const needed = input.min === input.max ? `${input.max}개` : `${input.min}~${input.max}개`;
        const names = selection.map(id => options.get(id).label);
        const count = view.grids.some(grid => grid.layout === "loop") ? "" : ` · ${needed} 필요`;
        status.textContent = `${selection.length}개 선택${count}` +
          (input.ordered && names.length && !input.embedded ? ` · ${names.join(" → ")}` : "");
        clear.hidden = !selection.length;
        showForm();
      }

      onPick = id => {
        if (!allowed || !ready) return;
        const index = selection.indexOf(id);
        if (index >= 0) selection.splice(index, 1);
        else if (input.max === 1) selection.splice(0, selection.length, id);
        else if (selection.length < input.max) selection.push(id);
        updateSelection();
        onChange?.([...selection]);
      };
      if (!input.embedded) {
        const optionsList = element("div", "", "puzzle-options");
        for (const option of input.options) {
          const button = element("button", option.label, "frame secondary");
          button.type = "button";
          button.dataset.pick = option.value;
          if (option.detail) button.append(element("small", option.detail));
          button.addEventListener("click", () => onPick(option.value));
          optionsList.append(button);
        }
        controls.append(optionsList);
      }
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
      if (!form.hidden) (controls.querySelector("input, select, button") || submit).focus({ preventScroll: true });
    },
    clear() {
      clearTimeout(timer);
      ready = allowed = false;
      syncSelection = undefined;
    },
  };
}
