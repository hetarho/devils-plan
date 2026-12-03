import { challenge, grid, memory, option, pick, range, tile } from "./toolkit.mjs";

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

export function flagMemory(random, difficulty, history = []) {
  const { seen, choices, picks, duration, repeats, columns } = flagLevels[difficulty];
  const groups = random.shuffle(flagGroups);
  const candidates = groups.slice(0, 5).flat();
  const focused = candidates.length >= choices ? candidates : groups.slice(0, 7).flat();
  const pool = random.shuffle(difficulty === "hard" ? focused : groups.flat());
  const recent = new Set(history.flat());
  const sequence = [...pool.filter(code => !recent.has(code)), ...pool.filter(code => recent.has(code))].slice(0, seen);
  history.push(sequence);
  if (history.length > 4) history.shift();
  // Every flag from the sequence is on the answer board. A player marks up to `picks` of them.
  const solution = sequence;
  const observed = new Set(sequence);
  const options = random.shuffle([...sequence, ...pool.filter(code => !observed.has(code)).slice(0, choices - seen)]);
  const slides = sequence.map(code => memory(duration, [], [grid(1, [flagCell(code)])]));
  const puzzle = challenge(
    "앞에서 본 국기를 " + picks + "개까지 찾으세요.",
    pick(options.map(code => option(code, "")), picks, { min: 1, embedded: true }),
    solution,
    {
      memory: [...range(repeats).flatMap(() => slides), memory(10000, [])],
      grids: [grid(columns, options.map(code => flagCell(code, code)))],
      judge(value) {
        const hits = value.filter(code => solution.includes(code)).length;
        return { points: hits / picks, hits, message: "고른 " + value.length + "개 중 " + hits + "개가 앞에서 나온 국기예요." };
      },
    },
  );
  puzzle.view.answerWindow = 60000;
  return puzzle;
}
