// Piggy Bank and Hidden Word reference players (GAMES-20): scripted stand-ins for an average player who has learned the
// rules. Each decides only from the view of its own seat and acts only through the moves that view offers (its
// controls and its entry). It imports no decision code from the game modules. Times below are fixed processing times
// of a person at the table, set before the first baseline run.
// Ported from games/calibration/reference-bluff-word.mjs.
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
// - Public data: the match's own word list and similarity data (the edition's `association.json.gz` and score matrix, the possible
//   hidden words and, for each, its nearest clue words in order) and the match's clue score. It never reads the bots'
//   hint shortlist (`botHints`) or their guess ranking.
// - Envelope and hidden word: a random open envelope, then a random word among the offered choices. It does not use the
//   prep similarity terminal. 10–30 s each.
// - Clues, when it presents: its first two clues of each stage are related but indirect, a random unused word among its
//   word's nearest clue words that scores below 95%; then it gives a direct clue, a random unused nearest word scoring
//   95% or more, which ends the clues. 15–30 s per clue.
// - Guess: among the possible hidden words, minus the shown clues, its own hidden words and the region of each of its
//   earlier misses on this word (the missed word and every possible word scoring 90% or more against it), it writes
//   the one whose clue scores best match the shown scores (least total difference). About 15% of guesses are a random
//   word from the same remaining candidates. It never spends a piece for a second answer. 20–60 s.

import type { WordData, WordTable } from '../src/games/word-compass.ts';
import { stepsOf } from '../src/games/word-compass/words.ts';
import { registerWordEdition } from './word-data.ts';
import { required } from '../src/games/shared/required.ts';
import type { Millis } from '../src/types.ts';
import type { Plan, Reference } from './harness.ts';
import { randomSource, seatId, type Random } from './random.ts';

export const noise = 0.15;

type Move = Record<string, unknown> & { type?: string };
interface Cell {
  role?: string;
  text?: string;
  detail?: string;
  caption?: string;
  action?: Move;
}
interface BankView {
  phase?: string;
  title?: string;
  groups?: { controls?: { action?: Move }[] }[];
  boards?: { label?: string; style?: string; cells: Cell[] }[];
  entry?: { action: Move; label: string };
}

const controls = (view: BankView): Move[] =>
  (view.groups ?? [])
    .flatMap((group) => group.controls ?? [])
    .flatMap((control) => (control.action ? [control.action] : []));
const findBoard = (view: BankView, label: string) =>
  (view.boards ?? []).find((board) => board.label === label);

// One decision per situation: the time is drawn once and kept while the situation lasts.
function scheduler(random: Random) {
  let key: string | null = null;
  let at = 0;
  return (next: string, now: Millis, [low, high]: readonly [number, number]): Millis => {
    if (key !== next) {
      key = next;
      at = now + random.int(low, high);
    }
    return at;
  };
}

