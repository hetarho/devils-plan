import { challenge, clamp, difficultyValue, fields, grid, option, pick, range, sum, tile } from "./toolkit.mjs";

const gardenShapes = [
  [[0, 0], [0, 1], [1, 0]],
  [[0, 0], [1, 0], [1, 1], [2, 1]],
  [[0, 1], [1, 0], [1, 1], [1, 2]],
];

function rotated(shape, turns) {
  let result = shape;
  for (let step = 0; step < turns; step += 1) {
    const transformed = result.map(([r, c]) => [c, -r]);
    const rowLow = Math.min(...transformed.map(value => value[0]));
    const colLow = Math.min(...transformed.map(value => value[1]));
    result = transformed.map(([r, c]) => [r - rowLow, c - colLow]);
  }
  return result;
}

function garden(random, difficulty) {
  const size = difficultyValue(difficulty, [5, 6, 7]);
  const shape = random.pick(gardenShapes);
  const scatter = random.shuffle(range(size * size));
  const flowers = scatter.slice(0, difficultyValue(difficulty, [5, 9, 13]));
  // Keep the displayed footprint placeable at the upper-left anchor.
  const protectedCells = shape.map(([r, c]) => r * size + c);
  const stones = scatter.filter(index => !flowers.includes(index) && !protectedCells.includes(index))
    .slice(0, difficultyValue(difficulty, [4, 7, 11]));
  const weights = new Map(flowers.map(index => [index, difficulty === "easy" ? 3 : random.int(1, 5)]));
  const directions = range(4).map(index => option(index, `${index * 90}°`));
  const anchors = range(size * size).map(index => option(index, `${Math.floor(index / size) + 1}행 ${index % size + 1}열`));
  function placement(turn, anchor) {
    const x = Math.floor(anchor / size), y = anchor % size;
    const cells = rotated(shape, turn);
    if (cells.some(([r, c]) => x + r >= size || y + c >= size)) return 0;
    const indices = cells.map(([r, c]) => (x + r) * size + y + c);
    return indices.some(index => stones.includes(index)) ? 0 : shape.length + sum(indices.map(index => weights.get(index) ?? 0));
  }
  const placements = directions.flatMap(turn => anchors.map(anchor => ({
    turn, anchor, points: placement(Number(turn.value), Number(anchor.value)),
  })));
  const best = placements.reduce((top, entry) => entry.points > top.points ? entry : top);
  return challenge("정원 타일로 점수가 가장 높은 땅을 덮으세요.",
    fields([["회전 방향", directions], ["왼쪽 위 기준 칸", anchors]]), [best.turn.value, best.anchor.value], {
      notes: ["타일 한 칸에 1점씩, 꽃을 덮으면 꽃에 표시된 점수를 더 얻어요. 돌이나 판 밖을 덮으면 0점입니다."],
      grids: [
        grid(size, range(size * size).map(index => stones.includes(index) ? tile("■", "wall") :
          weights.has(index) ? tile("✿ " + weights.get(index), "amber") : tile("·")), "정원 지도"),
        grid(3, range(9).map(index => tile(shape.some(([r, c]) => 3 * r + c === index) ? "■" : "·", "mint")), "정원 타일"),
      ],
      judge([angle, anchor]) {
        const score = placement(Number(angle), Number(anchor));
        return { points: score / best.points, message: `내 배치 ${score}점 · 이 지도 최고 배치 ${best.points}점` };
      },
    });
}

