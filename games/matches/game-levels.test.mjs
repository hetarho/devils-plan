import assert from "node:assert/strict";
import test from "node:test";
import { GAMES } from "../../public/catalog.js";
import { GAME_LEVEL_IDS, GAME_LEVELS, levelRows, levelValues } from "../../public/game-levels.js";
import { DIFFICULTIES } from "../../public/puzzles.js";
import { flagMemory } from "../flags.mjs";
import { randomSource } from "../toolkit.mjs";

test("the level table names three levels and gives each game's values at a level", () => {
  assert.deepEqual([...GAME_LEVEL_IDS], ["easy", "normal", "hard"]);
  assert.ok(Object.isFrozen(GAME_LEVELS) && Object.isFrozen(GAME_LEVELS["cube-count"].values[2].normal));
  assert.deepEqual(levelValues("memory-hands", "normal"), { observe: 20 });
  assert.deepEqual(levelValues("secret-code", "hard"), { basic: 5, lowestNumber: false, shapeFirst: true });
  assert.throws(() => levelValues("memory-hands", "random"));
  assert.throws(() => levelValues("no-such-game", "normal"));
});

test("the rules read the values they played with before the table", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(DIFFICULTIES)), {
    easy: { label: "쉬움", size: 4, height: 3, min: 13, max: 23 },
    normal: { label: "보통", size: 5, height: 4, min: 24, max: 38 },
    hard: { label: "어려움", size: 6, height: 5, min: 39, max: 58 },
  });
  const flags = { easy: [6, 12, 3, 1700, 2, 4], normal: [10, 25, 5, 1000, 3, 5], hard: [12, 30, 6, 1000, 2, 5] };
  for (const [level, [seen, choices, picks, duration, repeats, columns]] of Object.entries(flags)) {
    const puzzle = flagMemory(randomSource(7), level);
    const slides = puzzle.view.memory.slice(0, -1);
    assert.equal(slides.length, seen * repeats, level);
    assert.ok(slides.every(slide => slide.duration === duration), level);
    assert.equal(puzzle.view.grids[0].cells.length, choices, level);
    assert.equal(puzzle.view.grids[0].columns, columns, level);
    assert.equal(puzzle.sample.length, picks, level);
  }
});

test("levelRows gives the shown text, the change against the previous level and the random span", () => {
  assert.deepEqual(levelRows("memory-hands", "normal"),
    { same: false, rows: [{ key: "observe", label: "카드 보는 시간", text: "20초" }] });
  assert.equal(levelRows("memory-hands", "hard", { previous: "normal" }).rows[0].change, "down");
  assert.equal(levelRows("memory-hands", "easy", { previous: "normal" }).rows[0].change, "up");
  assert.equal(levelRows("memory-hands", "normal", { previous: "normal" }).rows[0].change, undefined);
  assert.deepEqual(levelRows("memory-hands", "random", { previous: "normal" }).rows,
    [{ key: "observe", label: "카드 보는 시간", text: "14~24초" }]);

  const cubes = levelRows("cube-count", "hard", { previous: "normal" }).rows.find(row => row.key === "cubes");
  assert.deepEqual(cubes, { key: "cubes", label: "큐브 수", text: "39~58개", change: "up" });
  assert.equal(levelRows("cube-count", "random").rows.find(row => row.key === "cubes").text, "13~58개");

  const lowest = level => levelRows("secret-code", level).rows.find(row => row.key === "lowestNumber");
  assert.equal(lowest("easy").text, "있음");
  assert.equal(lowest("normal").text, "없음");
  assert.equal(levelRows("secret-code", "normal", { previous: "easy" }).rows
    .find(row => row.key === "lowestNumber").change, "changed");
  // Values equal at every level are not rows: the flash time differs, so it stays; every flag row differs here.
  assert.deepEqual(levelRows("flag-memory", "normal").rows.map(row => row.text),
    ["10개", "1초", "3번", "25개", "5개", "없음"]);

  assert.deepEqual(levelRows("no-such-game", "normal"), { same: false, rows: [] });
  assert.deepEqual(levelRows("no-such-game", "normal", { variant: "exile", previous: "easy" }), { same: false, rows: [] });
});

