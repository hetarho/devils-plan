import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @archive/server db:generate` writes the SQL migrations for src/db/schema.ts into
// drizzle/, which is committed and applied by dist/migrate.js (ARCH-9).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
