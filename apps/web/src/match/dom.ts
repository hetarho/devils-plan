import { assetImage, assetImageValue } from '../themes/assets.ts';
import { frameAt } from './match-art.ts';
import type { Icon } from './match-art.ts';

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  value?: string | number | null,
  className?: string,
): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (value !== undefined && value !== null) result.textContent = String(value);
  if (className) result.className = className;
  return result;
}

export const text = (value: string | number | null | undefined) =>
  value !== undefined && value !== null && String(value).length > 0;

// One square frame of a 4×4 sheet as a small picture: a marker, a token, a chip.
export function sprite(className: string, { atlas, frame }: Icon) {
  const icon = element('i', undefined, className);
  icon.style.backgroundImage = assetImage(atlas);
  icon.style.backgroundSize = '400% 400%';
  icon.style.backgroundPosition = frameAt(frame);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}
export const paint = (
  node: HTMLElement,
  { image, size, position }: { image: string; size: string; position: string },
) => {
  Object.assign(node.style, {
    backgroundImage: assetImageValue(image),
    backgroundSize: size,
    backgroundPosition: position,
  });
};
