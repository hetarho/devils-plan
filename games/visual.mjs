import { challenge, fields, grid, memory, number, option, pick, range, sameSet, sum, tile } from "./toolkit.mjs";

const symbolSet = ["◆", "●", "✦", "■", "▲", "◈", "◉", "◇", "✿", "✚", "♢", "❖"];
const sizeFor = (difficulty, sizes) => sizes[difficulty === "easy" ? 0 : difficulty === "hard" ? 2 : 1];

function rectangleSums(random, difficulty) {
  const size = sizeFor(difficulty, [4, 5, 6]);
  const board = range(size * size).map(() => random.int(1, 6));
  const values = [];
  for (let top = 0; top < size; top += 1) {
    for (let left = 0; left < size; left += 1) {
      for (let bottom = top; bottom < size; bottom += 1) {
        for (let right = left; right < size; right += 1) {
          let total = 0;
          for (let row = top; row <= bottom; row += 1) {
            for (let col = left; col <= right; col += 1) total += board[row * size + col];
          }
          values.push(total);
        }
      }
    }
  }
  const target = random.pick(values.filter(total => total >= 6 && total <= 25));
  return challenge(`합이 ${target}인 직사각형은 몇 개일까요?`, number(), values.filter(value => value === target).length, {
    notes: ["숫자가 연속해서 들어간 가로·세로 직사각형을 각각 한 번씩 세세요. 1칸도 포함됩니다."],
    grids: [grid(size, board.map(value => tile(value)))],
  });
}

function matchingHands(random, difficulty) {
  const size = sizeFor(difficulty, [6, 9, 12]);
  const values = random.shuffle(range(size).map(index => index + 1));
  const totals = new Map();
  values.forEach((a, i) => values.slice(i + 1).forEach((b, j) => {
    const entries = totals.get(a + b) || [];
    entries.push([String(i + 1), String(i + j + 2)]);
    totals.set(a + b, entries);
  }));
  const [target, [solution]] = random.pick([...totals].filter(([, entries]) => entries.length === 1));
  const ids = values.map((_, index) => String(index + 1));
  return challenge(`숫자 합이 ${target}인 카드 두 장을 고르세요.`, pick(ids.map(id => option(id)), 2, { embedded: true }), solution, {
    memory: [memory(size * 1100, [`목표 합 ${target} · 카드 위치를 기억하세요.`],
      [grid(3, values.map((value, index) => tile(`${index + 1} · ${value}`, index % 2 ? "violet" : "amber")))])],
    grids: [grid(3, ids.map(id => tile(id, "", id)), "카드 뒷면")],
    explanation: `${solution.join("번과 ")}번 카드의 합이 ${target}입니다.`,
  });
}

function coinTrace(random, difficulty) {
  const count = sizeFor(difficulty, [3, 4, 5]);
  const jars = ["해", "달", "별"];
  const balances = jars.map(() => random.int(3, 7));
  const slides = [memory(3400, [balances.map((value, index) => `${jars[index]} ${value}개`).join("  ·  ")])];
  const movements = range(count).map(() => {
    const from = random.pick(range(3).filter(index => balances[index] > 0));
    const to = random.pick(range(3).filter(index => index !== from));
    const amount = random.int(1, Math.min(3, balances[from]));
    balances[from] -= amount;
    balances[to] += amount;
    return memory(1800, [`${jars[from]} → ${jars[to]} · 동전 ${amount}개`]);
  });
  const jar = random.int(0, 2);
  return challenge(`'${jars[jar]}' 저금통에 동전이 몇 개 남았나요?`, number(0, 30), balances[jar], {
    memory: [...slides, ...movements],
    notes: ["처음에 보였던 수에 이동한 동전을 더하거나 빼세요."],
  });
}

const shapes = [
  [[0, 0], [0, 1], [1, 0]],
  [[0, 0], [1, 0], [2, 0], [2, 1]],
  [[0, 0], [0, 1], [1, 1], [1, 2]],
  [[0, 0], [0, 1], [0, 2], [1, 1]],
  [[0, 0], [1, 0], [1, 1]],
];

