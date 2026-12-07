import { FX_ATLAS, atlasPosition } from '../ui/effects.ts';

/** A square picture cut from the FX atlas, drawn by the copied `.sprite` styles. */
export function Sprite({ frame, className = '' }: { frame: number; className?: string }) {
  return (
    <i
      className={`sprite ${className}`.trim()}
      style={{ backgroundImage: `url("${FX_ATLAS}")`, backgroundPosition: atlasPosition(frame) }}
      aria-hidden="true"
    />
  );
}
