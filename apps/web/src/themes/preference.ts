import { setQuietPresentation } from '../ui/effects.ts';
import { defaultTheme, findTheme } from './catalog.ts';
import type { Theme } from './catalog.ts';

const STORAGE_KEY = 'brain-games-theme';
let activeTheme = defaultTheme;

export function readTheme(): Theme {
  try {
    return findTheme(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return activeTheme;
  }
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme.id);
  } catch {
    // The active theme still applies for this page.
  }
}

/** Apply to the document so popup sheets and announcements outside the React root inherit the theme. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  for (const name of Object.keys(activeTheme.workspace?.tokens ?? {})) {
    root.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(theme.workspace?.tokens ?? {})) {
    root.style.setProperty(name, value);
  }
  root.dataset.theme = theme.id;
  root.toggleAttribute('data-workspace-theme', theme.workspace !== undefined);
  root.toggleAttribute('data-quiet-theme', theme.quiet === true);
  document.title = theme.title;
  setQuietPresentation(theme.quiet === true);
  activeTheme = theme;
}
