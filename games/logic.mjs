import {
  challenge, difficultyValue, fields, grid, memory, option, pick, range, text, tile, sum,
} from "./toolkit.mjs";

function secretCode(random, difficulty) {
  const colors = ["황동", "자주", "청록", "파랑"];
  const tones = ["amber", "violet", "mint", "blue"];
  const forms = ["◆", "●", "▲", "■"];
  const deck = random.shuffle(range(difficultyValue(difficulty, [16, 26, 28]))).map((value, index) => ({
    id: index < 26 ? String.fromCharCode(65 + index) : "A" + String.fromCharCode(65 + index - 26), color: value % colors.length, shape: Math.floor(value / colors.length) % forms.length,
    number: value + 1,
  }));
  const ordered = [...deck].sort((a, b) => a.number - b.number);
  const answer = random.shuffle(ordered).slice(0, 4).sort((a, b) => a.number - b.number);
  const total = sum(answer.map(card => card.number));
  const span = answer[3].number - answer[0].number;
  const oddCount = answer.filter(card => card.number % 2).length;
  const colorCount = new Set(answer.map(card => card.color)).size;
  const shapeCount = new Set(answer.map(card => card.shape)).size;

  const clues = [
    [`네 번호의 합은 ${total}입니다.`, cards => sum(cards.map(card => card.number)) === total],
    [`가장 큰 번호와 가장 작은 번호의 차이는 ${span}입니다.`, cards => cards[3].number - cards[0].number === span],
    [`홀수는 ${oddCount}장입니다.`, cards => cards.filter(card => card.number % 2).length === oddCount],
    [`색깔은 총 ${colorCount}종류입니다.`, cards => new Set(cards.map(card => card.color)).size === colorCount],
    [`모양은 총 ${shapeCount}종류입니다.`, cards => new Set(cards.map(card => card.shape)).size === shapeCount],
  ];
  const positionClues = answer.flatMap(({ color, shape }, index) => [
    [`${index + 1}번째 카드의 색은 ${colors[color]}입니다.`, cards => cards[index].color === color],
    [`${index + 1}번째 카드의 모양은 ${forms[shape]}입니다.`, cards => cards[index].shape === shape],
  ]);
  const order = difficulty === "easy" ? [...positionClues, ...clues] : [...clues, ...random.shuffle(positionClues)];
  const notes = [
    "조건에 나오는 카드 순서는 번호가 작은 순서예요. 조건을 만족하는 네 장을 찾은 뒤 카드의 글자를 알파벳순으로 선택하세요.",
  ];
  let candidates = [];
  for (let a = 0; a < ordered.length - 3; a += 1) {
    for (let b = a + 1; b < ordered.length - 2; b += 1) {
      for (let c = b + 1; c < ordered.length - 1; c += 1) {
        for (let d = c + 1; d < ordered.length; d += 1) candidates.push([ordered[a], ordered[b], ordered[c], ordered[d]]);
      }
    }
  }
  for (const [message, matches] of order) {
    const narrowed = candidates.filter(matches);
    if (narrowed.length < candidates.length) notes.push(message);
    candidates = narrowed;
    if (candidates.length === 1) break;
  }

  for (const [index, card] of answer.entries()) {
    if (candidates.length === 1) break;
    const narrowed = candidates.filter(cards => cards[index].number === card.number);
    if (narrowed.length < candidates.length) notes.push(`${index + 1}번째 카드의 번호는 ${card.number}입니다.`);
    candidates = narrowed;
  }

  const code = answer.map(card => card.id).sort();
  const cells = deck.map(card => tile(`${card.id} ${forms[card.shape]} ${card.number}`, tones[card.color], card.id));
  const columns = 4;
  while (cells.length % columns) cells.push(tile("", "empty"));
  return challenge("모든 단서를 만족하는 카드 네 장으로 코드를 만드세요.",
    pick(deck.map(card => option(card.id)), 4, { ordered: true, embedded: true }), code, {
      notes,
      grids: [grid(columns, cells)],
    });
}

