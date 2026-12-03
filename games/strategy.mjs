import { challenge, clamp, difficultyValue, fields, grid, option, pick, range, sum, tile } from "./toolkit.mjs";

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

export const strategyGames = Object.freeze({
  market,
  "gem-exchange": collectibleMarket,
  "auction-mosaic": mosaicAuction,
  "draw-limit": drawLimit,
});
