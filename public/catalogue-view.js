import { CATEGORIES, GAMES, GAME_BY_ID, gameOrigin } from "./catalog.js";

export function createCatalogue(list, filters, order, count) {
  let games = [];
  let category = "";
  const cards = new Map();

  function renderOrder() {
    count.textContent = games.length ? `선택한 게임 ${games.length}개` : "게임을 하나 이상 골라 주세요.";
    order.replaceChildren(...games.map((id, index) => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = GAME_BY_ID.get(id).name;
      item.append(name);
      for (const [direction, arrow, label] of [[-1, "↑", "앞으로"], [1, "↓", "뒤로"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "order-button";
        button.textContent = arrow;
        button.disabled = index + direction < 0 || index + direction >= games.length;
        button.setAttribute("aria-label", `${name.textContent} ${label} 이동`);
        button.addEventListener("click", () => {
          games.splice(index, 1);
          games.splice(index + direction, 0, id);
          renderOrder();
          const moved = order.children[index + direction];
          (moved.querySelector(`button[aria-label="${name.textContent} ${label} 이동"]:enabled`) || moved.querySelector("button:enabled"))?.focus();
        });
        item.append(button);
      }
      return item;
    }));
    for (const [id, { input }] of cards) input.checked = games.includes(id);
  }

  function selectCategory(next) {
    category = next;
    list.scrollTop = 0;
    for (const button of filters.children) button.setAttribute("aria-pressed", button.dataset.category === category);
    for (const { card, game } of cards.values()) card.hidden = Boolean(category && game.category !== category);
  }

  for (const game of GAMES) {
    const card = document.createElement("label");
    card.className = "frame game-choice";
    const art = document.createElement("span");
    art.className = game.art < 0 ? "game-art cube-art" : "game-art";
    art.setAttribute("aria-hidden", "true");
    if (game.art >= 0) art.style.backgroundPosition = `${game.art % 3 * 50}% ${Math.floor(game.art / 3) * 50}%`;
    const caption = document.createElement("span");
    const name = document.createElement("strong");
    name.className = "display-text";
    name.textContent = game.name;
    const origin = document.createElement("small");
    origin.className = "game-origin";
    origin.id = `origin-${game.id}`;
    origin.textContent = gameOrigin(game);
    const description = document.createElement("small");
    description.id = `description-${game.id}`;
    description.textContent = game.description;
    caption.append(name, origin, description);
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = game.id;
    input.setAttribute("aria-label", game.name);
    input.setAttribute("aria-describedby", `${origin.id} ${description.id}`);
    input.addEventListener("change", () => {
      if (input.checked) games.push(game.id);
      else games.splice(games.indexOf(game.id), 1);
      renderOrder();
    });
    card.append(art, caption, input);
    list.append(card);
    cards.set(game.id, { card, input, game });
  }

  for (const name of ["", ...CATEGORIES]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "frame secondary";
    button.textContent = name || `전체 ${GAMES.length}`;
    button.dataset.category = name;
    button.addEventListener("click", () => selectCategory(name));
    filters.append(button);
  }

  return {
    reset() {
      games = ["cube-count"];
      renderOrder();
      selectCategory("");
    },
    selected: () => [...games],
  };
}
