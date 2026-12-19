import { useSyncExternalStore } from 'react';
import { api, seenKey, type Reply } from './api.ts';
import { matchCount, type Pick } from './scoring.ts';
import { challenge } from './turnstile.ts';
import { fromWire, toWire, type BallotView, type Reveal } from './wire.ts';

export type Page = 'arena' | 'leaderboard' | 'methodology' | 'other';
export type Theme = 'light' | 'dark';

export type Sync = 'idle' | 'loading' | 'none' | 'ready' | 'offline' | 'refused' | 'blocked';

export interface ArenaState {
  ready: boolean;
  sync: Sync;
  problem: string;
  picks: Partial<Record<number, Pick>>;
  run: string;
  clips: Partial<Record<number, readonly [string, string]>>;
  reveal: Reveal | null;
  current: number;
  muted: boolean;
  side: number;
  visited: boolean;
  playing: boolean;
  focused: boolean;
  motion: boolean;
  solo: boolean;
  shortcuts: boolean;
  musicMuted: boolean;
  toast: string;
  toastId: number;
  theme: Theme | null;
}

interface Saved {
  current?: unknown;
  muted?: unknown;
}

const storeKey = 'zergbench.arena';
const themeKey = 'zergbench.theme';

const serverState: ArenaState = {
  ready: false,
  sync: 'idle',
  problem: '',
  picks: {},
  run: '',
  clips: {},
  reveal: null,
  current: 0,
  muted: false,
  side: 0,
  visited: false,
  playing: false,
  focused: false,
  motion: true,
  solo: false,
  shortcuts: false,
  musicMuted: false,
  toast: '',
  toastId: 0,
  theme: null,
};

function restore(): ArenaState {
  const state: ArenaState = {
    ...serverState,
    ready: true,
    motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  };
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(storeKey) ?? 'null');
    if (typeof stored === 'object' && stored !== null) {
      const saved = stored as Saved;
      if (
        Number.isInteger(saved.current) &&
        (saved.current as number) >= 0 &&
        (saved.current as number) < matchCount
      ) {
        state.current = saved.current as number;
        store().placed = true;
      }
      state.muted = saved.muted === true;
    }
  } catch {}
  return state;
}

interface Pending {
  pick: Pick;
  clips: readonly [string, string];
  watched: [number, number] | undefined;
}
interface Store {
  state: ArenaState | null;
  listeners: Set<() => void>;
  toastTimer?: ReturnType<typeof setTimeout>;
  /** Votes shown optimistically that the server has not confirmed yet. */
  pending: Map<number, Pending>;
  loading?: Promise<void> | undefined;
  loadingCreates?: boolean;
  placed?: boolean;
  ballotKey?: string;
  confirmed?: number;
  verified?: boolean;
  verifying?: Promise<boolean> | undefined;
  fresh?: boolean;
}
declare global {
  interface Window {
    zergbenchArena?: Store;
  }
}
// Fast Refresh can leave subscribers attached to the previous module.
const store = (): Store =>
  (window.zergbenchArena ??= { state: null, listeners: new Set(), pending: new Map() });

export function getState(): ArenaState {
  return (store().state ??= restore());
}

function set(update: Partial<ArenaState>) {
  const previous = getState();
  const next = { ...previous, ...update };
  store().state = next;
  if (next.current !== previous.current || next.muted !== previous.muted) save(next);
  for (const listener of store().listeners) listener();
}

function save({ current, muted }: ArenaState) {
  try {
    sessionStorage.setItem(storeKey, JSON.stringify({ current, muted }));
  } catch {}
}

