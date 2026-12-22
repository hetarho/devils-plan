/** Size and resolution requirements from DESIGN-19 and DESIGN-20. */
export const ART_LIMITS = {
  pixelsPerCss: 2,
  smallPixelsPerCss: 3,
  smallMaxCss: 64,
  informativeMinCss: 24,
  tightInformativeMinCss: 20,
  panelCornerMinCss: 12,
  controlCornerMinCss: 8,
} as const;

export interface ImageSize {
  width: number;
  height: number;
}

export interface ArtUse {
  location: string;
  kind: 'whole' | 'sliced' | 'texture' | 'scene';
  source: ImageSize;
  largest: ImageSize;
  smallest: ImageSize;
  informative: boolean;
  growing: boolean;
  kit?: string;
  corner?: { size: number; surface: 'panel' | 'control' };
  /** The named atlas frame drawn here; every use of an atlas names one. */
  frame?: string;
  verdict: 'ok' | 'fix';
  /** The task that fixes a `fix` use. */
  task?: string;
  /** The inbox suggestion that raised a `fix` use no task covers. */
  suggestion?: string;
}

export interface ArtEntry {
  file: string;
  uses: ArtUse[];
  /** Atlas frames that are not drawn, or why a whole file is not. */
  unused?: string[];
}

/** The pixel size of each named frame, by atlas file. */
export type ArtAtlases = ReadonlyMap<string, ReadonlyMap<string, ImageSize>>;

/** The frames of an atlas manifest with square cells. Each `spare` cell is named by its index. */
export function atlasFrames(manifest: unknown): Map<string, ImageSize> {
  const { cell, frames } = (manifest ?? {}) as { cell?: unknown; frames?: unknown };
  if (typeof cell !== 'number' || !(cell > 0) || !Array.isArray(frames)) {
    throw new Error('Invalid atlas manifest');
  }
  const named = new Map<string, ImageSize>();
  for (const [index, name] of frames.entries()) {
    if (typeof name !== 'string' || !name) throw new Error('Invalid atlas frame name');
    const key = name === 'spare' ? `spare:${String(index)}` : name;
    if (named.has(key)) throw new Error(`Duplicate atlas frame: ${key}`);
    named.set(key, { width: cell, height: cell });
  }
  return named;
}

/**
 * The kit names of `ui-kits.json`, an object keyed by kit name. Each kit is built to
 * `assets/ui/<name>.webp`, which must exist.
 */
export function kitNames(
  manifest: unknown,
  files: ReadonlyMap<string, ImageSize>,
): { kits: Set<string>; errors: string[] } {
  const isObject = (value: unknown): value is object =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isObject(manifest)) throw new Error('Invalid kit manifest');
  const kits = new Set<string>();
  const errors: string[] = [];
  for (const [name, kit] of Object.entries(manifest)) {
    if (!isObject(kit)) throw new Error(`Invalid kit manifest entry: ${name}`);
    const file = `assets/ui/${name}.webp`;
    if (files.has(file)) kits.add(name);
    else errors.push(`kit ${name}: missing file ${file}`);
  }
  return { kits, errors };
}

/** Whether a use read from JSON carries every field the checks rest on. */
function isComplete(use: ArtUse): boolean {
  const raw = use as Partial<Record<keyof ArtUse, unknown>>;
  const isSize = (value: unknown) => {
    const { width, height } = (value ?? {}) as Partial<ImageSize>;
    return [width, height].every((side) => Number.isFinite(side) && Number(side) > 0);
  };
  return (
    typeof raw.location === 'string' &&
    raw.location !== '' &&
    ['whole', 'sliced', 'texture', 'scene'].includes(raw.kind as string) &&
    [raw.source, raw.largest, raw.smallest].every(isSize) &&
    typeof raw.informative === 'boolean' &&
    typeof raw.growing === 'boolean' &&
    (raw.verdict === 'ok' || raw.verdict === 'fix')
  );
}