export function createPiggyReference(_seat: number, seed: number): Reference {
  const random = randomSource(seed);
  const when = scheduler(random);
  const counts = new Map<number, [number, number]>();
  const loads = new Map<number, number>();
  let lastSaid: string | null = null;
  let lastOpened: string | null = null;
  let fresh = false;
  let deposit: { turn: string; want: number[]; put: number[]; at: number } | null = null;
  const count = (bank: number): [number, number] => counts.get(bank) ?? [1, 1];
  const resetLoad = random.int(8, 15);

  function remember(view: BankView): void {
    if (view.phase === 'reset' || view.phase === 'recite') fresh = true;
    else if (fresh && view.phase === 'deposit') {
      counts.clear();
      loads.clear();
      lastSaid = lastOpened = null;
      fresh = false;
    }
    const notice = (view.boards ?? []).find((board) => board.style === 'bank-notice')?.cells ?? [];
    const said = notice.find((cell) => cell.role === 'said' && cell.detail?.includes('→'));
    const saidKey = said ? `${said.text ?? ''}|${said.detail ?? ''}` : null;
    if (said && saidKey !== lastSaid) {
      const bank = Number(/(\d+)번$/.exec(said.detail ?? '')?.[1]);
      const [black = 0, white = 0] = (said.text?.match(/\d+/g) ?? []).map(Number);
      const [b, w] = count(bank);
      counts.set(bank, [b + black, w + white]);
      loads.set(bank, (loads.get(bank) ?? 0) + 1);
    }
    lastSaid = saidKey ?? lastSaid;
    const opened = notice.find(
      (cell) => cell.role === 'opened' && /^\d+번/.test(cell.text ?? ''),
    )?.text;
    if (opened && opened !== lastOpened) {
      const bank = Number(/^(\d+)번/.exec(opened)?.[1]);
      counts.delete(bank);
      loads.delete(bank);
    }
    lastOpened = opened ?? lastOpened;
  }

  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const view = rawView as BankView;
      remember(view);
      const offered = controls(view);
      const find = (type: string): Move | undefined =>
        offered.find((action) => action.type === type);
      const load = [...loads.values()].reduce((total, value) => total + value, 0);
      const vote = find('vote');
      if (view.phase === 'deposit' && vote && load >= resetLoad) {
        const at = when(`vote:${String(lastSaid)}`, now, [2000, 2000]);
        return { at, move: at > now ? null : vote };
      }
      if (view.entry?.action.type === 'claim') {
        const [, bank = '', color = ''] =
          /(\d+)번 저금통의 (검정|흰색)/.exec(view.entry.label) ?? [];
        let value = count(Number(bank))[color === '검정' ? 0 : 1];
        const at = when(`claim:${String(lastSaid)}`, now, [2000, 4000]);
        if (at > now) return { at, move: null };
        if (random.int(1, 1000) <= noise * 1000) {
          const shift = random.pick([-2, -1, 1, 2]);
          value = value + shift < 0 ? value - shift : value + shift;
        }
        return { at, move: { ...view.entry.action, value } };
      }
      if (view.entry?.action.type === 'count') {
        const [, bank = '', color = ''] =
          /(\d+)번 저금통 · (검정|흰색)/.exec(view.entry.label) ?? [];
        return {
          at: now,
          move: { ...view.entry.action, value: count(Number(bank))[color === '검정' ? 0 : 1] },
        };
      }
      const challenge = find('challenge');
      if (challenge) {
        const at = when(`doubt:${String(lastSaid)}`, now, [2000, 5000]);
        if (at > now) return { at, move: null };
        const claim = /(\d+)번 (검정|흰색) (\d+)개/.exec(view.title ?? '');
        const own = claim && count(Number(claim[1]))[claim[2] === '검정' ? 0 : 1];
        const doubt = !claim || own !== Number(claim[3]);
        return { at, move: required(doubt ? challenge : find('trust'), 'doubt control') };
      }
      const decline = find('decline');
      if (decline) {
        const at = when(`dare:${view.title ?? ''}`, now, [2000, 2000]);
        return {
          at,
          move:
            at > now ? null : required(load < resetLoad ? find('dare') : decline, 'dare control'),
        };
      }
      const passes = (view.boards ?? [])
        .flatMap((board) => board.cells)
        .flatMap((cell) => (cell.action?.type === 'pass' ? [cell.action] : []));
      const coins = offered.filter((action) => action.type === 'coin' && action.delta === 1);
      if (!coins.length) {
        deposit = null;
        return null;
      }
      const turn = `deposit:${view.title ?? ''}:${String(lastSaid)}`;
      if (deposit?.turn !== turn) {
        const quantity = random.int(1, 5);
        const black = random.int(0, quantity);
        deposit = {
          turn,
          want: [black, quantity - black],
          put: [0, 0],
          at: now + random.int(3000, 6000),
        };
      }
      if (deposit.at > now) return { at: deposit.at, move: null };
      const index = [0, 1].find((tint) => (deposit?.put[tint] ?? 0) < (deposit?.want[tint] ?? 0));
      if (index !== undefined) {
        deposit.put[index] = (deposit.put[index] ?? 0) + 1;
        return {
          at: now,
          move: required(
            coins.find((action) => action.index === index),
            'coin control',
          ),
        };
      }
      return { at: now, move: random.pick(passes) };
    },
  };
}

// ---- Hidden Word ----------------------------------------------------------------------------------------------------

/**
 * The edition a calibration run plays: `WORD_EDITION=<id>` names one (T272), and without it the original 500-answer
 * table stays the baseline of every recorded figure.
 */
export const wordEditionFromEnv = (): string | undefined =>
  process.env.WORD_EDITION === '' ? undefined : process.env.WORD_EDITION;

/**
 * Loads a match's word data once and hands it to the engine (`setWordData`). The Hidden Word adapter calls it
 * before the first match; the reference reads the same data for the public similarity of two words. The edition
 * is the match's own, the original one by default, and an edition that is not there is refused (calibration/word-data.ts).
 */
export function loadWordData(edition = wordEditionFromEnv()): { table: WordTable; data: WordData } {
  const { table, data } = registerWordEdition(edition);
  return { table, data };
}

const koreanWord = /^[가-힣]{1,15}$/;
const regionScore = 90;
const direct = 95;
const indirectClues = 2;

