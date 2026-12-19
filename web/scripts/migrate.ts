import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { connectionOptions } from '../src/server/db/url.ts';
import { localDatabaseUrl } from '../src/server/env.ts';

const url = process.env.DATABASE_URL?.trim() || localDatabaseUrl;
const { url: target, ssl } = connectionOptions(url);
const client = postgres(target, {
  max: 1,
  prepare: false,
  ...(ssl ? { ssl } : {}),
  onnotice: () => undefined,
});
try {
  await migrate(drizzle(client), { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
  console.log(`Migrations applied to ${new URL(url).host}${new URL(url).pathname}`);
} finally {
  await client.end();
}
