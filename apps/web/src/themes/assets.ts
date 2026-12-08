/** Read the theme override at paint time so mounted atlas elements switch without a redraw. */
export function assetImageValue(image: string): string {
  return `var(--theme-asset-image, ${image})`;
}

export function assetImage(path: string): string {
  return assetImageValue(`url("${path}")`);
}
