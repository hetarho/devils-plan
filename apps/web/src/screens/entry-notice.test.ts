import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The entry screen's notice has one place (T514): the shell draws it, the entry only sets and clears it.

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const entry = source('./Entry.tsx');
const app = source('../App.tsx');

describe('entry notice', () => {
  it('is not drawn by the entry screen', () => {
    expect(entry).not.toMatch(/\bnotice\b/);
    expect(entry).not.toContain('role="status"');
  });

  it('is drawn by the shell above every screen', () => {
    expect(app).toMatch(
      /\{notice && \(\s*<p className="notice" role="status">\s*\{notice\}\s*<\/p>\s*\)\}\s*<ScreenGuard\b/,
    );
  });

  it('is still set and cleared by the entry screen', () => {
    const lost = "'서버에 연결할 수 없어요. 다시 시도해 주세요.'";
    // Entering, then signing in as administrator: each clears, then reports a lost connection.
    expect([...entry.matchAll(/setNotice\(([^)]*)\)/g)].map((call) => call[1])).toEqual([
      'null',
      lost,
      'null',
      lost,
    ]);
  });
});