function shelf(random, difficulty) {
  const shelves = ["빨강", "초록", "파랑"];
  const initial = shelves.map(() => {
    const first = random.int(2, 6);
    const total = random.int(difficultyValue(difficulty, [5, 7, 9]), difficultyValue(difficulty, [9, 11, 12]));
    const pieces = [Math.min(first, total), Math.max(0, total - first)];
    return difficulty === "hard" ? [...pieces, 0] : pieces;
  });
  const cards = range(7).map(value => option(value, "무게 " + value));
  const racks = shelves.map((name, index) => option(index, name));
  const priority = [option("place", "차례대로 놓기"), option("pass", "한 번 패스")];
  const safest = initial.map(sum).indexOf(Math.min(...initial.map(sum)));
  return challenge("받침대에 바위를 올려 벌점을 피하세요.",
    fields([["받침대", racks], ["바위 카드", cards], ["놓는 순서", priority]]),
    [String(safest), "0", "pass"], {
      notes: [
        "큰 바위부터 놓고, 같은 무게는 참가자 순서대로 놓습니다. 패스한 바위는 맨 뒤에서 역순으로 놓아요.",
        "무게 합을 13 이상으로 만든 사람은 이미 쌓여 있던 바위 수만큼 벌점을 받아요. 새 바위만 받침대에 남습니다.",
      ],
      grids: [grid(3, shelves.map((name, index) =>
        tile(name + " · 합 " + sum(initial[index]) + " · 바위 " + initial[index].join(" + "), ["red", "mint", "blue"][index])))],
      judge(_value, entries, player) {
        const stacks = initial.map(stack => [...stack]);
        const order = entries.map(([shelf, rock, timing], i) => ({ shelf: Number(shelf), rock: Number(rock), pass: timing === "pass", i }))
          .sort((a, b) => Number(a.pass) - Number(b.pass) ||
            (a.pass ? a.rock - b.rock || b.i - a.i : b.rock - a.rock || a.i - b.i));
        let penalty = 0;
        for (const { shelf, rock, i } of order) {
          if (sum(stacks[shelf]) + rock >= 13) {
            if (i === player) penalty = stacks[shelf].length;
            stacks[shelf] = [];
          }
          stacks[shelf].push(rock);
        }
        return { points: 1 / (penalty + 1), message: `내 벌점 ${penalty} · 받침대 무게 ${stacks.map(sum).join(" / ")}` };
      },
    });
}

function market(random, difficulty) {
  const assets = ["유리", "금속", "목재", "섬유", "도자기"].slice(0, difficultyValue(difficulty, [2, 3, 5]));
  const trends = assets.map(() => random.int(-5, 17));
  const shifts = assets.map(() => random.int(4, 12));
  const steps = difficultyValue(difficulty, [4, 5, 10]);
  const unit = 100 / steps;
  const threshold = difficultyValue(difficulty, [65, 55, 45]);
  const options = range(steps + 1).map(value => option(value, `${value * unit}%`));
  const best = trends.indexOf(Math.max(...trends));
  const sample = assets.map((_, index) => String(index === best ? steps : 0));
  return challenge("시장 신호를 읽고 투자금을 나누세요.", fields(assets.map(name => [name + " 투자 비중", options])), sample, {
    notes: [
      `비중의 합이 100%여야 합니다. 참가자의 평균 비중이 ${threshold}% 이상 몰린 종목은 하락합니다.`,
      ...assets.map((name, index) => `${name} · 기본 ${trends[index]}% / 수요가 몰리면 ${shifts[index]}%p 하락`),
    ],
    judge(allocation, entries) {
      const valid = choices => sum(choices.map(Number)) === steps;
      if (!valid(allocation)) return { points: 0, message: "전체 투자 비중을 100%로 맞춰야 합니다." };
      const investors = entries.filter(valid);
      const rates = trends.map((baseline, index) => {
        const demand = sum(investors.map(portions => Number(portions[index]) * unit)) / investors.length;
        return baseline - (demand >= threshold ? shifts[index] : 0);
      });
      const profit = sum(allocation.map((portion, index) => Number(portion) * rates[index] / steps));
      return { points: clamp((profit + 17) / 34), message: `내 수익률 ${profit.toFixed(1)}% · ${assets.map((name, index) => name + " " + rates[index] + "%").join(" / ")}` };
    },
  });
}

function collectibleMarket(random, difficulty) {
  const types = ["자수정", "호박", "비취", "진주", "청금석"].slice(0, difficultyValue(difficulty, [3, 4, 5]));
  const hand = random.shuffle(types.map((_, index) => index < difficultyValue(difficulty, [1, 1, 2]) ? 2 : 1));
  const demand = types.map(() => random.int(1, difficultyValue(difficulty, [4, 3, 2])));
  const rewards = random.shuffle([3, 5, 7, 9, 11]).slice(0, types.length);
  const choices = types.map((name, index) => option(index, name));
  const examples = types.map((_, index) => ({
    index,
    trade: types.findIndex((_, given) => given !== index && hand[given] === 2),
  })).filter(v => v.trade !== -1);
  const sample = examples.reduce((best, entry) => rewards[entry.index] > rewards[best.index] ? entry : best);
  return challenge("보석 하나를 내고 다른 보석 하나를 받으세요.",
    fields([["내놓을 보석", choices], ["받을 보석", choices]]), [String(sample.trade), String(sample.index)], {
      notes: [`내 보석 · ${types.map((name, index) => `${name} ${hand[index]}개`).join(" / ")}`,
        "받으려는 사람이 공급량을 넘으면 해당 거래는 모두 취소됩니다. 결과 손패에 같은 보석 2개 이상이면 세트 보너스를 받습니다."],
      grids: [grid(types.length, types.map((name, index) => tile(`${name} · 공급 ${demand[index]} / 세트 ${rewards[index]}점`, ["violet", "amber", "mint", "blue", "red"][index])))],
      judge([give, take], entries) {
        const stock = entries.filter(([a, b]) => a !== b && take === b).length;
        const valid = give !== take && stock <= demand[Number(take)];
        const held = [...hand];
        if (valid) {
          held[Number(give)] -= 1;
          held[Number(take)] += 1;
        }
        const bonus = sum(held.map((amount, index) => amount >= 2 ? rewards[index] : 0));
        const maxSets = hand.filter(amount => amount >= 2).length + 1;
        const scale = sum([...rewards].sort((a, b) => b - a).slice(0, maxSets));
        return { points: clamp(bonus / scale), message: `${valid ? "교환 성립" : "기존 손패 유지"} · 세트 보너스 ${bonus}점` };
      },
    });
}

