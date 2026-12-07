import { botDueAt, botLevel, levelTable } from "../bot-level.mjs";
import { range } from "../toolkit.mjs";
import { advanceGarden, createGarden, gardenView, leaveGarden, playGarden } from "../garden.mjs";
import { createQuiz } from "../../public/puzzles.js";
import { rectangles } from "./arena.mjs";
import { cardMatches } from "./private-cards.mjs";
import { advanceGroup, board, cell, control, int, makeGame, stage } from "./economy-shared.mjs";

const poker = cardMatches["memory-hands"];
// The show had sixteen seats: 9 was a majority, 8 was half, 6 went upstairs and 2 went home.
const majority = count => Math.floor(count / 2) + 1;
const half = count => Math.ceil(count / 2);
const lifeSeats = count => Math.max(1, Math.round(count * 6 / 16));
const outSeats = count => count >= 5 ? 2 : 1;
const cubePace = levelTable({ beginner: [29850, 95000], easy: [22000, 70000], normal: [12000, 36000], hard: [6000, 24000],
  expert: [4150, 16600] });
// Chance in twenty that a bot's first cube count is off by one; normal keeps the old one in five.
const cubeSlip = levelTable({ beginner: 8, easy: 4, normal: 4, hard: 4, expert: 0 });
// Percent chance that a bot takes the first option of selection 4 (공공의 이익; the others keep 30 in the lower half of
// the standings and 55 above it) and of selection 5 (점수). Normal takes the points more often (GAMES-20 calibration).
const publicShare = levelTable({ beginner: null, easy: null, normal: 0, hard: null, expert: null });
const pointShare = levelTable({ beginner: 85, easy: 85, normal: 100, hard: 85, expert: 85 });
const zoneNames = { life: "생활동", jail: "감옥동", out: "탈락", left: "기권" };

const playerFor = (game, id) => game.players.find(row => row.id === id);
const alive = game => game.players.filter(row => !row.left);
const orderOf = (game, id) => {
  const hit = game.rank.indexOf(id);
  return hit === -1 ? game.rank.length + game.players.findIndex(row => row.id === id) : hit;
};
// Ties on points always fall to the cube-stage priority order.
const standings = game => alive(game).sort((a, b) => b.points - a.points || orderOf(game, a.id) - orderOf(game, b.id));
const owned = (game, id) => (game.bank?.available(id) ?? 0) + (game.awards[id] ?? 0);
const pieceNeed = game => half(alive(game).length);
// A tournament may fix how many seats go upstairs and how many go home (`stakes`); otherwise the show's 6 and 2
// of 16 are scaled. Paying for choice 9 takes one seat off the eliminated count.
function quota(game, count = alive(game).length, spared = false) {
  const wish = game.stakes ?? {};
  const out = Math.max(0, Math.min(count - 1, Number.isInteger(wish.out) ? wish.out : outSeats(count)) - Number(spared));
  return { out, life: Math.max(0, Math.min(count - out, Number.isInteger(wish.life) ? wish.life : lifeSeats(count))) };
}
const pledgeCap = (game, id) => quota(game).out ? Math.min(owned(game, id), pieceNeed(game)) : 0;
const squadOf = (game, id) => game.squads?.find(squad => squad.members.includes(id));

function note(game, text) {
  game.events.push(text);
  if (game.events.length > 14) game.events.shift();
}

function award(game, id, count) {
  game.awards[id] = (game.awards[id] ?? 0) + count;
}

// Choice 3 runs in the broadcast order: winning teams, then the captains of losing teams, then the solo players.
// The team results are revealed together once both team steps are in, before the solo players choose.
const thirdStep = squad => squad?.won ? 0 : squad ? 1 : 2;
const thirdWait = ["승리 팀이 선택 3-1을 정하는 중이에요.", "패배 팀 대표가 선택 3-2를 정하는 중이에요.", "개인 참가자가 선택 3-3을 정하는 중이에요."];

