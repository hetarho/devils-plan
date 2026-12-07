import { atlasPosition } from '../ui/effects.ts';

/** A square picture cut from any 4×4 atlas, drawn by the copied `.sprite` styles. */
export function AtlasSprite({
  url,
  frame,
  className = '',
}: {
  url: string;
  frame: number;
  className?: string;
}) {
  return (
    <i
      className={`sprite ${className}`.trim()}
      style={{ backgroundImage: `url("${url}")`, backgroundPosition: atlasPosition(frame) }}
      aria-hidden="true"
    />
  );
}
