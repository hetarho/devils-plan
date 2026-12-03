import { challenge, clamp, fields, grid, option, pick, range, sum, tile } from "./toolkit.mjs";

function branchChoice(random) {
  const shared = random.int(7, 11);
  const personal = random.int(3, 6);
  const lone = random.int(8, 12);
  const manifest = [["cooperate", "공동 계약"], ["private", "개인 계약"]].map(args => option(...args));
  return challenge("어떤 계약에 서명할까요?", pick(manifest), ["cooperate"], {
    notes: [
      `공동 계약 · 과반이 선택하면 ${shared}점, 과반이 되지 않으면 2점.`,
      `개인 계약 · 다른 개인 계약자가 없으면 ${lone}점, 있으면 ${personal}점.`,
    ],
    judge([value], entries) {
      const common = entries.filter(([entry]) => entry === "cooperate").length;
      const result = value === "cooperate" ? common > entries.length / 2 ? shared : 2 :
        entries.length - common === 1 ? lone : personal;
      return { points: result / Math.max(shared, lone), message: `공동 계약 ${common}명 · 내 계약 수익 ${result}점` };
    },
  });
}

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
  const size = difficulty === "easy" ? 4 : 5;
  const shape = random.pick(gardenShapes);
  const scatter = random.shuffle(range(size * size));
  const flowers = scatter.slice(0, 5);
  // Keep the displayed footprint placeable at the upper-left anchor.
  const protectedCells = shape.map(([r, c]) => r * size + c);
  const stones = scatter.filter(index => !flowers.includes(index) && !protectedCells.includes(index)).slice(0, 4);
  const directions = range(4).map(index => option(index, `${index * 90}°`));
  const anchors = range(size * size).map(index => option(index, `${Math.floor(index / size) + 1}행 ${index % size + 1}열`));
  function placement(turn, anchor) {
    const x = Math.floor(anchor / size), y = anchor % size;
    const cells = rotated(shape, turn);
    if (cells.some(([r, c]) => x + r >= size || y + c >= size)) return 0;
    const indices = cells.map(([r, c]) => (x + r) * size + y + c);
    return indices.some(index => stones.includes(index)) ? 0 : shape.length + 3 * indices.filter(index => flowers.includes(index)).length;
  }
  const placements = directions.flatMap(turn => anchors.map(anchor => ({
    turn, anchor, points: placement(Number(turn.value), Number(anchor.value)),
  })));
  const best = placements.reduce((top, entry) => entry.points > top.points ? entry : top);
  return challenge("정원 타일로 점수가 가장 높은 땅을 덮으세요.",
    fields([["회전 방향", directions], ["왼쪽 위 기준 칸", anchors]]), [best.turn.value, best.anchor.value], {
      notes: ["타일 한 칸 1점, 꽃이 있는 칸은 3점 추가. 돌이나 판 밖을 덮으면 0점입니다."],
      grids: [
        grid(size, range(size * size).map(index => stones.includes(index) ? tile("■", "wall") :
          flowers.includes(index) ? tile("✿", "amber") : tile("·")), "정원 지도"),
        grid(3, range(9).map(index => tile(shape.some(([r, c]) => 3 * r + c === index) ? "■" : "·", "mint")), "정원 타일"),
      ],
      judge([angle, anchor]) {
        const score = placement(Number(angle), Number(anchor));
        return { points: score / best.points, message: `내 배치 ${score}점 · 이 지도 최고 배치 ${best.points}점` };
      },
    });
}

function shelf(random) {
  const limits = ["A", "B", "C"].map(() => random.int(10, 18));
  const boxes = [random.int(2, 4), random.int(5, 7), random.int(8, 10)];
  const racks = limits.map((limit, index) => option(index, `${"ABC"[index]} 선반 · 최대 ${limit}kg`));
  return challenge("어느 선반에 어떤 상자를 놓을까요?", fields([["선반", racks], ["상자", boxes.map(box => option(box, `${box}kg`))]]),
    [racks[0].value, String(boxes[2])], {
      notes: ["선반의 무게 합이 한도를 넘으면 그 선반에 올린 상자는 전부 0점입니다. 버티면 무게가 곧 점수예요."],
      grids: [grid(3, racks.map((rack, index) => tile(`${"ABC"[index]} · ${limits[index]}kg`, "amber")))],
      judge([rack, box], entries) {
        const used = sum(entries.filter(([shelf]) => shelf === rack).map(([, weight]) => Number(weight)));
        const points = used <= limits[Number(rack)] ? Number(box) : 0;
        return { points: points / boxes[2], message: `${"ABC"[Number(rack)]} 선반 ${used}kg / ${limits[Number(rack)]}kg · 내 상자 ${points}점` };
      },
    });
}

