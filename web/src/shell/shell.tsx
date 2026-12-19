'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect, useLayoutEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { arena, getState, subscribe, useArena, type ArenaState, type Page } from '@/arena/store';
import { schedule } from '@/arena/scoring';
import { Brand, RepositoryLink, ThemeToggle } from '@/brand/brand';
import { Diamond, Icon } from '@/lib/icons';
import { StageContext } from '@/stage/context';
import { useStageControl } from '@/stage/control';
import { StageBar } from '@/stage/stage-bar';

function pageOf(pathname: string): Page {
  if (pathname === '/leaderboard') return 'leaderboard';
  if (pathname === '/methodology') return 'methodology';
  const match = /^\/match\/(\d+)$/.exec(pathname);
  return pathname === '/' || (match && schedule[Number(match[1]) - 1]) ? 'arena' : 'other';
}

const links: [string, string, Page][] = [
  ['Arena', '/', 'arena'],
  ['Leaderboard', '/leaderboard', 'leaderboard'],
  ['Methodology', '/methodology', 'methodology'],
];

const shortcuts = [
  ['Space', 'Play / pause'],
  ['← →', 'Select A or B'],
  ['R', 'Replay'],
  ['M', 'Toggle sound'],
  ['F', 'Focus player'],
  ['1 / 2 / 3', 'Vote A / Both mid / B'],
  ['N', 'Next matchup'],
  ['Esc', 'Exit focus'],
] as const;

function reflect({ focused, playing, motion, solo }: ArenaState) {
  const { classList } = document.body;
  classList.toggle('focused', focused);
  classList.toggle('playing', playing);
  classList.toggle('still', !motion);
  classList.toggle('showtime', solo);
}

export function Shell({ children }: { children: ReactNode }): ReactElement {
  const pathname = usePathname();
  const page = pageOf(pathname);
  const stage = useStageControl();
  const { attachCanvas } = stage;
  const solo = useArena((s) => s.solo);
  const side = useArena((s) => s.side);
  const visited = useArena((s) => s.visited);
  const revealed = useArena((s) => s.visited && s.picks[s.current] !== undefined);
  const toast = useArena((s) => s.toast);
  const toastId = useArena((s) => s.toastId);
  const open = useArena((s) => s.shortcuts);
  const dialog = useRef<HTMLDialogElement>(null);

  // The scene and jog wheel read body classes before React renders.
  useLayoutEffect(() => {
    if (getState().ready) reflect(getState());
    let last = getState();
    const listener = () => {
      const s = getState();
      if (s !== last) reflect((last = s));
    };
    const unsubscribe = subscribe(listener);
    return () => {
      unsubscribe();
      document.body.classList.remove('focused', 'playing', 'still', 'showtime');
    };
  }, []);

  useLayoutEffect(() => stage.mount(), [stage]);

  // Child layout effects announce the match before this route effect runs.
  useLayoutEffect(() => {
    document.body.dataset.page = page;
    arena.enter();
    stage.enter(page);
    window.scrollTo(0, 0);
    return () => {
      delete document.body.dataset.page;
    };
  }, [pathname, page, stage]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.repeat || getState().shortcuts) return;
      if ((e.target as Element).matches('input') && e.key.startsWith('Arrow')) return;
      if (e.key === 'Escape') arena.setFocused(false);
      else if (e.key === '?') arena.setShortcuts(true);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    else if (!open && element.open) element.close();
  }, [open]);

  return (
    <StageContext value={stage}>
      <div id="scene" aria-hidden="true">
        <canvas id="performance" ref={attachCanvas}></canvas>
      </div>
      <header inert={solo}>
        <Brand />
        <nav aria-label="Main">
          {links.map(([name, href, target]) => (
            <Link key={href} href={href} aria-current={page === target ? 'page' : undefined}>
              {name}
            </Link>
          ))}
        </nav>
        <div className="tools">
          <button
            aria-label="Keyboard shortcuts (?)"
            title="Keyboard shortcuts (?)"
            className="keys"
            onClick={() => {
              arena.setShortcuts(true);
            }}
          >
            <Icon name="keys" size={22} />
          </button>
          <ThemeToggle />
          <RepositoryLink />
        </div>
      </header>
      <div className="surface" aria-hidden="true"></div>
      <div id="jog" aria-hidden="true">
        <div>
          <i></i>
        </div>
        <b></b>
      </div>
      <StageBar />
      <main className={revealed ? 'revealed' : undefined} data-side={visited ? side : undefined} inert={solo}>
        {children}
      </main>
      <dialog
        aria-label="Keyboard shortcuts"
        ref={dialog}
        onClose={() => {
          arena.setShortcuts(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <button aria-label="Close" title="Close" className="close" onClick={() => dialog.current?.close()}>
          <Icon name="close" />
        </button>
        <h2>Shortcuts</h2>{' '}
        {shortcuts.map(([key, text]) => (
          <div key={key}>
            {text}
            <kbd>{key}</kbd>
          </div>
        ))}
      </dialog>
      <div role="status" className="toast">
        <Fragment key={toastId}>{toast}</Fragment>
      </div>
      <button
        aria-label="Exit focus (Esc)"
        title="Exit focus (Esc)"
        className="focus-close"
        onClick={() => {
          arena.setFocused(false);
        }}
      >
        <Icon name="close" size={23} />
      </button>
      <div id="glaze" aria-hidden="true"></div>
      <div id="cursor" aria-hidden="true">
        <Diamond />
      </div>
    </StageContext>
  );
}
