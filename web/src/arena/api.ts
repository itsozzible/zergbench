import type { ApiError, BallotView, VoteRequest } from './wire.ts';

export const ballotPath = '/api/ballot';
export const timeoutMs = 15_000;
export const seenKey = 'zergbench.seen';

export interface EarlyBallot {
  created: boolean;
  response: Promise<Response>;
}

declare global {
  interface Window {
    zergbenchEarlyBallot?: EarlyBallot;
  }
}

function early(method: string, path: string): Promise<Response> | undefined {
  const request = window.zergbenchEarlyBallot;
  if (path !== ballotPath || request?.created !== (method === 'POST')) return undefined;
  delete window.zergbenchEarlyBallot;
  return request.response;
}

export type Reply =
  | { ok: true; status: number; ballot: BallotView | null }
  | { ok: false; status: number; error: ApiError['error'] | null; ballot: BallotView | null };

export class Offline extends Error {
  override name = 'Offline';
}

const isClip = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value);

function isMatch(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { match, clips, pick } = value as Record<string, unknown>;
  return (
    Number.isInteger(match) &&
    Array.isArray(clips) &&
    clips.length === 2 &&
    clips.every(isClip) &&
    (pick === null || pick === 'A' || pick === 'B' || pick === 'both_mid')
  );
}

function isBallot(value: unknown): value is BallotView {
  if (typeof value !== 'object' || value === null) return false;
  const { run, matches, verified, reveal } = value as Record<string, unknown>;
  return (
    typeof run === 'string' &&
    typeof verified === 'boolean' &&
    /^[\w.-]+$/.test(run) &&
    Array.isArray(matches) &&
    matches.every(isMatch) &&
    (reveal === null ||
      (typeof reveal === 'object' && Array.isArray((reveal as Record<string, unknown>).votes)))
  );
}

async function parseResponse(response: Response): Promise<Reply> {
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {}
  const { ballot = null, error = null } = (typeof data === 'object' && data ? data : {}) as {
    ballot?: unknown;
    error?: unknown;
  };
  const view = isBallot(ballot) ? ballot : null;
  if (response.ok) {
    if (ballot !== null && !view) throw new Offline('Unexpected response');
    return { ok: true, status: response.status, ballot: view };
  }
  // Gateways and dev servers answer outages with HTML; treat any 5xx as unreachable.
  if (response.status >= 500) throw new Offline(`Server error ${response.status}`);
  return {
    ok: false,
    status: response.status,
    error: typeof error === 'string' ? (error as ApiError['error']) : null,
    ballot: view,
  };
}

async function call(method: 'GET' | 'POST', path: string, body?: unknown, keepalive = false): Promise<Reply> {
  let response: Response;
  try {
    response = await (early(method, path) ??
      fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        keepalive,
        signal: AbortSignal.timeout(timeoutMs),
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      }));
  } catch {
    throw new Offline('The server could not be reached');
  }
  return parseResponse(response);
}

export const api = {
  read: (): Promise<Reply> => call('GET', ballotPath),
  create: (): Promise<Reply> => call('POST', ballotPath, {}),
  verify: (turnstileToken: string | undefined): Promise<Reply> =>
    call('POST', `${ballotPath}/verify`, turnstileToken ? { turnstileToken } : {}),
  // keepalive lets a vote finish even if the page is closed right after it.
  vote: (vote: VoteRequest): Promise<Reply> => call('POST', `${ballotPath}/votes`, vote, true),
  earlyCreate: (): boolean => window.zergbenchEarlyBallot?.created === true,
};
