import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { limits } from './limits.ts';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export const newToken = (): string => randomBytes(32).toString('base64url');

export const hashToken = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

export const cookieName = (production: boolean): string =>
  production ? '__Host-zergbench-ballot' : 'zergbench-ballot';

export function readToken(cookieHeader: string | null, production: boolean): string | null {
  if (!cookieHeader) return null;
  const name = cookieName(production);
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    return tokenPattern.test(value) ? value : null;
  }
  return null;
}

export const sentCookie = (cookieHeader: string | null, production: boolean): boolean =>
  !!cookieHeader?.split(';').some((part) => part.split('=')[0]?.trim() === cookieName(production));

function attributes(production: boolean, maxAge: number): string {
  return ['Path=/', `Max-Age=${maxAge}`, 'HttpOnly', 'SameSite=Lax', ...(production ? ['Secure'] : [])].join(
    '; ',
  );
}

export const setCookie = (token: string, production: boolean): string =>
  `${cookieName(production)}=${token}; ${attributes(production, limits.ballotCookieMaxAge)}`;

export const clearCookie = (production: boolean): string =>
  `${cookieName(production)}=; ${attributes(production, 0)}`;
