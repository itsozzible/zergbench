type Ramp = number[][];
export interface Metal {
  aim(horizontal: number, vertical: number): void;
  set(url: string, ramp: Ramp): Promise<void>;
  dispose(): void;
}

// Kernel indices stay in bounds. The fallback satisfies noUncheckedIndexedAccess.
const at = (values: ArrayLike<number>, i: number): number => values[i] ?? 0;

const nothing = (): void => undefined;

export function makeMetal(canvas: HTMLCanvasElement, onDraw: () => void = nothing): Metal {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const n = canvas.width;
  if (!ctx) return { aim: nothing, set: () => Promise.resolve(), dispose: nothing };
  const pen = ctx;

  // Solve Laplace(z) = -1 from coarse to fine, then round the lip of the metal.
  function inflate(mask: Float32Array, w: number): Float32Array {
    const z = new Float32Array(w * w);
    if (w > 16) {
      const half = w / 2;
      const small = new Float32Array(half * half);
      for (let i = 0; i < small.length; i++) {
        const j = 2 * i + Math.floor(i / half) * w;
        small[i] = (at(mask, j) + at(mask, j + 1) + at(mask, j + w) + at(mask, j + w + 1)) * 0.25;
      }
      const low = inflate(small, half);
      for (let y = 1; y < w - 1; y++)
        for (let x = 1; x < w - 1; x++) {
          const j = y * w + x;
          if (!mask[j]) continue;
          const k = (y >> 1) * half + (x >> 1),
            p = x % 2 ? 1 : -1,
            q = y % 2 ? half : -half;
          z[j] = (at(low, k) * 9 + (at(low, k + p) + at(low, k + q)) * 3 + at(low, k + p + q)) / 4;
        }
    }
    for (let t = 0; t < 22; t++)
      for (let i = w; i < z.length - w; i++)
        if (mask[i])
          z[i] = 0.25 * at(mask, i) * (1 + at(z, i + 1) + at(z, i - 1) + at(z, i + w) + at(z, i - w));
    return z;
  }

  function reflections(data: Uint8ClampedArray): Float32Array {
    const mask = Float32Array.from({ length: n * n }, (_, i) => at(data, i * 4 + 3) / 255);
    const z = inflate(mask, n);
    for (let i = 0; i < z.length; i++) z[i] = Math.sqrt(at(z, i)) * 1.96;
    const tmp = new Float32Array(z.length);
    for (let t = 0; t < n / 40; t++) {
      for (let i = n; i < z.length - n; i++) tmp[i] = 0.25 * (at(z, i - 1) + at(z, i) * 2 + at(z, i + 1));
      for (let i = n; i < z.length - n; i++) z[i] = 0.25 * (at(tmp, i - n) + at(tmp, i) * 2 + at(tmp, i + n));
    }
    // Reflection of a head-on view ray about each normal (-dz/dx, -dz/dy, 1).
    const rays = new Float32Array(n * n * 3);
    for (let i = n; i < n * n - n; i++)
      if (mask[i]) {
        const u = (at(z, i - 1) - at(z, i + 1)) / 2,
          v = (at(z, i - n) - at(z, i + n)) / 2;
        const r = 2 / (1 + u * u + v * v);
        rays[3 * i] = r * u;
        rays[3 * i + 1] = r * v;
        rays[3 * i + 2] = r - 1;
      }
    return rays;
  }

  const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  let src: string | undefined,
    pixels: ImageData | null = null,
    rays: Float32Array = new Float32Array(0),
    colors: Ramp = [];
  let x = 0,
    y = 0,
    tx = 0,
    ty = 0,
    frame = 0;
  function draw() {
    // A curved horizon, two studio strips and a thin grazing reflection.
    if (!pixels) return;
    const rgba = pixels.data;
    for (let i = 0; i < n * n; i++)
      if (rgba[i * 4 + 3]) {
        const a = at(rays, 3 * i),
          b = at(rays, 3 * i + 1),
          c = at(rays, 3 * i + 2);
        const h = b * 0.84 + a * (0.36 + x) + c * (0.13 + y) + 0.27 * ((i % n) / n + i / (n * n) - 1);
        const r = a * 0.86 - b * 0.42 + x * c;
        const sky = smooth((0.05 - h) / 0.18) * (0.11 + 0.89 * smooth(1.69 + h * 2.2));
        const floor = 0.65 * smooth(h * 1.49);
        const key = smooth((0.148 - Math.abs(r + 0.59)) / 0.12) * smooth(c * 4);
        const strip = 0.91 * smooth((0.066 - Math.abs(h - 0.52 - 0.25 * r)) / 0.05);
        const rim = 0.9 * smooth((-c - 0.34) * 5);
        const k = Math.min(
          3.999,
          Math.max(0, Math.max(key, sky + floor, strip, rim) - smooth((-c - 0.65) * 6)) * 4,
        );
        const m = Math.floor(k),
          f = k - m;
        const from = colors[m] ?? [],
          to = colors[m + 1] ?? [];
        for (let j = 0; j < 3; j++) rgba[4 * i + j] = at(from, j) * (1 - f) + at(to, j) * f;
      }
    pen.putImageData(pixels, 0, 0);
    onDraw();
  }
  function move() {
    frame = 0;
    if (!pixels) return;
    x += (tx - x) * 0.2;
    y += (ty - y) * 0.2;
    draw();
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.003) frame = requestAnimationFrame(move);
  }
  return {
    aim(horizontal, vertical) {
      if (!pixels || (tx === horizontal && ty === vertical)) return;
      tx = horizontal;
      ty = vertical;
      if (!frame) frame = requestAnimationFrame(move);
    },
    async set(url, ramp) {
      colors = ramp;
      if (src === url) {
        if (pixels) draw();
        return;
      }
      src = url;
      pixels = null;
      canvas.hidden = true;
      if (!url) return;
      const img = new Image();
      img.src = url;
      try {
        await img.decode();
        if (src !== url) return;
        ctx.clearRect(0, 0, n, n);
        ctx.drawImage(img, 0, 0, n, n);
        pixels = ctx.getImageData(0, 0, n, n);
      } catch {
        // The mark could not be decoded or read. Leave the ink visible.
        return;
      }
      rays = reflections(pixels.data);
      draw();
      canvas.hidden = false;
    },
    dispose() {
      cancelAnimationFrame(frame);
      frame = 0;
      src = undefined;
      pixels = null;
    },
  };
}