function magicSquare(random, difficulty) {
  const size = difficultyValue(difficulty, [3, 5, 7]);
  const offset = random.int(0, 12);
  const factor = difficulty === "hard" ? 2 : 1;
  const mirrored = random.int(0, 1);
  const board = Array(size * size).fill(0);
  let row = 0, col = Math.floor(size / 2);
  for (let value = 1; value <= board.length; value += 1) {
    board[row * size + col] = value * factor + offset;
    const nextRow = (row + size - 1) % size;
    const nextCol = (col + (mirrored ? size - 1 : 1)) % size;
    if (board[nextRow * size + nextCol]) row = (row + 1) % size;
    else [row, col] = [nextRow, nextCol];
  }
  const rows = range(size).map(row => range(size).map(col => row * size + col));
  const columns = range(size).map(col => range(size).map(row => row * size + col));
  const lines = [...rows, ...columns, range(size).map(i => i * (size + 1)), range(size).map(i => (i + 1) * (size - 1))];
  const target = sum(board.slice(0, size));
  const holes = random.shuffle(range(board.length)).slice(0, difficultyValue(difficulty, [4, 9, 15])).sort((a, b) => a - b);
  const missing = holes.map(index => String(board[index]));
  const options = [...missing].sort((a, b) => Number(a) - Number(b)).map(value => option(value));
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return challenge("빈칸을 채워 모든 줄의 합을 맞추세요.",
    fields(holes.map((_, index) => [`빈칸 ${letters[index]}`, options])), missing, {
      notes: [`가로·세로·두 대각선의 합은 모두 ${target}입니다. 숫자 타일은 하나씩 사용하세요.`],
      grids: [grid(size, board.map((value, index) => holes.includes(index) ? tile(letters[holes.indexOf(index)], "amber") : tile(value)))],
      judge(input) {
        const completed = [...board];
        holes.forEach((index, i) => { completed[index] = Number(input[i]); });
        const correct = new Set(input).size === input.length && lines.every(line => sum(line.map(index => completed[index])) === target);
        return { points: Number(correct), message: correct ? "모든 줄의 합이 맞아요." :
          `배치 예시 · ${missing.map((value, index) => letters[index] + "=" + value).join(", ")}` };
      },
    });
}

const wordClues = [
  ["우산", "손잡이", "접다", "비"],
  ["도서관", "조용하다", "반납", "대출"],
  ["기차", "표", "레일", "승강장"],
  ["달력", "숫자", "공휴일", "월별"],
  ["계단", "난간", "오르다", "층"],
  ["택배", "상자", "주소", "배송"],
  ["등대", "해안", "불빛", "항해"],
  ["도장", "잉크", "손잡이", "날인"],
  ["온도계", "수치", "발열", "도수"],
  ["액자", "벽", "테두리", "사진"],
  ["주전자", "손잡이", "끓이다", "주둥이"],
  ["모래시계", "입자", "뒤집다", "시간"],
  ["돋보기", "렌즈", "가까이", "확대"],
  ["연필", "나무", "심", "깎다"],
  ["악보", "기호", "음계", "오선"],
  ["책갈피", "얇다", "페이지", "읽던 곳"],
  ["풍선", "묶다", "공기", "부풀다"],
  ["거울", "빛", "표면", "반사"],
];

function wordCompass(random, difficulty) {
  const [word, ...clues] = random.pick(wordClues);
  return challenge("관계가 점점 가까워지는 단서로 단어를 찾으세요.", text(18), word, {
    memory: clues.slice(0, 2).map((clue, index) => memory(1550, [`단서 ${index + 1} · ${clue}`])),
    notes: [`단서 ${clues.slice(0, difficulty === "hard" ? 2 : 3).join(" · ")}`,
      ...(difficulty === "easy" ? [`한글 ${word.length}글자`] : [])],
    explanation: `정답은 ‘${word}’입니다.`,
  });
}

const operators = ["+", "−", "×"];
const combine = (a, operator, b) => operator === "+" ? a + b : operator === "−" ? a - b : a * b;

