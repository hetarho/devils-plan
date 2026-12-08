/** Read the theme override at paint time so mounted atlas elements switch without a redraw. */
export function assetImage(path: string): string {
  return `var(--theme-asset-image, url("${path}"))`;
}
