import { currentDesk } from './state.ts';
import { MOTION, EASES, ANGLE, lerp, clamp, smooth } from './tunables.ts';
import type { Card, Ease, InFlight } from './layout.ts';
import { obb, reach, placeable, keepOut, type Edges } from './bounds.ts';
import { createSheet, type Sheet } from './sheet.ts';
import { type World, type Body, createWorld, boxShape, hollowBoxShape } from './physics.ts';
import { TALLY, tallySurface, type Mark, paintTally } from './tally.ts';
import { REST, setMotion, unstow } from './motion.ts';
import { project } from './camera.ts';

export interface Phys { world: World; sheet: Sheet; rem: number }

export function mountBox() {
const desk = currentDesk();
const { sources, easeOutQuart, pageDeck, T, rollR, door, turn, BOX_T, hull, placeDom, pilePose,
  overDeck, cam, flights, DRAW, boxGather, serveDraw, measure, font, reduced, hinged, pileUp } = desk;

const DECK_SHOW = 0.5, THROW = { fadeZ: 180, eat: 1.6, limit: 5.5 }, LID_WAIT = 0.3;
const lidOf = (d: Card) => (d.more ? sources.find((s) => s.lid && s.region === d.region) : undefined);
const eyeOf = () => [0.46 * desk.view.w, desk.view.phone ? scrollY + 0.55 * desk.view.h : 0.80 * desk.view.h] as const;
const boxDims = (d: Card) => { const t = BOX_T * (d.k || 1); return { t, W: d.w - t, H: d.h - t, D: t / 0.4 }; };

// Shared 2-panel articulated 3D lid geometry (cap panel P0->P1 + tuck flap P1->P2) used by WebGPU rendering, 3D raycasting, and physics.
function boxLidPose(d: Card, sc = 1) {
  const lid = lidOf(d);
  if (!lid) return null;
  const { W, H, D, t } = boxDims(d), hw = (W / 2) * sc, hh = (H / 2) * sc, hd = (D / 2) * sc;
  const lt = EASES.cubic(d.lidT || 0), alpha = (1 - lt) * 0.5 * Math.PI;
  const s1 = -Math.sin(alpha), c1 = Math.cos(alpha), capH = hd + 0.35 * sc * lt, z0 = -hd + 0.6 * (1 - lt);
  const x1 = -hw + capH * 2 * s1, z1 = z0 + capH * 2 * c1;
  const flapW = Math.max(8 * sc, (lid.w - t) * sc), a2 = lerp(0.5 * Math.PI, -0.5 * Math.PI, lt);
  const s2 = -Math.sin(a2), c2 = Math.cos(a2);
  const x2 = x1 + flapW * s2, z2 = z1 + flapW * c2;
  return { lid, hw, hh, hd, lt, x0: -hw, z0, x1, z1, x2, z2, capH, flapW, s1, c1, s2, c2, minX: Math.min(-hw, x1, x2) };
}

function placeDecks() {
  for (const s of sources) if (s.more && !desk.view.phone) {
    const t = BOX_T * (s.k || 1), { sy = 0, sh = desk.view.h } = desk.view, boxY = sy + 0.36 * sh;
    Object.assign(s, { spot: (s.region + 1) * desk.view.w - DECK_SHOW * s.w + s.w / 2 - 0.38 * t, spotY: boxY, home: -2, dirty: true });
    s.pile ??= [];
    resetBox(s);
  }
  for (const s of sources) {
    releaseBody(s);
    s.tossed = false; s.fade = 0; s.eat = 0; s.exit = null;
    if (s.kind === 'deck') { s.el.hidden = !desk.dealing; s.gone = s.lid || !desk.dealing || s.region !== desk.page; }
  }
}

const BOX = { put: 0.3, enter: -10, keep: 28, peek: 20, hover: 48, unhover: 120 };
const tuckAt = (d: Card) => DECK_SHOW * d.w - (lidOf(d)!.w + 34 * (desk.view.cs || 1));
function slideBox(d: Card, to: number, dur: number, ease: Ease) {
  Object.assign(d.bx, { from: d.bx.at, to, t: 0, dur, ease });
  if (d.body) desk.phys?.world.wake(d.body);
}
// A box back at its spot, closed and idle; the one reset every path uses.
function resetBox(d: Card) {
  Object.assign(d, { x: d.spot, y: d.spotY ?? d.y, rot: d.home, lidT: 0, peekT: 0, wait: 0, dropping: false, dealOnTouch: false, outFor: 0, gatherAsk: false, drawAsk: null, welcome: false, near: false });
  d.bx = { at: 0, from: 0, to: 0, t: 1, dur: 1, ease: easeOutQuart };
}
function arriveDeck(region: number, delay = 0, deal = false, hold = false) {
  const d = pageDeck(region);
  if (!d || desk.view.phone || !desk.dealing) return;
  if (deal) pileUp(region, true);
  if (deal && hold) desk.holdPage(region);
  releaseBody(d);
  resetBox(d);
  const off = d.w + 40 * desk.view.k;
  Object.assign(d.bx, { at: off, from: off, to: 0, t: 0, dur: MOTION.settle, ease: easeOutQuart });
  Object.assign(d, {
    lidT: 1, outFor: MOTION.settle + LID_WAIT, wait: delay,
    dropping: true, dealOnTouch: deal,
    x: d.spot + off, rot: d.home, gone: delay > 0,
  });
  if (delay <= 0) moveDeck(d);
}
function nearDeck(region: number, cx: number, cy: number, ex: number, ey: number) {
  const deck = desk.dealing && !desk.view.phone ? pageDeck(region) : null;
  if (!deck || deck.gone || turn.on) return null;
  const q = obb(deck, deck.spot), qx = reach(q, [1, 0]), qy = reach(q, [0, 1]);
  const gap = Math.min((region + 1) * desk.view.w - cx - ex, Math.hypot(Math.max(0, Math.abs(cx - deck.spot) - ex - qx), Math.max(0, Math.abs(cy - deck.y) - ey - qy)));
  deck.near = gap < (T.boxNear + (deck.near ? 60 : 0)) * desk.view.k;
  if (deck.near && deck.body) desk.phys?.world.wake(deck.body);
  return deck;
}

const POS = new Float64Array(3), ROT = new Float64Array(9), SURF = new Float64Array(7);
let shReg = -1, shT0 = 0, shT1 = 0, shD0 = 0, shD1 = 0, shA0 = Math.PI / 4, shA1 = Math.PI / 4, shStart = 0, shSnap = false;
desk.phys = null;

function throwWorld() {
  if (desk.phys) return desk.phys;
  const world = createWorld();
  const sheet = createSheet({
    state: (t, out) => {
      if (shSnap) {
        out[0] = desk.view.phone ? 0 : turn.on ? turn.d : door.d;
        out[1] = turn.on ? turn.a : door.a;
        out[2] = turn.on ? turn.d0 : door.d;
        return;
      }
      const spanT = shT1 - shT0, u = spanT > 1e-7 ? (t - shT0) / spanT : 1;
      out[0] = shD0 + (shD1 - shD0) * u;
      out[1] = shA0 + (shA1 - shA0) * u;
      out[2] = shStart;
    },
    rollR,
    sim: () => turn.on && (turn.mode === 'auto' || turn.mode === 'finish'),
    gravity: () => world.g,
    lift: () => T.pageLift,
  });
  world.surface = sheet; world.forces = stepForces;
  desk.phys = { world, sheet, rem: 0 };
  return desk.phys;
}

function syncSheet() {
  const { sheet, world } = throwWorld(), w = desk.view.w, h = desk.view.phone ? desk.view.docH : desk.view.h;
  const reg = desk.view.phone ? 0 : turn.on ? turn.from : desk.page;
  sheet.page(reg * w, w, h, desk.view.k);
  shSnap = true; sheet.prepare(world.time); shSnap = false;
  return sheet;
}

const onDesk = (s: Card) => (s.more ? !s.gone : s.kind !== 'deck' && !s.gone && !s.deck);
const cardHD = () => Math.max(0.4, T.cardThick * desk.view.k);
const dims = (s: Card) => (s.more ? boxDims(s) : { W: s.w, H: s.h, D: 2 * cardHD() });
const paper = ({ W, H, D }: { W: number; H: number; D: number }) => 2 * (W * H + W * D + H * D);
const mass = (s: Card) => paper(dims(s)) / paper(boxDims(pageDeck(s.region)!));

const QT = new Float64Array(4);
function targetQuat(yaw: number, phi: number, tx: number, ty: number, out: Float64Array) {
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5), cf = Math.cos(phi * 0.5), sf = Math.sin(phi * 0.5);
  const bw = cy * cf, bx = -sy * sf, by = cy * sf, bz = sy * cf, tm = Math.hypot(tx, ty);
  if (tm < 1e-6) { out.set([bw, bx, by, bz]); return; }
  const ct = Math.cos(tm * 0.5), st = Math.sin(tm * 0.5) / tm, ax = -ty * st, ay = tx * st;
  out.set([ct * bw - ax * bx - ay * by, ct * bx + ax * bw - ay * bz, ct * by + ay * bw + ax * bz, ct * bz + ax * by - ay * bx]);
}
function driveQuat(b: Body, qT: Float64Array, kq: number, dq: number, h: number) {
  const q = b.q, sg = qT[0] * q[0] + qT[1] * q[1] + qT[2] * q[2] + qT[3] * q[3] < 0 ? -1 : 1;
  const tw = qT[0] * sg, tx = qT[1] * sg, ty = qT[2] * sg, tz = qT[3] * sg;
  const ew = tw * q[0] + tx * q[1] + ty * q[2] + tz * q[3], ex = tx * q[0] - tw * q[1] + tz * q[2] - ty * q[3];
  const ey = ty * q[0] - tz * q[1] - tw * q[2] + tx * q[3], ez = tz * q[0] + ty * q[1] - tx * q[2] - tw * q[3];
  const el = Math.hypot(ex, ey, ez), sc = el > 1e-6 ? (2 * Math.atan2(el, Math.max(ew, 0))) / el : 2;
  b.w[0] += (ex * sc * kq - b.w[0] * dq) * h; b.w[1] += (ey * sc * kq - b.w[1] * dq) * h; b.w[2] += (ez * sc * kq - b.w[2] * dq) * h;
}
function drivePose(b: Body, g: number, h: number, tx: number, ty: number, tz: number, yaw: number, phi: number, tiltX: number, tiltY: number, kxy: number, dxy: number, kz: number, dz: number, kq: number, dq: number, vzT = 0, vxT = 0, vyT = 0) {
  b.v[0] += ((tx - b.x[0]) * kxy + (vxT - b.v[0]) * dxy) * h;
  b.v[1] += ((ty - b.x[1]) * kxy + (vyT - b.v[1]) * dxy) * h;
  if (tz >= 0) b.v[2] += ((tz - b.x[2]) * kz + g + (vzT - b.v[2]) * dz) * h;
  targetQuat(yaw, phi, tiltX, tiltY, QT);
  driveQuat(b, QT, kq, dq, h);
}

