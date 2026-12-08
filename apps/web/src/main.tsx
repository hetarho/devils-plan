import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import { App } from './App.tsx';
import { NET_CONFIG } from './net/config.ts';
import { createIdentity } from './net/identity.ts';
import type { KeyValueStore } from './net/identity.ts';
import { createSession } from './net/session.ts';
import { BUILD_VERSION, createReloader } from './net/version.ts';
import { createAppStore } from './store.ts';
import { applyTheme, readTheme } from './themes/preference.ts';
import { installEffects } from './ui/effects.ts';

// Composes the browser's storage, socket and clock into the app. No service worker is registered:
// a cached shell would fight the version reload (ARCH-10).

const storage = (name: 'localStorage' | 'sessionStorage'): KeyValueStore | null => {
  try {
    return window[name];
  } catch {
    return null;
  }
};
applyTheme(readTheme());
const local = storage('localStorage');
const session = storage('sessionStorage');

// Only a reload of this tab keeps its tab ID; a new, duplicated or restored tab makes a new one (ARCH-8).
const navigation = performance.getEntriesByType('navigation')[0] as
  PerformanceNavigationTiming | undefined;
const identity = createIdentity({ local, session, reloaded: navigation?.type === 'reload' });
const store = createAppStore({
  deviceId: identity.deviceId(),
  name: identity.name(),
  resuming: identity.resume() !== null,
  reload: createReloader({
    session,
    now: () => Date.now(),
    reload: () => {
      location.reload();
    },
  }),
});
const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
const client = createSession({
  store,
  identity,
  version: BUILD_VERSION,
  socket: {
    url: `${scheme}://${location.host}${NET_CONFIG.wsPath}`,
    createSocket: (url) => new WebSocket(url),
  },
});
client.start();
// A phone that locked or switched networks may hold a dead socket: check it as soon as the app is back (PLAY-15).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') client.check();
});
window.addEventListener('online', () => {
  client.check();
});
window.addEventListener('pageshow', () => {
  client.check();
});

const root = document.getElementById('root');
if (root && import.meta.env.DEV && new URLSearchParams(location.search).has('primitives')) {
  // The design-system page of T163 is a development tool and is not part of the build.
  void import('./ui/PrimitivesPage.tsx').then(({ PrimitivesPage }) => {
    installEffects();
    createRoot(root).render(
      <StrictMode>
        <PrimitivesPage />
      </StrictMode>,
    );
  });
} else if (root && import.meta.env.DEV && new URLSearchParams(location.search).has('play-sample')) {
  // The play shell on a sample view (T165), a development tool that is not part of the build.
  void import('./play/PlaySample.tsx').then(({ PlaySample }) => {
    installEffects();
    createRoot(root).render(
      <StrictMode>
        <PlaySample />
      </StrictMode>,
    );
  });
} else if (
  root &&
  import.meta.env.DEV &&
  new URLSearchParams(location.search).has('results-sample')
) {
  // The result sheet and the tournament board on sample views (T192), a development tool.
  const kind = new URLSearchParams(location.search).get('results-sample') ?? 'casual';
  void import('./results/ResultsSample.tsx').then(({ ResultsSample }) => {
    installEffects();
    createRoot(root).render(
      <StrictMode>
        <ResultsSample kind={kind} />
      </StrictMode>,
    );
  });
} else if (root) {
  installEffects();
  createRoot(root).render(
    <StrictMode>
      <App store={store} session={client} />
    </StrictMode>,
  );
}
