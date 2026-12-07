// Piggy Bank and Hidden Word reference players (GAMES-20): scripted stand-ins for an average player who has learned the
// rules. Each decides only from `rules.view(game, id, now)` of its own seat and acts only through the moves that view
// offers (its controls and its entry). It imports no decision code from the game modules. Times below are fixed
// processing times of a person at the table, set before the first baseline run.
//
// Piggy Bank rules (`createPiggyReference`), from the seat view of `coin-trace`:
// - Memory: every pass is announced to the whole table for five seconds (the `said` cell of the `bank-notice` row: the
//   black and white coins put in, from, to and bank number). It counts each announced deposit once into that bank, on top
//   of the public starting contents of every new bank, one black and one white. An opened bank (its `opened` cell) leaves the table; a new number
//   starts again at one and one. A reset deals fresh banks, so after a reset or a dare it starts every count again.
//   It reads no bank it is not told about and never sees another seat's coins except through announcements.
// - Deposit, on its own turn: a seeded quantity of 1–5 coins split at random between black and white (the `+` controls),
//   then a pass to a random other seat (pressing its seat on the table). 3–6 s.
// - Declaration, when the bank was passed to it: its own count of the asked colour (the number entry). On about 15% of
//   declarations it bluffs: its count moved by 1 or 2 either way, never below 0. 2–4 s.
// - Challenge, while another seat's declaration stands: it presses the doubt buzzer when its own count of that bank's
//   colour differs from the claim by more than one coin, or when no answer was given, and trusts otherwise. 2–5 s, the
//   time to hear the claim and compare it with its count.
// - Reset: an average player holds the counts of the banks in play only up to a bounded load. Once the banks still on
//   the table have taken 10 announced deposits since the deal, it presses the reset button (2 s). It declines a dare
//   (`도전하지 않기`) after 2 s and, if it ever has to name coins, names its own counts.
//
// Hidden Word rules (`createWordReference`), from the seat view of `word-compass`:
// - Public data: the match's own word list and similarity data in `games/matches/word-data/association.json.gz` (the
//   possible hidden words and, for each, its nearest clue words in order) and the match's exported clue score
//   `hiddenWord.similarity`. It never reads the bots' hint shortlist (`botHints`) or their guess ranking.
// - Envelope and hidden word: a random open envelope, then a random word among the offered choices. It does not use the
//   prep similarity terminal. 10–30 s each.
// - Clues, when it presents: its first two clues of each stage are related but indirect, a random unused word among its
//   word's nearest clue words that scores below 95%; then it gives a direct clue, a random unused nearest word scoring
//   95% or more, which ends the clues. 15–30 s per clue.
// - Guess: among the possible hidden words, minus the shown clues, its own hidden words and the region of each of its
//   earlier misses on this word (the missed word and every possible word scoring 90% or more against it), it writes
//   the one whose clue scores best match the shown scores (least total difference). About 15% of guesses are a random
//   word from the same remaining candidates. It never spends a piece for a second answer. 20–60 s.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { randomSource } from "../toolkit.mjs";
import { hiddenWord } from "../matches/hidden-word.mjs";

export const noise = .15;
const controls = view => (view.groups ?? []).flatMap(group => group.controls ?? []).filter(control => control.action);
const findBoard = (view, label) => (view.boards ?? []).find(board => board.label === label);

// One decision per situation: the time is drawn once and kept while the situation lasts.
function scheduler(random) {
  let key = null;
  let at = 0;
  return (next, now, [low, high]) => {
    if (key !== next) {
      key = next;
      at = now + random.int(low, high);
    }
    return at;
  };
}

