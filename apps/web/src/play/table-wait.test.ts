import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const root = new URL('../', import.meta.url);
const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.(ts|tsx|css|json)$/.test(path))
  .map((path) => [path, readFileSync(new URL(path, root), 'utf8')] as const);
const playRoom = readFileSync(new URL('./PlayRoom.tsx', import.meta.url), 'utf8');

// Joined so this file does not put the retired sentence back into the sources.
const retired = ['이 게임 화면은', '이어지는 작업에서', '옮겨 와요.'].join(' ');

describe('the line shown in place of a table that is not ready', () => {
  test('is written for players, in the same status paragraph', () => {
    expect(playRoom).toMatch(
      /<p className="empty-list" role="status">\s*게임 판을 준비하고 있어요\.\s*<\/p>/,
    );
  });

  test('keeps the condition under which it is shown', () => {
    expect(playRoom).toContain('withPlaceholder && !status.finished ? placeholder : undefined');
  });

  test('leaves the developer note nowhere in the web sources', () => {
    expect(sources.map(([path]) => path)).toContain('play/PlayRoom.tsx');
    expect(sources.filter(([, text]) => text.includes(retired)).map(([path]) => path)).toEqual([]);
  });
});
