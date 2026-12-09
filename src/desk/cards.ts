import { currentDesk } from './state.ts';
import { lerp, clamp, MOTION, smooth, LAND, ANGLE, EASES, EYE_F } from './tunables.ts';
import type { Card } from './layout.ts';
import { paperChain, stepChain, NS } from './note.ts';
import type { Body as ChipBody } from './chips.ts';
import { CN } from './chips.ts';
import { DEVELOP_S } from './stamp.ts';

export type PickHit =
  | { kind: 'chip'; chip: ChipBody; lx: number; ly: number; t: number; wz: number }
  | { kind: 'box'; card: Card; t: number; wz: number }
  | { kind: 'card'; card: Card; lx: number; ly: number; peel: boolean; t: number; wz: number };

// The sticky note's paper (note.ts): links from the strip to its free edge; air drag, which damps its swinging; its
// stiffness, the px it holds out straight before it droops; and how hard a finger lifts its free edge.
const NOTE = { n: 16, drag: 0.03, bend: 50, lift: 12000 };
const HOVER_DWELL = 0.18;

export function mountCards() {
const desk = currentDesk();
const { cam, addEventListener, cursor, door, signal, sources, T, reduced, turn, next, hinged, paperL, placeDom,
  drawStill } = desk;
const deskX = (e: MouseEvent) => (desk.view.phone ? e.pageX : e.clientX + cam.x);
const deskY = (e: MouseEvent) => (desk.view.phone ? e.pageY : e.clientY);
let cursorVx = 0, cursorVy = 0, lastCx = -1e4, lastCy = -1e4, lastCt = 0;
let dwellCard: Card | null = null, dwellT = 0, lockedCard: Card | null = null;
let grabbing = false, skipNextClick = false;
const PPOS = new Float64Array(3), PROT = new Float64Array(9);
signal.addEventListener('abort', () => { desk.root.style.cursor = ''; });

function hitQuad(
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number, maxT: number,
) {
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const den = dx * nx + dy * ny + dz * nz;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((cx - ox) * nx + (cy - oy) * ny + (cz - oz) * nz) / den;
  if (t <= 0.02 || t >= maxT) return null;
  const px = ox + t * dx - cx, py = oy + t * dy - cy, pz = oz + t * dz - cz;
  const u2 = ux * ux + uy * uy + uz * uz, v2 = vx * vx + vy * vy + vz * vz;
  if (u2 < 1e-6 || v2 < 1e-6) return null;
  const a = (px * ux + py * uy + pz * uz) / u2, b = (px * vx + py * vy + pz * vz) / v2;
  if (Math.abs(a) > 1 || Math.abs(b) > 1) return null;
  return { t, a, b, wz: oz + t * dz };
}

function isUiOverlay(el: Element | null | undefined) {
  return !!el?.closest('.door, a, button, input, select, label, textarea, .adm, .links');
}

// Single 3D camera-ray intersection matching project3 & depth24plus across chips, 3D box/lid, 3D sticky note, and 3D cards.
function pick3D(clientX: number, clientY: number, ignoreChip?: ChipBody | null): PickHit | null {
  if (!desk.gpu || desk.view.phone || turn.on) return null;
  if (!ignoreChip && isUiOverlay(document.elementFromPoint(clientX, clientY))) return null;
  const [eyeX, eyeY] = desk.eyeOf(), pageX0 = desk.page * desk.view.w;
  const ox = eyeX, oy = eyeY, oz = EYE_F, dx = clientX - eyeX, dy = clientY - eyeY, dz = -EYE_F;
  let best: PickHit | null = null, bestT = 1.25;

  for (const b of desk.chips?.bodies ?? []) {
    if (b === ignoreChip || b.frozen || b.m <= 0 || b.chip.region !== desk.page) continue;
    const bx = b.x[0] - pageX0, by = b.x[1], bz = b.x[2], rad = b.p.bound + 3;
    const qx = ox - bx, qy = oy - by, qz = oz - bz;
    const dd = dx * dx + dy * dy + dz * dz, qd = qx * dx + qy * dy + qz * dz;
    const disc = qd * qd - dd * (qx * qx + qy * qy + qz * qz - rad * rad);
    if (disc < 0) continue;
    const R = b.R;
    const rox = R[0] * qx + R[3] * qy + R[6] * qz, roy = R[1] * qx + R[4] * qy + R[7] * qz, roz = R[2] * qx + R[5] * qy + R[8] * qz;
    const rdx = R[0] * dx + R[3] * dy + R[6] * dz, rdy = R[1] * dx + R[4] * dy + R[7] * dz, rdz = R[2] * dx + R[5] * dy + R[8] * dz;
    if (Math.abs(rdz) > 0.12) {
      let t = -roz / rdz;
      for (let it = 0; it < 2; it++) {
        const lx0 = rox + t * rdx + b.c[0], ly0 = roy + t * rdy + b.c[1];
        const ci = Math.min(CN - 1, Math.max(0, Math.floor((ly0 + b.S.B) / b.cell))) * CN + Math.min(CN - 1, Math.max(0, Math.floor((lx0 + b.S.B) / b.cell)));
        t = (b.S.hf[ci * 3] - b.c[2] - roz) / rdz;
      }
      if (t > 0.02 && t < bestT) {
        const lx = rox + t * rdx + b.c[0], ly = roy + t * rdy + b.c[1];
        if (b.hitLocal(lx, ly)) { bestT = t; best = { kind: 'chip', chip: b, lx, ly, t, wz: oz + t * dz }; }
      }
    } else {
      const sq = Math.sqrt(disc), t0 = Math.max(0.02, (-qd - sq) / dd), t1 = Math.min(bestT, (-qd + sq) / dd);
      for (let st = 0; st <= 10 && t0 < t1; st++) {
        const t = lerp(t0, t1, st / 10), lx = rox + t * rdx + b.c[0], ly = roy + t * rdy + b.c[1];
        if (!b.hitLocal(lx, ly)) continue;
        const ci = Math.min(CN - 1, Math.max(0, Math.floor((ly + b.S.B) / b.cell))) * CN + Math.min(CN - 1, Math.max(0, Math.floor((lx + b.S.B) / b.cell)));
        if (Math.abs(roz + t * rdz + b.c[2] - b.S.hf[ci * 3]) <= b.S.t + 1.6) {
          bestT = t; best = { kind: 'chip', chip: b, lx, ly, t, wz: oz + t * dz }; break;
        }
      }
    }
  }

  for (const d of sources) {
    if (!d.more || d.gone || d.tossed || d.region !== desk.page || !desk.dealing) continue;
    desk.eachBoxQuad(d, (kind, cx, cy, cz, ux, uy, uz, vx, vy, vz, _zMin, _fade, _uv, sc) => {
      if (kind === 3) return;
      const h = hitQuad(ox, oy, oz, dx, dy, dz, cx, cy, cz, ux, uy, uz, vx, vy, vz, bestT);
      if (!h) return;
      if (kind === 1) {
        const hw = Math.hypot(ux, uy, uz), hh = Math.hypot(vx, vy, vz);
        if (Math.hypot((h.a + 1) * hw, h.b * hh) < 15 * (d.k || 1) * sc) return;
      }
      bestT = h.t; best = { kind: 'box', card: d, t: h.t, wz: h.wz };
    });
    if ((d.lidT || 0) < 0.98 && d.pile.length) {
      desk.bodyPose(d, PPOS, PROT);
      const bx = PPOS[0] - pageX0, by = PPOS[1], bz = Math.min(PPOS[2], 1200);
      const { W: bW, D: bD } = desk.boxDims(d), n = Math.max(1, d.pile.length), openAmt = 1 - (d.lidT || 0);
      d.pile.forEach((p, idx) => {
        const ur = p.w > p.h ? Math.PI / 2 : 0, cu = Math.cos(ur), su = Math.sin(ur), pw = Math.min(p.w, p.h);
        const peek = (3.5 + idx * 3.2 + (d.peekT || 0) * 11) * desk.view.k * openAmt;
        const lx = -bW / 2 + pw / 2 - peek + 1.5 * desk.view.k * (d.lidT || 0);
        const lz = -bD / 2 + 3.5 * desk.view.k + idx * Math.min(2.2 * desk.view.k, Math.max(0.5, (bD - 10 * desk.view.k) / n));
        const cx = bx + PROT[0] * lx + PROT[2] * lz, cy = by + PROT[3] * lx + PROT[5] * lz, cz = bz + PROT[6] * lx + PROT[8] * lz;
        const hw = p.w / 2, hh = p.h / 2;
        const ux = (PROT[0] * cu + PROT[1] * su) * hw, uy = (PROT[3] * cu + PROT[4] * su) * hw, uz = (PROT[6] * cu + PROT[7] * su) * hw;
        const vx = (PROT[0] * -su + PROT[1] * cu) * hh, vy = (PROT[3] * -su + PROT[4] * cu) * hh, vz = (PROT[6] * -su + PROT[7] * cu) * hh;
        const h = hitQuad(ox, oy, oz, dx, dy, dz, cx, cy, cz, ux, uy, uz, vx, vy, vz, bestT);
        if (h) { bestT = h.t; best = { kind: 'box', card: d, t: h.t, wz: h.wz }; }
      });
    }
  }

  const hd = Math.max(0.4, T.cardThick * desk.view.k);
  for (const s of sources) {
    if (s.region !== desk.page || s.more || s.lid || s.deck || s.gone || s.flying || s.tossed || (s.wait || 0) > 0) continue;
    const sc = 1 - 0.014 * (s.squash || 0);
    let cx = 0, cy = 0, cz = 0;
    if (desk.bodyPose(s, PPOS, PROT)) {
      cx = PPOS[0] - pageX0; cy = PPOS[1]; cz = Math.min(PPOS[2], 1200);
    } else {
      const a = (s.rot * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
      cx = s.x - pageX0; cy = s.y; cz = hd + s.lift * T.lift;
      PROT.set([ca, -sa, 0, sa, ca, 0, 0, 0, 1]);
    }
    if (desk.noteMesh(s)) {
      const hw = (s.w / 2) * sc, hh = (s.h / 2) * sc, nk = s.k || 1, yh = (desk.STRIP * nk - s.h / 2) * sc;
      const np = desk.noteProfile(s);
      const ux = PROT[0] * hw, uy = PROT[3] * hw, uz = PROT[6] * hw;
      for (let seg = 0; seg <= NS; seg++) {
        let ly0 = -hh, lz0 = 0.4, ly1 = yh, lz1 = 0.4;
        if (seg > 0) {
          const i0 = seg - 1, i1 = seg;
          ly0 = yh + np[i0 * 4] * sc; lz0 = (np[i0 * 4 + 1] + 0.8 * Math.min(i0 * 0.5, 1)) * sc + 0.4;
          ly1 = yh + np[i1 * 4] * sc; lz1 = (np[i1 * 4 + 1] + 0.8 * Math.min(i1 * 0.5, 1)) * sc + 0.4;
        }
        const ym = 0.5 * (ly0 + ly1), zm = 0.5 * (lz0 + lz1), dy0 = 0.5 * (ly1 - ly0), dz0 = 0.5 * (lz1 - lz0);
        const qcx = cx + PROT[1] * ym + PROT[2] * zm, qcy = cy + PROT[4] * ym + PROT[5] * zm, qcz = cz + PROT[7] * ym + PROT[8] * zm;
        const vx = PROT[1] * dy0 + PROT[2] * dz0, vy = PROT[4] * dy0 + PROT[5] * dz0, vz = PROT[7] * dy0 + PROT[8] * dz0;
        const h = hitQuad(ox, oy, oz, dx, dy, dz, qcx, qcy, qcz, ux, uy, uz, vx, vy, vz, bestT + 3e-4);
        if (h && (h.t < bestT - 3e-4 || (best?.kind === 'card' && s.z > best.card.z))) {
          const lx = h.a * (s.w / 2), ly = (ym + h.b * dy0) / sc;
          const matFrac = seg === 0 ? 0 : (seg - 0.5 + 0.5 * h.b) / NS;
          const peel = !!s.flipTo || !!(s.ch && !s.ch.rest) || matFrac > 0.52;
          bestT = Math.min(bestT, h.t); best = { kind: 'card', card: s, lx, ly, peel, t: h.t, wz: h.wz };
        }
      }
      continue;
    }
    const hw = s.w / 2, hh = s.h / 2;
    const ux = PROT[0] * hw * sc, uy = PROT[3] * hw * sc, uz = PROT[6] * hw * sc;
    const vx = PROT[1] * hh * sc, vy = PROT[4] * hh * sc, vz = PROT[7] * hh * sc;
    const nx = PROT[2], ny = PROT[5], nz = PROT[8];
    const top = (ox - cx) * nx + (oy - cy) * ny + (oz - cz) * nz >= 0 ? 1 : -1;
    const fcx = cx + nx * top * hd, fcy = cy + ny * top * hd, fcz = cz + nz * top * hd;
    const h = hitQuad(ox, oy, oz, dx, dy, dz, fcx, fcy, fcz, ux, uy, uz, vx, vy, vz, bestT + 3e-4);
    if (h && (h.t < bestT - 3e-4 || (best?.kind === 'card' && s.z > best.card.z))) {
      const lx = h.a * hw, ly = h.b * hh;
      const nk = s.k || 1, yh = desk.STRIP * nk - hh, L = paperL(s);
      const peel = hinged(s) && (!!s.flipTo || ly > yh + 0.52 * L * nk);
      bestT = Math.min(bestT, h.t); best = { kind: 'card', card: s, lx, ly, peel, t: h.t, wz: h.wz };
    }
  }
  return best;
}

function syncCursor(pick?: PickHit | null) {
  if (!desk.gpu || desk.view.phone) { if (desk.root.style.cursor) desk.root.style.cursor = ''; return; }
  let want = '';
  if (grabbing || sources.some((o) => o.dragging || o.ch?.hand)) want = 'grabbing';
  else if (pick) {
    if (pick.kind === 'chip') want = 'grab';
    else if (pick.kind === 'box') want = (!pick.card.dropping && (pick.card.wait || 0) <= 0) ? 'pointer' : '';
    else if (pick.kind === 'card') want = hinged(pick.card) ? 'grab' : 'pointer';
  }
  if (desk.root.style.cursor !== want) desk.root.style.cursor = want;
}

desk.mouse = null;
addEventListener('pointermove', (e) => {
  const x = deskX(e), y = deskY(e), now = performance.now() / 1000, dt = Math.max(1 / 240, now - lastCt);
  if (lastCt > 0 && dt < 0.1) { cursorVx = (x - lastCx) / dt; cursorVy = (y - lastCy) / dt; } else { cursorVx = cursorVy = 0; }
  lastCx = cursor.x = x; lastCy = cursor.y = y; lastCt = now;
  if (e.pointerType === 'mouse') desk.mouse = { x: e.clientX, y: e.clientY };
  door.at = { x: e.clientX, y: e.clientY };
  if (desk.gpu && !desk.view.phone) {
    const pick = grabbing ? null : pick3D(e.clientX, e.clientY);
    syncCursor(pick);
    if (!grabbing && !pick && !isUiOverlay(e.target as Element | null)) cursor.amt = 1;
  } else if (!(e.target as Partial<Element>).closest?.('.src')) {
    cursor.amt = 1;
  }
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { desk.mouse = null; syncCursor(null); }, { signal });

function rayCard(s: Card, clientX: number, clientY: number) {
  const b = s.body;
  if (!desk.gpu || desk.view.phone || !b || b.held) {
    const dx = clientX + (desk.view.phone ? 0 : cam.x) - s.x, dy = clientY - s.y;
    const a = (s.rot * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
    return { lx: c * dx + sn * dy, ly: -sn * dx + c * dy, wz: 0 };
  }
  const [eyeX, eyeY] = desk.eyeOf(), ex = s.region * desk.view.w + eyeX, ey = eyeY;
  const rx = clientX - eyeX, ry = clientY - eyeY, rz = -EYE_F;
  const R = b.R, nx = R[2], ny = R[5], nz = R[8], den = rx * nx + ry * ny + rz * nz;
  const t = Math.abs(den) > 1e-4 ? ((b.x[0] - ex) * nx + (b.x[1] - ey) * ny + (b.x[2] - EYE_F) * nz) / den : 1;
  const wx = ex + t * rx, wy = ey + t * ry, wz = EYE_F + t * rz;
  const dx = wx - b.x[0], dy = wy - b.x[1], dz = wz - b.x[2];
  return { lx: R[0] * dx + R[3] * dy + R[6] * dz, ly: R[1] * dx + R[4] * dy + R[7] * dz, wz };
}

function unproj(region: number, clientX: number, clientY: number, z: number): [number, number] {
  const py = desk.view.phone ? clientY + scrollY : clientY, x0 = desk.view.phone ? 0 : region * desk.view.w;
  if (!desk.gpu) return [desk.view.phone ? clientX : clientX + cam.x, py];
  const [eyeX, eyeY] = desk.eyeOf(), q = Math.max(40, EYE_F - z) / EYE_F;
  return [x0 + eyeX + (clientX - eyeX) * q, eyeY + (py - eyeY) * q];
}

function syncHover(dt = 0) {
  if (desk.view.phone || desk.probeKey || grabbing || sources.some((o) => o.dragging || o.ch?.hand)) {
    if (desk.gpu && !desk.view.phone) syncCursor(null);
    return;
  }
  let over: Card | null = null;
  let pick: PickHit | null = null;
  if (desk.mouse) {
    if (!desk.gpu) {
      const raw = document.elementFromPoint(desk.mouse.x, desk.mouse.y);
      if (raw && !raw.closest('.adm, .door, .links')) {
        const el = raw.closest('.src');
        over = (el && sources.find((o) => o.el === el)) || null;
      }
    } else {
      pick = pick3D(desk.mouse.x, desk.mouse.y);
      if (pick?.kind === 'card' || pick?.kind === 'box') over = pick.card;
    }
  }
  if (desk.gpu && !desk.view.phone) syncCursor(pick);
  const lockBusy = lockedCard && (lockedCard.flipActive || lockedCard.falling || (hinged(lockedCard) && lockedCard.ch && !lockedCard.ch.rest));
  if (lockedCard && !lockBusy && over !== lockedCard) lockedCard = null;
  if (!over || over.more || over === lockedCard) {
    dwellCard = null; dwellT = 0;
  } else if (over !== dwellCard) {
    dwellCard = over; dwellT = 0;
  } else {
    dwellT += dt;
  }
  const active = over && !over.more && over !== lockedCard && (over.hoverOn || !desk.gpu || dwellT >= HOVER_DWELL) ? over : null;
  for (const s of sources) setHover(s, s === active);
}

function setHover(s: Card, on: boolean) {
  if (desk.view.phone || s.hoverOn === on || (on && ((hinged(s) && s.flipTo) || s.flipActive || s.flying || s.kind === 'deck'))) return;
  s.hoverOn = on;
  if (on && !s.flipTo && s.playlist && !s.player) desk.makePlayer(s);
  if (on) desk.hovered = s; else if (desk.hovered === s) desk.hovered = null;
  if (s.body && desk.phys) desk.phys.world.wake(s.body);
}

// Phone & no-WebGPU fallback click + universal keyboard controls on each accessible .hit element.
for (const s of sources) {
  const hit = s.hit;
  hit.addEventListener('click', (e) => {
    if (desk.gpu && !desk.view.phone) return;
    e.preventDefault();
    if (s.flying) return;
    if (s.more) desk.deckClick(s, e);
    else flip(s);
  });
  if (s.more) { hit.addEventListener('focus', () => (s.focused = hit.matches(':focus-visible'))); hit.addEventListener('blur', () => (s.focused = false)); }
  hit.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && !s.flying) { e.preventDefault(); if (s.more) desk.deckClick(s, e); else if (s.over) desk.putBack(s, desk.pageDeck(s.region)!); else flip(s); }
    else if (ARROWS[e.key] && desk.gpu && !desk.view.phone && !s.flying && !s.dragging && s.kind !== 'deck') { e.preventDefault(); nudge(s, ARROWS[e.key], e.shiftKey); }
  });
}

// Unified desktop WebGPU 3D pointer & click routing through pick3D (chips, 3D card box + lid, 3D sticky note, 3D cards, bare paper).
addEventListener('pointerdown', (e) => {
  if (desk.view.phone || !desk.gpu || reduced || e.button !== 0 || turn.on) return;
  if (isUiOverlay(e.target as Element | null)) return;
  const pick = pick3D(e.clientX, e.clientY);
  if (!pick) return;

  if (pick.kind === 'chip') {
    const b = pick.chip, gx = pick.lx - b.c[0], gy = pick.ly - b.c[1];
    let zGrab = Math.max(b.x[2] + 10 * desk.view.k, 18 * desk.view.k);
    let moved = false, done = false, lt = performance.now();
    grabbing = true; syncCursor(null);
    const move = (m: PointerEvent) => {
      if (done || (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4)) return;
      const now = performance.now(), dt = Math.min(0.05, Math.max(1 / 240, (now - lt) / 1000));
      moved = true; lt = now;
      const under = pick3D(m.clientX, m.clientY, b);
      const wantZ = Math.max(under ? under.wz : 0, 0) + 18 * desk.view.k;
      zGrab = lerp(zGrab, wantZ, 1 - Math.exp(-dt / 0.045));
      const [wx, wy] = unproj(b.chip.region, m.clientX, m.clientY, Math.max(b.x[2], zGrab * 0.5));
      (b.p.grab ??= new Float64Array(6)).set([gx, gy, 0, wx, wy, zGrab]);
      desk.redraw = true;
    };
    const up = (u: Event) => {
      if (done) return;
      done = true; grabbing = false; skipNextClick = true;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      removeEventListener('blur', up);
      for (const o of sources) if (o.more) o.near = false;
      b.p.grab = null;
      if (!b.frozen && desk.phys) {
        if (moved) {
          const keep = performance.now() - lt > 80 ? 0.2 : 0.85;
          b.v[0] = clamp(b.v[0] * keep, -1800, 1800);
          b.v[1] = clamp(b.v[1] * keep, -1800, 1800);
          b.w[2] = clamp(b.w[2] * keep, -14, 14);
        } else {
          b.v[2] += 28;
          b.w[0] += gy * 0.45;
          b.w[1] -= gx * 0.45;
        }
        desk.phys.world.wake(b.p);
      }
      if (u instanceof PointerEvent) syncCursor(pick3D(u.clientX, u.clientY)); else syncCursor(null);
      desk.redraw = true;
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    addEventListener('blur', up);
    return;
  }

  const s = pick.card;
  if (s.flying || s.lid || (!s.more && s.kind === 'deck')) return;
  if (s.more && (s.dropping || (s.wait || 0) > 0 || !s.pile.length)) return;
  const px0 = deskX(e), py0 = deskY(e);
  let active = s, lx = pick.kind === 'card' ? pick.lx : 0, ly = pick.kind === 'card' ? pick.ly : 0;
  let dragYaw = s.body ? Math.atan2(-s.body.R[1], s.body.R[4]) : (s.rot * Math.PI) / 180;
  let leftBox = !s.more, done = false;
  const k = s.k || 1, yh = desk.STRIP * k - s.h / 2, L = paperL(s);
  const canPeel = pick.kind === 'card' && hinged(s) && pick.peel;
  const uy0 = (ly - yh) / k, tipY0 = s.ch ? s.ch.x[2 * s.ch.n] : s.flipTo ? -L : L;
  const press = { cx: e.clientX, cy: e.clientY, ox: s.x - px0, oy: s.y - py0, moved: false, peeling: false };
  let lt = performance.now(), prevEy = tipY0, peelV = 0;
  const move = (m: PointerEvent) => {
    if (done) return;
    const mx = deskX(m), my = deskY(m), now = performance.now();
    if (!press.moved && Math.hypot(m.clientX - press.cx, m.clientY - press.cy) < (s.more ? 5 : 4)) return;
    if (!press.moved) {
      if (s.more) {
        const pulled = desk.pullFromBox(s);
        if (!pulled) return;
        active = pulled; lx = -pulled.w * 0.14; ly = 0;
        dragYaw = ((pulled.slot?.r ?? pulled.rot) * Math.PI) / 180;
        press.moved = true; grabbing = true; syncCursor(null);
      } else {
        const cur0 = rayCard(s, m.clientX, m.clientY);
        press.moved = true; grabbing = true; syncCursor(null); s.z = ++desk.topZ;
        press.peeling = canPeel && (!!s.flipTo || !!(s.ch && !s.ch.rest) || cur0.ly - ly < -0.55 * Math.abs(cur0.lx - lx));
        if (press.peeling) {
          setHover(s, false);
          s.ch ||= paperChain(NOTE.n, L, s.flipTo);
          s.ch.push = false; s.ch.rest = false;
        } else {
          setHover(s, false); dwellCard = null; dwellT = 0;
          dragYaw = s.body ? Math.atan2(-s.body.R[1], s.body.R[4]) : (s.rot * Math.PI) / 180;
          Object.assign(s, { dragging: true, falling: false, kb: null, flipActive: false, hoverAnchor: null });
          s.el.classList.add('dragging');
          if (s.body && desk.phys) desk.phys.world.wake(s.body);
        }
      }
    }
    if (press.peeling && s.ch) {
      const cur = rayCard(s, m.clientX, m.clientY);
      const dt = Math.max(1 / 240, (now - lt) / 1000), uy = (cur.ly - yh) / k;
      const ey = clamp(tipY0 + (uy - uy0), -0.96 * L, 0.96 * L);
      const ez = Math.max(1.5, 0.72 * Math.sqrt(Math.max(0, (0.96 * L) ** 2 - ey * ey)));
      peelV = dt < 0.1 ? lerp(peelV, (ey - prevEy) / dt, 0.45) : 0;
      prevEy = ey; lt = now;
      (s.ch.hand ??= new Float64Array(2)).set([ey, ez]);
      s.ch.rest = false; desk.redraw = true;
      return;
    }
    active.dragTarget = { cx: m.clientX, cy: m.clientY, lx, ly, yaw: dragYaw };
    if (!active.body) { active.x = mx + press.ox; active.y = my + press.oy; }
    lt = now;
    if (desk.decked(active)) {
      const cx = active.body ? active.body.x[0] : active.x, cy = active.body ? active.body.x[1] : active.y;
      const r = desk.obb(active, cx, cy), deck = desk.nearDeck(active.region, cx, cy, desk.reach(r, [1, 0]), desk.reach(r, [0, 1]));
      if (!leftBox && (!deck || !desk.overBoxScreen(deck, m.clientX, m.clientY, desk.BOX.keep * desk.view.k))) leftBox = true;
      if (deck) deck.welcome = active.over = leftBox && desk.overBoxScreen(deck, m.clientX, m.clientY, (active.over ? desk.BOX.keep : desk.BOX.enter) * desk.view.k);
    }
  };
  const up = (u: Event) => {
    if (done) return;
    done = true; grabbing = false;
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    removeEventListener('blur', up);
    if (press.peeling) {
      skipNextClick = true;
      if (s.ch) {
        s.ch.hand = undefined; s.ch.rest = false;
        const flick = performance.now() - lt < 90 && Math.abs(peelV) > 220;
        s.ch.dir = flick ? (peelV < 0 ? 1 : -1) : s.ch.x[2 * s.ch.n] < 0 ? 1 : -1;
        s.ch.push = flick;
        s.flipTo = s.ch.dir > 0 ? 1 : 0;
        s.hit.setAttribute('aria-expanded', String(!!s.flipTo));
      }
      if (u instanceof PointerEvent) syncCursor(pick3D(u.clientX, u.clientY)); else syncCursor(null);
      return;
    }
    if (!press.moved) return;
    skipNextClick = true;
    if (active.body) active.body.grab = null;
    const deck = desk.dealing && desk.pageDeck(active.region), over = active.over;
    for (const o of sources) if (o.more) o.welcome = o.near = false;
    if (deck && over) {
      Object.assign(active, { dragging: false, dragTarget: null, over: false }); active.el.classList.remove('dragging');
      desk.putBack(active, deck);
      if (u instanceof PointerEvent) syncCursor(pick3D(u.clientX, u.clientY)); else syncCursor(null);
      return;
    }
    active.over = false;
    const keep = performance.now() - lt > 80 ? 0 : 0.45;
    if (active.body && desk.phys) {
      active.body.v[0] = clamp(active.body.v[0] * keep, -1400, 1400);
      active.body.v[1] = clamp(active.body.v[1] * keep, -1400, 1400);
      active.body.w[2] = 0;
      desk.phys.world.wake(active.body);
    }
    Object.assign(active, { dragging: false, dragTarget: null, falling: true });
    active.el.classList.remove('dragging');
    lockedCard = active; dwellT = 0; setHover(active, false);
    if (u instanceof PointerEvent) syncCursor(pick3D(u.clientX, u.clientY)); else syncCursor(null);
    next();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  addEventListener('blur', up);
});

addEventListener('click', (e) => {
  if (!desk.gpu || desk.view.phone || e.button !== 0) return;
  if (skipNextClick) { skipNextClick = false; return; }
  if (turn.on || isUiOverlay(e.target as Element | null)) return;
  const pick = pick3D(e.clientX, e.clientY);
  if (pick?.kind === 'box') {
    e.preventDefault();
    desk.deckClick(pick.card, e);
    return;
  }
  if (pick?.kind === 'card') {
    e.preventDefault();
    if (!pick.card.flying) flip(pick.card);
    return;
  }
  if (!pick && desk.sim && !desk.flights.on) {
    const x = deskX(e), y = deskY(e), r = desk.cornerBox(desk.page * desk.view.w);
    if (r && x >= r.l && x <= r.r && y >= r.t && y <= r.b) return;
    desk.dropChip(x, y);
  }
});

function flip(s: Card) {
  if (!s.backEl) return;
  s.flipTo = s.flipTo ? 0 : 1;
  s.hit.setAttribute('aria-expanded', String(!!s.flipTo));
  lockedCard = s; dwellT = 0; setHover(s, false);
  s.z = ++desk.topZ;
  const gauss = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  s.rotFrom = s.rot; s.rotTo = hinged(s) ? s.rot : desk.view.phone ? s.home : clamp(s.home + gauss * ANGLE.jitter, -ANGLE.max, ANGLE.max);
  if (!desk.gpu || reduced) {
    if (!desk.gpu && s.flipTo) desk.paintDomBack(s);
    if (hinged(s)) s.ch = s.flipTo ? paperChain(NOTE.n, paperL(s), 1) : null;
    s.flip = s.face = s.flipTo; s.el.classList.toggle('flipped', !!s.flipTo); placeDom(s);
    if (desk.gpu) drawStill();
  } else if (hinged(s)) {
    s.ch ||= paperChain(NOTE.n, paperL(s), 0);
    Object.assign(s.ch, { dir: s.flipTo ? 1 : -1, push: true, rest: false });
    if (s.body && desk.phys) { s.body.v[2] += 32 * desk.view.k; desk.phys.world.wake(s.body); }
  } else if (s.body && desk.phys && !desk.view.phone) {
    s.hoverAnchor = null;
    s.flipActive = true; s.flipU = 0; s.flipFrom = Math.atan2(-s.body.R[6], s.body.R[8]);
    s.flipX = s.body.x[0]; s.flipY = s.body.x[1];
    desk.phys.world.wake(s.body);
  }
}

const hoverTau = (rising: boolean) => (MOTION.respond / 3) * (rising ? 1 : MOTION.exit);

function stepCards(dt: number) {
  cursorVx *= Math.exp(-dt * 12); cursorVy *= Math.exp(-dt * 12);
  for (const s of sources) {
    const inPhys = !!s.body && !s.more && !s.lid && !s.deck && !desk.view.phone;
    if (s.over || s.snap) s.snap = clamp((s.snap || 0) + (s.over ? dt : -dt) / MOTION.respond);
    s.hover = lerp(s.hover, s.hoverOn ? 1 : 0, 1 - Math.exp(-dt / hoverTau(s.hoverOn)));
    if (hinged(s) && s.ch) stepPaper(s, dt);
    if (!inPhys && !(hinged(s) && s.ch)) {
      if (s.flip !== s.flipTo && !s.fly && !s.deck) {
        s.flip = s.flipTo ? Math.min(1, s.flip + dt / T.flipS) : Math.max(0, s.flip - dt / (T.flipS * MOTION.exit));
        s.el.classList.toggle('flipped', s.flipTo === 1 && s.flip >= 1);
        s.el.classList.toggle('turning', s.flip !== s.flipTo);
        s.rot = lerp(s.rotFrom, s.rotTo, smooth(s.flipTo ? (s.flip - 0.78) / 0.22 : (0.22 - s.flip) / 0.22));
        if (s.flip === s.flipTo) placeDom(s);
      }
      if (!s.fly && !s.deck && s.kind !== 'deck') s.face = Math.max(EASES.cubic(clamp((s.flip - 0.22) / 0.56)), smooth(s.snap || 0));
    }
    if (s.print && s.dev < 1 && (s.dev || s.flip > 0.5 || s.face > 0.5)) { s.dev = Math.min(1, s.dev + dt / DEVELOP_S); desk.developStamp(s); }
    if (s.rel >= 0 && s.rel < 1e3 && (s.rel += dt) > LAND.release + 0.5) s.rel = 1e3;
    if (s.squash || s.squashV) {
      s.squashV += (-260 * s.squash - 16 * s.squashV) * dt; s.squash += s.squashV * dt;
      if (Math.abs(s.squash) + Math.abs(s.squashV) < 1e-3) s.squash = s.squashV = 0;
    }
  }
}

const ARROWS: Record<string, number[]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function nudge(s: Card, [dx, dy]: number[], big: boolean) {
  const step = (big ? 40 : 8) * desk.view.k, x0 = s.region * desk.view.w, r = desk.obb(s), ex = desk.reach(r, [1, 0]), ey = desk.reach(r, [0, 1]), m = 12 * desk.view.k;
  const k = s.kb || { tx: s.x, ty: s.y };
  k.tx = clamp(k.tx + dx * step, Math.min(x0 + ex + m, s.x), Math.max(x0 + desk.view.w - ex - m, s.x));
  k.ty = clamp(k.ty + dy * step, Math.min(ey + m, s.y), Math.max(desk.view.h - ey - m, s.y));
  Object.assign(s, { kb: k, keyHeld: true, hoverAnchor: null });
  if (s.body && desk.phys) desk.phys.world.wake(s.body);
  const deck = desk.dealing && desk.pageDeck(s.region);
  if (deck) deck.welcome = s.over = desk.decked(s) && !turn.on && desk.overDeck(deck, k.tx + ex, k.ty, (s.over ? desk.BOX.keep : desk.BOX.enter) * desk.view.k);
  if (s.z !== desk.topZ) s.z = ++desk.topZ;
  clearTimeout(s.keyTimer);
  s.keyTimer = setTimeout(() => {
    s.keyHeld = false; s.falling = true;
    if (s.body && desk.phys) desk.phys.world.wake(s.body);
    if (reduced) { s.kb = null; drawStill(); }
  }, 300);
  if (reduced) { Object.assign(s, { x: k.tx, y: k.ty }); placeDom(s); drawStill(); }
}

// The sticky note peels & falls as an elastica chain riding on its 3D rigid body, rustled by base motion, collisions, and cursor airflow.
function stepPaper(s: Card, dt: number) {
  const c = s.ch;
  if (!c) return;
  let wind = 0;
  const b = s.body;
  let maxHit = b ? b.hitJ : 0;
  if (s.flaps) for (const fb of s.flaps) if (fb.hitJ > maxHit) maxHit = fb.hitJ;
  if (b && dt > 0) {
    const ay = (b.v[1] - (s.pvy ?? b.v[1])) / dt, az = (b.v[2] - (s.pvz ?? b.v[2])) / dt;
    s.pvy = b.v[1]; s.pvz = b.v[2];
    wind += clamp(-2.5 * ay - 3.5 * az, -18000, 18000) + Math.min(22000, maxHit * 45);
  }
  const flapY = s.y - (c.x[2 * c.n] < 0 ? s.h * 0.65 : 0);
  const cd = Math.min(Math.hypot(cursor.x - s.x, cursor.y - s.y), Math.hypot(cursor.x - s.x, cursor.y - flapY)), cSp = Math.hypot(cursorVx, cursorVy);
  if (cd < Math.max(s.w, s.h) && cSp > 120) wind += Math.min(20000, cSp * 16 * (1 - cd / Math.max(s.w, s.h)));
  if (wind > T.gravity * 1.08) { c.rest = false; desk.redraw = true; }
  if (c.rest) return;
  stepChain(c, dt, { g: T.gravity, drag: NOTE.drag, bend: NOTE.bend, lift: NOTE.lift, root: 0.16, wind });
  s.face = s.flip = clamp(Math.atan2(c.x[2 * c.n + 1], c.x[2 * c.n]) / Math.PI);
  if (c.rest) {
    s.face = s.flip = s.flipTo = c.x[2 * c.n] < 0 ? 1 : 0; s.hit.setAttribute('aria-expanded', String(!!s.flipTo));
    s.squashV = (s.squashV || 0) + 1.5;
    if (!s.flipTo) s.ch = null;
    placeDom(s);
  }
  s.el.classList.toggle('flipped', c.rest && !!s.flipTo);
  s.el.classList.toggle('turning', !c.rest);
  desk.redraw = true;
}

return { deskX, deskY, unproj, syncHover, stepCards, setHover, pick3D };
}
