// The test database user needs permission to create databases.
import { randomBytes } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { localDatabaseUrl } from '../../src/server/env.ts';

const adminUrl = process.env.TEST_DATABASE_URL?.trim() || localDatabaseUrl;

export interface TestDatabase {
  sql: postgres.Sql;
  drop(): Promise<void>;
}

export async function freshDatabase(): Promise<TestDatabase> {
  const name = `zergbench_test_${randomBytes(6).toString('hex')}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe(`create database ${name}`);
  } catch (error) {
    await admin.end();
    throw new Error(
      `Cannot create a test database on ${new URL(adminUrl).host}. Is it running (npm run db:up)?`,
      {
        cause: error,
      },
    );
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  // drizzle changes the type parsers of the client it wraps, so it gets its own.
  const migrator = postgres(url.href, { max: 1, onnotice: () => undefined });
  await migrate(drizzle(migrator), { migrationsFolder: new URL('../../drizzle', import.meta.url).pathname });
  await migrator.end();
  const sql = postgres(url.href, { max: 2, onnotice: () => undefined });
  process.env.DATABASE_URL = url.href;
  return {
    sql,
    async drop() {
      await sql.end();
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end();
    },
  };
}
