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
const engineSubpathOnlyDisplay = {
  regex: '^@archive/engine/(?!display$)',
  message: 'ARCH-6: the web app imports only @archive/engine/display from the engine.',
};
const boundary = (
  files,
  names,
  relative = relativeOut,
  restrictEngineRoot = false,
  allowTypeImports = false,
  engineSubpaths = false,
) => ({
  files,
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          ...forbid(...names)['no-restricted-imports'][1].patterns,
          relative,
          ...(engineSubpaths ? [engineSubpathOnlyDisplay] : []),
        ],
        ...(restrictEngineRoot && {
          paths: [
            {
              name: '@archive/engine',
              message: 'ARCH-6: use @archive/engine/display for display helpers.',
              allowTypeImports,
            },
          ],
        }),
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
  {
    ...boundary(
      ['packages/contracts/src/**/*.ts'],
      ['@archive/server', '@archive/web'],
      relativeOut,
      true,
      true,
    ),
    ignores: ['**/*.test.ts'],
  },
  boundary(['apps/web/src/**/*.{ts,tsx}'], ['@archive/server']),
  // A game's screen folder sits one level deeper (src/games/<id>), so only a path leaving the package is barred there.
  boundary(['apps/web/src/games/**/*.{ts,tsx}'], ['@archive/server'], deepRelativeOut),
  {
    ...boundary(
      ['apps/web/src/**/*.{ts,tsx}'],
      ['@archive/server'],
      relativeOut,
      true,
      false,
      true,
    ),
    ignores: ['**/*.test.{ts,tsx}', 'apps/web/src/games/**/*.{ts,tsx}'],
  },
  {
    ...boundary(
      ['apps/web/src/games/**/*.{ts,tsx}'],
      ['@archive/server'],
      deepRelativeOut,
      true,
      false,
      true,
    ),
    // T238/T319 retain SpotGame's root import until its scene data is split.
    ignores: [
      '**/*.test.{ts,tsx}',
      'apps/web/src/games/spot-diff/SpotGame.tsx',
      'apps/web/src/games/spot-diff/spot-model.ts',
    ],
  },
  // The out-of-scope spot model uses a type from that same scene data, erased at build time.
  boundary(
    ['apps/web/src/games/spot-diff/spot-model.ts'],
    ['@archive/server'],
    deepRelativeOut,
    true,
    true,
    true,
  ),
);
