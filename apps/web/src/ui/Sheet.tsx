import { Dialog } from '@base-ui/react/dialog';
import { domMin, LazyMotion, useReducedMotion } from 'motion/react';
import { div as MotionDiv } from 'motion/react-m';
import type { ReactNode } from 'react';

// The one sheet a player opens to consult what the screen put away: rules, standings, records, a board kept
// for reference. It rises from the bottom edge on a narrow screen and stands over the table on a wide one
// (the layout is in styles/sheet.css). While it is open it is the only thing that scrolls, focus stays inside
// it, and a press on the dimmed table or Escape puts it away.

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}

/** The legacy rise: 28px up and a fade in 0.2 s; viewers who asked for less motion get none. */
export const SHEET_RISE = { distance: 28, seconds: 0.2 } as const;

export function Sheet({ open, onOpenChange, title, children }: SheetProps) {
  const calm = useReducedMotion();
  return (
    <LazyMotion features={domMin}>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Backdrop className="sheet-backdrop" />
          <Dialog.Popup
            className="sheet"
            render={
              <MotionDiv
                initial={calm ? false : { y: SHEET_RISE.distance, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={
                  calm ? { duration: 0 } : { duration: SHEET_RISE.seconds, ease: 'easeOut' }
                }
              />
            }
          >
            <div className="sheet-frame">
              <header className="sheet-head">
                <Dialog.Title render={<h2 />}>{title}</Dialog.Title>
                <Dialog.Close className="sheet-close">닫기</Dialog.Close>
              </header>
              <div className="sheet-body">{children}</div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </LazyMotion>
  );
}
