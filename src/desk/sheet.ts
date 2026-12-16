// The turning page as a deforming physical sheet: one 1D elastica/roll profile swept across the fold and cut to the page,
// shared directly by rigid-body contact (world.surface in physics.ts) and 3D page rendering.
import type { Surface } from './physics.ts';
import { paperChain, stepChain, type Chain } from './note.ts';

export const NODES = 48;
const EPS = 1 / 2000, SKIN = 2.8; // s: finite-difference step; CSS px: chord + half-stock clearance
const PAPER = { h: 1 / 480, drag: 0.03, bend: 80 };

export interface SheetOptions {
  state: (t: number, out: Float64Array) => void;
  rollR: (d: number) => number;
  sim?: () => boolean;
  gravity?: () => number;
  lift?: () => number;
}
export interface Sheet extends Surface {
  still: boolean;
  X: Float64Array; Z: Float64Array; M: Float64Array; TH: Float64Array;
  dx: number; dy: number;
  reach: number;
  low: number;
  R: number;
  page(x: number, w: number, h: number, k: number): void;
  at(out: Float64Array, vel?: boolean, z?: number): void;
}

export function createSheet({ state, rollR, sim: useSim = () => false, gravity = () => 0, lift = () => 0.15 }: SheetOptions): Sheet {
  const N = NODES, X = new Float64Array(N), Z = new Float64Array(N), M = new Float64Array(N), TH = new Float64Array(N);
  const BX = new Float64Array(N), BZ = new Float64Array(N);
  const segMinX = new Float64Array(N), segMaxX = new Float64Array(N), segMinZ = new Float64Array(N), segMaxZ = new Float64Array(N);
  const segFlat = new Uint8Array(N);
  const A = new Float64Array(3), B = new Float64Array(3), q = new Float64Array(3), was = new Float64Array(2 * N);
  let ox = 0, W = 0, H = 0, S = 1, bdx = -1, bdy = 0, ch: Chain | null = null, simT = -1, simD0 = NaN, lastSimDt = 0;
  const from = new Float64Array(2);
  const sh = { top: 0, speed: 0, still: true, X, Z, M, TH, dx: -1, dy: 0, reach: -1, low: 1e6, R: 0 } as unknown as Sheet;
  sh.page = (x, w, h) => { ox = x; W = w; H = h; };
  const span = (a: number) => W * Math.cos(a) + H * Math.sin(a);
  const progress = (d: number, d0: number, S: number) => Math.min(1, Math.max(0, (d - d0) / Math.max(S - d0, 1)));
  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

  const placeRoll = (d: number, m: number) => {
    const R = d > 0 ? rollR(d) : 0, s = d - m;
    if (s <= 0 || R <= 0) { q[0] = m; q[1] = 0; q[2] = 0; }
    else if (s <= Math.PI * R) { q[0] = d - R * Math.sin(s / R); q[1] = R * (1 - Math.cos(s / R)); q[2] = s / R; }
    else { q[0] = d + s - Math.PI * R; q[1] = 2 * R; q[2] = Math.PI; }
  };

  const rollMaterials = (d: number) => {
    const R = d > 0 ? rollR(d) : 0, lo = Math.min(Math.max(0, d - Math.PI * R), S), hi = Math.min(Math.max(d, 0), S);
    M[0] = 0; M[N - 1] = S;
    for (let j = 1; j < N - 1; j++) M[j] = lo + ((j - 1) / (N - 3)) * (hi - lo);
  };

  const stepSim = (t: number, d: number, d0: number) => {
    const n = N - 1;
    if (!ch || t < simT - 1e-9 || d0 !== simD0) {
      ch = paperChain(n, S, 0); simT = t; simD0 = d0; lastSimDt = 0;
      for (let i = 0; i <= n; i++) { placeRoll(d0, S - i * ch.l); ch.x[2 * i] = S - q[0]; ch.x[2 * i + 1] = q[1]; }
      ch.p.set(ch.x); was.set(ch.x); from[0] = ch.x[2 * n]; from[1] = ch.x[2 * n + 1]; ch.hand = new Float64Array(from);
    }
    const dt = Math.min(t - simT, 0.1), p = progress(d, d0, S), hand = ch.hand!;
    hand[0] = (from[0] - S) / 2 + ((from[0] + S) / 2) * Math.cos(Math.PI * p);
    hand[1] = from[1] * (1 - p) + lift() * S * Math.sin(Math.PI * p);
    if (dt > 1e-7) {
      was.set(ch.x);
      stepChain(ch, dt, { g: gravity(), drag: PAPER.drag, bend: PAPER.bend, lift: 0, h: PAPER.h });
      simT = t; lastSimDt = dt;
    }
    const vDt = lastSimDt;
    for (let j = 0; j < N; j++) {
      const i = n - j;
      X[j] = S - ch.x[2 * i]; Z[j] = ch.x[2 * i + 1]; M[j] = (j / n) * S;
      BX[j] = X[j] - (vDt > 0 ? ((ch.x[2 * i] - was[2 * i]) / vDt) * EPS : 0);
      BZ[j] = Z[j] + (vDt > 0 ? ((ch.x[2 * i + 1] - was[2 * i + 1]) / vDt) * EPS : 0);
    }
    for (let j = 0; j < N; j++) {
      const a0 = Math.max(j - 1, 0), a1 = Math.min(j + 1, N - 1);
      let th = Math.atan2(Z[a0] - Z[a1], X[a1] - X[a0]);
      if (j) th += 2 * Math.PI * Math.round((TH[j - 1] - th) / (2 * Math.PI));
      TH[j] = th;
    }
  };

  sh.prepare = (t) => {
    state(t, A); state(t + EPS, B);
    const d = A[0], a = A[1], d0 = A[2];
    S = span(a); sh.dx = -Math.cos(a); sh.dy = -Math.sin(a); bdx = -Math.cos(B[1]); bdy = -Math.sin(B[1]);
    sh.R = d > 0 ? rollR(d) : 0;
    if (d <= 0) {
      for (let j = 0; j < N; j++) { M[j] = X[j] = BX[j] = (j / (N - 1)) * S; Z[j] = BZ[j] = TH[j] = 0; }
      ch = null;
    } else if (useSim()) stepSim(t, d, d0);
    else {
      ch = null;
      rollMaterials(d);
      for (let j = 0; j < N; j++) {
        placeRoll(B[0], M[j]); BX[j] = q[0]; BZ[j] = q[1];
        placeRoll(d, M[j]); X[j] = q[0]; Z[j] = q[1]; TH[j] = q[2];
      }
    }
    let top = 0, sp = 0, reach = -1, low = 1e6;
    for (let j = 0; j < N; j++) {
      const v = Math.hypot(BX[j] - X[j], BZ[j] - Z[j]) / EPS;
      top = Math.max(top, Z[j]); sp = Math.max(sp, v);
      if (Z[j] > 0.15 || Math.abs(X[j] - M[j]) > 0.6) { reach = Math.max(reach, X[j]); low = Math.min(low, X[j]); }
    }
    for (let j = 0; j < N - 1; j++) {
      const x0 = X[j], x1 = X[j + 1], z0 = Z[j], z1 = Z[j + 1];
      segFlat[j] = z0 < 0.05 && z1 < 0.05 && Math.abs(x0 - M[j]) < 0.05 && Math.abs(x1 - M[j + 1]) < 0.05 ? 1 : 0;
      segMinX[j] = x0 < x1 ? x0 : x1; segMaxX[j] = x0 > x1 ? x0 : x1;
      segMinZ[j] = z0 < z1 ? z0 : z1; segMaxZ[j] = z0 > z1 ? z0 : z1;
    }
    sh.top = top + 1; sh.reach = reach; sh.low = low;
    sh.speed = sp + (Math.abs(B[1] - a) / EPS) * (W + H);
    sh.still = sh.speed < 1;
  };

  const sampleM = (arr: Float64Array, m: number) => {
    let j = 0;
    while (j < N - 2 && M[j + 1] < m) j++;
    const dm = M[j + 1] - M[j], f = dm > 1e-9 ? Math.min(1, Math.max(0, (m - M[j]) / dm)) : 0;
    return arr[j] + (arr[j + 1] - arr[j]) * f;
  };

  // True 2D swept-shell contact against both the flat desk (z = 0) and every lifted segment of the deforming page mesh.
  // io[0..2] = (wx, wy, wz) in; out: io[0] = signed gap (< 0 penetrating), io[1..3] = outward unit normal, io[4..6] = mesh velocity.
  sh.hit = (io, vel, reach) => {
    const wx = io[0], wy = io[1], wz = io[2];
    let bestGap = wz, bnx = 0, bny = 0, bnz = 1, bestM = -1, yN = 0;
    const dx = sh.dx, dy = sh.dy;
    if (sh.top > 1) {
      const x = wx - ox - W, y = wy - H, Xp = x * dx + y * dy;
      yN = y * dx - x * dy;
      const pad = reach + 8;
      if (Xp >= sh.low - pad && Xp <= sh.reach + pad) {
        const s = -dy, c = -dx;
        const m0 = Math.max((yN * s) / c, (-yN * c) / s), m1 = Math.min((W + yN * s) / c, (H - yN * c) / s);
        if (m0 <= m1) {
          for (let j = 0; j < N - 1; j++) {
            if (segFlat[j] || Xp < segMinX[j] - pad || Xp > segMaxX[j] + pad || wz < segMinZ[j] - pad || wz > segMaxZ[j] + pad) continue;
            const ma = M[j], mb = M[j + 1];
            if (mb < m0 || ma > m1) continue;
            const dm = mb - ma;
            const f0 = ma < m0 && dm > 1e-9 ? (m0 - ma) / dm : 0;
            const f1 = mb > m1 && dm > 1e-9 ? (m1 - ma) / dm : 1;
            const x0 = lerp(X[j], X[j + 1], f0), z0 = lerp(Z[j], Z[j + 1], f0), mc0 = lerp(ma, mb, f0);
            const x1 = lerp(X[j], X[j + 1], f1), z1 = lerp(Z[j], Z[j + 1], f1), mc1 = lerp(ma, mb, f1);
            if ((f0 > 0 || f1 < 1) && (Xp < Math.min(x0, x1) - pad || Xp > Math.max(x0, x1) + pad || wz < Math.min(z0, z1) - pad || wz > Math.max(z0, z1) + pad)) continue;
            const sx = x1 - x0, sz = z1 - z0, l2 = sx * sx + sz * sz;
            if (l2 < 1e-9) continue;
            const len = Math.sqrt(l2), rawF = ((Xp - x0) * sx + (wz - z0) * sz) / l2;
            const f = Math.min(1, Math.max(0, rawF));
            const cx = x0 + sx * f, cz = z0 + sz * f, du = Xp - cx, dz = wz - cz;
            const tOver = rawF < 0 ? -rawF * len : rawF > 1 ? (rawF - 1) * len : 0;
            if (tOver > reach + 3) continue;
            const fnu = -sz / len, fnz = sx / len, sFront = du * fnu + dz * fnz, skin = cz > 0.25 ? SKIN : 0;
            const backCap = Math.max(40, sh.R);
            let gap = Infinity, nu = fnu, nz = fnz;
            if (fnz >= -0.15) {
              if (sFront >= 0) gap = Math.hypot(du, dz) - skin;
              else if (tOver <= 8 && sFront >= -reach - backCap) gap = sFront - skin;
            } else {
              // Overhanging/inverted flap: points above the inverted flap (sBack > 2) only ever meet its upper back face (+Z),
              // never falling through into downward ink-face penetration; points on or inside the pocket meet the ink face.
              const sBack = -sFront;
              if (sBack > 2) {
                if (tOver <= 8 && sBack <= reach + 2) { gap = Math.hypot(du, dz); nu = -fnu; nz = -fnz; }
              } else if (cz > 2 && tOver <= 8 && sFront >= -reach - backCap && sFront <= reach) {
                gap = (sFront >= 0 ? Math.hypot(du, dz) : sFront) - skin;
              } else if (ma <= m0 + 1e-3 && f === 0 && du >= -reach - 8 && Math.abs(dz) < 14) {
                gap = du - skin; nu = 1; nz = 0;
              }
            }
            if (gap < bestGap) {
              bestGap = gap; bnx = nu * dx; bny = nu * dy; bnz = nz;
              bestM = lerp(mc0, mc1, f);
            }
          }
        }
      }
    }
    io[0] = bestGap; io[1] = bnx; io[2] = bny; io[3] = bnz;
    if (!vel) return;
    if (bestM < 0) { io[4] = 0; io[5] = 0; io[6] = 0; return; }
    const Xa = sampleM(X, bestM), Za = sampleM(Z, bestM);
    const xa = Xa * dx - yN * dy, ya = Xa * dy + yN * dx;
    const fvx = bestM * dx - yN * dy, fvy = bestM * dy + yN * dx;
    const mb = fvx * bdx + fvy * bdy, yb = fvy * bdx - fvx * bdy;
    const Xb = sampleM(BX, mb), Zb = sampleM(BZ, mb);
    io[4] = (Xb * bdx - yb * bdy - xa) / EPS;
    io[5] = (Xb * bdy + yb * bdx - ya) / EPS;
    io[6] = (Zb - Za) / EPS;
  };

  // Visual top-surface height at (out[0], out[1]) for debug contour visualization (colliders.ts) and low-clearance queries.
  sh.at = (out, _vel, zq = Infinity) => {
    const x = out[0] - ox - W, y = out[1] - H, dx = sh.dx, dy = sh.dy, Xp = x * dx + y * dy, yN = y * dx - x * dy;
    out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
    if (sh.top <= 1 || Xp > sh.reach) return;
    const s = -dy, c = -dx, m0 = Math.max((yN * s) / c, (-yN * c) / s), m1 = Math.min((W + yN * s) / c, (H - yN * c) / s);
    if (m0 > m1) return;
    let bk = -Infinity, bz = 0;
    for (let j = 0; j + 1 < N; j++) {
      const x0 = X[j], x1 = X[j + 1];
      if ((Xp < x0 && Xp < x1) || (Xp > x0 && Xp > x1)) continue;
      const f = x1 === x0 ? 0.5 : (Xp - x0) / (x1 - x0), m = lerp(M[j], M[j + 1], f);
      if (m < m0 || m > m1) continue;
      const z = lerp(Z[j], Z[j + 1], f), key = z - 1e-4 * m;
      if (z <= zq && key > bk) { bk = key; bz = z; }
    }
    out[0] = bz;
  };

  sh.moving = (x, y, r) => !sh.still && (x - ox - W) * sh.dx + (y - H) * sh.dy - r < Math.max(sh.reach, 0) + 2 && x + r > ox && x - r < ox + W && y + r > 0 && y - r < H;
  return sh;
}