function pieceFit(random) {
  const size = 5;
  const pieces = random.shuffle(shapes).slice(0, 2);
  function placement(piece, anchor) {
    const row = Math.floor(anchor / size), col = anchor % size;
    if (piece.some(([dr, dc]) => row + dr >= size || col + dc >= size)) return null;
    return piece.map(([dr, dc]) => (row + dr) * size + col + dc);
  }
  const first = random.pick(range(size * size).filter(anchor => placement(pieces[0], anchor)));
  const a = placement(pieces[0], first);
  const second = random.pick(range(size * size).filter(anchor => placement(pieces[1], anchor)?.every(index => !a.includes(index))));
  const target = [...a, ...placement(pieces[1], second)];
  const options = range(size * size).map(index => option(index, `${Math.floor(index / size) + 1}행 ${index % size + 1}열`));
  const shapeGrid = (piece, label) => grid(3, range(9).map(index =>
    tile(piece.some(([row, col]) => row * 3 + col === index) ? "■" : "·")), label);
  return challenge("두 조각으로 실루엣을 채우세요.", fields([["조각 A의 왼쪽 위", options], ["조각 B의 왼쪽 위", options]]),
    [String(first), String(second)], {
      notes: ["보이는 방향 그대로 놓습니다. 조각을 담는 직사각형의 왼쪽 위가 기준 칸입니다."],
      grids: [
        grid(size, range(size * size).map(index => tile(target.includes(index) ? index + 1 : "·", target.includes(index) ? "amber" : "muted")), "목표 실루엣"),
        shapeGrid(pieces[0], "조각 A"), shapeGrid(pieces[1], "조각 B"),
      ],
      judge(value) {
        const occupied = pieces.map((piece, index) => placement(piece, Number(value[index])));
        const correct = occupied.every(Boolean) && sameSet(occupied.flat(), target);
        return { points: Number(correct), message: `배치 예시 · A ${options[first].label}, B ${options[second].label}.` };
      },
    });
}

function spotDifference(random, difficulty) {
  const size = sizeFor(difficulty, [3, 4, 5]);
  const board = range(size * size).map(() => random.pick(symbolSet));
  const changed = random.shuffle(range(board.length)).slice(0, size - 1);
  const after = board.map((symbol, index) => changed.includes(index) ? random.pick(symbolSet.filter(value => value !== symbol)) : symbol);
  const solution = changed.map(String);
  return challenge(`달라진 칸 ${changed.length}개를 모두 고르세요.`, pick(board.map((_, index) => option(index)), changed.length, { embedded: true }), solution, {
    memory: [memory(size * 1900, ["처음 그림을 기억하세요."], [grid(size, board.map(symbol => tile(symbol, "amber")))])],
    grids: [grid(size, after.map((symbol, index) => tile(symbol, "amber", index)))],
    explanation: `바뀐 칸은 ${[...changed].sort((a, b) => a - b).map(index => index + 1).join(", ")}번입니다.`,
  });
}

function mirrorTiles(random, difficulty) {
  const size = sizeFor(difficulty, [3, 4, 5]);
  const width = 2 * size + 1;
  const source = random.shuffle(range(size * size)).slice(0, 2 * size + 1);
  const missing = random.shuffle(source).slice(0, size);
  const choices = [];
  const cells = range(size * width).map(index => {
    const row = Math.floor(index / width), col = index % width;
    if (col === size) return tile("│", "muted");
    const position = row * size + (col < size ? col : width - col - 1);
    if (col < size || (source.includes(position) && !missing.includes(position))) {
      return tile(source.includes(position) ? "■" : "·", source.includes(position) ? "amber" : "muted");
    }
    choices.push(option(position));
    return tile("·", "", position);
  });
  return challenge("대칭이 되려면 오른쪽의 어느 칸을 더 채워야 할까요?",
    pick(choices, missing.length, { embedded: true }), missing.map(String), {
      notes: [`가운데 선을 기준으로 왼쪽의 모양을 반사하세요. 빈칸 ${missing.length}개를 채우면 됩니다.`],
      grids: [grid(width, cells, "대칭판")],
      explanation: "왼쪽에서 선까지의 거리가 같은 위치를 오른쪽에 채웁니다.",
    });
}

const flagGroups = [
  "at pl mc id lv", "nl lu fr ru sk si hr rs py", "de be ro md ad",
  "it ie ci gn ml ng mx sn cm", "gh bo lt bj mm et",
  "cl cz ph cu pr pa do", "no is fi se dk fo", "gb au nz fj ws us my lr",
  "uy ar sv hn ni gt cr gr", "co ec ve am bg hu ir in ne",
  "bd jp kr vn cn ch tn tr al br za es pt", "bh qa ae kw om jo ps so",
].map(group => group.split(" "));
const flagLevels = {
  easy: { seen: 6, choices: 12, picks: 3, duration: 1700, repeats: 2, columns: 4 },
  normal: { seen: 10, choices: 25, picks: 5, duration: 1000, repeats: 3, columns: 5 },
  hard: { seen: 12, choices: 30, picks: 6, duration: 1000, repeats: 2, columns: 5 },
};

