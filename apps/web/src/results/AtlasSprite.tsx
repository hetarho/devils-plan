import { assetImage } from '../themes/assets.ts';
import { atlasPosition } from '../ui/effects.ts';

/** A square picture cut from any 4×4 atlas, drawn by the copied `.sprite` styles. */
export function AtlasSprite({
  url,
  frame,
  className = '',
  fallback,
}: {
  url: string;
  frame: number;
  className?: string;
  fallback?: string | undefined;
}) {
  return (
    <i
      className={`sprite ${className}`.trim()}
      style={{ backgroundImage: assetImage(url), backgroundPosition: atlasPosition(frame) }}
      data-art-fallback={fallback}
      aria-hidden="true"
    />
  );
}
