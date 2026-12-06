import { botDueAt, botLevel, levelTable } from "../bot-level.mjs";
import {
  engineGame, step, botDelay, seatFor, seatName, control, group, board, numberEntry,
} from "./private-common.mjs";

const coin = ["검정", "흰색"];
// Broadcast values: finish check at 5 points, 20 s answer, 10 s doubt window, first place takes 3 pieces.
const target = 5, claimTime = 20000, doubtTime = 10000, prize = 3;
// The rule card gives no limit for these steps; the site caps them so an idle seat cannot stall the table.
const depositTime = 45000, dareTime = 15000, reciteTime = 90000;
// Bot memory: odds that hearing a deposit blurs one remembered bank, that the bot notices the blur, and that it bluffs anyway.
// Expert slips at half the hard rate, so an all-bot table still scores: points only come from mistakes. Beginner sits half
// a step below easy; a full step left all-beginner tables failing challenges until no seat could reach the target.
const slip = levelTable({ beginner: .27, easy: .22, normal: .21, hard: .06, expert: .03 });
const aware = levelTable({ beginner: .74, easy: .8, normal: .92, hard: 1, expert: 1 });
const gamble = levelTable({ beginner: .13, easy: .1, normal: .04, hard: 0, expert: 0 });
// Deposits in play before a bot that lost count starts pressing the reset button.
const weary = levelTable({ beginner: 3, easy: 4, normal: 6, hard: 9, expert: 12 });

const present = game => game.seats.filter(seat => !seat.left);
const bankFind = (game, id) => game.banks.find(bank => bank.id === id);
const inPlay = game => [...game.banks].sort((a, b) => a.id - b.id);
const resetNeed = game => Math.max(1, present(game).length - 1);
const running = game => ["deposit", "claim", "challenge"].includes(game.phase);
const chance = (game, odds) => game.random.int(1, 1000) <= odds * 1000;
const level = (game, seat) => botLevel(seat, game.botDifficulty);
const bots = game => present(game).filter(seat => seat.bot);
const hazy = seat => [...seat.mind.values()].filter(memory => memory.hazy).length;

function bankNew(game) {
  const bank = { id: game.nextBank++, coins: [1, 1], load: 0 };
  game.banks.push(bank);
  for (const seat of bots(game)) seat.mind.set(bank.id, { coins: [1, 1], hazy: false });
  return bank.id;
}

// Rule steps 3–4: from the lead player in draw order everyone takes the next number, the lead also gets the last one on top.
function bankDeal(game, now) {
  const order = game.order.map(id => seatFor(game, id)).filter(Boolean);
  const first = Math.max(0, order.findIndex(seat => seat.id === game.lead));
  game.banks = [];
  game.nextBank = 1;
  for (const seat of bots(game)) seat.mind = new Map();
  for (const seat of [...order.slice(first), ...order.slice(0, first)]) {
    seat.lower = bankNew(game);
    seat.upper = null;
  }
  order[first].upper = bankNew(game);
  game.lead = game.active = order[first].id;
  game.passed = game.messenger = game.claim = game.said = game.darer = null;
  game.votes.clear();
  game.deposits = [0, 0];
  step(game, "deposit", now, depositTime, botDelay(game));
}

function bankEnd(game, scored) {
  const seats = game.seats.filter(seat => !seat.house);
  const stay = seats.filter(seat => !seat.left).sort((a, b) => b.points - a.points);
  const gone = seats.filter(seat => seat.left).sort((a, b) => b.leftAt - a.leftAt);
  const top = stay[0]?.points ?? 0;
  const bottom = stay.at(-1)?.points ?? 0;
  const leaders = stay.filter(seat => seat.points === top);
  game.phase = "finished";
  game.turn += 1;
  game.dueAt = undefined;
  game.result = {
    scores: Object.fromEntries(seats.map(seat => [seat.id, seat.left ? 0 : top === bottom ? 1 : (seat.points - bottom) / (top - bottom)])),
    messages: Object.fromEntries(seats.map(seat => [seat.id, seat.left ? "자리를 비워 최하위예요." : `최종 ${seat.points}점`])),
    ranking: [...stay, ...gone].map(seat => seat.id),
    ...(scored && { pieces: Object.fromEntries(leaders.map(seat => [seat.id, Math.floor(prize / leaders.length)])) }),
  };
}

