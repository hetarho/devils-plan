import { botDueAt, botLevel } from "../bot-level.mjs";
import {
  engineGame, step, botDelay, seatFor, seatName, control, group, board, textEntry, numberEntry, publicScores, finish, finishByPoints,
} from "./private-common.mjs";

const coin = ["검정", "흰색"];
const bankFind = (game, id) => game.banks.find(bank => bank.id === id);

function bankNew(game) {
  const bank = { id: game.nextBank++, coins: [1, 1] };
  game.banks.push(bank);
  return bank.id;
}

function bankReset(game, now) {
  game.banks = [];
  const available = game.seats.filter(seat => !seat.left);
  for (const player of available) {
    player.lower = bankNew(game);
    player.upper = null;
  }
  const active = seatFor(game, game.active) ?? available[0];
  game.active = active.id;
  active.upper = bankNew(game);
  game.passed = null;
  game.votes.clear();
  game.deposits = [0, 0];
  step(game, "deposit", now, 45000, botDelay(game));
}

function bankDeposit(game, sender, recipient, now) {
  const added = game.deposits;
  const quantity = added[0] + added[1];
  if (!quantity || quantity > 5 || sender === recipient) return false;
  const bank = bankFind(game, sender.lower);
  bank.coins = bank.coins.map((value, index) => value + added[index]);
  game.passed = bank.id;
  game.messenger = recipient.id;
  game.log.push({ text: `${sender.name} → ${recipient.name} · ${bank.id}번`, detail: `검정 +${added[0]} · 흰색 +${added[1]}` });
  sender.lower = sender.upper;
  sender.upper = null;
  game.deposits = [0, 0];
  game.round += 1;
  step(game, "claim", now, 20000, botDelay(game));
  return true;
}

function bankEndClaim(game, now, disputed) {
  const recipient = seatFor(game, game.messenger);
  const bank = bankFind(game, game.passed);
  if (disputed) {
    const correct = game.claim === bank.coins[game.color];
    const lost = correct ? disputed : recipient;
    lost.points -= 1;
    if (!correct && disputed !== recipient) disputed.points += 1;
    game.log.push({ text: `${disputed.name} · ${correct ? "의심 실패" : "의심 성공"}`,
      detail: `${bank.id}번 개봉 · 검정 ${bank.coins[0]} · 흰색 ${bank.coins[1]}` });
    game.banks = game.banks.filter(item => item.id !== bank.id);
    game.active = lost.id;
    lost.upper = bankNew(game);
  } else {
    game.active = recipient.id;
    recipient.upper = bank.id;
  }
  game.passed = null;
  game.color = 1 - game.color;
  game.claim = null;
  if (game.seats.some(seat => seat.points >= 5)) finishByPoints(game);
  else step(game, "deposit", now, 45000, botDelay(game));
}

function bankAudit(game, id, value, now) {
  if (!game.votes.size || game.votes.has(id) || typeof value !== "string") return false;
  const guesses = value.trim().split(/[\s,]+/);
  if (guesses.length !== game.banks.length || guesses.some(guess => !/^\d+:\d+\/\d+$/.test(guess))) return false;
  const unique = new Map(guesses.map(guess => {
    const [bank, counts] = guess.split(":");
    return [Number(bank), counts.split("/").map(Number)];
  }));
  if (unique.size !== game.banks.length || game.banks.some(bank => !unique.has(bank.id))) return false;
  const correct = game.banks.every(bank => unique.get(bank.id).every((value, index) => value === bank.coins[index]));
  const player = seatFor(game, id);
  player.points += correct ? 3 : -2;
  game.log.push({ text: `${player.name} · 전체 저금통 도전 ${correct ? "성공" : "실패"}`,
    detail: game.banks.map(bank => `${bank.id}번 ${bank.coins.join("/")}`).join(" · ") });
  if (player.points >= 5) finishByPoints(game);
  else bankReset(game, now);
  return true;
}