export function subscribe(listener: () => void): () => void {
  const { listeners } = store();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useArena<T>(selector: (state: ArenaState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(getState()),
    () => selector(serverState),
  );
}

export function nextMatch({ picks }: ArenaState, id: number): number | undefined {
  for (let n = 1; n < matchCount; n++) {
    const next = (id + n) % matchCount;
    if (picks[next] === undefined) return next;
  }
  if (picks[id] !== undefined) return (id + 1) % matchCount;
  return undefined;
}

export const arena = {
  enter(): void {
    if (getState().focused) set({ focused: false });
  },
  visit(id: number): void {
    store().placed = true;
    set({ current: id, side: 0, visited: true });
  },
  select(side: number): void {
    if (getState().side !== side) set({ side });
  },
  vote(id: number, pick: Pick, watched?: [number, number]): void {
    const { picks, sync, clips } = getState();
    const shown = clips[id];
    if (picks[id] !== undefined || sync !== 'ready' || !shown) return;
    store().pending.set(id, { pick, clips: shown, watched });
    set({ picks: { ...picks, [id]: pick } });
    void send(id);
  },
  toggleMute(): void {
    set({ muted: !getState().muted });
  },
  setPlaying(playing: boolean): void {
    if (getState().playing !== playing) set({ playing });
  },
  setFocused(focused: boolean): void {
    if (getState().focused !== focused) set({ focused });
  },
  toggleMotion(): void {
    set({ motion: !getState().motion });
  },
  setSolo(solo: boolean): void {
    if (getState().solo !== solo) set({ solo });
  },
  setShortcuts(shortcuts: boolean): void {
    if (getState().shortcuts !== shortcuts) set({ shortcuts });
  },
  setMusicMuted(musicMuted: boolean): void {
    if (getState().musicMuted !== musicMuted) set({ musicMuted });
  },
  notify(toast: string): void {
    set({ toast, toastId: getState().toastId + 1 });
    clearTimeout(store().toastTimer);
    store().toastTimer = setTimeout(() => {
      set({ toast: '' });
    }, 2600);
  },
  toggleTheme(): void {
    const theme: Theme = getState().theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    set({ theme });
    try {
      localStorage.setItem(themeKey, theme);
    } catch {}
  },
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
const backoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 30_000);

const keyOf = (view: BallotView) => view.run + ':' + view.matches.map(({ clips }) => clips.join()).join();

const clipsOf = (view: BallotView | null): ArenaState['clips'] =>
  Object.fromEntries(view?.matches.map(({ match, clips }) => [match - 1, clips]) ?? []);

// Votes only accumulate, so fewer votes on the same ballot mean an older reply.
function apply(view: BallotView | null): void {
  const s = store();
  const key = view ? keyOf(view) : '';
  const count = view?.matches.filter(({ pick }) => pick).length ?? 0;
  if (view && key === s.ballotKey && count < (s.confirmed ?? 0)) return;
  s.ballotKey = key;
  s.confirmed = count;
  const picks: ArenaState['picks'] = {};
  for (const { match, pick } of view?.matches ?? []) if (pick) picks[match - 1] = fromWire(pick);
  for (const [id, { pick }] of s.pending) picks[id] ??= pick;
  const update: Partial<ArenaState> = {
    sync: view ? 'ready' : 'none',
    problem: '',
    run: view?.run ?? '',
    clips: clipsOf(view),
    picks,
    reveal: view?.reveal ?? null,
  };
  if (view && !s.placed) {
    s.placed = true;
    update.current = Array.from({ length: matchCount }, (_, i) => i).find((i) => picks[i] === undefined) ?? 0;
  }
  if (view) {
    s.verified = view.verified;
    try {
      localStorage.setItem(seenKey, '1');
    } catch {}
  }
  set(update);
}

function reset(): void {
  const s = store();
  s.pending.clear();
  s.ballotKey = '';
  s.confirmed = 0;
  s.verified = false;
  s.fresh = false;
  set({ sync: 'idle', clips: {}, picks: {}, reveal: null });
}

function refuse(sync: 'refused' | 'blocked', problem: string): void {
  set({ sync, problem });
}

const notPerson = 'Your browser could not be verified as a person. Try again, or reload the page.';

async function fetchBallot(create: boolean): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      let reply: Reply = create && api.earlyCreate() ? await api.create() : await api.read();
      if (reply.ok && !reply.ballot && create) reply = await api.create();
      if (reply.status === 201) store().fresh = true;
      if (reply.ok) {
        apply(reply.ballot);
        if (attempt) arena.notify('Connected.');
        if (create && reply.ballot && !reply.ballot.verified) void verify();
        return;
      }
      refuse(
        'refused',
        reply.status === 429
          ? 'Too many ballots have been started from your network today. Try again later.'
          : notPerson,
      );
      return;
    } catch {
      set({ sync: getState().sync === 'ready' ? 'ready' : 'offline' });
      arena.notify('Cannot reach ZergBench. Retrying…');
      await sleep(backoff(attempt));
    }
  }
}

