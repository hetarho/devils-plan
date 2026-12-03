import { challenge, grid, memory, option, pick, range, tile } from "./toolkit.mjs";

const suits = ["♣", "♠", "♦", "♥"];
const faces = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const rankings = ["하이 카드", "원 페어", "투 페어", "트리플", "스트레이트", "플러시", "풀 하우스", "포 카드", "스트레이트 플러시"];

const deck = suits.flatMap((suit, index) => range(13).map(offset => ({
  rank: offset + 2, suit, tone: index < 2 ? "blue" : "red",
})));

const label = card => (faces[card.rank] ?? card.rank) + card.suit;

function evaluate(cards) {
  const counts = new Map();
  for (const { rank } of cards) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const ordered = [...counts].sort(([a, countA], [b, countB]) => countB - countA || b - a);
  const [biggest, ...kickers] = ordered.map(([rank]) => rank);
  const [count, next = 0] = ordered.map(([, total]) => total);
  const flush = cards.every(card => card.suit === cards[0].suit);
  const straight = counts.size === 5
    ? biggest - kickers.at(-1) === 4 ? biggest : biggest === 14 && kickers[0] === 5 ? 5 : 0
    : 0;

  let category = 0;
  if (straight && flush) category = 8;
  else if (count === 4) category = 7;
  else if (count === 3 && next === 2) category = 6;
  else if (flush) category = 5;
  else if (straight) category = 4;
  else if (count === 3) category = 3;
  else if (count === 2) category = next === 2 ? 2 : 1;

  const rank = straight ? [straight] : [biggest, ...kickers];
  const value = range(5).reduce((total, index) => total * 15 + (rank[index] ?? 0), category);
  return { category, value };
}

export function memoryPoker(random, difficulty) {
  const { size, duration } = {
    easy: { size: 12, duration: 22000 },
    normal: { size: 16, duration: 20000 },
    hard: { size: 20, duration: 16000 },
  }[difficulty];
  const shuffled = random.shuffle(deck);
  const visible = shuffled.slice(0, size);
  const shared = shuffled.slice(size, size + 3);
  const position = range(size).map(index => String(index + 1));
  const score = ids => evaluate([...shared, ...ids.map(id => visible[Number(id) - 1])]);
  const pairs = position.flatMap((id, index) => position.slice(index + 1).map(other => [id, other]));
  const best = pairs.reduce((a, b) => score(a).value >= score(b).value ? a : b);
  const bestHand = score(best);

  return challenge("공용 카드와 가장 강한 족보를 만들 두 장을 고르세요.",
    pick(position.map(id => option(id)), 2, { embedded: true }), best, {
      memory: [memory(duration, ["카드 위치를 기억하세요."],
        [grid(4, visible.map(card => tile(label(card), card.tone)))])],
      grids: [
        grid(3, shared.map(card => tile(label(card), card.tone)), "공용 카드"),
        grid(4, position.map(id => tile(id, "wall", id)), "뒤집힌 카드"),
      ],
      notes: ["고른 두 장을 공용 카드 세 장과 합칩니다. 같은 족보는 숫자와 키커로 비교해요."],
      judge(ids, entries) {
        const hand = score(ids);
        const higher = entries.filter(entry => score(entry).value > hand.value).length;
        const points = entries.length > 1 ? 1 - higher / (entries.length - 1) :
          hand.value === bestHand.value ? 1 : (hand.category + 1) / (bestHand.category + 2);
        return { points, message: "내 카드 " + ids.map(id => label(visible[Number(id) - 1])).join(" · ") +
          " / " + rankings[hand.category] + " · 최고 가능 족보 " + rankings[bestHand.category] };
      },
    });
}
