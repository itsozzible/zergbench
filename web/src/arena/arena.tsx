'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type TouchEvent,
} from 'react';
import { preconnect, preload } from 'react-dom';
import { clock, number } from '@/lib/format';
import { Diamond, Icon } from '@/lib/icons';
import { clipUrl, mediaOrigin } from '@/lib/media';
import { useStage } from '@/stage/context';
import { performerUrls } from '@/stage/control';
import { letter, matchHref, run as benchmark, schedule, type Pick, type Slot } from './scoring';
import { arena, ballot, getState, nextMatch, useArena } from './store';

interface Media {
  paused: boolean;
  ended: boolean;
}
const idle: Media = { paused: true, ended: false };

export function Arena({ id }: { id?: number }): ReactElement | null {
  const ready = useArena((s) => s.ready);
  const current = useArena((s) => s.current);
  const loaded = useArena((s) => s.sync === 'ready');
  const problem = useArena((s) => (s.sync === 'refused' || s.sync === 'blocked' ? s.problem : ''));
  const matchId = id ?? current;
  const run = useArena((s) => s.run);
  const clips = useArena((s) => s.clips[matchId]);
  const [hadFrame] = useState(() => !ready || !loaded || !clips);
  useEffect(() => {
    void ballot.load(true);
  }, []);
  if (mediaOrigin) preconnect(mediaOrigin);
  for (const url of performerUrls)
    preload(url.pathname, { as: 'fetch', crossOrigin: 'anonymous', fetchPriority: 'low' });
  for (const clip of clips ?? []) preload(clipUrl(run, clip, 'webp'), { as: 'image', fetchPriority: 'high' });
  if (problem) return <Refused problem={problem} />;
  if (!ready || !loaded || !clips) return <ArenaFrame id={matchId} known={id !== undefined} />;
  return <Match key={matchId} id={matchId} run={run} clips={clips} fromFrame={hadFrame} />;
}

function PromptText({ slot: { subject, text } }: { slot: Slot }): ReactElement {
  const at = text.indexOf(subject);
  if (at < 0) return <>{text}</>;
  const after = text.slice(at + subject.length);
  const stop = /^[.,;:!?]*/.exec(after)?.[0] ?? '';
  const rest = after.slice(stop.length).trim();
  return (
    <>
      {text.slice(0, at)}
      <em>{subject + stop}</em>
      {rest && ' '}
      {rest && <span>{rest}</span>}
    </>
  );
}

// Returning visitors may resume any match, so hide the heading until the ballot arrives.
function ArenaFrame({ id, known }: { id: number; known: boolean }): ReactElement | null {
  const pair = schedule[id] ?? schedule[0];
  if (!pair) return null;
  return (
    <section className="arena" data-loading="" aria-busy="true">
      <div className="surface" aria-hidden="true"></div>
      <div className="brief" data-pending={known ? undefined : ''}>
        <div className="match-id">
          <i></i>
          <Diamond />
          {` MATCH / 0${number(pair.id + 1)} `}
          <Diamond />
          <i></i>
        </div>
        <h1>
          <PromptText slot={pair} />
        </h1>
      </div>
      <div className="monitor">
        <div className="gate gate-t"></div>
        <div className="gate gate-b"></div>
        {[0, 1].map((i) => {
          const name = letter(i);
          return (
            <div key={i} className={'movie' + (i === 0 ? ' active' : '')} data-side={i}>
              <button className="hit" disabled aria-label={'Play edit ' + name}>
                <span className="play-disc">
                  <Icon name="play" size={30} />
                </span>
              </button>
              <div className="transport">
                <button disabled aria-label={'Replay edit ' + name} className="restart">
                  <Icon name="replay" size={18} />
                </button>
                <span className="clock">0:00</span>
                <input
                  type="range"
                  min="0"
                  max={benchmark.seconds}
                  step=".01"
                  defaultValue={0}
                  disabled
                  aria-label={'Seek edit ' + name}
                />
                <span className="duration">{clock(benchmark.seconds)}</span>
                <button disabled aria-label="Mute" className="sound">
                  <Icon name="sound" size={19} />
                </button>
                <button disabled aria-label={'Focus edit ' + name} className="full">
                  <Icon name="full" size={17} />
                </button>
              </div>
            </div>
          );
        })}
        <div className="switcher" role="group" aria-label="Select edit">
          {[0, 1].map((i) => (
            <button key={i} disabled aria-label={'Play edit ' + letter(i)} aria-pressed={i === 0}>
              <small>Edit</small>
              <strong>{letter(i)}</strong>
              {levels}
            </button>
          ))}
        </div>
      </div>
      <div className="ballot" aria-live="polite">
        {([0, 2, 1] as const).map((i, index) => {
          const label = i === 2 ? 'Both mid' : 'Vote ' + letter(i);
          return (
            <button key={i} disabled aria-label={label} className={`vote choice-${i}`}>
              <span>{label}</span>
              <kbd>{index + 1}</kbd>
            </button>
          );
        })}
      </div>
      <div className="foot">
        <div className="ambient">
          <button className="visuals" disabled aria-pressed={true} aria-label="Animate background">
            {levels} <span>Motion</span>
            <b>On</b>
          </button>
          <button className="backstage" disabled>
            <Diamond /> Stage view
          </button>
        </div>
        <div className="shortcuts">
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> Switch edit
          </span>
          <span>
            <kbd>Space</kbd> Play / pause
          </span>
          <span>
            <kbd>F</kbd> Focus
          </span>
        </div>
        <div className="drag-hint">
          <span>↔</span> Drag to scrub the dance
        </div>
        <button disabled aria-label="Skip match (N)" className="skip">
          Skip match <Icon name="skip" size={15} />
        </button>
      </div>
    </section>
  );
}

