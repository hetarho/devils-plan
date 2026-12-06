// Reference players for the two logic games, Loop Fence and Equation Tower (GAMES-20). Each one decides only from
// rules.view(game, id, now) of its own seat, acts only through the moves that view offers and shares no code with
// the bots in games/matches. Times and units below were fixed before the first baseline run.
//
// Loop Fence: an independent solver over the shown number clues. It propagates edge counts around each clue and
// vertex degree 0 or 2, rejects a closed partial cycle that is not the whole answer, and branches on the edge with
// the most clue pressure when propagation stalls. Processing unit: one decided edge takes 2.2 s, one branch guess
// 14 s, each drawn segment 0.7 s; the thinking total is scaled by a seeded effort of 85–115%. It buzzes after the
// last segment.
//
// Equation Tower: from the public shared tower and the shown target it lists block transfers and flips up to two
// moves deep in a seeded random order and checks every distinct tower of the target height it reaches. Processing
// unit: 0.3 s per new layout considered and 1.4 s per expression evaluated, scaled by a seeded 85–115%. It bids the
// first route it finds when that beats the standing bid, declares that route's length and builds it at 2.3 s per
// move. The seeded search order makes the declared route a random one among the shortest routes it reaches.
import { randomSource } from "../toolkit.mjs";

// Loop Fence

function readFence(view) {
  const { columns, cells } = view.boards[0];
  const edges = [];
  const at = new Map();
  const byPoint = new Map();
  for (const [index, cell] of cells.entries()) {
    if (cell.action?.type !== "edge") continue;
    const id = edges.length;
    const move = cell.action;
    at.set(index, id);
    edges.push(move);
    for (const point of [move.from, move.to]) {
      if (!byPoint.has(point)) byPoint.set(point, []);
      byPoint.get(point).push(id);
    }
  }
  const constraints = cells.flatMap((cell, index) => Number.isInteger(cell.text) ? [{
    target: cell.text,
    ids: [index - columns, index + columns, index - 1, index + 1].map(side => at.get(side)),
  }] : []);
  return { edges, byPoint, constraints };
}

function solveFence(view) {
  const { edges, byPoint, constraints } = readFence(view);
  const vertexEdges = [...byPoint.values()];
  let assignments = 0;
  let guesses = 0;

  function set(values, index, value) {
    if (values[index] >= 0) return values[index] === value;
    values[index] = value;
    assignments += 1;
    return true;
  }
  function summarize(values, ids) {
    let included = 0;
    const free = [];
    for (const id of ids) {
      if (values[id] === 1) included += 1;
      if (values[id] < 0) free.push(id);
    }
    return { included, free };
  }

  // No legal loop can contain a cycle and also reach another occupied edge.
  function finishedCycle(values) {
    const seen = new Set();
    let hasCycle = false;
    let components = 0;
    for (const [index, edge] of edges.entries()) {
      if (values[index] !== 1 || seen.has(index)) continue;
      components += 1;
      let cyclic = true;
      const open = [index];
      while (open.length) {
        const id = open.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        for (const point of [edges[id].from, edges[id].to]) {
          const neighbors = byPoint.get(point).filter(next => values[next] === 1);
          if (neighbors.length !== 2) cyclic = false;
          for (const next of neighbors) if (!seen.has(next)) open.push(next);
        }
      }
      if (cyclic) hasCycle = true;
    }
    if (!hasCycle) return null;
    return components === 1 && constraints.every(({ids,target}) => summarize(values,ids).included === target);
  }

  function search(input) {
    const values = input.slice();
    let start;
    do {
      start = assignments;
      for (const { ids, target } of constraints) {
        const { included, free } = summarize(values, ids);
        if (included > target || included + free.length < target) return null;
        if (included === target) for (const id of free) set(values, id, 0);
        else if (included + free.length === target) for (const id of free) set(values, id, 1);
      }
      for (const ids of vertexEdges) {
        const { included, free } = summarize(values, ids);
        if (included > 2 || (included === 1 && !free.length)) return null;
        if (included === 2 || (included === 0 && free.length === 1)) {
          for (const id of free) set(values, id, 0);
        } else if (included === 1 && free.length === 1) set(values, free[0], 1);
      }
    } while (assignments !== start);

    const closed = finishedCycle(values);
    if (closed !== null) return closed ? values : null;

    const opportunity = new Map();
    for (const {ids,target} of constraints) {
      const {included,free} = summarize(values,ids);
      for (const id of free) {
        const row = opportunity.get(id) ?? { pressure:0, fraction:0 };
        row.pressure += 1 / free.length;
        row.fraction += (target - included) / free.length / free.length;
        opportunity.set(id,row);
      }
    }
    for (const ids of vertexEdges) {
      const {included,free}=summarize(values,ids);
      if (included !== 1) continue;
      for (const id of free) {
        const row = opportunity.get(id) ?? {pressure:0,fraction:0};
        row.pressure += 1 / free.length;
        row.fraction += 1 / free.length / free.length;
        opportunity.set(id,row);
      }
    }
    const [best, row] = [...opportunity.entries()].sort(([,a],[,b])=>b.pressure-a.pressure)[0] ??
      [values.indexOf(-1), {pressure: 1,fraction:0}];
    if (best < 0) return null;
    for (const value of row.fraction >= .45 * row.pressure ? [1,0] : [0,1]) {
      guesses += 1;
      const branch = values.slice();
      set(branch,best,value);
      const result = search(branch);
      if (result) return result;
    }
    return null;
  }

  const result = search(edges.map(() => -1));
  if (!result) throw new Error("no public-clue solution");
  return { moves: edges.filter((_,index)=>result[index] === 1), assignments, guesses };
}


