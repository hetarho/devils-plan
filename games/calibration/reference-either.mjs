// Either Or reference player (GAMES-20, GAMES-7, GAMES-12): a scripted stand-in for an average player who has learned
// the rules, through the whole match: the ten votes, the cube stage, both Rectangle Count stages, Garden and Memory Poker.
// It decides only from `rules.view(game, id, now)` of its own seat, including the nested stage views the match passes
// through, and acts only through the moves that view offers (harness.mjs sends them to `rules.act`; a rejected move
// stops the run). It imports nothing from games/matches/economy-either.mjs or games/garden.mjs; the park geometry comes
// from public/garden-rules.js, the public rules module the client also draws with.
//
// Nested stages reuse the references of the games that share their engine:
// - Cube stage: the T087 cube counting model, createCubeReference in reference-quiz.mjs (same board and 20-second lock),
//   fed with the shown board. After a wrong answer (the help line starts with 오답) it recounts, never repeating a
//   rejected number, and submits once the lock is over. Model constants: orient 3000 ms, 600 ms per column, 300 ms per
//   cube, ±25% per unit, 1500 ms entry, 10% misread of an occluded column (see reference-quiz.mjs).
// - Rectangle Count (team or solo stage, and the extra challenge duel): the T088 model, createRectReference in
//   reference-arena-races.mjs. Joining: it takes the offered team table with the most seats shown, never the solo one.
// - Memory Poker: the T093 bounded memory model, createCardMemoryReference in reference-cards-memory.mjs.
//
// Votes, from the ballot shown (title, choices, its own row on the 승점 현황 board): 15% of votes are a random legal
// choice; otherwise it takes the option whose stated payoff gives its own standing the larger expected gain:
// - 1 성과금/보험금: 보험금 (two pieces in 감옥동, the likelier zone for any one seat of a table).
// - 2 팀/개인: 팀 with 45% when it stands in the top two, else 70% (a team splits the loss and shares the win).
// - 3-1 독식/헌신: 독식 when it is the captain, 헌신 otherwise. 3-2 희생/질책: 질책 (the captain loses no points).
//   3-3 도전/안전: 도전 only when it stands last (a −1 safety does not lift it), else 안전.
// - 4 공공의 이익/개인의 이익: 개인의 이익 (five points for itself). 5 점수/정보: 점수 (five points now).
// - 9 탈락 인원: the larger pledge, every piece it may give, only when it stands last; else 그대로.
// - 6–8 (Garden owns them), 10 and any other: the first option only when it stands last, else the second.
// Captain vote: the member with the most correct calls shown. Alliance token: never used.
//
// Garden, from the shown park, seats, draft and its own tile (garden-rules.js geometry):
// - Draft: it ranks the tiles by their size minus a collision cost for the area tiles placed before it would already
//   cover (35 cells free before it costs, 1/50 of the excess per cell of tile), then picks one of the top three; 15% of
//   drafts pick among all tiles.
// - Stance: attack when the tiles placed before it plus its own fit within 60 cells, else defend.
// - Alliance: pair (상생) when the rivalry limit is below two thirds of the seats, else rivalry (견제).
// - Equipment: manholes with a tile of 9 or more, else a tree. Install: a +1 manhole on one of the 12 free cells
//   nearest the centre, a −1 manhole or tree on one of the 12 farthest.
// - Pairing: accept a seat that asked it, else ask the single seat whose tile is nearest its own.
// - Placement: every legal position, rotation and (in defence) trim of up to two cells; score = the area or feature
//   bonus the park shows for that placement + half the edges touching its partner's tile − 0.15 per trimmed cell. It
//   places the best (ties by seeded pick), and passes only when no legal placement exists. 15% of placements are a
//   random legal one.
// - Shared pool: the proposer offers the larger half; the other accepts an offer of at least half, else takes the even
//   split.

import {
  GARDEN_TILES, PARK_HEIGHT, PARK_WIDTH, gardenFeatureAllowed, gardenPlacement, gardenTerrain, tileContact, tileFootprint,
  validGardenTrim,
} from "../../public/garden-rules.js";
import { randomSource } from "../toolkit.mjs";
import { createCubeReference } from "./reference-quiz.mjs";
import { createRectReference } from "./reference-arena-races.mjs";
import { createCardMemoryReference } from "./reference-cards-memory.mjs";

