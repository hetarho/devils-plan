/// <reference types="node" />
import { readFileSync } from 'node:fs';
import type { RoomView } from '@archive/contracts';
import { describe, expect, it } from 'vitest';
import {
  clockModel,
  clockText,
  lockText,
  publicTurn,
  secondsLeft,
  standings,
  statusModel,
} from './play-model.ts';
import { sampleView } from './sample.ts';
import { CONNECTION_LOST_TEXT, createWarningStore, shownWarning } from './warnings.ts';

// The play shell's decisions over the sample view (T165): the public countdown (PLAY-12), the private
// warning (PLAY-8) and the status strip's text.

describe('clock', () => {
  it('reads whole seconds, with minutes once over two', () => {
    expect(clockText(27)).toBe('27초 남음');
    expect(clockText(119)).toBe('119초 남음');
    expect(clockText(125)).toBe('2분 05초 남음');
    expect(lockText(9)).toBe('9초 뒤에 다시 답할 수 있어요');
    expect(secondsLeft(10_001, 9_000)).toBe(2);
    expect(secondsLeft(1_000, 9_000)).toBe(0);
  });

  it('shows a public turn to every viewer, a spectator included', () => {
    const view = sampleView();
    expect(clockModel(view)).toMatchObject({ remaining: 27_000, publicTurn: true, locked: false });
    const spectator = { ...view, playing: false, selfId: 'p9' };
    expect(clockModel(spectator).publicTurn).toBe(true);
  });

  it('reads the Wall Go turn from its own payload', () => {
    const view = { ...sampleView(), match: undefined, playing: false, selfId: 'p9' };
    const wall = { ...view, wall: { activeId: 'p2', dueAt: 1_000_000 + 41_000 } };
    expect(publicTurn(wall)).toEqual({ activeId: 'p2', dueAt: 1_041_000 });
    expect(clockModel(wall)).toMatchObject({ remaining: 41_000, publicTurn: true });
    const settling = { ...view, wall: { activeId: null, dueAt: null } };
    expect(clockModel(settling)).toMatchObject({ remaining: undefined, reserve: true });
  });

  it('shows my retry lock to me as a lock, not as a public turn', () => {
    const view = { ...sampleView(), lockedUntil: 1_000_000 + 9_000 };
    expect(clockModel(view)).toMatchObject({ remaining: 9_000, locked: true, publicTurn: false });
  });

  it('keeps the flash sequence of Flags out of the answer clock', () => {
    const view = { ...sampleView(), match: undefined, answerUntil: 1_000_000 + 60_000 };
    const observing = {
      ...view,
      puzzle: { prompt: '', input: { mode: 'pick' }, phase: 'observe' },
    };
    expect(clockModel(observing).remaining).toBeUndefined();
    const choosing = { ...view, puzzle: { prompt: '', input: { mode: 'pick' }, phase: 'choose' } };
    expect(clockModel(choosing).remaining).toBe(60_000);
  });

  it('keeps the clock room while no clock shows, and none outside a question', () => {
    const view = sampleView();
    const idle = {
      ...view,
      match: {
        title: 'HIT, STAY',
        phase: 'play',
        turn: 't-2',
        round: 2,
        table: { activeId: 'p2' },
      },
    };
    expect(clockModel(idle)).toMatchObject({
      remaining: undefined,
      publicTurn: false,
      reserve: true,
    });
    expect(clockModel({ ...view, stage: 'reveal' }).reserve).toBe(false);
    expect(publicTurn({ ...view, match: undefined })).toBeNull();
  });
});