// The two options a seat is offered for a numbered choice, or nothing when that seat has no say.
function ballotFor(game, index, player) {
  const seats = alive(game).length;
  switch (index) {
    case 0: return { title: "선택 1 · 성과금 또는 보험금", choices: ["성과금", "보험금"], idle: 1, details: [
      `게임이 끝났을 때 생활동(상위 ${quota(game).life}명)에 들면 피스 1개를 받아요.`,
      "게임이 끝났을 때 감옥동(생활동 아래 생존 순위)에 들면 피스 2개를 받아요."] };
    case 1: return { title: "선택 2 · 팀 또는 개인", choices: ["팀", "개인"], idle: 1, details: [
      "세 명이 한 팀으로 네모 세기를 해요. 승리 팀은 승점 7점을, 패배 팀은 최대 −4점을 나눠 가져요.",
      "혼자 네모 세기를 해요. 이기면 승점 7점, 지면 3점을 잃어요."] };
    case 2: {
      const squad = squadOf(game, player.id);
      if (thirdStep(squad) !== game.third) return null;
      if (squad?.won) return { title: "선택 3-1 · 독식 또는 헌신", choices: ["독식", "헌신"], idle: 1, details: [
        "대표가 승점 5점, 두 팀원이 1점씩 받아요.", "대표가 승점 1점, 두 팀원이 3점씩 받아요."],
        extra: `${squad.label} 세 명의 다수결로 정해요. 대표는 ${playerFor(game, squad.captain).name}.` };
      if (squad) return squad.captain !== player.id ? null : { title: "선택 3-2 · 희생 또는 질책", choices: ["희생", "질책"], idle: 0, details: [
        "대표인 나만 승점 3점을 잃어요.", "두 팀원만 승점 2점씩 잃어요."], extra: `${squad.label}의 대표로서 혼자 정해요.` };
      return { title: "선택 3-3 · 도전 또는 안전", choices: ["도전", "안전"], idle: 1, details: [
        "도전한 사람끼리 네모 세기 추가 대결을 해요. 이기면 피스 3개, 지면 승점 3점을 잃어요. 도전자가 혼자면 대결 없이 피스 3개를 받아요.",
        "대결하지 않고 승점 1점을 잃어요."] };
    }
    case 3: return { title: "선택 4 · 공공의 이익 또는 개인의 이익", choices: ["공공의 이익", "개인의 이익"], idle: 1, details: [
      `과반(${majority(seats)}명 이상)이 고르면 모두의 '상금의 징표'를 얻어요.`, "고른 사람만 승점 5점을 받아요."] };
    case 4: return { title: "선택 5 · 점수 또는 정보", choices: ["점수", "정보"], idle: 0, details: [
      "승점 5점을 받아요.", "잔디 깔기에서 나올 선택 6·7·8을 미리 봐요."] };
    case 8: {
      const { out } = quota(game);
      if (!out) return { title: "선택 9 · 탈락 인원", choices: ["피스 모으기", "그대로"], idle: 1, details: [
        "이번 매치는 탈락하는 사람이 없어서 피스를 낼 필요가 없어요.", "어느 쪽을 골라도 아무도 탈락하지 않아요."] };
      return { title: `선택 9 · ${out - 1}명 또는 ${out}명`, choices: [`${out - 1}명`, `${out}명`], idle: 1, details: [
        `낸 피스가 모두 합쳐 ${pieceNeed(game)}개 이상이면 ${out > 1 ? `최하위 ${out - 1}명만 탈락해요` : "아무도 탈락하지 않아요"}. 모자라면 피스는 돌려받아요.`,
        `이번 매치 최하위 ${out}명이 탈락해요.`] };
    }
    case 9: return { title: "선택 10 · 지목 방식 또는 계단 방식", choices: ["지목 방식", "계단 방식"], idle: 1, details: [
      `${half(seats)}명 이상이 고르면, 탈락 후보가 자기보다 순위가 높은 사람을 지목해 대결해요.`,
      `과반(${majority(seats)}명 이상)이 고르면, 탈락 후보가 바로 윗 순위와 대결해요.`] };
  }
  return null;
}

const voters = game => alive(game).filter(row => ballotFor(game, game.ballot, row));
const waiting = game => voters(game).filter(row => row.choices[game.ballot] === undefined);

function create(options) {
  const game = makeGame(options);
  Object.assign(game, { seed: options.seed, bank: options.pieces, stakes: options.stakes, events: [], rank: [], awards: {}, gone: [], squads: [] });
  for (const player of game.players) Object.assign(player, { points: 0, choices: [] });
  openVote(game, 0, options.now);
  return game;
}

function openVote(game, index, now) {
  game.ballot = index;
  game.round = index + 1;
  stage(game, "vote", now, 60000);
}

const cubeTime = 300000;

function beginCubes(game, now) {
  game.cubes = createQuiz(game.seed, { rounds: 1, difficulty: game.difficulty })[0];
  stage(game, "cubes", now, cubeTime);
  for (const row of game.players) {
    const [soonest, latest] = cubePace[botLevel(row, game.botDifficulty)];
    row.cubeAt = now + game.random.int(soonest, latest);
    row.cubeSlip = game.random.int(1, 20) <= cubeSlip[botLevel(row, game.botDifficulty)];
  }
}

const cubeLeft = game => alive(game).filter(row => !row.cube);

