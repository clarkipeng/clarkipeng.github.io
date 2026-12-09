import { currentDesk } from './state.ts';
import { MAX, lin, clamp, lerp, hexRGB, smooth, NAME_INK, PAGE_NAMES, CORNER, LAND, EASES, EYE_F } from './tunables.ts';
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
  capped, STYLE, cam, sources, lidOf, boxDims, eyeOf, coverRect, Q, cursor,
  turn, DOOR } = desk;

const G_HEAD = 22, VU_OFF = (G_HEAD + MAX / 4) * 4, CARD0 = G_HEAD + MAX / 4 + 1, CARD_VEC4 = 13;
const CHIP_OFF = (CARD0 + MAX * CARD_VEC4) * 4, CHIP_VEC4 = 1 + NCH * 2;
const SHEET_OFF = CHIP_OFF + CHIP_VEC4 * 4, SHEET_F = (2 + NS_PAGE) * 4;
const BOXQ_OFF = SHEET_OFF + SHEET_F, BOXQ_F = MAX_BOXQ * 16;
const NOTE_OFF = BOXQ_OFF + BOXQ_F, NOTE_F = (1 + NS + 1) * 4;
const PSTY_OFF = NOTE_OFF + NOTE_F, PSTY_F = 6 * 4;
const U = new Float32Array(PSTY_OFF + PSTY_F);

const stM = new Float64Array(NS_PAGE);
function writeSheets() {
  const w = desk.view.w, h = desk.view.phone ? desk.view.docH : desk.view.h, sh = desk.view.phone ? null : desk.syncSheet();
  const lifted = !!sh && sh.reach >= 0, a = lifted ? Math.atan2(-sh!.dy, -sh!.dx) : Math.PI / 4;
  const dx = -Math.cos(a), dy = -Math.sin(a), c = -dx, s = -dy, S = w * c + h * s;
  for (let j = 0; j < NODES; j++) stM[j] = lifted ? sh!.M[j] : (j / (NODES - 1)) * S;
  stM[NODES] = clamp(w * c, 0, S); stM[NODES + 1] = clamp(h * s, 0, S);
  stM.sort();
  for (let j = 1; j < NS_PAGE - 1; j++) if (stM[j] - stM[j - 1] < 0.2 && stM[j + 1] - stM[j] > 0.6) stM[j] = stM[j - 1] + 0.25;
  for (let j = 0; j < NS_PAGE; j++) {
    const m = stM[j];
    if (!lifted) { U.set([m, 0, m, 0], SHEET_OFF + 8 + j * 4); continue; }
    let i = 0;
    while (i < NODES - 2 && sh!.M[i + 1] < m) i++;
    const dm = sh!.M[i + 1] - sh!.M[i], f = dm > 1e-6 ? clamp((m - sh!.M[i]) / dm) : 0;
    U.set([lerp(sh!.X[i], sh!.X[i + 1], f), lerp(sh!.Z[i], sh!.Z[i + 1], f), m, lerp(sh!.TH[i], sh!.TH[i + 1], f)], SHEET_OFF + 8 + j * 4);
  }
  U.set([dx, dy, lifted ? 1 : 0, lifted ? sh!.reach : -1, lifted ? sh!.R : 0, lifted && sh!.low < 1e5 ? sh!.low : 1e6, 0, S], SHEET_OFF);
}

const rodrigues = (v: number[], a: number[], phi: number) => {
  const c = Math.cos(phi), s = Math.sin(phi), dt = a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
  const cr = [a[1] * v[2] - a[2] * v[1], a[2] * v[0] - a[0] * v[2], a[0] * v[1] - a[1] * v[0]];
  return [0, 1, 2].map((i) => v[i] * c + cr[i] * s + a[i] * dt * (1 - c));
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
  const [L, a0, b0] = oklab(hexRGB(baseHex)), c = oklab(hexRGB(hex)), C = Math.hypot(a0, b0), cC = Math.hypot(c[1], c[2]);
  if (cC < 0.02) return absorbance(fromOklab([L * (1 - 0.1 * mix), a0 * (1 - mix), b0 * (1 - mix)]));
  const h = Math.atan2(c[2], c[1]);
  return absorbance(fromOklab([L, a0 + mix * (C * Math.cos(h) - a0), b0 + mix * (C * Math.sin(h) - b0)]));
}
function inkOn(emit: number, hex: string, tint: number, base: string | null, hueMix = 1) {
  const full = absorbance(hexRGB(hex));
  if (!base) return [...full, emit];
  const w = Math.max(emit, tint);
  if (w <= 1e-4) return [...mildInk(hex, base, Math.max(hueMix, 0.65)), 0];
  const mild = mildInk(hex, base, hueMix), u = emit / w;
  return [...mild.map((m, i) => m + (full[i] - m) * u), w];
}