// Rule 13: once somebody holds 5 points the table ends only when exactly one player is last.
function bankSettled(game) {
  const points = present(game).map(seat => seat.points);
  const low = Math.min(...points);
  if (Math.max(...points) < target || points.filter(value => value === low).length !== 1) return false;
  bankEnd(game, true);
  return true;
}

function bankPass(game, sender, recipient, now) {
  const added = game.deposits;
  const quantity = added[0] + added[1];
  if (quantity < 1 || quantity > 5 || sender === recipient) return false;
  const bank = bankFind(game, sender.lower);
  bank.coins = bank.coins.map((value, index) => value + added[index]);
  bank.load += 1;
  for (const seat of bots(game)) botHears(game, seat, bank, added);
  sender.lower = sender.upper;
  sender.upper = null;
  recipient.upper = bank.id;
  game.passed = bank.id;
  game.messenger = recipient.id;
  game.said = { from: sender.id, to: recipient.id, bank: bank.id, added: [...added] };
  game.deposits = [0, 0];
  game.claim = null;
  game.round += 1;
  step(game, "claim", now, claimTime, botDelay(game));
  return true;
}

function bankClaim(game, value, now) {
  game.claim = value;
  game.heard = new Set();
  step(game, "challenge", now, doubtTime, botDelay(game));
}

function bankJudge(game, now, doubter) {
  const recipient = seatFor(game, game.messenger);
  const bank = bankFind(game, game.passed);
  let next = recipient;
  if (doubter) {
    const success = game.claim !== bank.coins[game.color];
    next = success ? recipient : doubter;
    next.points -= 1;
    if (success) doubter.points += 1;
    game.opened = { bank: bank.id, coins: [...bank.coins], doubter: doubter.id, target: recipient.id, color: game.color, claim: game.claim, success };
    game.banks = game.banks.filter(item => item !== bank);
    game.said = null;
    for (const seat of bots(game)) seat.mind.delete(bank.id);
    recipient.upper = null;
    next.upper = bankNew(game);
    game.lead = next.id;
  }
  game.active = next.id;
  game.passed = game.messenger = game.claim = null;
  game.color = 1 - game.color;
  if (!bankSettled(game)) step(game, "deposit", now, depositTime, botDelay(game));
}

// Rule 12: the third request fixes the reset, but whoever did not press may first dare to name every coin.
function bankHold(game, now) {
  game.daring = present(game).filter(seat => !game.votes.has(seat.id)).map(seat => seat.id);
  game.declined = new Set();
  if (game.daring.length) step(game, "reset", now, dareTime, botDelay(game));
  else bankDeal(game, now);
}

function bankDare(game, seat, now) {
  game.darer = seat.id;
  game.recital = [];
  step(game, "recite", now, reciteTime, botDelay(game));
}

function bankDared(game, now) {
  const darer = seatFor(game, game.darer);
  const truth = inPlay(game).flatMap(bank => bank.coins);
  const success = game.recital.length === truth.length && truth.every((value, index) => value === game.recital[index]);
  darer.points += success ? 3 : -2;
  game.opened = { darer: darer.id, success, banks: inPlay(game).map(({ id, coins }) => ({ id, coins: [...coins] })) };
  if (!bankSettled(game)) bankDeal(game, now);
}

// A bot adds what it hears, but now and then one remembered count drifts by a coin; it only sometimes notices.
function botHears(game, seat, bank, added) {
  const heard = seat.mind.get(bank.id);
  heard.coins = heard.coins.map((value, index) => value + added[index]);
  if (!chance(game, slip[level(game, seat)])) return;
  const blurred = seat.mind.get(game.random.pick(game.banks.filter(item => item.load)).id);
  const tint = game.random.int(0, 1);
  blurred.coins[tint] += blurred.coins[tint] > 1 && game.random.int(0, 1) ? -1 : 1;
  if (chance(game, aware[level(game, seat)])) blurred.hazy = true;
}

