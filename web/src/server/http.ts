import 'server-only';
import type { z } from 'zod';
import type { ApiError } from '../arena/wire.ts';
import { limits } from './limits.ts';

export class HttpError extends Error {
  readonly status: number;
  readonly code: ApiError['error'];
  constructor(status: number, code: ApiError['error']) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const baseHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...baseHeaders, 'Content-Type': 'application/json; charset=utf-8', ...extra },
  });
}

export const errorResponse = (error: HttpError, extra: Record<string, string> = {}): Response =>
  json({ error: error.code } satisfies ApiError, error.status, extra);

function allowedOrigins(request: Request): Set<string> {
  const origins = new Set([new URL(request.url).origin]);
  const host = request.headers.get('host');
  if (host) origins.add(`${new URL(request.url).protocol}//${host}`);
  const site = process.env.SITE_URL?.trim();
  if (site) {
    try {
      origins.add(new URL(site).origin);
    } catch {}
  }
  return origins;
}

export function assertSameOrigin(request: Request): void {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') throw new HttpError(403, 'forbidden');
  const origin = request.headers.get('origin');
  if (!origin || !allowedOrigins(request).has(origin)) throw new HttpError(403, 'forbidden');
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\s*(;|$)/i.test(type)) throw new HttpError(415, 'bad_request');
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > limits.maxBodyBytes) throw new HttpError(413, 'bad_request');
  const text = await readLimited(request, limits.maxBodyBytes);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_request');
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new HttpError(400, 'bad_request');
  return parsed.data;
}

async function readLimited(request: Request, max: number): Promise<string> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new HttpError(413, 'bad_request');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}