const BPOS = new Float64Array(3), BROT = new Float64Array(9), DPOS = new Float64Array(3), DROT = new Float64Array(9);
const flyLanding = (x: Card) => !!(x.fly?.out && x.fly.launched && desk.flights.t - x.fly.at > 0.45 * desk.DRAW.dur);

function cardUniform(s: Card, dpr: number, o: number, originX: number, simPage: number, rankBias: number, tint: number, base: string | null, hueMix: number) {
  const sc = 1 - 0.014 * (s.squash || 0), hz = hinged(s), mesh = noteMesh(s), isBox = s.more;
  const bd = isBox && !desk.view.phone ? boxDims(s) : null;
  const fz = desk.view.phone && !hz && (s.flip > 0 && s.flip < 1 || s.face > 0 && s.face < 1)
    ? Math.max(0.35 * T.lift, s.w * 0.5 + 14) * Math.sin(Math.PI * clamp(s.flip || s.face)) : 0;
  let sx = s.x, sy = s.y, th = (s.rot * Math.PI) / 180, z = Math.max(s.lift * T.lift, fz);
  let mu = [Math.cos(th) * sc, Math.sin(th) * sc, 0], mv = [-Math.sin(th) * sc, Math.cos(th) * sc, 0];
  if (s.face > 0 && !mesh && !isBox) {
    const fa = Math.PI * s.face, fc = Math.cos(fa), fe = Math.sign(fc || 1) * Math.max(Math.abs(fc), 0.02);
    const phi = Math.atan2(Math.sqrt(1 - fe * fe) * (Math.sin(fa) < 0 ? -1 : 1), fe);
    if (hz) mv = rodrigues(mv, mu.map((v) => v / sc), phi); else mu = rodrigues(mu, mv.map((v) => v / sc), phi);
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
    const lz = -bD / 2 + 3.5 * desk.view.k + idx * Math.min(2.2 * desk.view.k, Math.max(0.5, (bD - 10 * desk.view.k) / n));
    const dOx = d.tossed ? d.region * desk.view.w : originX, bx = DPOS[0] - dOx, by = DPOS[1], bz = Math.min(DPOS[2], 1200);
    sx = bx + DROT[0] * lx + DROT[2] * lz + originX; sy = by + DROT[3] * lx + DROT[5] * lz;
    czPhys = cz = bz + DROT[6] * lx + DROT[8] * lz;
    mu = [0, 3, 6].map((r) => (DROT[r] * cu + DROT[r + 1] * su) * sc);
    mv = [0, 3, 6].map((r) => (DROT[r] * -su + DROT[r + 1] * cu) * sc);
    th = Math.atan2(mu[1], mu[0]); z = Math.max(0, czPhys - hdCss);
    fade = d.tossed ? Math.max(d.fade || 0, 0.35) : 1;
  } else if (!s.lid && desk.bodyPose(s, BPOS, BROT)) {
    const cOx = s.tossed && !desk.view.phone ? s.region * desk.view.w : originX;
    sx = BPOS[0] - cOx + originX; sy = BPOS[1];
    czPhys = Math.min(BPOS[2], 1200);
    cz = czPhys + (!isBox && czPhys < 4 * desk.view.k ? rankBias : 0);
    z = Math.max(0, czPhys - hdCss);
    mu = [BROT[0] * sc, BROT[3] * sc, BROT[6] * sc]; mv = [BROT[1] * sc, BROT[4] * sc, BROT[7] * sc];
    th = Math.atan2(-BROT[1], BROT[4]);
  }

  const rx = (mu[1] * mv[2] - mu[2] * mv[1]) / (sc * sc), ry = (mu[2] * mv[0] - mu[0] * mv[2]) / (sc * sc), rz = (mu[0] * mv[1] - mu[1] * mv[0]) / (sc * sc);
  const nl = Math.hypot(rx, ry, rz) || 1, mn = [rx / nl, ry / nl, rz / nl];
  const cxCss = sx - originX, cyCss = sy, hwCss = bd ? bd.W / 2 : s.w / 2, hhCss = bd ? bd.H / 2 : s.h / 2;
  const zMin = czPhys - (hwCss * Math.abs(mu[2]) + hhCss * Math.abs(mv[2]) + hdCss * Math.abs(mn[2]));
  const hw = hwCss * dpr, hh = hhCss * dpr, eat = eaten(s), swarm = Math.min(1, 4 * eat);
  const yh = STRIP * (s.k || 1) - s.h / 2, lo = mesh ? Math.min(yh + s.ch!.x[2 * s.ch!.n] * (s.k || 1), -s.h / 2) : -s.h / 2;
  const fv = mesh && s.flip > 0.5 ? (lo + yh) / 2 : 0, hhFlat = mesh && s.flip > 0.5 ? ((yh - lo) / 2) * dpr : hh;
  const flatX = (cxCss - Math.sin(th) * fv) * dpr, flatY = (cyCss + Math.cos(th) * fv) * dpr;
  const open = isBox ? 0 : hz ? s.face : s.deck || s.fly ? 0 : clamp(-mn[2], 0, 1);
  const onSimPage = !s.lid && !s.deck && (!s.fly || flyLanding(s)) && !s.gone && !s.tossed && (s.wait || 0) <= 0 && (desk.view.phone ? !isBox : s.region === simPage);
  const moving = !!(s.fly || s.flipActive || s.falling || s.dropping || (s.ch && !s.ch.rest) || Math.abs(s.squashV || 0) > 0.05 || (s.body && !s.body.sleep && !s.dragging && !s.hoverOn));
  const backUV = (s.fly?.out || (s.deck && !s.fly?.open) || (!s.deck && !s.fly && !s.flip && !s.flipActive && s.face > 0 && !s.flipTo)) && s.puv ? s.puv : s.buv || s.uv;

  U.set([
    hw, hhFlat, capped(s) ? 0.032 * Math.max(hw, hh) : 3 * dpr, clamp(z / Math.max(T.lift, 1), 0, 2),
    flatX, flatY, Math.cos(th), Math.sin(th),
    sc, Math.max(s.hover, swarm), hdCss, z * dpr,
    ...s.uv, ...s.mediaUV,
    (hz ? Math.hypot(hw, hh * 2.5) : Math.hypot(hw, hh)) * sc * 1.15 + 30 * dpr, boxPeek, Math.max(fade, eat), isBox ? 3 : hz ? 1 : capped(s) ? 0 : 2,
    ...backUV,
    eat, 0, 0, s.rel,
    ...(s.inkHex ? inkOn(Math.max(open, swarm), s.inkHex, tint, base, hueMix) : [0, 0, 0, 0]),
    zMin, s.inkHex ? 1 : 0, onSimPage ? (moving ? 2 : 1) : 0, Math.max(fade, eat),
    mu[0], mv[0], mn[0], cxCss,
    mu[1], mv[1], mn[1], cyCss,
    mu[2], mv[2], mn[2], cz,
  ], o);
}

