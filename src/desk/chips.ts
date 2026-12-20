// Potato chips the slime eats. Each chip is a thin curved shell on a saddle, CN x CN columns across, each column the slab
// of its thickness that is left (lo to hi, 0 its underside to 1 its top): a rigid body in the desk's one sim (physics.ts)
// that falls, tumbles, bounces and rocks to rest on its curve, bumps other chips, and is thrown with the card box by a page
// turn. The slime eats a column's slab from whichever face is on the desk; as it goes, its mass, centre of mass and
// support are recomputed from what is left, so it tips and settles lower until nothing is left. Units: CSS px, seconds; z
// is height above the desk. The render (chip-render.ts) draws the same shape analytically, so the columns never show.

export const CN = 40, NCH = 12, FEED = 8, DIST = 10, SOLID = 0.07;
const NX = [-1, 0, -1, 1, 1, 0, 1, -1], NY = [0, -1, -1, -1, 0, 1, 1, 1], NW = [1, 1, Math.SQRT2, Math.SQRT2, 1, 1, Math.SQRT2, Math.SQRT2];
const STEP = 1 / 3, BITE = 0.375, RIM = 24, EAT_HZ = 15;

import type { Body as PBody, World } from './physics.ts';

// The tunables chips read (desk.ts T); see createChips.
type ChipKey = 'chipCurl' | 'friction' | 'bounce' | 'chipEat' | 'chipBand' | 'landH';
export type ChipTunables = Record<ChipKey, number>;
const CHIP_MASS = 0.05; // a chip's mass, against the card box's 1 (box.ts)
// A chip's fixed shape and feel; the panel tunes its size, curl and eating speed. Lengths are for a chip of radius 31.
export const CHIP = {
  thick: 2, // thickness px
  fold: 1, // how far its edges curl up
  bend: 0.8, // how gradually its edges curl (chip-render.ts shades the same curve)
  drop: 120, // the height it falls from, px
  spin: 6, // how fast it tumbles as it falls, rad/s
  damp: 18, // its rocking dies at x/s on the desk
  crumbs: 30, // a broken-off piece under this many columns is crumbs
  crumbS: 0.6, // crumbs are eaten in s
};
// A chip's outline and surface (makeShape).
export interface Shape {
  seed: number;
  R: number;
  B: number;
  t: number;
  sag: number;
  bowl: number;
  ca: number;
  sa: number;
  harm: number[];
  warp: number[];
  folds: number[];
  bend: number;
  tone: number;
  hb: number;
  hf: Float32Array; // set by the first body made on it
  inside: Uint8Array; // set by the first body made on it
}
// The chip a body is part of (its pieces share it).
export interface Chip {
  seed: number;
  region: number;
  born: number;
  hurry: number;
  crumbles?: boolean;
}
// The slime under a chip, read back from the GPU (chip-render.ts).
export interface Feed { cx: number; cy: number; h: number; v: Float32Array; abs?: number[] | null }
// Where a body's shape is (props): its old body, or a pose to drop it at.
interface Pose { x: ArrayLike<number>; q: ArrayLike<number>; R: Float64Array | null; v?: ArrayLike<number>; w?: ArrayLike<number> }

// ---------- shape ----------
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// A chip's outline (radius by angle, a slightly oval, wavy rim) and its surface (a saddle, a little bowl, two slow warps,
// one or two edges folded up).
function makeShape(seed: number, R: number, thick: number, curl: number, fold = 1, bend = 0.8): Shape {
  const r = rng(seed), u = (a: number, b: number) => a + (b - a) * r(), ph = () => r() * 6.2832;
  const harm = [u(0.06, 0.13), ph(), u(0.03, 0.06), ph(), u(0.015, 0.035), ph(), u(0.008, 0.02), ph()];
  const sag = u(0.1, 0.16) * R * curl, bowl = u(-0.03, 0.03) * R * curl, ax = ph();
  const k = 6.2832 / (R * u(1.6, 2.6)), k2 = 6.2832 / (R * u(0.9, 1.4)), a1 = ph(), a2 = ph();
  const warp = [k * Math.cos(a1), k * Math.sin(a1), u(0.25, 0.5) * curl, ph(), k2 * Math.cos(a2), k2 * Math.sin(a2), u(0.1, 0.22) * curl, ph()];
  const B = R * 1.28, tone = r();
  // Its edges curl up: toward the rim past a line (o from the centre, along a direction) the surface bends up gradually,
  // over a width of bend times the distance to the rim, so there is never a crease.
  const folds = [0, 1].flatMap((i) => { const a = ph(), o = u(0.3, 0.6) * R; return [Math.cos(a), Math.sin(a), o, u(i ? 0 : 0.15, 0.32) * R * fold]; });
  const hb = sag + Math.abs(bowl) + warp[2] + warp[6] + folds[3] + folds[7] + thick;
  return { seed, R, B, t: thick, sag, bowl, ca: Math.cos(ax), sa: Math.sin(ax), harm, warp, folds, bend, tone, hb } as Shape; // hf: set by Body
}
function outlineR(S: Shape, x: number, y: number) {
  const th = Math.atan2(y, x), h = S.harm;
  return S.R * (1 + h[0] * Math.cos(2 * th + h[1]) + h[2] * Math.cos(3 * th + h[3]) + h[4] * Math.cos(4 * th + h[5]) + h[6] * Math.cos(5 * th + h[7]));
}
// Height of the mid-surface over (x, y), and its slope.
function surf(S: Shape, x: number, y: number) {
  const u = S.ca * x + S.sa * y, v = -S.sa * x + S.ca * y, R2 = S.R * S.R, w = S.warp;
  const p1 = w[0] * x + w[1] * y + w[3], p2 = w[4] * x + w[5] * y + w[7];
  const h = (S.sag * (u * u - v * v) + S.bowl * (x * x + y * y)) / R2 + w[2] * Math.sin(p1) + w[6] * Math.sin(p2);
  const hu = (2 * S.sag * u) / R2, hv = (-2 * S.sag * v) / R2;
  let hx = S.ca * hu - S.sa * hv + (2 * S.bowl * x) / R2 + w[2] * w[0] * Math.cos(p1) + w[6] * w[4] * Math.cos(p2);
  let hy = S.sa * hu + S.ca * hv + (2 * S.bowl * y) / R2 + w[2] * w[1] * Math.cos(p1) + w[6] * w[5] * Math.cos(p2);
  let hf = h;
  for (let i = 0; i < 8; i += 4) {
    const f = S.folds, span = S.R - f[i + 2], e = (f[i] * x + f[i + 1] * y - f[i + 2]) / span, r = Math.hypot(e, S.bend);
    const q1 = 0.5 * (1 + Math.hypot(1, S.bend)), q = (0.5 * (e + r)) / q1, g = (f[i + 3] * q * (1 + e / r)) / (q1 * span); // its full lift at the rim
    hf += f[i + 3] * q * q; hx += g * f[i]; hy += g * f[i + 1];
  }
  return [hf, hx, hy];
}