function workbench(random, difficulty) {
  const count = difficultyValue(difficulty, [3, 4, 5]);
  const numbers = random.shuffle(range(difficultyValue(difficulty, [9, 14, 19])).map(index => index + 1)).slice(0, count + 1);
  const values = numbers.slice(0, count);
  const signs = range(count - 1).map(() => random.pick(operators));
  const target = signs.reduce((total, sign, index) => combine(total, sign, values[index + 1]), values[0]);
  const choices = [...numbers].sort((a, b) => a - b).map(value => option(value));
  const operations = operators.map(sign => option(sign));
  const slots = values.flatMap((value, index) => index < signs.length ? [String(value), signs[index]] : [String(value)]);
  const inputs = slots.map((_, index) => index % 2 ? [`${(index + 1) / 2}번째 연산`, operations] :
    [`${index / 2 + 1}번째 숫자`, choices]);
  return challenge(`수식의 결과가 ${target}이 되도록 채우세요.`, fields(inputs), slots, {
    notes: [`서로 다른 숫자 ${count}개를 써서 왼쪽부터 차례로 계산하세요.`],
    grids: [grid(slots.length, slots.map((_, index) => tile(index % 2 ? "◇" : "□", "amber")))],
    judge(input) {
      const used = input.filter((_, index) => index % 2 === 0);
      const result = input.filter((_, index) => index % 2).reduce((total, op, index) => combine(total, op, Number(used[index + 1])), Number(used[0]));
      const correct = new Set(used).size === count && result === target;
      return { points: Number(correct), message: correct ? `결과 ${result}` : `가능한 식 · ${slots.join(" ")} = ${target}` };
    },
  });
}

function gradation(random, difficulty) {
  const high = difficultyValue(difficulty, [23, 32, 40]);
  const size = difficultyValue(difficulty, [5, 7, 8]);
  const count = difficultyValue(difficulty, [2, 3, 4]);
  const values = random.shuffle(range(high).map(index => index + 1)).slice(0, size).sort((a, b) => a - b);
  const hidden = random.shuffle(range(values.length)).slice(0, count).sort((a, b) => a - b);
  const letters = "ABCD";
  const clue = hidden.map(index => values[index]);
  const total = sum(clue);
  const relations = clue.slice(1).map((value, i) => `${letters[i + 1]} − ${letters[i]} = ${value - clue[i]}`);
  const options = range(high).map(index => option(index + 1));
  return challenge("작은 값부터 정렬한 통에서 빈칸의 수를 찾으세요.",
    fields(clue.map((_, index) => [letters[index], options])), clue.map(String), {
      notes: [`숨은 값의 합은 ${total}입니다.`, `이웃한 미공개 값의 차이 · ${relations.join(" · ")}`],
      grids: [grid(size, values.map((value, index) =>
        hidden.includes(index) ? tile(letters[hidden.indexOf(index)], "amber") : tile(value, "blue")))],
    });
}

const vaultIcons = ["해 ☀", "달 ☾", "꽃 ✿", "별 ✦", "돌 ◆", "구름 ☁", "잎 ♧", "불 ♨"];

function dialOrder(random, difficulty) {
  const size = difficultyValue(difficulty, [5, 6, 8]);
  const sequence = random.shuffle(vaultIcons).slice(0, size);
  const options = random.shuffle(sequence).map(icon => option(icon));
  const first = sequence[0], last = sequence.at(-1);
  const notes = [
    `${first}는 첫 다이얼이고 ${last}는 마지막입니다.`,
    ...sequence.slice(1, -1).map((icon, i) => {
      if (difficulty === "easy") return `${icon}는 ${sequence[i]} 바로 오른쪽입니다.`;
      const landmark = i < 2 ? first : sequence[i - 1];
      const distance = i < 2 ? i + 1 : 2;
      return `${icon}는 ${landmark}에서 오른쪽으로 ${distance}칸입니다.`;
    }),
  ];
  return challenge("힌트에 맞게 금고 다이얼을 왼쪽부터 맞추세요.",
    pick(options, size, { ordered: true }), sequence, {
      notes: random.shuffle(notes),
      explanation: `금고 배열 · ${sequence.join(" → ")}`,
    });
}

function equationHint(guess, target) {
  const counts = new Map();
  const unmatched = [];
  let placed = 0;
  [...target].forEach((token, index) => {
    if (token === guess[index]) placed += 1;
    else {
      counts.set(token, (counts.get(token) || 0) + 1);
      unmatched.push(guess[index]);
    }
  });
  let present = 0;
  for (const token of unmatched) {
    const count = counts.get(token) || 0;
    if (count) {
      present += 1;
      counts.set(token, count - 1);
    }
  }
  return `${placed}자리 일치 · 다른 위치 ${present}개`;
}