// Whoever is still counting when all but one have answered takes the last priority places.
function endCubes(game, now) {
  game.rank.push(...game.random.shuffle(game.players.filter(row => !row.cube).map(row => row.id)));
  note(game, "큐브 세기 종료 · 우선권 " + game.rank.slice(0, 3).map(id => playerFor(game, id).name).join(" → ") + (game.rank.length > 3 ? " …" : ""));
  openVote(game, 1, now);
}

const childMark = child => [child.state.phase, child.state.round, child.state.turn].join("/");

function nest(game, type, descriptor, now, extras = {}) {
  const players = alive(game).map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty }));
  const setup = { players, seed: game.random.int(1, 2147483647), difficulty: game.difficulty, rounds: 3, now,
    botDifficulty: game.botDifficulty, ...extras };
  game.child = { type, descriptor, state: descriptor.create(setup) };
  stage(game, type, now, 90000);
  if (game.child.state.result) finishChild(game, now);
}

function syncChild(game, mark, now) {
  const child = game.child;
  if (child.state.result) finishChild(game, now);
  else if (mark !== childMark(child)) game.turn += 1;
}

function finishChild(game, now) {
  const { type, state } = game.child;
  game.child = null;
  if (type === "rectangles") {
    for (const unit of state.teams) {
      const members = unit.members.map(seat => playerFor(game, seat.id));
      if (members.length === 1) {
        Object.assign(members[0], { solo: true, rectWon: Boolean(unit.won) });
        members[0].points += unit.won ? 7 : -3;
      } else game.squads.push({ label: unit.label, won: Boolean(unit.won), members: members.map(row => row.id), captain: null, votes: {},
        hits: Object.fromEntries(unit.members.map(seat => [seat.id, seat.hits])) });
    }
    note(game, "네모 세기 종료 · 승리 " + (state.teams.filter(unit => unit.won).map(unit => unit.label).join(", ") || "없음"));
    if (game.squads.length) stage(game, "captain", now, 45000);
    else openThird(game, now);
  } else if (type === "duel") {
    const winner = state.teams.find(unit => unit.won);
    for (const unit of winner ? state.teams : []) {
      if (unit === winner) award(game, unit.id, 3);
      else playerFor(game, unit.id).points -= 3;
    }
    note(game, winner ? `추가 대결 · ${winner.label} 승리 · 피스 3개` : "추가 대결 · 승자 없이 종료");
    openVote(game, 3, now);
  } else {
    for (const [id, count] of Object.entries(state.result.pieces ?? {})) award(game, id, count);
    game.ladder = state.result.ranking.filter(id => !playerFor(game, id).left);
    note(game, "기억 포커 종료 · 최종 순위 확정");
    beginToken(game, now);
  }
}

function settleCaptains(game, now) {
  for (const squad of game.squads) {
    const tally = id => Object.values(squad.votes).filter(vote => vote === id).length;
    squad.captain = [...squad.members].sort((a, b) => tally(b) - tally(a) || squad.hits[b] - squad.hits[a] || orderOf(game, a) - orderOf(game, b))[0];
    note(game, `${squad.label} 대표 · ${playerFor(game, squad.captain).name}`);
  }
  openThird(game, now);
}

// Opens one step of choice 3. A step with nobody to ask is passed at once.
function openThird(game, now, step = 0) {
  game.ballot = 2;
  game.third = step;
  if (voters(game).length) openVote(game, 2, now);
  else settleThird(game, now);
}

const captainVoters = game => game.squads.flatMap(squad => squad.members.filter(id => !playerFor(game, id).left && !squad.votes[id]));

function settleThird(game, now) {
  if (game.third === 2) return settleSolo(game, now);
  if (game.third === 0) return openThird(game, now, 1);
  for (const squad of game.squads) {
    const members = squad.members.map(id => playerFor(game, id));
    const lead = playerFor(game, squad.captain);
    const mates = members.filter(row => row !== lead);
    if (squad.won) {
      const greedy = members.filter(row => row.choices[2] === 0).length * 2 > members.length;
      squad.verdict = greedy ? "독식" : "헌신";
      lead.points += greedy ? 5 : 1;
      for (const row of mates) row.points += greedy ? 1 : 3;
    } else {
      const blame = lead.choices[2] === 1;
      squad.verdict = blame ? "질책" : "희생";
      if (blame) for (const row of mates) row.points -= 2;
      else lead.points -= 3;
    }
    note(game, `선택 3 · ${squad.label} ${squad.verdict}`);
  }
  openThird(game, now, 2);
}