/** Validate the inventory against the actual public files, atlas frames and committed kit names. */
export function validateArtInventory(
  entries: ArtEntry[],
  files: ReadonlyMap<string, ImageSize>,
  kits: ReadonlySet<string>,
  atlases: ArtAtlases = new Map(),
): { errors: string[]; fixes: number } {
  const errors: string[] = [];
  let fixes = 0;
  const listed = new Set<string>();
  for (const entry of entries) {
    if (listed.has(entry.file)) errors.push(`${entry.file}: duplicate entry`);
    listed.add(entry.file);
    const file = files.get(entry.file);
    if (!file) errors.push(`${entry.file}: missing file`);
    const frames = atlases.get(entry.file);
    const unused = entry.unused ?? [];
    if (!frames && !entry.uses.length && !unused.length) {
      errors.push(`${entry.file}: no use and no reason it is unused`);
    }
    if (frames) {
      const drawn = new Set(entry.uses.map((use) => use.frame));
      for (const name of unused) {
        if (!frames.has(name)) errors.push(`${entry.file}: unknown unused frame ${name}`);
        else if (drawn.has(name)) errors.push(`${entry.file}: frame ${name} is drawn and unused`);
      }
      for (const name of frames.keys()) {
        if (!drawn.has(name) && !unused.includes(name)) {
          errors.push(`${entry.file}: unlisted frame ${name}`);
        }
      }
    }
    for (const use of entry.uses) {
      const label = `${entry.file}: ${use.location}`;
      if (!isComplete(use)) {
        errors.push(`${label}: incomplete use`);
        continue;
      }
      const frame = use.frame === undefined ? undefined : frames?.get(use.frame);
      if (frames && !frame) errors.push(`${label}: atlas use names no known frame`);
      if (!frames && use.frame !== undefined) {
        errors.push(`${label}: frame named without an atlas manifest`);
      }
      if (use.verdict === 'fix') {
        fixes++;
        const raised =
          use.task === undefined
            ? /^[0-9a-f]{8}$/.test(use.suggestion ?? '')
            : /^T45[0-7]$|^T44[7-9]$/.test(use.task);
        if (!raised) errors.push(`${label}: fix needs a task T447–T457 or an inbox suggestion`);
        continue;
      }
      // A vector picture has no pixel count to run out of.
      const vector = entry.file.endsWith('.svg');
      const drawnFrom = frame ?? file;
      if (
        !vector &&
        drawnFrom &&
        (use.source.width > drawnFrom.width || use.source.height > drawnFrom.height)
      ) {
        errors.push(`${label}: source exceeds file`);
      }
      const ratio =
        use.kind === 'sliced' ||
        Math.max(use.largest.width, use.largest.height) <= ART_LIMITS.smallMaxCss
          ? ART_LIMITS.smallPixelsPerCss
          : ART_LIMITS.pixelsPerCss;
      if (
        !vector &&
        (use.source.width < use.largest.width * ratio ||
          use.source.height < use.largest.height * ratio)
      ) {
        errors.push(`${label}: insufficient pixels`);
      }
      if (
        use.informative &&
        (Math.min(use.largest.width, use.largest.height) < ART_LIMITS.informativeMinCss ||
          Math.min(use.smallest.width, use.smallest.height) < ART_LIMITS.tightInformativeMinCss)
      ) {
        errors.push(`${label}: informative picture too small`);
      }
      if ((use.growing || use.kind === 'sliced') && (!use.kit || !kits.has(use.kit))) {
        errors.push(`${label}: growing or sliced surface has no kit`);
      }
      if (
        use.corner &&
        use.corner.size <
          (use.corner.surface === 'panel'
            ? ART_LIMITS.panelCornerMinCss
            : ART_LIMITS.controlCornerMinCss)
      ) {
        errors.push(`${label}: corner too small`);
      }
    }
  }
  for (const file of files.keys()) if (!listed.has(file)) errors.push(`${file}: unlisted file`);
  return { errors, fixes };
}

/**
 * Read the encoded dimensions without decoding image pixels. An icon file gives its largest picture
 * and an SVG its view box. Reject truncated or unknown files.
 */
export function imageSize(bytes: Uint8Array): ImageSize {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  const size = (width: number, height: number): ImageSize => {
    if (!width || !height) throw new Error('Invalid image dimensions');
    return { width, height };
  };
  if (bytes.length >= 24 && ascii(0, 8) === '\x89PNG\r\n\x1a\n' && ascii(12, 4) === 'IHDR') {
    return size(view.getUint32(16), view.getUint32(20));
  }
  if (bytes.length >= 20 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const u24 = (offset: number) =>
        view.getUint16(offset, true) | (view.getUint8(offset + 2) << 16);
      return size(u24(24) + 1, u24(27) + 1);
    }
    if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (chunk === 'VP8 ' && bytes.length >= 30 && ascii(23, 3) === '\x9d\x01\x2a') {
      return size(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
  }
  if (bytes.length >= 22 && view.getUint32(0) === 0x00000100) {
    // ICO: a directory of 16-byte entries whose width and height bytes read 0 as 256.
    const count = view.getUint16(4, true);
    if (count && bytes.length >= 6 + count * 16) {
      const sides = Array.from({ length: count }, (_, i) => ({
        width: view.getUint8(6 + i * 16) || 256,
        height: view.getUint8(7 + i * 16) || 256,
      }));
      return sides.reduce((best, side) => (side.width > best.width ? side : best));
    }
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (
        [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
          marker,
        )
      ) {
        if (length < 7) break;
        return size(view.getUint16(offset + 5), view.getUint16(offset + 3));
      }
      offset += length;
    }
  }
  const svg = /<svg\b[^>]*>/.exec(new TextDecoder().decode(bytes))?.[0];
  if (svg) {
    const box = /\bviewBox\s*=\s*["']\s*\S+[\s,]+\S+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(svg);
    const side = (name: string) =>
      Number(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`).exec(svg)?.[1]);
    return box ? size(Number(box[1]), Number(box[2])) : size(side('width'), side('height'));
  }
  throw new Error('Unsupported or truncated image');
}
