import { mediaBase } from '../lib/media.ts';
import { ballotPath, seenKey, timeoutMs } from './api.ts';
import { matchCount } from './scoring.ts';

export const earlyBallot = `try {
  const path = location.pathname;
  const matchParam = /^\\/match\\/(\\d{1,2})$/.exec(path);
  const arena = path === '/' || !!matchParam;
  if (arena || path === '/leaderboard') {
    let seen = false;
    try { seen = localStorage.getItem(${JSON.stringify(seenKey)}) === '1'; } catch {}
    if (seen) document.documentElement.dataset.seen = '';
    const create = arena && !seen;
    const request = fetch(${JSON.stringify(ballotPath)}, {
      method: create ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      priority: 'high',
      signal: AbortSignal.timeout(${timeoutMs}),
      ...(create ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}),
    });
    window.zergbenchEarlyBallot = { created: create, response: request };
    request.catch(() => {});
    if (arena) {
      request
        .then((res) => (res.ok ? res.clone().json() : null))
        .then((data) => {
          const ballot = data && data.ballot;
          if (!ballot || !ballot.matches) return;
          let target = matchParam ? Number(matchParam[1]) : 0;
          if (!target) {
            try {
              const saved = JSON.parse(sessionStorage.getItem('zergbench.arena') || 'null');
              if (saved && Number.isInteger(saved.current) && saved.current >= 0 && saved.current < ${matchCount}) target = saved.current + 1;
            } catch {}
          }
          const entry = ballot.matches.find((m) => (target ? m.match === target : !m.pick)) || ballot.matches[0];
          for (const clip of (entry && entry.clips) || []) {
            const link = document.createElement('link');
            link.rel = 'preload';
            link.as = 'image';
            link.fetchPriority = 'high';
            link.href = ${JSON.stringify(mediaBase)} + '/' + ballot.run + '/' + clip + '.webp';
            document.head.append(link);
          }
        })
        .catch(() => {});
    }
  }
} catch {}`;