export function createPiggyReference(id, seed) {
  const random = randomSource(seed);
  const when = scheduler(random);
  const counts = new Map();
  const loads = new Map();
  let lastSaid = null;
  let lastOpened = null;
  let fresh = false;
  let deposit = null;
  const count = bank => counts.get(bank) ?? [1, 1];
  const resetLoad = random.int(8, 15);

  function remember(view) {
    if (view.phase === "reset" || view.phase === "recite") fresh = true;
    else if (fresh && view.phase === "deposit") {
      counts.clear();
      loads.clear();
      lastSaid = lastOpened = null;
      fresh = false;
    }
    const notice = (view.boards ?? []).find(board => board.style === "bank-notice")?.cells ?? [];
    const said = notice.find(cell => cell.role === "said" && cell.detail?.includes("→"));
    const saidKey = said && `${said.text}|${said.detail}`;
    if (said && saidKey !== lastSaid) {
      const bank = Number(said.detail.match(/(\d+)번$/)[1]);
      const [black, white] = said.text.match(/\d+/g).map(Number);
      const [b, w] = count(bank);
      counts.set(bank, [b + black, w + white]);
      loads.set(bank, (loads.get(bank) ?? 0) + 1);
    }
    lastSaid = saidKey ?? lastSaid;
    const opened = notice.find(cell => cell.role === "opened" && /^\d+번/.test(cell.text ?? ""))?.text;
    if (opened && opened !== lastOpened) {
      counts.delete(Number(opened.match(/^(\d+)번/)[1]));
      loads.delete(Number(opened.match(/^(\d+)번/)[1]));
    }
    lastOpened = opened ?? lastOpened;
  }

  return {
    plan(view, now) {
      remember(view);
      const offered = controls(view);
      const find = type => offered.find(control => control.action.type === type);
      const load = [...loads.values()].reduce((total, value) => total + value, 0);
      if (view.phase === "deposit" && find("vote") && load >= resetLoad) {
        const at = when(`vote:${lastSaid}`, now, [2000, 2000]);
        return { at, move: at > now ? null : find("vote").action };
      }
      if (view.entry?.action.type === "claim") {
        const [, bank, color] = view.entry.label.match(/(\d+)번 저금통의 (검정|흰색)/);
        let value = count(Number(bank))[color === "검정" ? 0 : 1];
        const at = when(`claim:${lastSaid}`, now, [2000, 4000]);
        if (at > now) return { at, move: null };
        if (random.int(1, 1000) <= noise * 1000) {
          const shift = random.pick([-2, -1, 1, 2]);
          value = value + shift < 0 ? value - shift : value + shift;
        }
        return { at, move: { ...view.entry.action, value } };
      }
      if (view.entry?.action.type === "count") {
        const [, bank, color] = view.entry.label.match(/(\d+)번 저금통 · (검정|흰색)/);
        return { at: now, move: { ...view.entry.action, value: count(Number(bank))[color === "검정" ? 0 : 1] } };
      }
      if (find("challenge")) {
        const at = when(`doubt:${lastSaid}`, now, [2000, 5000]);
        if (at > now) return { at, move: null };
        const claim = view.title.match(/(\d+)번 (검정|흰색) (\d+)개/);
        const own = claim && count(Number(claim[1]))[claim[2] === "검정" ? 0 : 1];
        const doubt = !claim || own !== Number(claim[3]);
        return { at, move: find(doubt ? "challenge" : "trust").action };
      }
      if (find("decline")) {
        const at = when(`dare:${view.title}`, now, [2000, 2000]);
        return { at, move: at > now ? null : find(load < resetLoad ? "dare" : "decline").action };
      }
      const passes = (view.boards ?? []).flatMap(board => board.cells).filter(cell => cell?.action?.type === "pass");
      const coins = offered.filter(control => control.action.type === "coin" && control.action.delta === 1);
      if (!coins.length) {
        deposit = null;
        return null;
      }
      const turn = `deposit:${view.title}:${lastSaid}`;
      if (deposit?.turn !== turn) {
        const quantity = random.int(1, 5);
        const black = random.int(0, quantity);
        deposit = { turn, want: [black, quantity - black], put: [0, 0], at: now + random.int(3000, 6000) };
      }
      if (deposit.at > now) return { at: deposit.at, move: null };
      const index = [0, 1].find(tint => deposit.put[tint] < deposit.want[tint]);
      if (index !== undefined) {
        deposit.put[index] += 1;
        return { at: now, move: coins.find(control => control.action.index === index).action };
      }
      return { at: now, move: random.pick(passes).action };
    },
  };
}