const CARD_PAIR_MU = 0.12;
const pileZ3 = (d: Card, idx: number, n = Math.max(1, d.pile.length + 1)) => {
  const k = desk.view.k, bD = boxDims(d).D;
  return 3.5 * k + idx * Math.min(2.8 * k, Math.max(0.5, (bD - 10 * k) / Math.max(1, n)));
};
const hermite = (p0: number, p1: number, m0: number, m1: number, w: number) =>
  (2 * w * w * w - 3 * w * w + 1) * p0 + (w * w * w - 2 * w * w + w) * m0 + (-2 * w * w * w + 3 * w * w) * p1 + (w * w * w - w * w) * m1;
const dHermite = (p0: number, p1: number, m0: number, m1: number, w: number) =>
  (6 * w * w - 6 * w) * p0 + (3 * w * w - 4 * w + 1) * m0 + (-6 * w * w + 6 * w) * p1 + (3 * w * w - 2 * w) * m1;

let frameBoxes: Edges[] | null = null;

function stepDeskPlane(s: Card, b: Body, world: World, h: number, k: number) {
  if (turn.on || s.region !== desk.page || b.x[2] >= cardHD() + 24 * k) return;
  const pageX0 = desk.page * desk.view.w, m = 12 * k, wx = b.x[0], wy = b.x[1];
  let pvx = 0, pvy = 0;
  const rotDeg = (Math.atan2(-b.R[1], b.R[4]) * 180) / Math.PI;
  const r = obb(s, wx, wy, rotDeg), ex = reach(r, [1, 0]), ey = reach(r, [0, 1]);
  // Continuous soft spring-damper keeping resting cards on-screen and off navigation/corner keep-out zones.
  if (!s.hoverOn && s.motion.k === 'rest' && frameBoxes) {
    const [tx, ty] = placeable(s, wx, wy, pageX0, frameBoxes, rotDeg);
    const dx = tx - wx, dy = ty - wy, dl = Math.hypot(dx, dy);
    if (dl > 1.5 * k) {
      b.friction = 0.08;
      const sp = Math.min(420 * k, dl * 5.5);
      pvx += (dx / dl) * sp; pvy += (dy / dl) * sp;
    }
  }
  const lo = pageX0 + ex + m, hi = pageX0 + desk.view.w - ex - m, top = ey + m, bot = desk.view.h - ey - m;
  if (wx < lo) pvx += (lo - wx) * 8; else if (wx > hi) pvx += (hi - wx) * 8;
  if (wy < top) pvy += (top - wy) * 8; else if (wy > bot) pvy += (bot - wy) * 8;
  const sp = Math.hypot(pvx, pvy);
  if (sp < 3 * k) return;
  world.wake(b);
  // The desk's friction takes up to friction * g * h off a resting card's speed each step; give that back along the
  // pull, or a pull of a few px never breaks the card loose and only keeps it (and all it touches) awake.
  const cap = Math.min(sp, 640 * k) / sp, gain = 1 - Math.exp(-22 * h), fr = (b.friction * world.g * h) / sp;
  b.v[0] += (pvx * cap - b.v[0]) * gain + pvx * fr;
  b.v[1] += (pvy * cap - b.v[1]) * gain + pvy * fr;
}

function commitAtD(region: number, a: number) {
  const k = desk.view.k, w = desk.view.w, h = desk.view.h, c = Math.cos(a), sn = Math.sin(a), S = w * c + h * sn;
  let minXp = Infinity;
  for (const s of sources) {
    if (s.region !== region || s.lid || s.deck || s.fly || s.gone || !onDesk(s)) continue;
    const { W, H, D } = dims(s), lp = s.more ? boxLidPose(s) : null, lidExtra = lp ? Math.max(0, -lp.minX - W * 0.5) : 0;
    const ra = (s.rot * Math.PI) / 180, rc = Math.cos(ra), rsn = Math.sin(ra);
    const cx = s.x - rc * (lidExtra * 0.5), cy = s.y - rsn * (lidExtra * 0.5);
    const ex = Math.abs(rc * c + rsn * sn) * (W * 0.5 + lidExtra * 0.5) + Math.abs(-rsn * c + rc * sn) * (H * 0.5) + D * 0.5;
    const xp = -((cx - (region + 1) * w) * c + (cy - h) * sn) - ex;
    if (xp < minXp) minXp = xp;
  }
  const floorD = desk.restD(false) + 28 * k;
  return Math.max(floorD, Math.min(0.18 * S, minXp - rollR(Math.max(floorD, minXp)) - 18 * k));
}

// The page's turn tosses what it lifts: a page turns over about its far edge (the spine, span from the corner), so the
// step the paper first comes over a body, the body takes the page's spin and the speed of the paper where it lies (omega x r:
// straight up, as the paper there is only starting to lift, and more the further it is from the spine), and the roll
// pushes it on along the turn at half the fold's speed, so it comes down clear of the page. Box and cards alike: nothing
// rides the lifting paper (it would slide down to the crease and be swept along with it, the page arching over it).
// However slowly a hand turns it, the paper tosses it at least as a click's turn does at its fastest (EASES.glide peaks at
// twice its mean speed), and one that comes down ahead of the paper is tossed again.
const tossed = new Set<Body>();
function toss(world: World, sheet: Sheet) {
  const vt = (shD1 - shD0) / Math.max(shT1 - shT0, 1e-7);
  if (vt <= 0) return;
  const c = Math.cos(turn.a), sn = Math.sin(turn.a), span = desk.view.w * c + desk.view.h * sn;
  const v = Math.max(vt, (2 * span) / T.turnS), om = (Math.PI * v) / span;
  let over = -1;
  for (let j = 0; j < sheet.X.length; j++) if (sheet.Z[j] > 1) over = Math.max(over, sheet.X[j]);
  for (const s of sources) {
    const b = s.body;
    if (!b || !s.tossed || s.region !== turn.from || s.lid || s.deck || b.held) continue;
    const X = -(b.x[0] - (turn.from + 1) * desk.view.w) * c - (b.x[1] - desk.view.h) * sn;
    if (X - b.bound > over) { if (b.touch) tossed.delete(b); continue; } // no paper over it yet (again, once it is down)
    if (tossed.has(b)) continue;
    b.v[0] -= (v * c) / 2; b.v[1] -= (v * sn) / 2; b.v[2] += om * Math.max(0, span - X);
    b.w[0] += om * sn; b.w[1] -= om * c;
    tossed.add(b); world.wake(b);
  }
}

