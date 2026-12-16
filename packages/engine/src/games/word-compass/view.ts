// Hidden Word view (ARCH-7): what one seat or a spectator sees of the table.

import type { ViewBoard, ViewCell } from '../memory-hands.ts';
import { required } from '../shared/required.ts';
import {
  canSpend,
  has,
  HINT_LIMIT,
  openEnvelopes,
  seatFor,
  wordChoices,
  type ViewGroup,
  type WordCompassState,
  type WordCompassView,
  type WordSeat,
} from './model.ts';
import { hintFieldLength, THRESHOLD, WORD_LENGTH } from './words.ts';

const control = (
  label: string,
  action?: unknown,
  tone?: unknown,
  detail?: unknown,
): Record<string, unknown> => ({ label, action, tone, detail });
const group = (label: string | undefined, controls: Record<string, unknown>[]): ViewGroup => ({
  label,
  controls,
});
const board = (label: string, columns: number, cells: ViewCell[], style?: string): ViewBoard => ({
  label,
  columns,
  cells,
  style,
});
const textEntry = (
  label: string,
  action: string,
  submitLabel: string,
  maxLength = 20,
): Record<string, unknown> => ({
  label,
  type: 'text',
  action: { type: action },
  field: 'value',
  submitLabel,
  maxLength,
});

const percent = (score: number): string => `${score.toFixed(1)}%`;

function practiceBoard(seat: WordSeat): ViewBoard & { role: string } {
  const cells: ViewCell[] = (seat.practice ?? [])
    .slice()
    .reverse()
    .map((row) => ({
      text: `${row.answer} → ${row.hint}`,
      detail: percent(row.score),
      tone: row.score >= THRESHOLD ? 'mint' : undefined,
    }));
  return { ...board('내 연습 기록', 1, cells, 'word-practice'), role: 'table' };
}

function guessControls(
  game: WordCompassState,
  id: string,
): { groups: ViewGroup[]; entry: Record<string, unknown> } {
  const draft = game.drafts[id];
  if (game.wantExtra.includes(id)) {
    return {
      groups: [
        {
          ...group(undefined, [
            control(draft ? '첫 번째 답만 제출' : '한 단어만 제출하기', { type: 'single-guess' }),
          ]),
          style: 'word-guess',
        },
      ],
      // The first answer stands in the entry's own label, where the second is written, instead of on a board of its own.
      // Its role and `word` let the screen lay the answer on a word slip in the opened envelope beside the label.
      entry: draft
        ? {
            ...textEntry(
              `두 번째 답 · 첫 번째 답 ${draft}`,
              'extra-guess',
              '피스 1개로 답 2개 제출',
            ),
            role: 'first-answer',
            word: draft,
          }
        : textEntry('첫 번째 답', 'draft-guess', '두 번째 답 쓰기'),
    };
  }
  return {
    groups: canSpend(game, id)
      ? [
          {
            ...group(undefined, [control('피스 1개로 답 2개 쓰기', { type: 'use-piece' }, 'gold')]),
            style: 'word-guess',
          },
        ]
      : [],
    entry: textEntry('추리한 단어', 'guess', '답 제출'),
  };
}

// ---- views --------------------------------------------------------------------------------------------------------

