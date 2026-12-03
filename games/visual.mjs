import { memoryPoker } from "./poker.mjs";
import { loopFence } from "./fence.mjs";
import { challenge, difficultyValue, fields, grid, memory, number, option, pick, range, sameSet, sum, tile } from "./toolkit.mjs";

const symbolSet = ["◆", "●", "✦", "■", "▲", "◈", "◉", "◇", "✿", "✚", "♢", "❖"];

function rectangleSums(random, difficulty) {
  const size = difficultyValue(difficulty, [4, 5, 6]);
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

function coinTrace(random, difficulty) {
  const moves = difficultyValue(difficulty, [4, 6, 8]);
  const jars = ["해", "달", "별", "구름"].slice(0, difficulty === "easy" ? 3 : 4);
  const colors = ["흰", "검은"];
  const balances = jars.map(() => [1, 1]);
  const slides = [memory(2700, ["모든 저금통은 흰 동전과 검은 동전이 한 개씩 들어 있어요."])];
  for (let move = 0; move < moves; move += 1) {
    const jar = random.int(0, jars.length - 1);
    const amount = random.int(1, 5);
    const white = random.int(0, amount);
    const black = amount - white;
    balances[jar][0] += white;
    balances[jar][1] += black;
    slides.push(memory(1900, [], [grid(1, [tile(jars[jar] + " · 흰 동전 +" + white + " · 검은 동전 +" + black)])]));
  }
  const jar = random.int(0, jars.length - 1);
  const color = random.int(0, 1);
  const answer = balances[jar][color];
  return challenge(`'${jars[jar]}' 저금통에 ${colors[color]} 동전이 몇 개 있나요?`, number(0, 1 + moves * 5), answer, {
    memory: slides,
    notes: ["처음에는 두 색이 한 개씩 들어 있었어요."],
  });
}

const shapes = [
  [[0, 0], [0, 1], [1, 0]],
  [[0, 0], [1, 0], [2, 0], [2, 1]],
  [[0, 0], [0, 1], [1, 1], [1, 2]],
  [[0, 0], [0, 1], [0, 2], [1, 1]],
  [[0, 0], [1, 0], [1, 1]],
];

function pieceFit(random, difficulty) {
  const size = difficultyValue(difficulty, [5, 6, 7]);
  const pieces = random.shuffle(shapes).slice(0, difficultyValue(difficulty, [2, 3, 4]));
  function placement(piece, anchor) {
    const row = Math.floor(anchor / size), col = anchor % size;
    if (piece.some(([dr, dc]) => row + dr >= size || col + dc >= size)) return null;
    return piece.map(([dr, dc]) => (row + dr) * size + col + dc);
  }
  const positions = range(size * size);
  let anchors = [];
  let target = [];
  for (const piece of pieces) {
    const available = positions.filter(anchor => placement(piece, anchor)?.every(index => !target.includes(index)));
    if (!available.length) {
      anchors = [0, 3, 3 * size, 3 * size + 3].slice(0, pieces.length);
      target = pieces.flatMap((model, i) => placement(model, anchors[i]));
      break;
    }
    const anchor = random.pick(available);
    anchors.push(anchor);
    target.push(...placement(piece, anchor));
  }
  const labels = ["A", "B", "C", "D"];
  const options = positions.map(index => option(index, `${Math.floor(index / size) + 1}행 ${index % size + 1}열`));
  const shapeGrid = (piece, label) => grid(3, range(9).map(index =>
    tile(piece.some(([row, col]) => row * 3 + col === index) ? "■" : "·")), label);
  return challenge(`조각 ${pieces.length}개로 실루엣을 채우세요.`,
    fields(pieces.map((_, index) => [`조각 ${labels[index]}의 왼쪽 위`, options])), anchors.map(String), {
      notes: ["보이는 방향 그대로 놓습니다. 조각을 담는 직사각형의 왼쪽 위가 기준 칸입니다."],
      grids: [
        grid(size, positions.map(index => tile(target.includes(index) ? "■" : "·", target.includes(index) ? "amber" : "muted")), "목표 실루엣"),
        ...pieces.map((piece, index) => shapeGrid(piece, `조각 ${labels[index]}`)),
      ],
      judge(value) {
        const occupied = pieces.map((piece, index) => placement(piece, Number(value[index])));
        const correct = occupied.every(Boolean) && sameSet(occupied.flat(), target);
        const example = anchors.map((anchor, index) => `${labels[index]} ${options[anchor].label}`);
        return { points: Number(correct), message: correct ? "실루엣이 완성됐어요." : `배치 예시 · ${example.join(" / ")}` };
      },
    });
}

function spotDifference(random, difficulty) {
  const size = difficultyValue(difficulty, [4, 5, 6]);
  const board = range(size * size).map(() => random.pick(symbolSet));
  const changed = random.shuffle(range(board.length)).slice(0, difficultyValue(difficulty, [3, 5, 7]));
  const after = board.map((symbol, index) => changed.includes(index) ? random.pick(symbolSet.filter(value => value !== symbol)) : symbol);
  const solution = changed.map(String);
  return challenge(`달라진 칸 ${changed.length}개를 모두 고르세요.`, pick(board.map((_, index) => option(index)), changed.length, { min: 1, embedded: true }), solution, {
    memory: [memory(size * 1900, ["처음 그림을 기억하세요."], [grid(size, board.map(symbol => tile(symbol, "amber")))])],
    grids: [grid(size, after.map((symbol, index) => tile(symbol, "amber", index)))],
    judge(value) {
      const matches = value.filter(index => solution.includes(index)).length;
      return { points: matches / changed.length, message: `${changed.length}곳 중 ${matches}곳을 맞혔어요.` };
    },
  });
}

function mirrorTiles(random, difficulty) {
  const size = difficultyValue(difficulty, [4, 5, 6]);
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

export const visualGames = Object.freeze({
  "rect-sum": rectangleSums,
  "memory-hands": memoryPoker,
  "coin-trace": coinTrace,
  "piece-fit": pieceFit,
  "spot-diff": spotDifference,
  symmetric: mirrorTiles,
  "flag-memory": flagMemory,
  "loop-fence": loopFence,
});
