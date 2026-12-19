import { VideoTexture, type Texture } from 'three';

export interface Reel {
  readonly texture: Texture;
  stop(): void;
  update(beat: number, solo: boolean, speed: number): boolean;
  dispose(): void;
}

const loopUrl = new URL('./assets/launch-loop.mp4', import.meta.url).href;
const stageUrl = new URL('./assets/launch-stage.mp4', import.meta.url).href;

// Chrome can skip caching partial responses with weak ETags. Fetch the whole loop.
let loopFilm: Promise<string> | undefined;
function fetchLoopFilm(): Promise<string> {
  return (loopFilm ??= fetch(loopUrl, { priority: 'low' })
    .then((response) => {
      if (!response.ok) throw new Error(`Loop film unavailable (${response.status})`);
      return response.blob();
    })
    .then((blob) => URL.createObjectURL(blob))
    .catch((error: unknown) => {
      loopFilm = undefined;
      throw error;
    }));
}

interface Deck {
  video: HTMLVideoElement;
  texture: VideoTexture;
  playing: boolean;
}

function makeDeck(loop: boolean): Deck {
  const video = document.createElement('video');
  video.playsInline = video.muted = true;
  video.loop = loop;
  return { video, texture: new VideoTexture(video), playing: false };
}

function stopDeck(deck: Deck) {
  deck.playing = false;
  deck.video.pause();
}

function driveDeck(deck: Deck, target: number, speed: number, baseRate: number) {
  const { video } = deck;
  if (video.readyState < 1 || video.seeking) return;
  const error = target - video.currentTime;
  if (Math.abs(error) > (speed ? 0.115 : 0.026)) video.currentTime = target;
  if (speed) {
    // The gesture runs the song at 0.5× to 2×; the nudge below may go a little past that.
    const rate = Math.min(4, Math.max(0.125, baseRate + error * 0.28));
    if (Math.abs(rate - video.playbackRate) > 0.022) video.playbackRate = rate;
    if (!deck.playing) {
      deck.playing = true;
      video.play().catch(() => {
        deck.playing = false;
      });
    }
  } else if (deck.playing) stopDeck(deck);
}

// The film splits at beat 16 so the arena only needs the first 6.4 seconds.
export function backdrops(): Reel {
  const loopDeck = makeDeck(true);
  const stageDeck = makeDeck(false);
  stageDeck.video.preload = 'auto';

  let disposed = false;
  let stageLoaded = false;
  let activeTexture: Texture = loopDeck.texture;
  let previous = -1;

  void fetchLoopFilm().then(
    (blobUrl) => {
      if (!disposed) loopDeck.video.src = blobUrl;
    },
    () => {
      if (!disposed) loopDeck.video.src = loopUrl;
    },
  );

  const edits = [0, 4, 6, 7, 8, 12, 14, 16, 20, 22, 24, 28, 32, 36, 40, 42, 44, 46, 48, 52, 56, 60];
  const stop = () => {
    stopDeck(loopDeck);
    stopDeck(stageDeck);
  };
  const hide = () => {
    if (document.hidden) stop();
  };
  document.addEventListener('visibilitychange', hide);

  return {
    get texture() {
      return activeTexture;
    },
    stop,
    update(beat, solo, speed) {
      if (solo && !stageLoaded) {
        stageLoaded = true;
        stageDeck.video.src = stageUrl;
        stageDeck.video.load();
      }
      const phase = solo ? beat % 64 : (beat * 0.34) % 16;
      if (solo && phase >= 16) {
        driveDeck(stageDeck, (phase - 16) * 0.4, speed, speed);
        if (stageDeck.video.readyState >= 2) {
          stopDeck(loopDeck);
          // Prime beat 0 so wrapping from beat 64 back to 0 has no seek delay.
          if (loopDeck.video.readyState >= 1 && !loopDeck.video.seeking && loopDeck.video.currentTime > 0.1)
            loopDeck.video.currentTime = 0;
          activeTexture = stageDeck.texture;
        } else {
          driveDeck(loopDeck, (phase % 16) * 0.4, speed, speed);
          activeTexture = loopDeck.texture;
        }
      } else {
        if (stageLoaded) {
          stopDeck(stageDeck);
          // Prime beat 16 so the cut at 6.4 s swaps seamlessly with zero seek.
          if (
            stageDeck.video.readyState >= 1 &&
            !stageDeck.video.seeking &&
            stageDeck.video.currentTime > 0.1
          )
            stageDeck.video.currentTime = 0;
        }
        driveDeck(loopDeck, phase * 0.4, speed, solo ? speed : speed * 0.34);
        activeTexture = loopDeck.texture;
      }
      const shot = edits.findLastIndex((t) => phase >= t);
      if (shot === previous) return false;
      previous = shot;
      return true;
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', hide);
      stop();
      for (const deck of [loopDeck, stageDeck]) {
        deck.video.removeAttribute('src');
        deck.video.load();
        deck.texture.dispose();
      }
    },
  };
}
