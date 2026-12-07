import { useLayoutEffect, useRef } from 'react';

// React places for the DOM nodes the imperative match renderer owns.

// Each shared node lives in the slot mounted last; when that slot goes, it returns to the one before.
const slots = new WeakMap<HTMLElement, HTMLElement[]>();

/**
 * Shows a node owned by the renderer, such as the game information box, which the inline status panel and the
 * sheet both show: the node can stand in one place only, so the newest slot holds it.
 */
export function SharedSlot({ node }: { node: HTMLElement }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = host.current;
    if (!place) return;
    const stack = slots.get(node) ?? [];
    slots.set(node, [...stack, place]);
    place.append(node);
    return () => {
      const rest = (slots.get(node) ?? []).filter((other) => other !== place);
      slots.set(node, rest);
      if (node.parentNode === place) rest.at(-1)?.append(node);
    };
  }, [node]);
  return <span ref={host} style={{ display: 'contents' }} />;
}

/**
 * Moves a node into the sheet while it is open and puts it back where it stood when the sheet closes, as the
 * legacy sheet did; a node whose place is gone by then is dropped.
 */
export function SheetSlot({ node }: { node: HTMLElement }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = host.current;
    if (!place) return;
    const mark = document.createComment('sheet');
    if (node.parentNode) node.replaceWith(mark);
    place.replaceChildren(node);
    place.scrollTop = 0;
    return () => {
      if (mark.isConnected) mark.replaceWith(node);
      else node.remove();
    };
  }, [node]);
  return <div ref={host} style={{ display: 'contents' }} />;
}
