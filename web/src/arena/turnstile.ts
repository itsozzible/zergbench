export const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
export const script = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(widget: string): void;
}
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | undefined;

function load(): Promise<Turnstile> {
  return (loading ??= new Promise<Turnstile>((resolve, reject) => {
    if (window.turnstile) {
      resolve(window.turnstile);
      return;
    }
    const tag = document.createElement('script');
    tag.src = script;
    tag.async = true;
    tag.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('Turnstile did not load'));
    };
    tag.onerror = () => {
      reject(new Error('Turnstile did not load'));
    };
    document.head.append(tag);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  }));
}

export async function challenge(): Promise<string | undefined> {
  if (!siteKey) return undefined;
  const turnstile = await load();
  return new Promise<string>((resolve, reject) => {
    const box = document.createElement('div');
    box.className = 'challenge';
    document.body.append(box);
    const widget: { id?: string | undefined } = {};
    // Removed after the callback returns, not from inside it.
    const done = () => {
      setTimeout(() => {
        if (widget.id !== undefined) turnstile.remove(widget.id);
        box.remove();
      });
    };
    const fail = () => {
      done();
      reject(new Error('Turnstile failed'));
    };
    widget.id = turnstile.render(box, {
      sitekey: siteKey,
      action: 'ballot',
      appearance: 'interaction-only',
      callback: (token: string) => {
        done();
        resolve(token);
      },
      'error-callback': fail,
      'timeout-callback': fail,
      'unsupported-callback': fail,
    });
  });
}