function stepForces(h: number) {
  const P = desk.phys;
  if (!P) return;
  const { world, sheet } = P, k = desk.view.k, zBase = cardHD();
  if (turn.on && turn.committed) toss(world, sheet); else tossed.clear();
  for (const s of sources) {
    const b = s.body;
    if (!b || (b.held && !s.fly) || s.deck || s.lid) continue;
    b.flatSurface = turn.on && !s.tossed && s.region === turn.to;
    if (s.tossed) {
      if (s.exit && !eats(s)) {
        world.wake(b); b.friction = 0;
        b.v[0] += s.exit[0] * 7200 * k * h;
        b.v[1] += s.exit[1] * 7200 * k * h;
      }
      continue;
    }
    if (turn.on && turn.committed && s.region === turn.from && !s.fly) continue;
    if (s.more) {
      const bx = s.bx, tx = s.spot + bx.at, ty = s.spotY ?? s.y, hd = boxDims(s).D * 0.5;
      const vxT = bx.t < 1 && bx.dur > 1e-3 ? ((bx.to - bx.from) * (bx.ease(Math.min(1, bx.t + 0.01)) - bx.ease(bx.t))) / (0.01 * bx.dur) : 0;
      if (s.dropping && !b.touch && b.x[2] > hd + 4 * k) {
        b.v[0] += ((tx - b.x[0]) * 420 + (vxT - b.v[0]) * 36) * h;
        b.v[1] += ((ty - b.x[1]) * 420 - b.v[1] * 36) * h;
      } else {
        drivePose(b, world.g, h, tx, ty, !s.dropping && bx.t < 1 ? hd + 0.4 * k : -1, (s.home * Math.PI) / 180, 0, 0, 0, 760, 55, 680, 52, 620, 48, 0, vxT, 0);
      }
      continue;
    }
    if ((s.fly?.out && !s.fly.launched) || (s.fly?.in && s.fly.guide)) continue;
    const basePhi = hinged(s) ? 0 : s.flipTo * Math.PI;
    if (s.fly?.launched) {
      b.grab = null; b.held = false; b.noCardPair = true; world.wake(b);
      const d = s.fly.deck, da = (d.rot * Math.PI) / 180, dc = Math.cos(da), ds = Math.sin(da);
      if (s.fly.out) {
        const idx = s.fly.slotIdx ?? 0, { W: bW, D: bD } = boxDims(d), pw = Math.min(s.w, s.h);
        const z0 = s.fly.z0 ?? pileZ3(d, idx), zE = clamp((18 + idx * 3) * k, z0 + 2 * k, bD - 8 * k);
        const bx = d.body ? d.body.x[0] : d.x, by = d.body ? d.body.x[1] : (d.spotY ?? d.y);
        const x0 = s.fly.x0 ?? s.x, y0 = s.fly.y0 ?? s.y, r0 = s.fly.r0 ?? d.rot;
        const lx0 = dc * (x0 - bx) + ds * (y0 - by), ly0 = -ds * (x0 - bx) + dc * (y0 - by);
        const lxE = -bW * 0.5 - pw * 0.5 - 8 * k, dSlide = Math.min(-8 * k, lxE - lx0);
        const xE = bx + dc * lxE, yE = by + ds * lxE;
        const t1 = clamp((-dSlide) / (2000 * Math.max(k, 0.5)), 0.04, 0.14);
        const dur = Math.max(s.fly.dur ?? DRAW.dur, t1 + 0.16), t2 = dur - t1;
        const elapsed = clamp(flights.t - s.fly.at, 0, dur);
        b.noPair = elapsed < dur * 0.88;
        const fwd = -((s.fly.x - xE) * dc + (s.fly.y - yE) * ds);
        const v1 = (-dSlide * 1.15) / t1;
        const m2 = clamp(v1 * t2, 24 * k, Math.max(28 * k, 2.35 * Math.max(0, fwd)));
        const m1 = -clamp(m2 * (t1 / t2), -dSlide * 0.75, -dSlide * 1.35);
        if (elapsed <= t1) {
          const v = elapsed / t1, w1 = v * v * (3 - 2 * v), dw1 = (6 * v * (1 - v)) / t1;
          const lx = hermite(lx0, lxE, 0, m1, v), vLx = dHermite(lx0, lxE, 0, m1, v) / t1;
          const ly = lerp(ly0, 0, w1), vLy = -ly0 * dw1;
          const tx = bx + dc * lx - ds * ly, ty = by + ds * lx + dc * ly;
          const vxT = dc * vLx - ds * vLy, vyT = ds * vLx + dc * vLy;
          drivePose(b, world.g, h, tx, ty, lerp(z0, zE, w1), (r0 * Math.PI) / 180, 0, 0, 0, 920, 61, 920, 61, 920, 61, (zE - z0) * dw1, vxT, vyT);
        } else {
          const v = (elapsed - t1) / t2, w2 = v * v * (3 - 2 * v), dw2 = (6 * v * (1 - v)) / t2;
          const m0x = -dc * m2, m0y = -ds * m2;
          const tx = hermite(xE, s.fly.x, m0x, 0, v), ty = hermite(yE, s.fly.y, m0y, 0, v);
          const vxT = dHermite(xE, s.fly.x, m0x, 0, v) / t2, vyT = dHermite(yE, s.fly.y, m0y, 0, v) / t2;
          const bell = 16 * v * v * (1 - v) * (1 - v), dbell = (32 * v * (1 - v) * (1 - 2 * v)) / t2, arcH = (22 + Math.min(s.fly.rank ?? 0, 6) * 4) * k;
          const tz = lerp(zE, zBase, w2) + arcH * bell, vzT = (zBase - zE) * dw2 + arcH * dbell;
          const dr = ((s.fly.r - r0 + 540) % 360) - 180;
          const yaw = ((r0 + dr * smooth(clamp(v / 0.88))) * Math.PI) / 180;
          const bankX = clamp(-vyT * 0.000045, -0.04, 0.04) * bell, bankY = clamp(vxT * 0.000045, -0.04, 0.04) * bell;
          drivePose(b, world.g, h, tx, ty, tz, yaw, 0, bankX, bankY, 920, 61, 920, 61, 920, 61, vzT, vxT, vyT);
        }
      } else {
        b.noPair = false;
        const gDur = Math.max(s.fly.dur, 0.1), u = clamp((flights.t - s.fly.at) / gDur);
        const { W: bW, D: bD } = boxDims(d), pw = Math.min(s.w, s.h);
        const bx = d.body ? d.body.x[0] : d.x, by = d.body ? d.body.x[1] : (d.spotY ?? d.y);
        const idx = s.fly.slotIdx, [, , pr] = pilePose(d, idx, s), z1 = pileZ3(d, idx, reservedCount(d));
        const lxM = -bW / 2 - pw / 2 - 14 * k;
        const zM = z1 + 2.5 * k + (d.lidT || 0) * (bD + 16 * k);
        const x0 = s.fly.x0 ?? s.x, y0 = s.fly.y0 ?? s.y, z0 = s.fly.z0 ?? (zBase + s.lift * T.lift);
        const r0 = s.fly.r0 ?? s.rot, dr = ((pr - r0 + 540) % 360) - 180;
        const dx0 = x0 - bx, dy0 = y0 - by, lx0 = dc * dx0 + ds * dy0, ly0 = -ds * dx0 + dc * dy0;
        const phi = (s.fly.phi0 ?? (s.fly.open ? Math.PI : 0)) * (1 - smooth(u / 0.42));
        const halfSpan = hinged(s) ? 0 : s.w * 0.5 * Math.abs(Math.sin(phi));
        const yawDeg = r0 + dr * smooth(u / 0.44);
        // Brake at the mouth. guideReturn takes over from the rendered pose, including any collision deflection.
        const v = clamp(u / 0.58), dv = 1 / (0.58 * gDur), w = smooth(v), dw = 6 * v * (1 - v) * dv;
        const lx = lerp(lx0, lxM, w), vLx = (lxM - lx0) * dw, tLy = clamp(v / 0.82);
        const ly = lerp(ly0, 0, smooth(tLy)), vLy = -ly0 * 6 * tLy * (1 - tLy) * dv / 0.82;
        const bell = 16 * v * v * (1 - v) * (1 - v), dbell = 32 * v * (1 - v) * (1 - 2 * v) * dv;
        const tz = Math.max(lerp(z0, zM, w) + 16 * k * bell, zBase + halfSpan + 4 * k);
        const vzT = (zM - z0) * dw + 16 * k * dbell;
        const tx = bx + dc * lx - ds * ly, ty = by + ds * lx + dc * ly;
        const vxT = dc * vLx - ds * vLy, vyT = ds * vLx + dc * vLy;
        drivePose(b, world.g, h, tx, ty, tz, (yawDeg * Math.PI) / 180, phi, 0, 0, 1350, 74, 280, 34, 1150, 68, vzT, vxT, vyT);
      }
      continue;
    }
    b.noPair = false; b.noCardPair = false;
    if (b.held && desk.probeKey !== s.key) { b.held = false; world.wake(b); }
    if (s.motion.k === 'fall' && (b.sleep || (b.touch && Math.hypot(b.v[0], b.v[1], b.v[2]) < 12 * k && Math.hypot(b.w[0], b.w[1], b.w[2]) < 0.3))) setMotion(s, REST);
    if (s.motion.k === 'drag' && s.motion.target) {
      b.grab = null; world.wake(b);
      const dtg = s.motion.target, sn = smooth(s.snap || 0), d = sn > 0 && desk.dealing ? pageDeck(s.region) : null;
      const [tx, ty] = desk.unproj(s.region, dtg.cx, dtg.cy, b.x[2]);
      const sway = clamp(b.v[0] * 0.000045, -0.045, 0.045), yaw = dtg.yaw + sway;
      const zLift = zBase + T.lift;
      const tiltX = clamp(-b.v[1] * 0.00014, -0.1, 0.1), tiltY = clamp(b.v[0] * 0.00014, -0.1, 0.1);
      const vxF = (dtg.vx || 0) * 0.45, vyF = (dtg.vy || 0) * 0.45;
      if (s.pulling) {
        const pd = pageDeck(s.region);
        if (!pd) { s.pulling = false; }
        else {
          const { W: bW, D: bD } = boxDims(pd), pw = Math.min(s.w, s.h);
          const bx = pd.body ? pd.body.x[0] : pd.x, by = pd.body ? pd.body.x[1] : (pd.spotY ?? pd.y);
          const da = (pd.rot * Math.PI) / 180, dc = Math.cos(da), ds = Math.sin(da);
          const rawX = tx + (dtg.ox || 0), rawY = ty + (dtg.oy || 0);
          const lxRaw = dc * (rawX - bx) + ds * (rawY - by), lyRaw = -ds * (rawX - bx) + dc * (rawY - by);
          const lxPile = -bW * 0.5 + pw * 0.5 - 3.5 * k, lxClear = -bW * 0.5 - pw * 0.5 - 12 * k;
          const lx = Math.min(lxPile, lxRaw);
          const uOut = clamp((lxPile - lx) / Math.max(1, lxPile - lxClear), 0, 1);
          s.pullU = uOut;
          if (uOut >= 1) {
            s.pulling = false;
            dtg.ox = b.x[0] - tx; dtg.oy = b.x[1] - ty;
            dtg.lx = 0; dtg.ly = 0;
          } else {
            b.noPair = true;
            const freeT = smooth(clamp((uOut - 0.72) / 0.28));
            const ly = lyRaw * freeT;
            const railX = bx + dc * lx - ds * ly, railY = by + ds * lx + dc * ly;
            const zIn = Math.min(bD * 0.44, 16 * k), zCur = lerp(zIn, zLift, smooth(clamp((uOut - 0.80) / 0.20)));
            const stackYaw = ((pd.rot + (s.w >= s.h ? 90 : 0)) * Math.PI) / 180;
            const dY = Math.atan2(Math.sin(yaw - stackYaw), Math.cos(yaw - stackYaw));
            drivePose(b, world.g, h, railX, railY, zCur, stackYaw + dY * freeT, 0, tiltX * freeT, tiltY * freeT,
              3400, 116, 1100, 66, 920, 61, 0, vxF, vyF * freeT);
            continue;
          }
        }
      }
      if (dtg.ox || dtg.oy) {
        const decay = Math.exp(-9 * h);
        dtg.ox = (dtg.ox || 0) * decay; dtg.oy = (dtg.oy || 0) * decay;
      }
      const sgnX = !hinged(s) && s.flipTo ? -1 : 1;
      const cxT = tx + (dtg.ox || 0) - (Math.cos(yaw) * sgnX * dtg.lx - Math.sin(yaw) * dtg.ly);
      const cyT = ty + (dtg.oy || 0) - (Math.sin(yaw) * sgnX * dtg.lx + Math.cos(yaw) * dtg.ly);
      if (d && sn > 0.01) {
        const [mx, my, mr] = desk.mouthPose(d, d.pile.length, s);
        const phi = basePhi * (1 - sn), bD = boxDims(d).D, lt = d.lidT || 0;
        const zMouth = Math.max(pileZ3(d, d.pile.length, d.pile.length + 1) + 5 * k, zBase + s.w * 0.5 * Math.abs(Math.sin(phi)) + 4 * k) + lt * (bD + 16 * k);
        const mrRad = (mr * Math.PI) / 180, dYaw = Math.atan2(Math.sin(mrRad - yaw), Math.cos(mrRad - yaw));
        drivePose(b, world.g, h, lerp(cxT, mx, sn), lerp(cyT, my, sn), lerp(zLift, zMouth, sn),
          yaw + dYaw * sn, phi, tiltX * (1 - sn), tiltY * (1 - sn), 2200, 94, 720, 54, 720, 54, 0, vxF * (1 - sn), vyF * (1 - sn));
      } else {
        drivePose(b, world.g, h, cxT, cyT, zLift, yaw, basePhi, tiltX, tiltY, 3400, 116, 1100, 66, 780, 56, 0, vxF, vyF);
      }
      continue;
    }
    if (b.grab) b.grab = null;
    const m = s.motion;
    if (m.k === 'nudge') {
      world.wake(b);
      const held = performance.now() < m.until;
      if (!held && (Math.hypot(m.tx - b.x[0], m.ty - b.x[1]) < 1.5 || (m.t += h) > 0.6)) {
        setMotion(s, { k: 'fall' });
      } else {
        drivePose(b, world.g, h, m.tx, m.ty, held ? zBase + 0.3 * T.lift : -1, (s.rot * Math.PI) / 180, basePhi * (1 - smooth(s.snap || 0)), 0, 0, 560, 46, 300, 35, 420, 40);
      }
      continue;
    }
    if (s.flipActive) {
      world.wake(b);
      const dur = Math.max(0.15, T.flipS * (s.flipTo ? 1 : MOTION.exit));
      const u = (s.flipU = Math.min(1, (s.flipU || 0) + h / dur));
      const eRot = smooth(clamp((u - 0.12) / 0.76));
      const yaw = (lerp(s.rotFrom, s.rotTo, eRot) * Math.PI) / 180;
      const phi = lerp(s.flipFrom ?? 0, s.flipTo * Math.PI, eRot);
      const peak = Math.max(T.lift, s.w * 0.5) + 48 * k;
      let bell = 1, vzT = 0;
      if (u < 0.26) { const t = u / 0.26; bell = smooth(t); vzT = (peak * 6 * t * (1 - t)) / (0.26 * dur); }
      else if (u > 0.74) { const t = (u - 0.74) / 0.26; bell = 1 - smooth(t); vzT = -(peak * 6 * t * (1 - t)) / (0.26 * dur); }
      drivePose(b, world.g, h, s.flipX ?? b.x[0], s.flipY ?? b.x[1], zBase + peak * bell, yaw, phi, 0.04 * bell, 0, 620, 50, 1400, 75, 920, 61, vzT);
      if (u >= 1) s.flipActive = false;
      continue;
    }
    if (s.hoverOn && s.motion.k !== 'fall') {
      world.wake(b);
      const sgn = b.R[8] < 0 ? -1 : 1;
      const [ax, ay, aYaw, az, tx0, ty0] = (s.hoverAnchor ??= [b.x[0], b.x[1], Math.atan2(-b.R[1], b.R[4]), Math.min(b.x[2], zBase + 10 * k), -b.R[5] * sgn, b.R[2] * sgn]);
      const hx = desk.mouse && !desk.probing ? clamp((desk.mouse.x + cam.x - b.x[0]) / Math.max(s.w * 0.5, 1), -1, 1) * 0.052 : 0;
      const hy = desk.mouse && !desk.probing ? clamp((desk.mouse.y - b.x[1]) / Math.max(s.h * 0.5, 1), -1, 1) * 0.052 : 0;
      drivePose(b, world.g, h, ax, ay, Math.max(zBase, az) + 0.12 * T.lift, aYaw, basePhi, tx0 + hx, ty0 + hy, 360, 38, 440, 42, 540, 46);
      stepDeskPlane(s, b, world, h, k);
      continue;
    }
    if (!s.hoverOn && s.hoverAnchor) { s.hoverAnchor = null; world.wake(b); }
    if (hinged(s) && s.noteSplit && !b.sleep) {
      const curYaw = Math.atan2(-b.R[1], b.R[4]);
      b.v[2] += ((zBase - b.x[2]) * 680 + world.g - b.v[2] * 48) * h;
      targetQuat(curYaw, 0, 0, 0, QT);
      driveQuat(b, QT, 720, 52, h);
    }
    if (!b.sleep) {
      const sp2D = Math.hypot(b.v[0], b.v[1]), airborne = !b.touch && b.x[2] > zBase + 3 * k;
      if (!airborne && sp2D < 6 * k && Math.hypot(b.w[0], b.w[1], b.w[2]) < 0.25) {
        b.v[0] *= 0.82; b.v[1] *= 0.82; b.w[2] *= 0.82;
      } else {
        const drag = Math.exp((airborne ? -1.8 : -4.2) * h);
        b.v[0] *= drag; b.v[1] *= drag;
      }
      if (airborne) {
        const curYaw = Math.atan2(-b.R[1], b.R[4]), clampYaw = clamp((curYaw * 180) / Math.PI, -ANGLE.max, ANGLE.max) * (Math.PI / 180);
        targetQuat(lerp(curYaw, clampYaw, 0.25), basePhi, 0, 0, QT);
        driveQuat(b, QT, 160, 25, h);
      }
    }
    stepDeskPlane(s, b, world, h, k);
  }
}