function titleAndHelp(
  game: WordCompassState,
  own: WordSeat | undefined,
): { title: string; help?: string | undefined } {
  const { round, stage, phase, speaker } = game;
  if (phase === 'finished') return { title: '히든 워드 결과' };
  if (phase === 'practice') {
    return {
      title: '연습 시간',
      help: own?.practiced
        ? '다른 참가자가 연습을 마치기를 기다리고 있어요.'
        : own && !own.bot
          ? '정답과 문제를 넣으면 실제 게임 점수를 확인할 수 있어요.'
          : '참가자들이 연습하고 있어요.',
    };
  }
  if (phase === 'envelopes') {
    return {
      title: '봉투 고르기',
      help:
        own?.envelope === undefined
          ? '명사 다섯 개가 든 봉투 여섯 개 중 하나를 골라요.'
          : '다른 참가자가 봉투를 고르고 있어요.',
    };
  }
  if (phase === 'choose') {
    return {
      title: `${String(round)}라운드 · 비밀 단어 고르기`,
      help: own?.word
        ? '다른 참가자가 비밀 단어를 고르고 있어요.'
        : round === 1
          ? '내 봉투에서 1라운드에 숨길 단어 하나를 골라요.'
          : '남은 네 단어 중 2라운드에 숨길 단어 하나를 골라요. 2라운드는 모든 승점이 2배예요.',
    };
  }
  const presenter = required(seatFor(game, speaker), 'presenter');
  const period = `${String(round)}라운드 · ${String(stage)}차`;
  if (phase === 'hints') {
    return {
      title: `${period} · ${presenter.name}의 힌트 제시`,
      help:
        own === presenter
          ? `한글 명사를 입력해요. 고유명사도 쓸 수 있어요. ${String(THRESHOLD)}% 이상이면 바로 추리가 시작돼요. ` +
            `${String(HINT_LIMIT)}개 안에 나오지 않거나 시간이 끝나면 가장 가까운 단어가 공개돼요.`
          : `출제자가 힌트를 입력하고 있어요. ${String(THRESHOLD)}% 이상이 나오거나 힌트 ${String(HINT_LIMIT)}개가 끝나면 추리가 시작돼요.`,
    };
  }
  if (phase === 'guesses') {
    return {
      title: `${period} · ${presenter.name}의 단어 추리`,
      help:
        own === presenter
          ? '다른 참가자들이 답을 쓰고 있어요.'
          : own && has(game.guesses, own.id)
            ? '답을 제출했어요.'
            : `힌트와 유사도를 보고 정답을 적어요. 답은 동시에 공개돼요. 맞히면 ${String(round)}점, 아무도 못 맞히면 출제자가 ${String(stage * round)}점을 얻어요.`,
    };
  }
  const last = required(game.history.at(-1), 'last reveal');
  return {
    title: game.showSecret ? `${period} · 정답 ${game.secret ?? ''}` : `${period} · 정답자 없음`,
    help: last.presenterPoints ? `${presenter.name} +${String(last.presenterPoints)}점` : undefined,
  };
}

// What the hint and the answer rest on, kept on the table: the hints of this stage against the limit and the threshold
// while hints are given, and the points at stake (scoreGuesses) while hints are given and answers written.
function gaugeBoard(game: WordCompassState): ViewBoard & { role: string } {
  const { stage, round, phase } = game;
  const cells: ViewCell[] =
    phase === 'hints'
      ? [
          {
            text: `${String(game.hints.filter((hint) => hint.stage === stage).length)}/${String(HINT_LIMIT)}`,
            detail: '힌트',
            role: 'count',
          },
          { text: `${String(THRESHOLD)}% 이상이면 바로 추리`, role: 'threshold' },
        ]
      : [];
  cells.push(
    { text: `맞히면 +${String(round)}점`, role: 'stake', tone: 'mint' },
    { text: `아무도 못 맞히면 출제자 +${String(stage * round)}점`, role: 'stake' },
  );
  return { ...board('판돈', cells.length, cells, 'word-gauge'), role: 'table', keep: true };
}

// The seats on the table in seat order, with their match points, mine marked, the seat setting now and the seats that
// have set this round. The order of the seats still to set is not shown: nobody has seen it yet. Neither the label nor
// the style reads as a roster to the shared fit, which would put the seats away first; on an upright phone the answers
// of earlier stages go before them.
function seatBoard(
  game: WordCompassState,
  own: WordSeat | undefined,
): ViewBoard & { role: string } {
  const setting =
    ['hints', 'guesses', 'scored'].includes(game.phase) && game.speaker ? game.speaker : undefined;
  const done = new Set(setting ? game.order.slice(0, game.order.indexOf(setting)) : []);
  return {
    ...board(
      '자리',
      game.seats.length,
      game.seats.map((seat): ViewCell => {
        const practiced = game.phase === 'practice' && seat.practiced && !seat.left;
        const state =
          seat.id === setting ? 'setting' : practiced || done.has(seat.id) ? 'done' : undefined;
        const mark = practiced
          ? '연습 완료'
          : state === 'setting'
            ? '출제 중'
            : state === 'done'
              ? '출제 완료'
              : undefined;
        return {
          text: seat.name,
          detail: seat.left ? '자리 비움' : `${String(seat.points)}점`,
          tone: seat.left ? 'empty' : undefined,
          role: seat === own ? 'me' : 'seat',
          caption: seat === own ? ['나', mark].filter(Boolean).join(' · ') : mark,
          // Names the mark drawn beside the caption: a quill for the seat setting now, a stamp once it has set.
          ...(state && { state }),
        };
      }),
      'word-players',
    ),
    role: 'table',
  };
}

const publicScores = (game: WordCompassState): ViewBoard =>
  board(
    '참가자',
    Math.min(4, game.seats.length),
    game.seats.map((seat) => ({
      text: seat.name,
      detail: seat.left ? '자리 비움' : `${String(seat.points)}점`,
      tone: seat.left ? 'empty' : 'blue',
    })),
  );

