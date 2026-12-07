import { useEffect } from 'react';

/** As the legacy `showScreen`: each screen opens at its top with its heading focused. */
export function useScreenEntry(headingId: string): void {
  useEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById(headingId)?.focus({ preventScroll: true });
  }, [headingId]);
}