describe('status', () => {
  it('names the game, its origin and the round', () => {
    const status = statusModel(sampleView());
    expect(status).toMatchObject({
      heading: 'HIT, STAY',
      round: '2라운드 / 3',
      question: '경기 현황',
      finished: false,
      spectator: false,
    });
    expect(status.origin).toMatch(/화 · /);
    expect(status.settings).toContain('금요 게임방');
  });

  it('reads the step in the status strip, or "-" for a game without steps (GAMES-21)', () => {
    const view = sampleView();
    const stepped = { ...view, gameId: 'loop-fence', gameDifficulty: '3' as const };
    expect(statusModel(stepped).settings).toContain('게임 난이도 3 보통');
    expect(statusModel(stepped).levelInfo).toEqual({ gameId: 'loop-fence', level: '3' });
    const old = {
      ...stepped,
      gameDifficulty: undefined,
      settings: { ...view.settings, difficulty: 'hard' },
    };
    expect(statusModel(old).settings).toContain('게임 난이도 5 방송');
    expect(statusModel(old).levelInfo?.level).toBe('5');
    for (const gameId of ['boundary', 'draw-limit', 'link-auction', 'circuit']) {
      const plain = statusModel({ ...view, gameId, gameDifficulty: '3' as const });
      expect(plain.settings).toMatch(/게임 난이도 -$/);
      expect(plain.levelInfo).toMatchObject({ gameId });
    }
  });

  it('names a legend game by its entry and shows its own progress (GAMES-23)', () => {
    const base = sampleView();
    const legend = (gameId: string, entry: string, table?: object) =>
      ({
        ...base,
        gameId,
        settings: { ...base.settings, entry, matchVariant: 'classic' },
        ...(table ? { match: { title: '', phase: '', turn: '', round: 0, table } } : {}),
      }) as unknown as RoomView;
    const wall = statusModel(legend('boundary', 'boundary-classic'));
    expect(wall).toMatchObject({ heading: '벽바둑 (시즌 2 규칙)', round: '한 판' });
    expect(wall.origin).toBe('시즌 2 · 10화 · 5일차 감옥 매치');
    expect(statusModel(legend('hi-lo', 'hi-lo', { round: 3, rounds: 10 })).round).toBe(
      '3라운드 / 10',
    );
    expect(statusModel(legend('lone-number', 'lone-number', { round: 2, rounds: 12 })).round).toBe(
      '2라운드 / 12',
    );
    expect(statusModel(legend('hold-bid', 'hold-bid', { auction: 5, auctions: 19 })).round).toBe(
      '경매 5 / 19',
    );
    expect(statusModel(legend('hold-bid', 'hold-bid')).round).toBe('');
    const season3 = statusModel({
      ...base,
      gameId: 'boundary',
      settings: { ...base.settings, entry: 'boundary' },
    });
    expect(season3.heading).not.toBe('벽바둑 (시즌 2 규칙)');
    expect(season3.round).toBe('2라운드 / 3');
  });

  it('moves the score to the room score when the table shows the match score (PLAY-10)', () => {
    expect(statusModel(sampleView(), false).score).toMatch(/점$/);
    const covered = statusModel(sampleView(), true);
    expect(covered.score).toBe('');
    expect(covered.roomScore).toBe('10점');
  });

  it('turns to the result when the game is over', () => {
    const status = statusModel({ ...sampleView(), stage: 'finished' });
    expect(status).toMatchObject({
      heading: '최종 결과',
      origin: '',
      question: '순위',
      finished: true,
    });
  });

  it('ranks the seats with equal scores sharing a rank', () => {
    const view = sampleView();
    const tied = {
      ...view,
      players: view.players.map((player, index) => ({ ...player, totalScore: index < 2 ? 7 : 3 })),
    };
    expect(standings(tied).map((row) => row.rank)).toEqual([1, 1, 3, 3, 3]);
    expect(standings(view)[0]).toMatchObject({ name: '나', me: true });
  });

  it('ranks a running match by its own points, not the room score settled at its end (PLAY-10)', () => {
    const view = sampleView();
    const points = [0, 3, 1, 3, 2];
    const live = {
      ...view,
      players: view.players.map((player, index) => ({
        ...player,
        totalScore: 0,
        matchPoints: points[index] ?? 0,
      })),
    };
    const rows = standings(live);
    expect(rows.map((row) => [row.rank, row.score])).toEqual([
      [1, 3],
      [1, 3],
      [3, 2],
      [4, 1],
      [5, 0],
    ]);
    expect(rows.at(-1)).toMatchObject({ name: '나', me: true });
  });

  it('lists no standings while a legend card game is played: its table shows them (GAMES-23)', () => {
    const view = sampleView();
    for (const gameId of ['hi-lo', 'lone-number', 'hold-bid'])
      expect(standings({ ...view, gameId })).toEqual([]);
    // A season 3 game and 벽바둑 (시즌 2 규칙) keep their list, and so does a card game once it is settled.
    for (const gameId of ['draw-limit', 'boundary-classic'])
      expect(standings({ ...view, gameId })).toHaveLength(view.players.length);
    expect(standings({ ...view, gameId: 'hi-lo', stage: 'finished' })).toHaveLength(
      view.players.length,
    );
  });
});

describe('private warning', () => {
  it('shows a refusal until it is dismissed or cleared', () => {
    const store = createWarningStore();
    expect(shownWarning(store.getState(), false)).toBeNull();
    store.getState().show('낼 수 없는 카드예요.');
    expect(shownWarning(store.getState(), false)).toEqual({
      text: '낼 수 없는 카드예요.',
      connection: false,
    });
    store.getState().dismiss(false);
    expect(shownWarning(store.getState(), false)).toBeNull();
    store.getState().show('다시');
    store.getState().clear();
    expect(shownWarning(store.getState(), false)).toBeNull();
  });

  it('tells a lost connection from a refused move, and keeps a dismissed one closed until it returns', () => {
    const store = createWarningStore();
    expect(shownWarning(store.getState(), true)).toEqual({
      text: CONNECTION_LOST_TEXT,
      connection: true,
    });
    store.getState().show('낼 수 없는 카드예요.');
    expect(shownWarning(store.getState(), true)?.connection).toBe(false);
    store.getState().dismiss(true);
    expect(shownWarning(store.getState(), true)).toBeNull();
    store.getState().reconnected();
    expect(shownWarning(store.getState(), true)?.connection).toBe(true);
  });
});

