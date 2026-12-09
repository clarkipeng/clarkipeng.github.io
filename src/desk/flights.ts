import { currentDesk } from './state.ts';
import { REF_W, REF_H, MOTION, clamp, ANGLE } from './tunables.ts';
import type { Card } from './layout.ts';

export function mountFlights() {
const desk = currentDesk();
const { reduced, holdPage, T, sources, placeDom, next, turn, obb, reach, keepOut } = desk;

const homeOf = (s: Card): [number, number, number] => [(s.region + s.slot!.x / REF_W) * desk.view.w, (s.slot!.y / REF_H) * desk.view.h, s.slot!.r];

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
  if (!cards.length) return;
  if (hold) { for (const s of cards) s.rel = -1; atHome(region, () => holdPage(desk.sim!)); }
  const t0 = now() + delay;
  cards.forEach((s, k) => { deal(s, deck, t0 + DRAW.fan + k * T.drawStagger, homeOf(s)); });
  deck.z = ++desk.topZ;
  flights.on = true;
  stepFlights(0);
}

function atHome(region: number, fn: () => void) {
  const cards = sources.filter((s) => s.region === region && s.featured);
  const was = cards.map(({ x, y, rot, flying, deck, face, lift }) => ({ x, y, rot, flying, deck, face, lift }));
  for (const s of cards) { [s.x, s.y, s.rot] = homeOf(s); s.flying = false; s.deck = null; s.face = 0; s.lift = 0; }
  fn();
  cards.forEach((s, i) => Object.assign(s, was[i]));
}

function deal(s: Card, deck: Card, at: number, [x, y, r]: number[]) {
  const ur = upright(s);
  if (s.body) { desk.phys?.world.remove(s.body); s.body = null; }
  s.fly = { out: true, at, x, y, r, deck, ur };
  Object.assign(s, { flying: true, face: 0, flip: 0, flipTo: 0, flipActive: false, ch: null, kb: null });
  s.el.classList.add('flying'); s.el.classList.remove('flipped'); s.hit.setAttribute('aria-expanded', 'false');
}

function pileUp(region: number, own = false) {
  const deck = pageDeck(region);
  if (desk.view.phone || !desk.gpu || reduced || !deck) return;
  if (region !== desk.page) desk.resetBox(deck);
  const cards = sources.filter((s) => s.region === region && decked(s) && !s.deck && !s.fly && !s.dragging && !s.tossed && (own || region !== desk.page || !s.slot)).sort((a, b) => b.order - a.order);
  for (const s of cards) {
    if (s.body) { desk.phys?.world.remove(s.body); s.body = null; }
    deck.pile.push(s);
    Object.assign(s, { deck, flying: true, face: 0, flip: 0, flipTo: 0, flipActive: false, ch: null, kb: null });
    s.el.classList.add('flying'); s.el.classList.remove('flipped'); s.hit.setAttribute('aria-expanded', 'false');
  }
  if (cards.length) { deck.z = ++desk.topZ; deck.dirty = true; if (!deck.tossed) desk.moveDeck(deck); }
}