function settleSolo(game, now) {
  const solo = alive(game).filter(row => row.solo);
  for (const row of solo) if (row.choices[2] !== 0) row.points -= 1;
  const bold = solo.filter(row => row.choices[2] === 0);
  if (solo.length) note(game, `선택 3-3 · 도전 ${bold.length}명 · 안전 ${solo.length - bold.length}명`);
  if (bold.length === 1) {
    award(game, bold[0].id, 3);
    note(game, `${bold[0].name} · 혼자 도전해 대결 없이 피스 3개`);
  }
  if (bold.length > 1) {
    const players = bold.map(({ id, name, bot, botDifficulty }) => ({ id, name, bot, botDifficulty }));
    return nest(game, "duel", rectangles, now, { players, rectSolo: players.map(row => row.id), rectWins: 1, rectGoal: 1 });
  }
  openVote(game, 3, now);
}

function settleVote(game, now) {
  const index = game.ballot;
  const seats = alive(game);
  const count = [0, 1].map(choice => seats.filter(row => row.choices[index] === choice).length);
  switch (index) {
    case 0:
      note(game, `선택 1 · 성과금 ${count[0]}명 · 보험금 ${count[1]}명`);
      return beginCubes(game, now);
    case 1:
      note(game, `선택 2 · 팀 ${count[0]}명 · 개인 ${count[1]}명` + (count[0] && count[0] < 3 ? " · 세 명이 안 되어 모두 개인" : ""));
      return nest(game, "rectangles", rectangles, now, { rectSolo: seats.filter(row => row.choices[1] !== 0).map(row => row.id) });
    case 2: return settleThird(game, now);
    case 3:
      game.prize = count[0] >= majority(seats.length);
      for (const row of seats) if (row.choices[3] === 1) row.points += 5;
      note(game, `선택 4 · 공공 ${count[0]}명 · 개인 ${count[1]}명 · 상금의 징표 ${game.prize ? "획득" : "실패"}`);
      return openVote(game, 4, now);
    case 4:
      for (const row of seats) if (row.choices[4] === 0) row.points += 5;
      note(game, `선택 5 · 점수 ${count[0]}명 · 정보 ${count[1]}명`);
      return beginGarden(game, now);
    case 8: {
      const total = seats.reduce((sum, row) => sum + (row.pledge ?? 0), 0);
      game.spared = quota(game).out > 0 && total >= pieceNeed(game);
      // Pieces won earlier in this match are spent first; the rest come out of the tournament purse.
      if (game.spared) for (const row of seats) {
        for (let paid = 0; paid < (row.pledge ?? 0); paid += 1) {
          if (game.awards[row.id] > 0) game.awards[row.id] -= 1;
          else game.bank?.spend(row.id);
        }
      }
      note(game, `선택 9 · 피스 ${total}개 / ${pieceNeed(game)}개 · 탈락 ${quota(game, seats.length, game.spared).out}명`);
      return openVote(game, 9, now);
    }
    case 9:
      game.mode = count[0] >= half(seats.length) ? "pick" : "stairs";
      note(game, `선택 10 · 지목 ${count[0]}명 · 계단 ${count[1]}명 · ${game.mode === "pick" ? "지목 방식" : "계단 방식"}`);
      return nest(game, "poker", poker, now, { initialLadder: standings(game).map(row => row.id), ladderMode: game.mode });
  }
}

function beginGarden(game, now) {
  const players = alive(game).map(row => ({
    ...row, gameScores: [row.points], priority: orderOf(game, row.id) + 1, informed: row.choices[4] === 1,
  }));
  game.garden = createGarden(players, game.random.int(1, 2147483647), game.botDifficulty, now);
  stage(game, "garden", now, 90000);
  game.dueAt = game.garden.dueAt;
}

function syncGarden(game, now, before) {
  const { garden } = game;
  if (garden.turn === before) return;
  game.turn += 1;
  if (garden.phase !== "finished") {
    game.round = { stance: 6, alliance: 7, pairing: 7, equipment: 8, install: 8, place: 8, share: 8 }[garden.phase] ?? 5;
    game.dueAt = garden.dueAt;
    return;
  }
  for (const seat of garden.seats) {
    const row = playerFor(game, seat.id);
    row.points += seat.points;
    row.choices[5] = Number(seat.stance !== "attack");
    row.choices[6] = Number(seat.alliance !== "pair");
    row.choices[7] = Number(seat.equipment !== "tree");
  }
  note(game, `잔디 깔기 종료 · 배치 성공 ${garden.placements.length}명 · 견제 보너스 ${garden.rivalBonus ? "지급" : "없음"}`);
  game.dueAt = now + 6000;
}

