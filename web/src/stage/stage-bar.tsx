'use client';

import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { useArena } from '@/arena/store';
import { Icon } from '@/lib/icons';
import { useStage } from './context';
import { defaultSong } from './control';

export function StageBar(): ReactElement {
  const stage = useStage();
  const { attachBar, attachTrack, close, toggleMusic } = stage;
  const solo = useArena((s) => s.solo);
  const muted = useArena((s) => s.musicMuted);
  const leave = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    if (solo) leave.current?.focus({ preventScroll: true, focusVisible: false });
    else if (wasOpen.current) stage.focusBackstage();
    wasOpen.current = solo;
  }, [solo, stage]);

  return (
    <>
      <aside id="stage-bar" ref={attachBar} hidden={!solo}>
        <button id="leave" type="button" ref={leave} onClick={close}>
          <Icon name="back" size={18} /> Back to arena
        </button>
        <div className="cue">
          <i></i>
        </div>
        <button
          id="stage-audio"
          type="button"
          aria-label={muted ? 'Unmute stage music' : 'Mute stage music'}
          onClick={toggleMusic}
        >
          <Icon name={muted ? 'mute' : 'sound'} />
        </button>
      </aside>
      <audio loop preload="none" id="track" ref={attachTrack} data-start="3.06" src={defaultSong}></audio>
    </>
  );
}