function market(random) {
  const trend = random.shuffle([random.int(8, 15), random.int(-7, 3)]);
  const shifts = random.shuffle([random.int(2, 5), random.int(6, 10)]);
  const options = [0, 25, 50, 75, 100].map(value => option(value, `유리 ${value}% · 금속 ${100 - value}%`));
  return challenge("시장 신호를 보고 두 상품에 투자금을 나누세요.", fields([["투자 비중", options]]),
    [trend[0] >= trend[1] ? "100" : "0"], {
      notes: [
        `유리 기본 변화율 ${trend[0]}% · 수요가 65% 이상 몰리면 ${shifts[0]}%p 하락`,
        `금속 기본 변화율 ${trend[1]}% · 수요가 65% 이상 몰리면 ${shifts[1]}%p 하락`,
        "모든 참가자의 평균 투자 비중으로 수요를 계산합니다.",
      ],
      grids: [grid(2, [tile("유리", "mint"), tile("금속", "amber")])],
      judge([allocation], entries) {
        const demand = sum(entries.map(([portion]) => Number(portion))) / entries.length;
        const glass = trend[0] - (demand >= 65 ? shifts[0] : 0);
        const metal = trend[1] - (demand <= 35 ? shifts[1] : 0);
        const value = Number(allocation) / 100;
        const profit = value * glass + (1 - value) * metal;
        return { points: clamp((profit + 17) / 32), message: `실현 변화율 · 유리 ${glass}%, 금속 ${metal}% / 내 수익률 ${profit.toFixed(1)}%` };
      },
    });
}

function circuit(random, difficulty) {
  const size = difficulty === "easy" ? 6 : 8;
  const sections = random.shuffle([...range(size - 3).map(() => "◇"), "⚑", "⨯", "⨯"]);
  const signal = random.pick(range(size).filter(index => sections[index] === "◇" && sections[(index + 1) % size] !== "⨯"));
  const required = random.int(0, 2);
  const exit = (signal + required) % size;
  const escapes = range(3).map(steps => (exit + size - steps) % size).filter(index =>
    sections[index] === "◇" && sections[(index + 1) % size] !== "⨯");
  const rotations = range(3).map(value => option(value, `${value}칸`));
  const exits = range(size).map(value => option(value, `${value + 1}번`));
  return challenge("회로를 돌려 안전한 출구를 맞추세요.", fields([["회전량", rotations], ["출발 번호", exits]]),
    [String((exit + size - escapes[0]) % size), String(escapes[0])], {
      notes: [
        `시계 방향으로 최대 두 칸 회전해서 ${exit + 1}번 출구로 나가세요.`,
        "◇에서 출발하세요. 출발 위치 기준 시계 방향 바로 다음 칸이 경보(⨯)면 통과할 수 없습니다.",
        "통과할 수 있는 경로 중 회전을 가장 적게 하는 경로를 선택하세요.",
      ],
      grids: [grid(size / 2, sections.map((mark, index) => tile(`${index + 1} ${mark}`,
        mark === "⨯" ? "wall" : mark === "◇" ? "mint" : "amber")))],
      explanation: `${escapes[0] + 1}번에서 출발해 ${(exit + size - escapes[0]) % size}칸 회전하면 ${exit + 1}번 출구로 갑니다.`,
    });
}

function collectibleMarket(random) {
  const types = ["자수정", "호박", "비취"];
  const hand = random.shuffle([2, 1, 1]);
  const demand = types.map(() => random.int(1, 4));
  const rewards = random.shuffle([3, 6, 8]);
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
      grids: [grid(3, types.map((name, index) => tile(`${name} · 공급 ${demand[index]} / 세트 ${rewards[index]}점`, ["violet", "amber", "mint"][index])))],
      judge([give, take], entries) {
        const stock = entries.filter(([a, b]) => a !== b && take === b).length;
        const valid = give !== take && stock <= demand[Number(take)];
        const held = [...hand];
        if (valid) {
          held[Number(give)] -= 1;
          held[Number(take)] += 1;
        }
        const bonus = sum(held.map((amount, index) => amount >= 2 ? rewards[index] : 0));
        return { points: bonus / Math.max(...rewards), message: `${valid ? "교환 성립" : "기존 손패 유지"} · 세트 보너스 ${bonus}점` };
      },
    });
}