// ---------- a body ----------
let nextId = 1;
export class Body {
  // Fields set in the constructor or later (declare: no class field is emitted, so the object is built as before).
  declare S: Shape;
  declare chip: Chip;
  declare id: number;
  declare cell: number;
  declare px: Float32Array; // each column's centre (body frame, before the centre of mass is taken off)
  declare py: Float32Array;
  declare lo: Float32Array; // the slab of each column's thickness that is left, 0 its underside to 1 its top (lo = hi: none)
  declare hi: Float32Array;
  declare lo0: Float32Array; declare hi0: Float32Array; // each column's slab at the last remake (props): what it stands on
  declare crumb: Uint8Array;
  declare stain: Float32Array;
  declare stainAbs: [number, number, number];
  declare stained: number;
  declare mass0: number;
  declare p: PBody; // its body in the shared sim: set by props once it has columns
  declare c: number[];
  declare landed: boolean;
  declare landT: number;
  declare dirty: boolean;
  declare cutT: number; declare ate: number; // when it was last remade, and last eaten (s)
  declare feed: Feed | null;
  declare m: number;
  declare foot: number;
  declare rad: Float32Array;
  declare box: [number[], number[]];
  declare frozen?: boolean;
  declare gone?: boolean;
  declare fractures?: number;
  constructor(S: Shape, chip: Chip) {
    this.S = S; this.chip = chip; this.id = nextId++;
    const n = CN * CN, cell = (2 * S.B) / CN;
    this.cell = cell;
    this.px = new Float32Array(n); this.py = new Float32Array(n); this.lo = new Float32Array(n); this.hi = new Float32Array(n);
    this.crumb = new Uint8Array(n); this.stain = new Float32Array(n); this.rad = new Float32Array(n);
    S.hf = new Float32Array(n * 3); // its surface's height and slope over each column, for what hits it
    S.inside = new Uint8Array(n); // its outline, which never changes (maskBytes)
    for (let j = 0; j < CN; j++) for (let i = 0; i < CN; i++) {
      const ci = j * CN + i, x = -S.B + (i + 0.5) * cell, y = -S.B + (j + 0.5) * cell, inside = outlineR(S, x, y) - Math.hypot(x, y) > 0;
      S.hf.set(surf(S, x, y), ci * 3); S.inside[ci] = +inside;
      this.px[ci] = x; this.py[ci] = y; this.hi[ci] = +inside;
    }
    this.lo0 = this.lo.slice(); this.hi0 = this.hi.slice(); this.mass0 = this.hi.reduce((a, v) => a + v, 0);
    this.p = null!; this.c = [0, 0, 0]; this.landed = false; this.landT = -1; this.dirty = true; this.cutT = -1;
    this.stainAbs = [0.49, 0.46, 0.89]; this.stained = 0;
    this.feed = null; // the slime under it, read back from the GPU: { cx, cy, h, v: Float32Array(FEED * FEED) }
  }
  // Its pose and motion are its body's in the shared sim (physics.ts).
  get x() { return this.p.x; } get q() { return this.p.q; } get R() { return this.p.R; } get v() { return this.p.v; } get w() { return this.p.w; } get sleep() { return this.p.sleep; }
  // Mass, centre of mass, inertia and contact points from the slabs that are left, and its body in the shared sim made
  // again from them where `from` (its old body) was, so the shape stays where it is.
  props(world: World, P: ChipTunables, from: Pose = this.p) {
    const { px, py, lo, hi } = this, H = this.S.hf, t = this.S.t, n = CN * CN;
    const mz = (ci: number) => H[ci * 3] + ((lo[ci] + hi[ci]) / 2 - 0.5) * t; // the middle of a column's slab
    let m = 0, sx = 0, sy = 0, sz = 0;
    for (let ci = 0; ci < n; ci++) { const w = hi[ci] - lo[ci]; if (w <= 0) continue; m += w; sx += w * px[ci]; sy += w * py[ci]; sz += w * mz(ci); }
    this.m = m;
    this.lo0.set(lo); this.hi0.set(hi);
    if (m < 1e-6) { this.freeze(world); return; }
    const c = [sx / m, sy / m, sz / m];
    let xx = 0, yy = 0, zz = 0, foot = 0;
    const colSpread = (this.cell * this.cell) / 12;
    for (let ci = 0; ci < n; ci++) {
      const w = hi[ci] - lo[ci]; if (w <= 0) continue;
      const rx = px[ci] - c[0], ry = py[ci] - c[1], rz = mz(ci) - c[2], tz2 = (w * t) ** 2 / 12;
      xx += w * (ry * ry + rz * rz + colSpread + tz2);
      yy += w * (rx * rx + rz * rz + colSpread + tz2);
      zz += w * (rx * rx + ry * ry + 2 * colSpread);
      if (w > SOLID) foot = Math.max(foot, rx * rx + ry * ry);
    }
    this.foot = Math.sqrt(foot) + this.cell * 0.5;
    // Per-column signed distance field across surviving solid columns, so eaten crescents and split fragments never collide across empty space.
    const dOut = new Float32Array(n), dIn = new Float32Array(n);
    for (let ci = 0; ci < n; ci++) { const sol = this.colSolid(ci); dOut[ci] = sol ? 0 : 1e9; dIn[ci] = sol ? 1e9 : 0; }
    chamfer(dOut); chamfer(dIn);
    for (let ci = 0; ci < n; ci++) this.rad[ci] = (dIn[ci] > 0 ? dIn[ci] - 0.5 : -(dOut[ci] - 0.5)) * this.cell;
    const blo = [Infinity, Infinity, Infinity], bhi = [-Infinity, -Infinity, -Infinity];
    const far = new Float64Array(RIM).fill(-Infinity), rimAt = new Int32Array(RIM).fill(-1);
    const BLK = 10, bMin = new Float64Array(BLK * BLK).fill(Infinity), bMax = new Float64Array(BLK * BLK).fill(-Infinity);
    const atMin = new Int32Array(BLK * BLK).fill(-1), atMax = new Int32Array(BLK * BLK).fill(-1);
    for (let ci = 0; ci < n; ci++) {
      if (!this.colSolid(ci)) continue;
      const z0 = H[ci * 3] + (lo[ci] - 0.5) * t, z1 = H[ci * 3] + (hi[ci] - 0.5) * t, rx = px[ci] - c[0], ry = py[ci] - c[1];
      blo[0] = Math.min(blo[0], px[ci]); blo[1] = Math.min(blo[1], py[ci]); blo[2] = Math.min(blo[2], z0);
      bhi[0] = Math.max(bhi[0], px[ci]); bhi[1] = Math.max(bhi[1], py[ci]); bhi[2] = Math.max(bhi[2], z1);
      for (let k = 0; k < RIM; k++) {
        const f = rx * Math.cos((2 * Math.PI * k) / RIM) + ry * Math.sin((2 * Math.PI * k) / RIM);
        if (f > far[k]) { far[k] = f; rimAt[k] = ci; }
      }
      const bi = Math.min(BLK - 1, (((ci % CN) * BLK) / CN) | 0), bj = Math.min(BLK - 1, ((((ci / CN) | 0) * BLK) / CN) | 0), bk = bj * BLK + bi;
      if (z0 < bMin[bk]) { bMin[bk] = z0; atMin[bk] = ci; }
      if (z1 > bMax[bk]) { bMax[bk] = z1; atMax[bk] = ci; }
    }
    const rimSet = new Set(rimAt), allCols = new Set<number>();
    for (const ci of [...rimAt, ...atMin, ...atMax]) if (ci >= 0) allCols.add(ci);
    const pts: number[] = [];
    for (const ci of allCols) {
      let x = px[ci], y = py[ci];
      if (rimSet.has(ci)) {
        const rl = Math.hypot(x, y);
        if (rl > 1e-4) {
          const rOut = Math.min(outlineR(this.S, x, y), rl + this.cell * 0.5);
          x *= rOut / rl; y *= rOut / rl;
        }
      }
      const sz = rimSet.has(ci) ? surf(this.S, x, y)[0] : H[ci * 3];
      blo[0] = Math.min(blo[0], x); blo[1] = Math.min(blo[1], y); blo[2] = Math.min(blo[2], sz + (lo[ci] - 0.5) * t);
      bhi[0] = Math.max(bhi[0], x); bhi[1] = Math.max(bhi[1], y); bhi[2] = Math.max(bhi[2], sz + (hi[ci] - 0.5) * t);
      for (const f of [lo[ci], hi[ci]]) pts.push(x - c[0], y - c[1], sz + (f - 0.5) * t - c[2]);
    }
    if (!pts.length) return this.freeze(world);
    this.box = [blo, bhi]; this.dirty = true;
    const R = from.R, dc = c.map((v, i) => v - this.c[i]);
    const d = R ? [0, 3, 6].map((r) => R[r] * dc[0] + R[r + 1] * dc[1] + R[r + 2] * dc[2]) : [0, 0, 0];
    const x = [from.x[0] + d[0], from.x[1] + d[1], from.x[2] + d[2]];
    const fw = from.w || [0, 0, 0], fv = from.v || [0, 0, 0];
    const nv = [fv[0] + fw[1] * d[2] - fw[2] * d[1], fv[1] + fw[2] * d[0] - fw[0] * d[2], fv[2] + fw[0] * d[1] - fw[1] * d[0]];
    this.c = c;
    const s = CHIP_MASS / this.mass0;
    const bound = Math.hypot(this.foot, Math.max(c[2] - blo[2], bhi[2] - c[2]));
    const inertia: [number, number, number] = [xx * s, yy * s, zz * s];
    if (this.p && from === this.p) {
      for (let i = 0; i < 3; i++) { this.p.x[i] += d[i]; this.p.px[i] += d[i]; this.p.ax[i] += d[i]; }
      this.p.v.set(nv);
      world.update(this.p, { points: Float64Array.from(pts), bound, mass: m * s, inertia });
    } else {
      if (this.p) world.remove(this.p);
      this.p = world.add({ points: pts, bound, sdf: (io: Float64Array) => this.sdf(io),
        mass: m * s, inertia, friction: P.friction, bounce: P.bounce, damp: CHIP.damp, x, q: from.q, v: nv, w: from.w });
    }
  }
  // Out of the sim: it stays where it is while the last of it is eaten.
  freeze(world: World) { if (this.p && !this.frozen) { this.p.v.fill(0); this.p.w.fill(0); this.p.sleep = true; world.remove(this.p); } this.frozen = true; }
  // What hits it meets a thin cylinder (physics.ts's sdf), its faces bent to its surface: out to its foot, and through
  // its slabs' live bounds about its mid-surface (bilinear between the columns' centres). A point in its body's frame in,
  // out its normal and distance. Through a face, the side it came from (io[3]) holds, so a point pushed in past the
  // middle goes back out its own side.
  sdf(io: Float64Array) {
    const S = this.S, H = S.hf, Rd = this.rad, x = io[0], y = io[1];
    const gx = (x + this.c[0] + S.B) / this.cell - 0.5, gy = (y + this.c[1] + S.B) / this.cell - 0.5;
    const u = Math.min(CN - 1, Math.max(0, gx)), v = Math.min(CN - 1, Math.max(0, gy));
    const i = Math.min(CN - 2, Math.floor(u)), j = Math.min(CN - 2, Math.floor(v)), a = u - i, b = v - j;
    const w0 = (1 - a) * (1 - b), w1 = a * (1 - b), w2 = (1 - a) * b, w3 = a * b;
    const c0 = j * CN + i, c1 = c0 + 1, c2 = c0 + CN, c3 = c2 + 1;
    const k = c0 * 3, k1 = c1 * 3, k2 = c2 * 3, k3 = c3 * 3;
    // Exact bilinear signed distance + gradient from the live chamfer field of surviving solid columns.
    const over = Math.hypot(Math.max(0, -gx, gx - (CN - 1)), Math.max(0, -gy, gy - (CN - 1))) * this.cell;
    const qr = -(w0 * Rd[c0] + w1 * Rd[c1] + w2 * Rd[c2] + w3 * Rd[c3]) + over;
    const drx = ((1 - b) * (Rd[c0] - Rd[c1]) + b * (Rd[c2] - Rd[c3])) / this.cell;
    const dry = ((1 - a) * (Rd[c0] - Rd[c2]) + a * (Rd[c1] - Rd[c3])) / this.cell;
    const gradL = Math.hypot(drx, dry), xyL = Math.hypot(x, y) || 1;
    const ux = gradL > 1e-4 ? drx / gradL : (x || 1) / xyL, uy = gradL > 1e-4 ? dry / gradL : y / xyL;
    const cMid = (w0 * (this.lo[c0] + this.hi[c0]) + w1 * (this.lo[c1] + this.hi[c1]) + w2 * (this.lo[c2] + this.hi[c2]) + w3 * (this.lo[c3] + this.hi[c3])) * 0.5;
    const cHalf = Math.max(0.38, (w0 * (this.hi[c0] - this.lo[c0]) + w1 * (this.hi[c1] - this.lo[c1]) + w2 * (this.hi[c2] - this.lo[c2]) + w3 * (this.hi[c3] - this.lo[c3])) * 0.5 * S.t + 0.28);
    const hx = w0 * H[k + 1] + w1 * H[k1 + 1] + w2 * H[k2 + 1] + w3 * H[k3 + 1], hy = w0 * H[k + 2] + w1 * H[k1 + 2] + w2 * H[k2 + 2] + w3 * H[k3 + 2];
    const dz = io[2] + this.c[2] - (w0 * H[k] + w1 * H[k1] + w2 * H[k2] + w3 * H[k3]) - (cMid - 0.5) * S.t, l = Math.sqrt(hx * hx + hy * hy + 1);
    const prev = io[3], s = prev ? Math.sign(prev) : (dz + (io[4] || 0)) < 0 ? -1 : 1;
    const faceLock = prev === 1 || prev === -1;
    const qz = (s * dz) / l - cHalf, fx = (-hx / l) * s, fy = (-hy / l) * s, fz = s / l;
    if (qr > 0 || qz > 0) {
      const p = Math.max(qr, 0), q = Math.max(qz, 0), d = Math.sqrt(p * p + q * q);
      const nx = p * ux + q * fx, ny = p * uy + q * fy, nz = q * fz, nl = Math.hypot(nx, ny, nz) || 1;
      io[0] = nx / nl; io[1] = ny / nl; io[2] = nz / nl; io[3] = d;
      io[4] = faceLock ? s : q >= p * 0.35 || (qr <= 0 && qz > -0.25) ? s : 2 * s;
    } else if (faceLock || qz >= qr || qz > -0.35 * cHalf) {
      io[0] = fx; io[1] = fy; io[2] = fz; io[3] = qz; io[4] = s;
    } else {
      io[0] = ux; io[1] = uy; io[2] = 0; io[3] = qr; io[4] = 2 * s;
    }
  }
  colSolid(ci: number) { return this.hi[ci] - this.lo[ci] > SOLID; }
  hitLocal(lx: number, ly: number) {
    const i = Math.floor((lx + this.S.B) / this.cell), j = Math.floor((ly + this.S.B) / this.cell);
    return i >= 0 && j >= 0 && i < CN && j < CN && this.colSolid(j * CN + i);
  }
  get solidCols() { let n = 0; for (let ci = 0; ci < CN * CN; ci++) if (this.colSolid(ci)) n++; return n; }
  // A body-frame point to the world.
  toWorld(R: Float64Array, p: number[]) { const x = p[0] - this.c[0], y = p[1] - this.c[1], z = p[2] - this.c[2]; return [0, 3, 6].map((r, i) => this.x[i] + R[r] * x + R[r + 1] * y + R[r + 2] * z); }
  // The slime under a desk point (0 to 1), from the last read-back.
  slime(x: number, y: number) {
    const f = this.feed;
    if (!f || Math.abs(x - f.cx) > f.h || Math.abs(y - f.cy) > f.h) return 0;
    const u = clamp01((x - f.cx + f.h) / (2 * f.h)) * FEED - 0.5, v = clamp01((y - f.cy + f.h) / (2 * f.h)) * FEED - 0.5;
    const i = Math.max(0, Math.min(FEED - 2, Math.floor(u))), j = Math.max(0, Math.min(FEED - 2, Math.floor(v))), a = clamp01(u - i), b = clamp01(v - j), g = f.v;
    return (g[j * FEED + i] * (1 - a) + g[j * FEED + i + 1] * a) * (1 - b) + (g[(j + 1) * FEED + i] * (1 - a) + g[(j + 1) * FEED + i + 1] * a) * b;
  }
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
// D (per column: 0 where a distance starts, else large) becomes each column's distance, in columns, to the nearest start:
// two chamfer passes, forward from the neighbours before, back from those after.
function chamfer(D: Float32Array) {
  for (let p = 0; p < 2; p++) for (let n = 0; n < D.length; n++) {
    const k = p ? D.length - 1 - n : n, i = k % CN, j = (k - i) / CN;
    for (let q = p * 4; q < p * 4 + 4; q++) { const x = i + NX[q], y = j + NY[q]; if (x >= 0 && y >= 0 && x < CN && y < CN) D[k] = Math.min(D[k], D[y * CN + x] + NW[q]); }
  }
  return D;
}

// ---------- the chips ----------
// P: the tunables (desk.ts T): bounce and friction (the box's too), chipCurl its curl, chipEat eating speed.
// world: () => the shared sim (physics.ts) they fall, tumble and are thrown in.
export type Chips = ReturnType<typeof createChips>;
export function createChips(P: ChipTunables, world: () => World) {
  const bodies: Body[] = [];
  let clock = 0;

  function drop(x: number, y: number, R: number, seed: number, { region = 0, born = 0, still = false }: { region?: number; born?: number; still?: boolean } = {}) {
    const r = rng(seed ^ 0x51ed), W = world();
    const S = makeShape(seed, R, CHIP.thick * (R / 31), P.chipCurl, CHIP.fold, CHIP.bend);
    const b = new Body(S, { seed, region, born, hurry: 1 }); b.ate = clock;
    const tilt = (r() - 0.5) * 2 * 0.6, yaw = r() * 6.2832, ax = r() * 6.2832; // tipped about a level axis, then turned
    b.props(W, P, { x: [x, y, CHIP.drop * (R / 31) + S.hb], q: [Math.cos(tilt / 2) * Math.cos(yaw / 2), Math.sin(tilt / 2) * Math.cos(ax), Math.sin(tilt / 2) * Math.sin(ax), Math.cos(tilt / 2) * Math.sin(yaw / 2)], R: null });
    const spin = (0.5 + r()) * CHIP.spin, sa = r() * 6.2832;
    b.w.set([Math.cos(sa) * spin, Math.sin(sa) * spin, 0]);
    b.v.set([0, 0, 0]);
    bodies.push(b);
    if (still) {
      let minZ = Infinity;
      for (let i = 0; i < b.p.n; i++) {
        const lx = b.p.points[i * 3], ly = b.p.points[i * 3 + 1], lz = b.p.points[i * 3 + 2];
        minZ = Math.min(minZ, b.R[6] * lx + b.R[7] * ly + b.R[8] * lz);
      }
      b.v.fill(0); b.w.fill(0); b.x[2] = Math.max(0.5, -minZ); b.p.px.set(b.x); b.p.ax.set(b.x); b.p.sleep = true; b.landed = true;
    }
    return b;
  }

  // ---------- eating ----------
  // Faces within chipBand of the desk are eaten where the slime is; a column that wears down or gives way changes the
  // body's mass, centre and support, so it tips and settles lower. A body that comes apart becomes two (the crumbs are just
  // eaten up). Each body is eaten EAT_HZ times a second, in steps too small to see, so the edge creeps; the bodies take
  // turns, so no frame eats them all. Remaking a body (props, split) is the costly part, so one body a frame is remade, the
  // one waiting longest, and a body at most every 0.05 s.
  function eat(dt: number, canEat: (b: Body) => boolean) {
    const out: Body[] = [], W = world();
    const due = bodies.filter((b) => b.m && canEat(b) && clock - b.ate >= 1 / EAT_HZ).sort((a, b) => a.ate - b.ate).slice(0, Math.ceil(bodies.length * dt * EAT_HZ));
    for (const b of due) {
      const dt = clock - b.ate; b.ate = clock;
      const R = b.R, c = b.c, base = b.x[2] - (R[6] * c[0] + R[7] * c[1] + R[8] * c[2]);
      const rate = P.chipEat * BITE * b.chip.hurry * dt, H = b.S.hf, t = b.S.t, { lo, hi, lo0, hi0 } = b;
      let changed = false;
      for (let ci = 0; ci < CN * CN; ci++) {
        const w = hi[ci] - lo[ci];
        if (w <= 0) continue;
        let dd = 0, under = true; // under: it is eaten from its underside (else from its top, when that is on the desk)
        if (b.crumb[ci]) dd = dt / Math.max(0.05, CHIP.crumbS);
        else {
          if (!b.landed) continue;
          const hz0 = H[ci * 3] + (lo[ci] - 0.5) * t, hz1 = H[ci * 3] + (hi[ci] - 0.5) * t;
          const zc = base + R[6] * b.px[ci] + R[7] * b.py[ci], z0 = zc + R[8] * hz0, z1 = zc + R[8] * hz1;
          const slopeDrop = 0.75 * b.cell * Math.hypot(R[6] + R[8] * H[ci * 3 + 1], R[7] + R[8] * H[ci * 3 + 2]) + 0.12;
          const z = Math.max(0, Math.min(z0, z1) - slopeDrop);
          if (z > P.chipBand) continue;
          under = z0 <= z1;
          const lx = b.px[ci] - c[0], ly = b.py[ci] - c[1], lz = (under ? hz0 : hz1) - c[2];
          const sl = Math.max(b.slime(b.x[0] + R[0] * lx + R[1] * ly + R[2] * lz, b.x[1] + R[3] * lx + R[4] * ly + R[5] * lz), b.chip.hurry > 1 ? 0.6 : 0);
          dd = rate * sl * (1 - 0.5 * clamp01(z / Math.max(P.chipBand, 1e-3))); // the parts lowest down go first
          if (dd > 0) b.stain[ci] = Math.min(1, b.stain[ci] + (dd / BITE) * 2);
        }
        if (dd <= 0) continue;
        if (under) lo[ci] = Math.min(hi[ci], lo[ci] + dd); else hi[ci] = Math.max(lo[ci], hi[ci] - dd);
        const nw = hi[ci] - lo[ci];
        if ((w > SOLID && nw <= SOLID) || nw < hi0[ci] - lo0[ci] - STEP) b.gone = true; // it gives way, or has worn down enough to settle
        changed = true;
      }
      if (changed) {
        b.dirty = true;
        if (b.feed?.abs) {
          const mk = Math.min(1, dt * 6);
          for (let k = 0; k < 3; k++) b.stainAbs[k] += (b.feed.abs[k] - b.stainAbs[k]) * mk;
          b.stained = Math.min(1, b.stained + mk);
        }
      }
    }
    let cut: Body | null = null;
    for (const b of bodies) if (b.gone && !b.frozen && clock - b.cutT >= 0.05 && !(cut && cut.cutT <= b.cutT)) cut = b;
    if (cut) {
      cut.gone = false; cut.cutT = clock;
      split(cut, out);
      cut.props(W, P);
      if (cut.m && cut.solidCols < CHIP.crumbs) { cut.crumb.fill(1); if (zspan(cut)[0] < 6) cut.freeze(W); } // the last bit is just eaten up where it lies
    }
    bodies.push(...out);
    for (const b of new Set([...due, ...(cut ? [cut] : [])])) if (!b.hi.some((v, ci) => v - b.lo[ci] > 0.004)) remove(b);
  }
  function split(b: Body, out: Body[]) {
    const comp = new Int16Array(CN * CN).fill(-1), sizes: number[] = [];
    for (let s = 0; s < CN * CN; s++) {
      if (comp[s] >= 0 || !b.colSolid(s) || b.crumb[s]) continue;
      const id = sizes.length, st = [s]; comp[s] = id; let n = 0;
      while (st.length) {
        const c = st.pop()!; n++;
        const i = c % CN, j = (c / CN) | 0;
        for (const [a, bb] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) {
          if (a < 0 || bb < 0 || a >= CN || bb >= CN) continue;
          const nc = bb * CN + a;
          if (comp[nc] < 0 && b.colSolid(nc) && !b.crumb[nc]) { comp[nc] = id; st.push(nc); }
        }
      }
      sizes.push(n);
    }
    if (sizes.length < 2) return;
    const keep = sizes.indexOf(Math.max(...sizes));
    for (let id = 0; id < sizes.length; id++) {
      if (id === keep) continue;
      const big = sizes[id] >= CHIP.crumbs && bodies.length + out.length < NCH;
      let nb: Body | null = null;
      if (big) { // a piece of its own: the same shape and pose, only its own columns
        nb = Object.create(Body.prototype) as Body;
        Object.assign(nb, { ...b, id: nextId++, p: null, lo: new Float32Array(CN * CN), hi: new Float32Array(CN * CN), lo0: new Float32Array(CN * CN), hi0: new Float32Array(CN * CN), crumb: new Uint8Array(CN * CN), rad: new Float32Array(CN * CN), stain: b.stain.slice(), stainAbs: [...b.stainAbs] as [number, number, number], c: [...b.c] });
      }
      for (let ci = 0; ci < CN * CN; ci++) {
        if (comp[ci] !== id) continue;
        if (!big) { b.crumb[ci] = 1; continue; }
        nb!.lo[ci] = b.lo[ci]; nb!.hi[ci] = b.hi[ci]; b.lo[ci] = b.hi[ci] = 0;
      }
      // what is not part of any piece (columns worn to under SOLID) stays with the body it was in
      if (nb) { nb.props(world(), P, b.p); if (nb.p) out.push(nb); }
    }
    if (out.length) b.id = nextId++; // a new id draws it afresh in the frame its pieces first show, so no piece shows twice
  }
  function remove(b: Body) { world().remove(b.p); const idx = bodies.indexOf(b); if (idx >= 0) bodies.splice(idx, 1); }

  // Cracks a chip along a jagged starch fracture line through local (lx, ly), splitting it into 3D fragments via split().
  function fracture(b: Body, lx = 0, ly = 0) {
    if (b.frozen || b.solidCols < CHIP.crumbs * 2 || bodies.length >= NCH) return false;
    let sw = 0, mx = 0, my = 0;
    for (let ci = 0; ci < CN * CN; ci++) if (b.colSolid(ci)) { const w = b.hi[ci] - b.lo[ci]; sw += w; mx += w * b.px[ci]; my += w * b.py[ci]; }
    if (sw <= 0) return false;
    mx /= sw; my /= sw;
    const R = b.S.R, ax = mx + Math.max(-0.35 * R, Math.min(0.35 * R, lx - mx)), ay = my + Math.max(-0.35 * R, Math.min(0.35 * R, ly - my));
    const gen = (b.fractures || 0) + 1, r = rng(b.S.seed ^ (gen * 0x9e37));
    const ang = Math.hypot(lx - mx, ly - my) > 3 ? Math.atan2(ly - my, lx - mx) + Math.PI / 2 + (r() - 0.5) * 0.7 : r() * Math.PI;
    const nx = Math.cos(ang), ny = Math.sin(ang), ph1 = r() * 6.28, ph2 = r() * 6.28;
    const prevLo = b.lo.slice(), prevHi = b.hi.slice(), prevCrumb = b.crumb.slice();
    for (let ci = 0; ci < CN * CN; ci++) {
      if (!b.colSolid(ci)) continue;
      const dx = b.px[ci] - ax, dy = b.py[ci] - ay, s = -dx * ny + dy * nx;
      const d = dx * nx + dy * ny + 0.11 * R * Math.sin((3.1 * s) / R + ph1) + 0.045 * R * Math.sin((7.7 * s) / R + ph2);
      if (Math.abs(d) < 0.9 * b.cell) b.lo[ci] = b.hi[ci] = 0;
    }
    const out: Body[] = [], W = world();
    split(b, out);
    if (!out.length) {
      b.lo.set(prevLo); b.hi.set(prevHi); b.crumb.set(prevCrumb);
      return false;
    }
    b.fractures = gen;
    for (const child of out) { child.fractures = gen; child.cutT = clock; }
    b.props(W, P);
    bodies.push(...out);
    const wnx = b.R[0] * nx + b.R[1] * ny, wny = b.R[3] * nx + b.R[4] * ny;
    for (const p of [b, ...out]) if (!p.frozen) {
      const side = (p.c[0] - ax) * nx + (p.c[1] - ay) * ny >= 0 ? 1 : -1;
      p.v[0] += wnx * side * 55; p.v[1] += wny * side * 55; p.v[2] = Math.max(p.v[2], 75);
      p.w[0] += (r() - 0.5) * 4; p.w[1] += (r() - 0.5) * 4;
      W.wake(p.p);
    }
    return true;
  }

  // After the sim has advanced: mark desk/card landing, fracture on hard collisions, and eat faces near wet paper.
  function step(dt: number, canEat: (b: Body) => boolean) {
    for (const b of [...bodies]) {
      if (b.frozen || !bodies.includes(b)) continue;
      if (!b.landed && !b.sleep && b.p.touch && zspan(b)[0] < 8) { b.landed = true; b.landT = clock; }
      if (!b.p.grab && b.landed && clock - b.landT > 0.25 && b.p.hitJ > 220 && b.solidCols >= CHIP.crumbs * 2.2 && clock - b.cutT >= 0.28) {
        const R = b.R, dx = b.p.hitAt[0] - b.x[0], dy = b.p.hitAt[1] - b.x[1], dz = b.p.hitAt[2] - b.x[2];
        if (fracture(b, R[0] * dx + R[3] * dy + R[6] * dz + b.c[0], R[1] * dx + R[4] * dy + R[7] * dz + b.c[1])) b.cutT = clock;
      }
    }
    clock += dt;
    for (const b of bodies) if (!canEat(b)) b.ate = clock;
    eat(dt, canEat);
  }

  // ---------- what the GPU draws ----------
  // The eaten field (r: how much of the column's thickness is left, g: slime stain, b: how far past what is left, in DIST
  // columns), r dilated one column past the rim so the analytic outline, not the columns, decides the edge. b makes the
  // eaten edge a true distance, so the soft shadow fades away from it instead of veiling the eaten part.
  function maskBytes(b: Body, out: Uint8Array<ArrayBuffer>) {
    const N = CN * CN, m = new Float32Array(N), D = new Float32Array(N), midArr = new Float32Array(N).fill(-1), S = b.S;
    for (let ci = 0; ci < N; ci++) {
      m[ci] = b.hi[ci] - b.lo[ci];
      D[ci] = m[ci] > SOLID && S.inside[ci] ? 0 : 1e9;
      if (S.inside[ci] && m[ci] > 1e-4) midArr[ci] = (b.lo[ci] + b.hi[ci]) * 0.5;
    }
    chamfer(D);
    const each8 = (ci: number, fn: (nci: number) => void) => {
      const i = ci % CN, j = (ci - i) / CN;
      for (let q = 0; q < 8; q++) { const x = i + NX[q], y = j + NY[q]; if (x >= 0 && y >= 0 && x < CN && y < CN) fn(y * CN + x); }
    };
    for (let pass = 0; pass < 3; pass++) {
      const prev = midArr.slice();
      for (let ci = 0; ci < N; ci++) if (prev[ci] < 0) {
        let sum = 0, cnt = 0;
        each8(ci, (nci) => { if (prev[nci] >= 0) { sum += prev[nci]; cnt++; } });
        if (cnt) midArr[ci] = sum / cnt;
      }
    }
    for (let ci = 0; ci < N; ci++) {
      let v = S.inside[ci] ? m[ci] : 0, mid = midArr[ci] >= 0 ? midArr[ci] : 0.5;
      if (!S.inside[ci]) each8(ci, (nci) => { if (S.inside[nci] && m[nci] > v) { v = m[nci]; mid = midArr[nci] >= 0 ? midArr[nci] : 0.5; } });
      out.set([Math.round(clamp01(v) * 255), Math.round(b.stain[ci] * 255), Math.round(clamp01((D[ci] - 1) / DIST) * 255), Math.round(clamp01(mid) * 255)], ci * 4);
    }
    return out;
  }
  function zspan(b: Body) {
    const R = b.R;
    let z0 = Infinity, z1 = -Infinity;
    if (!b.frozen && b.p) {
      const P = b.p.points, x2 = b.x[2];
      for (let i = 0; i < b.p.n; i++) { const z = x2 + R[6] * P[i * 3] + R[7] * P[i * 3 + 1] + R[8] * P[i * 3 + 2]; z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    } else {
      const [lo, hi] = b.box;
      for (const X of [lo[0], hi[0]]) for (const Y of [lo[1], hi[1]]) for (const Z of [lo[2], hi[2]]) { const z = b.toWorld(R, [X, Y, Z])[2]; z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    }
    return [Math.max(0, z0), Math.max(z0 + 0.5, z1)];
  }
  function pose(b: Body, pos: Float64Array, rot: Float64Array) {
    if (b.frozen) { pos.set(b.x); rot.set(b.R); } else world().pose(b.p, pos, rot);
  }
  return { bodies, drop, step, remove, maskBytes, zspan, pose, clear: () => { while (bodies.length) remove(bodies[0]); } };
}
