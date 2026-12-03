import {
  challenge, fields, grid, memory, option, pick, range, text, tile, sum,
} from "./toolkit.mjs";

function secretCode(random) {
  const colors = ["황동", "자주", "청록"];
  const tones = ["amber", "violet", "mint"];
  const forms = ["◆", "●", "▲"];
  const deck = random.shuffle(range(12)).map((value, index) => ({
    id: String.fromCharCode(65 + index), color: value % 3, shape: Math.floor(value / 3) % 3, number: value + 1,
  }));
  const target = random.int(0, 2);
  const parity = random.int(0, 1);
  const select = deck.filter(card => card.color === target && card.number % 2 === parity);
  return challenge("두 단서를 모두 만족하는 카드를 고르세요.",
    pick(deck.map(card => option(card.id)), select.length, { embedded: true }), select.map(card => card.id), {
      notes: [`색은 ${colors[target]}, 번호는 ${parity ? "홀수" : "짝수"}입니다.`],
      grids: [grid(4, deck.map(card => tile(`${card.id} ${forms[card.shape]} ${card.number}`, tones[card.color], card.id)))],
    });
}

const baseSquare = [4, 9, 2, 3, 5, 7, 8, 1, 6];
const lines3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

function magicSquare(random, difficulty) {
  const offset = random.int(0, 12);
  const mirrored = random.int(0, 1);
  const factor = difficulty === "hard" ? 2 : 1;
  const board = range(9).map(index => {
    const row = Math.floor(index / 3), col = index % 3;
    return baseSquare[row * 3 + (mirrored ? 2 - col : col)] * factor + offset;
  });
  const target = sum(board.slice(0, 3));
  const holes = random.shuffle(range(9)).slice(0, difficulty === "easy" ? 3 : 4).sort((a, b) => a - b);
  const missing = holes.map(index => String(board[index]));
  const options = [...missing].sort((a, b) => Number(a) - Number(b)).map(value => option(value));
  return challenge("빈칸을 채워 모든 줄의 합을 맞추세요.",
    fields(holes.map((_, index) => [`빈칸 ${"ABCD"[index]}`, options])), missing, {
      notes: [`가로·세로·두 대각선의 합은 모두 ${target}입니다. 숫자 타일은 하나씩 사용하세요.`],
      grids: [grid(3, board.map((value, index) => holes.includes(index) ? tile("ABCD"[holes.indexOf(index)], "amber") : tile(value)))],
      judge(input) {
        const completed = [...board];
        holes.forEach((index, i) => { completed[index] = Number(input[i]); });
        const correct = new Set(input).size === input.length &&
          lines3.every(indices => sum(indices.map(index => completed[index])) === target);
        return { points: Number(correct), message: `가능한 배치 · ${missing.map((value, index) => `${"ABCD"[index]}=${value}`).join(", ")}.` };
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

function wordCompass(random) {
  const [word, ...clues] = random.pick(wordClues);
  return challenge("관계가 점점 가까워지는 단서로 단어를 찾으세요.", text(18), word, {
    memory: clues.slice(0, 2).map((clue, index) => memory(1550, [`단서 ${index + 1} · ${clue}`])),
    notes: [`단서 ${clues.map((clue, index) => `${index + 1}. ${clue}`).join("  ·  ")}`, `한글 ${word.length}글자`],
    explanation: `정답은 ‘${word}’입니다.`,
  });
}

const operators = ["+", "−", "×"];
const combine = (a, operator, b) => operator === "+" ? a + b : operator === "−" ? a - b : a * b;

function workbench(random, difficulty) {
  const base = difficulty === "easy" ? 5 : 9;
  const values = random.shuffle(range(base).map(index => index + 1)).slice(0, 3);
  const signA = random.pick(operators), signB = random.pick(operators);
  const target = combine(combine(values[0], signA, values[1]), signB, values[2]);
  const numbers = [...values].sort((a, b) => a - b).map(value => option(value));
  const signs = operators.map(sign => option(sign));
  return challenge(`수식의 결과가 ${target}이 되도록 작업대를 채우세요.`,
    fields([["첫 숫자", numbers], ["첫 연산", signs], ["두 번째 숫자", numbers], ["두 번째 연산", signs], ["세 번째 숫자", numbers]]),
    [String(values[0]), signA, String(values[1]), signB, String(values[2])], {
      notes: ["숫자 타일을 한 번씩 씁니다. 첫 연산을 끝내고 이어서 두 번째 연산을 합니다."],
      grids: [grid(5, ["□", "◇", "□", "◇", "□"].map(mark => tile(mark, "amber")))],
      judge(input) {
        const [a, op1, b, op2, c] = input;
        const correct = new Set([a, b, c]).size === 3 && combine(combine(Number(a), op1, Number(b)), op2, Number(c)) === target;
        return { points: Number(correct), message: `가능한 식 · (${values[0]} ${signA} ${values[1]}) ${signB} ${values[2]} = ${target}` };
      },
    });
}

function gradation(random, difficulty) {
  const high = difficulty === "easy" ? 13 : 23;
  const values = random.shuffle(range(high).map(index => index + 1)).slice(0, 5).sort((a, b) => a - b);
  const a = random.int(1, 2), b = random.int(a + 1, 4);
  const lo = values[a], hi = values[b];
  const options = range(high).map(index => option(index + 1));
  return challenge("작은 값부터 정렬한 통에서 A와 B를 찾으세요.",
    fields([["A", options], ["B", options]]), [String(lo), String(hi)], {
      notes: [`A와 B의 합은 ${lo + hi}, B에서 A를 뺀 값은 ${hi - lo}입니다.`],
      grids: [grid(5, values.map((value, index) =>
        tile(index === a ? "A" : index === b ? "B" : value, index === a || index === b ? "amber" : "blue")))],
    });
}

const vaultIcons = ["해 ☀", "달 ☾", "꽃 ✿", "별 ✦", "돌 ◆"];
function dialOrder(random, difficulty) {
  const size = difficulty === "easy" ? 4 : 5;
  const sequence = random.shuffle(vaultIcons.slice(0, size));
  const options = random.shuffle(sequence).map(icon => option(icon));
  const offset = size - 2;
  const notes = [
    `${sequence[0]}와 ${sequence[1]}는 붙어 있고, ${sequence[0]}가 먼저입니다.`,
    `${sequence[offset]}가 ${sequence[offset + 1]} 바로 앞입니다.`,
    `${sequence[size - 1]}는 맨 끝 다이얼입니다.`,
    ...(size === 5 ? [`${sequence[2]}는 ${sequence[1]} 바로 뒤입니다.`] : []),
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

const equations = range(9).flatMap(a => range(9).flatMap(b =>
  ["+", "-"].map(operator => {
    const result = operator === "+" ? a + b + 2 : a - b;
    return result >= 0 && result <= 9 ? `${a + 1}${operator}${b + 1}=${result}` : null;
  }).filter(Boolean)));

function equationCode(random) {
  const target = random.pick(equations);
  let candidates = equations;
  const notes = [];
  for (const guess of random.shuffle(equations.filter(guess => guess !== target))) {
    const hint = equationHint(guess, target);
    const filtered = candidates.filter(candidate => equationHint(guess, candidate) === hint);
    if (filtered.length < candidates.length) {
      notes.push(`${guess}   →   ${hint}`);
      candidates = filtered;
    }
    if (candidates.length === 1) break;
  }
  // Present an additional exact-position clue only if counts alone leave a tie.
  if (candidates.length > 1) notes.push(`첫 칸 숫자는 ${target[0]}, 마지막 칸 숫자는 ${target[4]}입니다.`);
  return challenge("신호를 읽어 숨은 다섯 칸 수식을 입력하세요.", text(14), target, {
    notes: ["각 식의 기호도 하나의 칸입니다. 숫자, +, -, =를 사용하세요.", ...notes],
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
  const size = 5;
  const start = 12;
  const steps = difficulty === "easy" ? 4 : 6;
  const trace = [start];
  const moves = [];
  for (let i = 0; i < steps; i += 1) {
    const from = trace.at(-1);
    const choices = nearby(from, size).filter(step => !trace.includes(step.index));
    if (!choices.length) break;
    const next = random.pick(choices);
    trace.push(next.index);
    moves.push(next.id);
  }
  const end = trace.at(-1), middle = trace[Math.floor(trace.length / 2)];
  const walls = random.shuffle(range(size * size).filter(cell => !trace.includes(cell))).slice(0, 7);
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

function lightPaths(random) {
  const size = 4;
  const templates = [
    [[0, 1, 2, 6, 10, 11], [4, 8, 9, 13, 14, 15]],
    [[0, 4, 8, 9, 10], [3, 2, 6, 7, 11, 15]],
    [[4, 0, 1, 5, 9, 10], [3, 7, 11, 15, 14, 13, 12]],
  ];
  const reflection = random.int(0, 1);
  const rotation = random.int(0, 3);
  const transform = index => {
    let row = Math.floor(index / size), column = index % size;
    if (reflection) column = size - 1 - column;
    for (let i = 0; i < rotation; i += 1) [row, column] = [column, size - 1 - row];
    return row * size + column;
  };
  const [pathA, pathB] = random.pick(templates).map(path => path.map(transform));
  const endpoints = new Map([[pathA[0], ["A 시작", "amber"]], [pathA.at(-1), ["A 끝", "amber"]],
    [pathB[0], ["B 시작", "mint"]], [pathB.at(-1), ["B 끝", "mint"]]]);
  const options = range(size * size).map(index => option(index));
  return challenge("A와 B 두 빛길을 겹치지 않게 연결하세요.",
    pick(options, size * size, { min: 4, ordered: true, embedded: true }), [...pathA, ...pathB].map(String), {
      notes: ["A 시작 → A 끝을 차례로 누른 뒤, B 시작 → B 끝을 차례로 누르세요. 상하좌우로만 이어집니다."],
      grids: [grid(size, range(size * size).map(index => {
        const [title, tone] = endpoints.get(index) || ["·", ""];
        return tile(title, tone, index);
      }))],
      judge(input) {
        const selected = input.map(Number);
        const split = selected.indexOf(pathA.at(-1));
        const a = selected.slice(0, split + 1), b = selected.slice(split + 1);
        const validPath = (path, model) => path[0] === model[0] && path.at(-1) === model.at(-1) &&
          path.slice(1).every((next, index) => nearby(path[index], size).some(cell => cell.index === next));
        const correct = split > 0 && validPath(a, pathA) && validPath(b, pathB);
        return { points: Number(correct), message: correct ? "두 빛길이 서로 겹치지 않고 연결됐어요." : "같은 글자의 시작과 끝을 상하좌우로 이어야 해요." };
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