export function createWordReference(
  seat: number,
  seed: number,
  context?: { name?: string; edition?: string },
): Reference {
  // Answer rows name their seat by its table name; the harness passes it in, else the seat id stands in.
  const id = context?.name ?? seatId(seat);
  const random = randomSource(seed);
  const when = scheduler(random);
  const ownWords = new Set<string>();
  const { table, data } = loadWordData(context?.edition);
  const possible = Object.keys(table.answers);
  const columns = new Map(possible.map((word, column) => [word, column]));
  const wordIndex = new Map(table.words.map((word, index) => [word, index]));
  const similarity = (secret: string, hint: string): number =>
    data.byte(wordIndex.get(hint) ?? 0, columns.get(secret) ?? 0) / stepsOf(data);
  const nearestClues = (word: string): string[] =>
    (table.answers[word]?.nearest ?? [])
      .map((index) => table.words[index] ?? '')
      .filter((clue) => koreanWord.test(clue));

  return {
    plan(rawView: unknown, now: Millis): Plan | null {
      const view = rawView as BankView;
      const offered = controls(view);
      const secret = findBoard(view, '내 비밀 단어')?.cells[0]?.text;
      if (secret) ownWords.add(secret);
      // The word's hints are one board in the order given, each stage opened by its `N차` mark.
      const hintCells = findBoard(view, '공개 힌트')?.cells ?? [];
      const clues = hintCells
        .filter((cell) => cell.role === 'hint')
        .map((cell) => ({ word: cell.text ?? '', score: Number.parseFloat(cell.detail ?? '') }));
      const stageMark = `${/(\d+)차/.exec(view.title ?? '')?.[1] ?? ''}차`;
      const markAt = hintCells.findIndex(
        (cell) => cell.role === 'stage' && cell.text === stageMark,
      );
      const thisStage =
        markAt < 0 ? 0 : hintCells.slice(markAt + 1).filter((cell) => cell.role === 'hint').length;
      const envelope = offered.filter((action) => action.type === 'envelope');
      if (envelope.length) {
        const at = when(`envelope:${view.title ?? ''}`, now, [10000, 30000]);
        return { at, move: at > now ? null : random.pick(envelope) };
      }
      const choices = offered.filter((action) => action.type === 'choose');
      if (choices.length) {
        const at = when(`choose:${view.title ?? ''}`, now, [10000, 30000]);
        return { at, move: at > now ? null : random.pick(choices) };
      }
      if (view.entry?.action.type === 'hint' && secret) {
        const at = when(`hint:${view.title ?? ''}:${String(clues.length)}`, now, [15000, 30000]);
        if (at > now) return { at, move: null };
        const used = new Set(clues.map((clue) => clue.word));
        const unused = nearestClues(secret).filter((clue) => clue !== secret && !used.has(clue));
        const wantDirect = thisStage >= indirectClues;
        const fitting = unused.filter((clue) => similarity(secret, clue) >= direct === wantDirect);
        return {
          at,
          move: { ...view.entry.action, value: random.pick(fitting.length ? fitting : unused) },
        };
      }
      // Its misses on this word: its own rows in the revealed answers (answer as text, seat name as detail), without
      // the points caption of a right answer.
      const misses = (findBoard(view, '공개 답안')?.cells ?? [])
        .filter(
          (cell) =>
            cell.role === 'answer' && cell.detail === id && !cell.caption && cell.text !== '미제출',
        )
        .flatMap((cell) => (cell.text ?? '').split(' / '));
      if (view.entry?.action.type === 'guess') {
        const at = when(`guess:${view.title ?? ''}:${String(clues.length)}`, now, [20000, 60000]);
        if (at > now) return { at, move: null };
        const ruledOut = new Set([...clues.map((clue) => clue.word), ...ownWords]);
        const outside = (word: string): boolean =>
          misses.every((miss) => word !== miss && similarity(word, miss) < regionScore);
        let candidates = possible.filter((word) => !ruledOut.has(word) && outside(word));
        if (!candidates.length) candidates = possible.filter((word) => !ruledOut.has(word));
        let value: string | undefined;
        if (random.int(1, 1000) <= noise * 1000) value = random.pick(candidates);
        else {
          let best = Infinity;
          for (const word of candidates) {
            const error = clues.reduce(
              (total, clue) => total + Math.abs(similarity(word, clue.word) - clue.score),
              0,
            );
            if (error < best) [best, value] = [error, word];
          }
        }
        return { at, move: { ...view.entry.action, value } };
      }
      return null;
    },
  };
}
