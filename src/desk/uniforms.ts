import { currentDesk } from './state.ts';
import { STUDIO_FLOATS } from './studio.ts';
import { EYE_F } from './camera.ts';
import { MAX, lin, clamp, lerp, hexRGB, smooth, NAME_INK, PAGE_NAMES, CORNER, LAND } from './tunables.ts';
import type { Card } from './layout.ts';
import type { Gpu, Sim } from './gpu.ts';
import { NCH } from './chips.ts';
import { NS } from './note.ts';
import { NODES } from './sheet.ts';

export const SHADOW_SOFT = 1.1;
export const NS_PAGE = NODES + 2; // 48 sheet nodes + 2 exact off-axis page corners = 50 exact strip stations
export const MAX_BOXQ = 16;
export type BoxQuadVisitor = (
  kind: number, cx: number, cy: number, cz: number,
  ux: number, uy: number, uz: number, vx: number, vy: number, vz: number,
  zMin: number, fade: number, uv: number[], sc: number,
) => void;

export function mountUniforms() {
const desk = currentDesk();
const { absorbance, hinged, T, STRIP, noteProfile, noteMesh, eaten,
  capped, STYLE, cam, sources, boxDims, eyeOf, coverRect, cursor,
  turn, DOOR } = desk;

const G_HEAD = 22, VU_OFF = (G_HEAD + MAX / 4) * 4, CARD0 = G_HEAD + MAX / 4 + 1, CARD_VEC4 = 14;
const CHIP_OFF = (CARD0 + MAX * CARD_VEC4) * 4, CHIP_VEC4 = 1 + NCH * 2;
// Float offset of a card's block, and the slots read back outside the writer (frame's draw counts, the fade probe, the test).
const cardAt = (id: number) => (CARD0 + id * CARD_VEC4) * 4;
const CARD_AT = { hd: 10, media: 16, cx: 43, cy: 47, cz: 51 } as const;
const SHEET_OFF = CHIP_OFF + CHIP_VEC4 * 4, SHEET_F = (2 + NS_PAGE) * 4;
const BOXQ_OFF = SHEET_OFF + SHEET_F, BOXQ_F = MAX_BOXQ * 16;
const NOTE_OFF = BOXQ_OFF + BOXQ_F, NOTE_F = (1 + NS + 1) * 4;
const PSTY_OFF = NOTE_OFF + NOTE_F, PSTY_F = 6 * 4;
const G_AT = { fade: 34, boxQuads: 46, drawLen: 47, note: 71, video: VU_OFF, sheet: SHEET_OFF, box: BOXQ_OFF, notePoints: NOTE_OFF + 4, studio: PSTY_OFF + PSTY_F } as const;
const U = new Float32Array(G_AT.studio + STUDIO_FLOATS);

const stM = new Float64Array(NS_PAGE);
function writeSheets() {
  const w = desk.view.w, h = desk.view.phone ? desk.view.docH : desk.view.h, sh = desk.view.phone ? null : desk.syncSheet();
  const lifted = !!sh && sh.reach >= 0, a = lifted ? Math.atan2(-sh!.dy, -sh!.dx) : Math.PI / 4;
  const dx = -Math.cos(a), dy = -Math.sin(a), c = -dx, s = -dy, S = w * c + h * s;
  for (let j = 0; j < NODES; j++) stM[j] = lifted ? sh!.M[j] : (j / (NODES - 1)) * S;
  stM[NODES] = clamp(w * c, 0, S); stM[NODES + 1] = clamp(h * s, 0, S);
  stM.sort();
  for (let j = 1; j < NS_PAGE - 1; j++) if (stM[j] - stM[j - 1] < 0.2 && stM[j + 1] - stM[j] > 0.6) stM[j] = stM[j - 1] + 0.25;
  let i = 0;
  for (let j = 0; j < NS_PAGE; j++) {
    const m = stM[j], so = SHEET_OFF + 8 + j * 4;
    if (!lifted) { U[so] = m; U[so + 1] = 0; U[so + 2] = m; U[so + 3] = 0; continue; }
    while (i < NODES - 2 && sh!.M[i + 1] < m) i++;
    const dm = sh!.M[i + 1] - sh!.M[i], f = dm > 1e-6 ? clamp((m - sh!.M[i]) / dm) : 0;
    U[so] = lerp(sh!.X[i], sh!.X[i + 1], f);
    U[so + 1] = lerp(sh!.Z[i], sh!.Z[i + 1], f);
    U[so + 2] = m;
    U[so + 3] = lerp(sh!.TH[i], sh!.TH[i + 1], f);
  }
  U[SHEET_OFF] = dx; U[SHEET_OFF + 1] = dy; U[SHEET_OFF + 2] = lifted ? 1 : 0; U[SHEET_OFF + 3] = lifted ? sh!.reach : -1;
  U[SHEET_OFF + 4] = lifted ? sh!.R : 0; U[SHEET_OFF + 5] = lifted && sh!.low < 1e5 ? sh!.low : 1e6; U[SHEET_OFF + 6] = 0; U[SHEET_OFF + 7] = S;
}

const absCache = new Map<string, number[]>();
const bgLinCache = new Map<string, number[]>();
const mildCache = new Map<string, number[]>();
const cachedAbs = (hex: string) => {
  let v = absCache.get(hex);
  if (!v) { v = absorbance(hexRGB(hex)); absCache.set(hex, v); }
  return v;
};
const cachedBgLin = (hex: string) => {
  let v = bgLinCache.get(hex);
  if (!v) { v = hexRGB(hex).map(lin); bgLinCache.set(hex, v); }
  return v;
};

const oklab = (rgb: number[]) => {
  const [r, g, b] = rgb.map(lin);
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
    0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOklab = ([L, A, B]: number[]) => {
  const [l, m, s] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((x) => x ** 3);
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => 255 * clamp(c) ** (1 / 2.2));
};
function mildInk(hex: string, baseHex: string, mix = 1) {
  const key = `${hex}|${baseHex}|${mix}`;
  let res = mildCache.get(key);
  if (res) return res;
  const [L, a0, b0] = oklab(hexRGB(baseHex)), c = oklab(hexRGB(hex)), C = Math.hypot(a0, b0), cC = Math.hypot(c[1], c[2]);
  res = cC < 0.02
    ? absorbance(fromOklab([L * (1 - 0.1 * mix), a0 * (1 - mix), b0 * (1 - mix)]))
    : absorbance(fromOklab([L, a0 + mix * (C * Math.cos(Math.atan2(c[2], c[1])) - a0), b0 + mix * (C * Math.sin(Math.atan2(c[2], c[1])) - b0)]));
  mildCache.set(key, res);
  return res;
}
function writeInkOn(out: Float32Array, off: number, emit: number, hex: string, tint: number, base: string | null, hueMix = 1) {
  const full = cachedAbs(hex);
  if (!base) { out[off] = full[0]; out[off + 1] = full[1]; out[off + 2] = full[2]; out[off + 3] = emit; return; }
  const w = Math.max(emit, tint);
  if (w <= 1e-4) {
    const m = mildInk(hex, base, Math.max(hueMix, 0.65));
    out[off] = m[0]; out[off + 1] = m[1]; out[off + 2] = m[2]; out[off + 3] = 0;
    return;
  }
  const mild = mildInk(hex, base, hueMix), u = emit / w;
  out[off] = mild[0] + (full[0] - mild[0]) * u;
  out[off + 1] = mild[1] + (full[1] - mild[1]) * u;
  out[off + 2] = mild[2] + (full[2] - mild[2]) * u;
  out[off + 3] = w;
}

const BPOS = new Float64Array(3), BROT = new Float64Array(9), DPOS = new Float64Array(3), DROT = new Float64Array(9);
const ZERO4 = [0, 0, 0, 0] as const;
const flyLanding = (x: Card) => !!(x.fly?.out && x.fly.launched);
const simCardPrev = new WeakMap<Sim, Map<number, [number, number, number, number, number, number]>>();

function cardUniform(s: Card, sm: Sim, stepping: boolean, hold: boolean, dpr: number, o: number, originX: number, simPage: number, rankBias: number, tint: number, base: string | null, hueMix: number) {
  const sc = 1 - 0.014 * (s.squash || 0), hz = hinged(s), mesh = noteMesh(s), isBox = s.more;
  const bd = isBox && !desk.view.phone ? boxDims(s) : null;
  const fz = desk.view.phone && !hz && (s.flip > 0 && s.flip < 1 || s.face > 0 && s.face < 1)
    ? Math.max(0.35 * T.lift, s.w * 0.5 + 14) * Math.sin(Math.PI * clamp(s.flip || s.face)) : 0;
  let sx = s.x, sy = s.y, th = (s.rot * Math.PI) / 180, z = Math.max(s.lift * T.lift, fz);
  let ux = Math.cos(th) * sc, uy = Math.sin(th) * sc, uz = 0;
  let vx = -uy, vy = ux, vz = 0;
  if (s.face > 0 && !mesh && !isBox) {
    const fa = Math.PI * s.face, fc = Math.cos(fa), fe = Math.sign(fc || 1) * Math.max(Math.abs(fc), 0.02);
    const phi = Math.atan2(Math.sqrt(1 - fe * fe) * (Math.sin(fa) < 0 ? -1 : 1), fe);
    const cp = Math.cos(phi), sp = Math.sin(phi);
    if (hz) {
      const ax = ux / sc, ay = uy / sc;
      const dt = ax * vx + ay * vy, crz = ax * vy - ay * vx;
      vx = vx * cp + ax * dt * (1 - cp);
      vy = vy * cp + ay * dt * (1 - cp);
      vz = crz * sp;
    } else {
      const ax = vx / sc, ay = vy / sc;
      const dt = ax * ux + ay * uy, crz = ax * uy - ay * ux;
      ux = ux * cp + ax * dt * (1 - cp);
      uy = uy * cp + ay * dt * (1 - cp);
      uz = crz * sp;
    }
  }
  const hdCss = bd ? bd.D / 2 : Math.max(0.4, T.cardThick * desk.view.k);
  let czPhys = hdCss + z, cz = czPhys + rankBias, fade = s.tossed ? s.fade || 0 : 0, boxPeek = -1;

  if (s.deck) {
    const d = s.deck; desk.bodyPose(d, DPOS, DROT);
    const { W: bW, D: bD } = boxDims(d), idx = Math.max(0, d.pile.indexOf(s)), n = Math.max(1, d.pile.length);
    const ur = s.w > s.h ? Math.PI / 2 : 0, cu = Math.cos(ur), su = Math.sin(ur), pw = Math.min(s.w, s.h);
    const openAmt = 1 - (d.lidT || 0);
    const peek = (3.5 + idx * 3.2 + (d.peekT || 0) * 11) * desk.view.k * openAmt;
    boxPeek = peek;
    const lx = -bW / 2 + pw / 2 - peek + 1.5 * desk.view.k * (d.lidT || 0);
    const lz = -bD / 2 + desk.pileZ3(d, idx, n);
    const dOx = d.tossed ? d.region * desk.view.w : originX, bx = DPOS[0] - dOx, by = DPOS[1], bz = Math.min(DPOS[2], 1200);
    sx = bx + DROT[0] * lx + DROT[2] * lz + originX; sy = by + DROT[3] * lx + DROT[5] * lz;
    czPhys = cz = bz + DROT[6] * lx + DROT[8] * lz;
    ux = (DROT[0] * cu + DROT[1] * su) * sc; uy = (DROT[3] * cu + DROT[4] * su) * sc; uz = (DROT[6] * cu + DROT[7] * su) * sc;
    vx = (DROT[0] * -su + DROT[1] * cu) * sc; vy = (DROT[3] * -su + DROT[4] * cu) * sc; vz = (DROT[6] * -su + DROT[7] * cu) * sc;
    th = Math.atan2(uy, ux); z = Math.max(0, czPhys - hdCss);
    fade = d.tossed ? Math.max(d.fade || 0, 0.35) : 1;
  } else if (!s.lid && desk.bodyPose(s, BPOS, BROT)) {
    const cOx = s.tossed && !desk.view.phone ? s.region * desk.view.w : originX;
    sx = BPOS[0] - cOx + originX; sy = BPOS[1];
    czPhys = Math.min(BPOS[2], 1200);
    cz = czPhys + (!isBox && czPhys < 4 * desk.view.k ? rankBias : 0);
    z = Math.max(0, czPhys - hdCss);
    ux = BROT[0] * sc; uy = BROT[3] * sc; uz = BROT[6] * sc;
    vx = BROT[1] * sc; vy = BROT[4] * sc; vz = BROT[7] * sc;
    th = Math.atan2(-BROT[1], BROT[4]);
  }

  // The study props one print up around its bottom edge, leaving the physics pose intact.
  if (desk.studio?.lift && s.key === 'slime' && !s.deck && !s.fly && !s.wait) {
    const angle = 0.54, k = Math.cos(angle), rise = Math.sin(angle);
    sx += vx * (1 - k) * s.h / 2; sy += vy * (1 - k) * s.h / 2;
    vx *= k; vy *= k; vz = -rise * sc;
    const dz = rise * s.h / 2;
    cz += dz; czPhys += dz; z += dz;
  }
  const invSc2 = 1 / (sc * sc);
  const rx = (uy * vz - uz * vy) * invSc2, ry = (uz * vx - ux * vz) * invSc2, rz = (ux * vy - uy * vx) * invSc2;
  const invNl = 1 / (Math.hypot(rx, ry, rz) || 1);
  const nx = rx * invNl, ny = ry * invNl, nz = rz * invNl;
  const cxCss = sx - originX, cyCss = sy, hwCss = bd ? bd.W / 2 : s.w / 2, hhCss = bd ? bd.H / 2 : s.h / 2;
  const zMin = czPhys - (hwCss * Math.abs(uz) + hhCss * Math.abs(vz) + hdCss * Math.abs(nz));
  const hw = hwCss * dpr, hh = hhCss * dpr, eat = eaten(s), swarm = Math.min(1, 4 * eat);
  const yh = STRIP * (s.k || 1) - s.h / 2, lo = mesh ? Math.min(yh + s.ch!.x[2 * s.ch!.n] * (s.k || 1), -s.h / 2) : -s.h / 2;
  const fv = mesh && s.flip > 0.5 ? (lo + yh) / 2 : 0, hhFlat = mesh && s.flip > 0.5 ? ((yh - lo) / 2) * dpr : hh;
  const cTh = Math.cos(th), sTh = Math.sin(th);
  const flatX = (cxCss - sTh * fv) * dpr, flatY = (cyCss + cTh * fv) * dpr;
  const open = isBox ? 0 : hz ? s.face : s.deck || s.fly ? 0 : clamp(-nz, 0, 1);
  const onSimPage = !s.lid && !s.deck && (!s.fly || flyLanding(s)) && !s.gone && !s.tossed && (s.wait || 0) <= 0 && (desk.view.phone ? !isBox : s.region === simPage);
  const moving = !!(s.motion.k === 'drag' || s.fly || s.flipActive || s.motion.k === 'fall' || s.dropping || (s.ch && !s.ch.rest) || Math.abs(s.squashV || 0) > 0.05 || (s.body && !s.body.sleep && !s.hoverOn));
  const backUV = (s.fly?.out || (s.deck && !s.fly?.open) || (!s.deck && !s.fly && !s.flip && !s.flipActive && s.face > 0 && !s.flipTo)) && s.puv ? s.puv : s.buv || s.uv;

  let pMap = simCardPrev.get(sm);
  if (!pMap) { pMap = new Map(); simCardPrev.set(sm, pMap); }
  let dxSim = 0, dySim = 0, dzCss = 0;
  if (!onSimPage || hold) {
    if (stepping) pMap.delete(s.id);
  } else {
    const prev = pMap.get(s.id);
    if (prev) {
      if (stepping) {
        dxSim = (cxCss - prev[0]) * dpr; dySim = (cyCss - prev[1]) * dpr; dzCss = z - prev[2];
        prev[0] = cxCss; prev[1] = cyCss; prev[2] = z; prev[3] = dxSim; prev[4] = dySim; prev[5] = dzCss;
      } else {
        dxSim = prev[3]; dySim = prev[4]; dzCss = prev[5];
      }
    } else if (stepping) {
      pMap.set(s.id, [cxCss, cyCss, z, 0, 0, 0]);
    }
  }

  const fuv = s.uv, muv = s.mediaUV, stuv = backUV === s.buv && s.stampUV ? s.stampUV : ZERO4;
  const fadeEat = Math.max(fade, eat);
  U[o] = hw; U[o + 1] = hhFlat; U[o + 2] = capped(s) ? 0.032 * Math.max(hw, hh) : 3 * dpr; U[o + 3] = clamp(z / Math.max(T.lift, 1), 0, 2);
  U[o + 4] = flatX; U[o + 5] = flatY; U[o + 6] = cTh; U[o + 7] = sTh;
  U[o + 8] = sc; U[o + 9] = Math.max(s.hover, swarm); U[o + CARD_AT.hd] = hdCss; U[o + 11] = z * dpr;
  U[o + 12] = fuv[0]; U[o + 13] = fuv[1]; U[o + 14] = fuv[2]; U[o + 15] = fuv[3];
  U.set(muv, o + CARD_AT.media);
  U[o + 20] = (hz ? Math.hypot(hw, hh * 2.5) : Math.hypot(hw, hh)) * sc * 1.15 + 30 * dpr;
  U[o + 21] = boxPeek; U[o + 22] = s.contain ? 1 : 0; U[o + 23] = isBox ? 3 : hz ? 1 : capped(s) ? 0 : 2;
  U[o + 24] = backUV[0]; U[o + 25] = backUV[1]; U[o + 26] = backUV[2]; U[o + 27] = backUV[3];
  U[o + 28] = eat; U[o + 29] = dxSim; U[o + 30] = dySim; U[o + 31] = s.rel;
  if (s.inkHex) writeInkOn(U, o + 32, Math.max(open, swarm), s.inkHex, tint, base, hueMix);
  else { U[o + 32] = 0; U[o + 33] = 0; U[o + 34] = 0; U[o + 35] = 0; }
  U[o + 36] = zMin; U[o + 37] = dzCss; U[o + 38] = onSimPage ? (moving ? 2 : 1) : 0; U[o + 39] = fadeEat;
  U[o + 40] = ux; U[o + 41] = vx; U[o + 42] = nx; U[o + CARD_AT.cx] = cxCss;
  U[o + 44] = uy; U[o + 45] = vy; U[o + 46] = ny; U[o + CARD_AT.cy] = cyCss;
  U[o + 48] = uz; U[o + 49] = vz; U[o + 50] = nz; U[o + CARD_AT.cz] = cz;
  U[o + 52] = stuv[0]; U[o + 53] = stuv[1]; U[o + 54] = stuv[2]; U[o + 55] = stuv[3];
}

// Iterates the 5 3D cardboard walls + 2-panel articulated hinged 3D lid + shadow footprint quad (kind = 3) for a card box.
const boxShUv = [0, 0, 0, 0];
function eachBoxQuad(d: Card, cb: BoxQuadVisitor) {
  desk.bodyPose(d, DPOS, DROT);
  const sc = 1 - 0.014 * (d.squash || 0), cx = DPOS[0] - d.region * desk.view.w, cy = DPOS[1], cz = Math.min(DPOS[2], 1200);
  const { W, H, D } = boxDims(d), hw = (W / 2) * sc, hh = (H / 2) * sc, hd = (D / 2) * sc;
  const r00 = DROT[0], r01 = DROT[1], r02 = DROT[2];
  const r10 = DROT[3], r11 = DROT[4], r12 = DROT[5];
  const r20 = DROT[6], r21 = DROT[7], r22 = DROT[8];
  const zMin = cz - (hw * Math.abs(r20) + hh * Math.abs(r21) + hd * Math.abs(r22));
  const fade = d.tossed ? d.fade || 0 : 0, fuv = d.uv;
  const emitLocal = (kind: number, px: number, py: number, pz: number, lx: number, ly: number, lz: number, mx: number, my: number, mz: number, uv: number[]) =>
    cb(
      kind,
      cx + r00 * px + r01 * py + r02 * pz, cy + r10 * px + r11 * py + r12 * pz, cz + r20 * px + r21 * py + r22 * pz,
      r00 * lx + r01 * ly + r02 * lz, r10 * lx + r11 * ly + r12 * lz, r20 * lx + r21 * ly + r22 * lz,
      r00 * mx + r01 * my + r02 * mz, r10 * mx + r11 * my + r12 * mz, r20 * mx + r21 * my + r22 * mz,
      zMin, fade, uv, sc,
    );
  emitLocal(1, 0, 0, hd, hw, 0, 0, 0, hh, 0, fuv);
  emitLocal(0, 0, 0, -hd + 1.2 * sc, -hw, 0, 0, 0, hh, 0, fuv);
  emitLocal(0, 0, -hh, 0, hw, 0, 0, 0, 0, hd, fuv);
  emitLocal(0, 0, hh, 0, hw, 0, 0, 0, 0, -hd, fuv);
  emitLocal(0, hw, 0, 0, 0, hh, 0, 0, 0, hd, fuv);
  let shMinX = -hw;
  const lp = desk.boxLidPose(d, sc), [eyeX, eyeY] = eyeOf();
  if (lp) {
    emitLocal(4, (lp.x0 + lp.x1) * 0.5, 0, (lp.z0 + lp.z1) * 0.5, lp.capH * lp.s1, 0, lp.capH * lp.c1, 0, lp.hh, 0, lp.lid.uv);
    const px = (lp.x1 + lp.x2) * 0.5, pz = (lp.z1 + lp.z2) * 0.5;
    const fcx = cx + r00 * px + r02 * pz, fcy = cy + r10 * px + r12 * pz, fcz = cz + r20 * px + r22 * pz;
    const lx = 0.5 * lp.flapW * lp.s2, lz = 0.5 * lp.flapW * lp.c2;
    const fux = r00 * lx + r02 * lz, fuy = r10 * lx + r12 * lz, fuz = r20 * lx + r22 * lz;
    const fvx = r01 * lp.hh, fvy = r11 * lp.hh, fvz = r21 * lp.hh;
    const fnx = fuy * fvz - fuz * fvy, fny = fuz * fvx - fux * fvz, fnz = fux * fvy - fuy * fvx;
    const flapOut = fnx * (eyeX - fcx) + fny * (eyeY - fcy) + fnz * (EYE_F - fcz) >= 0;
    cb(2, fcx, fcy, fcz, fux, fuy, fuz, fvx, fvy, fvz, zMin, fade, flapOut ? (lp.lid.buv || lp.lid.uv) : lp.lid.uv, sc);
    shMinX = lp.minX;
  }
  boxShUv[0] = D;
  emitLocal(3, 0.5 * (shMinX + hw), 0, 0, 0.5 * (hw - shMinX), 0, 0, 0, hh, 0, boxShUv);
}

function writeBoxes(simPage: number) {
  U.fill(0, BOXQ_OFF, BOXQ_OFF + BOXQ_F);
  if (desk.view.phone || !desk.dealing) return 0;
  let nq = 0;
  for (const d of sources) {
    if (!d.more || d.gone || !(d.tossed || d.region === simPage || (turn.on && d.region === turn.from))) continue;
    eachBoxQuad(d, (kind, cx, cy, cz, ux, uy, uz, vx, vy, vz, zMin, fade, uv) => {
      if (nq >= MAX_BOXQ) return;
      const bo = BOXQ_OFF + nq++ * 16;
      U[bo] = cx; U[bo + 1] = cy; U[bo + 2] = cz; U[bo + 3] = kind;
      U[bo + 4] = ux; U[bo + 5] = uy; U[bo + 6] = uz; U[bo + 7] = zMin;
      U[bo + 8] = vx; U[bo + 9] = vy; U[bo + 10] = vz; U[bo + 11] = fade;
      U[bo + 12] = uv[0]; U[bo + 13] = uv[1]; U[bo + 14] = uv[2]; U[bo + 15] = uv[3];
    });
  }
  return nq;
}

const clock = { t: 0, frame: 0, raf: 0 };
const NAME_ABS = absorbance(NAME_INK);
const simCardsBuf: Card[] = [], extraCardsBuf: Card[] = [], drawListBuf: Card[] = [];
const rankScratch = new Float32Array(MAX * 4);
const DEFAULT_VU = [0, 0, 1, 1] as const;
const byZ = (a: Card, b: Card) => a.z - b.z;

function writeUniforms(g: Gpu, sm: Sim = desk.sim!, hold = false, stepping = false, countOverride?: number) {
  const s = sm, d = s.dpr, dev = desk.shared!.dev, st = STYLE[PAGE_NAMES[s.page]];
  const cssW = desk.view.w, cssH = desk.view.phone ? desk.view.docH : desk.view.h;
  const [eyeX, eyeY] = eyeOf();
  for (let pg = 0; pg < 2; pg++) {
    const pst = STYLE[PAGE_NAMES[pg]], po = PSTY_OFF + pg * 12;
    const pBg = cachedBgLin(pst.bg), pInk = cachedAbs(pst.ink);
    U[po] = pBg[0]; U[po + 1] = pBg[1]; U[po + 2] = pBg[2]; U[po + 3] = pst.opacity;
    U[po + 4] = pInk[0]; U[po + 5] = pInk[1]; U[po + 6] = pInk[2]; U[po + 7] = pst.soft;
    U[po + 8] = pst.gain; U[po + 9] = pst.gamma; U[po + 10] = pst.grain; U[po + 11] = 0;
  }

  // Sort active page's on-desk cards first (for GAP_WGSL & AGENT_WGSL), then pile cards & thrown cards from outgoing page.
  const sx = desk.view.phone ? 0 : s.page === desk.sim?.page ? cam.x : s.origin, sy = 0;
  simCardsBuf.length = 0;
  extraCardsBuf.length = 0;
  for (let i = 0; i < sources.length; i++) {
    const x = sources[i];
    if (!x.lid && !x.gone && !x.deck && (!x.fly || flyLanding(x)) && !x.tossed && (x.wait || 0) <= 0 && !(desk.view.phone ? x.more : x.region !== s.page)) {
      const r = Math.hypot(x.w, x.h) / 2 + 100 * SHADOW_SOFT;
      if (x.x + r > sx && x.x - r < sx + cssW && x.y + r > sy && x.y - r < sy + cssH) simCardsBuf.push(x);
    }
    if (s.page === desk.sim?.page && !x.more && !x.lid && !x.gone) {
      if (x.tossed || (turn.on && x.region === turn.from && !x.deck && !x.fly)
        || (x.fly && !flyLanding(x) && (desk.view.phone || x.region === s.page || (turn.on && x.region === turn.from)))
        || (x.deck && !x.deck.gone && (x.deck.tossed || x.deck.region === s.page || (turn.on && x.deck.region === turn.from)))) {
        extraCardsBuf.push(x);
      }
    }
  }
  simCardsBuf.sort(byZ);
  if (extraCardsBuf.length > 1) extraCardsBuf.sort(byZ);

  drawListBuf.length = 0;
  for (let i = 0; i < simCardsBuf.length && drawListBuf.length < MAX; i++) drawListBuf.push(simCardsBuf[i]);
  for (let i = 0; i < extraCardsBuf.length && drawListBuf.length < MAX; i++) drawListBuf.push(extraCardsBuf[i]);

  rankScratch.fill(0, 0, sources.length);
  for (let idx = 0; idx < drawListBuf.length; idx++) rankScratch[drawListBuf[idx].id] = idx * 0.01;

  let noteCard: Card | null = null;
  for (let i = 0; i < drawListBuf.length; i++) if (noteMesh(drawListBuf[i])) { noteCard = drawListBuf[i]; break; }

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const ox = desk.view.phone ? s.origin : src.region * cssW;
    cardUniform(src, s, stepping, hold, d, cardAt(src.id), ox, s.page, rankScratch[src.id] || 0, st.tint, st.ink, st.hueMix);
  }

  U.fill(0, NOTE_OFF, NOTE_OFF + NOTE_F);
  if (noteCard) {
    U[NOTE_OFF] = noteCard.w / 2; U[NOTE_OFF + 1] = noteCard.h / 2;
    U[NOTE_OFF + 2] = STRIP * (noteCard.k || 1) - noteCard.h / 2; U[NOTE_OFF + 3] = noteCard.lift * T.lift;
    U.set(noteProfile(noteCard), NOTE_OFF + 4);
  }

  const nBoxQuads = s.page === desk.sim?.page ? writeBoxes(s.page) : 0, vs = desk.videoSrc, va = vs?.player!.a;
  const vu = vs && va ? coverRect((va.videoWidth || 16) / (va.videoHeight || 9), vs.mediaAspect, vs.frame, vs.contain) : DEFAULT_VU;

  const drawLen = drawListBuf.length;
  let inkMask = 0;
  for (let j = 0, cap = Math.min(drawLen, 24); j < cap; j++) {
    const o = cardAt(drawListBuf[j].id);
    if (U[o + 35] > 0.02 && (U[o + 38] >= 0.5 || U[o + 28] > 0)) inkMask |= (1 << j);
  }

  const stInk = cachedAbs(st.ink), stBg = cachedBgLin(st.bg);
  const sh = desk.shared!, lbl = sh.label!, la = sh.labelUV![desk.page], lt = sh.labelUV![turn.from];
  const nAct = countOverride ?? s.n;
  const depMul = Math.max(1, s.ref / Math.max(1, nAct));
  U[0] = s.W; U[1] = s.H; U[2] = nAct; U[3] = d;
  U[4] = (T.speed / 60) * d; U[5] = T.deposit * depMul; U[6] = T.decay; U[7] = T.diffuse;
  U[8] = T.sd * d; U[9] = T.sa; U[10] = T.turn; U[11] = simCardsBuf.length;
  U[12] = T.respawn; U[13] = T.edge; U[14] = sources.length; U[15] = clock.frame;
  U[16] = (cursor.x - s.origin) * d; U[17] = cursor.y * d; U[18] = cursor.amt; U[19] = 0.94;
  U[20] = 0.6; U[21] = 0.4; U[22] = st.gain; U[23] = st.gamma;
  U[24] = stInk[0]; U[25] = stInk[1]; U[26] = stInk[2]; U[27] = s.W / sh.CW;
  U[28] = NAME_ABS[0]; U[29] = NAME_ABS[1]; U[30] = NAME_ABS[2]; U[31] = T.ridge * d;
  U[32] = vs ? vs.id : -1; U[33] = desk.videoMix; U[G_AT.fade] = vs?.player!.fading ? clamp(vs.player!.fade) : 0; U[35] = dev * desk.view.k;
  U[36] = T.landH; U[37] = eyeX; U[38] = eyeY; U[39] = EYE_F;
  U[40] = T.landBurst; U[41] = LAND.decay; U[42] = T.hoverE; U[43] = T.cursorE;
  U[44] = st.soft; U[45] = st.grain; U[G_AT.boxQuads] = nBoxQuads; U[G_AT.drawLen] = drawLen;
  U[48] = T.relief; U[49] = !desk.view.phone && (turn.on ? s.page === turn.from : s.page === desk.sim?.page) ? 1 : 0; U[50] = inkMask; U[51] = st.opacity;
  U[52] = SHADOW_SOFT; U[53] = T.shadow; U[54] = LAND.release; U[55] = sh.vidTrcFix ?? 0;
  U[56] = T.photo; U[57] = T.ridgeW * d; U[58] = cssW; U[59] = s.t;
  U[60] = stBg[0]; U[61] = stBg[1]; U[62] = stBg[2]; U[63] = cssH;
  U[64] = sh.CW; U[65] = sh.CH; U[66] = T.scatter; U[67] = turn.on ? 1 : 0;
  U[68] = T.cardThick; U[69] = desk.view.k; U[70] = hold ? 1 : 0; U[G_AT.note] = noteCard ? noteCard.id : -1;
  U[72] = T.emitIn; U[73] = T.emitOut; U[74] = 0; U[75] = 0;
  U[76] = desk.view.k * (CORNER.size - Math.PI * DOOR.R - 4) - lbl.hh; U[77] = lbl.hw; U[78] = lbl.hh;
  U[79] = turn.on ? 1 - smooth((turn.d - turn.start) / (250 * desk.view.k)) : 1;
  U[80] = la[0]; U[81] = la[1]; U[82] = la[2]; U[83] = la[3];
  U[84] = lt[0]; U[85] = lt[1]; U[86] = lt[2]; U[87] = lt[3];
  for (let j = 0; j < MAX; j++) U[88 + j] = j < drawLen ? drawListBuf[j].id : 0;
  U[VU_OFF] = vu[0]; U[VU_OFF + 1] = vu[1]; U[VU_OFF + 2] = vu[2]; U[VU_OFF + 3] = vu[3];
  desk.chipUniforms(s, stepping);
  if (stepping || hold) {
    let anyMotion = hold || !!(noteCard?.ch && !noteCard.ch.rest);
    if (!anyMotion) {
      for (let j = 0; j < simCardsBuf.length; j++) {
        const o = cardAt(simCardsBuf[j].id);
        if (U[o + 38] > 1.5 || Math.abs(U[o + 29]) + Math.abs(U[o + 30]) + Math.abs(U[o + 37]) > 1e-4) { anyMotion = true; break; }
      }
    }
    const nCh = Math.round(U[CHIP_OFF]);
    if (!anyMotion && nCh > 0) {
      for (let i = 0; i < nCh; i++) {
        const co = CHIP_OFF + 4 + (NCH + i) * 4;
        if (U[co] * U[co] + U[co + 1] * U[co + 1] > 0.005) { anyMotion = true; break; }
      }
    }
    if (anyMotion || nCh !== (s.prevChips ?? -1) || simCardsBuf.length !== (s.prevCards ?? -1)) {
      s.gapDirty = 3;
      s.prevChips = nCh;
      s.prevCards = simCardsBuf.length;
    }
  }
  U[75] = (s.gapDirty ?? 3) > 0 ? 1 : 0;
  writeSheets();
  desk.studio?.write(U, G_AT.studio);
  g.device.queue.writeBuffer(g.uniform, 0, U);
}

return { writeUniforms, eachBoxQuad, cardAt, G_AT, CARD_AT, U, CHIP_OFF, CHIP_VEC4, clock, VU_OFF };
}
