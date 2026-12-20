import { currentDesk } from './state.ts';
import { REF_W, REF_H, MOTION, clamp, ANGLE } from './tunables.ts';
import type { Card } from './layout.ts';
import { obb, reach, keepOut } from './bounds.ts';
import { setMotion, stow, unstow } from './motion.ts';

export function mountFlights() {
const desk = currentDesk();
const { reduced, holdPage, T, sources, placeDom, next, turn } = desk;

function homeOf(s: Card): [number, number, number] {
  const { x, y, r } = s.slot!;
  if (s.landing) return [...s.landing, r];
  const { w, sx = 0, sy = 0, sw = w, sh = desk.view.h } = desk.view;
  return [s.region * w + sx + (x / REF_W) * sw, sy + (y / REF_H) * sh, r];
}

// Physical rigid-body deal & gather timing: cards launch as real 3D bodies from the box mouth and are guided by forces in physics.ts.
const DRAW = { dur: 0.72, fan: 0.22 };
const upright = (s: Card) => (s.w > s.h ? 90 : 0);
const GATHER = { dur: 0.36, stagger: 0.05 };
const INTRO_DELAY = 0.15 + MOTION.settle;
const flights = { on: false, t: 0 };
const now = () => (flights.on ? flights.t : (flights.t = 0));
const easeOutQuart = (u: number) => 1 - (1 - u) ** 4;

const along = (d: { x: number; y: number; rot: number }, off: number, up = 0) => {
  const a = (d.rot * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  return [d.x - off * c + up * n, d.y - off * n - up * c];
};
function pilePose(d: Card, i: number, s: Card, ur = upright(s)) {
  const bW = desk.boxDims(d).W, pw = Math.min(s.w, s.h), lt = d.lidT || 0;
  const peek = (3.5 + i * 3.2 + (d.peekT || 0) * 11) * desk.view.k * (1 - lt) - 1.5 * desk.view.k * lt;
  return [...along(d, bW / 2 - pw / 2 + peek), d.rot + ur];
}
function mouthPose(d: Card, _i: number, s: Card) {
  const bW = desk.boxDims(d).W, pw = Math.min(s.w, s.h);
  return [...along(d, bW / 2 + pw * 0.5 + 8 * desk.view.k), d.rot + upright(s)];
}
const pileZ = (d: Card, i: number) => d.z - 1 + (i + 1) * 1e-3;

function drawFrom(region: number, { delay = 0, hold = true }: { delay?: number; hold?: boolean } = {}) {
  endFlights(region);
  const deck = pageDeck(region);
  if (desk.view.phone || !desk.gpu || reduced || !deck) return;
  pileUp(region, true);
  const cards = deck.pile.filter((s) => s.featured).reverse();
  if (!cards.length) { next(); return; }
  if (hold) holdPage(region);
  const t0 = now() + delay;
  cards.forEach((s, k) => { deal(s, deck, t0 + DRAW.fan + k * T.drawStagger, homeOf(s)); });
  deck.z = ++desk.topZ;
  flights.on = true;
  stepFlights(0);
}

function atHome(region: number, fn: () => void) {
  const cards = sources.filter((s) => s.region === region && s.featured);
  const was = cards.map(({ x, y, rot, fly, deck, face, lift }) => ({ x, y, rot, fly, deck, face, lift }));
  for (const s of cards) { [s.x, s.y, s.rot] = homeOf(s); Object.assign(s, { fly: null, deck: null, face: 0, lift: 0 }); }
  fn();
  cards.forEach((s, i) => Object.assign(s, was[i]));
}

function deal(s: Card, deck: Card, at: number, [x, y, r]: number[]) {
  desk.setHover(s, false);
  const ur = upright(s);
  desk.releaseBody(s);
  stow(s); s.face = 0;
  s.fly = { out: true, at, x, y, r, deck, ur };
}

function pileUp(region: number, own = false) {
  const deck = pageDeck(region);
  if (desk.view.phone || !desk.gpu || reduced || !deck) return;
  if (region !== desk.page) desk.resetBox(deck);
  const rankX = (s: Card) => (s.slot ? s.slot.x : -s.order);
  const cards = sources.filter((s) => s.region === region && decked(s) && !s.deck && !s.fly && s.motion.k !== 'drag' && !s.tossed && (own || region !== desk.page || !s.slot))
    .sort((a, b) => Number(!!a.slot) - Number(!!b.slot) || rankX(b) - rankX(a));
  for (const s of cards) {
    desk.setHover(s, false);
    desk.releaseBody(s);
    s.pileSlot = deck.pile.length;
    deck.pile.push(s);
    stow(s);
    Object.assign(s, { deck, face: 0 });
  }
  if (cards.length) { deck.z = ++desk.topZ; deck.dirty = true; if (!deck.tossed) desk.moveDeck(deck); }
}

function stepFlights(dt: number) {
  if (!flights.on) return;
  flights.t += dt;
  for (const d of sources) {
    if (d.kind !== 'deck' || (d.lidT || 0) <= 0.01) continue;
    if (sources.some((s) => s.fly?.out && !s.fly.launched && s.fly.deck === d && flights.t >= s.fly.at)) {
      for (const s of sources) if (s.fly?.out && !s.fly.launched && s.fly.deck === d) s.fly.at += dt;
    }
  }
  let busy = false;
  for (const s of sources) {
    const k = s.fly;
    if (!k) continue;
    if (k.out) {
      if (!k.launched) {
        if (flights.t >= k.at) {
          if ((k.deck.lidT || 0) > 0.01) { busy = true; continue; }
          const idx = Math.max(0, k.deck.pile.indexOf(s)), nBefore = Math.max(1, k.deck.pile.length);
          if (s.deck === k.deck) { k.deck.pile.splice(idx, 1); k.deck.dirty = true; }
          [s.x, s.y, s.rot] = pilePose(k.deck, idx, s, k.ur);
          k.x0 = s.x; k.y0 = s.y; k.r0 = s.rot;
          s.deck = null; k.launched = true; s.z = ++desk.topZ;
          desk.launchFlightBody(s, idx, nBefore);
        }
        busy = true;
      } else if (flights.t < k.at + DRAW.dur) {
        busy = true;
      } else {
        unstow(s); setMotion(s, { k: 'fall' });
      }
    } else {
      const slotIdx = k.slotIdx ?? k.deck.pile.length;
      if (flights.t < k.at) { busy = true; continue; }
      if (!k.launched) {
        k.launched = true; s.z = ++desk.topZ;
        desk.launchFlightBody(s, slotIdx);
      }
      const uRaw = (flights.t - k.at) / Math.max(k.dur, 0.1);
      if (!k.poised && !k.aligned && uRaw >= 0.58) {
        let notReady = (k.deck.lidT || 0) > 0.25;
        if (!notReady && s.body && k.deck.body) {
          const bd = desk.boxDims(k.deck), da = (k.deck.rot * Math.PI) / 180, dc = Math.cos(da), ds = Math.sin(da);
          const dx = s.body.x[0] - k.deck.body.x[0], dy = s.body.x[1] - k.deck.body.x[1];
          const lx = dc * dx + ds * dy, ly = -ds * dx + dc * dy, pw = Math.min(s.w, s.h), kv = desk.view.k;
          notReady = s.body.x[2] > bd.D - 2 * kv || lx > -bd.W * 0.5 - pw * 0.25 || Math.abs(ly) > 12 * kv;
        }
        if (!notReady) k.aligned = true;
        else if ((k.waitT = (k.waitT || 0) + dt) < 0.45) k.at += dt;
        else k.aligned = true;
      }
      const u = clamp((flights.t - k.at) / Math.max(k.dur, 0.1));
      if (u >= 0.72 && !k.inside) { k.inside = true; s.z = pileZ(k.deck, slotIdx); }
      if (u < 1) {
        busy = true;
      } else {
        desk.releaseBody(s);
        if (!k.deck.pile.includes(s)) {
          s.pileSlot = slotIdx;
          let ins = k.deck.pile.length;
          while (ins > 0 && (k.deck.pile[ins - 1].pileSlot ?? (ins - 1)) > slotIdx) ins--;
          k.deck.pile.splice(ins, 0, s);
        }
        [s.x, s.y, s.rot] = pilePose(k.deck, k.deck.pile.indexOf(s), s);
        Object.assign(s, { deck: k.deck, face: 0, lift: 0, fly: null });
        k.deck.dirty = true; k.deck.squashV = (k.deck.squashV || 0) + 8;
        if (k.say) say(`${k.say} put back, ${k.deck.pile.length} card${k.deck.pile.length === 1 ? '' : 's'} in the box`);
      }
    }
    placeDom(s);
  }
  flights.on = busy;
  if (!busy) next();
}

// Straight home onto the desk, out of its box's pile if it was in one.
function sendHome(s: Card) {
  const d = s.deck;
  if (d) { const i = d.pile.indexOf(s); if (i >= 0) d.pile.splice(i, 1); d.dirty = true; }
  [s.x, s.y, s.rot] = homeOf(s);
  unstow(s);
}

function endFlights(region: number | null = null) {
  for (const s of sources) {
    if (region != null && s.region !== region) continue;
    const k = s.fly;
    if (!k) continue;
    desk.releaseBody(s);
    if (k.in) {
      if (!k.deck.pile.includes(s)) {
        const slotIdx = k.slotIdx ?? k.deck.pile.length;
        s.pileSlot = slotIdx;
        let ins = k.deck.pile.length;
        while (ins > 0 && (k.deck.pile[ins - 1].pileSlot ?? (ins - 1)) > slotIdx) ins--;
        k.deck.pile.splice(ins, 0, s);
      }
      s.deck = k.deck; s.fly = null; k.deck.dirty = true; continue;
    }
    if (s.deck === k.deck) { const idx = k.deck.pile.indexOf(s); if (idx >= 0) k.deck.pile.splice(idx, 1); s.deck = null; k.deck.dirty = true; }
    unstow(s);
    Object.assign(s, { x: k.x, y: k.y, rot: k.r, rel: 1e3 });
    placeDom(s);
  }
  flights.on = sources.some((s) => s.fly);
}

const pageDeck = (r: number) => sources.find((s) => s.more && s.region === r);
const decked = (s: Card) => s.kind !== 'deck';
const onDesk = (r: number) => sources.filter((o) => o.region === r && decked(o) && !o.deck && o.motion.k !== 'drag' && !o.tossed && !o.fly?.in);
let lastEmptyAt = 0;
function deckClick(deck: Card, e: MouseEvent | KeyboardEvent) {
  if (deck.dropping || (deck.wait || 0) > 0) return;
  const avail = deck.pile.filter((s) => !s.fly);
  if (!avail.length) {
    if (performance.now() - lastEmptyAt > 350) boxGather(deck); else deck.squashV = (deck.squashV || 0) + 8;
    return;
  }
  if (e.type === 'keydown') { if (e.shiftKey) deckDouble(deck); else drawMore(deck); return; }
  if ((e as MouseEvent).shiftKey) { boxGather(deck); return; }
  if ((e as MouseEvent).detail >= 2) { drawMore(deck, true); return; }
  if (avail.length === 1) lastEmptyAt = performance.now();
  drawMore(deck);
}
function pullFromBox(deck: Card) {
  if (desk.view.phone || turn.on || deck.dropping || (deck.wait || 0) > 0 || !deck.pile.length) return null;
  let pickIdx = deck.pile.length - 1;
  while (pickIdx >= 0 && deck.pile[pickIdx].fly) pickIdx--;
  if (pickIdx < 0) return null;
  const [s] = deck.pile.splice(pickIdx, 1), idx = pickIdx;
  desk.setHover(s, false);
  deck.dirty = true; deck.lidT = 0; deck.outFor = 0.45; deck.drawAsk = null; deck.gatherAsk = false;
  desk.moveDeck(deck);
  const [mx, my, mr] = mouthPose(deck, idx, s);
  if (!s.slot || s.overflow) {
    const [fx, fy, fr] = freeSlot(s);
    s.slot = { x: ((fx - s.region * desk.view.w) / desk.view.w) * REF_W, y: (fy / desk.view.h) * REF_H, w: s.baseW, r: fr };
  }
  unstow(s);
  Object.assign(s, { x: mx, y: my, rot: mr, flipActive: false, over: false, snap: 0, z: ++desk.topZ });
  setMotion(s, { k: 'drag', target: null });
  s.hit.setAttribute('aria-expanded', 'false');
  desk.spawnPulledBody(s, mx, my, mr, desk.boxDims(deck).D * 0.55);
  placeDom(s);
  return s;
}
// Every draw is an ask that adds to the pending one, so clicks made while the lid opens all deal; serveDraw is the one
// place an ask turns into flights, as soon as the lid is open enough to pass a card.
function drawMore(deck: Card, all = false) {
  if (desk.view.phone || turn.on) return;
  if (!deck.pile.some((s) => !s.fly)) { deck.squashV = (deck.squashV || 0) + 8; return; }
  const a = deck.drawAsk;
  deck.gatherAsk = false;
  deck.drawAsk = { all: all || !!a?.all, n: (a?.n ?? 0) + 1 };
  serveDraw(deck);
}
const LID_PASS = 0.35;
function serveDraw(deck: Card) {
  const a = deck.drawAsk;
  if (!a || deck.lidT > LID_PASS) return;
  deck.drawAsk = null;
  const avail = deck.pile.filter((s) => !s.fly), take = (a.all ? avail : avail.slice(-a.n)).reverse();
  if (!take.length) return;
  take.forEach((s, i) => {
    const [x, y, r] = !s.overflow && s.slot ? homeOf(s) : freeSlot(s);
    if (!s.slot || s.overflow) s.slot = { x: ((x - s.region * desk.view.w) / desk.view.w) * REF_W, y: (y / desk.view.h) * REF_H, w: s.baseW, r };
    deal(s, deck, now() + i * T.drawStagger, [x, y, r]);
  });
  deck.z = ++desk.topZ;
  flights.on = true;
  stepFlights(0);
}
function boxGather(deck: Card) {
  if (turn.on) return;
  deck.drawAsk = null;
  if (deck.bx.at !== 0 || deck.lidT > 0) { deck.gatherAsk = true; return; }
  deck.gatherAsk = false;
  const out = onDesk(deck.region);
  if (out.length) gather(out, deck);
}
function deckDouble(deck: Card) {
  const out = onDesk(deck.region);
  if (out.length) boxGather(deck); else drawMore(deck, true);
}
function gather(cards: Card[], deck: Card) {
  const base = deck.pile.length + sources.filter((o) => o.fly?.in && o.fly.deck === deck).length;
  const posX = (s: Card) => (s.body ? s.body.x[0] : s.x);
  cards.sort((a, b) => posX(b) - posX(a)).forEach((s, i) => collect(s, deck, now() + i * GATHER.stagger, GATHER.dur, '', base + i));
  flights.on = true;
  stepFlights(0);
}
function collect(s: Card, deck: Card, at: number, dur = GATHER.dur, say = '', slotIdx?: number) {
  desk.setHover(s, false);
  const open = s.flipTo > 0 || s.flip > 0.5;
  const idx = slotIdx ?? (deck.pile.length + sources.filter((o) => o !== s && o.fly?.in && o.fly.deck === deck).length);
  deck.z = ++desk.topZ; deck.welcome = false;
  stow(s);
  s.fly = { in: true, deck, at, dur, open, say, slotIdx: idx };
  Object.assign(s, { snap: 0, over: false });
}
function putBack(s: Card, deck: Card) {
  const focused = s.el.contains(document.activeElement);
  const dur = (s.snap || 0) > 0.96 && (deck.lidT || 0) < 0.2 ? desk.BOX.put : 0.48;
  collect(s, deck, now(), dur, s.hit.getAttribute('aria-label')!.replace(/: [^:]*$/, ''));
  flights.on = true; stepFlights(0);
  if (focused) deck.hit.focus({ preventScroll: true });
}
const live = desk.root.appendChild(Object.assign(document.createElement('p'), { className: 'live' }));
live.setAttribute('aria-live', 'polite');
const say = (text: string) => { live.textContent = text; };

function overDeck(deck: Card, x: number, y: number, pad = 0) {
  const r = obb(deck), ex = reach(r, [1, 0]) + pad, ey = reach(r, [0, 1]) + pad;
  return Math.abs(x - deck.x) < ex && Math.abs(y - deck.y) < ey;
}
function freeSlot(s: Card) {
  const x0 = s.region * desk.view.w, gauss = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const r = clamp(gauss * ANGLE.jitter, -ANGLE.max, ANGLE.max), b = obb(s, s.x, s.y, r), ex = reach(b, [1, 0]), ey = reach(b, [0, 1]);
  const pad = 24 * desk.view.k, m = 32 * desk.view.k, step = 16;
  const near = sources.filter((o) => o !== s && o.region === s.region && o.kind !== 'deck' && !o.tossed && !o.fly?.in && (!o.deck || !!o.fly?.out));
  const boxes = keepOut(x0).concat(near.map((o) => {
    const ox = o.fly?.out ? o.fly.x : o.body ? o.body.x[0] : o.x;
    const oy = o.fly?.out ? o.fly.y : o.body ? o.body.x[1] : o.y;
    const or = o.fly?.out ? o.fly.r : o.body ? (Math.atan2(-o.body.R[1], o.body.R[4]) * 180) / Math.PI : o.rot;
    const q = obb(o, ox, oy, or), qx = reach(q, [1, 0]), qy = reach(q, [0, 1]);
    return { l: ox - qx, r: ox + qx, t: oy - qy, b: oy + qy };
  }));
  const over = (x: number, y: number, p: number) => boxes.reduce((sum, q) => sum + Math.max(0, Math.min(x + ex, q.r + p) - Math.max(x - ex, q.l - p)) * Math.max(0, Math.min(y + ey, q.b + p) - Math.max(y - ey, q.t - p)), 0);
  let best = [Infinity, x0 + desk.view.w / 2, desk.view.h / 2];
  for (let y = m + ey; y <= desk.view.h - m - ey; y += step) for (let x = x0 + m + ex; x <= x0 + desk.view.w - m - ex; x += step) {
    const score = over(x, y, 0) * 1e4 + over(x, y, pad) * 10 + Math.hypot(x - x0 - desk.view.w / 2, y - desk.view.h / 2);
    if (score < best[0]) best = [score, x, y];
  }
  return [best[1], best[2], r];
}
return { pageDeck, decked, endFlights, sendHome, homeOf, pileUp, freeSlot, mouthPose, flights, drawFrom, gather, atHome,
  deckClick, pullFromBox, putBack, overDeck, easeOutQuart, pilePose, DRAW, boxGather, drawMore, serveDraw,
  stepFlights, INTRO_DELAY };
}
