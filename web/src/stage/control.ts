'use client';

import { useState } from 'react';
import { arena, getState, subscribe, type Page } from '@/arena/store';
import type { StageChange, StageHandle } from './stage';

declare global {
  interface Window {
    zergbenchPerformers?: Promise<ArrayBuffer>[];
  }
}

// Cache inflated VRMs across Strict Mode remounts and Fast Refresh.
export const performerUrls = [
  new URL('./assets/performer-0.vrm.gz', import.meta.url),
  new URL('./assets/performer-1.vrm.gz', import.meta.url),
];
async function fetchPerformer(url: URL): Promise<ArrayBuffer> {
  const response = await fetch(url, { priority: 'low' });
  if (!response.ok || !response.body) throw new Error(`Performer unavailable (${response.status})`);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
function requestPerformers(): Promise<ArrayBuffer>[] {
  return (window.zergbenchPerformers ??= performerUrls.map((url) => {
    const file = fetchPerformer(url);
    // Handled where the scene awaits it; a failed download may be tried again.
    file.catch(() => {
      delete window.zergbenchPerformers;
    });
    return file;
  }));
}

// Scene setup can block the main thread long enough to delay the first match paint.
function afterArenaPaint(): Promise<void> {
  return new Promise((resolve) => {
    const settled = () => getState().sync !== 'idle' && getState().sync !== 'loading';
    const paint = () => requestAnimationFrame(() => setTimeout(resolve));
    if (settled()) {
      paint();
      return;
    }
    const stop = subscribe(() => {
      if (!settled()) return;
      stop();
      paint();
    });
  });
}

export const defaultSong =
  'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/df/90/ed/df90eda8-822c-1f9c-85d9-1eee05a3ce9f/mzaf_11109482759022463335.plus.aac.p.m4a';

export interface StageControl {
  attachCanvas: (element: HTMLCanvasElement | null) => void;
  attachTrack: (element: HTMLAudioElement | null) => void;
  attachBar: (element: HTMLElement | null) => void;
  attachBackstage: (element: HTMLButtonElement | null) => void;
  open: () => void;
  close: () => void;
  focusBackstage: () => void;
  enter: (page: Page) => void;
  fetched: () => Promise<unknown>;
  sync: (playing: boolean, side: number) => void;
  voted: () => void;
  toggleMotion: () => void;
  recolor: () => void;
  toggleMusic: () => void;
  mount: () => () => void;
}

function createStageControl(): StageControl {
  let canvas: HTMLCanvasElement | null = null;
  let song: HTMLAudioElement | null = null;
  let bar: HTMLElement | null = null;
  let backstage: HTMLButtonElement | null = null;
  let stage: StageHandle | null = null;
  let stageCanvas: HTMLCanvasElement | null = null;
  let lifetime = new AbortController();
  let requested = false;
  let fetching: Promise<unknown> = Promise.resolve();
  let lastSide: number | null = null;
  const change = (update: StageChange) => stage?.change(update);
  const unavailable = () => {
    if (canvas) canvas.dataset.error = 'Stage unavailable';
  };

  function unload() {
    lifetime.abort();
    lifetime = new AbortController();
    stage?.dispose();
    stage = null;
  }
  function load() {
    const { signal } = lifetime;
    const performers = 'DecompressionStream' in window ? requestPerformers() : [];
    const code = import('./stage');
    fetching = Promise.allSettled([code, ...performers]);
    const shown = afterArenaPaint();
    Promise.all([code, shown]).then(([{ createStage }]) => {
      if (signal.aborted || !canvas) return;
      stage = createStage(canvas);
      stageCanvas = canvas;
      if (!stage) return;
      const handle = stage;
      performers.forEach((file, index) => {
        file.then((vrm) => {
          if (!signal.aborted) void handle.performer(index, vrm);
        }, unavailable);
      });
    }, unavailable);
  }
  const quiet = { preventScroll: true, focusVisible: false };

  const control: StageControl = {
    attachCanvas: (element) => {
      // A new canvas element (a remount under Fast Refresh) needs a new scene.
      const replaced = element !== null && stage !== null && element !== stageCanvas;
      canvas = element;
      if (!replaced) return;
      const old = stageCanvas?.getContext('webgl2');
      unload();
      old?.getExtension('WEBGL_lose_context')?.loseContext();
      load();
    },
    attachTrack: (element) => {
      song = element;
    },
    attachBar: (element) => {
      bar = element;
    },
    attachBackstage: (element) => {
      backstage = element;
    },
    open: () => {
      const track = song;
      if (!stage || !canvas?.dataset.ready || !track) {
        arena.notify('The stage is still loading.');
        return;
      }
      delete track.dataset.silent;
      track.currentTime = Number(track.dataset.start);
      track.volume = 0.56;
      track.play().catch(() => {
        if (getState().solo && track.paused && !document.hidden) {
          track.dataset.silent = 'true';
          arena.notify('Playing silently. Try again online.');
        }
      });
      arena.setSolo(true);
      change({ solo: true, enabled: true });
      bar?.classList.remove('standby');
      stage.cut(false);
    },
    close: () => {
      song?.pause();
      arena.setSolo(false);
      change({ solo: false, enabled: getState().motion });
    },
    focusBackstage: () => {
      backstage?.focus(quiet);
    },
    enter: (page) => {
      if (getState().solo) control.close();
      if (page === 'arena' && !requested) {
        requested = true;
        load();
      }
      lastSide = null;
      change({ page: page === 'arena', enabled: getState().motion, playing: false });
    },
    fetched: () => fetching,
    sync: (playing, side) => {
      if (lastSide !== null && side !== lastSide) stage?.cut(false);
      lastSide = side;
      change({ playing });
    },
    voted: () => {
      stage?.cut(true);
    },
    toggleMotion: () => {
      arena.toggleMotion();
      change({ enabled: getState().motion });
    },
    recolor: () => {
      change({ recolor: true });
    },
    toggleMusic: () => {
      if (!song) return;
      song.muted = !song.muted;
      arena.setMusicMuted(song.muted);
    },
    mount: () => {
      const listening = new AbortController();
      const { signal } = listening;
      window.addEventListener(
        'keydown',
        (e) => {
          if (!getState().solo) return;
          e.stopImmediatePropagation();
          if (e.key === 'Escape') control.close();
          else if (e.key.toLowerCase() === 'm') control.toggleMusic();
        },
        { capture: true, signal },
      );
      document.addEventListener(
        'visibilitychange',
        () => {
          const track = song;
          if (!getState().solo || !track) return;
          if (document.hidden) track.pause();
          else if (!track.dataset.silent)
            track.play().catch(() => {
              track.dataset.silent = 'true';
            });
        },
        { signal },
      );
      return () => {
        listening.abort();
        unload();
        requested = false;
      };
    },
  };
  return control;
}

export function useStageControl(): StageControl {
  const [control] = useState(createStageControl);
  return control;
}