function flagCell(code, action) {
  return { ...tile("", "flag", action), image: "/assets/flags/" + code + ".png" };
}

function flagMemory(random, difficulty) {
  const { seen, choices, picks, duration, repeats, columns } = flagLevels[difficulty];
  const groups = random.shuffle(flagGroups);
  const candidates = groups.slice(0, 5).flat();
  const focused = candidates.length >= seen + choices - picks ? candidates : groups.slice(0, 7).flat();
  const pool = random.shuffle(difficulty === "hard" ? focused : groups.flat());
  const sequence = pool.slice(0, seen);
  const solution = random.shuffle(sequence).slice(0, picks);
  const options = random.shuffle([...solution, ...pool.slice(seen, seen + choices - picks)]);
  const slides = sequence.map(code => memory(duration, [], [grid(1, [flagCell(code)])]));
  const puzzle = challenge(
    "앞에서 본 국기 " + picks + "개를 찾으세요.",
    pick(options.map(code => option(code, "")), picks, { min: 1, embedded: true }),
    solution,
    {
      memory: [...range(repeats).flatMap(() => slides), memory(5000, [])],
      grids: [grid(columns, options.map(code => flagCell(code, code)))],
      judge(value) {
        const hits = value.filter(code => solution.includes(code)).length;
        return { points: hits / picks, message: picks + "개 중 " + hits + "개를 맞혔어요." };
      },
    },
  );
  puzzle.view.answerWindow = 60000;
  return puzzle;
}

function loopFence(random, difficulty) {
  const dimension = sizeFor(difficulty, [4, 4, 5]);
  const right = random.int(2, dimension - 1);
  const bottom = random.int(2, dimension - 1);
  const top = random.int(0, bottom - 2);
  const left = random.int(0, right - 2);
  const width = 2 * dimension - 1;
  const corners = [top * dimension + left, top * dimension + right, bottom * dimension + left, bottom * dimension + right];
  const edgeCount = 2 * (right - left + bottom - top);
  const edges = new Map();
  const solution = [];
  const cells = range(width * width).map(index => {
    const r = Math.floor(index / width), c = index % width;
    const row = Math.floor(r / 2), col = Math.floor(c / 2);
    const vertex = row * dimension + col;
    if (r % 2 === 0 && c % 2 === 0) return tile(corners.includes(vertex) ? "◆" : "·", corners.includes(vertex) ? "amber" : "muted");
    if (r % 2 && c % 2) return tile("", "empty");
    const horizontal = r % 2 === 0;
    const id = String(index);
    edges.set(id, [vertex, vertex + (horizontal ? 1 : dimension)]);
    if (horizontal ? (row === top || row === bottom) && left <= col && col < right :
      (col === left || col === right) && top <= row && row < bottom) solution.push(id);
    return tile(horizontal ? "━" : "┃", "track", id);
  });
  return challenge("표시된 네 점을 모두 지나는 고리를 완성하세요.",
    pick([...edges.keys()].map(id => option(id)), edgeCount, { embedded: true }), solution, {
      notes: [`선분 ${edgeCount}개로 끊김이나 갈림이 없는 고리 하나를 만드세요.`],
      grids: [grid(width, cells, "고리 게임판")],
      judge(value) {
        const neighbors = new Map();
        for (const id of value) {
          const [a, b] = edges.get(id);
          neighbors.set(a, [...(neighbors.get(a) || []), b]);
          neighbors.set(b, [...(neighbors.get(b) || []), a]);
        }
        const seen = new Set();
        const queued = [corners[0]];
        while (queued.length) {
          const node = queued.pop();
          if (seen.has(node)) continue;
          seen.add(node);
          queued.push(...(neighbors.get(node) || []));
        }
        const correct = value.length === edgeCount && corners.every(corner => neighbors.has(corner)) &&
          seen.size === neighbors.size && [...neighbors.values()].every(next => next.length === 2);
        return { points: Number(correct), message: correct ?
          "한 고리로 연결했고 지정된 네 점을 모두 지났어요." : "네 점을 지나는 고리 하나인지, 갈라지거나 끊긴 선이 없는지 확인해 보세요." };
      },
    });
}

export const visualGames = Object.freeze({
  "rect-sum": rectangleSums,
  "memory-hands": matchingHands,
  "coin-trace": coinTrace,
  "piece-fit": pieceFit,
  "spot-diff": spotDifference,
  symmetric: mirrorTiles,
  "flag-memory": flagMemory,
  "loop-fence": loopFence,
});