const RANDOM_VOTE = 15; // percent of votes taken at random
const RANDOM_GARDEN = 15; // percent of drafts and placements taken at random
const GARDEN_FREE_AREA = 35; // cells the earlier tiles may cover before a draft counts a collision cost
const GARDEN_ATTACK_AREA = 60; // cells of earlier tiles plus its own within which it attacks
const GARDEN_TRIM_COST = .15; // placement score per trimmed cell

const legal = view => (view.groups ?? []).flatMap(group => group.controls ?? []).filter(control => control.action && !control.disabled);
const centers = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, index) => ({ x: index % PARK_WIDTH, y: Math.floor(index / PARK_WIDTH) }));
const fromCenter = ({ x, y }) => Math.abs(x - (PARK_WIDTH - 1) / 2) + Math.abs(y - (PARK_HEIGHT - 1) / 2);

function trimChoices(tile, canTrim) {
  if (!canTrim) return [[]];
  const cells = tileFootprint(tile, 0).filter(cell => cell.mark !== "@");
  return [[], ...cells.map(({ index }) => [index]), ...cells.flatMap((a, index) => cells.slice(index + 1).map(b => [a.index, b.index]))]
    .filter(trim => validGardenTrim(tile, trim));
}

function createGardenPlayer(id, seed) {
  const random = randomSource(seed);
  return {
    plan(view, now) {
      const garden = view.garden;
      if (!garden) return null;
      const seat = garden.seats.find(player => player.id === id);
      if (garden.activeId !== id && !garden.pending.includes(id)) return null;
      const seats = garden.seats.length;
      let move;
      if (garden.phase === "choose") {
        const drafted = garden.seats.filter(player => player.tile !== null).map(player => player.tile);
        const ranked = GARDEN_TILES.map(({ value }) => {
          const earlier = drafted.filter(tile => tile <= value).reduce((total, tile) => total + tile, 0) +
            Math.max(0, seats - 1 - drafted.length) * value / 2;
          return { value, merit: value - Math.max(0, earlier - GARDEN_FREE_AREA) * value / 50 };
        }).sort((a, b) => b.merit - a.merit);
        move = { action: "choose", tile: random.pick(random.int(1, 100) <= RANDOM_GARDEN ? ranked : ranked.slice(0, 3)).value };
      } else if (garden.phase === "stance") {
        const before = garden.seats.filter(player => player.tile < seat.tile || player.tile === seat.tile && player.priority < seat.priority);
        const used = before.reduce((total, player) => total + player.tile, 0);
        move = { action: "decide", value: used + seat.tile <= GARDEN_ATTACK_AREA ? "attack" : "defend" };
      } else if (garden.phase === "alliance") {
        move = { action: "decide", value: garden.rivalLimit < seats * 2 / 3 ? "pair" : "rival" };
      } else if (garden.phase === "equipment") {
        move = { action: "decide", value: seat.tile >= 9 ? "manholes" : "tree" };
      } else if (garden.phase === "pairing") {
        const single = garden.seats.filter(player => player.id !== id && garden.pending.includes(player.id));
        const asked = single.find(player => player.asksMe);
        if (!asked && single.some(player => player.id === seat.proposal)) return null;
        const nearest = single.sort((a, b) => Math.abs(a.tile - seat.tile) - Math.abs(b.tile - seat.tile) || a.priority - b.priority)[0];
        if (asked || nearest) move = { action: "propose", target: (asked ?? nearest).id };
      } else if (garden.phase === "install") {
        const terrain = gardenTerrain(garden.features, garden.placements);
        const spots = centers.filter(({ x, y }) => gardenFeatureAllowed(x, y, terrain)).sort((a, b) => fromCenter(a) - fromCenter(b));
        if (spots.length) move = { action: "install", ...random.pick(garden.feature === "plus" ? spots.slice(0, 12) : spots.slice(-12)) };
      } else if (garden.phase === "place") {
        const partner = garden.placements.find(placed => placed.id === seat.partner);
        const terrain = gardenTerrain(garden.features, garden.placements);
        const openings = [];
        for (const trim of trimChoices(seat.tile, seat.stance === "defend")) {
          for (let rotation = 0; rotation < 4; rotation += 1) {
            const footprint = tileFootprint(seat.tile, rotation, trim);
            const xs = footprint.map(({ x }) => x);
            const ys = footprint.map(({ y }) => y);
            for (let y = -Math.min(...ys); y < PARK_HEIGHT - Math.max(...ys); y += 1) {
              for (let x = -Math.min(...xs); x < PARK_WIDTH - Math.max(...xs); x += 1) {
                const report = gardenPlacement(seat.tile, rotation, x, y, terrain, trim);
                if (!report.valid) continue;
                const proposal = { action: "place", x, y, trim, rotation };
                const score = report.bonus + .5 * tileContact({ tile: seat.tile, ...proposal }, partner) - trim.length * GARDEN_TRIM_COST;
                openings.push({ proposal, score });
              }
            }
          }
        }
        if (!openings.length) move = { action: "pass" };
        else if (random.int(1, 100) <= RANDOM_GARDEN) move = random.pick(openings).proposal;
        else {
          const best = Math.max(...openings.map(({ score }) => score));
          move = random.pick(openings.filter(({ score }) => score === best)).proposal;
        }
      } else if (garden.phase === "share") {
        const { share } = garden;
        const half = Math.ceil(share.points / 2);
        move = share.proposer === id ? { action: "share-offer", points: half } : { action: share.offer >= half ? "share-accept" : "share-even" };
      }
      return move ? { at: now, move: { type: "garden", gardenTurn: garden.turn, move } } : null;
    },
  };
}