// Iterates the 5 3D cardboard walls + 2-panel articulated hinged 3D lid + shadow footprint quad (kind = 3) for a card box.
function eachBoxQuad(d: Card, cb: BoxQuadVisitor) {
  desk.bodyPose(d, DPOS, DROT);
  const sc = 1 - 0.014 * (d.squash || 0), cx = DPOS[0] - d.region * desk.view.w, cy = DPOS[1], cz = Math.min(DPOS[2], 1200);
  const { W, H, D, t } = boxDims(d), hw = (W / 2) * sc, hh = (H / 2) * sc, hd = (D / 2) * sc;
  const wVec = (x: number, y: number, z: number) => [0, 3, 6].map((r) => DROT[r] * x + DROT[r + 1] * y + DROT[r + 2] * z);
  const wPt = (x: number, y: number, z: number) => { const v = wVec(x, y, z); return [cx + v[0], cy + v[1], cz + v[2]]; };
  const zMin = cz - (hw * Math.abs(DROT[6]) + hh * Math.abs(DROT[7]) + hd * Math.abs(DROT[8]));
  const fade = d.tossed ? d.fade || 0 : 0, fuv = d.uv;
  const emit = (kind: number, c: number[], u: number[], v: number[], uv: number[]) => cb(kind, c[0], c[1], c[2], u[0], u[1], u[2], v[0], v[1], v[2], zMin, fade, uv, sc);
  emit(1, wPt(0, 0, hd), wVec(hw, 0, 0), wVec(0, hh, 0), fuv);
  emit(0, wPt(0, 0, -hd), wVec(-hw, 0, 0), wVec(0, hh, 0), fuv);
  emit(0, wPt(0, -hh, 0), wVec(hw, 0, 0), wVec(0, 0, hd), fuv);
  emit(0, wPt(0, hh, 0), wVec(hw, 0, 0), wVec(0, 0, -hd), fuv);
  emit(0, wPt(hw, 0, 0), wVec(0, hh, 0), wVec(0, 0, hd), fuv);
  let shMinX = -hw;
  const lid = lidOf(d), [eyeX, eyeY] = eyeOf();
  if (lid) {
    const lt = EASES.cubic(d.lidT || 0), alpha = (1 - lt) * 0.5 * Math.PI;
    const s1 = -Math.sin(alpha), c1 = Math.cos(alpha), capH = hd + 0.35 * sc * lt, z0 = -hd + 0.6 * (1 - lt);
    const h1x = -hw + capH * 2 * s1, h1z = z0 + capH * 2 * c1;
    emit(4, wPt((-hw + h1x) * 0.5, 0, (z0 + h1z) * 0.5), wVec(capH * s1, 0, capH * c1), wVec(0, hh, 0), lid.uv);
    const flapW = Math.max(8 * sc, (lid.w - t) * sc), a2 = lerp(0.5 * Math.PI, -0.5 * Math.PI, lt);
    const s2 = -Math.sin(a2), c2 = Math.cos(a2);
    const fc = wPt(h1x + 0.5 * flapW * s2, 0, h1z + 0.5 * flapW * c2);
    const fu = wVec(0.5 * flapW * s2, 0, 0.5 * flapW * c2), fv = wVec(0, hh, 0);
    const fnx = fu[1] * fv[2] - fu[2] * fv[1], fny = fu[2] * fv[0] - fu[0] * fv[2], fnz = fu[0] * fv[1] - fu[1] * fv[0];
    const flapOut = fnx * (eyeX - fc[0]) + fny * (eyeY - fc[1]) + fnz * (EYE_F - fc[2]) >= 0;
    emit(2, fc, fu, fv, flapOut ? (lid.buv || lid.uv) : lid.uv);
    shMinX = Math.min(-hw, h1x, h1x + flapW * s2);
  }
  emit(3, wPt(0.5 * (shMinX + hw), 0, 0), wVec(0.5 * (hw - shMinX), 0, 0), wVec(0, hh, 0), [D, 0, 0, 0]);
}

