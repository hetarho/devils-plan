import type { RoomView } from '@archive/contracts';
import { describe, expect, it } from 'vitest';
import { ROTATION_MS, angleAt, columnsOf, extentOf, facesOf } from '../cube-count/cube-geometry.ts';
import {
  choosingFlags,
  isCube,
  mayAnswer,
  nextLabel,
  resultLines,
  slideAt,
  solveRoster,
  statusLine,
  togglePick,
} from './observation-model.ts';
import type { Slide } from './observation-model.ts';

// The decisions of the observation screen (T167): the flash slide, who may answer, the status and result lines,
// the solve roster, and the cube assembly's geometry.

const seat = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  slot: 1,
  bot: false,
  playing: true,
  score: 0,
  gameScores: [0],
  totalScore: 0,
  submitted: false,
  pieces: 1,
  pieceReserved: false,
  pieceBonus: 0,
  piecesEarned: 0,
  ...extra,
});

function room(extra: Record<string, unknown> = {}, puzzle: Record<string, unknown> = {}): RoomView {
  return {
    code: '123456',
    openLobby: false,
    mode: 'casual',
    stage: 'question',
    settings: { title: 't', game: 'cube-count', games: ['cube-count'], difficulty: 'normal' },
    hostId: 'a',
    selfId: 'a',
    gameId: 'cube-count',
    playing: true,
    players: [seat('a'), seat('b')],
    serverTime: 1000,
    round: 0,
    roundLimit: 3,
    gameIndex: 0,
    startedAt: 0,
    pieceTarget: null,
    submitted: false,
    choice: null,
    feedback: null,
    puzzle: {
      prompt: '큐브는 모두 몇 개일까요?',
      input: { mode: 'number', min: 1, max: 99 },
      notes: [],
      grids: [],
      memory: [],
      board: [[1, 2]],
      ...puzzle,
    },
    ...extra,
  } as unknown as RoomView;
}

describe('flash sequence', () => {
  const slide = (duration: number): Slide => ({ duration, notes: [], grids: [] });
  it('shows the slide the elapsed time falls in, then none', () => {
    const memory = [slide(1000), slide(500)];
    expect(slideAt(memory, 0)).toMatchObject({ remaining: 1000 });
    expect(slideAt(memory, 999)?.slide).toBe(memory[0]);
    expect(slideAt(memory, 1000)).toMatchObject({ slide: memory[1], remaining: 500 });
    expect(slideAt(memory, 1500)).toBeUndefined();
    expect(slideAt([], 0)).toBeUndefined();
  });
});

describe('who may answer', () => {
  it('lets a seated, unlocked seat answer while the question is open', () => {
    expect(mayAnswer(room())).toBe(true);
    expect(mayAnswer(room({ submitted: true }))).toBe(false);
    expect(mayAnswer(room({ playing: false }))).toBe(false);
    expect(mayAnswer(room({ stage: 'reveal' }))).toBe(false);
  });
  it('locks a wrong guess for its author (PLAY-6) and watches out a flag tiebreak', () => {
    expect(mayAnswer(room({ lockedUntil: 21_000 }))).toBe(false);
    expect(mayAnswer(room({ flagTiebreak: 'watching' }))).toBe(false);
    expect(mayAnswer(room({}, { phase: 'observe' }))).toBe(false);
  });
  it('keeps flag drafts only inside the answer window', () => {
    expect(choosingFlags(room({ answerUntil: 5000 }, { phase: 'choose' }))).toBe(true);
    expect(choosingFlags(room({}, { phase: 'choose' }))).toBe(false);
    expect(
      choosingFlags(room({ answerUntil: 5000, flagTiebreak: 'watching' }, { phase: 'choose' })),
    ).toBe(false);
  });
});

describe('lines', () => {
  it('reads a wrong cube guess back to its author, and the countdown to everyone', () => {
    const wrong = room({
      feedback: { points: 0, message: '틀렸어요. 20초 뒤에 다시 답할 수 있어요.' },
    });
    expect(statusLine(wrong)).toBe('틀렸어요. 20초 뒤에 다시 답할 수 있어요.');
    expect(statusLine(room({ stage: 'countdown' }))).toBe('모두 맞혔어요.');
  });
  it('shows the cube total at the countdown and the reveal, the flags score at the reveal', () => {
    const cube = room({ stage: 'countdown' }, { answer: 7 });
    expect(resultLines(cube)).toEqual([{ text: '전체 큐브 7개', className: 'answer-total' }]);
    const flags = room(
      {
        stage: 'reveal',
        gameId: 'flag-memory',
        feedback: { points: 1, message: '모두 맞혔어요' },
        choice: ['a'],
      },
      { board: undefined },
    );
    expect(isCube(flags)).toBe(false);
    expect(resultLines(flags)).toEqual([
      { text: '이번 라운드 만점', className: 'success' },
      { text: '모두 맞혔어요', className: '' },
    ]);
    expect(resultLines(room())).toEqual([]);
  });
  it('lists solvers first in their order with their place', () => {
    const view = room({
      players: [
        seat('a'),
        seat('b', { solveRank: 2 }),
        seat('c', { solveRank: 1, submitted: true }),
      ],
    });
    expect(solveRoster(view).map((row) => [row.id, row.status])).toEqual([
      ['c', '1번째 정답'],
      ['b', '2번째 정답'],
      ['a', '푸는 중'],
    ]);
  });
  it('names the button that moves on', () => {
    expect(nextLabel(room({ round: 0, roundLimit: 3 }))).toBe('다음 라운드');
    expect(nextLabel(room({ round: 2, roundLimit: 3 }))).toBe('최종 결과 보기');
    expect(nextLabel(room({ round: 2, roundLimit: 3, settings: { games: ['a', 'b'] } }))).toBe(
      '다음 게임',
    );
  });
});

describe('flag picks', () => {
  it('toggles a flag and stops at the maximum', () => {
    expect(togglePick([], 'kr', 2)).toEqual(['kr']);
    expect(togglePick(['kr'], 'kr', 2)).toEqual([]);
    expect(togglePick(['kr', 'jp'], 'us', 2)).toEqual(['kr', 'jp']);
  });
});

describe('cube geometry', () => {
  it('turns once in twelve seconds at a constant rate', () => {
    expect(ROTATION_MS).toBe(12_000);
    expect(angleAt(0)).toBe(0);
    expect(angleAt(3000)).toBeCloseTo(Math.PI / 2);
    expect(angleAt(12_000)).toBeCloseTo(Math.PI * 2);
  });
  it('centres the footprint and hides the faces a neighbour covers', () => {
    const board = [[2, 1]];
    expect(columnsOf(board)).toEqual([
      { x: 0, z: 0, height: 2 },
      { x: 0, z: 1, height: 1 },
    ]);
    const extent = extentOf(columnsOf(board));
    expect(extent).toMatchObject({ centerX: 0.5, centerZ: 1, halfHeight: 1 });
    const { faces } = facesOf(board);
    // Three cubes of five faces (no bottom), minus three covered ones: the lower cube's top under the upper cube
    // and the two faces where the columns meet.
    expect(faces).toHaveLength(12);
    expect(extentOf([]).radius).toBe(1);
  });
});