const POSE = new Float64Array(3), QUAT = new Float64Array(4), FPOS = new Float64Array(3), FQUAT = new Float64Array(4);
const lidStates = new WeakMap<Card, { lp: NonNullable<ReturnType<typeof boxLidPose>>; opening: boolean; prevMinX: number }>();
const N_FLAP = 4;
function dropFlaps(s: Card, world: World) {
  if (!s.flaps) return;
  for (const fb of s.flaps) world.remove(fb);
  s.flaps = null;
}
// Every teardown of a card's body goes through here: its note flaps go with it, and nothing it was doing outlives it.
function releaseBody(s: Card) {
  const world = desk.phys?.world;
  if (world) { dropFlaps(s, world); if (s.body) world.remove(s.body); }
  Object.assign(s, { body: null, flaps: null, noteSplit: false, wasAwake: false });
  if (s.motion.k === 'fall' || s.motion.k === 'nudge') setMotion(s, REST);
}
function noteBodyShape(s: Card, W: number, H: number, D: number, split: boolean) {
  if (!split) return boxShape(W, H, D, Math.min(W, H) / 4);
  const sh = desk.STRIP * (s.k || 1);
  return boxShape(W, sh, D, Math.min(W, sh) / 2, (sh - H) / 2);
}
function addBody(world: World, sh: ReturnType<typeof boxShape>, m: number, x: number, y: number, z: number, q: Float64Array, vx = 0, vz = 0, friction = T.friction, damp = 12) {
  const b = world.add({ points: sh.points, bound: sh.bound, sdf: sh.sdf, mass: m, inertia: sh.inertia(m), friction, bounce: T.bounce, damp, x: [x, y, z], q, v: [vx, 0, vz] });
  b.pairFriction = CARD_PAIR_MU;
  return b;
}
const sortedSources: Card[] = [];
function syncBodies(advDt = 0) {
  const P = desk.phys;
  if (!P) return;
  const { world } = P, k = desk.view.k, on = !desk.view.phone && !!desk.gpu && !reduced;
  const underTurn = (x: number, y: number, r: number) => turn.on && -(x - (turn.from + 1) * desk.view.w) * Math.cos(turn.a) - (y - desk.view.h) * Math.sin(turn.a) - r > turn.d;
  sortedSources.length = sources.length;
  for (let i = 0; i < sources.length; i++) sortedSources[i] = sources[i];
  sortedSources.sort((a, b) => a.z - b.z);
  for (const s of sortedSources) {
    const d = pageDeck(s.region), { W, H, D } = dims(s), x = s.x, y = s.y, a = (s.rot * Math.PI) / 180;
    const activePage = turn.on && s.region === turn.from;
    const incomingReady = turn.on && s.region === turn.to && !!turn.arrived && !(s.more && (s.wait || 0) > 0);
    const want = !!s.tossed || (on && !!d && !!s.w && (activePage || incomingReady || (!turn.on && s.region === desk.page && !(s.more && (s.wait || 0) > 0) && !underTurn(x, y, Math.hypot(W, H) / 2))) && onDesk(s));
    const split = hinged(s) && !!s.ch && !s.fly && !s.deck && !s.tossed;
    const expBound = split ? noteBodyShape(s, W, H, D, true).bound : Math.hypot(W, H, D) / 2;
    if (s.body && (!want || (!s.tossed && !s.more && !!s.noteSplit === split && Math.abs(s.body.bound - expBound) > 1e-4))) {
      releaseBody(s);
    }
    if (!want || s.tossed) { if (s.flaps) dropFlaps(s, world); continue; }
    if (desk.probeKey === s.key) {
      dropFlaps(s, world);
      POSE.set([x, y, D / 2 + s.lift * T.lift]);
      targetQuat(a, hinged(s) ? 0 : s.flipTo * Math.PI, 0, 0, QUAT);
      s.body ||= addBody(world, boxShape(W, H, D, Math.min(W, H) / 4), mass(s), x, y, POSE[2], QUAT, 0, 0, T.friction, 10);
      world.hold(s.body, POSE, QUAT);
      continue;
    }
    if (s.more) {
      const lp = boxLidPose(s);
      if (!s.body) {
        const sh = hollowBoxShape(W, H, D, 20 * k);
        targetQuat(a, 0, 0, 0, QUAT);
        s.body = addBody(world, sh, mass(s), s.spot + s.bx.at, s.spotY ?? y, D / 2, QUAT, 0, 0, T.friction, 10);
        s.body.isBox = true;
        s.body.sleep = s.bx.t >= 1;
      }
      if (lp) {
        const dLid = (s.lidT || 0) - (s.lidPrev ?? (s.lidT || 0));
        s.lidPrev = s.lidT || 0;
        let state = lidStates.get(s);
        if (!state || !s.flaps) {
          state = { lp, opening: false, prevMinX: lp.minX };
          lidStates.set(s, state);
          const fm = mass(s) * 0.012, maxR = Math.hypot(lp.hw + D + lp.flapW, lp.hh, lp.hd + lp.flapW) + 4 * k;
          const lidSdf = (n: Float64Array) => {
            const cur = state!.lp, x = n[0], yy = n[1], z = n[2], prev = n[3], tw = 0.8 * k, hh = cur.hh;
            let bestD = Infinity, bvx = 0, bvz = 1;
            const seg = (ax: number, az: number, bx1: number, bz1: number) => {
              const dx = bx1 - ax, dz = bz1 - az, L2 = dx * dx + dz * dz;
              const t = L2 > 1e-6 ? clamp(((x - ax) * dx + (z - az) * dz) / L2) : 0;
              const vx = x - (ax + t * dx), vz = z - (az + t * dz), d2 = Math.hypot(vx, vz);
              if (d2 < bestD) { bestD = d2; bvx = vx; bvz = vz; }
            };
            seg(cur.x0, cur.z0, cur.x1, cur.z1);
            seg(cur.x1, cur.z1, cur.x2, cur.z2);
            const qxz = bestD - tw, qy = Math.abs(yy) - hh;
            if (cur.minX < -cur.hw - 0.5 && x < -cur.hw + tw && x > cur.minX - 0.5 && Math.abs(yy) < hh + tw) {
              let zCeil = -1e9;
              if (cur.x1 < cur.x0 - 0.5 && x >= cur.x1) zCeil = cur.z0 + clamp((x - cur.x0) / (cur.x1 - cur.x0)) * (cur.z1 - cur.z0);
              else if (cur.x2 < cur.x1 - 0.5) zCeil = cur.z1 + clamp((x - cur.x1) / (cur.x2 - cur.x1)) * (cur.z2 - cur.z1);
              const touched = qxz <= 0.4 || z >= zCeil - tw - 1.5;
              if (zCeil > -1e8 && z < zCeil + tw + (prev === -1 ? 4 : 0.5) && ((state!.opening && prev !== 1 && touched) || (prev === -1 && cur.lt > 0.002))) {
                const dxOut = x - cur.minX, dyOut = hh - Math.abs(yy);
                if (dyOut < dxOut && dyOut < 10 * k) {
                  n[0] = 0; n[1] = (Math.sign(yy) || 1) * 0.98; n[2] = 0.2; n[3] = -Math.max(0.1, dyOut); n[4] = -1;
                } else {
                  n[0] = -0.98; n[1] = 0; n[2] = 0.2; n[3] = -Math.min(Math.max(0.1, dxOut), 10 * k); n[4] = -1;
                }
                return;
              }
            }
            if (qxz > 0 || qy > 0) {
              const mx = Math.max(qxz, 0), my = Math.max(qy, 0), dl = Math.hypot(mx, my) || 1;
              const inv = bestD > 1e-5 ? 1 / bestD : 0, nxz = bestD > 1e-5 ? bvx * inv : 0, nzz = bestD > 1e-5 ? bvz * inv : 1;
              n[0] = (mx / dl) * nxz; n[1] = (my / dl) * (Math.sign(yy) || 1); n[2] = (mx / dl) * nzz; n[3] = dl; n[4] = 1;
            } else if (qxz >= qy) {
              const inv = bestD > 1e-5 ? 1 / bestD : 0;
              n[0] = bestD > 1e-5 ? bvx * inv : 0; n[1] = 0; n[2] = bestD > 1e-5 ? bvz * inv : 1; n[3] = qxz; n[4] = 1;
            } else {
              n[0] = 0; n[1] = Math.sign(yy) || 1; n[2] = 0; n[3] = qy; n[4] = 1;
            }
          };
          const fb = world.add({ points: new Float64Array(0), bound: maxR, sdf: lidSdf, mass: fm, inertia: [fm * 100, fm * 100, fm * 100], friction: 0.2, bounce: 0.04, damp: 8, x: s.body.x, q: s.body.q });
          fb.pairFriction = CARD_PAIR_MU; fb.isBox = true; fb.ignore = s.body; world.hold(fb, s.body.x, s.body.q);
          s.flaps = [fb];
        } else {
          const fb = s.flaps[0];
          state.lp = lp; state.opening = dLid < -1e-5; state.prevMinX = lp.minX;
          if (Math.abs(dLid) > 1e-5 || !s.body.sleep || s.body.moved) {
            world.move(fb, s.body.x, s.body.q, advDt);
            if (Math.abs(dLid) > 1e-5) {
              fb.held = true; fb.sleep = false; fb.still = 0; fb.moved = true;
            }
          } else if (!fb.sleep) {
            world.hold(fb, s.body.x, s.body.q);
          }
        }
      }
      continue;
    }
    if (!s.body) {
      targetQuat(a, hinged(s) ? 0 : s.flipTo * Math.PI, 0, 0, QUAT);
      s.body = addBody(world, noteBodyShape(s, W, H, D, split), mass(s), x, y, D / 2, QUAT);
      s.body.sleep = !s.fly; s.noteSplit = split;
    } else if (!!s.noteSplit !== split) {
      const m = mass(s), sh = noteBodyShape(s, W, H, D, split);
      world.update(s.body, { points: sh.points, bound: sh.bound, mass: m, inertia: sh.inertia(m) });
      s.body.sdf = sh.sdf; s.noteSplit = split;
    }
    if (!split) {
      dropFlaps(s, world);
    } else {
      const c = s.ch!, nk = s.k || 1, yh = desk.STRIP * nk - H / 2, L = (H / nk - desk.STRIP) * nk, segL = L / N_FLAP;
      const bx = s.body.x, bR = s.body.R, bq = s.body.q, flapD = Math.max(D, 2.2 * k);
      const setSegPose = (y0: number, z0: number, y1: number, z1: number) => {
        const ym = 0.5 * (y0 + y1), zm = 0.5 * (z0 + z1), al = Math.atan2(z1 - z0, y1 - y0), ca = Math.cos(al * 0.5), sa = Math.sin(al * 0.5);
        FPOS.set([bx[0] + bR[1] * ym + bR[2] * zm, bx[1] + bR[4] * ym + bR[5] * zm, bx[2] + bR[7] * ym + bR[8] * zm]);
        FQUAT.set([bq[0] * ca - bq[1] * sa, bq[0] * sa + bq[1] * ca, bq[2] * ca + bq[3] * sa, bq[3] * ca - bq[2] * sa]);
      };
      if (!s.flaps) {
        const fm = mass(s) / N_FLAP, fsh = boxShape(W, segL + 1.5 * k, flapD, Math.min(W, segL) / 2), dir0 = c.x[2 * c.n] < 0 ? -1 : 1;
        s.flaps = Array.from({ length: N_FLAP }, (_, seg) => {
          setSegPose(yh + dir0 * seg * segL, 0, yh + dir0 * (seg + 1) * segL, 0);
          const fb = addBody(world, fsh, fm, FPOS[0], FPOS[1], FPOS[2], FQUAT, 0, 0, T.friction, 8);
          fb.bounce = 0.08; fb.ignore = s.body!; world.hold(fb, FPOS, FQUAT);
          return fb;
        });
      }
      for (let seg = 0; seg < N_FLAP; seg++) {
        const j0 = Math.round((seg * c.n) / N_FLAP), j1 = Math.round(((seg + 1) * c.n) / N_FLAP);
        setSegPose(yh + c.x[2 * j0] * nk, c.x[2 * j0 + 1] * nk + (j0 ? 0.8 : 0), yh + c.x[2 * j1] * nk, c.x[2 * j1 + 1] * nk + 0.8);
        world.move(s.flaps[seg], FPOS, FQUAT, advDt);
      }
    }
  }
}