function zones(game) {
  const order = game.ladder ?? standings(game).map(row => row.id);
  const { out, life } = quota(game, order.length, Boolean(game.spared));
  return Object.fromEntries([
    ...order.map((id, index) => [id, index < life || id === game.guest ? "life" : index >= order.length - out ? "out" : "jail"]),
    ...game.gone.map(id => [id, "left"]),
  ]);
}

// First place may pull one prison-bound seat upstairs before the choice 1 rewards are paid.
function beginToken(game, now) {
  const zone = zones(game);
  if (!game.ladder.some(id => zone[id] === "jail") || zone[game.ladder[0]] !== "life" || playerFor(game, game.ladder[0]).left) return settleMatch(game, now);
  stage(game, "token", now, 30000);
}

function settleMatch(game, now) {
  game.child = null;
  game.ladder ??= standings(game).map(row => row.id);
  game.ladder = game.ladder.filter(id => !playerFor(game, id).left);
  const zone = zones(game);
  for (const row of alive(game)) {
    if (zone[row.id] === "life" && row.choices[0] === 0) award(game, row.id, 1);
    if (zone[row.id] === "jail" && row.choices[0] === 1) award(game, row.id, 2);
  }
  const ranking = [...game.ladder, ...game.gone];
  const pieces = Object.fromEntries(Object.entries(game.awards).filter(([id, count]) => count > 0 && zone[id] !== "left"));
  game.zone = zone;
  game.result = {
    ranking, pieces, zones: zone, eliminated: ranking.filter(id => zone[id] === "out"), prizeToken: Boolean(game.prize),
    scores: Object.fromEntries(ranking.map((id, index) => [id, zone[id] === "left" ? 0 : 1 - index / Math.max(1, ranking.length - 1)])),
    messages: Object.fromEntries(ranking.map((id, index) => [id, zone[id] === "left" ? "중간에 나갔어요." :
      `${index + 1}위 · ${zoneNames[zone[id]]} · 승점 ${playerFor(game, id).points}점${pieces[id] ? ` · 피스 +${pieces[id]}` : ""}`])),
  };
  stage(game, "finished", now, 0);
}

function botVote(game, row) {
  const roll = odds => Number(game.random.int(1, 100) > odds);
  const level = botLevel(row, game.botDifficulty);
  const order = standings(game);
  const place = order.indexOf(row);
  const squad = squadOf(game, row.id);
  switch (game.ballot) {
    case 1: return { choice: roll(55) };
    case 2: return { choice: squad?.won ? Number(squad.captain !== row.id) : squad ? roll(65) : roll(row.rectWon ? 35 : 15) };
    case 3: return { choice: roll(publicShare[level] ?? (place >= order.length / 2 ? 30 : 55)) };
    case 4: return { choice: roll(pointShare[level]) };
    case 8: {
      const danger = place >= order.length - quota(game).out;
      return danger && pledgeCap(game, row.id) ? { choice: 0, pieces: pledgeCap(game, row.id) } : { choice: 1 };
    }
    case 9: return { choice: roll(place >= order.length - 2 ? 80 : place === order.length - 3 ? 60 : 25) };
    default: return { choice: roll(50) };
  }
}

function act(game, id, move, now, reject = () => false) {
  const player = playerFor(game, id);
  if (!player || player.left || !move || typeof move !== "object") return false;
  if (game.phase === "vote") {
    if (player.choices[game.ballot] !== undefined) return reject("이번 선택을 이미 제출했어요.");
    if (move.type !== "vote" || !int(move.choice, 0, 1) || !ballotFor(game, game.ballot, player)) return reject("이번 투표에서 표시된 선택지 중 하나를 골라 주세요.");
    if (game.ballot === 8) {
      const pledge = move.choice === 0 ? move.pieces ?? 0 : 0;
      if (!int(pledge, 0, pledgeCap(game, id))) return reject(`바칠 피스는 0~${pledgeCap(game, id)}개 사이에서 골라 주세요.`);
      player.pledge = pledge;
    }
    player.choices[game.ballot] = move.choice;
    if (!waiting(game).length) settleVote(game, now);
    return true;
  }
  if (game.phase === "cubes") {
    if (player.cube) return reject("이미 큐브 개수를 맞혔어요.");
    if (now < (player.cubeLock ?? 0)) return reject("재입력 대기 시간이 끝나면 다시 맞힐 수 있어요.");
    if (move.type !== "count" || !int(move.value, 1, 250)) return reject("큐브 개수는 1~250 사이의 정수로 입력해 주세요.");
    if (move.value === game.cubes.answer) {
      player.cube = true;
      game.rank.push(id);
      note(game, `${player.name} · 우선권 ${game.rank.length}위`);
      if (cubeLeft(game).length <= Number(alive(game).length > 1)) endCubes(game, now);
    } else player.cubeLock = now + 20000;
    return true;
  }
  if (game.phase === "captain") {
    const squad = squadOf(game, id);
    if (move.type !== "captain" || !squad || squad.votes[id] || !squad.members.includes(move.target)) return false;
    squad.votes[id] = move.target;
    if (!captainVoters(game).length) settleCaptains(game, now);
    return true;
  }
  if (game.phase === "garden") {
    const before = game.garden.turn;
    if (move.type !== "garden") return false;
    if (move.gardenTurn !== before) return reject("이미 지나간 차례예요.", "stale_turn");
    if (!playGarden(game.garden, id, move.move, now, false, reject)) return false;
    syncGarden(game, now, before);
    return true;
  }
  if (game.phase === "token") {
    if (move.type !== "token" || id !== game.ladder[0]) return false;
    if (move.target !== null && zones(game)[move.target] !== "jail") return false;
    game.guest = move.target ?? undefined;
    note(game, game.guest ? `연맹의 징표 · ${playerFor(game, game.guest).name} 생활동으로` : "연맹의 징표 · 사용하지 않음");
    settleMatch(game, now);
    return true;
  }
  if (game.child) {
    const mark = childMark(game.child);
    if (!game.child.descriptor.act(game.child.state, id, move, now, reject)) return false;
    syncChild(game, mark, now);
    return true;
  }
  return false;
}