test("Count the Rectangles and Spot the Difference read their level values from the table", () => {
  assert.deepEqual(levelValues("rect-sum", "easy"), { size: 4, blank: 50, negative: false });
  assert.deepEqual(levelValues("rect-sum", "hard"), { size: 8, blank: 30, negative: true });
  assert.deepEqual(levelValues("spot-diff", "normal"), { watch: 180, turned: 1 });

  const hard = levelRows("rect-sum", "hard", { previous: "normal" }).rows;
  assert.deepEqual(hard.map(row => [row.key, row.text, row.change]),
    [["size", "8×8", "up"], ["blank", "30%", "down"], ["negative", "있음", "changed"]]);
  for (const level of GAME_LEVEL_IDS) {
    assert.deepEqual(levelRows("rect-sum", level, { variant: "exile" }), levelRows("rect-sum", level));
  }
  assert.equal(levelRows("rect-sum", "random").rows[0].text, "4×4~8×8");
  assert.equal(levelRows("spot-diff", "easy").rows.find(row => row.key === "watch").text, "200초");
  assert.equal(levelRows("spot-diff", "hard", { previous: "normal" }).rows.find(row => row.key === "turned").change, "up");
});

test("Loop Fence, the Divine Test, the Secret Vault and Equation Tower read their level values from the table", () => {
  assert.deepEqual(levelValues("loop-fence", "hard"), { width: 7, height: 6, clues: 26 });
  assert.deepEqual(levelValues("magic", "easy"), { given: 14 });
  assert.deepEqual(levelValues("magic", "hard"), { given: 0 });
  assert.deepEqual(levelValues("vault", "easy"), { keyShape: "일자 3칸", panel: 7, flip: false });
  assert.deepEqual(levelValues("vault", "normal"), { keyShape: "ㄱ자 4칸", panel: 8, flip: true });
  assert.deepEqual(GAME_LEVEL_IDS.map(level => levelValues("equation-tower", level).depth), [1, 2, 3]);
  assert.deepEqual(levelRows("vault", "easy").rows.map(row => [row.label, row.text]),
    [["열쇠 조각", "일자 3칸"], ["열쇠판", "7×7"], ["조각 뒤집기 필요", "없음"]]);
  assert.deepEqual(levelRows("equation-tower", "hard", { previous: "normal" }).rows,
    [{ key: "depth", label: "목표까지 최소 이동", text: "3번", change: "up" }]);
});

test("every catalogue game has an entry that is complete", () => {
  for (const { id } of GAMES) {
    const entry = Object.hasOwn(GAME_LEVELS, id) ? GAME_LEVELS[id] : undefined;
    assert.ok(entry, `${id} has no level entry`);
    if (entry.same) {
      assert.deepEqual(levelRows(id, "normal"), { same: true, rows: [] }, id);
      continue;
    }
    if (entry.stages) {
      assert.ok(entry.stages.length && entry.stages.every(stage => Object.hasOwn(GAME_LEVELS, stage)), id);
      continue;
    }
    for (const row of entry.values) {
      assert.ok(row.key && row.label, `${id} row without a name`);
      for (const level of GAME_LEVEL_IDS) {
        const value = row[level];
        assert.notEqual(value, undefined, `${id}.${row.key} lacks ${level}`);
        if (typeof value === "number" || Array.isArray(value)) assert.equal(typeof row.unit, "string", `${id}.${row.key} unit`);
        else assert.ok(["boolean", "string"].includes(typeof value), `${id}.${row.key}.${level}`);
      }
    }
  }
});

test("a match whose stages are other games shows its stages' rows, each named with its stage", () => {
  assert.deepEqual(levelRows("cube-count", "normal").same, false);
  assert.deepEqual(levelRows("shelf", "hard"), { same: true, rows: [] });
  const { same, rows } = levelRows("branch-choice", "normal");
  assert.equal(same, false);
  assert.deepEqual([...new Set(rows.map(row => row.stage))], ["cube-count", "rect-sum", "memory-hands"]);
  assert.deepEqual(rows.filter(row => row.stage === "memory-hands"),
    [{ key: "observe", label: "카드 보는 시간", text: "20초", stage: "memory-hands", stageName: "기억 포커" }]);
  assert.ok(rows.some(row => row.stage === "cube-count" && row.stageName === "큐브 세기" && row.key === "cubes"));
  assert.ok(rows.some(row => row.stage === "rect-sum" && row.stageName === "네모 세기" && row.key === "size"));
  const up = levelRows("branch-choice", "hard", { previous: "normal" }).rows.find(row => row.stage === "cube-count" && row.key === "size");
  assert.equal(up.change, "up");
  assert.equal(levelRows("branch-choice", "random").rows.find(row => row.stage === "memory-hands").text, "14~24초");
});
