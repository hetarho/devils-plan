/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomView } from '@archive/contracts';
import { lobbyView } from '../net/fake-server.ts';
import type { Session } from '../net/session.ts';
import { Lobby } from './Lobby.tsx';
import { MODES, lobbyTexts } from './screen-logic.ts';
import { Sprite } from './Sprite.tsx';

// The lobby heading carries the emblem of the room's mode (T526). A practice room goes straight to the game
// picker (RoomScreen.tsx), so only the other modes reach a lobby.
const LOBBY_MODES = MODES.filter(({ id }) => id !== 'practice');

const render = (mode: RoomView['mode']) => {
  const view = { ...lobbyView('123456', ['가', '나']), mode };
  const html = renderToStaticMarkup(
    createElement(Lobby, {
      view,
      session: {} as Session,
      onPick: () => undefined,
      onNotice: () => undefined,
    }),
  );
  return { view, html };
};
const emblem = (frame: number) =>
  renderToStaticMarkup(createElement(Sprite, { frame, className: 'lobby-emblem' }));
const heading = (view: RoomView, picture: string) =>
  '<header class="screen-heading"><div><h1 id="lobby-heading" tabindex="-1">방</h1>' +
  `<p class="subtle intro">${lobbyTexts(view).intro}</p></div>${picture}</header>`;

describe('lobby emblem', () => {
  beforeEach(() => {
    vi.stubGlobal('location', new URL('http://localhost/'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(LOBBY_MODES)(
    'draws the $id card emblem after an unchanged title block',
    ({ id, icon }) => {
      const { view, html } = render(id);
      expect(emblem(icon)).toContain('aria-hidden="true"');
      expect(html).toContain(heading(view, emblem(icon)));
      expect(html.split('lobby-emblem')).toHaveLength(2);
    },
  );

  it('draws nothing for a room whose mode has no card', () => {
    const { view, html } = render('series');
    expect(html).toContain(heading(view, ''));
    expect(html).not.toContain('lobby-emblem');
  });

  it('keeps 56px, wraps under a long title and hides on phones and in image-free themes', () => {
    const css = readFileSync(new URL('./lobby-emblem.css', import.meta.url), 'utf8');
    const rules = css.replace(/\s+/g, ' ');
    const rule = '.screen-heading > .lobby-emblem';
    expect(rules).toContain('.screen-heading:has(> .lobby-emblem) { flex-wrap: wrap; }');
    expect(rules).toContain(`} ${rule} { --sprite-size: 56px; flex: none;`);
    expect(rules).toContain(`@media (width < 480px) { ${rule} { display: none; } }`);
    expect(rules).toContain(`:root[data-image-free] ${rule} { display: none; }`);
  });
});
