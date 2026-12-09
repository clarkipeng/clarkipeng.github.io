import { currentDesk } from './state.ts';
import { MOTION, EASES, EYE_F, ANGLE, lerp, clamp, smooth } from './tunables.ts';
import type { Card, Ease } from './layout.ts';
import type { Edges } from './shove.ts';
import { createSheet, type Sheet } from './sheet.ts';
import { type World, type Body, createWorld, boxShape, hollowBoxShape } from './physics.ts';
import { TALLY, tallySurface, type Mark, paintTally } from './tally.ts';

export interface Phys { world: World; sheet: Sheet; rem: number }

export function mountBox() {
const desk = currentDesk();
const { sources, easeOutQuart, pageDeck, T, rollR, door, turn, BOX_T, hull, placeDom, pilePose,
  overDeck, cam, flights, DRAW, boxGather, drawMore, measure, font, reduced, hinged, pileUp } = desk;

const DECK_SHOW = 0.5, THROW = { fadeZ: 180, eat: 1.6, limit: 5.5 }, LID_WAIT = 0.3;
const lidOf = (d: Card) => (d.more ? sources.find((s) => s.lid && s.region === d.region) : undefined);
const eyeOf = () => [0.46 * desk.view.w, desk.view.phone ? scrollY + 0.55 * desk.view.h : 0.80 * desk.view.h] as const;
const boxDims = (d: Card) => { const t = BOX_T * (d.k || 1); return { t, W: d.w - t, H: d.h - t, D: t / 0.4 }; };

function placeDecks() {
  for (const s of sources) if (s.more && !desk.view.phone) {
    const t = BOX_T * (s.k || 1), sy = 0.36 * desk.view.h;
    Object.assign(s, { spot: (s.region + 1) * desk.view.w - DECK_SHOW * s.w + s.w / 2 - 0.38 * t, spotY: sy, y: sy, rot: -2, home: -2 });
    s.pile ??= []; s.lidT ??= 0; s.peekT = 0; s.wait = 0; s.dropping = s.dealOnTouch = false; s.dirty = true;
    s.bx = { at: 0, from: 0, to: 0, t: 1, dur: 1, ease: easeOutQuart };
    s.tossed = false; s.fade = 0; s.eat = 0; s.exit = null;
    s.x = s.spot;
  }
  for (const s of sources) {
    if (s.flaps) { for (const f of s.flaps) desk.phys?.world.remove(f); s.flaps = null; }
    if (s.body) { desk.phys?.world.remove(s.body); s.body = null; }
    s.noteSplit = false; s.tossed = false; s.fade = 0; s.eat = 0; s.exit = null;
    if (s.kind === 'deck') { s.el.hidden = !desk.dealing; s.gone = s.lid || !desk.dealing || s.region !== desk.page; }
  }
}

const BOX = { put: 0.3, enter: -10, keep: 28, peek: 20, hover: 48, unhover: 120 };
const tuckAt = (d: Card) => DECK_SHOW * d.w - (lidOf(d)!.w + 34 * (desk.view.cs || 1));
function slideBox(d: Card, to: number, dur: number, ease: Ease) {
  Object.assign(d.bx, { from: d.bx.at, to, t: 0, dur, ease });
  if (d.body) desk.phys?.world.wake(d.body);
}
function resetBox(d: Card) {
  Object.assign(d, { lidT: 0, peekT: 0, wait: 0, dropping: false, dealOnTouch: false, outFor: 0, gatherAsk: false, drawAsk: null });
  Object.assign(d.bx, { at: 0, from: 0, to: 0, t: 1 });
}
function arriveDeck(region: number, delay = 0, deal = false, hold = false) {
  const d = pageDeck(region);
  if (!d || desk.view.phone || !desk.dealing) return;
  if (deal) pileUp(region, true);
  if (deal && hold) {
    for (const s of sources) if (s.region === region && s.featured) s.rel = -1;
    desk.atHome(region, () => desk.holdPage(desk.sims[region]));
  }
  if (d.body) { desk.phys?.world.remove(d.body); d.body = null; }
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
  const q = desk.obb(deck, deck.spot), qx = desk.reach(q, [1, 0]), qy = desk.reach(q, [0, 1]);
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
    model: () => (turn.on && (turn.mode === 'auto' || turn.mode === 'finish') ? T.pageModel : 0),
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
  return 3.5 * k + idx * Math.min(2.2 * k, Math.max(0.5, (bD - 10 * k) / Math.max(1, n)));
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
  const r = desk.obb(s, wx, wy, (Math.atan2(-b.R[1], b.R[4]) * 180) / Math.PI), ex = desk.reach(r, [1, 0]), ey = desk.reach(r, [0, 1]);
  // Continuous soft spring-damper keeping resting cards on-screen and off navigation/corner keep-out zones.
  if (!s.hoverOn && !s.dragging && !s.falling && frameBoxes) {
    const [tx, ty] = desk.placeable(s, wx, wy, pageX0, frameBoxes);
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
  const cap = Math.min(sp, 640 * k) / sp, gain = 1 - Math.exp(-22 * h);
  b.v[0] += (pvx * cap - b.v[0]) * gain;
  b.v[1] += (pvy * cap - b.v[1]) * gain;
}

function stepForces(h: number) {
  const P = desk.phys;
  if (!P) return;
  const { world } = P, k = desk.view.k, zBase = cardHD();
  for (const s of sources) {
    const b = s.body;
    if (!b || (b.held && !s.fly) || s.deck || s.lid) continue;
    if (s.tossed) {
      if (s.exit && !eats(s)) {
        world.wake(b); b.friction = 0;
        b.v[0] += s.exit[0] * 7200 * k * h;
        b.v[1] += s.exit[1] * 7200 * k * h;
      } else if (!s.more && !b.touch) {
        const nx = b.R[2], ny = b.R[5], nz = b.R[8], vn = b.v[0] * nx + b.v[1] * ny + b.v[2] * nz, dAir = vn * 3.8 * h;
        b.v[0] -= nx * dAir; b.v[1] -= ny * dAir; b.v[2] -= nz * dAir;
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
    if (s.fly?.out && !s.fly.launched) continue;
    const basePhi = hinged(s) ? 0 : s.flipTo * Math.PI;
    if (s.fly?.launched) {
      b.grab = null; b.held = false; b.noPair = true; world.wake(b);
      const d = s.fly.deck, da = (d.rot * Math.PI) / 180, dc = Math.cos(da), ds = Math.sin(da);
      if (s.fly.out) {
        const dur = Math.max(DRAW.dur, 0.1), u = clamp((flights.t - s.fly.at) / dur);
        const w = u * u * (3 - 2 * u), dw = (6 * u * (1 - u)) / dur;
        const idx = s.fly.slotIdx ?? 0, z0 = pileZ3(d, idx);
        const x0 = s.fly.x0 ?? s.x, y0 = s.fly.y0 ?? s.y, r0 = s.fly.r0 ?? d.rot;
        const outLen = Math.min(s.w, s.h) * 1.35 + 36 * k, m0x = -dc * outLen, m0y = -ds * outLen;
        const tx = hermite(x0, s.fly.x, m0x, 0, w), ty = hermite(y0, s.fly.y, m0y, 0, w);
        const vxT = dHermite(x0, s.fly.x, m0x, 0, w) * dw, vyT = dHermite(y0, s.fly.y, m0y, 0, w) * dw;
        const bell = 16 * u * u * (1 - u) * (1 - u), dbell = (32 * u * (1 - u) * (1 - 2 * u)) / dur;
        const tz = lerp(z0, zBase, w) + 22 * k * bell, vzT = (zBase - z0) * dw + 22 * k * dbell;
        const yaw = (lerp(r0, s.fly.r, smooth(clamp((u - 0.12) / 0.76))) * Math.PI) / 180;
        const bankX = clamp(-vyT * 0.000045, -0.04, 0.04), bankY = clamp(vxT * 0.000045, -0.04, 0.04);
        drivePose(b, world.g, h, tx, ty, tz, yaw, 0, bankX, bankY, 920, 61, 920, 61, 820, 57, vzT, vxT, vyT);
      } else {
        const gDur = Math.max(s.fly.dur, 0.1), u = clamp((flights.t - s.fly.at) / gDur);
        const w = u * u * (3 - 2 * u), dw = (6 * u * (1 - u)) / gDur;
        const idx = d.pile.length, [px, py, pr] = pilePose(d, idx, s), z1 = pileZ3(d, idx, idx + 1);
        const x0 = s.fly.x0 ?? s.x, y0 = s.fly.y0 ?? s.y, r0 = s.fly.r0 ?? s.rot;
        const inLen = Math.min(s.w, s.h) * 1.3 + 28 * k, m1x = dc * inLen, m1y = ds * inLen;
        const tx = hermite(x0, px, 0, m1x, w), ty = hermite(y0, py, 0, m1y, w);
        const vxT = dHermite(x0, px, 0, m1x, w) * dw, vyT = dHermite(y0, py, 0, m1y, w) * dw;
        const phi0 = s.fly.open ? Math.PI : 0, phi = phi0 * (1 - smooth(clamp(u / 0.65)));
        const halfSpan = phi0 ? (hinged(s) ? 0 : s.w) * 0.5 * Math.abs(Math.sin(phi)) : 0;
        const bell = 16 * u * u * (1 - u) * (1 - u), dbell = (32 * u * (1 - u) * (1 - 2 * u)) / gDur;
        const tz = Math.max(lerp(zBase, z1, w) + 20 * k * bell, zBase + halfSpan + 4 * k);
        const vzT = (z1 - zBase) * dw + 20 * k * dbell;
        const yaw = (lerp(r0, pr, smooth(clamp(u / 0.82))) * Math.PI) / 180;
        drivePose(b, world.g, h, tx, ty, tz, yaw, phi, 0, 0, 1050, 65, 1050, 65, 900, 60, vzT, vxT, vyT);
      }
      continue;
    }
    if (b.held && desk.probeKey !== s.key) { b.held = false; world.wake(b); }
    b.noPair = false;
    if (s.falling && (b.sleep || (b.touch && Math.hypot(b.v[0], b.v[1], b.v[2]) < 12 * k && Math.hypot(b.w[0], b.w[1], b.w[2]) < 0.3))) s.falling = false;
    if (s.dragging && s.dragTarget) {
      b.grab = null; world.wake(b);
      const dtg = s.dragTarget, sn = smooth(s.snap || 0), d = sn > 0 ? pageDeck(s.region) : null;
      b.noPair = b.x[2] < zBase + 12 * k || sn > 0.02;
      const [tx, ty] = desk.unproj(s.region, dtg.cx, dtg.cy, b.x[2]);
      const sway = clamp(b.v[0] * 0.000045, -0.045, 0.045), yaw = dtg.yaw + sway;
      const sgnX = !hinged(s) && s.flipTo ? -1 : 1;
      const cxT = tx - (Math.cos(yaw) * sgnX * dtg.lx - Math.sin(yaw) * dtg.ly);
      const cyT = ty - (Math.sin(yaw) * sgnX * dtg.lx + Math.cos(yaw) * dtg.ly);
      const zLift = zBase + T.lift;
      const tiltX = clamp(-b.v[1] * 0.00014, -0.1, 0.1), tiltY = clamp(b.v[0] * 0.00014, -0.1, 0.1);
      if (d && sn > 0.01) {
        const [mx, my, mr] = desk.mouthPose(d, d.pile.length, s);
        const phi = basePhi * (1 - sn);
        const zMouth = Math.max(pileZ3(d, d.pile.length, d.pile.length + 1) + 6 * k, zBase + s.w * 0.5 * Math.abs(Math.sin(phi)) + 4 * k);
        drivePose(b, world.g, h, lerp(cxT, mx, sn), lerp(cyT, my, sn), lerp(zLift, zMouth, sn),
          lerp(yaw, (mr * Math.PI) / 180, sn), phi, tiltX * (1 - sn), tiltY * (1 - sn), 680, 52, 320, 36, 480, 44);
      } else {
        drivePose(b, world.g, h, cxT, cyT, zLift, yaw, basePhi, tiltX, tiltY, 680, 52, 240, 31, 440, 42);
      }
      continue;
    }
    if (b.grab) b.grab = null;
    if (s.kb) {
      world.wake(b); b.noPair = !!s.keyHeld;
      if (!s.keyHeld && Math.hypot(s.kb.tx - b.x[0], s.kb.ty - b.x[1]) < 1.5) s.kb = null;
      else drivePose(b, world.g, h, s.kb.tx, s.kb.ty, s.keyHeld ? zBase + 0.3 * T.lift : -1, (s.rot * Math.PI) / 180, hinged(s) ? 0 : Math.max(s.flipTo, smooth(s.snap || 0)) * Math.PI, 0, 0, 560, 46, 300, 35, 420, 40);
      continue;
    }
    if (s.flipActive) {
      world.wake(b); b.noPair = (s.flipU || 0) < 0.9;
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
    if (s.hoverOn && !s.falling) {
      world.wake(b);
      const sgn = b.R[8] < 0 ? -1 : 1;
      const [ax, ay, aYaw, az, tx0, ty0] = (s.hoverAnchor ??= [b.x[0], b.x[1], Math.atan2(-b.R[1], b.R[4]), Math.min(b.x[2], zBase + 10 * k), -b.R[5] * sgn, b.R[2] * sgn]);
      const hx = desk.mouse && !desk.probing ? clamp((desk.mouse.x + cam.x - b.x[0]) / Math.max(s.w * 0.5, 1), -1, 1) * 0.052 : 0;
      const hy = desk.mouse && !desk.probing ? clamp((desk.mouse.y - b.x[1]) / Math.max(s.h * 0.5, 1), -1, 1) * 0.052 : 0;
      drivePose(b, world.g, h, ax, ay, Math.max(zBase, az) + 0.12 * T.lift, aYaw, basePhi, tx0 + hx, ty0 + hy, 140, 24, 180, 27, 280, 33);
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
const N_FLAP = 4;
function dropFlaps(s: Card, world: World) {
  if (!s.flaps) return;
  for (const fb of s.flaps) world.remove(fb);
  s.flaps = null;
}
function noteBodyShape(s: Card, W: number, H: number, D: number, split: boolean) {
  if (!split) return boxShape(W, H, D, Math.min(W, H) / 3);
  const sh = desk.STRIP * (s.k || 1);
  return boxShape(W, sh, D, Math.min(W, sh) / 2, (sh - H) / 2);
}
function addBody(world: World, sh: ReturnType<typeof boxShape>, m: number, x: number, y: number, z: number, q: Float64Array, vx = 0, vz = 0, friction = T.friction, damp = 12) {
  const b = world.add({ points: sh.points, bound: sh.bound, sdf: sh.sdf, mass: m, inertia: sh.inertia(m), friction, bounce: T.bounce, damp, x: [x, y, z], q, v: [vx, 0, vz] });
  b.pairFriction = CARD_PAIR_MU;
  return b;
}
function syncBodies(advDt = 0) {
  const P = desk.phys;
  if (!P) return;
  const { world } = P, k = desk.view.k, on = !desk.view.phone && !!desk.gpu && !reduced;
  const underTurn = (x: number, y: number, r: number) => turn.on && -(x - (turn.from + 1) * desk.view.w) * Math.cos(turn.a) - (y - desk.view.h) * Math.sin(turn.a) - r > turn.d;
  for (const s of [...sources].sort((a, b) => a.z - b.z)) {
    const d = pageDeck(s.region), { W, H, D } = dims(s), x = s.x, y = s.y, a = (s.rot * Math.PI) / 180;
    const activePage = turn.on && s.region === turn.from;
    const incomingReady = turn.on && s.region === turn.to && !!turn.arrived && !(s.more && (s.wait || 0) > 0);
    const want = !!s.tossed || (on && !!d && !!s.w && (activePage || incomingReady || (!turn.on && s.region === desk.page && !(s.more && (s.wait || 0) > 0) && !underTurn(x, y, Math.hypot(W, H) / 2))) && onDesk(s));
    const split = hinged(s) && !!s.ch && !s.fly && !s.deck && !s.tossed;
    const expBound = split ? noteBodyShape(s, W, H, D, true).bound : Math.hypot(W, H, D) / 2;
    if (s.body && (!want || (!s.tossed && !s.more && !!s.noteSplit === split && Math.abs(s.body.bound - expBound) > 1e-4))) {
      dropFlaps(s, world); world.remove(s.body); s.body = null; s.noteSplit = false;
    }
    if (!want || s.tossed) { if (s.flaps) dropFlaps(s, world); continue; }
    if (desk.probeKey === s.key) {
      dropFlaps(s, world);
      POSE.set([x, y, D / 2 + s.lift * T.lift]);
      targetQuat(a, hinged(s) ? 0 : s.flipTo * Math.PI, 0, 0, QUAT);
      s.body ||= addBody(world, boxShape(W, H, D, Math.min(W, H) / 3), mass(s), x, y, POSE[2], QUAT, 0, 0, T.friction, 10);
      world.hold(s.body, POSE, QUAT);
      continue;
    }
    if (s.more) {
      if (!s.body) {
        const lid = lidOf(s), bd = boxDims(s), lidReach = lid ? bd.D + Math.max(8 * (s.k || 1), lid.w - bd.t) : 0;
        const sh = hollowBoxShape(W, H, D, 20 * k, () => !s.tossed && (s.lidT || 0) > 0.5, lidReach);
        targetQuat(a, 0, 0, 0, QUAT);
        s.body = addBody(world, sh, mass(s), s.spot + s.bx.at, s.spotY ?? y, D / 2, QUAT, 0, 0, T.friction, 10);
        s.body.sleep = s.bx.t >= 1;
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

function spawnCardBody(s: Card, x: number, y: number, z: number, yawRad: number, phi: number, vx: number, vz: number, noPair: boolean, friction = T.friction, damp = 12) {
  const { world } = throwWorld(), { W, H, D } = dims(s);
  if (s.body) world.remove(s.body);
  targetQuat(yawRad, phi, 0, 0, QUAT);
  s.body = addBody(world, boxShape(W, H, D, Math.min(W, H) / 3), mass(s), x, y, z, QUAT, vx, vz, friction, damp);
  s.body.noPair = noPair; world.wake(s.body);
}

function launchFlightBody(s: Card, slotIdx = 0, pileCount = 1) {
  const { D } = dims(s);
  if (s.fly) {
    if (s.body) { s.fly.x0 = s.body.x[0]; s.fly.y0 = s.body.x[1]; s.fly.r0 = (Math.atan2(-s.body.R[1], s.body.R[4]) * 180) / Math.PI; }
    else { s.fly.x0 ??= s.x; s.fly.y0 ??= s.y; s.fly.r0 ??= s.rot; }
    s.fly.slotIdx = slotIdx;
  }
  if (!s.body) {
    const phi0 = s.fly?.out ? 0 : !hinged(s) && s.face > 0.5 ? Math.PI : 0;
    const z0 = s.fly?.out && s.fly.deck ? pileZ3(s.fly.deck, slotIdx, pileCount) : D / 2 + s.lift * T.lift;
    spawnCardBody(s, s.x, s.y, z0, (s.rot * Math.PI) / 180, phi0, 0, 0, true);
  } else {
    s.body.held = false; s.body.noPair = true;
    throwWorld().world.wake(s.body);
  }
}

function spawnPulledBody(s: Card, mx: number, my: number, mr: number, z0: number) {
  const k = desk.view.k, startYaw = (lerp(mr, s.slot?.r ?? 0, 0.65) * Math.PI) / 180;
  spawnCardBody(s, mx, my, Math.min(z0, 14 * k), startYaw, 0, -240 * k, 15 * k, false);
}

const markTossed = (s: Card) => Object.assign(s, { tossed: true, tossedT: 0, pageLaunched: false, fade: 0, eat: 0, exit: null });
function unpinPage(region: number) {
  if (desk.view.phone || !desk.dealing) return;
  const { world } = throwWorld(), k = desk.view.k;
  for (const s of sources) if (s.tossed && s.region !== region) finishTossed(s);
  syncBodies();
  const d = pageDeck(region);
  if (d && d.body) {
    markTossed(Object.assign(d, { lidT: 0, dropping: false, dealOnTouch: false, dirty: true }));
    d.body.held = false; d.body.noPair = false; world.wake(d.body);
    const { W: bW, D: bD } = boxDims(d), stacked = d.pile.splice(0), n = Math.max(1, stacked.length);
    const da = (d.rot * Math.PI) / 180, dc = Math.cos(da), ds = Math.sin(da);
    stacked.forEach((s, idx) => {
      const ur = s.w > s.h ? 90 : 0, lx = -bW / 2 + Math.min(s.w, s.h) / 2 - (3 + idx * 4) * k;
      const lz = -bD / 2 + 3.2 * k + idx * Math.min(2.6 * k, (bD - 6.4 * k) / n);
      spawnCardBody(s, d.x + dc * lx, d.y + ds * lx, bD / 2 + lz, ((d.rot + ur) * Math.PI) / 180, 0, 0, 0, false, 0.03, 1.5);
      markTossed(Object.assign(s, { deck: null, flying: false, face: 0, flip: 0, flipTo: 0 }));
      s.el.classList.remove('flying');
    });
  }
  for (const s of sources) {
    if (s.region !== region || s.more || s.lid || s.deck || s.fly || s.gone || s.dragging || !s.body) continue;
    Object.assign(s, { ch: null, flipActive: false, hoverOn: false, hoverAnchor: null, kb: null });
    s.el.classList.remove('turning');
    dropFlaps(s, world);
    if (s.noteSplit) {
      const { W, H, D } = dims(s), m = mass(s), sh = boxShape(W, H, D, Math.min(W, H) / 3);
      world.update(s.body, { points: sh.points, bound: sh.bound, mass: m, inertia: sh.inertia(m) });
      s.body.sdf = sh.sdf; s.noteSplit = false;
    }
    s.body.held = false; s.body.noPair = false; markTossed(s);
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

function tossedHull(s: Card) {
  const { W, H, D } = dims(s), ox = s.region * desk.view.w, [eyeX, eyeY] = eyeOf();
  bodyPose(s, POS, ROT);
  const cz = Math.min(POS[2], 1200), lidPad = s.more ? (lidOf(s)?.w || 0) : 0, pts: number[][] = [];
  for (const lx of [-W / 2 - lidPad, W / 2]) for (const ly of [-H / 2, H / 2]) for (const lz of [-D / 2, D / 2]) {
    const wx = POS[0] - ox + ROT[0] * lx + ROT[1] * ly + ROT[2] * lz;
    const wy = POS[1] + ROT[3] * lx + ROT[4] * ly + ROT[5] * lz;
    const wz = Math.min(EYE_F - 40, cz + ROT[6] * lx + ROT[7] * ly + ROT[8] * lz);
    const sc = EYE_F / (EYE_F - wz);
    pts.push([eyeX + (wx - eyeX) * sc, eyeY + (wy - eyeY) * sc]);
  }
  return hull(pts);
}

function finishTossed(s: Card) {
  s.tossed = false; s.fade = 0; s.eat = 0; s.exit = null; s.dirty = true; s.noteSplit = false;
  if (s.flaps && desk.phys) dropFlaps(s, desk.phys.world);
  if (s.body) { desk.phys?.world.remove(s.body); s.body = null; }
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
  frameBoxes = turn.on || desk.view.phone ? null : desk.keepOut(desk.page * w);
  const t0 = performance.now();
  world.advance(tNext);
  P.rem = tNext - world.time;
  desk.stats.throwMs = performance.now() - t0;

  const zBase = cardHD();
  let foldOver = -1, turnSpeed = 0;
  if (turn.on && turn.committed) {
    for (let j = 0; j < sheet.X.length; j++) if (sheet.Z[j] > 1) foldOver = Math.max(foldOver, sheet.X[j]);
    const spanT = Math.max(shT1 - shT0, 1e-4);
    turnSpeed = Math.max((shD1 - shD0) / spanT, (1.8 * (w * Math.cos(turn.a) + h * Math.sin(turn.a))) / Math.max(T.turnS, 0.3));
  }
  for (const s of sources) {
    if (s.tossed && s.body) {
      const b = s.body, { W, H, D } = dims(s);
      if (turn.on && turn.committed && !s.pageLaunched && foldOver >= 0) {
        const c = Math.cos(turn.a), sn = Math.sin(turn.a), spanA = w * c + h * sn;
        const X = -(b.x[0] - (turn.from + 1) * w) * c - (b.x[1] - h) * sn;
        if (X - b.bound <= foldOver) {
          const om = (Math.PI * turnSpeed) / Math.max(spanA, 1);
          b.v[0] -= (turnSpeed * c) * 0.5; b.v[1] -= (turnSpeed * sn) * 0.5;
          b.v[2] += om * Math.max(120 * k, spanA - X);
          b.w[0] += om * sn; b.w[1] -= om * c;
          world.wake(b); s.pageLaunched = true;
        }
      }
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
      const pts = tossedHull(s), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const sPad = (Math.hypot(s.w, s.h) * 0.6 + THROW.fadeZ * k) * (1 - (s.fade || 0));
      if (outside(Math.min(...xs) - sPad, Math.min(...ys) - sPad, Math.max(...xs) + sPad, Math.max(...ys) + sPad) || (s.eat || 0) >= 1) finishTossed(s);
      continue;
    }
    if (!bodyPose(s, POS, ROT) || !s.body) continue;
    const b = s.body;
    b.friction = T.friction; b.bounce = T.bounce;
    s.x = POS[0]; s.y = POS[1];
    s.rot = (Math.atan2(-ROT[1], ROT[4]) * 180) / Math.PI;
    if (s.more) {
      if (s.dropping && s.bx.t >= 0.65 && (b.touch || POS[2] <= boxDims(s).D * 0.5 + 3 * k)) {
        s.dropping = false;
        if (s.dealOnTouch) { s.dealOnTouch = false; s.outFor = LID_WAIT; desk.drawFrom(s.region, { delay: 0.04, hold: false }); }
      }
      if (!b.sleep || b.moved) { s.dirty = true; desk.redraw = true; placeDom(s); }
      continue;
    }
    s.lift = clamp(Math.max(0, POS[2] - zBase) / Math.max(T.lift, 1), 0, 2);
    if (!(hinged(s) && s.ch)) {
      s.face = ROT[8] < 0 ? 1 : 0;
      s.flip = s.flipActive ? clamp(s.flipU || 0, 0.001, 0.999) : s.flipTo;
      s.el.classList.toggle('flipped', !s.flipActive && s.flipTo === 1 && ROT[8] < -0.7);
      s.el.classList.toggle('turning', !!s.flipActive);
    }
    if (s.rel < 0 && !s.deck && (!s.fly || (s.fly.out && s.fly.launched && (b.touch || (flights.t - s.fly.at > 0.82 * DRAW.dur && b.x[2] < zBase + 6 * k))))) s.rel = 0;
    if (!b.sleep || b.moved) placeDom(s);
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
  bodyPose(d, POS, ROT);
  const [eyeX, eyeY] = eyeOf(), ox = d.region * desk.view.w, bd = boxDims(d), lid = lidOf(d);
  const lidW = lid ? (1 - EASES.cubic(d.lidT || 0)) * (bd.D + Math.max(8 * (d.k || 1), lid.w - bd.t)) : 0;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const lx of [-bd.W / 2 - lidW, bd.W / 2]) for (const ly of [-bd.H / 2, bd.H / 2]) for (const lz of [-bd.D / 2, bd.D / 2]) {
    const wx = POS[0] - ox + ROT[0] * lx + ROT[1] * ly + ROT[2] * lz;
    const wy = POS[1] + ROT[3] * lx + ROT[4] * ly + ROT[5] * lz;
    const wz = Math.min(EYE_F - 40, POS[2] + ROT[6] * lx + ROT[7] * ly + ROT[8] * lz);
    const sc = EYE_F / (EYE_F - wz), sx = eyeX + (wx - eyeX) * sc, sy = eyeY + (wy - eyeY) * sc;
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
  if (Math.abs(nextPeek - (d.peekT || 0)) > 1e-3) { d.peekT = nextPeek; desk.redraw = true; }
  let busy = false, drag = false;
  for (const s of sources) {
    if (s.fly?.deck === d && (s.fly.in || flights.t < s.fly.at + 0.3 * DRAW.dur)) busy = true;
    if (s.dragging && s.region === d.region) drag = true;
  }
  if (busy || d.near || d.welcome || d.gatherAsk || d.drawAsk || d.focused || d.hover) d.outFor = LID_WAIT; else d.outFor -= dt;
  const open = d.outFor > 0, out = open || arriving(d) || d.pile.length > 0, to = out ? 0 : tuckAt(d) - (drag ? BOX.peek * desk.view.k : 0);
  if (b.to !== to) slideBox(d, to, MOTION.respond, out || drag ? easeOutQuart : EASES.cubic);
  d.lidT = d.dropping && d.outFor <= 0 ? 1 : clamp(d.lidT + (open ? -dt : dt) / T.lidS);
  if (d.gatherAsk && b.t >= 1 && d.lidT === 0) { d.gatherAsk = false; boxGather(d); }
  if (d.drawAsk && d.lidT === 0) { const all = d.drawAsk.all; d.drawAsk = null; drawMore(d, all); }
}
const arriving = (d: Card) => !!d.dropping || (d.wait || 0) > 0;

const inBox = (s: Card, d: Card) => s.deck === d || !!(s.fly?.in && s.fly.deck === d && s.fly.inside);
function tallySetup(d: Card) {
  const { w, h } = desk.design(d), fw = w - BOX_T, fh = h - BOX_T, x = Math.round((fh - 12) * 0.13) + 8, m = measure();
  m.font = font(500, 26, 'Caveat');
  const half = m.measureText(desk.BOX_NAMES[d.region]).width / 2;
  d.tally ??= { t: 0, free: 0, gen: 0, marks: [], shown: false };
  Object.assign(d.tally, { surf: tallySurface(d.raster, desk.shared!.dev * d.k, { x, y: 19, w: Math.max(16, fw * DECK_SHOW - 4 - x), h: Math.max(16, fh / 2 - half - 27) }), dirty: true });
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

return { placeDecks, unpinPage, arriveDeck, nearDeck, throwWorld, syncSheet, outside, BOX, resetBox, moveDeck, boxDims, eyeOf, lidOf,
  tossedHull, tallySetup, eaten, stepDecks, stepThrows, mass, bodyPose, launchFlightBody, spawnPulledBody, finishTossed, overBoxScreen };
}