function advance(game, now) {
  for (let guard = 0; guard < 300 && game.phase !== "finished"; guard += 1) {
    const turn = game.turn;
    if (game.phase === "vote") {
      advanceGroup(game, now, row => waiting(game).includes(row), (_match, row, at, bot) => {
        act(game, row.id, { type: "vote", ...(bot ? botVote(game, row) : { choice: ballotFor(game, game.ballot, row).idle }) }, at);
      });
    } else if (game.phase === "cubes") {
      const row = cubeLeft(game).filter(row => row.bot && now >= row.cubeAt).sort((a, b) => a.cubeAt - b.cubeAt)[0];
      if (row && row.cubeAt < game.dueAt) {
        act(game, row.id, { type: "count", value: game.cubes.answer + Number(row.cubeSlip) }, row.cubeAt);
        if (row.cubeSlip) Object.assign(row, { cubeSlip: false, cubeAt: row.cubeAt + 20000 + game.random.int(2000, 9000) });
        continue;
      }
      if (now >= game.dueAt) endCubes(game, game.dueAt);
    } else if (game.phase === "captain") {
      for (const id of captainVoters(game)) {
        const row = playerFor(game, id);
        const squad = squadOf(game, id);
        const best = [...squad.members].sort((a, b) => squad.hits[b] - squad.hits[a] || orderOf(game, a) - orderOf(game, b))[0];
        if (game.phase === "captain" && row.bot && now >= botDueAt(game, row)) act(game, id, { type: "captain", target: best }, now);
      }
      if (game.phase === "captain" && now >= game.dueAt) settleCaptains(game, game.dueAt);
    } else if (game.phase === "garden") {
      if (game.garden.phase === "finished") {
        if (now >= game.dueAt) openVote(game, 8, game.dueAt);
      } else {
        const before = game.garden.turn;
        advanceGarden(game.garden, now);
        syncGarden(game, now, before);
      }
    } else if (game.phase === "token") {
      const lead = playerFor(game, game.ladder[0]);
      const jail = game.ladder.filter(id => zones(game)[id] === "jail");
      if (lead.bot ? now >= botDueAt(game, lead) : now >= game.dueAt) {
        act(game, lead.id, { type: "token", target: lead.bot && jail.length ? game.random.pick(jail) : null }, now);
      }
    } else if (game.child) {
      const mark = childMark(game.child);
      game.child.descriptor.advance?.(game.child.state, now);
      syncChild(game, mark, now);
    }
    if (turn === game.turn) break;
  }
}

function leave(game, id, now) {
  const player = playerFor(game, id);
  if (!player || player.left || game.phase === "finished") return;
  player.left = true;
  game.gone.unshift(id);
  if (alive(game).length < 2) return settleMatch(game, now);
  if (game.phase === "vote") {
    if (!waiting(game).length) settleVote(game, now);
  } else if (game.phase === "cubes") {
    if (cubeLeft(game).length <= 1) endCubes(game, now);
  } else if (game.phase === "captain") {
    if (!captainVoters(game).length) settleCaptains(game, now);
  } else if (game.phase === "garden") {
    const before = game.garden.turn;
    leaveGarden(game.garden, id, now);
    syncGarden(game, now, before);
  } else if (game.phase === "token") {
    const lead = game.ladder[0];
    game.ladder = game.ladder.filter(other => other !== id);
    if (id === lead || !game.ladder.some(other => zones(game)[other] === "jail")) settleMatch(game, now);
  } else if (game.child) {
    const mark = childMark(game.child);
    game.child.descriptor.leave?.(game.child.state, id, now);
    syncChild(game, mark, now);
  }
}