function spawnCardBody(s: Card, x: number, y: number, z: number, yawRad: number, phi: number, vx: number, vz: number, friction = T.friction, damp = 12) {
  const { world } = throwWorld(), { W, H, D } = dims(s);
  releaseBody(s);
  targetQuat(yawRad, phi, 0, 0, QUAT);
  s.body = addBody(world, boxShape(W, H, D, Math.min(W, H) / 4), mass(s), x, y, z, QUAT, vx, vz, friction, damp);
  world.wake(s.body);
}

// Rotate a card upright in the box's local frame, preserving the box's pitch and roll.
const deckQ = new Float64Array(4);
const reservedCount = (d: Card) => sources.reduce((n, o) => o.fly?.in && o.fly.deck === d ? n + 1 : n, d.pile.length);
function stackRotation(s: Card) {
  const [w, x, y, z] = deckQ;
  if (s.w < s.h) { QUAT.set(deckQ); return; }
  const c = Math.SQRT1_2;
  QUAT[0] = (w - z) * c; QUAT[1] = (x + y) * c; QUAT[2] = (y - x) * c; QUAT[3] = (z + w) * c;
}

// Once the card reaches the guide, first center it outside the box, then slide it down its reserved slot.
// A collision on approach increases the centering time. The lid must be fully open before capture.
function guideReturn(s: Card, f: InFlight) {
  const b = s.body, d = f.deck, k = desk.view.k, world = desk.phys?.world;
  if (!b || !world || !d.body || d.lidT > 0 || (!f.poised && flights.t < f.at + 0.58 * f.dur)) return false;
  world.pose(d.body, POS, ROT, deckQ);
  const { W, D } = boxDims(d), idx = f.slotIdx, half = Math.min(s.w, s.h) / 2;
  const mouth = -W / 2 - half - 14 * k;
  const slot = -W / 2 + half - (3.5 + idx * 3.2 + (d.peekT || 0) * 11) * k;
  const z = pileZ3(d, idx, reservedCount(d)) - D / 2;
  stackRotation(s);
  if (!f.guide) {
    const pos = new Float64Array(3), q = new Float64Array(4);
    world.pose(b, pos, PROT_GUIDE, q);
    for (let i = 0; i < 3; i++) POSE[i] = pos[i] - POS[i] - ROT[i * 3] * mouth - ROT[i * 3 + 2] * z;
    const distance = Math.hypot(...POSE);
    f.guide = { pos, q, at: flights.t, duration: clamp(distance / (1400 * k), 0.075, 0.45) };
    b.noPair = true;
  }
  const { pos, q, at, duration } = f.guide, t = flights.t - at, align = smooth(t / duration);
  const slide = smooth((t - duration) / Math.max(0.16, f.dur * 0.42));
  const x = lerp(mouth, slot, slide);
  for (let i = 0; i < 3; i++) POSE[i] = lerp(pos[i], POS[i] + ROT[3 * i] * x + ROT[3 * i + 2] * z, align);
  const sign = q[0] * QUAT[0] + q[1] * QUAT[1] + q[2] * QUAT[2] + q[3] * QUAT[3] < 0 ? -1 : 1;
  for (let i = 0; i < 4; i++) QUAT[i] = lerp(q[i], sign * QUAT[i], align);
  const norm = Math.hypot(...QUAT);
  for (let i = 0; i < 4; i++) QUAT[i] /= norm;
  world.hold(b, POSE, QUAT);
  f.inside = slide >= 0.35;
  return slide === 1;
}
const PROT_GUIDE = new Float64Array(9);

