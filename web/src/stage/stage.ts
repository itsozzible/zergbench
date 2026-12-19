import { backdrops } from './cuts';
import { print } from './look';
import { dancer, watch, type Actor } from './performers';
import { createJog, type Gesture, type StageState } from './jog';
import {
  AmbientLight,
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  LinearSRGBColorSpace,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SkinnedMesh,
  Sphere,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type Material,
  type Object3D,
} from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import { boneOf } from './bones';
import { $ } from './dom';

export type StageChange = Partial<StageState> & { recolor?: boolean };
export interface StageHandle {
  change(update: StageChange): void;
  cut(vote: boolean): void;
  performer(index: number, file: ArrayBuffer): Promise<void>;
  dispose(): void;
}

const isMesh = (node: Object3D): node is Mesh => node instanceof Mesh;
const frameMs = 1000 / 30;
const frameSlackMs = 4;

export function createStage(canvas: HTMLCanvasElement): StageHandle | null {
  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  if (context && 'DecompressionStream' in window) return startScene(canvas, context);
  canvas.dataset.error = '3D unavailable';
  return null;
}
function startScene(canvas: HTMLCanvasElement, context: WebGL2RenderingContext): StageHandle {
  let disposed = false,
    frameId = 0;
  const renderer = new WebGLRenderer({ canvas, context, alpha: false, depth: false, stencil: false });
  renderer.autoClear = false;
  renderer.setClearColor(0, 0);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 15);
  camera.position.z = 4;
  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.75);
  sun.position.set(-0.15, 0.65, 1.8);
  scene.add(sun, new AmbientLight(0xfffaff, 1.65));
  const target = new WebGLRenderTarget(16, 16, { samples: 2 });
  const composite = new Scene();
  const lens = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const reel = backdrops();
  const uniforms = {
    ink0: { value: new Color() },
    ink1: { value: new Color() },
    ink2: { value: new Color() },
    ink3: { value: new Color() },
    stock: { value: new Color() },
    grade: { value: 0 },
    ink: { value: target.texture },
    tape: { value: reel.texture },
    night: { value: 0 },
    time: { value: 0 },

    size: { value: new Vector2() },
    pulse: { value: 0 },
    mouse: { value: new Vector2() },
    chroma: { value: 0 },
  };
  const colors = (['ink0', 'ink1', 'ink2', 'ink3', 'stock'] as const).map((name) => ({
    name,
    target: new Color(),
  }));
  let night = 0;
  function readPalette(immediate: boolean) {
    const css = getComputedStyle(document.body);
    night = Number(css.getPropertyValue('--night')) || 0;
    if (immediate) uniforms.night.value = night;
    for (const { name, target } of colors) {
      const hex = css.getPropertyValue(name === 'stock' ? '--bg' : '--' + name).trim();
      // The compositor writes display-space colors. Keep the CSS channel values as-is.
      target.setHex(parseInt(hex.slice(1), 16), LinearSRGBColorSpace);
      if (immediate) uniforms[name].value.copy(target);
    }
  }
  readPalette(true);
  const screen = new ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: `varying vec2 v;
 void main(){v=uv; gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: print,
  });
  composite.add(new Mesh(new PlaneGeometry(2, 2), screen));
  let aspect = 1,
    span = 1,
    phone = false,
    sideSpace = NaN;
  function frameArena() {
    const monitor = document.querySelector<HTMLElement>('.monitor');
    if (monitor) sideSpace = (1 - monitor.offsetWidth / innerWidth) / 2;
  }
  function resize() {
    const w = innerWidth,
      h = innerHeight;
    phone = w <= 760;
    frameArena();
    aspect = w / h;
    span = phone ? 1.64 : Math.max(0.87, Math.min(1.86, 1.5 / aspect));
    const dpr = Math.min(devicePixelRatio, phone ? 1.5 : 1.3, Math.sqrt(2350000 / (w * h)));
    renderer.setSize(Math.floor(w * dpr), Math.floor(h * dpr), false);
    target.setSize(canvas.width, canvas.height);
    uniforms.size.value.set(w, h);
    camera.left = -(camera.right = aspect * span * 0.5);
    camera.bottom = -(camera.top = span * 0.5);
    camera.updateProjectionMatrix();
  }
  resize();
  const onResize = () => {
    resize();
    changed = true;
  };
  addEventListener('resize', onResize);

  const actors: Actor[] = [];
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.register((parser) => new VRMLoaderPlugin(parser, { autoUpdateHumanBones: true }));
  // Custom studio cans. Fit the headband in rest space, then parent it to the animated head.
  function headset(vrm: VRM, index: number) {
    const skull = boneOf(vrm, true)('head');
    const group = new Group();
    skull.add(group);
    group.position.y = 0.053;
    const base = new MeshStandardMaterial({ color: 0x202050, roughness: 0.37 });
    const accent = new MeshStandardMaterial({ color: index ? 0xd2dbff : 0xeaedff, roughness: 0.22 });
    const glow = new MeshBasicMaterial({ color: 0xf9ffff });
    const mid = new MeshStandardMaterial({ color: 0x6577eb });
    function band(radius: number, mat: Material, z = 0) {
      const curve = new CatmullRomCurve3(
        (
          [
            [-0.122, 0.004, z],
            [-0.12, 0.097, z],
            [-0.078, 0.148, z],
            [0, 0.166, z],
            [0.078, 0.148, z],
            [0.12, 0.097, z],
            [0.122, 0.004, z],
          ] as const
        ).map(([x, y, z]) => new Vector3(x, y, z)),
      );
      group.add(new Mesh(new TubeGeometry(curve, 32, radius, 8, false), mat));
    }
    band(0.012, base);
    band(0.007, accent, 0.009);
    band(0.006, accent, -0.009);
    for (const s of [-1, 1]) {
      const axis = new Group();
      axis.position.set(0.119 * s, 0, 0.001);
      axis.rotation.z = -s * 0.09;
      group.add(axis);
      function ear(x: number, r: number, h: number, m: Material) {
        const e = new Mesh(new CylinderGeometry(r, r * 0.98, h, 48), m);
        e.rotation.z = (-s * Math.PI) / 2;
        e.position.x = s * x;
        axis.add(e);
      }
      ear(-0.006, 0.052, 0.037, base);
      ear(0.016, 0.055, 0.016, accent);
      ear(0.026, 0.045, 0.011, mid);
      ear(0.032, 0.041, 0.01, base);
      ear(0.037, 0.033, 0.003, glow);
      ear(0.04, 0.029, 0.005, base);
      for (const j of [-1, 0, 1]) {
        const strip = new Mesh(new BoxGeometry(0.002, 0.027 - Math.abs(j) * 0.009, 0.004), glow);
        strip.position.set(0.044 * s, 0, j * 0.008);
        strip.rotation.x = 0.32 * s;
        axis.add(strip);
      }
    }
  }

  function makeActor(vrm: VRM, index: number) {
    VRMUtils.rotateVRM0(vrm);
    VRMUtils.combineSkeletons(vrm.scene);
    vrm.scene.traverse((m) => {
      if (!isMesh(m)) return;
      m.frustumCulled = false;
      // Reuse rest bounds to avoid posing every skinned vertex for first-frame sorting.
      if (m instanceof SkinnedMesh) {
        const { geometry } = m as SkinnedMesh;
        geometry.computeBoundingSphere();
        m.boundingSphere = geometry.boundingSphere?.clone() ?? new Sphere();
      }
    });
    const rig = new Group();
    rig.add(vrm.scene);
    scene.add(rig);
    rig.updateMatrixWorld(true);
    if (index) headset(vrm, index);
    actors.push(dancer(vrm, index, rig));
  }
  async function performer(index: number, file: ArrayBuffer) {
    try {
      const gltf = await loader.parseAsync(file, '');
      if (disposed) return;
      // The VRM plugin attaches its result to the untyped glTF userData.
      makeActor(gltf.userData.vrm as VRM, index);
      if (actors.length === 2) {
        // An opaque canvas stays black until its first draw.
        canvas.style.opacity = '0';
        canvas.dataset.ready = 'true';
        tick(0);
      }
    } catch (error) {
      if (disposed) return;
      canvas.dataset.error = error instanceof Error ? error.message : String(error);
      console.error(error);
    }
  }
  const smooth = new Vector2();
  let then = -80,
    slot = -80,
    opacity = 0,
    faded = false,
    cut = 0,
    celebration = 0;
  const song = $('#track', HTMLAudioElement),
    progress = $('.cue i');
  const state: StageState = {
    solo: false,
    enabled: !document.body.classList.contains('still'),
    page: document.body.dataset.page === 'arena',
    playing: document.body.classList.contains('playing'),
  };
  let changed = true;
  const jog = createJog(state, song, (x) => {
    const sign = x > innerWidth / 2 ? 1 : -1;
    const dancer = actors.find((a) => a.sign === sign && a.rig.visible) ?? actors.find((a) => a.rig.visible);
    if (dancer) {
      dancer.reaction = 1;
      cut = 0.87;
    }
  });
  let gesture: Gesture;
  const handle: StageHandle = {
    performer,
    change({ recolor, ...next }) {
      if (recolor) readPalette(!state.enabled || !state.page);
      if (next.page) frameArena();
      const left = state.solo && !next.solo && next.solo !== undefined;
      Object.assign(state, next);
      if (left) resetLens();
      if (!state.page || !state.enabled || state.playing) reel.stop();
      jog.sync(next);
      changed = true;
    },
    cut(vote) {
      if (state.enabled) {
        cut = 1;
        if (vote) celebration = 1;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frameId);
      removeEventListener('resize', onResize);
      jog.dispose();
      reel.dispose();
      for (const root of [scene, composite])
        root.traverse((node) => {
          if (!isMesh(node)) return;
          node.geometry.dispose();
          for (const material of [node.material].flat()) material.dispose();
        });
      for (const actor of actors) VRMUtils.deepDispose(actor.vrm.scene);
      target.dispose();
      renderer.dispose();
      delete canvas.dataset.ready;
      delete canvas.dataset.error;
      canvas.style.removeProperty('opacity');
    },
  };
  function dance(a: Actor, tracking: number) {
    const { rig, sign, height } = a;

    const pos = phone ? 0.432 : 0.5 - sideSpace * 0.46;
    const size =
      (phone ? Math.min(0.81, 1.01 * aspect) : Math.min(0.92, sideSpace * 3.4)) *
      (1 + gesture.active * 0.1 + gesture.zoom * (phone ? 0.18 : 0.37));
    rig.scale.setScalar(size);
    rig.position.set(
      sign * span * aspect * pos - smooth.x * tracking * size * 0.024,
      span * (phone ? 0.105 : 0.09) - size * height,
      0,
    );
    rig.rotation.y = sign * -0.1;
  }
  function direct(beat: number) {
    const a = beat % 32;
    const portrait = aspect < 0.93;
    const bar = beat % 64;
    const sequence = portrait
      ? [0, 1, 0, -1, 1, 0, 1, -1, 1, 0, 1, -1, 0, 1, 0, -1]
      : [-1, 1, -1, 0, -1, 0, -1, -1, 1, -1, 0, 1, -1, -1, -1, -1];
    const lead = sequence[Math.floor(bar / 4)] ?? -1;
    const shot = a < 8 ? 0 : a < 16 ? 1 : a < 20 ? 2 : a < 24 ? 3 : 4;
    const start = ([0, 8, 16, 20, 24] as const)[shot];
    const local = a - start;
    const punch = Math.exp(-local * 6);
    uniforms.chroma.value += punch * 0.49;
    uniforms.pulse.value += 0.45 * punch;
    uniforms.grade.value = bar < 16 ? 1 : bar < 32 ? 2 : bar < 40 ? 3 : bar < 48 ? 1 : bar < 60 ? 4 : 3;
    const wide = (a >= 8 && a < 12) || (a >= 26 && a < 28);
    const close = !portrait && lead >= 0;
    const zoom = close
      ? 0.97 - 0.052 * (a % 4)
      : (([1.85, 1.79, 1.65, 1.51, 1.74] as const)[shot] - 0.021 * local + 0.033 * punch) *
        (portrait ? 1.2 : 1);
    const width = zoom * aspect;
    camera.left = -(camera.right = width * 0.5);
    camera.bottom = -(camera.top = zoom * 0.5);
    camera.rotation.z = 0.011 * Math.sin(a * 0.85);
    camera.updateProjectionMatrix();
    for (const actor of actors) {
      const { sign, rig, height } = actor;
      rig.visible = lead < 0 || actor.index === lead;
      const body =
        Math.min(1, width * (lead >= 0 ? (wide ? 0.635 : 0.863) : portrait ? 0.717 : wide ? 0.313 : 0.465)) *
        (1 + gesture.zoom * 0.2);
      rig.scale.setScalar(body);
      const offset = close ? (lead ? -0.115 : 0.14) : a < 4 ? 0.14 : a < 8 ? -0.14 : 0;
      const center =
        lead >= 0 ? offset * width : sign * Math.min(wide ? 0.81 : 0.69, width * (wide ? 0.256 : 0.243));
      const anchor = Math.min(zoom * (close ? 0.19 : 0.28), height * body * 0.42);
      rig.position.set(center, anchor - height * body, 0);
      rig.rotation.y = -0.055 * sign;
    }
  }
  function resetLens() {
    camera.rotation.z = 0;
    for (const a of actors) a.rig.visible = true;
    uniforms.grade.value = 0;
    resize();
  }

  const capped = () => !state.solo || phone;
  function tick(ms: number) {
    if (disposed) return;
    frameId = requestAnimationFrame(tick);
    if (
      document.hidden ||
      !state.page ||
      document.body.classList.contains('focused') ||
      (capped() && ms - slot < frameMs - frameSlackMs)
    )
      return;
    // Stay on the grid whatever the display's rate (60, 75, 100, 120, 144 Hz…).
    slot = capped() && ms - slot < 2 * frameMs ? slot + frameMs : ms;
    const dt = Math.min(0.05, Math.max(0, (ms - then) / 1000));
    then = ms;

    if (!state.enabled && opacity === 1 && cut === 0 && !changed) return;
    changed = false;
    gesture = jog.advance(ms, dt);
    const clock = gesture.frame;
    smooth.lerp(jog.pointer, 1 - Math.exp(-dt * 10));
    const tracking = gesture.strength;
    // The song loops with the film: 64 beats, 25.6 s at 150 BPM.
    if (state.solo && !song.paused && song.currentTime >= 28.66) song.currentTime -= 25.6;
    const baseTime = song.dataset.silent ? gesture.silentTime : song.currentTime;
    const visualTime = baseTime + gesture.soloOffset;
    const start = Number(song.dataset.start || 0);
    const beat = ((((visualTime - start) * 2.5) % 64) + 64) % 64;
    const speed = state.solo
      ? song.paused && !song.dataset.silent
        ? 0
        : gesture.soloRate
      : state.enabled && !gesture.live && !state.playing
        ? 1
        : 0;
    if (!state.playing && reel.update(state.solo ? beat : clock * 2.5, state.solo, speed) && state.enabled)
      cut = Math.max(cut, state.solo ? 0.75 : 0.19);
    uniforms.tape.value = reel.texture;
    if (!state.solo) {
      // A cached scene can start before the arena mounts.
      if (Number.isNaN(sideSpace)) frameArena();
      for (const a of actors) dance(a, tracking);
    }
    opacity = Math.min(1, opacity + dt * 2.8);
    uniforms.mouse.value.copy(smooth).multiplyScalar(tracking);
    uniforms.time.value = state.solo ? visualTime : clock;
    const fade = state.enabled ? 1 - Math.exp(-dt * 14) : 1;
    for (const { name, target } of colors) uniforms[name].value.lerp(target, fade);
    uniforms.night.value = MathUtils.lerp(uniforms.night.value, night, fade);
    uniforms.chroma.value = cut + Math.pow(0.5 + 0.5 * Math.cos(clock * 2.5 * Math.PI * 0.5), 28) * 0.105;
    uniforms.pulse.value = Math.pow(cut, 3);
    if (state.solo) {
      direct(beat);
      progress.style.transform = 'scaleX(' + (beat % 64) / 64 + ')';
    }
    camera.updateMatrixWorld();

    const gaze = gesture.looking ? jog.pointer : null;
    for (const actor of actors) {
      actor.pose(state.solo ? beat : clock * 2.5, dt, celebration);
      watch(actor, camera, gaze, dt, state.solo);
    }
    cut = Math.max(0, cut - dt * 2.7);
    celebration = Math.max(0, celebration - dt * 0.72);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(composite, lens);
    if (!faded) {
      if (opacity >= 1) {
        faded = true;
        canvas.style.removeProperty('opacity');
      } else {
        canvas.style.opacity = String(opacity);
      }
    }
  }
  return handle;
}
