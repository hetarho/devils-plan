import { useEffect, useRef } from 'react';
import { createCubeBoard } from './cube-board.ts';

/**
 * The turning assembly of Cube Count (PLAY-1, DESIGN-4). The board owns its canvas (the lit scene replaces the
 * flat one), so React renders only the host element and the canvas is made and given back here.
 */
export function CubeStage({
  board,
  serverTime,
  startedAt,
}: {
  board: readonly (readonly number[])[];
  serverTime: number;
  startedAt: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<ReturnType<typeof createCubeBoard>>(null);
  const layers = JSON.stringify(board);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const canvas = document.createElement('canvas');
    canvas.id = 'board';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '일정한 속도로 회전하는 3D 큐브 더미');
    node.append(canvas);
    handle.current = createCubeBoard(canvas);
    return () => {
      handle.current?.dispose();
      handle.current = null;
      node.replaceChildren();
    };
  }, []);

  // A new view of the same round leaves the turning as it is: only a new assembly restarts it.
  useEffect(() => {
    handle.current?.set(JSON.parse(layers) as unknown, serverTime - startedAt);
    // `serverTime` is read once per assembly: the board keeps its own clock after that.
  }, [layers, startedAt]);

  return <div ref={host} style={{ display: 'contents' }} />;
}