function launchFlightBody(s: Card, slotIdx = 0, pileCount = 1) {
  const { D } = dims(s), k = desk.view.k;
  if (s.fly) {
    if (s.body) {
      s.fly.x0 = s.body.x[0]; s.fly.y0 = s.body.x[1];
      s.fly.r0 = (Math.atan2(-s.body.R[1], s.body.R[4]) * 180) / Math.PI;
      if (s.fly.in) {
        s.fly.z0 = s.body.x[2];
        s.fly.phi0 = hinged(s) ? 0 : Math.atan2(-s.body.R[6], s.body.R[8]);
      }
    } else {
      s.fly.x0 ??= s.x; s.fly.y0 ??= s.y; s.fly.r0 ??= s.rot;
      if (s.fly.in) { s.fly.z0 = D / 2 + s.lift * T.lift; s.fly.phi0 = s.fly.open ? Math.PI : 0; }
    }
    const d = s.fly.deck, { W: bW, D: bD } = boxDims(d), pw = Math.min(s.w, s.h);
    const bx = d.body ? d.body.x[0] : d.x, by = d.body ? d.body.x[1] : (d.spotY ?? d.y);
    const da = (d.rot * Math.PI) / 180, dc = Math.cos(da), ds = Math.sin(da);
    const lx0 = dc * ((s.fly.x0 ?? s.x) - bx) + ds * ((s.fly.y0 ?? s.y) - by);
    if (s.fly.out) {
      const lxE = -bW * 0.5 - pw * 0.5 - 8 * k, dSlide = Math.min(-8 * k, lxE - lx0);
      const xE = bx + dc * lxE, yE = by + ds * lxE;
      const sk = Math.max(k, 0.5), t1 = clamp((-dSlide) / (2000 * sk), 0.04, 0.14);
      const t2 = clamp(0.20 + Math.hypot(s.fly.x - xE, s.fly.y - yE) / (2100 * sk), 0.24, 0.54);
      s.fly.dur ??= t1 + t2;
    } else {
      const ly0 = -ds * ((s.fly.x0 ?? s.x) - bx) + dc * ((s.fly.y0 ?? s.y) - by);
      const [, , pr] = pilePose(d, slotIdx, s), dr = Math.abs((((pr - (s.fly.r0 ?? s.rot)) + 540) % 360) - 180);
      s.fly.poised = (d.lidT || 0) < 0.2 && lx0 <= -bW * 0.5 - pw * 0.4 && Math.abs(ly0) <= 14 * k && (s.fly.z0 ?? 0) <= bD - 4 * k && dr < 10 && Math.abs(s.fly.phi0 ?? 0) < 0.25;
    }
    s.fly.slotIdx = slotIdx;
  }
  if (!s.body) {
    const phi0 = s.fly?.out ? 0 : !hinged(s) && s.face > 0.5 ? Math.PI : 0;
    const z0 = s.fly?.out && s.fly.deck ? pileZ3(s.fly.deck, slotIdx, pileCount) : D / 2 + s.lift * T.lift;
    if (s.fly?.out) s.fly.z0 = z0;
    spawnCardBody(s, s.x, s.y, z0, (s.rot * Math.PI) / 180, phi0, 0, 0);
  } else {
    s.body.held = false;
    throwWorld().world.wake(s.body);
  }
}

function spawnPulledBody(s: Card, px: number, py: number, pr: number, slotIdx = 0, pileCount = 1) {
  const d = pageDeck(s.region), z0 = d ? pileZ3(d, slotIdx, pileCount) : 10 * desk.view.k;
  spawnCardBody(s, px, py, z0, (pr * Math.PI) / 180, 0, 0, 0);
  if (s.body) s.body.noPair = true;
}

