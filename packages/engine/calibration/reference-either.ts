// Either Or reference player (GAMES-20, GAMES-7, GAMES-12): a scripted stand-in for an average player who has learned
// the rules, through the whole match: the ten votes, the cube stage, both Rectangle Count stages, Garden and Memory Poker.
// It decides only from the view of its own seat, including the nested stage views the match passes through, and acts
// only through the moves that view offers (the harness sends them to the engine's `act`; a rejected move stops the
// run). It imports no bot code; the park geometry comes from the Garden engine's public rules, the same module the
// client draws with. Ported from games/calibration/reference-either.mjs.
//
// Nested stages reuse the references of the games that share their engine:
// - Cube stage: the T087 cube counting model, the cube reference of reference-quiz (ported by T188), handed in as
//   `createCube`; same board and 20-second lock, fed with the shown board. After a wrong answer (the help line starts
//   with 오답) it recounts, never repeating a rejected number, and submits once the lock is over. Model constants:
//   orient 3000 ms, 600 ms per column, 300 ms per cube, ±25% per unit, 1500 ms entry, 10% misread of an occluded column.
// - Rectangle Count (team or solo stage, and the extra challenge duel): the T088 model, createRectReference in
//   reference-arena-races. Joining: it takes the offered team table with the most seats shown, never the solo one.
// - Memory Poker: the T093 bounded memory model, createCardMemoryReference in reference-cards-memory.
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
// Garden, from the shown park, seats, draft and its own tile (the engine's geometry):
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
  GARDEN_TILES,
  PARK_HEIGHT,
  PARK_WIDTH,
  gardenFeatureAllowed,
  gardenPlacement,
  gardenTerrain,
  tileContact,
  tileFootprint,
  validGardenTrim,
  type Placement,
} from '../src/games/garden.ts';
import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, seatId } from './random.ts';
import { createRectReference } from './reference-arena-races.ts';
import { createCardMemoryReference } from './reference-cards-memory.ts';

const RANDOM_VOTE = 15; // percent of votes taken at random
const RANDOM_GARDEN = 15; // percent of drafts and placements taken at random
const GARDEN_FREE_AREA = 35; // cells the earlier tiles may cover before a draft counts a collision cost
const GARDEN_ATTACK_AREA = 60; // cells of earlier tiles plus its own within which it attacks
const GARDEN_TRIM_COST = 0.15; // placement score per trimmed cell

type Move = Record<string, unknown> & { type?: string };

/** A cube stage counter: `plan` reads the shown board and says when and what it submits, never repeating a rejected count. */
export interface CubeReference {
  plan(
    shown: { board: unknown; input: { min: number; max: number } },
    now: Millis,
    rejected: readonly number[],
  ): { at: Millis; value: number };
}

interface Button {
  action: Move;
  disabled?: boolean;
  detail?: string;
}

interface GardenSeatView {
  id: string;
  /** Null until the seat has drafted. */
  tile: number;
  priority: number;
  stance?: string;
  proposal?: string;
  partner?: string;
  asksMe?: boolean;
}

interface GardenViewShape {
  seats: GardenSeatView[];
  activeId: string | null;
  pending: string[];
  phase: string;
  turn: number;
  rivalLimit: number;
  feature?: string;
  features: { x: number; y: number; kind: string }[];
  placements: Placement[];
  share: { proposer: string; points: number; offer: number };
}

interface EitherView {
  phase?: string;
  title?: string;
  help?: string;
  entry?: { action: Move };
  cube?: { board: unknown };
  garden?: GardenViewShape;
  groups?: { controls?: (Omit<Button, 'action'> & { action?: Move })[] }[];
  boards?: { label?: string; cells: { tone?: string }[] }[];
}

const legal = (view: EitherView): Button[] =>
  (view.groups ?? [])
    .flatMap((group) => group.controls ?? [])
    .filter((control): control is Button => !!control.action && !control.disabled);
const centers = Array.from({ length: PARK_WIDTH * PARK_HEIGHT }, (_, index) => ({
  x: index % PARK_WIDTH,
  y: Math.floor(index / PARK_WIDTH),
}));
const fromCenter = ({ x, y }: { x: number; y: number }): number =>
  Math.abs(x - (PARK_WIDTH - 1) / 2) + Math.abs(y - (PARK_HEIGHT - 1) / 2);

function trimChoices(tile: number, canTrim: boolean): number[][] {
  if (!canTrim) return [[]];
  const cells = tileFootprint(tile, 0).filter((cell) => cell.mark !== '@');
  return [
    [],
    ...cells.map(({ index }) => [index]),
    ...cells.flatMap((a, index) => cells.slice(index + 1).map((b) => [a.index, b.index])),
  ].filter((trim) => validGardenTrim(tile, trim));
}