function mosaicAuction(random) {
  const forms = ["◆", "●", "▲"];
  const amounts = random.shuffle([6, 9, 12]);
  const floors = forms.map(() => random.int(1, 4));
  const targets = [2, 4, 6];
  const catalog = forms.map((form, index) => option(index, `${form} · 완성 보너스 ${amounts[index]}점`));
  const maxProfit = Math.max(...amounts.map((amount, index) => amount - floors[index]));
  const worstCost = 8;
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

function boundedTerritory(random) {
  const width = 7, height = 5;
  const index = (row, col) => row * width + col;
  const flag = index(2, 3);
  const doors = [index(2, 2), index(1, 3), index(2, 4)];
  const base = [index(2, 1), index(2, 0), index(0, 3), index(2, 5), index(2, 6)];
  const lanes = [[index(1, 0), index(3, 1), index(4, 1)], [index(0, 2), index(0, 4)], [index(1, 6), index(3, 5), index(4, 5), index(3, 6)]];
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

function drawLimit(random) {
  const start = random.int(7, 13);
  const limit = start + random.int(5, 11);
  const cards = range(3).map(() => random.int(2, 6));
  const totals = range(4).map(count => start + sum(cards.slice(0, count)));
  const fit = Math.max(...totals.filter(score => score <= limit));
  const choices = range(4).map(count => option(count, count ? `${count}장 더 받기` : "지금 멈추기"));
  return challenge(`한계 ${limit}에 가장 가깝게 멈추세요.`, pick(choices), [String(totals.indexOf(fit))], {
    notes: [
      `현재 수 ${start}. 추가 카드 단서 · ${cards.map((n, index) => `${index + 1}번째 ${n % 2 ? "홀수" : "짝수"} ${n <= 4 ? "2~4" : "5~6"}`).join(" / ")}`,
      "한계를 넘으면 0점입니다. 먼저 고른 장수만큼 앞의 카드부터 받습니다.",
    ],
    judge([draw]) {
      const result = totals[Number(draw)];
      return { points: result > limit ? 0 : clamp(1 - (fit - result) / (limit - start)), message: `추가 카드 ${cards.join(", ")} · 내 합계 ${result} / ${limit}` };
    },
  });
}

function linkAuction(random) {
  const cost = ["A", "B", "C"].map(() => random.int(0, 4));
  const labels = ["A", "B", "C"];
  const amounts = range(9).map(value => option(value));
  return challenge("세 지점에 토큰을 나눠 같은 줄을 확보하세요.",
    fields(labels.map(label => [`${label} 입찰`, amounts])), ["3", "3", "2"], {
      notes: [
        "총 8토큰까지 낼 수 있습니다. 최소가 이상을 낸 최고 입찰자만 확보하며 최고가가 같으면 자리는 비워 둡니다.",
        "확보한 지점마다 1점, 연속 확보한 가장 긴 구간의 길이만큼 추가 점수입니다.",
      ],
      grids: [grid(3, labels.map((label, index) => tile(`${label} · 최소 ${cost[index]}`, "amber")))],
      judge(input, entries, index) {
        const submitted = input.map(Number);
        const valid = sum(submitted) <= 8;
        const rivals = entries.filter((value, i) => i !== index && sum(value.map(Number)) <= 8);
        const wins = submitted.map((value, slot) => valid && value >= cost[slot] && rivals.every(bid => Number(bid[slot]) < value));
        let longest = 0, current = 0;
        for (const win of wins) {
          current = win ? current + 1 : 0;
          longest = Math.max(longest, current);
        }
        const held = labels.filter((_, slot) => wins[slot]);
        return {
          points: (held.length + longest) / 6,
          message: valid ? `확보 ${held.length ? held.join(", ") : "없음"} · 가장 긴 연결 ${longest}칸` : "8토큰을 넘겨 유효한 입찰이 없었습니다.",
        };
      },
    });
}

export const strategyGames = Object.freeze({
  "branch-choice": branchChoice,
  garden,
  shelf,
  market,
  circuit,
  "gem-exchange": collectibleMarket,
  "auction-mosaic": mosaicAuction,
  boundary: boundedTerritory,
  "draw-limit": drawLimit,
  "link-auction": linkAuction,
});
