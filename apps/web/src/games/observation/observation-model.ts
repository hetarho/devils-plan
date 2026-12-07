import type { PlayerView, RoomView } from '@archive/contracts';

// What the two observation quizzes, Cube Count and Flags Around the World, show of a room view, as plain data
// (PLAY-1, PLAY-2, GAMES-8): the slide of the flash sequence, the status line, the round's result and the
// solve roster. The room view validates the payload at the socket (packages/contracts/src/games/observation.ts);
// these are the fields the screen reads.

export interface Tile {
  text: string;
  tone?: string;
  action?: string;
  image?: string;
  result?: 'matched' | 'missed' | 'wrong';
}
export interface Grid {
  columns: number;
  cells: Tile[];
  label: string;
  layout?: string;
}
export interface Slide {
  duration: number;
  notes: string[];
  grids: Grid[];
}
export type PuzzleInput =
  { mode: 'number'; min: number; max: number } | { mode: 'pick'; min: number; max: number };
export interface Puzzle {
  prompt: string;
  input: PuzzleInput;
  notes: string[];
  grids: Grid[];
  memory: Slide[];
  board?: number[][];
  answer?: number;
  phase?: 'observe' | 'choose' | 'result';
  answerWindow?: number;
  draft?: string[];
}

export const puzzleOf = (view: RoomView): Puzzle | undefined =>
  view.puzzle as unknown as Puzzle | undefined;

/** Cube Count carries the assembly's layers; Flags does not. */
export const isCube = (view: RoomView): boolean => Boolean(puzzleOf(view)?.board);

/** The flash slide shown `elapsed` ms into the round, with the time left on it; none once they are over. */
export function slideAt(
  memory: readonly Slide[],
  elapsed: number,
): { slide: Slide; remaining: number } | undefined {
  let offset = elapsed;
  for (const slide of memory) {
    if (offset < slide.duration) return { slide, remaining: slide.duration - offset };
    offset -= slide.duration;
  }
  return undefined;
}

/** Flags: a seat waiting out the tiebreak between the lowest scorers only watches. */
export const watchingFlags = (view: RoomView): boolean => view.flagTiebreak === 'watching';

/** Flags: the answer window is open, so the picks are kept as a draft and the clock runs. */
export const choosingFlags = (view: RoomView): boolean =>
  view.stage === 'question' &&
  Boolean(view.answerUntil) &&
  puzzleOf(view)?.phase === 'choose' &&
  !watchingFlags(view);

/** Whether this seat may answer now (the observation, if any, is over on the client's side). */
export function mayAnswer(view: RoomView): boolean {
  const puzzle = puzzleOf(view);
  return Boolean(
    puzzle &&
    view.stage === 'question' &&
    !view.submitted &&
    !watchingFlags(view) &&
    puzzle.phase !== 'observe' &&
    view.playing &&
    view.lockedUntil === undefined,
  );
}

const seated = (view: RoomView): PlayerView[] => view.players.filter((player) => player.playing);

/** The line under the question: waiting, feedback of a wrong guess, the countdown or the next step. */
export function statusLine(view: RoomView): string {
  const me = view.players.find((player) => player.id === view.selfId);
  const host = view.selfId === view.hostId;
  const waiting = view.stage === 'question' && view.submitted;
  const submitted = seated(view).filter((player) => player.submitted).length;
  let status = waiting
    ? `답안 제출 완료 · ${String(submitted)} / ${String(seated(view).length)}명`
    : '';
  if (watchingFlags(view) && view.stage === 'question') status = '최하위 동점자끼리 진행 중이에요.';
  if (view.flagTiebreak === 'playing' && waiting) status = '국기 선택을 마쳤어요.';
  if (view.stage === 'reveal' && me?.flagRoundHits !== undefined) {
    status = view.players
      .filter((seat) => seat.flagRoundHits !== undefined)
      .map((seat) => `${seat.name} ${String(seat.flagRoundHits)}점`)
      .join(' · ');
  }
  if (isCube(view) && view.stage === 'question' && view.feedback) status = view.feedback.message;
  if (view.stage === 'countdown') status = '모두 맞혔어요.';
  if (view.stage === 'reveal' && !host && !status) {
    status = '방장이 다음 단계를 열 때까지 기다려 주세요.';
  }
  return status;
}

export interface ResultLine {
  text: string;
  className: string;
}

/** The round's result box: the cube total, or the flags score with the server's message. */
export function resultLines(view: RoomView): ResultLine[] {
  const puzzle = puzzleOf(view);
  const cube = isCube(view);
  if (view.stage === 'countdown' || (view.stage === 'reveal' && cube)) {
    return [{ text: `전체 큐브 ${String(puzzle?.answer)}개`, className: 'answer-total' }];
  }
  if (view.stage !== 'reveal' || !view.feedback) return [];
  const me = view.players.find((player) => player.id === view.selfId);
  const { points, message } = view.feedback;
  const label =
    me?.flagRoundHits !== undefined
      ? `이번 라운드 ${String(me.flagRoundHits)}점`
      : view.choice === null
        ? ''
        : points === 1
          ? '이번 라운드 만점'
          : points
            ? `이번 라운드 점수 ${String(Math.round(points * 100))}%`
            : '이번 라운드 0점';
  return [
    ...(label ? [{ text: label, className: points === 1 ? 'success' : '' }] : []),
    { text: message, className: cube ? 'answer-total' : '' },
  ];
}

export interface RosterRow {
  id: string;
  name: string;
  status: string;
  solved: boolean;
}

/** Everyone's progress, solvers first in their order (PLAY-6: the solve order is public). */
export function solveRoster(view: RoomView): RosterRow[] {
  const cube = isCube(view);
  return [...seated(view)]
    .sort((a, b) => (a.solveRank ?? Infinity) - (b.solveRank ?? Infinity))
    .map((player) => ({
      id: player.id,
      name: player.name,
      solved: Boolean(player.solveRank),
      status:
        cube && player.solveRank
          ? `${String(player.solveRank)}번째 정답`
          : player.submitted
            ? '제출 완료'
            : '푸는 중',
    }));
}

/** The roster shows while a round is live: always for the cube, for flags once more than one seat plays. */
export const showRoster = (view: RoomView): boolean =>
  view.stage !== 'finished' && (isCube(view) || seated(view).length > 1);

/** The label of the button that moves the game on after a round. */
export function nextLabel(view: RoomView): string {
  const limit = view.roundLimit ?? 0;
  if (view.round + 1 < limit) {
    return view.openLobby && limit === 4 && view.round === 2 ? '동점 결정전 시작' : '다음 라운드';
  }
  return view.gameIndex + 1 < view.settings.games.length ? '다음 게임' : '최종 결과 보기';
}

/** The picks of a flags draft after one flag is pressed: toggled, never beyond the maximum. */
export function togglePick(selection: readonly string[], id: string, max: number): string[] {
  if (selection.includes(id)) return selection.filter((other) => other !== id);
  return selection.length < max ? [...selection, id] : [...selection];
}
