import { useEffect, useRef, useState } from 'react';
import { Sheet } from '../ui/Sheet.tsx';
import { createMatchView } from './match-view.ts';
import type { CubeBoard, MatchViewHandle, OnPlay } from './match-view.ts';
import type { View } from './match-model.ts';
import { SheetSlot } from './NodeSlot.tsx';
import './styles/match-drag.css';

export interface MatchTableProps {
  gameId: string;
  view: View;
  selfId?: string;
  serverTime?: number;
  onPlay: OnPlay;
  /** The game information box the renderer files standings and records into (shown by `SharedSlot`). */
  info: HTMLElement;
  createCube?: (canvas: HTMLCanvasElement) => CubeBoard;
}

/**
 * The generic match screen: the legacy renderer mounted on the play table. It is created once per game and fed
 * every new view; what it puts away opens in the play sheet.
 */
export function MatchTable({
  gameId,
  view,
  selfId,
  serverTime,
  onPlay,
  info,
  createCube,
}: MatchTableProps) {
  const target = useRef<HTMLDivElement>(null);
  const handle = useRef<MatchViewHandle>(null);
  const play = useRef(onPlay);
  const [sheet, setSheet] = useState<{ title: string; node: HTMLElement } | null>(null);
  const shown = useRef<HTMLElement | null>(null);

  useEffect(() => {
    play.current = onPlay;
  }, [onPlay]);

  useEffect(() => {
    const node = target.current;
    if (!node) return;
    const view = createMatchView(node, (...args) => play.current(...args), gameId, {
      info,
      openSheet(title, content) {
        shown.current = content;
        setSheet({ title, node: content });
      },
      closeSheet(content) {
        if (!shown.current || (content && shown.current !== content)) return;
        shown.current = null;
        setSheet(null);
      },
      ...(createCube ? { createCube } : {}),
    });
    handle.current = view;
    return () => {
      handle.current = null;
      view.destroy();
    };
  }, [gameId, info, createCube]);

  useEffect(() => {
    handle.current?.update(view, selfId, serverTime);
  }, [view, selfId, serverTime, gameId]);

  return (
    <>
      <div ref={target} className="match-host" style={{ display: 'contents' }} />
      <Sheet
        open={sheet !== null}
        onOpenChange={(open) => {
          if (open) return;
          shown.current = null;
          setSheet(null);
        }}
        title={sheet?.title ?? ''}
      >
        {sheet && <SheetSlot node={sheet.node} />}
      </Sheet>
    </>
  );
}