function mosaicAuction(random, difficulty) {
  const forms = ["◆", "●", "▲"];
  const amounts = random.shuffle(difficultyValue(difficulty, [[6, 9, 12], [8, 11, 14], [10, 13, 17]]));
  const floors = forms.map(() => random.int(1, difficultyValue(difficulty, [4, 6, 8])));
  const targets = [2, 4, 6];
  const catalog = forms.map((form, index) => option(index, `${form} · 완성 보너스 ${amounts[index]}점`));
  const maxProfit = Math.max(...amounts.map((amount, index) => amount - floors[index]));
  const worstCost = difficultyValue(difficulty, [8, 12, 16]);
  const bids = range(worstCost + 1).map(value => option(value, `${value} 토큰`));
  const top = random.pick(range(3).filter(index => amounts[index] - floors[index] >= 5));
  return challenge("모자이크를 완성할 조각과 입찰가를 정하세요.", fields([["조각", catalog], ["입찰가", bids]]),
    [String(top), String(floors[top])], {
      notes: [
        `완성 칸 · ${forms.map((form, index) => `${form} ${targets[index] + 1}번 칸`).join(" / ")}`,
        `최소 입찰 · ${forms.map((form, index) => `${form} ${floors[index]}개`).join(" / ")}`,
        "최고가에 낙찰되고 같은 최고가는 완성 보너스를 나눕니다. 입찰가만큼 내 점수에서 뺍니다.",
      ],
      grids: [grid(3, range(9).map(index => targets.includes(index) ? tile(index + 1, "amber") : tile(forms[Math.floor(index / 3)])))],
      judge([item, bid], entries) {
        const index = Number(item), price = Number(bid);
        const rivals = entries.filter(([shape]) => shape === item).map(([, amount]) => Number(amount));
        const highest = Math.max(...rivals);
        const winners = rivals.filter(value => value === price).length;
        const won = price >= floors[index] && price === highest;
        const profit = won ? Math.max(0, amounts[index] / winners - price) : 0;
        return { points: clamp(profit / maxProfit), message: `${won ? "낙찰" : "낙찰 실패"} · 비용을 뺀 완성 점수 ${Number(profit.toFixed(1))}` };
      },
    });
}

function boundedTerritory(random, difficulty) {
  const height = difficultyValue(difficulty, [5, 6, 8]);
  const width = difficultyValue(difficulty, [7, 8, 9]);
  const index = (row, col) => row * width + col;
  const flag = index(2, 3);
  const doors = [index(2, 2), index(1, 3), index(2, 4)];
  const base = [index(2, 1), index(2, 0), index(0, 3), index(2, 5), index(2, 6)];
  const lanes = [
    [index(1, 0), ...range(height - 3).map(row => index(row + 3, 1))],
    [index(0, 2), ...range(width - 4).map(col => index(0, col + 4))],
    [index(1, 6), ...range(height - 3).map(row => index(row + 3, 5)), index(3, 6),
      ...range(width - 7).map(col => index(3, col + 7))],
  ];
  const passable = new Set([flag, ...doors, ...base, ...lanes.flatMap(lane => lane.slice(0, random.int(0, lane.length)))]);
  const roomSize = gate => {
    const blocked = doors[gate];
    const seen = new Set();
    const queue = [flag];
    while (queue.length) {
      const cell = queue.pop();
      if (seen.has(cell) || !passable.has(cell) || cell === blocked) continue;
      seen.add(cell);
      const col = cell % width;
      queue.push(cell - width, cell + width);
      if (col > 0) queue.push(cell - 1);
      if (col < width - 1) queue.push(cell + 1);
    }
    return seen.size;
  };
  const sizes = doors.map((_, gate) => roomSize(gate));
  const min = Math.min(...sizes);
  return challenge("어느 문을 막으면 깃발의 영역이 가장 작아질까요?",
    pick(doors.map((_, i) => option(i, `${"ABC"[i]} 문`))), [String(sizes.indexOf(min))], {
      notes: ["깃발에서 상하좌우로 갈 수 있는 칸만 영역에 포함됩니다. 막을 수 있는 문은 하나입니다."],
      grids: [grid(width, range(width * height).map(cell => cell === flag ? tile("⚑", "mint") : doors.includes(cell) ?
        tile("ABC"[doors.indexOf(cell)], "amber") : passable.has(cell) ? tile("·") : tile("■", "wall")))],
      judge([gate]) {
        const size = sizes[Number(gate)];
        return { points: min / size, message: `내 영역 ${size}칸 · 최소 영역 ${min}칸` };
      },
    });
}