const markTossed = (s: Card) => Object.assign(s, { tossed: true, tossedT: 0, fade: 0, eat: 0, exit: null });
function unpinPage(region: number) {
  if (desk.view.phone || !desk.dealing) return;
  const { world } = throwWorld(), k = desk.view.k;
  for (const s of sources) if (s.tossed && s.region !== region) finishTossed(s);
  syncBodies();
  const d = pageDeck(region);
  if (d && d.body) {
    const prevLid = d.lidT || 0, prevPeek = d.peekT || 0;
    world.pose(d.body, POS, ROT, deckQ);
    const bx = POS[0], by = POS[1], bz = Math.min(POS[2], 1200);
    const { W: bW, H: bH, D: bD } = boxDims(d), stacked = d.pile.splice(0), n = Math.max(1, stacked.length);
    dropFlaps(d, world);
    markTossed(Object.assign(d, { lidT: prevLid, peekT: 0, dropping: false, dealOnTouch: false, dirty: true }));
    const lp = boxLidPose(d);
    if (lp) {
      const sh = hollowBoxShape(bW, bH, bD, 20 * k), m = mass(d), extra: number[] = [];
      for (const [lx, lz] of [[0.5 * (lp.x0 + lp.x1), 0.5 * (lp.z0 + lp.z1)], [lp.x1, lp.z1], [0.5 * (lp.x1 + lp.x2), 0.5 * (lp.z1 + lp.z2)], [lp.x2, lp.z2]]) {
        for (const ly of [-lp.hh, -0.5 * lp.hh, 0, 0.5 * lp.hh, lp.hh]) extra.push(lx, ly, lz);
      }
      const pts = new Float64Array(sh.points.length + extra.length);
      pts.set(sh.points); pts.set(extra, sh.points.length);
      const bound = Math.hypot(Math.max(lp.hw, Math.abs(lp.minX)), lp.hh, Math.max(lp.hd, Math.abs(lp.z1), Math.abs(lp.z2)));
      world.update(d.body, { points: pts, bound, mass: m, inertia: sh.inertia(m) });
    }
    d.body.held = false; d.body.friction = 0.04; world.wake(d.body);
    stacked.forEach((s, idx) => {
      const pw = Math.min(s.w, s.h);
      const peek = (3.5 + idx * 3.2 + prevPeek * 11) * k * (1 - prevLid);
      const lx = -bW / 2 + pw / 2 - peek + 1.5 * k * prevLid;
      const lz = -bD / 2 + pileZ3(d, idx, n);
      const cx = bx + ROT[0] * lx + ROT[2] * lz, cy = by + ROT[3] * lx + ROT[5] * lz, cz = bz + ROT[6] * lx + ROT[8] * lz;
      stackRotation(s);
      releaseBody(s);
      const { W, H, D } = dims(s);
      s.body = addBody(world, boxShape(W, H, D, Math.min(W, H) / 4), mass(s), cx, cy, cz, QUAT, 0, 0, 0.03, 1.5);
      s.body!.noCardPair = true;
      unstow(s); markTossed(s);
    });
  }
  for (const s of sources) {
    if (s.region !== region || s.more || s.lid || s.deck || s.fly || s.gone || s.motion.k === 'drag' || !s.body) continue;
    Object.assign(s, { ch: null, flipActive: false, hoverOn: false, hoverAnchor: null }); setMotion(s, REST);
    s.el.classList.remove('turning');
    dropFlaps(s, world);
    if (s.noteSplit) {
      const { W, H, D } = dims(s), m = mass(s), sh = boxShape(W, H, D, Math.min(W, H) / 4);
      world.update(s.body, { points: sh.points, bound: sh.bound, mass: m, inertia: sh.inertia(m) });
      s.body.sdf = sh.sdf; s.noteSplit = false;
    }
    s.body.held = false; s.body.friction = 0.04; s.body.noCardPair = true; markTossed(s);
  }
}

function bodyPose(s: Card, pos: Float64Array, rot: Float64Array) {
  const P = desk.phys;
  if (!P || !s.body || s.lid || s.deck || (s.fly?.out && !s.fly.launched) || (!s.more && s.body.held && !s.fly && desk.probeKey !== s.key)) {
    if (!s.more) return false;
    const a = (s.rot * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
    pos.set([s.x, s.y, boxDims(s).D / 2]); rot.set([c, -sn, 0, sn, c, 0, 0, 0, 1]);
    return true;
  }
  P.world.pose(s.body, pos, rot);
  return true;
}

const eats = (s: Card) => !T.leftover && s.kind !== 'deck';
const eaten = (s: Card) => (s.tossed ? s.eat || 0 : 0);
const outside = (x0: number, y0: number, x1: number, y1: number) => x0 > desk.view.w || x1 < 0 || y1 < 0 || y0 > (desk.view.phone ? desk.view.docH : desk.view.h);

// The screen points of a W x H x D block at s's body pose, reaching xPad further left (an open lid); the pose's
// height is capped at zCap.
function screenCorners(s: Card, W: number, H: number, D: number, xPad: number, zCap = Infinity) {
  bodyPose(s, POS, ROT);
  const ox = s.region * desk.view.w, [ex, ey] = eyeOf(), cz = Math.min(POS[2], zCap), pts: [number, number][] = [];
  for (const lx of [-W / 2 - xPad, W / 2]) for (const ly of [-H / 2, H / 2]) for (const lz of [-D / 2, D / 2]) {
    pts.push(project(ex, ey, POS[0] - ox + ROT[0] * lx + ROT[1] * ly + ROT[2] * lz, POS[1] + ROT[3] * lx + ROT[4] * ly + ROT[5] * lz, cz + ROT[6] * lx + ROT[7] * ly + ROT[8] * lz));
  }
  return pts;
}

function tossedHull(s: Card) {
  const { W, H, D } = dims(s);
  return hull(screenCorners(s, W, H, D, s.more ? (lidOf(s)?.w || 0) : 0, 1200));
}

function finishTossed(s: Card) {
  s.tossed = false; s.fade = 0; s.eat = 0; s.exit = null; s.dirty = true;
  releaseBody(s);
  if (s.more) { resetBox(s); s.gone = s.region !== desk.page; if (!s.gone) moveDeck(s); }
  else pileUp(s.region);
}

function stepThrows(dt: number) {
  const P = desk.phys;
  if (!P) return;
  const { world, sheet } = P, k = desk.view.k, w = desk.view.w, h = desk.view.phone ? desk.view.docH : desk.view.h;
  world.g = T.gravity * k;
  const reg = desk.view.phone ? 0 : turn.on ? turn.from : desk.page;
  const curD = desk.view.phone ? 0 : turn.on ? turn.d : door.d, curA = turn.on ? turn.a : door.a;
  sheet.page(reg * w, w, h, k);
  const tNext = world.time + P.rem + dt;
  if (reg !== shReg) { shReg = reg; shD0 = shD1 = curD; shA0 = shA1 = curA; }
  else { shD0 = shD1; shA0 = shA1; shD1 = curD; shA1 = curA; }
  shT0 = world.time; shT1 = Math.max(world.time + 1e-5, tNext); shStart = turn.on ? turn.d0 : door.d;

  const advDt = Math.min(240, Math.max(0, Math.floor((tNext - world.time + 1e-9) * world.hz))) / world.hz;
  syncBodies(advDt);
  frameBoxes = turn.on || desk.view.phone ? null : keepOut(desk.page * w);
  const t0 = performance.now();
  world.advance(tNext);
  P.rem = tNext - world.time;
  desk.stats.throwMs = performance.now() - t0;

  const zBase = cardHD();
  for (const s of sources) {
    if (s.tossed && s.body) {
      const b = s.body, { W, H, D } = dims(s);
      s.tossedT = (s.tossedT || 0) + dt;
      bodyPose(s, POS, ROT);
      const cz = Math.min(POS[2], 1200), bot = cz - (W * Math.abs(ROT[6]) + H * Math.abs(ROT[7]) + D * Math.abs(ROT[8])) / 2;
      SURF[0] = POS[0]; SURF[1] = POS[1]; sheet.at(SURF, false, bot);
      s.fade = smooth((bot - SURF[0]) / (THROW.fadeZ * k));
      if (!turn.on) {
        if (!s.exit && (b.sleep || s.tossedT > THROW.limit)) {
          const lx = POS[0] - s.region * w, ly = POS[1];
          s.exit = [[lx, -1, 0], [w - lx, 1, 0], [ly, 0, -1], [h - ly, 0, 1]].reduce((a, q) => (q[0] < a[0] ? q : a)).slice(1);
        }
        if (s.exit && eats(s)) s.eat = clamp((s.eat || 0) + dt / THROW.eat);
      }
      const pts = tossedHull(s);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const px = pts[i][0], py = pts[i][1];
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
      }
      const sPad = (Math.hypot(s.w, s.h) * 0.6 + THROW.fadeZ * k) * (1 - (s.fade || 0));
      if (outside(minX - sPad, minY - sPad, maxX + sPad, maxY + sPad) || (s.eat || 0) >= 1) finishTossed(s);
      continue;
    }
    if (!bodyPose(s, POS, ROT) || !s.body) continue;
    const b = s.body, awake = !b.sleep || b.moved, needDom = awake || !!s.wasAwake;
    s.wasAwake = awake;
    b.friction = T.friction; b.bounce = T.bounce;
    s.x = POS[0]; s.y = POS[1];
    s.rot = (Math.atan2(-ROT[1], ROT[4]) * 180) / Math.PI;
    if (s.more) {
      if (s.dropping && s.bx.t >= 0.65 && (b.touch || POS[2] <= boxDims(s).D * 0.5 + 3 * k)) {
        s.dropping = false;
        if (s.dealOnTouch) { s.dealOnTouch = false; s.outFor = LID_WAIT; desk.drawFrom(s.region, { delay: Math.max(0.06, T.lidS * 0.6), hold: false }); }
        else desk.next();
      }
      if (needDom) { s.dirty = true; desk.redraw = true; placeDom(s); }
      continue;
    }
    s.lift = clamp(Math.max(0, POS[2] - zBase) / Math.max(T.lift, 1), 0, 2);
    if (!(hinged(s) && s.ch)) {
      s.face = ROT[8] < 0 ? 1 : 0;
      s.flip = s.flipActive ? clamp(s.flipU || 0, 0.001, 0.999) : s.flipTo;
      const nowFlipped = !s.flipActive && s.flipTo === 1 && ROT[8] < -0.7;
      if (s.el.classList.contains('flipped') !== nowFlipped) { s.el.classList.toggle('flipped', nowFlipped); placeDom(s); }
      s.el.classList.toggle('turning', !!s.flipActive);
    }
    if (s.rel < 0 && !s.deck && (!s.fly || (s.fly.out && s.fly.launched && (b.touch || (flights.t - s.fly.at > 0.82 * (s.fly.dur ?? DRAW.dur) && b.x[2] < zBase + 6 * k))))) s.rel = 0;
    if (needDom) placeDom(s);
  }
}

