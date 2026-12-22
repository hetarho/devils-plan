/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const compact = (source: string) => source.replace(/\s+/g, ' ').trim();

describe('empty room list illustration', () => {
  it('renders the decorative image only above the empty message and keeps the status texts', () => {
    const rooms = read('./Rooms.tsx');
    expect(rooms).toContain("import { ThemeImage } from '../themes/ThemeImage.tsx';");
    expect(compact(rooms)).toContain(
      compact(`
        {items.length === 0 ? (
          <p className="empty-list" role="status">
            {list === 'loading' ? ( '방 목록을 불러오고 있어요.' )
              : list === 'retrying' ? ( '방 목록을 다시 불러오고 있어요.' ) : (
                <> <ThemeImage className="rooms-empty-picture" src="/assets/design/rooms-empty.webp"
                  alt="" width={384} height={384} /> 아직 열린 방이 없어요. </>
              )}
          </p>
      `),
    );
    expect(rooms.match(/rooms-empty\.webp/g)).toHaveLength(1);
    const themeImage = compact(read('../themes/ThemeImage.tsx'));
    expect(themeImage).toContain('fallback = null');
    expect(themeImage).toContain('const illustrated = useThemeImageAssets();');
    expect(themeImage).toContain('return illustrated ? <img {...props} /> : fallback;');
  });

  it('imports a sheet that sizes and centres only the picture', () => {
    expect(read('./Rooms.tsx')).toContain("import './rooms-empty.css';");
    const css = compact(read('./rooms-empty.css'));
    expect(css).toMatch(/^\.rooms-empty-picture \{ [^{}]+ \}$/);
    expect(css).toContain('display: block;');
    expect(css).toContain('width: clamp(72px, 18vw, 112px);');
    expect(css).toContain('height: auto;');
    expect(css).toContain('margin-inline: auto;');
  });
});
