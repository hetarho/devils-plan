import { useState } from 'react';
import { setSound, soundOn } from '../ui/effects.ts';

/** The site bar: wordmark, the sound switch and, on the room screens, the player ID that reopens the entry. */
export function TopBar({
  name,
  onPlayerMenu,
}: {
  name: string;
  onPlayerMenu: (() => void) | null;
}) {
  const [on, setOn] = useState(soundOn);
  return (
    <header className="topbar">
      <div className="shell topbar-inner">
        <a href="/" className="wordmark display-text" aria-label="두뇌게임 홈">
          <span className="brand-icon" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          두뇌게임
        </a>
        <div className="topbar-actions">
          <button
            type="button"
            className="frame secondary sound-toggle"
            aria-pressed={on}
            onClick={() => {
              setSound(!on);
              setOn(!on);
            }}
          >
            {on ? '소리 켜짐' : '소리 꺼짐'}
          </button>
          {onPlayerMenu && name && (
            <button
              type="button"
              className="frame secondary"
              id="player-menu"
              onClick={onPlayerMenu}
            >
              <span>{name}</span> <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