function moveDeck(d: Card) {
  const x = d.body ? d.x : d.spot + d.bx.at;
  if (x !== d.x || d.squash || d.squashV) { d.x = x; placeDom(d); d.dirty = true; }
  const activeFrom = turn.on && d.region === turn.from && !turn.committed;
  const activeTo = turn.on && d.region === turn.to && !!turn.arrived;
  d.gone = (d.region !== desk.page && !activeFrom && !activeTo) || (turn.on && d.region === turn.to && !turn.arrived) || (d.wait || 0) > 0;
  if (d.dirty) {
    d.dirty = false;
    d.pile.forEach((s, i) => { if (!s.fly) { [s.x, s.y, s.rot] = pilePose(d, i, s); Object.assign(s, { face: 0, z: d.z - 1 + (i + 1) * 1e-3 }); placeDom(s); } });
    const n = d.pile.length;
    if (d.said !== n) { d.said = n; d.hit.setAttribute('aria-label', n ? `Card box, ${n} card${n === 1 ? '' : 's'}. Click or pull to deal; double-click deals all` : 'Card box, empty. Click to put every card back'); }
  }
}

function stepDecks(dt: number) {
  for (const d of sources) {
    if (!d.more || desk.view.phone || !desk.dealing) continue;
    stepTally(d, dt);
    if (d.tossed || (turn.on && d.region === turn.from && turn.committed) || (turn.on && d.region === turn.to && !turn.arrived)) continue;
    if ((d.wait || 0) > 0) {
      d.wait = Math.max(0, (d.wait || 0) - dt);
      if (d.wait > 0) continue;
      d.gone = false; desk.redraw = true;
    }
    if (d.gone) continue;
    if (d.squash || d.squashV) desk.redraw = true;
    stepBox(d, dt);
    moveDeck(d);
  }
}

function overBoxScreen(d: Card, mx: number, my: number, pad: number) {
  if (!desk.gpu || desk.view.phone) return overDeck(d, mx + cam.x, my, pad);
  const bd = boxDims(d), lid = lidOf(d);
  const lidW = lid ? (1 - EASES.cubic(d.lidT || 0)) * (bd.D + Math.max(8 * (d.k || 1), lid.w - bd.t)) : 0;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [sx, sy] of screenCorners(d, bd.W, bd.H, bd.D, lidW)) {
    if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
  }
  return mx >= x0 - pad && mx <= x1 + pad && my >= y0 - pad && my <= y1 + pad;
}

function stepBox(d: Card, dt: number) {
  const b = d.bx;
  if (b.t < 1) { b.t = Math.min(1, b.t + dt / b.dur); b.at = b.from + (b.to - b.from) * b.ease(b.t); if (d.body) desk.phys?.world.wake(d.body); }
  const pk = !d.dropping && desk.mouse ? desk.pick3D?.(desk.mouse.x, desk.mouse.y) : null;
  const hitBox = !d.dropping && !!desk.mouse && ((pk?.kind === 'box' && pk.card === d) || overBoxScreen(d, desk.mouse.x, desk.mouse.y, (d.hover ? BOX.unhover : BOX.hover) * desk.view.k));
  d.hover = Number(hitBox);
  const nextPeek = lerp(d.peekT || 0, d.hover && d.pile.length > 0 ? 1 : 0, 1 - Math.exp(-dt / 0.1));
  if (Math.abs(nextPeek - (d.peekT || 0)) > 1e-3) { d.peekT = nextPeek; d.dirty = true; desk.redraw = true; }
  let busy = false, drag = false;
  for (const s of sources) {
    if (s.fly?.deck === d && (s.fly.in || flights.t < s.fly.at + 0.7 * (s.fly.dur ?? DRAW.dur))) busy = true;
    if (s.motion.k === 'drag' && s.region === d.region) drag = true;
  }
  if (busy || d.near || d.welcome || d.gatherAsk || d.drawAsk || d.focused || d.hover) d.outFor = LID_WAIT; else d.outFor -= dt;
  const open = d.outFor > 0, out = open || arriving(d) || d.pile.length > 0, to = out ? 0 : tuckAt(d) - (drag ? BOX.peek * desk.view.k : 0);
  if (b.to !== to) slideBox(d, to, MOTION.respond, out || drag ? easeOutQuart : EASES.cubic);
  const prevLid = d.lidT;
  d.lidT = d.dropping && d.outFor <= 0 ? 1 : clamp(d.lidT + (open ? -dt : dt) / T.lidS);
  if (Math.abs(d.lidT - prevLid) > 1e-4) { d.dirty = true; desk.redraw = true; }
  if (d.gatherAsk && b.t >= 1 && d.lidT === 0) { d.gatherAsk = false; d.drawAsk = null; boxGather(d); }
  else serveDraw(d);
}
const arriving = (d: Card) => !!d.dropping || (d.wait || 0) > 0;

const inBox = (s: Card, d: Card) => s.deck === d || !!(s.fly?.in && s.fly.deck === d && s.fly.inside);
function tallySetup(d: Card, atlasScale: number) {
  const { w, h } = desk.design(d), fw = w - BOX_T, fh = h - BOX_T, x = Math.round((fh - 12) * 0.13) + 8, m = measure();
  m.font = font(500, 26, 'Caveat');
  const half = m.measureText(desk.BOX_NAMES[d.region]).width / 2;
  d.tally ??= { t: 0, free: 0, gen: 0, marks: [], shown: false };
  Object.assign(d.tally, { surf: tallySurface(d.raster, atlasScale * d.k, { x, y: 19, w: Math.max(16, fw * DECK_SHOW - 4 - x), h: Math.max(16, fh / 2 - half - 27) }), dirty: true });
}
function stepTally(d: Card, dt: number) {
  const tl = d.tally;
  if (!tl?.surf) return;
  tl.t += dt;
  const n = sources.reduce((c, s) => c + Number(inBox(s, d)), 0), live = tl.marks.filter((m) => !m.gone);
  const anim = tl.shown && !reduced && d.region === desk.page && !arriving(d);
  const hand = (dur: number) => {
    if (!anim) return { start: -1e3, dur: 1e-3 };
    const start = Math.max(tl.t, tl.free), late = start - tl.t;
    tl.free = start + Math.max(0.4 * dur, dur - late);
    return { start, dur: tl.free - start };
  };
  while (live.length < n) { const m = { slot: live.length, gen: tl.gen++, gone: null, ...hand(TALLY.drawS) }; tl.marks.push(m); live.push(m); }
  while (live.length > n) live.pop()!.gone = hand(TALLY.eraseS);
  const end = (m: Mark) => (m.gone ? m.gone.start + m.gone.dur + TALLY.fadeS : m.start + m.dur);
  const kept = tl.marks.filter((m) => !m.gone || end(m) > tl.t);
  if (kept.length !== tl.marks.length) { tl.marks = kept; tl.dirty = true; }
  tl.shown = true;
  if (!tl.dirty && !kept.some((m) => end(m) > tl.t - dt)) return;
  tl.dirty = false;
  const { rect } = tl.surf;
  desk.gpu!.device.queue.writeTexture({ texture: desk.shared!.atlas!, origin: [d.atlasAt.x + rect.x, d.atlasAt.y + rect.y] }, paintTally(tl.surf, kept, tl.t, T), { bytesPerRow: rect.w * 4 }, [rect.w, rect.h]);
  desk.redraw = true;
}

return { placeDecks, releaseBody, unpinPage, arriveDeck, nearDeck, throwWorld, syncSheet, outside, BOX, resetBox, moveDeck, boxDims, boxLidPose, pileZ3, eyeOf, lidOf,
  tossedHull, tallySetup, eaten, stepDecks, stepThrows, mass, bodyPose, guideReturn, launchFlightBody, spawnPulledBody, finishTossed, overBoxScreen, commitAtD };
}