const banks = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    game.active = game.random.pick(game.seats).id;
    game.color = 0;
    game.votes = new Set();
    game.log = [];
    game.nextBank = 1;
    bankReset(game, options.now);
    return game;
  },
  view(game, id) {
    const own = seatFor(game, id);
    const receiving = game.messenger === id;
    const acting = game.active === id && game.phase === "deposit";
    const groups = [];
    if (acting) {
      groups.push(group("동전 놓기", coin.flatMap((color, index) => [
        control(`${color} +`, { type: "coin", index, delta: 1 }, index ? "gold" : "ink"),
        control(`${color} −`, { type: "coin", index, delta: -1 }, index ? "gold" : "ink"),
      ])));
      if (game.deposits.some(Boolean)) groups.push(group("저금통 건네기", game.seats.filter(seat => !seat.left && seat.id !== id)
        .map(seat => control(`${seat.name}에게 건네기`, { type: "pass", to: seat.id }, "blue"))));
    }
    if (game.phase === "challenge" && !receiving) groups.push(group("판정", [control("의심 버저", { type: "challenge" }, "red")]));
    if (own && game.phase !== "finished") groups.push(group(`리셋 ${game.votes.size}표`, [
      control(game.votes.has(id) ? "리셋 표 취소" : "리셋 요청", { type: "vote" }),
    ]));
    const showClaim = game.phase === "challenge";
    return {
      title: game.phase === "deposit" ? `${seatName(game, game.active)}의 동전 투입` :
        game.phase === "claim" ? `${seatName(game, game.messenger)} · ${coin[game.color]} 동전 선언` :
          game.phase === "challenge" ? `의심할 시간 · ${coin[game.color]} ${game.claim}개 선언` : "저금통 정산",
      phase: game.phase, dueAt: game.dueAt,
      help: "통 안의 개수는 개봉할 때만 보입니다. 전달 기록을 기억하고 틀린 선언에 의심을 제기하세요.",
      boards: [publicScores(game), board("선반의 저금통", Math.min(4, game.seats.length), game.seats.filter(seat => !seat.left).map(seat => ({
        text: seat.name, detail: [seat.lower ? `아래 ${seat.lower}번` : null, seat.upper ? `위 ${seat.upper}번` : null].filter(Boolean).join(" · "), tone: "gold",
      }))),
      ...(game.passed != null ? [board("전달된 저금통", 1, [{ text: `${game.passed}번`, detail: showClaim ? `${coin[game.color]} ${game.claim}개 선언` : "내용 비공개" }])] : []),
      ...(acting ? [board("내 투입 트레이", 2, coin.map((color, index) => ({ text: color, detail: `${game.deposits[index]}개` })))] : []),
      board("공개 전달 기록", 1, game.log.slice(-9))],
      groups, entry: receiving && game.phase === "claim" ? numberEntry(`${coin[game.color]} 동전 수`, { type: "claim" }, "개수 선언", 0, 1000) :
        own && game.phase !== "finished" && game.votes.size && !game.votes.has(id) ?
          textEntry("전체 도전 · 번호:검정/흰색", { type: "audit" }, "전체 저금통 도전", 100) : undefined,
    };
  },
  act(game, id, move, now) {
    const own = seatFor(game, id);
    if (!move || !own || game.phase === "finished") return false;
    if (move.type === "vote") {
      if (game.votes.has(id)) game.votes.delete(id);
      else game.votes.add(id);
      if (game.votes.size >= Math.max(2, game.seats.filter(seat => !seat.left).length - 1)) {
        game.log.push({ text: "리셋 투표 가결", detail: "모든 저금통 교체" });
        bankReset(game, now);
      }
      return true;
    }
    if (move.type === "audit") return bankAudit(game, id, move.value, now);
    if (game.phase === "deposit" && game.active === id) {
      if (move.type === "coin" && [0, 1].includes(move.index) && [-1, 1].includes(move.delta)) {
        const next = game.deposits[move.index] + move.delta;
        if (next < 0 || next + game.deposits[1 - move.index] > 5) return false;
        game.deposits[move.index] = next;
        return true;
      }
      if (move.type === "pass") {
        const to = seatFor(game, move.to);
        return !!to && bankDeposit(game, own, to, now);
      }
    } else if (game.phase === "claim" && game.messenger === id && move.type === "claim" &&
        Number.isInteger(move.value) && move.value >= 0 && move.value <= 1000) {
      game.claim = move.value;
      game.checkedBy = new Set();
      game.log.push({ text: `${own.name} · ${coin[game.color]} ${move.value}개 선언` });
      step(game, "challenge", now, 10000, botDelay(game));
      return true;
    } else if (game.phase === "challenge" && game.messenger !== id && move.type === "challenge") {
      bankEndClaim(game, now, own);
      return true;
    }
    return false;
  },
  advance(game, now) {
    if (game.phase === "finished") return;
    if (game.phase === "deposit") {
      const actor = seatFor(game, game.active);
      if (now >= game.dueAt || (actor?.bot && now >= botDueAt(game, actor))) {
        if (!game.deposits.some(Boolean)) game.deposits[game.random.int(0, 1)] = game.random.int(1, 4);
        const peer = game.random.pick(game.seats.filter(seat => !seat.left && seat !== actor));
        bankDeposit(game, actor, peer, now);
      }
    } else if (game.phase === "claim") {
      const actor = seatFor(game, game.messenger);
      if (now >= game.dueAt || (actor?.bot && now >= botDueAt(game, actor))) {
        const trueCount = bankFind(game, game.passed).coins[game.color];
        const miss = game.random.int(1, 5) <= (botLevel(actor, game.botDifficulty) === "hard" ? 1 : 3);
        banks.act(game, actor.id, { type: "claim", value: trueCount + Number(miss) }, now);
      }
    } else if (game.phase === "challenge") {
      const ready = game.seats.filter(seat => seat.bot && !seat.left && seat.id !== game.messenger &&
        !game.checkedBy.has(seat.id) && now >= botDueAt(game, seat));
      ready.sort((a, b) => botDueAt(game, a) - botDueAt(game, b));
      const wrong = bankFind(game, game.passed).coins[game.color] !== game.claim;
      for (const bot of ready) {
        game.checkedBy.add(bot.id);
        const level = botLevel(bot, game.botDifficulty);
        const chance = wrong ? { easy: 2, normal: 3, hard: 4 }[level] : Number(level === "easy");
        if (game.random.int(1, 4) <= chance) {
          bankEndClaim(game, botDueAt(game, bot), bot);
          return;
        }
      }
      if (now >= game.dueAt) bankEndClaim(game, game.dueAt);
    }
  },
  leave(game, id, now) {
    const player = seatFor(game, id);
    if (!player) return;
    player.left = true;
    if (game.seats.filter(seat => !seat.left).length <= 1) finish(game, Object.fromEntries(game.seats.map(seat => [seat.id, Number(!seat.left)])));
    else bankReset(game, now);
  },
};

export const infoMatches = { "coin-trace": banks };
