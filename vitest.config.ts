import { defineConfig } from 'vitest/config';

const project = (name: string, ...include: string[]) => ({
  test: { name, include, passWithNoTests: true },
});

// Projects without tests yet pass (ARCH-11); server and web gain tests in later tasks.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      project('engine', 'packages/engine/src/**/*.test.ts', 'packages/engine/test/**/*.test.ts'),
      project('contracts', 'packages/contracts/src/**/*.test.ts'),
      project('server', 'apps/server/src/**/*.test.ts'),
      project('web', 'apps/web/src/**/*.test.{ts,tsx}'),
    ],
  },
});
