// Only trust IP headers behind the Vercel edge, which overwrites them.
import 'server-only';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

export function clientIp(headers: Headers, onVercel = !!process.env.VERCEL): string | null {
  if (!onVercel) return null;
  const ip = headers.get('x-real-ip')?.trim();
  return ip && isIP(ip) ? ip : null;
}

// A single IPv6 host can use many addresses within its /64.
export function normalizeIp(ip: string): string | null {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return normalizeIp(mapped);
  const kind = isIP(ip);
  if (kind === 4) return ip;
  if (kind !== 6) return null;
  const [head = '', tail = ''] = ip.toLowerCase().split('%')[0]?.split('::') ?? [];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // An embedded IPv4 tail counts as two groups; it never falls in the first four.
  const groups = ip.includes('::')
    ? [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
    : left;
  return (
    groups
      .slice(0, 4)
      .map((g) => (parseInt(g, 16) || 0).toString(16))
      .join(':') + '::/64'
  );
}

export function hashIp(ip: string | null, secret: string): Buffer | null {
  const normal = ip && normalizeIp(ip);
  return normal ? createHmac('sha256', secret).update(normal).digest() : null;
}
