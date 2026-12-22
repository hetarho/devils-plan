import { useLayoutEffect, useState } from 'react';
import { findTheme, themes } from '../themes/catalog.ts';
import { applyTheme, readTheme, saveTheme } from '../themes/preference.ts';
import { setSound, soundOn } from '../ui/effects.ts';
import './topbar-sound.css';

/** Site navigation and local presentation controls. */
export function TopBar({
  name,
  onPlayerMenu,
}: {
  name: string;
  onPlayerMenu: (() => void) | null;
}) {
  const [soundEnabled, setSoundEnabled] = useState(soundOn);
  const [theme, setTheme] = useState(readTheme);
  const on = soundEnabled && !theme.quiet;
  useLayoutEffect(() => {
    applyTheme(theme);
  }, [theme]);
  return (
    <header className="topbar">
      <div className="shell topbar-inner">
        <a href="/" className="wordmark display-text" aria-label={`${theme.title} 홈`}>
          {theme.workspace ? (
            <span className="workspace-mark" aria-hidden="true">
              {theme.workspace.mark}
            </span>
          ) : (
            <span className="brand-icon" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
          )}
          {theme.title}
        </a>
        <div className="topbar-actions">
          <label className="theme-picker">
            <span className="theme-picker-icon" aria-hidden="true">
              ◐
            </span>
            <select
              aria-label="화면 테마"
              value={theme.id}
              onChange={(event) => {
                const selected = findTheme(event.currentTarget.value);
                saveTheme(selected);
                setTheme(selected);
              }}
            >
              {themes.map((option) => (
                <option value={option.id} key={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="frame secondary sound-toggle"
            aria-pressed={on}
            disabled={theme.quiet}
            onClick={() => {
              setSound(!on);
              setSoundEnabled(!on);
            }}
          >
            <span className="sound-toggle-label">{on ? '소리 켜짐' : '소리 꺼짐'}</span>
            <span className="sound-toggle-icon" aria-hidden="true">
              ♪
            </span>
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
