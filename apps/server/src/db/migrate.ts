import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

// `node dist/migrate.js`: applies the committed migrations to DATABASE_URL before the new server takes
// traffic (ARCH-9). Built beside dist/main.js, so the migrations sit in ../drizzle; MIGRATIONS_DIR
// overrides that. An up-to-date database is left as it is.

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const migrationsFolder =
  process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL('../drizzle', import.meta.url));

const client = postgres(url, { max: 1, onnotice: () => undefined });
try {
  await migrate(drizzle(client), { migrationsFolder });
  console.log(`migrations applied from ${migrationsFolder}`);
} finally {
  await client.end({ timeout: 5 });
}
