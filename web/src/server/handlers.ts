import 'server-only';
import { z } from 'zod';
import { matchCount } from '../arena/scoring.ts';
import type { ApiError, BallotView } from '../arena/wire.ts';
import { castVoteByToken, createBallot, loadViewByToken, verifyBallotByToken } from './ballots.ts';
import { database, type Database } from './db/client.ts';
import { ConfigError, env } from './env.ts';
import { HttpError, assertSameOrigin, errorResponse, json, readJson } from './http.ts';
import { clientIp, hashIp } from './ip.ts';
import { clearCookie, hashToken, newToken, readToken, sentCookie, setCookie } from './session.ts';
import { verifyTurnstile } from './turnstile.ts';

const createSchema = z.strictObject({});
const verifySchema = z.strictObject({ turnstileToken: z.string().min(1).max(2048).optional() });

const watchMs = z
  .number()
  .min(0)
  .max(24 * 60 * 60 * 1000);
const clip = z.string().regex(/^[0-9a-f]{16}$/);
const voteSchema = z.strictObject({
  match: z.number().int().min(1).max(matchCount),
  pick: z.enum(['A', 'B', 'both_mid']),
  clips: z.tuple([clip, clip]),
  watched: z.tuple([watchMs, watchMs]).optional(),
});

const deadlineMs = 10_000;

export interface Ballot {
  ballot: BallotView | null;
}

async function guard(run: () => Promise<Response>): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Request exceeded ${deadlineMs} ms`));
    }, deadlineMs);
  });
  try {
    return await Promise.race([run(), deadline]);
  } catch (error) {
    if (error instanceof HttpError) return errorResponse(error);
    console.error(error instanceof ConfigError ? error.message : error);
    return errorResponse(new HttpError(error instanceof ConfigError ? 503 : 500, 'unavailable'));
  } finally {
    clearTimeout(timer);
  }
}

async function current<T>(
  request: Request,
  find: (db: Database, tokenHash: Buffer) => Promise<T | null>,
): Promise<{ found: T | null; stale: boolean }> {
  const { production } = env();
  const header = request.headers.get('cookie');
  const token = readToken(header, production);
  const found = token ? await find(database(), hashToken(token)) : null;
  return { found, stale: !found && sentCookie(header, production) };
}

const clearing = (stale: boolean): Record<string, string> =>
  stale ? { 'Set-Cookie': clearCookie(env().production) } : {};

export function getBallot(request: Request): Promise<Response> {
  return guard(async () => {
    const { found: ballot, stale } = await current(request, loadViewByToken);
    return json({ ballot } satisfies Ballot, 200, clearing(stale));
  });
}

export function postBallot(request: Request): Promise<Response> {
  return guard(async () => {
    assertSameOrigin(request);
    await readJson(request, createSchema);
    const config = env();
    const db = database();
    const { found } = await current(request, loadViewByToken);
    if (found) return json({ ballot: found } satisfies Ballot);

    const token = newToken();
    const ballot = await createBallot(db, {
      tokenHash: hashToken(token),
      ipHash: hashIp(clientIp(request.headers), config.ipHashSecret),
    });
    if (!ballot) return errorResponse(new HttpError(429, 'rate_limited'), { 'Retry-After': '3600' });
    return json({ ballot } satisfies Ballot, 201, { 'Set-Cookie': setCookie(token, config.production) });
  });
}

export function postVerify(request: Request): Promise<Response> {
  return guard(async () => {
    assertSameOrigin(request);
    const body = await readJson(request, verifySchema);
    const { found, stale } = await current(request, loadViewByToken);
    if (!found) return json({ error: 'no_ballot' } satisfies ApiError, 404, clearing(stale));
    if (found.verified) return json({ ballot: found } satisfies Ballot);
    if (!(await verifyTurnstile(body.turnstileToken, env()))) throw new HttpError(403, 'forbidden');
    const { found: verified } = await current(request, verifyBallotByToken);
    if (!verified) return json({ error: 'no_ballot' } satisfies ApiError, 404);
    return json({ ballot: verified } satisfies Ballot);
  });
}

export function postVote(request: Request): Promise<Response> {
  return guard(async () => {
    assertSameOrigin(request);
    const vote = await readJson(request, voteSchema);
    const { found: result, stale } = await current(request, (d, hash) => castVoteByToken(d, hash, vote));
    if (!result) return json({ error: 'no_ballot' } satisfies ApiError, 404, clearing(stale));
    if (result.outcome === 'unverified') throw new HttpError(403, 'unverified');
    const { outcome, ballot } = result;
    if (outcome === 'conflict' || outcome === 'stale')
      return json({ error: outcome, ballot } satisfies ApiError, 409);
    return json({ ballot } satisfies Ballot);
  });
}
