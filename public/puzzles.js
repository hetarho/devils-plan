export const ROUND_COUNT = 5;

const questions = [
  {
    prompt: "바닥에 직접 닿지 않은 큐브는 몇 개일까요?",
    hint: "각 기둥에서 맨 아래 큐브 한 개를 빼고 세어 보세요.",
    count: stack => Math.max(0, stack.length - 1),
    explain: answer => `기둥마다 첫 층을 빼고 더하면, 2층 이상에 있는 큐브는 ${answer}개입니다.`,
  },
  {
    prompt: "높이가 정확히 2층인 기둥은 몇 개일까요?",
    hint: "1층 기둥과 3층 기둥은 세지 않아요.",
    count: stack => Number(stack.length === 2),
    explain: answer => `바닥부터 위로 큐브가 딱 두 개 쌓인 기둥은 ${answer}개입니다.`,
  },
  {
    prompt: "맨 위가 민트색인 기둥은 몇 개일까요?",
    hint: "각 기둥에서 가장 높은 큐브의 색만 살펴보세요.",
    count: stack => Number(stack.at(-1) === "mint"),
    explain: answer => `중간이나 맨 아래에 가려진 큐브를 빼면, 꼭대기가 민트색인 기둥은 ${answer}개입니다.`,
  },
  {
    prompt: "보라색 큐브 바로 위에 있는 민트색 큐브는 몇 개일까요?",
    hint: "두 큐브가 같은 기둥에서 바로 위아래로 맞닿아야 해요.",
    count: stack => stack.filter((color, floor) => color === "mint" && stack[floor - 1] === "violet").length,
    explain: answer => `같은 기둥에서 바로 아래 칸이 보라색인 민트색 큐브를 합하면 ${answer}개입니다.`,
  },
  {
    prompt: "3층까지 쌓였고 맨 위가 보라색인 기둥은 몇 개일까요?",
    hint: "높이와 꼭대기 색, 두 조건을 모두 확인하세요.",
    count: stack => Number(stack.length === 3 && stack[2] === "violet"),
    explain: answer => `3층 큐브가 보라색인 기둥만 세면 ${answer}개입니다.`,
  },
];

const firstBoard = [
  [[], [], ["violet", "violet"], [], []],
  [[], ["violet", "violet", "violet"], ["violet", "mint", "violet"], ["violet", "violet"], []],
  [["violet"], ["violet", "violet"], ["violet", "violet", "mint"], ["violet"], []],
  [[], ["violet", "mint"], ["violet"], [], []],
  [[], [], [], [], []],
];

function randomFromSeed(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function randomBoard(random) {
  return Array.from({ length: 5 }, (_, x) => Array.from({ length: 5 }, (_, y) => {
    const edge = x === 0 || y === 0 || x === 4 || y === 4;
    if (random() < (edge ? 0.79 : 0.13)) return [];
    const height = 1 + Math.floor(random() * 3);
    return Array.from({ length: height }, () => random() < 0.34 ? "mint" : "violet");
  }));
}

export function createQuiz(seed, { demo = false } = {}) {
  const random = randomFromSeed(seed);
  return questions.map((question, index) => {
    let board;
    let answer;
    do {
      board = demo && index === 0 ? firstBoard : randomBoard(random);
      answer = board.flat().reduce((total, stack) => total + question.count(stack), 0);
    } while (answer < 2 || answer > 24);

    const lowest = Math.max(0, answer - 1 - Math.floor(random() * 3));
    return {
      board,
      prompt: question.prompt,
      hint: question.hint,
      options: Array.from({ length: 4 }, (_, step) => lowest + step),
      answer,
      explanation: question.explain(answer),
    };
  });
}

export function publicPuzzle({ board, prompt, hint, options }) {
  return { board, prompt, hint, options };
}
