import assert from "node:assert/strict";
import test from "node:test";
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