const wordData = JSON.parse(gunzipSync(readFileSync(new URL("../matches/word-data/association.json.gz", import.meta.url))));
const possible = Object.keys(wordData.answers);
const koreanWord = /^[가-힣]{1,15}$/;
const nearestClues = word => wordData.answers[word].nearest.map(index => wordData.words[index]).filter(clue => koreanWord.test(clue));
const regionScore = 90;
const direct = 95;
const indirectClues = 2;

export function createWordReference(id, seed) {
  const random = randomSource(seed);
  const when = scheduler(random);
  const ownWords = new Set();

  return {
    plan(view, now) {
      const offered = controls(view);
      const secret = findBoard(view, "내 비밀 단어")?.cells[0]?.text;
      if (secret) ownWords.add(secret);
      const clueBoards = (view.boards ?? []).filter(board => /^\d+차 공개 힌트$/.test(board.label));
      const clues = clueBoards.flatMap(board => board.cells.map(cell => ({ word: cell.text, score: Number.parseFloat(cell.detail) })));
      const envelope = offered.filter(control => control.action.type === "envelope");
      if (envelope.length) {
        const at = when(`envelope:${view.title}`, now, [10000, 30000]);
        return { at, move: at > now ? null : random.pick(envelope).action };
      }
      const choices = offered.filter(control => control.action.type === "choose");
      if (choices.length) {
        const at = when(`choose:${view.title}`, now, [10000, 30000]);
        return { at, move: at > now ? null : random.pick(choices).action };
      }
      if (view.entry?.action.type === "hint" && secret) {
        const at = when(`hint:${view.title}:${clues.length}`, now, [15000, 30000]);
        if (at > now) return { at, move: null };
        const stage = Number(view.title.match(/(\d+)차/)[1]);
        const thisStage = clueBoards.find(board => board.label === `${stage}차 공개 힌트`)?.cells.length ?? 0;
        const used = new Set(clues.map(clue => clue.word));
        const unused = nearestClues(secret).filter(clue => clue !== secret && !used.has(clue));
        const wantDirect = thisStage >= indirectClues;
        const fitting = unused.filter(clue => (hiddenWord.similarity(secret, clue) >= direct) === wantDirect);
        return { at, move: { ...view.entry.action, value: random.pick(fitting.length ? fitting : unused) } };
      }
      // Its misses on this word: its own rows in the revealed answers of the current presenter, without a hit mark.
      const misses = (view.boards ?? []).filter(board => /^\d+차 공개 답안$/.test(board.label))
        .flatMap(board => board.cells.filter(cell => cell.text === id && !/정답/.test(cell.detail ?? "") && cell.detail !== "미제출"))
        .flatMap(cell => cell.detail.split(" / "));
      if (view.entry?.action.type === "guess") {
        const at = when(`guess:${view.title}:${clues.length}`, now, [20000, 60000]);
        if (at > now) return { at, move: null };
        const ruledOut = new Set([...clues.map(clue => clue.word), ...ownWords]);
        const outside = word => misses.every(miss => word !== miss && hiddenWord.similarity(word, miss) < regionScore);
        let candidates = possible.filter(word => !ruledOut.has(word) && outside(word));
        if (!candidates.length) candidates = possible.filter(word => !ruledOut.has(word));
        let value;
        if (random.int(1, 1000) <= noise * 1000) value = random.pick(candidates);
        else {
          let best = Infinity;
          for (const word of candidates) {
            const error = clues.reduce((total, clue) => total + Math.abs(hiddenWord.similarity(word, clue.word) - clue.score), 0);
            if (error < best) [best, value] = [error, word];
          }
        }
        return { at, move: { ...view.entry.action, value } };
      }
      return null;
    },
  };
}