function Refused({ problem }: { problem: string }): ReactElement {
  return (
    <section className="content">
      <h1>No ballot</h1>
      <p>{problem}</p>
      <div className="fineprint">
        <button
          type="button"
          onClick={() => {
            void ballot.retry();
          }}
        >
          <Icon name="replay" size={16} /> Try again
        </button>
        <Link href="/leaderboard">
          Leaderboard <Icon name="arrow" size={16} />
        </Link>
      </div>
    </section>
  );
}

interface NetworkInfo {
  saveData?: boolean;
  effectiveType?: string;
}

const canDownloadAhead = () => {
  const connection = (navigator as Navigator & { connection?: NetworkInfo }).connection;
  if (!connection) return true;
  if (connection.saveData === true) return false;
  if (connection.effectiveType && connection.effectiveType !== '4g') return false;
  return true;
};

const levels = (
  <span className="levels" aria-hidden="true">
    <i></i>
    <i></i>
    <i></i>
    <i></i>
    <i></i>
  </span>
);

function Match({
  id,
  run,
  clips,
  fromFrame,
}: {
  id: number;
  run: string;
  clips: readonly [string, string];
  fromFrame: boolean;
}): ReactElement {
  const pair = schedule[id];
  if (!pair) throw new Error(`No match ${id}`);
  const router = useRouter();
  const stage = useStage();
  const { attachBackstage, open: openStage, toggleMotion } = stage;
  const side = useArena((s) => s.side);
  const muted = useArena((s) => s.muted);
  const motion = useArena((s) => s.motion);
  const pick = useArena((s) => s.picks[id]);
  const shortcuts = useArena((s) => s.shortcuts);
  const solo = useArena((s) => s.solo);
  // Freeze these at mount so voting cannot change the heading or destination.
  const [replay] = useState(() => getState().picks[id] !== undefined);
  const [nextId] = useState(() => nextMatch(getState(), id));
  const nextClips = useArena((s) => (nextId === undefined ? undefined : s.clips[nextId]));
  const [settled, setSettled] = useState(false);
  const described = useRef([false, false]);
  const [complete, setComplete] = useState([false, false]);
  const [started, setStarted] = useState(false);
  const [allowAhead] = useState(canDownloadAhead);
  const ahead0 = settled && allowAhead && (side === 0 || (started && complete[1] === true));
  const ahead1 = settled && allowAhead && (side === 1 || (started && complete[0] === true));
  const ahead = [ahead0, ahead1] as const;
  const preloading = useRef(['metadata', 'metadata']);
  const [media, setMedia] = useState<Media[]>([idle, idle]);
  const [times, setTimes] = useState<(number | null)[]>([null, null]);
  const videos = useRef<(HTMLVideoElement | null)[]>([null, null]);
  const alive = useRef(false);
  const swipe = useRef<{ clientX: number; clientY: number } | null>(null);
  const watched = useRef([0, 0]);
  const lastTime = useRef([0, 0]);

  function pauseAll() {
    for (const v of videos.current) v?.pause();
  }
  function update(i: number) {
    const v = videos.current[i];
    if (!v) return;
    const time = v.currentTime;
    const step = time - (lastTime.current[i] ?? 0);
    // Count playback only: seeking jumps by more than a timeupdate interval.
    if (!v.paused && step > 0 && step < 1) watched.current[i] = (watched.current[i] ?? 0) + step;
    lastTime.current[i] = time;
    setTimes((t) => t.map((old, j) => (j === i ? time : old)));
  }
  function refresh(tellScene = true) {
    if (!alive.current) return;
    const now = videos.current.map((v) => (v ? { paused: v.paused, ended: v.ended } : idle));
    const key = (list: Media[]) => list.map((m) => String(m.paused) + String(m.ended)).join();
    setMedia((old) => (key(old) === key(now) ? old : now));
    const playing = now.some((m) => !m.paused);
    arena.setPlaying(playing);
    if (tellScene) stage.sync(playing, getState().side);
  }
  function play(i: number, toggle = false, reset = false) {
    const v = videos.current[i];
    if (!v) return;
    arena.select(i);
    videos.current[1 - i]?.pause();
    if (reset || v.ended) v.currentTime = 0;
    if (!v.paused && toggle) v.pause();
    else {
      v.play().catch((e: unknown) => {
        if (!(e instanceof Error && e.name === 'AbortError')) arena.notify('Tap play to start the edit.');
      });
    }
    refresh();
  }
  function vote(i: Pick) {
    const s = getState();
    if (s.picks[id] !== undefined || s.focused) return;
    pauseAll();
    const [a = 0, b = 0] = watched.current;
    arena.vote(id, i, [Math.round(a * 1000), Math.round(b * 1000)]);
    refresh();
    stage.voted();
  }
  function next() {
    if (nextId === undefined) {
      router.push('/leaderboard');
      return;
    }
    router.push(matchHref(nextId));
  }
  function toggleMute() {
    arena.toggleMute();
    refresh();
  }
  function focus(i: number) {
    if (getState().side !== i) play(i);
    arena.setFocused(!getState().focused);
    refresh();
  }
  function seek(i: number, value: string) {
    const v = videos.current[i];
    if (!v) return;
    videos.current[1 - i]?.pause();
    arena.select(i);
    v.currentTime = +value;
    update(i);
    refresh();
  }

  // Strict Mode can replay this effect without changing matches.
  const shown = useRef(false);
  useLayoutEffect(() => {
    alive.current = true;
    if (shown.current) refresh(false);
    else {
      shown.current = true;
      arena.visit(id);
      refresh();
    }
    const players = videos.current;
    // Effect cleanup may have cleared the clips on the same players.
    players.forEach((v, i) => {
      const clip = clips[i];
      if (v && clip && !v.hasAttribute('src')) v.src = clipUrl(run, clip, 'mp4');
    });
    return () => {
      alive.current = false;
      for (const v of players) v?.pause();
      arena.setPlaying(false);
      // Detached videos can keep downloading until garbage collection.
      for (const v of players) {
        v?.removeAttribute('src');
        v?.load();
      }
    };
    // Runs once per match; the component is keyed by match.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!settled) return;
    router.prefetch(nextId === undefined ? '/leaderboard' : matchHref(nextId));
    for (const clip of nextClips ?? []) new Image().src = clipUrl(run, clip, 'webp');
  }, [settled, nextId, nextClips, run, router]);

  // Reload to apply preload after metadata stalls, but only before playback or seeking.
  useEffect(() => {
    const modes = [ahead0, ahead1] as const;
    const done = [complete[0], complete[1]] as const;
    videos.current.forEach((v, i) => {
      const mode = modes[i] ? 'auto' : 'metadata';
      if (!v || preloading.current[i] === mode) return;
      preloading.current[i] = mode;
      if (v.paused && !v.played.length && !v.currentTime && !done[i]) v.load();
    });
  }, [ahead0, ahead1, complete]);

  useEffect(() => {
    if (shortcuts || solo) pauseAll();
  }, [shortcuts, solo]);

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const s = getState();
    if (e.altKey || e.metaKey || e.ctrlKey || e.repeat || s.shortcuts) return;
    const target = e.target as Element;
    if (target.matches('input') && e.key.startsWith('Arrow')) return;
    if (e.key === 'Escape' || e.key === '?') return;
    if (e.key === ' ' && target.matches('button:focus-visible:not(.hit)')) return;
    const actions: Record<string, () => void> = {
      ' ': () => {
        play(s.side, true);
      },
      arrowleft: () => {
        play(0);
      },
      arrowright: () => {
        play(1);
      },
      r: () => {
        play(s.side, false, true);
      },
      m: toggleMute,
      f: () => {
        focus(s.side);
      },
      n: next,
      1: () => {
        vote(0);
      },
      2: () => {
        vote(2);
      },
      3: () => {
        vote(1);
      },
    };
    const action = actions[e.key.toLowerCase()];
    if (action) {
      e.preventDefault();
      action();
    }
  });
  const onHidden = useEffectEvent(() => {
    if (document.hidden) pauseAll();
  });
  useEffect(() => {
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, []);

  function onTouchStart(e: TouchEvent) {
    swipe.current = (e.target as Element).closest('.hit') ? (e.touches[0] ?? null) : null;
  }
  function onTouchEnd(e: TouchEvent) {
    const start = swipe.current;
    if (!start) return;
    const t = e.changedTouches[0];
    if (t && Math.abs(t.clientX - start.clientX) > 45 && Math.abs(t.clientY - start.clientY) < 55)
      play(1 - getState().side);
    swipe.current = null;
  }

  const sound = muted ? 'Unmute' : 'Mute';
  const movie = (clip: string, i: number) => {
    const name = letter(i);
    const { paused, ended } = media[i] ?? idle;
    const time = times[i] ?? null;
    return (
      <div
        key={i}
        className={'movie' + (i === side ? ' active' : '') + (paused ? '' : ' running')}
        data-side={i}
      >
        <video
          ref={(v) => {
            videos.current[i] = v;
          }}
          playsInline
          preload={ahead[i] ? 'auto' : 'metadata'}
          poster={clipUrl(run, clip, 'webp')}
          src={clipUrl(run, clip, 'mp4')}
          aria-label={'Anonymous edit ' + name}
          muted={muted}
          onPlay={(e) => {
            if (e.currentTarget.paused) return;
            setStarted(true);
            videos.current[1 - i]?.pause();
            refresh();
          }}
          onPause={() => {
            refresh();
          }}
          onEnded={() => {
            refresh();
            const s = getState();
            if (i === 0 && s.side === 0 && s.picks[id] === undefined && !videos.current[1]?.played.length)
              play(1);
          }}
          onLoadedMetadata={() => {
            update(i);
            described.current[i] = true;
            if (described.current.every(Boolean))
              void stage.fetched().then(() => {
                if (alive.current) setSettled(true);
              });
          }}
          onProgress={({ currentTarget: v }) => {
            const end = v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0;
            if (v.duration && end >= v.duration - 0.25)
              setComplete((old) => (old[i] ? old : old.map((done, j) => done || j === i)));
          }}
          onTimeUpdate={() => {
            update(i);
          }}
          onError={() => {
            arena.notify('Video unavailable. Try reloading the page.');
          }}
        ></video>
        <button
          className="hit"
          aria-label={(ended ? 'Replay' : paused ? 'Play' : 'Pause') + ' edit ' + name}
          onClick={() => {
            play(i, true);
          }}
        >
          <span className="play-disc">
            <Icon name={ended ? 'replay' : paused ? 'play' : 'pause'} size={30} />
          </span>
        </button>
        <div className="transport">
          <button
            aria-label={'Replay edit ' + name}
            title={'Replay edit ' + name}
            className="restart"
            onClick={() => {
              play(i, false, true);
            }}
          >
            <Icon name="replay" size={18} />
          </button>
          <span className="clock">{clock(time ?? 0)}</span>
          <input
            type="range"
            min="0"
            max={benchmark.seconds}
            step=".01"
            value={time ?? 0}
            aria-label={'Seek edit ' + name}
            style={
              time === null
                ? undefined
                : ({ '--progress': (time / benchmark.seconds) * 100 + '%' } as CSSProperties)
            }
            onChange={(e) => {
              seek(i, e.currentTarget.value);
            }}
          />
          <span className="duration">{clock(benchmark.seconds)}</span>
          <button aria-label={sound} title={sound + ' (M)'} className="sound" onClick={toggleMute}>
            <Icon name={muted ? 'mute' : 'sound'} size={19} />
          </button>
          <button
            aria-label={'Focus edit ' + name}
            title={'Focus edit ' + name}
            className="full"
            onClick={() => {
              focus(i);
            }}
          >
            <Icon name="full" size={17} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <section
      className="arena"
      data-from-frame={fromFrame ? '' : undefined}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <div className="surface" aria-hidden="true"></div>
      <div className="brief">
        <div className="match-id">
          <i></i>
          <Diamond />
          {` ${replay ? 'REPLAY' : 'MATCH'} / 0${number(id + 1)} `}
          <Diamond />
          <i></i>
        </div>
        <h1>
          <PromptText slot={pair} />
        </h1>
      </div>
      <div className="monitor">
        <div className="gate gate-t"></div>
        <div className="gate gate-b"></div>
        {clips.map(movie)}
        <div className="switcher" role="group" aria-label="Select edit">
          {[0, 1].map((i) => (
            <button
              key={i}
              aria-label={'Play edit ' + letter(i)}
              title={'Play edit ' + letter(i)}
              aria-pressed={i === side}
              onClick={() => {
                play(i);
              }}
            >
              <small>Edit</small>
              <strong>{letter(i)}</strong>
              {levels}
            </button>
          ))}
        </div>
      </div>
      <div className="ballot" aria-live="polite">
        {pick !== undefined ? (
          <Result pick={pick} nextId={nextId} onNext={next} />
        ) : (
          <Choices onVote={vote} />
        )}
      </div>
      <div className="foot">
        <div className="ambient">
          <button
            className="visuals"
            aria-pressed={motion}
            aria-label="Animate background"
            onClick={toggleMotion}
          >
            {levels} <span>Motion</span>
            <b>{motion ? 'On' : 'Off'}</b>
          </button>
          <button
            className="backstage"
            ref={attachBackstage}
            title="Watch with music. Drag left to slow down or right to speed up."
            onClick={openStage}
          >
            <Diamond /> Stage view
          </button>
        </div>
        <div className="shortcuts">
          <span>
            <kbd>←</kbd>
            <kbd>→</kbd> Switch edit
          </span>
          <span>
            <kbd>Space</kbd> Play / pause
          </span>
          <span>
            <kbd>F</kbd> Focus
          </span>
        </div>
        <div className="drag-hint">
          <span>↔</span> Drag to scrub the dance
        </div>
        <button aria-label="Skip match (N)" title="Skip match (N)" className="skip" onClick={next}>
          Skip match <Icon name="skip" size={15} />
        </button>
      </div>
    </section>
  );
}

function Choices({ onVote }: { onVote: (pick: Pick) => void }): ReactElement[] {
  return ([0, 2, 1] as const).map((i, index) => {
    const label = i === 2 ? 'Both mid' : 'Vote ' + letter(i);
    return (
      <button
        key={i}
        aria-label={label}
        title={label}
        className={`vote choice-${i}`}
        onClick={() => {
          onVote(i);
        }}
      >
        <span>{label}</span>
        <kbd>{index + 1}</kbd>
      </button>
    );
  });
}

function Result({
  pick,
  nextId,
  onNext,
}: {
  pick: Pick;
  nextId: number | undefined;
  onNext: () => void;
}): ReactElement {
  const destination = nextId === undefined ? 'Leaderboard' : 'Next match';
  return (
    <div className="results">
      <span className="verdict">
        <Icon name="check" size={18} /> Your vote{' '}
        <strong>{pick === 2 ? 'Both mid' : 'Edit ' + letter(pick)}</strong>
      </span>
      <button aria-label={destination} title={destination} className="advance" onClick={onNext}>
        {destination}
        <Icon name="arrow" size={18} />
      </button>
    </div>
  );
}
