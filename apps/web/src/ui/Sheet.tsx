import { Dialog } from '@base-ui/react/dialog';
import { domMin, LazyMotion, useAnimationControls, useReducedMotion } from 'motion/react';
import { div as MotionDiv } from 'motion/react-m';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';

// The one sheet a player opens to consult what the screen put away: rules, standings, records, a board kept
// for reference. It rises from the bottom edge on a narrow screen and stands over the table on a wide one
// (the layout is in styles/sheet.css). While it is open it is the only thing that scrolls, focus stays inside
// it, and a press on the dimmed table or Escape puts it away. Its leave is in styles/sheet-motion.css.

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}

/** The legacy rise: 28px up and a fade in 0.2 s; viewers who asked for less motion get none. */
export const SHEET_RISE = { distance: 28, seconds: 0.2 } as const;

type SheetContent = Pick<SheetProps, 'title' | 'children'>;

/** What the sheet shows: callers clear the title and the content as they close, so a leaving sheet keeps its last. */
export function sheetContent(open: boolean, given: SheetContent, last: SheetContent): SheetContent {
  if (!open) return last;
  return given.title === last.title && given.children === last.children ? last : given;
}

type RiseControls = Pick<ReturnType<typeof useAnimationControls>, 'start' | 'stop'>;

export function startRise(controls: RiseControls, calm: boolean) {
  void controls.start(
    { y: 0, opacity: 1 },
    calm ? { duration: 0 } : { duration: SHEET_RISE.seconds, ease: 'easeOut' },
  );
}

/** Motion's running opacity outranks the CSS leave, so a sheet closed while it rises stops where it is. */
export function stopRise(controls: RiseControls) {
  controls.stop();
}

/** The popup's element. It mounts with the popup, which is when the rise can start. */
function RisingDiv({ open, ...props }: { open: boolean } & ComponentProps<typeof MotionDiv>) {
  const calm = useReducedMotion() ?? false;
  const controls = useAnimationControls();
  useEffect(() => {
    if (open) startRise(controls, calm);
  }, [open, calm, controls]);
  // Before the paint that starts the leave.
  useLayoutEffect(() => {
    if (!open) stopRise(controls);
  }, [open, controls]);
  return (
    <MotionDiv
      {...props}
      initial={calm ? false : { y: SHEET_RISE.distance, opacity: 0 }}
      animate={controls}
    />
  );
}

export function Sheet({ open, onOpenChange, title, children }: SheetProps) {
  const given = { title, children };
  const [last, setLast] = useState<SheetContent>(given);
  const shown = sheetContent(open, given, last);
  if (shown !== last) setLast(shown);
  return (
    <LazyMotion features={domMin}>
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Backdrop className="sheet-backdrop" />
          <Dialog.Popup className="sheet" render={<RisingDiv open={open} />}>
            {/* A press on an inert frame lands on the popup, not on the table behind it. */}
            <div className="sheet-frame" inert={!open}>
              <header className="sheet-head">
                <Dialog.Title render={<h2 />}>{shown.title}</Dialog.Title>
                <Dialog.Close className="sheet-close">닫기</Dialog.Close>
              </header>
              <div className="sheet-body">{shown.children}</div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </LazyMotion>
  );
}
