import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { connectionOptions } from '../../src/server/db/url.ts';
import { ConfigError, readEnv } from '../../src/server/env.ts';
import { HttpError, assertSameOrigin, readJson } from '../../src/server/http.ts';
import { clientIp, hashIp, normalizeIp } from '../../src/server/ip.ts';
import {
  clearCookie,
  cookieName,
  hashToken,
  newToken,
  readToken,
  sentCookie,
  setCookie,
} from '../../src/server/session.ts';
import { verifyTurnstile } from '../../src/server/turnstile.ts';

test('tokens are 256 random bits, stored only as their SHA-256', () => {
  const tokens = new Set(Array.from({ length: 100 }, newToken));
  assert.equal(tokens.size, 100);
  for (const token of tokens) {
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(token, 'base64url').length, 32);
  }
  const [token = ''] = tokens;
  assert.equal(hashToken(token).length, 32);
  assert.deepEqual(hashToken(token), hashToken(token));
  assert.notDeepEqual(hashToken(token), hashToken(newToken()));
});

test('the cookie is httpOnly, SameSite=Lax, and Secure with the __Host- prefix in production', () => {
  const token = newToken();
  const production = setCookie(token, true);
  assert.match(production, /^__Host-zergbench-ballot=/);
  for (const part of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/'])
    assert.ok(production.includes(part), part);
  assert.ok(!production.includes('Domain'));
  const local = setCookie(token, false);
  assert.match(local, /^zergbench-ballot=/);
  assert.ok(!local.includes('Secure'));
  assert.ok(local.includes('HttpOnly'));
  assert.match(clearCookie(true), /^__Host-zergbench-ballot=; .*Max-Age=0/);
});

test('only a well-formed token under the right name is read from the Cookie header', () => {
  const token = newToken();
  assert.equal(readToken(`a=b; ${cookieName(false)}=${token}; c=d`, false), token);
  assert.equal(readToken(`${cookieName(false)}=${token}`, true), null);
  assert.equal(readToken(`${cookieName(true)}=${token}`, true), token);
  assert.equal(readToken(null, false), null);
  for (const bad of ['', 'short', token + 'x', token.slice(1) + '!', "' or 1=1 --"])
    assert.equal(readToken(`${cookieName(false)}=${bad}`, false), null, bad);
  assert.equal(sentCookie(`${cookieName(false)}=garbage`, false), true);
  assert.equal(sentCookie('other=1', false), false);
});

test('the IP is read only from Vercel’s header, normalized, and hashed with the key', () => {
  const headers = new Headers({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' });
  assert.equal(clientIp(headers, true), '203.0.113.7');
  assert.equal(clientIp(headers, false), null);
  assert.equal(clientIp(new Headers({ 'x-forwarded-for': '198.51.100.1' }), true), null);
  assert.equal(clientIp(new Headers({ 'x-real-ip': 'not an ip' }), true), null);

  assert.equal(normalizeIp('203.0.113.7'), '203.0.113.7');
  assert.equal(normalizeIp('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(normalizeIp('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(normalizeIp('2001:db8:1:2::9'), '2001:db8:1:2::/64');
  assert.equal(normalizeIp('2001:DB8::1'), '2001:db8:0:0::/64');
  assert.equal(normalizeIp('nonsense'), null);

  const secret = 'x'.repeat(32);
  const hash = hashIp('2001:db8:1:2::1', secret);
  assert.ok(hash);
  assert.equal(hash.length, 32);
  assert.deepEqual(hash, hashIp('2001:db8:1:2:ffff::1', secret));
  assert.notDeepEqual(hash, hashIp('2001:db8:1:3::1', secret));
  assert.notDeepEqual(hash, hashIp('2001:db8:1:2::1', 'y'.repeat(32)));
  assert.ok(!hash.toString('hex').includes('2001'));
  assert.equal(hashIp(null, secret), null);
});

test('production refuses to run without its configuration', () => {
  const noFile = () => false;
  assert.throws(
    () => readEnv({ NODE_ENV: 'production' }, noFile),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      for (const name of [
        'DATABASE_URL',
        'IP_HASH_SECRET',
        'TURNSTILE_SECRET_KEY',
        'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
        'RUN_MANIFEST',
      ])
        assert.ok(error.message.includes(name), name);
      return true;
    },
  );
  const complete = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://u:p@db.example/zb',
    IP_HASH_SECRET: 'z'.repeat(40),
    TURNSTILE_SECRET_KEY: 'secret',
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'site',
    RUN_MANIFEST: '{}',
  };
  assert.equal(readEnv(complete, noFile).turnstileSecret, 'secret');
  assert.throws(() => readEnv({ ...complete, RUN_MANIFEST: '' }, noFile), /RUN_MANIFEST/);
  assert.equal(readEnv({ ...complete, RUN_MANIFEST: '' }, () => true).production, true);
  assert.throws(() => readEnv({ ...complete, TURNSTILE_SECRET_KEY: ' ' }), ConfigError);
  assert.throws(() => readEnv({ ...complete, IP_HASH_SECRET: 'short' }), ConfigError);
  const testKeys = {
    ...complete,
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
  };
  assert.throws(() => readEnv(testKeys), /test keys/);
  assert.throws(
    () => readEnv({ ...complete, TURNSTILE_SECRET_KEY: '3x0000000000000000000000000000000AA' }),
    ConfigError,
  );
  assert.throws(
    () => readEnv({ ...complete, NEXT_PUBLIC_TURNSTILE_SITE_KEY: '2x00000000000000000000AB' }),
    ConfigError,
  );
  assert.equal(readEnv({ ...testKeys, TURNSTILE_TEST_KEYS: 'allow' }).production, true);
  assert.throws(() => readEnv({ ...testKeys, TURNSTILE_TEST_KEYS: 'allow', VERCEL: '1' }), ConfigError);
  assert.equal(readEnv({ ...testKeys, NODE_ENV: 'development' }).production, false);
  const local = readEnv({});
  assert.equal(local.production, false);
  assert.equal(local.turnstileSecret, null);
  assert.match(local.databaseUrl, /127\.0\.0\.1:55432/);
});

test('Turnstile is skipped only outside production, and a token must verify', async () => {
  let calls = 0;
  const answer =
    (outcome: object, ok = true): typeof fetch =>
    () => {
      calls++;
      return Promise.resolve(new Response(JSON.stringify(outcome), { status: ok ? 200 : 500 }));
    };
  assert.equal(await verifyTurnstile(undefined, { production: false, turnstileSecret: null }), true);
  await assert.rejects(verifyTurnstile('t', { production: true, turnstileSecret: null }));
  const config = { production: true, turnstileSecret: 'real-secret' };
  assert.equal(await verifyTurnstile(undefined, config, answer({ success: true })), false);
  assert.equal(calls, 0);
  assert.equal(await verifyTurnstile('t', config, answer({ success: true, action: 'ballot' })), true);
  assert.equal(await verifyTurnstile('t', config, answer({ success: true, action: 'other' })), false);
  assert.equal(await verifyTurnstile('t', config, answer({ success: false, action: 'ballot' })), false);
  assert.equal(await verifyTurnstile('t', config, answer({ success: true, action: 'ballot' }, false)), false);
  assert.equal(await verifyTurnstile('t', config, () => Promise.reject(new Error('down'))), false);
  // Cloudflare's always-pass test secret answers without an action.
  const test = { production: true, turnstileSecret: '1x0000000000000000000000000000000AA' };
  assert.equal(await verifyTurnstile('t', test, answer({ success: true, action: '' })), true);
});

const post = (headers: Record<string, string>, body = '{}') =>
  new Request('https://zergbench.example/api/ballot', { method: 'POST', headers, body });

test('mutating requests must be same-origin JSON of a small size', async () => {
  const ok = { origin: 'https://zergbench.example', 'content-type': 'application/json' };
  assert.doesNotThrow(() => {
    assertSameOrigin(post(ok));
  });
  const status = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error instanceof HttpError ? error.status : -1;
    }
    return 0;
  };
  assert.equal(
    status(() => {
      assertSameOrigin(post({ ...ok, origin: 'https://evil.example' }));
    }),
    403,
  );
  assert.equal(
    status(() => {
      assertSameOrigin(post({ 'content-type': 'application/json' }));
    }),
    403,
  );
  assert.equal(
    status(() => {
      assertSameOrigin(post({ ...ok, 'sec-fetch-site': 'cross-site' }));
    }),
    403,
  );

  const schema = z.strictObject({ a: z.number() });
  const rejects = async (request: Request, code: number) => {
    await assert.rejects(
      readJson(request, schema),
      (error: unknown) => error instanceof HttpError && error.status === code,
    );
  };
  assert.deepEqual(await readJson(post(ok, '{"a":1}'), schema), { a: 1 });
  await rejects(post({ ...ok, 'content-type': 'text/plain' }, '{"a":1}'), 415);
  await rejects(post({ ...ok, 'content-type': 'application/x-www-form-urlencoded' }, 'a=1'), 415);
  await rejects(post(ok, '{"a":1,"b":2}'), 400);
  await rejects(post(ok, '{"a":"1"}'), 400);
  await rejects(post(ok, 'not json'), 400);
  await rejects(post(ok, JSON.stringify({ a: 1, pad: 'x'.repeat(10_000) })), 413);
});

test('libpq connection strings work with postgres.js: client-only parameters dropped, TLS verified', () => {
  const neon =
    'postgresql://user:pw@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
  const { url, ssl } = connectionOptions(neon);
  assert.equal(ssl, 'verify-full');
  assert.equal(new URL(url).search, '');
  assert.equal(new URL(url).host, 'ep-x-pooler.eu-central-1.aws.neon.tech');
  assert.equal(new URL(url).password, 'pw');
  const local = connectionOptions('postgres://a:b@127.0.0.1:55432/db?application_name=zb&sslmode=disable');
  assert.equal(local.ssl, null);
  assert.equal(new URL(local.url).searchParams.get('application_name'), 'zb');
  assert.equal(new URL(local.url).searchParams.get('sslmode'), 'disable');
  assert.equal(connectionOptions('postgres://a@h/db?sslmode=verify-full').ssl, 'verify-full');
});