const equationLevels = {
  easy: { length: 5, numbers: 9, extras: 0, operators: ["+", "-"] },
  normal: { length: 7, numbers: 9, extras: 3, operators: ["+", "-", "*"] },
  hard: { length: 9, numbers: 16, extras: 5, operators: ["+", "-", "*"] },
};

function createEquations({ length, numbers, extras, operators }) {
  const expressions = new Set();
  for (const a of range(numbers).map(i => i + 1)) {
    for (const b of range(numbers).map(i => i + 1)) {
      for (const op of operators) {
        const symbol = op === "*" ? "×" : op === "-" ? "−" : op;
        const total = combine(a, symbol, b);
        const base = `${a}${op}${b}`;
        if (!extras) {
          if (total >= 0 && (base + "=" + total).length === length) expressions.add(base + "=" + total);
        } else {
          for (let c = 1; c <= extras; c += 1) {
            for (const second of ["+", "-"]) {
              const result = total + (second === "+" ? c : -c);
              const text = base + second + c + "=" + result;
              if (result >= 0 && text.length === length) expressions.add(text);
            }
          }
        }
      }
    }
  }
  return [...expressions];
}

const equations = Object.fromEntries(Object.entries(equationLevels).map(([level, settings]) => [level, createEquations(settings)]));

function equationCode(random, difficulty) {
  const pool = equations[difficulty];
  const target = random.pick(pool);
  let candidates = pool;
  const notes = [];
  for (const guess of random.shuffle(pool.filter(guess => guess !== target))) {
    const hint = equationHint(guess, target);
    const filtered = candidates.filter(candidate => equationHint(guess, candidate) === hint);
    if (filtered.length < candidates.length) {
      notes.push(`${guess}   →   ${hint}`);
      candidates = filtered;
    }
    if (candidates.length === 1) break;
  }
  for (const [index, token] of [...target].entries()) {
    if (candidates.length === 1) break;
    const filtered = candidates.filter(candidate => candidate[index] === token);
    if (filtered.length < candidates.length) notes.push(`${index + 1}번째 칸: ${token}`);
    candidates = filtered;
  }
  return challenge(`신호를 읽어 숨은 ${target.length}칸 수식을 입력하세요.`, text(14), target, {
    notes: [
      "기호도 한 칸입니다. 곱셈은 *로 입력하세요.",
      difficulty === "easy" ? "1~9 사이의 수 두 개를 더하거나 빼서 0 이상이 됩니다." :
        `앞의 두 수는 1~${equationLevels[difficulty].numbers}, 마지막 수는 1~${equationLevels[difficulty].extras}입니다. 세 번째 수를 더하거나 빼세요.`,
      ...notes,
    ],
  });
}

const directions = [
  ["U", "↑ 위", -1, 0], ["R", "→ 오른쪽", 0, 1],
  ["D", "↓ 아래", 1, 0], ["L", "← 왼쪽", 0, -1],
];

function nearby(index, size) {
  return directions.flatMap(([id, label, row, col]) => {
    const x = Math.floor(index / size) + row, y = index % size + col;
    return x >= 0 && x < size && y >= 0 && y < size ? [{ id, label, index: x * size + y }] : [];
  });
}