function verify(): Promise<boolean> {
  const s = store();
  if (s.verified) return Promise.resolve(true);
  return (s.verifying ??= (async () => {
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const reply = await api.verify(await challenge());
          if (reply.ok) {
            s.fresh = false;
            apply(reply.ballot);
            s.verified = reply.ballot?.verified === true;
            return s.verified;
          }
          s.pending.clear();
          if (reply.error === 'no_ballot' && s.fresh) {
            // A dropped cookie would cause each retry to create another ballot.
            set({ run: '', clips: {}, picks: {} });
            refuse(
              'blocked',
              'Your browser did not keep the cookie that holds your ballot. Allow cookies for this site, then try again.',
            );
          } else if (reply.error === 'no_ballot') {
            reset();
            arena.notify('Your ballot has expired. Starting a new one.');
            void ballot.load(true);
          } else {
            set({ picks: {} });
            refuse('refused', notPerson);
          }
          return false;
        } catch {
          if (attempt === 0) arena.notify('Cannot reach ZergBench. Retrying…');
          await sleep(backoff(attempt));
        }
      }
    } finally {
      s.verifying = undefined;
    }
  })());
}

async function send(id: number): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    if (!(await verify())) return;
    const vote = store().pending.get(id);
    if (!vote) return;
    try {
      const reply = await api.vote({
        match: id + 1,
        pick: toWire(vote.pick),
        clips: [vote.clips[0], vote.clips[1]],
        ...(vote.watched ? { watched: vote.watched } : {}),
      });
      if (store().pending.get(id) !== vote) return;
      if (!reply.ok && reply.error === 'unverified') {
        store().verified = false;
        continue;
      }
      store().pending.delete(id);
      if (reply.ok) {
        apply(reply.ballot);
        if (attempt) arena.notify('Vote saved.');
      } else if (reply.error === 'conflict' && reply.ballot) {
        // Another tab voted on this match first; that vote stands.
        apply(reply.ballot);
        arena.notify('This match already had your vote from another tab. That vote stands.');
      } else if (reply.error === 'stale' && reply.ballot) {
        // This tab showed another ballot's order (the cookie changed meanwhile).
        apply(reply.ballot);
        arena.notify('This tab showed an outdated ballot. It has been reloaded: please vote again.');
      } else if (reply.error === 'no_ballot') {
        reset();
        arena.notify('Your ballot has expired. Starting a new one.');
        void ballot.load(true);
      } else {
        const picks: ArenaState['picks'] = Object.fromEntries(
          Object.entries(getState().picks).filter(([match]) => Number(match) !== id),
        );
        set({ picks });
        arena.notify('Your vote was not accepted. Try again.');
      }
      return;
    } catch {
      if (attempt === 0) arena.notify('Cannot reach ZergBench. Your vote will be saved when it is back.');
      await sleep(backoff(attempt));
    }
  }
}

export const ballot = {
  // A create request must retry after a shared read returns no ballot.
  load(create: boolean): Promise<void> {
    const s = store();
    if (s.loading) return create && !s.loadingCreates ? s.loading.then(() => ballot.load(true)) : s.loading;
    const { sync } = getState();
    if (sync === 'ready' && create) void verify();
    if (sync === 'ready' || sync === 'refused' || sync === 'blocked' || (sync === 'none' && !create))
      return Promise.resolve();
    s.loadingCreates = create;
    return (s.loading = (async () => {
      if (sync === 'idle') set({ sync: 'loading' });
      try {
        await fetchBallot(create);
      } finally {
        s.loading = undefined;
      }
    })());
  },
  retry(): Promise<void> {
    set({ sync: 'idle', problem: '' });
    return ballot.load(true);
  },
  async refresh(): Promise<void> {
    if (getState().sync !== 'ready' || store().loading) return;
    try {
      const reply = await api.read();
      if (reply.ok && reply.ballot) apply(reply.ballot);
    } catch {}
  },
};
