import { botLevel, botDueAt, scheduleBots } from "../bot-level.mjs";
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

const wordTopics = [
  ["기상", "우산", "소나기", "장마", "물웅덩이", "이슬", "안개", "무지개", "비옷", "천둥"],
  ["서점", "소설", "책갈피", "도서관", "출판", "책장", "작가", "책방", "표지", "독서"],
  ["산책", "공원", "오솔길", "벤치", "나무", "낙엽", "분수", "화단", "잔디", "연못"],
  ["항해", "등대", "닻", "돛단배", "항구", "파도", "해안", "선장", "부두", "섬"],
  ["미술", "액자", "붓", "수채화", "이젤", "전시", "전시장", "물감", "그림", "스케치"],
  ["구름", "비행기", "공항", "활주로", "조종사", "여권", "수하물", "터미널", "탑승권", "하늘"],
  ["시장", "과일", "채소", "장바구니", "가격표", "저울", "가게", "동전", "좌판", "영수증"],
  ["기차", "철도", "승강장", "레일", "전철", "침대칸", "터널", "시간표", "기관차", "승차권"],
  ["악보", "음계", "피아노", "합창", "박자", "리듬", "오선", "관현악", "연주", "화음"],
  ["부엌", "주전자", "냄비", "국자", "도마", "수저", "앞치마", "접시", "찬장", "식탁"],
  ["천체", "별자리", "달력", "태양", "궤도", "달", "혜성", "운석", "망원경", "별빛"],
  ["눈송이", "장갑", "목도리", "썰매", "난로", "눈사람", "고드름", "얼음", "동상", "눈밭"],
];
const dictionary = wordTopics.flat();
const term = value => typeof value === "string" ? value.normalize("NFC").trim() : "";
const distance = (a, b) => {
  if (a === b) return 100;
  const shared = wordTopics.find(row => row.includes(a) && row.includes(b));
  if (shared) return 99 - Math.min(13, Math.abs(shared.indexOf(a) - shared.indexOf(b)) * 2);
  const letters = [...new Set(a)].filter(letter => b.includes(letter)).length;
  return 14 + letters * 9;
};

function nextSpeaker(game, now) {
  const next = game.schedule.shift();
  if (!next) {
    finishByPoints(game);
    return;
  }
  if (!seatFor(game, next.id)) {
    nextSpeaker(game, now);
    return;
  }
  game.round = next.multiplier;
  game.speaker = next.id;
  game.multiplier = next.multiplier;
  game.offers = game.random.shuffle(dictionary).slice(0, 5);
  game.secret = null;
  game.hints = [];
  game.guesses = {};
  game.stage = 1;
  step(game, "envelope", now, 45000, botDelay(game));
}

function wordSelect(game, value, now) {
  game.secret = value;
  step(game, "hints", now, 150000, botDelay(game));
}

function wordGuessing(game, now) {
  if (!game.hints.length) {
    const family = wordTopics.find(list => list.includes(game.secret));
    const word = game.random.pick(family.filter(value => value !== game.secret));
    game.hints.push({ word, similarity: distance(word, game.secret) });
  }
  step(game, "guesses", now, 55000, botDelay(game));
}

function wordScore(game, now) {
  const found = game.seats.filter(seat => !seat.left && seat.id !== game.speaker && game.guesses[seat.id] === game.secret);
  const hit = found.length > 0;
  if (hit) for (const seat of found) seat.points += game.multiplier;
  else seatFor(game, game.speaker).points += game.stage * game.multiplier;
  game.history.push({ text: `${game.stage}단계 · ${hit ? found.map(seat => seat.name).join(", ") + " 정답" : "정답자 없음"}`,
    detail: game.seats.filter(seat => seat.id !== game.speaker && !seat.left).map(seat => `${seat.name} ${game.guesses[seat.id] || "—"}`).join(" · ") });
  game.showSecret = hit || game.stage === 3;
  step(game, "scored", now, 6500);
}

function automaticHint(game) {
  const family = wordTopics.find(list => list.includes(game.secret));
  const available = family.filter(word => word !== game.secret && !game.hints.some(hint => hint.word === word));
  return game.random.pick(available);
}