// A bot that knows its memory slipped asks for a reset once enough coins are in play to have confused the others too.
function botVotes(game, now) {
  const burden = game.banks.reduce((total, bank) => total + bank.load, 0);
  for (const seat of bots(game)) {
    if (game.votes.has(seat.id) || seat.mulled === game.turn || now < botDueAt(game, seat)) continue;
    seat.mulled = game.turn;
    if (hazy(seat) && burden >= weary[level(game, seat)] && game.random.int(0, 1)) banks.act(game, seat.id, { type: "vote" }, now);
    if (game.phase !== "deposit") return true;
  }
  return false;
}

const banks = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    game.order = game.random.shuffle(game.seats.map(seat => seat.id));
    game.lead = game.order[0];
    game.color = 0;
    game.votes = new Set();
    game.departures = 0;
    bankDeal(game, options.now);
    return game;
  },
  view(game, id) {
    const own = seatFor(game, id);
    const { phase, opened, said } = game;
    const seats = game.order.map(seat => seatFor(game, seat)).filter(Boolean);
    const acting = own && phase === "deposit" && game.active === id;
    const answering = own && phase === "claim" && game.messenger === id;
    const reciting = own && phase === "recite" && game.darer === id;
    const quantity = game.deposits[0] + game.deposits[1];
    const turn = phase === "deposit" ? game.active : phase === "claim" ? game.messenger : phase === "recite" ? game.darer : null;
    const spoken = game.claim === null ? "대답 없음" : `${coin[game.color]} ${game.claim}개`;
    const slot = (bank, place) => bank ? {
      text: `${bank}번`, detail: place, tone: bank === game.passed ? "red" : "amber",
    } : { detail: place, tone: "empty" };
    const groups = [];
    if (acting) {
      groups.push(group(`아래 칸 ${own.lower}번에 넣을 동전 · ${quantity}/5개`, coin.flatMap((color, index) => [
        control(`${color} +`, { type: "coin", index, delta: 1 }, index ? "gold" : "ink", `${game.deposits[index]}개`),
        control(`${color} −`, { type: "coin", index, delta: -1 }, index ? "gold" : "ink"),
      ])));
      if (quantity) groups.push(group("넣은 개수를 알리고 건네기", seats.filter(seat => seat !== own)
        .map(seat => control(`${seat.name}에게 건네기`, { type: "pass", to: seat.id }, "blue"))));
    }
    if (own && phase === "challenge" && game.messenger !== id && !game.heard.has(id)) groups.push(group("의심 선언", [
      control("의심 버저", { type: "challenge" }, "red", "성공 +1 · 실패 −1"), control("의심하지 않기", { type: "trust" }),
    ]));
    if (own && phase === "reset" && game.daring.includes(id) && !game.declined.has(id)) groups.push(group("리셋 전 도전", [
      control("도전 버저", { type: "dare" }, "red", "성공 +3 · 실패 −2"), control("도전하지 않기", { type: "decline" }),
    ]));
    if (own && running(game)) groups.push(group(`리셋 신청 ${game.votes.size}/${resetNeed(game)}명`, [game.votes.has(id) ?
      { label: "리셋 신청함", disabled: true } : control("리셋 버튼", { type: "vote" })]));
    const spot = reciting ? game.recital.length : 0;
    const asked = reciting ? inPlay(game)[spot >> 1] : null;
    return {
      title: phase === "deposit" ? `${seatName(game, game.active)} · 아래 칸 저금통에 동전 넣기 · 다음 질문은 ${coin[game.color]}` :
        phase === "claim" ? `${seatName(game, game.messenger)} · ${game.passed}번의 ${coin[game.color]} 동전 수 대답` :
          phase === "challenge" ? `의심할 시간 · ${game.passed}번 ${spoken}` :
            phase === "reset" ? "리셋 확정 · 누르지 않은 사람의 도전 기회" :
              phase === "recite" ? `${seatName(game, game.darer)}의 도전 · 모든 저금통 맞히기` : "저금통 정산",
      phase, dueAt: game.dueAt,
      help: phase === "finished" ? "마지막 점수와 순위예요." :
        "넣은 동전은 건넬 때 한 번만 알려 줘요. 기록이 남지 않으니 저금통마다 흑백 개수를 외워 두세요. 메모와 동전으로 세기는 금지예요.",
      boards: [
        board("테이블 · 위 칸과 아래 칸", seats.length, [
          ...seats.map(seat => ({
            text: seat.name, tone: seat.id === turn ? "gold" : "blue",
            detail: [`${seat.points}점`, seat.id === game.lead ? "선" : null, seat.id === turn ? "차례" : null,
              game.votes.has(seat.id) ? "리셋 신청" : null].filter(Boolean).join(" · "),
          })),
          ...seats.map(seat => slot(seat.upper, "위 칸")),
          ...seats.map(seat => slot(seat.lower, "아래 칸")),
        ]),
        ...(said ? [board("방금 건넨 저금통", 1, [{
          text: `${seatName(game, said.from)} → ${seatName(game, said.to)} · ${said.bank}번`,
          detail: `검정 ${said.added[0]}개 · 흰색 ${said.added[1]}개 넣음`,
        }])] : []),
        ...(phase === "challenge" ? [board("대답", 1, [{ text: `${seatName(game, game.messenger)} · ${game.passed}번`, detail: spoken, tone: "red" }])] : []),
        ...(phase === "recite" ? [board("도전 대답", Math.min(5, game.banks.length), inPlay(game).map((bank, index) => ({
          text: `${bank.id}번`, detail: coin.map((color, tint) => `${color} ${game.recital[index * 2 + tint] ?? "?"}`).join(" · "),
        })))] : []),
        ...(opened?.bank ? [board("최근 개봉", 1, [{
          text: `${opened.bank}번 · 검정 ${opened.coins[0]}개 · 흰색 ${opened.coins[1]}개`,
          detail: `${seatName(game, opened.target)} 대답 ${opened.claim === null ? "없음" : `${coin[opened.color]} ${opened.claim}개`} · ${seatName(game, opened.doubter)} 의심 ${opened.success ? "성공" : "실패"}`,
        }])] : []),
        ...(opened?.darer ? [board(`${seatName(game, opened.darer)} 도전 ${opened.success ? "성공 +3" : "실패 −2"} · 리셋 전 저금통`, Math.min(5, opened.banks.length),
          opened.banks.map(bank => ({ text: `${bank.id}번`, detail: `검정 ${bank.coins[0]} · 흰색 ${bank.coins[1]}` })))] : []),
      ],
      groups,
      entry: answering ? numberEntry(`${game.passed}번 저금통의 ${coin[game.color]} 동전 수`, { type: "claim" }, "개수 대답", 0, 999) :
        reciting ? numberEntry(`${asked.id}번 저금통 · ${coin[spot & 1]} 동전 수 (${spot + 1}/${game.banks.length * 2})`, { type: "count" }, "말하기", 0, 999) : undefined,
      ...(game.result && { results: game.result.ranking.map((seat, index) => `${index + 1}위 ${seatName(game, seat)} · ${game.result.messages[seat]}`) }),
    };
  },
  act(game, id, move, now, reject = () => false) {
    const own = seatFor(game, id);
    if (!move || !own || game.phase === "finished") return false;
    const { phase } = game;
    const amount = Number.isInteger(move.value) && move.value >= 0 && move.value <= 999;
    if (move.type === "vote") {
      if (!running(game) || game.votes.has(id)) return reject("이 판에는 이미 투표했거나 지금은 투표할 수 없어요.");
      game.votes.add(id);
      if (game.votes.size >= resetNeed(game)) bankHold(game, now);
      return true;
    }
    if (phase === "deposit" && game.active === id) {
      if (move.type === "coin" && [0, 1].includes(move.index) && [-1, 1].includes(move.delta)) {
        const next = game.deposits[move.index] + move.delta;
        if (next < 0 || next + game.deposits[1 - move.index] > 5) return reject("저금통에 넣을 동전은 합쳐서 최대 다섯 개예요.");
        game.deposits[move.index] = next;
        return true;
      }
      if (move.type === "pass") {
        const to = seatFor(game, move.to);
        return (!!to && bankPass(game, own, to, now)) || reject("동전 한 개 이상을 넣고 다른 참가자를 골라 주세요.");
      }
    } else if (phase === "claim" && game.messenger === id && move.type === "claim" && amount) {
      bankClaim(game, move.value, now);
      return true;
    } else if (phase === "claim" && game.messenger === id && move.type === "claim") {
      return reject("전달할 동전 수는 0~999 사이의 정수로 입력해 주세요.");
    } else if (phase === "challenge" && game.messenger !== id && !game.heard.has(id)) {
      if (move.type === "challenge") bankJudge(game, now, own);
      else if (move.type === "trust") {
        game.heard.add(id);
        if (present(game).every(seat => seat.id === game.messenger || game.heard.has(seat.id))) bankJudge(game, now);
      } else return false;
      return true;
    } else if (phase === "reset" && game.daring.includes(id) && !game.declined.has(id)) {
      if (move.type === "dare") bankDare(game, own, now);
      else if (move.type === "decline") {
        game.declined.add(id);
        if (game.daring.every(seat => game.declined.has(seat))) bankDeal(game, now);
      } else return false;
      return true;
    } else if (phase === "recite" && game.darer === id && move.type === "count" && amount) {
      game.recital.push(move.value);
      game.turn += 1;
      if (game.recital.length === game.banks.length * 2) bankDared(game, now);
      return true;
    } else if (phase === "recite" && game.darer === id && move.type === "count") {
      return reject("기억한 동전 수는 0~999 사이의 정수로 입력해 주세요.");
    }
    return false;
  },
  advance(game, now) {
    const { phase } = game;
    if (phase === "deposit") {
      if (botVotes(game, now)) return;
      const actor = seatFor(game, game.active);
      if (now < game.dueAt && !(actor.bot && now >= botDueAt(game, actor))) return;
      const others = present(game).filter(seat => seat !== actor);
      if (actor.bot || !game.deposits.some(Boolean)) {
        const quantity = actor.bot ? game.random.int(1, 5) : 1;
        const black = game.random.int(0, quantity);
        game.deposits = [black, quantity - black];
      }
      const ahead = Math.max(...others.map(seat => seat.points));
      bankPass(game, actor, game.random.pick(actor.bot && game.random.int(0, 1) ? others.filter(seat => seat.points === ahead) : others), now);
    } else if (phase === "claim") {
      const actor = seatFor(game, game.messenger);
      if (actor.bot && now >= botDueAt(game, actor)) bankClaim(game, actor.mind.get(game.passed).coins[game.color], now);
      else if (now >= game.dueAt) bankClaim(game, null, now);
    } else if (phase === "challenge") {
      const judges = present(game).filter(seat => seat.id !== game.messenger);
      const ready = game.random.shuffle(judges.filter(seat => seat.bot && !game.heard.has(seat.id) && now >= botDueAt(game, seat)))
        .sort((a, b) => botDueAt(game, a) - botDueAt(game, b));
      for (const bot of ready) {
        game.heard.add(bot.id);
        const memory = bot.mind.get(game.passed);
        if (memory.coins[game.color] !== game.claim && (game.claim === null || !memory.hazy || chance(game, gamble[level(game, bot)]))) {
          bankJudge(game, now, bot);
          return;
        }
      }
      if (now >= game.dueAt || judges.every(seat => game.heard.has(seat.id))) bankJudge(game, now);
    } else if (phase === "reset") {
      const ready = game.daring.map(seat => seatFor(game, seat))
        .filter(seat => seat?.bot && !game.declined.has(seat.id) && now >= botDueAt(game, seat));
      for (const bot of ready) {
        if (!hazy(bot) || chance(game, gamble[level(game, bot)])) {
          bankDare(game, bot, now);
          return;
        }
        game.declined.add(bot.id);
      }
      if (now >= game.dueAt || game.daring.every(seat => game.declined.has(seat))) bankDeal(game, now);
    } else if (phase === "recite") {
      const darer = seatFor(game, game.darer);
      if (darer.bot && now >= botDueAt(game, darer)) {
        game.recital = inPlay(game).flatMap(bank => darer.mind.get(bank.id).coins);
        bankDared(game, now);
      } else if (now >= game.dueAt) bankDared(game, now);
    }
  },
  leave(game, id, now) {
    const player = seatFor(game, id);
    if (!player || game.phase === "finished") return;
    player.left = true;
    player.leftAt = game.departures += 1;
    if (present(game).length <= 1) bankEnd(game, false);
    else if (!bankSettled(game)) bankDeal(game, now);
  },
};

export const infoMatches = { "coin-trace": banks };