function cardProgram(random, difficulty) {
  const size = difficultyValue(difficulty, [5, 6, 7]);
  const start = Math.floor(size / 2) * (size + 1);
  const steps = difficultyValue(difficulty, [6, 8, 10]);
  const trace = [start];
  const moves = [];
  function extend() {
    if (moves.length === steps) return true;
    const choices = random.shuffle(nearby(trace.at(-1), size)).filter(next => !trace.includes(next.index));
    for (const next of choices) {
      trace.push(next.index);
      moves.push(next.id);
      if (extend()) return true;
      trace.pop();
      moves.pop();
    }
    return false;
  }
  extend();
  const end = trace.at(-1), middle = trace[Math.floor(trace.length / 2)];
  const walls = random.shuffle(range(size * size).filter(cell => !trace.includes(cell))).slice(0, difficultyValue(difficulty, [7, 10, 14]));
  const options = directions.map(([id, label]) => option(id, label));
  const cardPool = random.shuffle(moves).map(id => options.find(card => card.value === id).label);
  return challenge("이동 카드를 예약해 경유지를 지나 목적지에 도착하세요.",
    fields(moves.map((_, index) => [`${index + 1}번째 이동`, options])), moves, {
      notes: [`사용할 카드 · ${cardPool.join(" / ")}`, "출발점에서 카드 한 장씩 이동합니다. 막힌 칸과 판 밖은 지나갈 수 없습니다."],
      grids: [grid(size, range(size * size).map(cell => cell === start ? tile("출발", "mint") :
        cell === end ? tile("도착", "amber") : cell === middle ? tile("경유", "violet") : walls.includes(cell) ? tile("■", "wall") : tile("·")))],
      judge(input) {
        let location = start;
        let visited = location === middle;
        const held = [...moves].sort().join("") === [...input].sort().join("");
        for (const id of input) {
          location = nearby(location, size).find(move => move.id === id)?.index;
          if (location === undefined || walls.includes(location)) break;
          visited ||= location === middle;
        }
        const correct = held && location === end && visited;
        return { points: Number(correct), message: `경유지를 지나는 예 · ${moves.map(id => options.find(option => option.value === id).label).join(" / ")}.` };
      },
    });
}

function lightPaths(random, difficulty) {
  const size = difficultyValue(difficulty, [4, 5, 6]);
  const count = difficultyValue(difficulty, [2, 3, 4]);
  const reflection = random.int(0, 1);
  const rotation = random.int(0, 3);
  const transform = index => {
    let row = Math.floor(index / size), column = index % size;
    if (reflection) column = size - 1 - column;
    for (let i = 0; i < rotation; i += 1) [row, column] = [column, size - 1 - row];
    return row * size + column;
  };
  const route = range(size).flatMap(row => range(size).map(col =>
    transform(row * size + (row % 2 ? size - 1 - col : col))));
  const paths = [];
  for (let i = 0; i < count - 1; i += 1) {
    const length = Math.floor(route.length / (count - i)) + random.int(-2, 2);
    paths.push(route.splice(0, length));
  }
  paths.push(route);
  const tones = ["amber", "mint", "violet", "blue"];
  const endpoints = new Map(paths.flatMap((path, index) => {
    const color = String.fromCharCode(65 + index);
    return [[path[0], [color + " 시작", tones[index]]], [path.at(-1), [color + " 끝", tones[index]]]];
  }));
  const requireFullBoard = difficulty !== "easy";
  const input = pick(range(size * size).map(index => option(index)), size * size, {
    min: requireFullBoard ? size * size : count * 2, ordered: true, embedded: true,
  });
  return challenge(`빛길 ${count}개를 겹치지 않게 연결하세요.`, input, paths.flat().map(String), {
    notes: ["A부터 알파벳 순서대로 각 색의 시작 칸에서 끝 칸까지 상하좌우로 이으세요.",
      ...(requireFullBoard ? ["판의 모든 칸을 한 번씩 사용하세요."] : [])],
    grids: [grid(size, range(size * size).map(index => {
      const [title, tone] = endpoints.get(index) || ["·", ""];
      return tile(title, tone, index);
    }))],
    judge(value) {
      const selected = value.map(Number);
      let first = 0;
      const pathsConnect = paths.every(model => {
        const last = selected.indexOf(model.at(-1));
        if (last <= first || selected[first] !== model[0]) return false;
        const path = selected.slice(first, last + 1);
        first = last + 1;
        return path.slice(1).every((next, index) => nearby(path[index], size).some(cell => cell.index === next));
      });
      const correct = pathsConnect && first === selected.length && (!requireFullBoard || first === size * size);
      return { points: Number(correct), message: correct ? "빛길이 서로 겹치지 않고 연결됐어요." : "색마다 시작과 끝을 상하좌우로 연결해 보세요." };
    },
  });
}

export const logicGames = Object.freeze({
  "secret-code": secretCode,
  magic: magicSquare,
  "word-compass": wordCompass,
  "equation-tower": workbench,
  gradation,
  vault: dialOrder,
  "equation-code": equationCode,
  "card-program": cardProgram,
  "color-path": lightPaths,
});
