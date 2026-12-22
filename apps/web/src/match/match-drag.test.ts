/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { themes } from '../themes/catalog.ts';

// What a drag shows outside Card Janggi (T520), read from the sheets: which rules there are and which of them win.

const read = (name: string) =>
  readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = read('./styles/match-drag.css');
const matchSheet = read('./styles/match.css');
const monochrome = read('../themes/monochrome.css');
const view = read('./match-view.ts');

const rules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = '', body = '']) => ({
  selector: selector.trim(),
  declarations: new Map(
    body
      .split(';')
      .filter((line) => line.trim())
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const;
      }),
  ),
}));
const ruleFor = (target: string) => {
  const [rule, ...more] = rules.filter(({ selector }) => selector.endsWith(` ${target}`));
  if (!rule || more.length) throw new Error(`Expected one rule for ${target}`);
  return rule;
};
const source = () => ruleFor('.match-drag-source');
const sourceShade = () => {
  const [rule, ...more] = rules.filter(({ selector }) =>
    selector.includes('.match-drag-source:is('),
  );
  if (!rule || more.length) throw new Error('Expected one shade for the origin');
  return rule;
};
const sourceDetail = () => ruleFor('.match-drag-source > .match-token-detail');
const ghost = () => ruleFor('.match-drag-ghost:not(.match-control:not(.match-drop))');
/** The tray pieces, which can be wider than the cell they go to. */
const wide = '.match-drag-ghost.match-control:not(.match-drop, .match-poker-marker)';
const widePiece = () => ruleFor(wide);
const wideWords = () => ruleFor(`${wide} > :is(.match-token-label, .match-token-detail)`);
const wideShape = () => ruleFor(`${wide} > .match-shape`);
const marker = () => ruleFor('.match-drag-ghost.match-poker-marker');
const over = () => ruleFor('.match-drop.match-drop-ready.match-drop-over');

/** The two rules for places the default theme paints with a picture, told apart by what they declare. */
const pictured = (property: string) => {
  const [rule, ...more] = rules.filter(
    ({ selector, declarations }) =>
      selector.startsWith(':root[data-theme]:not([data-image-free]) #game ') &&
      declarations.has(property),
  );
  if (!rule || more.length)
    throw new Error(`Expected one rule for pictured places with ${property}`);
  return rule;
};

/** Specificity of a selector with no list in it; `:not(x)` counts as x. Compared as one number, ids first. */
function specificity(selector: string) {
  const flat = selector.replace(/:not\(([^()]*)\)/g, '$1');
  expect(flat).not.toMatch(/[(),]/);
  const ids = flat.match(/#[\w-]+/g)?.length ?? 0;
  const classes = flat.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/g)?.length ?? 0;
  const elements = flat.match(/(?:^|[\s>+~])[a-z][\w-]*|::[\w-]+/g)?.length ?? 0;
  return ids * 10_000 + classes * 100 + elements;
}