function writeBoxes(simPage: number) {
  U.fill(0, BOXQ_OFF, BOXQ_OFF + BOXQ_F);
  if (desk.view.phone || !desk.dealing) return 0;
  let nq = 0;
  for (const d of sources) {
    if (!d.more || d.gone || !(d.tossed || d.region === simPage || (turn.on && d.region === turn.from))) continue;
    eachBoxQuad(d, (kind, cx, cy, cz, ux, uy, uz, vx, vy, vz, zMin, fade, uv) => {
      if (nq < MAX_BOXQ) U.set([cx, cy, cz, kind, ux, uy, uz, zMin, vx, vy, vz, fade, ...uv], BOXQ_OFF + nq++ * 16);
    });
  }
  return nq;
}

const clock = { t: 0, frame: 0 };
const NAME_ABS = absorbance(NAME_INK);

function writeUniforms(g: Gpu, sm: Sim = desk.sim!, hold = false) {
  const s = sm, d = s.dpr, dev = desk.shared!.dev, st = STYLE[PAGE_NAMES[s.page]];
  const cssW = desk.view.w, cssH = desk.view.phone ? desk.view.docH : desk.view.h;
  const [eyeX, eyeY] = eyeOf();
  for (let pg = 0; pg < 2; pg++) {
    const pst = STYLE[PAGE_NAMES[pg]];
    U.set([
      ...hexRGB(pst.bg).map(lin), pst.opacity,
      ...absorbance(hexRGB(pst.ink)), pst.soft,
      pst.gain, pst.gamma, pst.grain, 0,
    ], PSTY_OFF + pg * 12);
  }

  // Sort active page's on-desk cards first (for GAP_WGSL & AGENT_WGSL), then pile cards & thrown cards from outgoing page.
  const sx = desk.view.phone ? 0 : s === desk.sim ? cam.x : s.origin, sy = desk.view.phone ? scrollY : 0;
  const simCards = sources.filter((x) => {
    if (x.lid || x.gone || x.deck || (x.fly && !flyLanding(x)) || x.tossed || (x.wait || 0) > 0) return false;
    if (desk.view.phone ? x.more : x.region !== s.page) return false;
    const r = Math.hypot(x.w, x.h) / 2 + 100 * SHADOW_SOFT;
    return x.x + r > sx && x.x - r < sx + cssW && x.y + r > sy && x.y - r < sy + cssH;
  }).sort((a, b) => a.z - b.z);

  const extraCards = s === desk.sim ? sources.filter((x) => {
    if (x.more || x.lid || x.gone) return false;
    if (x.tossed || (turn.on && x.region === turn.from && !x.deck && !x.fly)) return true;
    if (x.fly && !flyLanding(x)) return desk.view.phone || x.region === s.page || (turn.on && x.region === turn.from);
    if (x.deck) return !x.deck.gone && (x.deck.tossed || x.deck.region === s.page || (turn.on && x.deck.region === turn.from));
    return false;
  }).sort((a, b) => a.z - b.z) : [];

  const drawList = [...simCards, ...extraCards].slice(0, MAX);
  const rankMap = new Map<number, number>();
  drawList.forEach((c, idx) => rankMap.set(c.id, idx * 0.01));

  for (const src of sources) {
    const ox = desk.view.phone ? s.origin : src.region * cssW;
    cardUniform(src, d, (CARD0 + src.id * CARD_VEC4) * 4, ox, s.page, rankMap.get(src.id) ?? 0, st.tint, st.ink, st.hueMix);
  }

  const noteCard = drawList.find(noteMesh) ?? null;
  U.fill(0, NOTE_OFF, NOTE_OFF + NOTE_F);
  if (noteCard) {
    U.set([noteCard.w / 2, noteCard.h / 2, STRIP * (noteCard.k || 1) - noteCard.h / 2, noteCard.lift * T.lift], NOTE_OFF);
    U.set(noteProfile(noteCard), NOTE_OFF + 4);
  }

  const nBoxQuads = s === desk.sim ? writeBoxes(s.page) : 0, vs = desk.videoSrc, va = vs?.player!.a;
  const vu = vs && va ? coverRect((va.videoWidth || 16) / (va.videoHeight || 9), vs.media!.w / vs.media!.h, vs.frame) : [0, 0, 1, 1];

  const ordIds = drawList.map((x) => x.id);
  U.set([
    s.W, s.H, hold ? s.n : desk.activeAgents(s), d,
    (T.speed / 60) * d, T.deposit * Q.depMul, T.decay, T.diffuse,
    T.sd * d, T.sa, T.turn, simCards.length,
    T.respawn, T.edge, sources.length, clock.frame,
    (cursor.x - s.origin) * d, cursor.y * d, cursor.amt, 0.94,
    0.6, 0.4, st.gain, st.gamma,
    ...absorbance(hexRGB(st.ink)), s.W / desk.shared!.CW,
    ...NAME_ABS, T.ridge * d,
    vs ? vs.id : -1, desk.videoMix, vs?.player!.fading ? clamp(vs.player!.fade) : 0, dev * desk.view.k,
    T.landH, eyeX, eyeY, EYE_F,
    T.landBurst, LAND.decay, T.hoverE, T.cursorE,
    st.soft, st.grain, nBoxQuads, ordIds.length,
    T.relief, !desk.view.phone && (turn.on ? s.page === turn.from : s === desk.sim) ? 1 : 0, 0, st.opacity,
    SHADOW_SOFT, T.shadow, LAND.release, 0,
    0, T.ridgeW * d, cssW, s.t,
    ...hexRGB(st.bg).map(lin), cssH,
    desk.shared!.CW, desk.shared!.CH, 0, turn.on ? 1 : 0,
    T.cardThick, desk.view.k, hold ? 1 : 0, noteCard ? noteCard.id : -1,
    T.emitIn, T.emitOut, 0, 0,
    desk.view.k * (CORNER.size - Math.PI * DOOR.R - 4) - desk.shared!.label!.hh, desk.shared!.label!.hw, desk.shared!.label!.hh,
    turn.on ? 1 - smooth((turn.d - turn.start) / (250 * desk.view.k)) : 1,
    ...desk.shared!.labelUV![desk.page],
    ...desk.shared!.labelUV![turn.from],
    ...ordIds, ...Array(MAX - ordIds.length).fill(0),
    ...vu,
  ], 0);
  desk.chipUniforms(s);
  writeSheets();
  g.device.queue.writeBuffer(g.uniform, 0, U);
}

return { writeUniforms, eachBoxQuad, CARD0, CARD_VEC4, U, CHIP_OFF, CHIP_VEC4, clock, VU_OFF };
}