const cardHelp = {
  0: "선택 10번과 미니게임 4개를 차례로 진행해요. 선택지와 미니게임 규칙은 차례가 올 때 공개되고, 승점이 바뀔 때마다 모두의 누적 승점이 공개돼요.",
  1: "네모 세기: 문제 판에서 숫자 합이 타깃 넘버가 되는 네모의 개수를 세고, 버저를 누른 뒤 10초 안에 답해요. 틀리면 그 문제에서 우리 팀은 다시 답할 수 없어요. 두 번 맞히면 승리 팀이 되어 빠지고, 승리 팀이 전체의 절반이 되면 끝나요. 문제마다 5분.",
  4: "잔디 깔기: 114칸 공원에 3·4·6·7·9·11·13번 잔디 타일 중 하나를 놓아요. 승점이 낮은 사람부터 타일을 공개로 고르고, 번호가 작은 타일부터 놓아요. 놓으면 타일 번호만큼 승점을 얻고, 못 놓으면 0점이에요. 동점과 같은 번호는 우선권 순위가 앞서요.",
  8: "기억 포커부터는 승점이 아니라 순위만으로 탈락이 정해져요.",
  9: "기억 포커: 16장을 20초 동안 본 뒤 공유 카드 3장과 합쳐 가장 높은 족보가 되는 두 장의 자리를 골라요. 맨 아래 두 순위가 탈락 후보로 연승 게임을 하고, 이기면 한 단계씩 올라가요. 새로 맨 아래 두 순위가 된 사람이 다음 도전자가 돼요.",
};