const words = {
  minimumPlayers: 2,
  create(options) {
    const game = engineGame(options, true);
    game.schedule = [1, 2].flatMap(multiplier => game.random.shuffle(game.seats).map(seat => ({ id: seat.id, multiplier })));
    game.history = [];
    nextSpeaker(game, options.now);
    return game;
  },
  view(game, id) {
    const speaker = game.speaker === id;
    const own = seatFor(game, id);
    const available = game.secret && wordTopics.find(list => list.includes(game.secret))
      .filter(word => word !== game.secret && !game.hints.some(hint => hint.word === word));
    const canDraft = speaker && game.phase === "hints";
    const canGuess = !speaker && own && game.phase === "guesses" && !Object.hasOwn(game.guesses, id);
    return {
      title: game.phase === "envelope" ? `${seatName(game, game.speaker)}의 단어 봉투` :
        game.phase === "hints" ? `${game.stage}단계 · ${seatName(game, game.speaker)}의 힌트` :
          game.phase === "guesses" ? "힌트를 읽고 단어를 추리하세요" : game.showSecret ? `공개 단어 · ${game.secret}` : "공개 판정",
      phase: game.phase, dueAt: game.dueAt,
      help: `이번 차례는 ${game.multiplier}배 점수입니다. 힌트의 유사도는 단어 분류와 관련성을 기준으로 계산합니다.`,
      boards: [publicScores(game),
        ...(speaker && game.secret ? [board("내 비밀 단어", 1, [{ text: game.secret, tone: "gold" }])] : []),
        ...(game.hints.length ? [board("공개 유사도 단말", 3, game.hints.map(hint => ({ text: hint.word, detail: `${hint.similarity}%`, tone: "mint" })))] : []),
        ...(game.history.length ? [board("공개 추리 기록", 1, game.history.slice(-5))] : [])],
      groups: game.phase === "envelope" && speaker ? [group("봉투에서 고르기", game.offers.map(word => control(word, { type: "choose", value: word }, "gold")))] :
        canDraft ? [group("힌트 후보", available.map(word => control(word, { type: "hint", value: word }, "blue"))),
          ...(game.hints.length ? [group("힌트 공개 마치기", [control("추리 시작", { type: "open" }, "gold")])] : [])] : [],
      entry: canDraft ? textEntry("힌트 단어", { type: "hint" }, "유사도 공개") :
        canGuess ? textEntry("추리한 단어", { type: "guess" }, "뒤집어서 놓기") : undefined,
    };
  },
  act(game, id, move, now) {
    if (!move || !seatFor(game, id)) return false;
    const value = term(move.value);
    const speaker = id === game.speaker;
    if (game.phase === "envelope" && speaker && move.type === "choose" && game.offers.includes(value)) {
      game.showSecret = false;
      wordSelect(game, value, now);
      return true;
    }
    if (game.phase === "hints" && speaker) {
      if (move.type === "open" && game.hints.length) {
        wordGuessing(game, now);
        return true;
      }
      if (move.type !== "hint" || !/^[가-힣]{1,15}$/.test(value) || value === game.secret || game.hints.some(hint => hint.word === value)) return false;
      const similarity = distance(value, game.secret);
      game.hints.push({ word: value, similarity });
      if (similarity >= 95 || game.hints.length >= 10) wordGuessing(game, now);
      return true;
    }
    if (game.phase === "guesses" && !speaker && move.type === "guess" && !Object.hasOwn(game.guesses, id) && /^[가-힣]{1,15}$/.test(value)) {
      game.guesses[id] = value;
      if (game.seats.every(seat => seat.left || seat.id === game.speaker || Object.hasOwn(game.guesses, seat.id))) wordScore(game, now);
      return true;
    }
    return false;
  },
  advance(game, now) {
    if (game.phase === "finished") return;
    const speaker = seatFor(game, game.speaker);
    if (!speaker) {
      nextSpeaker(game, now);
      return;
    }
    if (game.phase === "envelope" && (now >= game.dueAt || (speaker.bot && now >= botDueAt(game, speaker)))) {
      words.act(game, speaker.id, { type: "choose", value: game.random.pick(game.offers) }, now);
    } else if (game.phase === "hints") {
      if (now >= game.dueAt) wordGuessing(game, now);
      else if (speaker.bot && now >= botDueAt(game, speaker)) {
        const value = automaticHint(game);
        if (value) words.act(game, speaker.id, { type: "hint", value }, now);
        else wordGuessing(game, now);
        scheduleBots(game, now, botDelay(game));
      }
    } else if (game.phase === "guesses") {
      if (now >= game.dueAt) wordScore(game, now);
      else {
        const hints = game.hints;
        const candidates = dictionary.filter(word => hints.every(hint => distance(hint.word, word) === hint.similarity));
        const feasible = candidates.length ? candidates : dictionary;
        for (const bot of game.seats.filter(seat => seat.bot && !seat.left && seat.id !== game.speaker && !Object.hasOwn(game.guesses, seat.id))) {
          if (now < botDueAt(game, bot)) continue;
          const choose = botLevel(bot, game.botDifficulty) === "easy" ? dictionary : feasible;
          words.act(game, bot.id, { type: "guess", value: game.random.pick(choose) }, now);
        }
      }
    } else if (game.phase === "scored" && now >= game.dueAt) {
      if (game.showSecret) nextSpeaker(game, now);
      else {
        game.stage += 1;
        game.guesses = {};
        game.hints = [];
        step(game, "hints", now, 150000, botDelay(game));
      }
    }
  },
  leave(game, id, now) {
    const seat = seatFor(game, id);
    if (!seat) return;
    seat.left = true;
    if (game.seats.filter(player => !player.left).length <= 1) finish(game, Object.fromEntries(game.seats.map(player => [player.id, Number(!player.left)])));
    else if (game.speaker === id) nextSpeaker(game, now);
  },
};

export const infoMatches = { "coin-trace": banks, "word-compass": words };