// toolkit's randomSource is a linear congruential generator: adjacent seeds (the harness gives seed * 7 + 1, + 2, …)
// draw nearly the same first number, and the fence effort is a seat's first draw. The seed is scrambled first (the
// MurmurHash3 finaliser) so the seats' efforts are independent.
function scrambled(seed) {
  let value = seed >>> 0;
  value = Math.imul(value ^ value >>> 16, 0x85ebca6b);
  value = Math.imul(value ^ value >>> 13, 0xc2b2ae35);
  return (value ^ value >>> 16) >>> 0;
}

export function createFenceReference(id, seed) {
  const random = randomSource(scrambled(seed));
  let schedule;
  return {
    plan(view, now) {
      if (view.phase !== "draw" || !view.groups.length) return null;
      if (!schedule) {
        const { moves, assignments, guesses } = solveFence(view);
        const thinking = (2200 * assignments + 14000 * guesses) * random.int(85, 115) / 100;
        schedule = [...moves,{ type: "buzz" }].map((move,index)=>({ move, at: now + thinking + 700 * (index + 1) }));
      }
      const step = schedule[0];
      if (step?.at <= now) schedule.shift();
      return step;
    }
  };
}

// Equation Tower

function towersIn({ columns, cells }) {
  return Array.from({ length: columns }, (_, index) => cells.slice(0, -columns)
    .filter((cell, position) => position % columns === index && cell.text !== undefined).map(cell => String(cell.text)));
}

// Multiplication binds more tightly than the addition/subtraction blocks.
function totalOf(tokens) {
  if (!tokens.length || !/^\d+$/.test(tokens[0])) return null;
  let term = Number(tokens[0]);
  let total = 0;
  for (const token of tokens.slice(1)) {
    const operand = Number(token.slice(1));
    if (token.startsWith("×")) term *= operand;
    else if (token.startsWith("+") || token.startsWith("−")) {
      total += term;
      term = token.startsWith("+") ? operand : -operand;
    } else return null;
  }
  return total + term;
}

function transfers(towers) {
  return towers.flatMap((source, from) => source.flatMap((_, depth) => towers.flatMap((_, to) => {
    const count = depth + 1;
    return [
      ...(from !== to ? [{ type: "stack", from, to, count, flip: false }] : []),
      ...(count >= 2 ? [{ type: "stack", from, to, count, flip: true }] : []),
    ];
  })));
}

function moveBlocks(towers, {from,to,count,flip}) {
  const next = towers.map(row => row.slice());
  const held = next[from].splice(0, count);
  if (flip) held.reverse();
  next[to].unshift(...held);
  return next;
}

export function solveTower(towers, target, floors, random) {
  const layoutKey = rows => rows.map(row => row.join(",")).join("|");
  const seen = new Set([layoutKey(towers)]);
  const examined = new Set();
  let checked = 0;
  let frontier = [{ towers, path: [] }];
  for (let depth = 1; depth <= 2; depth += 1) {
    const next = [];
    for (const state of frontier) {
      for (const move of random.shuffle(transfers(state.towers))) {
        const result = moveBlocks(state.towers, move);
        const signature = layoutKey(result);
        if (seen.has(signature)) continue;
        seen.add(signature);
        checked += 1;
        const path = [...state.path, move];
        for (const tower of [result[move.to], result[move.from]]) {
          if (tower.length !== floors) continue;
          const expression = tower.join(",");
          if (examined.has(expression)) continue;
          examined.add(expression);
          if (totalOf(tower) === target) return { path, checked, evaluated: examined.size };
        }
        if (depth === 1) next.push({ towers: result, path });
      }
    }
    frontier = next;
  }
  return { path: [], checked, evaluated: examined.size };
}

const controls = (view, type) => view.groups.flatMap(group => group.controls).find(control => control.action?.type === type && !control.disabled);

export function createTowerReference(id, seed) {
  const random = randomSource(seed);
  let round = -1;
  let route;
  let foundAt;
  let buildStart;
  const candidateMs = 300;
  const arithmeticMs = 1400;
  return {
    plan(view, now) {
      const target = view.help.match(/^목표 (-?\d+) · (\d+)층/);
      if (!target) return null;
      if (round !== view.round) {
        round = view.round;
        const { path, checked, evaluated } = solveTower(towersIn(view.boards[0]), Number(target[1]), Number(target[2]), random);
        route = path;
        foundAt = now + (checked * candidateMs + evaluated * arithmeticMs) * random.int(85, 115) / 100;
        buildStart = undefined;
      }
      if (view.phase === "bid") {
        const last = Number(view.help.match(/현재 (\d+)회 선언/)?.[1] ?? Infinity);
        const canBetter = route.length && route.length < last && foundAt < view.dueAt - 1000;
        const button = controls(view, canBetter ? "buzz" : "skip");
        return button ? { at: canBetter ? Math.max(now, foundAt) : Math.min(view.dueAt - 500, Math.max(now, foundAt)), move: button.action } : null;
      }
      if (view.phase === "declare" && view.entry) return { at: now+0, move: {type:"limit",limit:route.length} };
      if (view.phase === "build" && controls(view, "pass")) {
        const count = Number(view.groups.find(group => group.label.endsWith("회 이동"))?.label.split(" ")[0]);
        buildStart ??= now;
        const move = route[count];
        return move ? { at: Math.max(now, buildStart + 2300 * (count + 1)), move } : null;
      }
      return null;
    },
  };
}