const bodyOf = (selector: string) => {
  const at = matchSheet.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`No rule for ${selector}`);
  return matchSheet.slice(at, matchSheet.indexOf('}', at));
};
const hexes = (css: string) => css.match(/#[0-9a-f]{6}\b/g) ?? [];
/** Equation Tower's number tile: its ink, and both ends of its gradient. */
const ivory = () => {
  const [ink = '', ...backgrounds] = hexes(bodyOf('.match-tone-ivory, .match-tone-paper'));
  return { ink, backgrounds };
};
/** Equation Tower's empty place. */
const emptyPlace = () => hexes(bodyOf('.match-tone-mosaic-void'))[0] ?? '';

type Rgb = readonly number[];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
/** A colour at an opacity over what lies under it. */
const blend = (hex: string, under: string, opacity: number): Rgb => {
  const below = rgb(under);
  return rgb(hex).map((value, index) => value * opacity + (below[index] ?? 0) * (1 - opacity));
};
/** A colour of the dragged piece, at the opacity match.css gives the piece. */
const asDragged = (hex: string, under: string) =>
  blend(hex, under, Number(/[ ;]opacity: ([\d.]+)/.exec(bodyOf('.match-drag-ghost'))?.[1]));
/** The outline of a cue, the dark ring of the dragged piece and the ring of the place, as each theme paints them. */
const cues = () => {
  const focus = /--focus: (#[0-9a-f]{6});/.exec(read('../styles/design-system.css'))?.[1] ?? '';
  const ring = hexes(over().declarations.get('box-shadow') ?? '')[0] ?? '';
  const ghostRing = hexes(ghost().declarations.get('box-shadow') ?? '')[0] ?? '';
  return themes.map((theme) => {
    const tokens: Partial<Record<string, string>> = theme.workspace?.tokens ?? {};
    return {
      id: theme.id,
      light: tokens['--workspace-accent'] ?? focus,
      dark: tokens['--workspace-canvas'] ?? ghostRing,
      ring,
    };
  });
};
const luminance = (colour: Rgb) => {
  const [r = 0, g = 0, b = 0] = colour.map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio. */
const contrast = (one: Rgb, other: Rgb) => {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};

describe('drag cues', () => {
  it('loads with the match table and names the classes the view writes', () => {
    expect(read('./MatchTable.tsx')).toContain("import './styles/match-drag.css';");
    for (const name of [
      'match-holding',
      'match-drag-source',
      'match-drop-ready',
      'match-drop-over',
    ])
      expect(view).toContain(`'${name}'`);
  });

  it('dims the origin and keeps its number legible', () => {
    const { declarations } = source();
    const opacity = Number(declarations.get('opacity'));
    expect(opacity).toBeGreaterThanOrEqual(0.38);
    expect(opacity).toBeLessThan(1);
    // Equation Tower's number tile over the terminal theme's black table and over the default one.
    const { ink, backgrounds } = ivory();
    const table = /--match-green: (#[0-9a-f]{6});/.exec(matchSheet)?.[1] ?? '';
    for (const under of [...cues().map(({ dark }) => dark), table])
      for (const background of backgrounds)
        expect(
          contrast(blend(ink, under, opacity), blend(background, under, opacity)),
          under,
        ).toBeGreaterThan(4.5);
    // So mild a dim needs a second sign that the piece has left, also on a card that was selected before.
    expect(declarations.get('outline')).toBe('2px dashed var(--ink-muted)');
    expect(specificity(source().selector)).toBeGreaterThan(
      specificity('#game .lone-number-dock .match-control[aria-pressed="true"]'),
    );
  });

  it('keeps small words on a coloured origin legible, in every theme and on every tone', () => {
    const { selector, declarations } = sourceShade();
    const [, alpha = ''] =
      /^inset 0 0 0 100vmax #000000([0-9a-f]{2})$/.exec(declarations.get('box-shadow') ?? '') ?? [];
    const shade = parseInt(alpha, 16) / 255;
    const opacity = Number(source().declarations.get('opacity'));
    expect(sourceDetail().declarations.get('opacity')).toBe('1');
    // The shade would darken a paper card, and would show as a box behind a cut-out picture.
    expect(selector).toMatch(/:not\(\.match-prop, \.match-code-card, \.match-poker-face\)$/);

    const lightInk = /color: (#[0-9a-f]{6})/.exec(bodyOf('.match-cell, .match-control'))?.[1] ?? '';
    const lightDetail = /color: (#[0-9a-f]{6})/.exec(bodyOf('.match-token-detail'))?.[1] ?? '';
    const tiles = [
      ...[
        '.match-tone-amber, .match-tone-gold',
        '.match-tone-mint, .match-tone-green',
        '.match-tone-blue',
        '.match-tone-red',
        '.match-tone-purple',
        '.match-tone-wood',
        '.match-tone-stone',
      ].flatMap((names) =>
        hexes(bodyOf(names)).flatMap((colour) =>
          [lightInk, lightDetail].map((ink) => ({ names: names.split(', '), colour, ink })),
        ),
      ),
      ...[
        ...matchSheet.matchAll(
          /(\.match-tone-link-[a-n]) \{ background: (#[0-9a-f]{6}); color: (#[0-9a-f]{3,6});/g,
        ),
      ].map(([, name = '', colour = '', ink = '']) => ({
        names: [name],
        colour,
        ink: ink === '#fff' ? '#ffffff' : ink,
      })),
    ];
    expect(tiles).toHaveLength(7 * 2 * 2 + 14);
    // Each theme's table and panel, the default table, and an empty cell.
    const table = /--match-green: (#[0-9a-f]{6});/.exec(matchSheet)?.[1] ?? '';
    const unders = [
      ...themes.flatMap(({ workspace }) =>
        workspace
          ? [workspace.tokens['--workspace-canvas'], workspace.tokens['--workspace-panel']]
          : [],
      ),
      table,
      emptyPlace(),
    ];
    const tones: string[] = selector.match(/\.match-tone-[\w-]+/g) ?? [];
    for (const { names, colour, ink } of tiles) {
      const light = luminance(rgb(ink)) > luminance(rgb(colour));
      for (const name of names) expect(tones.includes(name), name).toBe(light);
      const tile = blend('#000000', colour, light ? shade : 0);
      for (const under of unders) {
        const below = rgb(under);
        const seen = tile.map(
          (value, index) => value * opacity + (below[index] ?? 0) * (1 - opacity),
        );
        expect(
          contrast(blend(ink, under, opacity), seen),
          `${names.join()} ${ink} ${under}`,
        ).toBeGreaterThan(4.5);
      }
    }
  });

  it('outlines the place under the piece in a token colour, partly outside its edge', () => {
    const { declarations } = over();
    const [, width] =
      /^(\d+)px solid var\(--focus\)$/.exec(declarations.get('outline') ?? '') ?? [];
    // A piece of the same size centred on the place covers its inside, so some of the outline must lie beyond the
    // edge; no more than 2px of it, the narrowest gap between places.
    const outside = Number(width) + parseFloat(declarations.get('outline-offset') ?? '');
    expect(outside).toBe(2);
    expect(Number(width)).toBeGreaterThan(outside);
  });

  it('lights the dragged piece outside its edge, in every theme', () => {
    const { declarations } = ghost();
    expect([...declarations.keys()].sort()).toEqual(['box-shadow', 'outline', 'outline-offset']);
    const width = Number(
      /^(\d+)px solid var\(--focus\)$/.exec(declarations.get('outline') ?? '')?.[1],
    );
    // At 0 or more nothing of the outline lies on the number, and the dark ring reaches beyond the outline.
    expect(parseFloat(declarations.get('outline-offset') ?? '')).toBe(0);
    const [, spread] =
      /^0 0 0 (\d+)px var\(--workspace-canvas, #[0-9a-f]{6}\)$/.exec(
        declarations.get('box-shadow') ?? '',
      ) ?? [];
    expect(Number(spread)).toBeGreaterThan(width);

    for (const { id, light, dark } of cues()) {
      // Both are seen at the piece's own opacity, here over a pale tile and over an empty place.
      for (const under of [...ivory().backgrounds, emptyPlace()])
        expect(contrast(asDragged(light, under), asDragged(dark, under)), id).toBeGreaterThan(3);
    }
  });

  it("shows the card's own outline through Memory Hands' piece, which may cover the whole card", () => {
    // On the tightest board four cards share 212px, about 49 by 55px each: less than the piece, 44px high at least and
    // as wide as its words. So the whole cue is taken as covered, at both ends of the piece's gradient.
    expect(matchSheet).toContain('.match-poker-marker { gap: 6px; min-height: 44px; }');
    const { declarations } = marker();
    expect([...declarations.keys()]).toEqual(['opacity']);
    const opacity = Number(declarations.get('opacity'));
    expect(opacity).toBeGreaterThanOrEqual(0.38);
    const golds = hexes(bodyOf('.match-tone-amber, .match-tone-gold'));
    expect(golds).toHaveLength(2);
    for (const { id, light, ring } of cues())
      for (const gold of golds)
        expect(
          contrast(blend(gold, light, opacity), blend(gold, ring, opacity)),
          id,
        ).toBeGreaterThan(3);
  });

  it('shows the target cell, the colour, the words and the shape of a tray piece that covers the cell', () => {
    // Piece Puzzle, Color Link and Magic reach seven columns. On a 320px screen a cell is under 47px even with no
    // padding around the board, and a tray piece keeps 47px or more once it hangs on `body`.
    const engine = (name: string) => read(`../../../../packages/engine/src/${name}`);
    expect(engine('games/piece-fit.ts')).toContain('8: { rows: 5, width: 7,');
    expect(engine('levels.ts')).toContain(
      "entry('size', '판 크기', '', [5, 5, 6, 6, 7], 'up', square)",
    );
    expect(engine('levels.ts')).toContain(
      "entry('size', '시험판', '', [3, 5, 5, 7, 7], 'up', square)",
    );
    expect(matchSheet).toContain('gap: clamp(2px, .5vw, 5px); }');
    expect(matchSheet).toContain(
      '.match-control { font-size: 13px; padding: 5px 9px; min-width: 47px; }',
    );
    expect((320 - 6 * 2) / 7).toBeLessThan(47);

    // So nothing outside the piece can be counted on: the whole cue is taken as covered.
    const { declarations } = widePiece();
    const opacity = Number(declarations.get('opacity'));
    const [, alpha = ''] =
      /^inset 0 0 0 100vmax #000000([0-9a-f]{2})$/.exec(declarations.get('box-shadow') ?? '') ?? [];
    const shade = parseInt(alpha, 16) / 255;
    const black = '#000000';
    const edge = ['1px 0', '-1px 0', '0 1px', '0 -1px']
      .map((offset) => `drop-shadow(${offset} ${black})`)
      .join(' ');
    expect(wideWords().declarations.get('filter')).toBe(`brightness(0) invert(1) ${edge}`);
    expect(wideWords().declarations.get('opacity')).toBe('1');
    const squareFilter = wideShape().declarations.get('filter') ?? '';
    expect(squareFilter.endsWith(` ${edge}`)).toBe(true);
    const gain = Number(/^brightness\(([\d.]+)\) /.exec(squareFilter)?.[1]);

    const toHex = (colour: Rgb) =>
      `#${colour.map((value) => Math.min(255, Math.round(value)).toString(16).padStart(2, '0')).join('')}`;
    const seen = (colour: string, under: string) => blend(colour, under, opacity);
    const shaded = (colour: string) => toHex(blend(black, colour, shade));
    const squares = [
      '.match-shape i',
      ...['mint', 'blue', 'red', 'purple'].map((tone) => `.match-tone-${tone} .match-shape i`),
    ].map((selector) => {
      const colour = /background: (#[0-9a-f]{6})/.exec(bodyOf(selector))?.[1] ?? '';
      return toHex(rgb(colour).map((value) => value * gain));
    });
    const letters = [
      ...matchSheet.matchAll(/\.match-tone-link-[a-n] \{ background: (#[0-9a-f]{6});/g),
    ].map(([, colour = '']) => colour);
    expect(letters).toHaveLength(14);
    const tones = [
      '.match-tone-amber, .match-tone-gold',
      '.match-tone-mint, .match-tone-green',
      '.match-tone-blue',
      '.match-tone-red',
      '.match-tone-purple',
      '.match-tone-wood',
      '.match-tone-stone',
    ].flatMap((selector) => hexes(bodyOf(selector)));
    expect(tones).toHaveLength(14);
    const pieces = [...letters, ...tones, ...ivory().backgrounds].map(shaded);
    // The default theme paints Magic's tile with a picture, which hides the shade: its plain colour counts there.
    const pictured =
      /\[data-puzzle="tower"\]\.match-tone-ivory \{\s*background: (#[0-9a-f]{6})/.exec(
        read('./styles/board-art.css'),
      )?.[1];

    for (const { id, light, ring } of cues()) {
      const covers = id === 'default' ? [...pieces, pictured ?? ''] : pieces;
      for (const cover of covers)
        expect(contrast(seen(cover, light), seen(cover, ring)), `${id} ${cover}`).toBeGreaterThan(
          3,
        );
      // The words and the squares may lie on the outline, the ring, an empty cell or a pale piece beside it.
      for (const under of [light, ring, emptyPlace(), ...ivory().backgrounds]) {
        expect(contrast(seen('#ffffff', under), seen(black, under)), id).toBeGreaterThan(4.5);
        for (const square of squares)
          expect(contrast(seen(square, under), seen(black, under)), id).toBeGreaterThan(3);
      }
    }

    // Color Link pairs pieces by colour: each keeps over two fifths of its distance to every other one.
    const apart = (one: Rgb, other: Rgb) =>
      Math.hypot(...one.map((value, index) => value - (other[index] ?? 0)));
    for (const one of letters)
      for (const other of letters.filter((letter) => letter !== one))
        expect(
          apart(seen(shaded(one), emptyPlace()), seen(shaded(other), emptyPlace())),
          `${one} ${other}`,
        ).toBeGreaterThan(0.4 * apart(rgb(one), rgb(other)));
  });

  it('shows a target painted with a picture through a tray piece that covers it', () => {
    const boardArt = read('./styles/board-art.css');
    const kits = read('../../public/assets/ui/ui-kits.css');
    // Middle and light colours sampled from the pictures in public/assets/ui. A picture that fills its `border-image`
    // hides the inset ring, so the ring is not counted here.
    const pictures = [
      {
        place: '[data-puzzle="socket"]',
        kit: 'puzzle-felt-socket',
        colours: ['#142616'],
        pale: false,
      },
      {
        place: '[data-puzzle="slot"]',
        kit: 'puzzle-slate-slot',
        colours: ['#363736'],
        pale: false,
      },
      {
        place: '[data-puzzle="number"].match-tone-ivory',
        kit: 'puzzle-ivory',
        colours: ['#dfcdb0', '#e6d4b9'],
        pale: true,
      },
      {
        place: '.match-poker-face',
        kit: 'match-card-stock',
        colours: ['#e4c6a2', '#e9d0af'],
        pale: true,
      },
    ];
    const contrasted = pictured('filter');
    const swapped = pictured('outline');
    const amount = Number(
      /^contrast\(([\d.]+)\)$/.exec(contrasted.declarations.get('filter') ?? '')?.[1],
    );
    const filtered = (colour: string) =>
      `#${rgb(colour)
        .map((value) => Math.min(255, Math.max(0, Math.round((value - 127.5) * amount + 127.5))))
        .map((value) => value.toString(16).padStart(2, '0'))
        .join('')}`;

    // On a pale picture the dark ring is an outline, which is painted above the picture, and the light one is outside.
    expect(swapped.declarations.get('outline')).toBe('4px solid var(--match-green)');
    expect(swapped.declarations.get('outline-offset')).toBe('-4px');
    expect(swapped.declarations.get('box-shadow')).toBe('0 0 0 2px var(--focus)');
    for (const { selector } of [contrasted, swapped]) {
      expect(selector).toContain(`${over().selector}:is(`);
      // Both keep every part of the plain cue's selector and add to it, so they win in either order.
      expect(selector).toMatch(/^:root\[data-theme\]:not\(\[data-image-free\]\) #game /);
    }

    const light = filtered(cues().find(({ id }) => id === 'default')?.light ?? '');
    const dark = filtered(/--match-green: (#[0-9a-f]{6});/.exec(matchSheet)?.[1] ?? '');
    const { declarations } = widePiece();
    const opacity = Number(declarations.get('opacity'));
    const shade =
      parseInt(/#000000([0-9a-f]{2})$/.exec(declarations.get('box-shadow') ?? '')?.[1] ?? '', 16) /
      255;
    // Magic's own tile is a picture too, which hides its shade; the other pieces are Color Link's and the tones.
    const covers = [
      rgb('#dfcdb0'),
      rgb('#e6d4b9'),
      ...[
        ...[...matchSheet.matchAll(/\.match-tone-link-[a-n] \{ background: (#[0-9a-f]{6});/g)].map(
          ([, colour = '']) => colour,
        ),
        ...hexes(bodyOf('.match-tone-amber, .match-tone-gold')),
        ...ivory().backgrounds,
      ].map((colour) => blend('#000000', colour, shade)),
    ];
    expect(covers).toHaveLength(2 + 14 + 2 + 2);
    const through = (cover: Rgb, under: string) => {
      const below = rgb(under);
      return cover.map((value, index) => value * opacity + (below[index] ?? 0) * (1 - opacity));
    };
    for (const { place, kit, colours, pale } of pictures) {
      expect(`${boardArt}${matchSheet}`).toContain(`border-image: var(--kit-${kit})`);
      expect(kits).toMatch(new RegExp(`--kit-${kit}: [^;]* fill /`));
      const [base = ''] = place.split('.match-tone');
      expect(contrasted.selector).toContain(base);
      expect(swapped.selector.includes(place)).toBe(pale);
      for (const colour of colours) {
        const under = filtered(colour);
        for (const cover of covers) {
          expect(
            contrast(through(cover, pale ? dark : light), through(cover, under)),
            `${kit} ${cover.join()}`,
          ).toBeGreaterThan(3);
          // The light and the dark ring also differ from each other, whatever the picture.
          if (pale)
            expect(contrast(through(cover, light), through(cover, dark))).toBeGreaterThan(3);
        }
        // The white words of the piece and their black edge, over the picture and both rings.
        for (const below of [under, light, dark])
          expect(
            contrast(blend('#ffffff', below, opacity), blend('#000000', below, opacity)),
            kit,
          ).toBeGreaterThan(4.5);
      }
    }
  });

  it('keeps the number on the dragged piece readable over an empty place', () => {
    const { ink, backgrounds } = ivory();
    expect(backgrounds).toHaveLength(2);
    for (const background of backgrounds)
      expect(
        contrast(asDragged(ink, emptyPlace()), asDragged(background, emptyPlace())),
      ).toBeGreaterThan(4.5);
  });

  it('wins over the ready and hover looks in either load order', () => {
    const mine = specificity(over().selector);
    for (const ready of [
      '.match-holding .match-drop-ready',
      '.match-holding .match-cell.match-prop.match-drop-ready',
      '.match-drop-ready:hover',
      'button.match-cell:not(:disabled):hover',
      'button.match-control.match-prop:not(:disabled):hover',
    ]) {
      expect(matchSheet).toContain(ready);
      expect(mine, ready).toBeGreaterThan(specificity(ready));
    }
    expect(sheet).not.toContain('!important');
  });

  it('wins over a place that is already selected, and over the shadow resets that carry an id', () => {
    const mine = specificity(over().selector);
    // Tap Lone Number's card A, then drag card B onto it: A keeps `aria-pressed` and both of its dock rules.
    const dock =
      '#game .match-panel[data-match-layout="lone-number"] .lone-number-dock .match-control';
    const pressed = '#game .lone-number-dock .match-control[aria-pressed="true"]';
    expect(matchSheet).toContain(`${dock} {`);
    const selected = [...matchSheet.matchAll(/([^{};]+)\{[^{}]*\boutline\b[^{}]*\}/g)]
      .map(([, selector = '']) => selector.trim())
      .filter((selector) => selector.endsWith('[aria-pressed="true"]') && !/[(,]/.test(selector));
    expect(selected).toContain(pressed);
    for (const rule of [dock, ...selected]) expect(mine, rule).toBeGreaterThan(specificity(rule));

    // `:is()` counts as its heaviest entry, which in this reset is the overflowing dock.
    const heaviest = '.match-panel[data-overflow] .match-dock';
    expect(monochrome).toContain(`    ${heaviest},`);
    expect(mine).toBeGreaterThan(specificity(`:root[data-workspace-monochrome] #game ${heaviest}`));
  });

  it('leaves Card Janggi and the slot frames to match.css', () => {
    expect(rules).toHaveLength(11);
    for (const { selector } of [source(), over()])
      expect(selector).toMatch(
        /^(?:#game )?\.match-panel\.match-holding:not\(\[data-match-layout="janggi"\]\) [^\s,]+$/,
      );
    for (const { selector } of [sourceShade(), sourceDetail()])
      expect(selector.startsWith(source().selector)).toBe(true);
    for (const { selector } of [pictured('filter'), pictured('outline')])
      expect(selector).toContain(over().selector);
    // The dragged piece hangs on `body`; the same guard decides whether it changes.
    for (const { selector } of [ghost(), marker(), widePiece(), wideWords(), wideShape()])
      expect(selector).toContain(
        'body:has(#game .match-panel.match-holding:not([data-match-layout="janggi"]) .match-drop-over) > .match-drag-ghost',
      );
    expect(view).toContain('document.body.append(ghost)');
    // The view puts both the layout and `match-holding` on the panel, so the guard reads the right element.
    expect(view).toContain('panel.dataset.matchLayout = token(view.layout)');
    expect(view).toContain("panel.classList.toggle('match-holding'");
    for (const kept of [
      '[data-match-style="janggi-queue"] .match-drop-over {',
      '[data-match-layout="janggi"] .match-drag-source > :not(.match-badge) { opacity: .38; }',
      ':is(.match-janggi-empty, .match-janggi-used, .match-code-empty):not(.match-drop-over) {',
    ])
      expect(matchSheet).toContain(kept);
  });

  it('declares nothing that moves the layout or loads a picture', () => {
    const allowed = ['opacity', 'outline', 'outline-offset', 'filter', 'box-shadow'];
    for (const { declarations } of rules)
      for (const property of declarations.keys()) expect(allowed).toContain(property);
    expect(sheet).not.toContain('url(');
    expect(sheet).not.toContain('@');
  });
});