// The urgent clock's sheet (T504). Vitest hands out no stylesheet text, so the sheets are read from disk.
describe('urgent clock styles', () => {
  interface Rule {
    media: string;
    selector: string;
    declarations: Map<string, string>;
  }
  const sheet = (path: string) =>
    readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

  /** Every innermost block of a sheet with the at-rule around it. */
  function rules(css: string): Rule[] {
    const found: Rule[] = [];
    const open: string[] = [];
    let text = '';
    for (const char of css) {
      if (char === '{') {
        open.push(squash(text));
        text = '';
      } else if (char === '}') {
        const selector = open.pop() ?? '';
        const declarations = new Map(
          text
            .split(';')
            .filter((line) => line.includes(':'))
            .map((line) => {
              const colon = line.indexOf(':');
              return [squash(line.slice(0, colon)), squash(line.slice(colon + 1))] as const;
            }),
        );
        if (declarations.size) found.push({ media: open.join(' '), selector, declarations });
        text = '';
      } else if (char === ';' && !open.length) text = '';
      else text += char;
    }
    return found;
  }
  /** Ids, then classes, attributes and pseudo-classes; the selectors compared here use no function or element. */
  const specificity = (selector: string): [number, number] => {
    expect(selector).not.toMatch(/[(,]/);
    return [
      selector.match(/#[\w-]+/g)?.length ?? 0,
      selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+/g)?.length ?? 0,
    ];
  };
  const outranks = (a: string, b: string) => {
    const [x, y] = [specificity(a), specificity(b)];
    return x[0] === y[0] ? x[1] > y[1] : x[0] > y[0];
  };
  const pick = (list: Rule[], test: (rule: Rule) => boolean): Rule => {
    const [match, ...others] = list.filter(test);
    if (!match || others.length) throw new Error('expected exactly one matching rule');
    return match;
  };

  const css = sheet('./styles/clock.css');
  const clock = rules(css);
  const calm = pick(rules(sheet('./styles/play.css')), ({ selector }) =>
    selector.endsWith('#answer-clock[data-public-turn]'),
  );
  const base = pick(clock, ({ selector }) => selector === '#answer-clock[data-urgent]');
  const narrow = pick(clock, ({ media }) => media.startsWith('@media'));
  const mono = pick(clock, ({ selector }) => selector.includes('[data-workspace-monochrome]'));

  it('is the last sheet of the play shell', () => {
    const imports = [...sheet('./PlayShell.tsx').matchAll(/^import '(.+\.css)';$/gm)];
    expect(imports.at(-1)?.[1]).toBe('./styles/clock.css');
  });

  it('turns the one-line status urgent over its calm tone', () => {
    expect(narrow.selector).toMatch(/#answer-clock\[data-public-turn\]\[data-urgent\]$/);
    expect(narrow.media).toBe(calm.media);
    expect(outranks(narrow.selector, calm.selector)).toBe(true);
    expect(narrow.declarations.get('color')).toBe('#ffb4a8');
    expect(narrow.declarations.get('border-inline-start-color')).toBe('#ff6a55');
    expect(narrow.declarations.get('background')).toMatch(/^#ff6a55/);
  });

  it('keeps a steady ring at every width, with motion reduced and in a quiet theme', () => {
    expect(base.media).toBe('');
    expect(base.declarations.get('outline')).toBe('2px solid #ff6a55');
    for (const { declarations } of [narrow, mono]) {
      expect(declarations.has('outline')).toBe(false);
      expect(declarations.has('animation')).toBe(false);
    }
    // The pulse moves only the glow, so the ring does not depend on it.
    const pulse = pick(clock, ({ media }) => media === '@keyframes clock-urgent');
    expect([...pulse.declarations.keys()]).toEqual(['text-shadow']);
    // The themes and the reduced-motion block stop the animation and leave the ring alone.
    const quiet = pick(rules(sheet('../themes/workspace.css')), ({ selector }) =>
      selector.includes('.observation-clock[data-urgent]'),
    );
    expect([...quiet.declarations]).toEqual([['animation', 'none']]);
    const reduced = rules(sheet('../styles/effects.css')).filter(({ media }) =>
      media.includes('prefers-reduced-motion: reduce'),
    );
    expect(reduced.length).toBeGreaterThan(0);
    for (const { declarations } of reduced)
      expect([...declarations.keys()].join()).not.toMatch(/outline|box-shadow/);
  });

  it('inverts the clock in a monochrome theme', () => {
    expect(outranks(mono.selector, narrow.selector)).toBe(true);
    expect(mono.declarations.get('background')).toBe('var(--workspace-ink)');
    expect(mono.declarations.get('color')).toBe('var(--workspace-canvas)');
    expect(mono.declarations.get('outline-color')).toBe('var(--workspace-ink)');
  });

  it('declares nothing that changes the clock box', () => {
    const allowed =
      /^(color|background(-color)?|border(-[a-z-]+)?-color|box-shadow|outline(-[a-z]+)?|text-shadow|animation(-[a-z-]+)?)$/;
    for (const { declarations } of clock)
      for (const property of declarations.keys()) expect(property).toMatch(allowed);
    expect(css).not.toContain('url(');
  });
});
