import { buildVersionSchema } from '@archive/contracts';
import { NET_CONFIG } from './config.ts';
import type { KeyValueStore } from './identity.ts';

// PLAY-14: the server sends its build version in `welcome`; a web build with another version keeps
// its screen and reloads at the next screen change.

/** The commit SHA the build was made from (`VITE_BUILD_VERSION`); unset or empty is `dev`, as on the dev server. */
export const BUILD_VERSION = buildVersionSchema
  .catch('dev')
  .parse(import.meta.env.VITE_BUILD_VERSION);

export const RELOAD_STAMP_KEY = 'brain-games-reload';

export interface ReloaderDeps {
  session: KeyValueStore | null;
  now: () => number;
  reload: () => void;
  guardMs?: number;
}

/**
 * Reloads the page and returns true, unless this tab already reloaded within the guard window or
 * cannot keep the stamp that proves it did; then it returns false and the screen changes as usual.
 */
export function createReloader({
  session,
  now,
  reload,
  guardMs = NET_CONFIG.reloadGuardMs,
}: ReloaderDeps) {
  return (): boolean => {
    try {
      if (!session) return false;
      const last = Number(session.getItem(RELOAD_STAMP_KEY)) || 0;
      if (now() - last < guardMs) return false;
      const stamp = String(now());
      session.setItem(RELOAD_STAMP_KEY, stamp);
      if (session.getItem(RELOAD_STAMP_KEY) !== stamp) return false;
    } catch {
      return false;
    }
    reload();
    return true;
  };
}