function createGardenPlayer(id: string, seed: number): Reference {
  const random = randomSource(seed);
  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const garden = (rawView as EitherView).garden;
      if (!garden) return null;
      const seat = garden.seats.find((player) => player.id === id);
      if (!seat || (garden.activeId !== id && !garden.pending.includes(id))) return null;
      const seats = garden.seats.length;
      let move: Move | undefined;
      if (garden.phase === 'choose') {
        const drafted = garden.seats
          .map((player) => player.tile)
          .filter((tile) => Number.isInteger(tile));
        const ranked = GARDEN_TILES.map(({ value }) => {
          const earlier =
            drafted.filter((tile) => tile <= value).reduce((total, tile) => total + tile, 0) +
            (Math.max(0, seats - 1 - drafted.length) * value) / 2;
          return { value, merit: value - (Math.max(0, earlier - GARDEN_FREE_AREA) * value) / 50 };
        }).sort((a, b) => b.merit - a.merit);
        move = {
          action: 'choose',
          tile: random.pick(random.int(1, 100) <= RANDOM_GARDEN ? ranked : ranked.slice(0, 3))
            .value,
        };
      } else if (garden.phase === 'stance') {
        const before = garden.seats.filter(
          (player) =>
            player.tile < seat.tile ||
            (player.tile === seat.tile && player.priority < seat.priority),
        );
        const used = before.reduce((total, player) => total + player.tile, 0);
        move = {
          action: 'decide',
          value: used + seat.tile <= GARDEN_ATTACK_AREA ? 'attack' : 'defend',
        };
      } else if (garden.phase === 'alliance') {
        move = { action: 'decide', value: garden.rivalLimit < (seats * 2) / 3 ? 'pair' : 'rival' };
      } else if (garden.phase === 'equipment') {
        move = { action: 'decide', value: seat.tile >= 9 ? 'manholes' : 'tree' };
      } else if (garden.phase === 'pairing') {
        const single = garden.seats.filter(
          (player) => player.id !== id && garden.pending.includes(player.id),
        );
        const asked = single.find((player) => player.asksMe);
        if (!asked && single.some((player) => player.id === seat.proposal)) return null;
        const nearest = single.sort(
          (a, b) =>
            Math.abs(a.tile - seat.tile) - Math.abs(b.tile - seat.tile) || a.priority - b.priority,
        )[0];
        const target = asked ?? nearest;
        if (target) move = { action: 'propose', target: target.id };
      } else if (garden.phase === 'install') {
        const terrain = gardenTerrain(garden.features, garden.placements);
        const spots = centers
          .filter(({ x, y }) => gardenFeatureAllowed(x, y, terrain))
          .sort((a, b) => fromCenter(a) - fromCenter(b));
        if (spots.length) {
          move = {
            action: 'install',
            ...random.pick(garden.feature === 'plus' ? spots.slice(0, 12) : spots.slice(-12)),
          };
        }
      } else if (garden.phase === 'place') {
        const partner = garden.placements.find((placed) => placed.id === seat.partner);
        const terrain = gardenTerrain(garden.features, garden.placements);
        const openings: { proposal: Move; score: number }[] = [];
        for (const trim of trimChoices(seat.tile, seat.stance === 'defend')) {
          for (let rotation = 0; rotation < 4; rotation += 1) {
            const footprint = tileFootprint(seat.tile, rotation, trim);
            const xs = footprint.map(({ x }) => x);
            const ys = footprint.map(({ y }) => y);
            for (let y = -Math.min(...ys); y < PARK_HEIGHT - Math.max(...ys); y += 1) {
              for (let x = -Math.min(...xs); x < PARK_WIDTH - Math.max(...xs); x += 1) {
                const report = gardenPlacement(seat.tile, rotation, x, y, terrain, trim);
                if (!report.valid) continue;
                const proposal = { action: 'place', x, y, trim, rotation };
                const score =
                  report.bonus +
                  0.5 * tileContact({ tile: seat.tile, rotation, x, y, trim }, partner) -
                  trim.length * GARDEN_TRIM_COST;
                openings.push({ proposal, score });
              }
            }
          }
        }
        if (!openings.length) move = { action: 'pass' };
        else if (random.int(1, 100) <= RANDOM_GARDEN) move = random.pick(openings).proposal;
        else {
          const best = Math.max(...openings.map(({ score }) => score));
          move = random.pick(openings.filter(({ score }) => score === best)).proposal;
        }
      } else if (garden.phase === 'share') {
        const { share } = garden;
        const half = Math.ceil(share.points / 2);
        move =
          share.proposer === id
            ? { action: 'share-offer', points: half }
            : { action: share.offer >= half ? 'share-accept' : 'share-even' };
      }
      return move ? { at: now, move: { type: 'garden', gardenTurn: garden.turn, move } } : null;
    },
  };
}

