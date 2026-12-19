import { Vector2 } from 'three';
import { $, targetOf } from './dom';

export interface StageState {
  solo: boolean;
  enabled: boolean;
  page: boolean;
  playing: boolean;
}
export interface Gesture {
  frame: number;
  zoom: number;
  live: boolean;
  active: number;
  strength: number;
  looking: boolean;
  soloOffset: number;
  soloRate: number;
  silentTime: number;
}
export interface Jog {
  pointer: Vector2;
  sync(next: Partial<StageState>): void;
  advance(ms: number, dt: number): Gesture;
  dispose(): void;
}
interface Press {
  id: number;
  x: number;
  y: number;
  surface: Element;
  solo: boolean;
  live: boolean;
  timer?: ReturnType<typeof setTimeout>;
  origin?: number;
  zoom?: number;
  bend?: number;
}

const wrap = (v: number, end: number) => ((v % end) + end) % end;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const loop = 32 / 2.5;

const pad = (n: number) => String(n).padStart(2, '0');

export function createJog(state: StageState, song: HTMLAudioElement, tap: (x: number) => void): Jog {
  const body = document.body;
  const view = $('#jog');
  const ticks = $('#jog i');
  const counter = $('#jog b');
  const controls = $('#stage-bar');
  const pointer = new Vector2();
  const cursor = $('#cursor');
  const listening = new AbortController();
  const { signal } = listening;
  let bend = 0,
    soloOffset = 0;
  let press: Press | null = null,
    frame = 0,
    zoom = 0,
    active = 0,
    strength = 0,
    speed = 1,
    entered = false;
  let lastLook = -1e4,
    lastMove = -1e4,
    lastSweep = -1e4;

  const available = () =>
    state.enabled &&
    state.page &&
    !state.playing &&
    !body.classList.contains('focused') &&
    !$('dialog', HTMLDialogElement).open;
  function hover(on: boolean) {
    if (on === entered) return;
    body.classList.toggle('scanning', (entered = on));
    if (!on) lastSweep = -1e4;
  }
  function updatePointer(e: PointerEvent) {
    if (!e.isPrimary) return;
    lastMove = performance.now();
    if (!available()) return;
    pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
    lastLook = e.pointerType === 'mouse' ? Infinity : lastMove;
    const over = !!targetOf(e).closest('.surface');
    hover(over || !!press);
    if (!over && !press) return;
    lastSweep = lastMove;
    if (e.pointerType === 'mouse')
      cursor.style.transform = 'translate3d(' + e.clientX + 'px,' + e.clientY + 'px,0)';
    if (press?.id !== e.pointerId) return;
    if (!press.live && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) hold();
    // hold() can release the press, which TypeScript's narrowing cannot see.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (press?.live) drag(e.clientX - press.x, e.clientY - press.y);
  }
  function start(e: PointerEvent) {
    if (state.solo && e.isPrimary) lastMove = performance.now();
    const target = targetOf(e);
    if (!e.isPrimary || e.button !== 0 || !target.closest('.surface') || !available() || press) return;
    updatePointer(e);
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, surface: target, solo: state.solo, live: false };
    if (!target.hasPointerCapture(e.pointerId) && e.isTrusted) target.setPointerCapture(e.pointerId);
    press.timer = setTimeout(hold, 185);
  }
  function hold() {
    if (!press || press.live) return;
    if (!available()) {
      release(false);
      return;
    }
    press.live = true;
    if (press.solo) ticks.style.removeProperty('transform');
    else press.origin = frame;
    body.classList.add('jogging');
    drag(0, 0);
  }
  function drag(dx: number, dy: number) {
    if (!press) return;
    press.zoom = clamp((-dy / innerHeight) * 2, -0.8, 1);
    if (press.solo) {
      const travel = Math.min(innerWidth * 0.34, 360);
      press.bend = Math.sign(dx) * clamp((Math.abs(dx) - 6) / travel, 0, 1);
      return;
    }
    const delta = (dx / Math.min(innerWidth * 0.82, 1060)) * loop;
    frame = wrap((press.origin ?? 0) + delta, loop);
    const frameNo = Math.floor(frame * 25);
    counter.textContent = '00:' + pad(Math.floor(frameNo / 25)) + ':' + pad(frameNo % 25);
    ticks.style.transform = 'translateX(' + -(frameNo % 12) * 6 + 'px)';
  }
  function driveTrack(dt: number, live: boolean) {
    const target = press?.bend ?? 0;
    if (bend !== target) {
      bend += (target - bend) * (1 - Math.exp(-dt * (live ? 19 : 11)));
      if (Math.abs(target - bend) < 0.003) bend = target;
    }
    const rate = 2 ** bend;
    const running = Boolean(song.dataset.silent) || !song.paused;
    if (song.dataset.silent) silentTime += dt;
    if (running && bend) soloOffset += dt * (rate - 1);
    if (live || bend) {
      const label = rate.toFixed(2) + '×';
      if (counter.textContent !== label) counter.textContent = label;
      view.style.setProperty('--needle', 50 + 38 * bend + '%');
    }
  }
  function release(allowTap: boolean) {
    if (!press) return;
    const p = press;
    press = null;
    clearTimeout(p.timer);
    if (p.surface.hasPointerCapture(p.id)) p.surface.releasePointerCapture(p.id);
    body.classList.remove('jogging');
    if (allowTap && !p.live) tap(p.x);
    if (allowTap && p.live && !p.solo) speed = 0.16;
  }
  function clear() {
    hover(false);
    lastLook = -1e4;
    release(false);
    bend = 0;
  }
  addEventListener('pointermove', updatePointer, { signal });
  addEventListener('pointerdown', start, { signal });
  addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId === press?.id) release(true);
      if (e.pointerType !== 'mouse' || !document.elementFromPoint(e.clientX, e.clientY)?.closest('.surface'))
        hover(false);
    },
    { signal },
  );
  for (const name of ['pointercancel', 'lostpointercapture'] as const)
    addEventListener(
      name,
      (e) => {
        if (e.pointerId === press?.id) clear();
      },
      { signal },
    );
  document.documentElement.addEventListener(
    'pointerleave',
    () => {
      if (!press) clear();
    },
    { signal },
  );
  addEventListener('blur', clear, { signal });
  addEventListener(
    'keydown',
    () => {
      lastMove = performance.now();
      clear();
    },
    { capture: true, signal },
  );
  document.addEventListener('visibilitychange', clear, { signal });

  let silentTime = 0;
  return {
    pointer,
    sync(next) {
      if (!available() || next.page !== undefined || next.solo !== undefined) clear();
      if (!state.enabled || !state.page || next.solo !== undefined) {
        strength = active = zoom = 0;
        speed = 1;
      }
      if (next.solo) {
        lastMove = performance.now();
        silentTime = +(song.dataset.start ?? NaN);
        soloOffset = 0;
      }
    },
    advance(ms, dt) {
      if (!available() && entered) clear();
      const live = !!press?.live;
      if (state.solo) driveTrack(dt, live);
      if (!live && state.enabled && !state.solo) {
        speed += (1 - speed) * (1 - Math.exp(-dt * 5.5));
        frame += dt * speed * (state.playing ? 0.58 : 1);
      }
      if (ms - lastSweep > 1800 && !press) hover(false);
      const attack = 1 - Math.exp(-dt * 13);
      active += ((live ? 1 : 0) - active) * attack;
      zoom += ((press?.zoom || 0) - zoom) * attack;
      const looking = available() && (ms - lastLook < 3600 || live);
      strength += ((looking ? 1 : 0) - strength) * (1 - Math.exp(-dt * (looking ? 11 : 3)));
      if (state.solo) controls.classList.toggle('standby', live || ms - lastMove > 1850);
      return { frame, zoom, live, active, strength, looking, soloOffset, soloRate: 2 ** bend, silentTime };
    },
    dispose() {
      listening.abort();
      clear();
      controls.classList.remove('standby');
    },
  };
}
