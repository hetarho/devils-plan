import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The dev server proxies the API and the socket to `pnpm --filter @archive/server dev` (ARCH-8).
// `VITE_BUILD_VERSION` comes from the environment at build, set to the commit SHA (PLAY-14).
const DEV_API = 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': DEV_API,
      '/ws': { target: DEV_API, ws: true },
    },
  },
});