export function createEitherReference(id, seed, { seats }) {
  const random = randomSource(seed);
  const cube = createCubeReference(seed * 5 + 1);
  const rectangles = createRectReference(id, seed * 5 + 2);
  const duel = createRectReference(id, seed * 5 + 3);
  const poker = createCardMemoryReference(id, seed * 5 + 4);
  const garden = createGardenPlayer(id, seed * 5 + 5);
  let pendingCube;
  let lastCount;
  const rejected = [];
  return {
    plan(view, now) {
      if (view.phase === "cubes") {
        const wrong = lastCount !== undefined && view.help?.startsWith("오답");
        if (!pendingCube && (view.entry || wrong)) {
          if (wrong) rejected.push(lastCount);
          pendingCube = cube.plan({ board: view.cube.board, input: { min: 1, max: 250 } }, now, rejected);
          lastCount = undefined;
        }
        if (!pendingCube) return null;
        if (pendingCube.at > now) return { at: pendingCube.at, move: null };
        if (!view.entry) return null;
        lastCount = pendingCube.value;
        pendingCube = undefined;
        return { at: now, move: { ...view.entry.action, value: lastCount } };
      }
      if (view.phase === "rectangles" || view.phase === "duel") {
        const joins = legal(view).filter(button => button.action.type === "join" && button.action.team !== "solo");
        if (joins.length) {
          const table = joins.slice().sort((a, b) => Number.parseInt(b.detail) - Number.parseInt(a.detail))[0];
          return { at: now, move: table.action };
        }
        const phase = view.entry?.action.type === "say" ? "guess" : "race";
        return (view.phase === "rectangles" ? rectangles : duel).plan({ ...view, phase }, now);
      }
      if (view.phase === "garden") return garden.plan(view, now);
      if (view.phase === "poker") return poker.plan(view, now);
      const choices = legal(view);
      if (!choices.length) return null;
      if (view.phase === "captain") {
        const hits = button => Number(button.detail?.match(/\d+/)?.[0] ?? 0);
        return { at: now, move: choices.slice().sort((a, b) => hits(b) - hits(a))[0].action };
      }
      if (view.phase === "token") return { at: now, move: choices.find(button => button.action.target === null).action };
      if (view.phase !== "vote") return null;
      const ballot = view.title.match(/선택 (\d+)(?:-(\d))?/);
      if (!ballot) throw new Error(`a vote without a ballot number: ${view.title}`);
      const place = view.boards.find(board => board.label === "승점 현황")?.cells.findIndex(cell => cell.tone === "mint");
      const last = place >= seats - 1;
      const option = choice => choices.filter(button => button.action.choice === choice);
      // Choice 0 with a pledge offers one button per piece count; the last is every piece it may give.
      const reply = choice => (choice === 0 ? option(0).at(-1) : option(1)[0]).action;
      let pick;
      if (random.int(1, 100) <= RANDOM_VOTE) pick = random.int(0, 1);
      else if (ballot[1] === "1") pick = 1;
      else if (ballot[1] === "2") pick = random.int(1, 100) <= (place < 2 ? 45 : 70) ? 0 : 1;
      else if (ballot[1] === "3" && ballot[2] === "1") pick = view.help.includes(`대표는 ${id}.`) ? 0 : 1;
      else if (ballot[1] === "3" && ballot[2] === "2") pick = 1;
      else if (ballot[1] === "4") pick = 1;
      else if (ballot[1] === "5") pick = 0;
      else pick = last ? 0 : 1;
      return { at: now, move: reply(pick) };
    },
  };
}
