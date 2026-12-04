import { CATEGORIES, GAMES, GAME_BY_ID, gameOrigin } from "./catalog.js";

export function createCatalogue(list, filters) {
  let category = "";
  const cards = new Map();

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
    const seats = document.createElement("small");
    seats.textContent = game.minSeats === game.seats ? `${game.seats}명` : `${game.minSeats}~${game.seats}명`;
    caption.append(name, origin, description, seats);
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "game";
    input.value = game.id;
    input.setAttribute("aria-label", game.name);
    input.setAttribute("aria-describedby", `${origin.id} ${description.id}`);
    // A partially visible card can be clicked while its radio is outside the scrollport.
    card.addEventListener("click", () => input.focus({ preventScroll: true }));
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
      for (const { input } of cards.values()) input.checked = false;
      selectCategory("");
    },
    setParticipants(count) {
      for (const { card, input, game } of cards.values()) {
        input.disabled = count !== null && (game.seats < count || game.minSeats > count);
        if (input.disabled) input.checked = false;
        card.classList.toggle("unavailable", input.disabled);
      }
    },
  };
}
