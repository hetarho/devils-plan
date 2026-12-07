import { useEffect, useState } from 'react';

/** What a live table draws when it already shows the match score (PLAY-10), as the legacy page measured it. */
export const TABLE_SCORE = '#variant-board :is([data-match-score], .gem-stat, .heavy-penalty)';

/**
 * Whether the drawn table shows the match score. It is read from the page, so it holds for a table that loads
 * late and for a match that puts its boards away on a narrow window.
 */
export function useTableScore(active: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const measure = () => {
      setShown(document.querySelector(TABLE_SCORE) !== null);
    };
    measure();
    const board = document.getElementById('variant-board');
    if (!board) return;
    const observer = new MutationObserver(measure);
    observer.observe(board, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [active]);
  return shown;
}
