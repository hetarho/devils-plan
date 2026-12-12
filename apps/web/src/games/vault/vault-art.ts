import { frames } from '../../match/frames.ts';
import { insetArt, type Art } from '../../match/match-art.ts';
import type { Model, Surface } from '../../match/match-model.ts';

// Keep the inspectable set separate. An inspect action must never select a later reveal.
const ROOM = ['bed', 'vanity', 'sofa', 'gym', 'dress', 'wall', 'snack', 'glass', 'board'] as const;
const VAULT = frames([
  ...ROOM,
  'outlet',
  'socket',
  'keyed',
  'torn-wall',
  'seal',
  'tower',
  'fallen',
] as const);

const picture = (name: keyof typeof VAULT): Art =>
  insetArt('/assets/tabletop/vault-atlas.webp', VAULT[name], name, 'cell');

// The wall stays intact until it is torn. The question mark is public once the piece fits.
function roomObject({ action, tone }: Model) {
  if (!action && tone === 'mint') return picture('keyed');
  if (action?.type === 'insert') return picture('socket');
  if (action?.type === 'tear') {
    if (action.part === 'outlet') return picture('outlet');
    if (action.part === 'wall') return { ...picture('wall'), prop: 'marked-wall' };
  }
  if (action?.type === 'inspect') {
    const part = ROOM.find((part) => part === action.part);
    if (part) return picture(part);
  }
}

export function vaultCell(
  model: Model,
  board: Surface | undefined,
  phase?: string,
): Art | undefined {
  if (board?.style !== 'vault-wall') return;
  const count = board.cells?.length;
  if (count === 9) return roomObject(model);
  if (count === 1 && model.tone === 'purple') return picture('seal');
  if (count !== 3) return;
  if (model.tone === 'amber')
    return insetArt('/assets/matches/market-atlas.webp', 13, 'prize-token', 'cell');
  if (model.tone !== 'stone') return;
  if (phase === 'curse') return picture('fallen');
  if (phase === 'reach' || board.cells?.[1]?.tone === 'amber') return picture('tower');
  // An empty reward slot can mean either a clean removal or a fall. Leave the result to the text.
  return insetArt('/assets/tabletop/puzzle-atlas.webp', 4, 'stone', 'cell');
}
