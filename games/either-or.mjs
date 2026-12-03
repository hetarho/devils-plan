import { challenge, option, pick } from "./toolkit.mjs";

const maxReward = 10;

const situations = [
  {
    prompt: "등대에 물자를 보내려면 어느 길로 갈까요?",
    choices: [
      { label: "해안길", detail: "숲길보다 적게 선택하면 10점, 같은 인원이면 5점, 더 많으면 2점.",
        reward: (same, other) => same < other ? 10 : same === other ? 5 : 2 },
      { label: "숲길", detail: "해안길보다 적게 선택하면 10점, 같은 인원이면 5점, 더 많으면 2점.",
        reward: (same, other) => same < other ? 10 : same === other ? 5 : 2 },
    ],
  },
  {
    prompt: "마을 축제에서 어떤 역할을 맡을까요?",
    choices: [
      { label: "공연 준비", detail: "공연팀과 관람팀 인원 차이가 1명 이하면 10점, 크면 2점.",
        reward: (same, other) => Math.abs(same - other) <= 1 ? 10 : 2 },
      { label: "공연 관람", detail: "항상 5점.", reward: () => 5 },
    ],
  },
  {
    prompt: "밤하늘을 관측하려면 어떤 장비를 쓸까요?",
    choices: [
      { label: "전파 망원경", detail: "제출자 전원이 전파 망원경을 고르면 10점, 섞이면 1점.",
        reward: (_same, other) => other === 0 ? 10 : 1 },
      { label: "광학 망원경", detail: "제출자 전원이 광학 망원경을 고르면 8점, 섞이면 6점.",
        reward: (_same, other) => other === 0 ? 8 : 6 },
    ],
  },
  {
    prompt: "강 건너로 짐을 옮길 때 무엇을 이용할까요?",
    choices: [
      { label: "두 사람용 배", detail: "본인을 포함해 배를 정확히 2명이 고르면 10점, 그 외에는 1점.",
        reward: same => same === 2 ? 10 : 1 },
      { label: "나무다리", detail: "항상 4점.", reward: () => 4 },
    ],
  },
  {
    prompt: "공방에서 잉크가 마르기 전에 어떤 판을 쓸까요?",
    choices: [
      { label: "동판", detail: "동판을 고른 인원이 홀수면 10점, 짝수면 2점.",
        reward: same => same % 2 === 1 ? 10 : 2 },
      { label: "목판", detail: "동판을 고른 인원이 짝수면 7점, 홀수면 3점.",
        reward: (_same, other) => other % 2 === 0 ? 7 : 3 },
    ],
  },
  {
    prompt: "도서관에 쌓인 책을 어떻게 옮길까요?",
    choices: [
      { label: "수레 밀기", detail: "수레를 고른 사람이 본인 포함 1명이면 2점, 2명이면 6점, 3명 이상이면 10점.",
        reward: same => Math.min(10, 4 * same - 2) },
      { label: "손으로 나르기", detail: "항상 5점.", reward: () => 5 },
    ],
  },
  {
    prompt: "도자기를 구울 때 어느 가마를 쓸까요?",
    choices: [
      { label: "장작 가마", detail: "전기 가마보다 많은 사람이 선택하면 10점, 그 외에는 3점.",
        reward: (same, other) => same > other ? 10 : 3 },
      { label: "전기 가마", detail: "항상 6점.", reward: () => 6 },
    ],
  },
  {
    prompt: "야외 영화제에서 어떤 자리에 앉을까요?",
    choices: [
      { label: "돗자리 구역", detail: "혼자 선택하면 10점. 같은 구역에 한 명이 늘 때마다 3점 감소하며 최저 1점.",
        reward: same => Math.max(1, 10 - 3 * (same - 1)) },
      { label: "나무 의자", detail: "같은 선택이 1명이면 4점, 2명이면 6점, 3명 이상이면 8점.",
        reward: same => Math.min(8, 2 + 2 * same) },
    ],
  },
  {
    prompt: "구조 신호를 보내려면 어떤 신호기를 맡을까요?",
    choices: [
      { label: "거울 신호", detail: "등불을 선택한 사람이 있으면 10점, 없으면 2점.",
        reward: (_same, other) => other > 0 ? 10 : 2 },
      { label: "등불 신호", detail: "거울을 선택한 사람이 있으면 8점, 없으면 2점.",
        reward: (_same, other) => other > 0 ? 8 : 2 },
    ],
  },
  {
    prompt: "장터에서 어떤 방식으로 수확물을 팔까요?",
    choices: [
      { label: "공동 매대", detail: "공동 매대보다 개별 매대를 1명 더 선택하면 10점, 그 외에는 3점.",
        reward: (same, other) => other === same + 1 ? 10 : 3 },
      { label: "개별 매대", detail: "공동 매대와 선택 인원이 같으면 10점, 그 외에는 5점.",
        reward: (same, other) => same === other ? 10 : 5 },
    ],
  },
];

export function createEitherOrQuiz(random, rounds) {
  return random.shuffle(situations).slice(0, rounds).map(({ prompt, choices }) => {
    const options = choices.map(({ label, detail }, index) => option(index, label, detail));
    return challenge(prompt, pick(options), [options[0].value], {
      notes: ["두 선택지 중 하나를 고르세요. 실제로 제출한 선택만 세어서 보상을 계산합니다."],
      judge([value], entries) {
        const firstCount = entries.filter(([entry]) => entry === options[0].value).length;
        const counts = [firstCount, entries.length - firstCount];
        const index = Number(value);
        const reward = choices[index].reward(counts[index], counts[1 - index]);
        return {
          points: reward / maxReward,
          message: `${options[0].label} ${counts[0]}명 · ${options[1].label} ${counts[1]}명 · 내 보상 ${reward}/${maxReward}점`,
        };
      },
    });
  });
}
