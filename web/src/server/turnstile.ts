import 'server-only';
import { testSecret, type ServerEnv } from './env.ts';

const endpoint = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const turnstileAction = 'ballot';

interface Outcome {
  success?: unknown;
  action?: unknown;
}

export async function verifyTurnstile(
  token: string | undefined,
  config: Pick<ServerEnv, 'production' | 'turnstileSecret'>,
  send: typeof fetch = fetch,
): Promise<boolean> {
  const secret = config.turnstileSecret;
  if (!secret) {
    if (config.production) throw new Error('TURNSTILE_SECRET_KEY is not set');
    return true;
  }
  if (!token) return false;
  try {
    const response = await send(endpoint, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const outcome = (await response.json()) as Outcome;
    // Cloudflare's test secrets (refused in production) answer without the action.
    return outcome.success === true && (outcome.action === turnstileAction || testSecret.test(secret));
  } catch {
    return false;
  }
}
