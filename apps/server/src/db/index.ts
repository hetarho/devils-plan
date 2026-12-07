import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export * from './schema.ts';
export * from './store.ts';

/** The production connection: postgres.js under Drizzle, closed on shutdown. */
export function connectDatabase(url: string) {
  const client = postgres(url, { max: 4, onnotice: () => undefined });
  return {
    db: drizzle(client),
    close: () => client.end({ timeout: 5 }),
  };
}