function view(game, id, now) {
  const player = game.players.find(row => row.id === id && !row.left);
  const final = game.phase === "finished" || game.phase === "token";
  const order = game.ladder ?? (game.phase === "poker" ? game.child.state.ladder : standings(game).map(row => row.id));
  const zone = final ? game.zone ?? zones(game) : {};
  // Every vote is cast against the points and the priority order already earned, so the standings stay on the table while
  // a vote is open (public/match-view.js `keep`) and are put away with the other records at every other stage.
  const leaderboard = board(game.ladder || game.phase === "poker" ? "순위" : "승점 현황", 4, [...order, ...game.gone].map((rowId, index) => {
    const row = playerFor(game, rowId);
    const squad = squadOf(game, rowId);
    return cell(`${index + 1}위 ${row.name}`, [row.left ? "나감" : `${row.points}점`,
      game.rank.includes(rowId) && `우선권 ${game.rank.indexOf(rowId) + 1}`, game.awards[rowId] > 0 && `피스 +${game.awards[rowId]}`,
      squad && !final && squad.label + (squad.captain === rowId ? " 대표" : ""), zone[rowId] && zoneNames[zone[rowId]],
      game.phase === "vote" && !row.left && row.choices[game.ballot] !== undefined && "선택 완료"].filter(Boolean).join(" · "),
    rowId === id ? "mint" : "gold");
  }));
  if (game.phase === "vote") Object.assign(leaderboard, { keep: true, style: "standings" });
  const history = board("진행 기록", 2, game.events.slice(-8).map(text => cell(text, null, "paper")));
  const result = { title: "양자택일", phase: game.phase, dueAt: game.dueAt, boards: [leaderboard, history], groups: [] };
  if (game.phase === "vote") {
    const ballot = player && ballotFor(game, game.ballot, player);
    const anyone = ballot ?? ballotFor(game, game.ballot, voters(game)[0] ?? alive(game)[0]);
    result.title = "양자택일 · " + (ballot ?? (game.ballot === 2 ? null : anyone) ?? { title: "선택 3" }).title;
    const chosen = player?.choices[game.ballot];
    if (ballot && chosen === undefined) {
      const pledges = game.ballot === 8 && quota(game).out ? range(pledgeCap(game, id) + 1) : [undefined];
      result.groups.push({ label: "단말기 · 다른 사람에게 보이지 않아요", controls: [
        ...pledges.map(pieces => control(ballot.choices[0] + (pieces === undefined ? "" : ` · 피스 ${pieces}개 내기`),
          { type: "vote", choice: 0, ...(pieces !== undefined && { pieces }) }, ballot.details[0], "gold")),
        control(ballot.choices[1], { type: "vote", choice: 1 }, ballot.details[1], "mint"),
      ] });
    }
    result.help = [cardHelp[game.ballot], ballot?.extra, !player ? "관전 중이에요." : !ballot ? (game.ballot === 2 ? thirdWait[game.third] + " " : "") + "결과를 기다려 주세요." :
      chosen !== undefined ? `'${ballot.choices[chosen]}' 선택 완료. 다른 사람을 기다리고 있어요.` :
        game.ballot === 8 ? `내 피스 ${owned(game, id)}개. 모두 고르면 결과를 공개해요.` : "모두 고르면 결과를 공개해요. 시간이 지나면 자동으로 정해져요."]
      .filter(Boolean).join(" ");
  } else if (game.phase === "cubes") {
    const wait = Math.ceil(((player?.cubeLock ?? 0) - now) / 1000);
    result.title = "양자택일 · 미니게임 1 · 큐브 세기";
    // The same turning cube pile as the Cube Count game: every seat watches one assembly from the moment the stage opened.
    result.cube = { board: game.cubes.board, startedAt: game.dueAt - cubeTime };
    result.help = (!player ? "관전 중이에요. " : player.cube ? `정답! 우선권 ${game.rank.indexOf(id) + 1}위예요. ` :
      wait > 0 ? `오답이에요. ${wait}초 뒤에 다시 입력할 수 있어요. ` : "돌아가는 큐브 더미를 보고 가려진 큐브까지 모두 세어 개수를 입력하세요. 틀리면 20초 동안 입력할 수 없어요. ") +
      `한 명만 남을 때까지 진행하고, 맞힌 순서가 우선권 순위가 돼요. 우선권은 뒤의 동점 상황에서 앞서요. (${game.rank.length}/${alive(game).length}명 정답)`;
    if (player && !player.cube && wait <= 0) result.entry = { label: "큐브 수", type: "number", min: 1, max: 250, action: { type: "count" }, field: "value", submitLabel: "입력" };
  } else if (game.phase === "captain") {
    const squad = player && squadOf(game, id);
    result.title = "양자택일 · 팀 대표 뽑기";
    result.boards.unshift(board("3인 팀", Math.min(3, game.squads.length), game.squads.map(team => cell(`${team.label} · ${team.won ? "승리" : "패배"}`,
      team.members.map(member => `${playerFor(game, member).name} ${team.hits[member]}문제`).join(", "), team.won ? "gold" : "paper"))));
    result.help = "네모 세기에서 기여가 컸던 팀원 한 명을 대표로 뽑아요. 대표는 이어지는 선택 3에서 보상이나 벌점을 다르게 받아요. 표가 갈리면 정답을 더 많이 맞힌 사람, 그다음 우선권 순으로 정해요.";
    if (squad && !squad.votes[id]) result.groups.push({ label: `${squad.label} 대표 투표`, controls: squad.members.map(member =>
      control(playerFor(game, member).name, { type: "captain", target: member }, `정답 ${squad.hits[member]}문제`, member === id ? "mint" : "gold")) });
  } else if (game.phase === "garden") {
    result.garden = gardenView(game.garden, id);
    result.title = "양자택일 · 미니게임 3 · 잔디 깔기";
  } else if (game.phase === "token") {
    result.title = "양자택일 · 연맹의 징표";
    result.help = `1위 ${playerFor(game, game.ladder[0]).name}이(가) 감옥동으로 갈 사람 한 명을 생활동으로 데려올 수 있어요. 그다음 선택 1의 피스를 정산해요.`;
    if (player && id === game.ladder[0]) result.groups.push({ label: "연맹의 징표", controls: [
      ...game.ladder.filter(member => zone[member] === "jail").map(member => control(playerFor(game, member).name, { type: "token", target: member }, "생활동으로 데려오기", "gold")),
      control("쓰지 않기", { type: "token", target: null }, undefined, "paper"),
    ] });
  } else if (game.child) {
    const child = game.child.descriptor.view(game.child.state, id, now);
    const label = { rectangles: "미니게임 2 · ", duel: "선택 3-3 추가 대결 · ", poker: "미니게임 4 · " }[game.phase];
    const boards = [...(child.boards ?? []), ...(game.phase === "poker" ? [] : [leaderboard]), history];
    return { ...child, title: "양자택일 · " + label + child.title, phase: game.phase, boards };
  } else if (game.phase === "finished") {
    result.title = "양자택일 · 최종 결과";
    result.help = `생활동 ${game.result.ranking.filter(member => zone[member] === "life").length}명 · 탈락 ${game.result.eliminated.length}명` +
      (game.prize ? " · 상금의 징표 획득" : "") + ". 선택 1의 피스까지 정산했어요.";
  }
  return result;
}

export const either = { minimumPlayers: 2, create, act, advance, view, leave };