/** The Either Or reference for a cube stage counter; the adapter passes the one it has. */
export const createEitherReference =
  (createCube: (seed: number) => CubeReference) =>
  (seat: number, seed: number, { seats }: { seats: number }): Reference => {
    const id = seatId(seat);
    const random = randomSource(seed);
    const cube = createCube(seed * 5 + 1);
    const rectangles = createRectReference(seat, seed * 5 + 2);
    const duel = createRectReference(seat, seed * 5 + 3);
    const poker = createCardMemoryReference(seat, seed * 5 + 4);
    const garden = createGardenPlayer(id, seed * 5 + 5);
    let pendingCube: { at: Millis; value: number } | undefined;
    let lastCount: number | undefined;
    const rejected: number[] = [];
    return {
      plan(rawView: unknown, now: Millis): Plan | null {
        const view = rawView as EitherView;
        if (view.phase === 'cubes') {
          const wrong = lastCount !== undefined && view.help?.startsWith('오답');
          if (!pendingCube && (view.entry || wrong)) {
            if (wrong && lastCount !== undefined) rejected.push(lastCount);
            pendingCube = cube.plan(
              { board: view.cube?.board, input: { min: 1, max: 250 } },
              now,
              rejected,
            );
            lastCount = undefined;
          }
          if (!pendingCube) return null;
          if (pendingCube.at > now) return { at: pendingCube.at, move: null };
          if (!view.entry) return null;
          lastCount = pendingCube.value;
          pendingCube = undefined;
          return { at: now, move: { ...view.entry.action, value: lastCount } };
        }
        if (view.phase === 'rectangles' || view.phase === 'duel') {
          const joins = legal(view).filter(
            (button) => button.action.type === 'join' && button.action.team !== 'solo',
          );
          const table = joins.sort(
            (a, b) => Number.parseInt(b.detail ?? '') - Number.parseInt(a.detail ?? ''),
          )[0];
          if (table) return { at: now, move: table.action };
          const phase = view.entry?.action.type === 'say' ? 'guess' : 'race';
          return (view.phase === 'rectangles' ? rectangles : duel).plan({ ...view, phase }, now);
        }
        if (view.phase === 'garden') return garden.plan(view, now);
        if (view.phase === 'poker') return poker.plan(view, now);
        const choices = legal(view);
        if (!choices.length) return null;
        if (view.phase === 'captain') {
          const hits = (button: Button): number =>
            Number(/\d+/.exec(button.detail ?? '')?.[0] ?? 0);
          const [first] = choices.sort((a, b) => hits(b) - hits(a));
          return first ? { at: now, move: first.action } : null;
        }
        if (view.phase === 'token') {
          return { at: now, move: choices.find((button) => button.action.target === null)?.action };
        }
        if (view.phase !== 'vote') return null;
        const ballot = /선택 (\d+)(?:-(\d))?/.exec(view.title ?? '');
        if (!ballot) throw new Error(`a vote without a ballot number: ${view.title ?? ''}`);
        const place = (view.boards ?? [])
          .find((board) => board.label === '승점 현황')
          ?.cells.findIndex((cell) => cell.tone === 'mint');
        const last = (place ?? -1) >= seats - 1;
        const option = (choice: number): Button[] =>
          choices.filter((button) => button.action.choice === choice);
        // Choice 0 with a pledge offers one button per piece count; the last is every piece it may give.
        const reply = (choice: number): Move | undefined =>
          (choice === 0 ? option(0).at(-1) : option(1)[0])?.action;
        let pick: number;
        if (random.int(1, 100) <= RANDOM_VOTE) pick = random.int(0, 1);
        else if (ballot[1] === '1') pick = 1;
        else if (ballot[1] === '2')
          pick = random.int(1, 100) <= ((place ?? 0) < 2 ? 45 : 70) ? 0 : 1;
        else if (ballot[1] === '3' && ballot[2] === '1') {
          pick = view.help?.includes(`대표는 ${id}.`) ? 0 : 1;
        } else if (ballot[1] === '3' && ballot[2] === '2') pick = 1;
        else if (ballot[1] === '4') pick = 1;
        else if (ballot[1] === '5') pick = 0;
        else pick = last ? 0 : 1;
        return { at: now, move: reply(pick) };
      },
    };
  };