function drawLimit(random, difficulty) {
  const start = random.int(7, 13);
  const draws = difficultyValue(difficulty, [3, 4, 5]);
  const limit = start + random.int(5, draws * 4);
  const faces = difficultyValue(difficulty, [6, 8, 10]);
  const cards = range(draws).map(() => random.int(2, faces));
  const totals = range(draws + 1).map(count => start + sum(cards.slice(0, count)));
  const fit = Math.max(...totals.filter(score => score <= limit));
  const choices = range(draws + 1).map(count => option(count, count ? `${count}장 더 받기` : "지금 멈추기"));
  return challenge(`한계 ${limit}에 가장 가깝게 멈추세요.`, pick(choices), [String(totals.indexOf(fit))], {
    notes: [
      `현재 수 ${start}. 추가 카드 단서 · ${cards.map((n, index) => `${index + 1}번째 ${n % 2 ? "홀수" : "짝수"} ${n <= 4 ? "2~4" : `5~${faces}`}`).join(" / ")}`,
      "한계를 넘으면 0점입니다. 먼저 고른 장수만큼 앞의 카드부터 받습니다.",
    ],
    judge([draw]) {
      const result = totals[Number(draw)];
      return { points: result > limit ? 0 : clamp(1 - (fit - result) / (limit - start)), message: `추가 카드 ${cards.join(", ")} · 내 합계 ${result} / ${limit}` };
    },
  });
}

function linkAuction(random, difficulty) {
  const budget = difficultyValue(difficulty, [8, 10, 12]);
  const labels = ["A", "B", "C"];
  const cost = labels.map(() => random.int(0, difficultyValue(difficulty, [4, 5, 6])));
  const amounts = range(budget + 1).map(value => option(value));
  return challenge("세 지점에 토큰을 나눠 같은 줄을 확보하세요.",
    fields(labels.map(label => [`${label} 입찰`, amounts])), [String(Math.floor(budget / 3)), String(Math.floor(budget / 3)), String(budget % 3 + Math.floor(budget / 3))], {
      notes: [
        `총 ${budget}토큰까지 낼 수 있습니다. 최소가 이상을 낸 최고 입찰자만 확보하며 최고가가 같으면 자리는 비워 둡니다.`,
        "확보한 지점마다 1점, 연속 확보한 가장 긴 구간의 길이만큼 추가 점수입니다.",
      ],
      grids: [grid(3, labels.map((label, index) => tile(`${label} · 최소 ${cost[index]}`, "amber")))],
      judge(input, entries, index) {
        const submitted = input.map(Number);
        const valid = sum(submitted) <= budget;
        const rivals = entries.filter((value, i) => i !== index && sum(value.map(Number)) <= budget);
        const wins = submitted.map((value, slot) => valid && value >= cost[slot] && rivals.every(bid => Number(bid[slot]) < value));
        let longest = 0, current = 0;
        for (const win of wins) {
          current = win ? current + 1 : 0;
          longest = Math.max(longest, current);
        }
        const held = labels.filter((_, slot) => wins[slot]);
        return {
          points: (held.length + longest) / 6,
          message: valid ? `확보 ${held.length ? held.join(", ") : "없음"} · 가장 긴 연결 ${longest}칸` : `${budget}토큰을 넘겨 유효한 입찰이 없었습니다.`,
        };
      },
    });
}

export const strategyGames = Object.freeze({
  garden,
  shelf,
  market,
  "gem-exchange": collectibleMarket,
  "auction-mosaic": mosaicAuction,
  boundary: boundedTerritory,
  "draw-limit": drawLimit,
  "link-auction": linkAuction,
});