function stepFlights(dt: number) {
  if (!flights.on) return;
  flights.t += dt;
  let busy = false;
  for (const s of sources) {
    const k = s.fly;
    if (!k) continue;
    if (k.out) {
      if (!k.launched) {
        if (flights.t >= k.at) {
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
        s.fly = null; s.flying = false; s.falling = true;
        s.el.classList.remove('flying');
      }
    } else {
      const slotIdx = k.deck.pile.length;
      if (flights.t < k.at) { busy = true; continue; }
      if (!k.launched) {
        k.launched = true; s.z = ++desk.topZ;
        desk.launchFlightBody(s, slotIdx);
      }
      const u = clamp((flights.t - k.at) / Math.max(k.dur, 0.1));
      if (u >= 0.7 && !k.inside) { k.inside = true; s.z = pileZ(k.deck, slotIdx); }
      if (u < 1) {
        busy = true;
      } else {
        if (s.body) { desk.phys?.world.remove(s.body); s.body = null; }
        k.deck.pile.push(s);
        [s.x, s.y, s.rot] = pilePose(k.deck, k.deck.pile.length - 1, s);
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

function endFlights(region: number | null = null) {
  for (const s of sources) {
    if (region != null && s.region !== region) continue;
    const k = s.fly;
    if (!k) continue;
    if (s.body) { desk.phys?.world.remove(s.body); s.body = null; }
    if (k.in) { if (!k.deck.pile.includes(s)) k.deck.pile.push(s); s.deck = k.deck; s.fly = null; k.deck.dirty = true; continue; }
    if (s.deck === k.deck) { const idx = k.deck.pile.indexOf(s); if (idx >= 0) k.deck.pile.splice(idx, 1); s.deck = null; k.deck.dirty = true; }
    s.el.classList.remove('flying');
    Object.assign(s, { x: k.x, y: k.y, rot: k.r, flying: false, fly: null, rel: 1e3, face: 0, lift: 0 });
    placeDom(s);
  }
  flights.on = sources.some((s) => s.fly);
}

const pageDeck = (r: number) => sources.find((s) => s.more && s.region === r);
const decked = (s: Card) => s.kind !== 'deck';
const onDesk = (r: number) => sources.filter((o) => o.region === r && decked(o) && !o.deck && !o.dragging);
let lastEmptyAt = 0;
function deckClick(deck: Card, e: MouseEvent | KeyboardEvent) {
  if (deck.dropping || (deck.wait || 0) > 0) return;
  if (!deck.pile.length) {
    if (performance.now() - lastEmptyAt > 350) boxGather(deck); else deck.squashV = (deck.squashV || 0) + 8;
    return;
  }
  if (e.type === 'keydown') { if (e.shiftKey) deckDouble(deck); else drawMore(deck); return; }
  if ((e as MouseEvent).shiftKey) { boxGather(deck); return; }
  if ((e as MouseEvent).detail >= 2) { drawMore(deck, true); return; }
  if (deck.pile.length === 1) lastEmptyAt = performance.now();
  drawMore(deck);
}
function pullFromBox(deck: Card) {
  if (desk.view.phone || turn.on || deck.dropping || (deck.wait || 0) > 0 || !deck.pile.length) return null;
  const s = deck.pile.pop()!, idx = deck.pile.length;
  deck.dirty = true; deck.lidT = 0; deck.outFor = 0.45;
  desk.moveDeck(deck);
  const [mx, my, mr] = mouthPose(deck, idx, s);
  if (!s.slot) {
    const [fx, fy, fr] = freeSlot(s);
    s.slot = { x: ((fx - s.region * desk.view.w) / desk.view.w) * REF_W, y: (fy / desk.view.h) * REF_H, w: s.baseW, r: fr };
  }
  Object.assign(s, {
    deck: null, fly: null, flying: false, x: mx, y: my, rot: mr,
    face: 0, flip: 0, flipTo: 0, flipActive: false, over: false, snap: 0,
    dragging: true, falling: false, kb: null, hoverAnchor: null,
    z: ++desk.topZ,
  });
  s.el.classList.remove('flying', 'flipped', 'turning');
  s.el.classList.add('dragging');
  s.hit.setAttribute('aria-expanded', 'false');
  desk.spawnPulledBody(s, mx, my, mr, desk.boxDims(deck).D * 0.55);
  placeDom(s);
  return s;
}
function drawMore(deck: Card, all = false) {
  if (desk.view.phone || turn.on) return;
  const take = all ? deck.pile.slice().reverse() : deck.pile.slice(-1);
  if (!take.length) { deck.squashV = (deck.squashV || 0) + 8; return; }
  if (deck.lidT > 0.35) { deck.drawAsk = { all }; return; }
  take.forEach((s, i) => {
    const [x, y, r] = s.slot ? homeOf(s) : freeSlot(s);
    if (!s.slot) s.slot = { x: ((x - s.region * desk.view.w) / desk.view.w) * REF_W, y: (y / desk.view.h) * REF_H, w: s.baseW, r };
    deal(s, deck, now() + i * T.drawStagger, [x, y, r]);
  });
  deck.z = ++desk.topZ;
  flights.on = true;
  stepFlights(0);
}
function boxGather(deck: Card) {
  if (turn.on) return;
  if (deck.bx.at !== 0 || deck.lidT > 0) { deck.gatherAsk = true; return; }
  const out = onDesk(deck.region);
  if (out.length) gather(out, deck);
}
function deckDouble(deck: Card) {
  const out = onDesk(deck.region);
  if (out.length) gather(out, deck); else drawMore(deck, true);
}
function gather(cards: Card[], deck: Card) {
  cards.sort((a, b) => b.order - a.order).forEach((s, i) => collect(s, deck, now() + i * GATHER.stagger));
  flights.on = true;
  stepFlights(0);
}
function collect(s: Card, deck: Card, at: number, dur = GATHER.dur, say = '') {
  const open = s.flipTo > 0 || s.flip > 0.5;
  deck.z = ++desk.topZ;
  s.fly = { in: true, deck, at, dur, open, say };
  Object.assign(s, { snap: 0, over: false, flying: true, flip: 0, flipTo: 0, flipActive: false, ch: null, kb: null });
  s.el.classList.add('flying'); s.el.classList.remove('flipped', 'turning', 'dragging'); s.hit.setAttribute('aria-expanded', 'false');
}
function putBack(s: Card, deck: Card) {
  const focused = s.el.contains(document.activeElement);
  collect(s, deck, now(), s.snap! > 0.99 ? desk.BOX.put : GATHER.dur, s.hit.getAttribute('aria-label')!.replace(/: [^:]*$/, ''));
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
  const r = clamp(gauss * ANGLE.jitter, -ANGLE.max, ANGLE.max), b = obb({ ...s, rot: r }), ex = reach(b, [1, 0]), ey = reach(b, [0, 1]);
  const pad = 24 * desk.view.k, m = 32 * desk.view.k, step = 16;
  const near = sources.filter((o) => o !== s && o.region === s.region && !o.deck && o.kind !== 'deck');
  const boxes = keepOut(x0).concat(near.map((o) => {
    const q = obb(o), qx = reach(q, [1, 0]), qy = reach(q, [0, 1]);
    return { l: o.x - qx, r: o.x + qx, t: o.y - qy, b: o.y + qy };
  }));
  const over = (x: number, y: number, p: number) => boxes.reduce((sum, q) => sum + Math.max(0, Math.min(x + ex, q.r + p) - Math.max(x - ex, q.l - p)) * Math.max(0, Math.min(y + ey, q.b + p) - Math.max(y - ey, q.t - p)), 0);
  let best = [Infinity, x0 + desk.view.w / 2, desk.view.h / 2];
  for (let y = m + ey; y <= desk.view.h - m - ey; y += step) for (let x = x0 + m + ex; x <= x0 + desk.view.w - m - ex; x += step) {
    const score = over(x, y, 0) * 1e4 + over(x, y, pad) * 10 + Math.hypot(x - x0 - desk.view.w / 2, y - desk.view.h / 2);
    if (score < best[0]) best = [score, x, y];
  }
  return [best[1], best[2], r];
}
return { pageDeck, decked, endFlights, homeOf, pileUp, freeSlot, mouthPose, flights, drawFrom, gather, atHome,
  deckClick, pullFromBox, putBack, overDeck, easeOutQuart, pilePose, DRAW, boxGather, drawMore,
  stepFlights, INTRO_DELAY };
}
