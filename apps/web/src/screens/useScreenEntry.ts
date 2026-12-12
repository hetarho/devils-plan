import { useLayoutEffect } from 'react';

/** Scroll and focus before paint so the heading cannot steal focus from an early edit. */
export function useScreenEntry(headingId: string): void {
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById(headingId)?.focus({ preventScroll: true });
  }, [headingId]);
}
