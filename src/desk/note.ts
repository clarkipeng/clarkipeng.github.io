// Shared 1D inextensible elastica solver for both the sticky note (cards.ts) and the turning page (sheet.ts).
export const NS = 16;

export interface Chain {
  n: number;
  l: number;
  x: Float64Array;
  p: Float64Array;
  dir: number;
  push: boolean;
  rest: boolean;
  prevH?: number;
  hand?: Float64Array;
}
export interface ChainParams {
  g: number;
  drag: number;
  bend: number;
  lift: number;
  root?: number;
  wind?: number;
  h?: number;
}

export function paperChain(n: number, L: number, flip: number): Chain {
  const x = new Float64Array(2 * n + 2);
  for (let i = 0; i <= n; i++) {
    x[2 * i] = ((flip ? -1 : 1) * i * L) / n;
    if (flip && i > 0) x[2 * i + 1] = 0.08 * L * Math.sin(Math.PI * Math.min(1, i / (n * 0.68)));
  }
  return { n, l: L / n, x, p: x.slice(), dir: 0, push: false, rest: true };
}

const H = 1 / 3000, X0 = new Float64Array(256);
export function stepChain(c: Chain, dt: number, P: ChainParams) {
  const { n, l, x, p, hand } = c, B = (P.g * P.bend ** 3) / l ** 2, Br = (P.root || 0) * B;
  const f = new Float64Array(2 * n + 2), step = P.h ?? H;
  X0.set(x);
  for (let t = 0; t < dt - 1e-9; t += step) {
    const h = Math.min(step, dt - t), prevH = c.prevH || h, hRatio = h / prevH;
    c.prevH = h;
    f.fill(0);
    if (Br > 0) {
      const k0 = (-Br * Math.atan2(x[3], x[2])) / l;
      f[2] -= (k0 * x[3]) / l; f[3] += (k0 * x[2]) / l;
    }
    for (let j = 1; j < n; j++) {
      const ay = x[2 * j] - x[2 * j - 2], az = x[2 * j + 1] - x[2 * j - 1], by = x[2 * j + 2] - x[2 * j], bz = x[2 * j + 3] - x[2 * j + 1];
      const k = (-B * Math.atan2(ay * bz - az * by, ay * by + az * bz)) / l;
      f[2 * j + 2] -= (k * bz) / l; f[2 * j + 3] += (k * by) / l; f[2 * j - 2] -= (k * az) / l; f[2 * j - 1] += (k * ay) / l;
      f[2 * j] += (k * (bz + az)) / l; f[2 * j + 1] -= (k * (by + ay)) / l;
    }
    for (let i = 1; i <= n; i++) {
      const a = Math.max(i - 1, 0), b = Math.min(i + 1, n), ny = -(x[2 * b + 1] - x[2 * a + 1]), nz = x[2 * b] - x[2 * a], m = Math.hypot(ny, nz) || 1;
      const vn = ((x[2 * i] - p[2 * i]) * ny + (x[2 * i + 1] - p[2 * i + 1]) * nz) / m / prevH;
      f[2 * i] -= (P.drag * vn * Math.abs(vn) * ny) / m;
      f[2 * i + 1] += -(P.drag * vn * Math.abs(vn) * nz) / m - P.g + (P.wind || 0) * (i / n);
    }
    const ey = x[2 * n], ez = x[2 * n + 1], r = Math.hypot(ey, ez) || 1;
    if (c.push) {
      f[2 * n] -= (P.lift * n * c.dir * ez) / r; f[2 * n + 1] += (P.lift * n * c.dir * ey) / r;
      if (c.dir * ey < -0.1 * r) c.push = false;
    }
    for (let i = 2; i < 2 * n + 2; i++) { const v = (x[i] - p[i]) * hRatio; p[i] = x[i]; x[i] += v * (1 - 2 * h) + f[i] * h * h; }
    if (hand) { x[2 * n] = hand[0]; x[2 * n + 1] = hand[1]; }
    for (let it = 0; it < 6; it++) for (let i = 0; i < n; i++) {
      const dy = x[2 * i + 2] - x[2 * i], dz = x[2 * i + 3] - x[2 * i + 1], d = Math.hypot(dy, dz) || 1, e = (d - l) / d;
      const w = !i ? 0 : hand && i === n - 1 ? 1 : 0.5;
      x[2 * i] += w * e * dy; x[2 * i + 1] += w * e * dz; x[2 * i + 2] -= (1 - w) * e * dy; x[2 * i + 3] -= (1 - w) * e * dz;
    }
    for (let i = 1; i <= n; i++) if (x[2 * i + 1] < 0) { x[2 * i + 1] = 0; p[2 * i + 1] = 0; p[2 * i] = x[2 * i]; }
  }
  let vMax = 0, zMax = 0;
  for (let i = 1; i <= n; i++) {
    zMax = Math.max(zMax, x[2 * i + 1]);
    vMax = Math.max(vMax, dt > 1e-7 ? Math.hypot(x[2 * i] - X0[2 * i], x[2 * i + 1] - X0[2 * i + 1]) / dt : 0);
  }
  c.rest = !c.push && !hand && vMax < 2.0 && (x[2 * n] < 0 || zMax < 1);
}