// Every hint of the word in play is one record, in the order given, each stage opened by its mark. It never leaves the table.
function hintBoard(game: WordCompassState): ViewBoard {
  const cells: ViewCell[] = [];
  for (let n = 1; n <= game.stage; n += 1) {
    const hints = game.hints.filter((hint) => hint.stage === n);
    if (!hints.length) continue;
    cells.push({ text: `${String(n)}차`, tone: 'muted', role: 'stage' });
    for (const hint of hints) {
      cells.push({
        text: hint.word,
        detail: `${percent(hint.score)}${hint.automatic ? ' · 자동 공개' : ''}`,
        tone: hint.score >= THRESHOLD ? 'mint' : undefined,
        role: 'hint',
      });
    }
  }
  return { ...board('공개 힌트', 4, cells, 'word-hints'), keep: true };
}

// The answers revealed so far, stage by stage: the answer as the main text and the seat under it.
const answerBoard = (game: WordCompassState): ViewBoard =>
  board(
    '공개 답안',
    4,
    game.history.flatMap((result): ViewCell[] => [
      { text: `${String(result.stage)}차`, tone: 'muted', role: 'stage' },
      ...result.rows.map((row) => ({ ...row, role: 'answer' })),
    ]),
    'word-answers',
  );

// The outcome of the stage just revealed: the correct word or that nobody had it, then who gained how many points.
function resultBoard(game: WordCompassState): ViewBoard {
  const last = required(game.history.at(-1), 'last reveal');
  return {
    ...board(
      '이번 공개',
      1,
      [
        {
          text: game.showSecret ? `정답 ${game.secret ?? ''}` : '정답자 없음',
          tone: 'gold',
          role: 'result',
        },
        ...last.gains.map((gain) => ({
          text: gain.name,
          detail: `+${String(gain.points)}점`,
          role: 'gain',
        })),
      ],
      'word-result',
    ),
    keep: true,
  };
}

export function view(game: WordCompassState, id: string | undefined): WordCompassView {
  const own = seatFor(game, id);
  const { phase, speaker } = game;
  const isPresenter = id === speaker;
  const boards: (ViewBoard & { role?: string })[] = [];
  const result: WordCompassView = {
    ...titleAndHelp(game, own),
    phase,
    dueAt: phase === 'finished' ? undefined : game.dueAt,
    boards,
    layout: 'word',
  };
  if (phase === 'hints' || phase === 'guesses') boards.push(gaugeBoard(game));
  if (phase === 'scored') boards.push(resultBoard(game));
  // The seats stand first on screen (match.css) but after the gauge or the reveal here, so that the shared fit takes
  // the answers and my word away before them.
  boards.push(phase === 'finished' ? publicScores(game) : seatBoard(game, own));
  // My own word comes first so that it can stand in the header line of the hints (match.css).
  if (own?.word)
    boards.push(
      board('내 비밀 단어', 1, [{ text: own.word, tone: 'gold', role: 'secret' }], 'word-secret'),
    );
  if (game.hints.length) boards.push(hintBoard(game));
  if (game.history.length) boards.push(answerBoard(game));
  if (phase === 'finished' && game.showSecret) {
    boards.push(
      board('마지막 정답', 1, [{ text: game.secret, tone: 'gold', role: 'last-answer' }]),
    );
  }
  if (!own) return result;
  if (phase === 'practice') {
    if (own.practice?.length) boards.push(practiceBoard(own));
    if (!own.bot && !own.practiced) {
      result.entry = {
        label: '연습',
        type: 'text',
        action: { type: 'practice' },
        fields: [
          { field: 'answer', label: '테스트할 정답', maxLength: WORD_LENGTH },
          { field: 'hint', label: '테스트할 문제', maxLength: hintFieldLength(game) },
        ],
        submitLabel: '점수 확인',
      };
      result.groups = [group(undefined, [control('연습 완료', { type: 'practice-done' }, 'gold')])];
    }
    return result;
  }
  if (phase === 'envelopes' && own.envelope === undefined) {
    result.groups = [
      group(
        '봉투',
        openEnvelopes(game).map((index) =>
          control(`${String(index + 1)}번 봉투`, { type: 'envelope', index }, 'gold'),
        ),
      ),
    ];
  }
  if (phase === 'choose' && !own.word) {
    result.groups = [
      group(
        '내 봉투',
        wordChoices(game, own).map((word) =>
          control(word, { type: 'choose', value: word }, 'gold'),
        ),
      ),
    ];
  }
  if (phase === 'hints' && isPresenter)
    result.entry = textEntry('힌트 단어', 'hint', '유사도 공개', hintFieldLength(game));
  if (phase === 'guesses' && !isPresenter && !has(game.guesses, own.id)) {
    Object.assign(result, guessControls(game, own.id));
  }
  return result;
}
