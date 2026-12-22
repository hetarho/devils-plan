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
  verdict: 'ok' | 'fix';
  task?: string;
}

export interface ArtEntry {
  file: string;
  uses: ArtUse[];
}

/** Validate the inventory against the actual public files and committed kit names. */
export function validateArtInventory(
  entries: ArtEntry[],
  files: ReadonlyMap<string, ImageSize>,
  kits: ReadonlySet<string>,
): { errors: string[]; fixes: number } {
  const errors: string[] = [];
  let fixes = 0;
  const listed = new Set<string>();
  for (const entry of entries) {
    if (listed.has(entry.file)) errors.push(`${entry.file}: duplicate entry`);
    listed.add(entry.file);
    const file = files.get(entry.file);
    if (!file) errors.push(`${entry.file}: missing file`);
    for (const use of entry.uses) {
      const label = `${entry.file}: ${use.location}`;
      if (use.verdict === 'fix') {
        fixes++;
        if (!/^T45[0-7]$|^T44[7-9]$/.test(use.task ?? '')) {
          errors.push(`${label}: fix needs a task T447–T457`);
        }
        continue;
      }
      if (file && (use.source.width > file.width || use.source.height > file.height)) {
        errors.push(`${label}: source exceeds file`);
      }
      const ratio =
        use.kind === 'sliced' ||
        Math.max(use.largest.width, use.largest.height) <= ART_LIMITS.smallMaxCss
          ? ART_LIMITS.smallPixelsPerCss
          : ART_LIMITS.pixelsPerCss;
      if (
        use.source.width < use.largest.width * ratio ||
        use.source.height < use.largest.height * ratio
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

/** Read the encoded dimensions without decoding image pixels. Reject truncated or unknown files. */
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
  throw new Error('Unsupported or truncated image');
}
