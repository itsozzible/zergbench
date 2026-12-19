import 'server-only';
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '../env.ts';
import { connectionOptions } from './url.ts';
import * as schema from './schema.ts';

export type Database = PostgresJsDatabase<typeof schema>;

interface Pool {
  url: string;
  client: postgres.Sql;
  db: Database;
}

const holder = globalThis as typeof globalThis & { zergbenchPool?: Pool };

// SET LOCAL expires with the transaction. PgBouncer rejects statement_timeout at startup.
export const statementTimeout = sql`set local statement_timeout = 5000`;

export function database(): Database {
  const { databaseUrl } = env();
  const pool = holder.zergbenchPool;
  if (pool?.url === databaseUrl) return pool.db;
  const { url, ssl } = connectionOptions(databaseUrl);
  const client = postgres(url, {
    max: 5,
    idle_timeout: 20,
    max_lifetime: 30 * 60,
    connect_timeout: 5,
    // PgBouncer transaction pooling can switch backend sessions between queries.
    prepare: false,
    ...(ssl ? { ssl } : {}),
    onnotice: () => undefined,
  });
  const db = drizzle(client, { schema });
  holder.zergbenchPool = { url: databaseUrl, client, db };
  return db;
}

export async function closeDatabase(): Promise<void> {
  const pool = holder.zergbenchPool;
  delete holder.zergbenchPool;
  await pool?.client.end({ timeout: 5 });
}
