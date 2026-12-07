import tseslint from 'typescript-eslint';

// Import boundaries of the ARCH-6 table: engine imports nothing, contracts imports engine,
// the server imports engine and contracts, the web app imports contracts (engine only for display).
const forbid = (...names) => ({
  'no-restricted-imports': [
    'error',
    {
      patterns: names.map((name) => ({
        group: [name, `${name}/*`],
        message: `ARCH-6 does not let this package import ${name}.`,
      })),
    },
  ],
});
const relativeOut = {
  group: ['../../*', '../../../*'],
  message: 'ARCH-6: reach other workspace packages by package name only.',
};
// Engine files under src/games sit three levels inside their package, so only a path leaving the package is barred there.
const deepRelativeOut = {
  group: ['../../../../*'],
  message: 'ARCH-6: reach other workspace packages by package name only.',
};
const boundary = (files, names, relative = relativeOut) => ({
  files,
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [...forbid(...names)['no-restricted-imports'][1].patterns, relative],
      },
    ],
  },
});

export default tseslint.config(
  // Legacy files stay outside lint until T191; only the workspace is linted.
  { ignores: ['**/node_modules/**', '.tmp/**', '**/dist/**'] },
  {
    files: ['packages/**/*.ts', 'apps/**/*.{ts,tsx}', 'vitest.config.ts'],
    extends: [...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  boundary(
    ['packages/engine/src/**/*.ts'],
    ['@archive/contracts', '@archive/server', '@archive/web'],
  ),
  boundary(
    ['packages/engine/src/games/**/*.ts'],
    ['@archive/contracts', '@archive/server', '@archive/web'],
    deepRelativeOut,
  ),
  boundary(['packages/contracts/src/**/*.ts'], ['@archive/server', '@archive/web']),
  boundary(['apps/web/src/**/*.{ts,tsx}'], ['@archive/server']),
  // A game's screen folder sits one level deeper (src/games/<id>), so only a path leaving the package is barred there.
  boundary(['apps/web/src/games/**/*.{ts,tsx}'], ['@archive/server'], deepRelativeOut),
);
