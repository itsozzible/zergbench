// Next config imports this outside the server-only boundary.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface ServerEnv {
  production: boolean;
  databaseUrl: string;
  ipHashSecret: string;
  turnstileSecret: string | null;
  turnstileSiteKey: string | null;
}

export const localDatabaseUrl = 'postgres://zergbench:zergbench@127.0.0.1:55432/zergbench';
const localIpSecret = 'local-development-ip-hash-secret-not-for-production';

export const testSecret = /^[123]x0{31}AA$/;
const testSiteKey = /^[123]x0{20}[A-Z]{2}$/;

export const runFile = (): string => join(process.cwd(), 'run.json');

export class ConfigError extends Error {
  override name = 'ConfigError';
}

type Source = Partial<Record<string, string | undefined>>;

export function readEnv(
  source: Source = process.env,
  hasRunFile: () => boolean = () => existsSync(runFile()),
): ServerEnv {
  const value = (name: string) => source[name]?.trim() || null;
  const production = source.NODE_ENV === 'production';
  const databaseUrl = value('DATABASE_URL');
  const ipHashSecret = value('IP_HASH_SECRET');
  const turnstileSecret = value('TURNSTILE_SECRET_KEY');
  const turnstileSiteKey = value('NEXT_PUBLIC_TURNSTILE_SITE_KEY');
  if (production) {
    const missing = [
      ['DATABASE_URL', databaseUrl],
      ['IP_HASH_SECRET', ipHashSecret],
      ['TURNSTILE_SECRET_KEY', turnstileSecret],
      ['NEXT_PUBLIC_TURNSTILE_SITE_KEY', turnstileSiteKey],
      ['RUN_MANIFEST', value('RUN_MANIFEST') ?? (hasRunFile() ? 'run.json' : null)],
    ].flatMap(([name, set]) => (set ? [] : [name]));
    if (missing.length)
      throw new ConfigError(
        `Missing required configuration in production: ${missing.join(', ')}. See .env.example and the README.`,
      );
  }
  // Cloudflare test keys always pass. Allow them only for local testing.
  const testKeys =
    (turnstileSecret && testSecret.test(turnstileSecret)) ||
    (turnstileSiteKey && testSiteKey.test(turnstileSiteKey));
  if (production && testKeys && (source.TURNSTILE_TEST_KEYS !== 'allow' || source.VERCEL))
    throw new ConfigError(
      'TURNSTILE_SECRET_KEY or NEXT_PUBLIC_TURNSTILE_SITE_KEY is one of Cloudflare’s test keys, which accept every visitor. Use the keys of a real widget in production.',
    );
  if (ipHashSecret && ipHashSecret.length < 32)
    throw new ConfigError(
      'IP_HASH_SECRET must be at least 32 characters. Generate one with `openssl rand -hex 32`.',
    );
  return {
    production,
    databaseUrl: databaseUrl ?? localDatabaseUrl,
    ipHashSecret: ipHashSecret ?? localIpSecret,
    turnstileSecret,
    turnstileSiteKey,
  };
}

export const env = (): ServerEnv => readEnv();

/** True while `next build` prerenders pages, when runtime secrets may be absent. */
export const building = (): boolean => process.env.NEXT_PHASE === 'phase-production-build';
