import { currentDesk } from './state.ts';
import { clamp, CORNER } from './tunables.ts';
import type { Card } from './layout.ts';

export interface Obb { x: number; y: number; hw: number; hh: number; u: number[]; v: number[] }
export interface Edges { l: number; t: number; r: number; b: number }

const dot2 = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1];

export function obb(s: Pick<Card, 'x' | 'y' | 'w' | 'h' | 'rot'>, x = s.x, y = s.y, rot = s.rot): Obb {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  return { x, y, hw: s.w / 2, hh: s.h / 2, u: [c, n], v: [-n, c] };
}

export const reach = (r: Obb, n: number[]) => r.hw * Math.abs(dot2(r.u, n)) + r.hh * Math.abs(dot2(r.v, n));

// For a hand-placed card, the closest clear position is either its original slot or
// flush with one or two obstacle edges. Only do this search when laying out a page.
export function fitSlot(s: Card, boxes: Edges[], fold: number): [number, number] {
  const desk = currentDesk(), { w, h, k } = desk.view, x0 = s.region * w, pad = 12 * k;
  const [hx, hy, hr] = s.slot ? (s.landing ? [s.x, s.y, s.home] : desk.homeOf(s)) : [s.x, s.y, s.rot];
  const r = obb(s, hx, hy, hr);
  r.hh += fold / 2;
  const dx = r.v[0] * fold / 2, dy = r.v[1] * fold / 2;
  const ex = reach(r, [1, 0]), ey = reach(r, [0, 1]);
  const x = clamp(hx - dx, x0 + ex + pad, x0 + w - ex - pad);
  const y = clamp(hy - dy, ey + pad, h - ey - pad);
  let bx = x, by = y, overlap = Infinity, distance = Infinity;
  const xs = [x, ...boxes.flatMap(b => [b.l - ex, b.r + ex])];
  const ys = [y, ...boxes.flatMap(b => [b.t - ey, b.b + ey])];
  for (const px of xs) for (const py of ys) {
    if (px < x0 + ex + pad || px > x0 + w - ex - pad || py < ey + pad || py > h - ey - pad) continue;
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (!overlap && d >= distance) continue;
    let area = 0;
    for (const b of boxes) {
      area += Math.max(0, Math.min(px + ex, b.r) - Math.max(px - ex, b.l))
        * Math.max(0, Math.min(py + ey, b.b) - Math.max(py - ey, b.t));
    }
    if (area < overlap || (area === overlap && d < distance)) {
      bx = px; by = py; overlap = area; distance = d;
    }
  }
  boxes.push({ l: bx - ex - pad, r: bx + ex + pad, t: by - ey - pad, b: by + ey + pad });
  return [bx + dx, by + dy];
}

export function cornerBox(x0: number, p?: number): Edges {
  const desk = currentDesk(), pad = p ?? 10 * desk.view.k;
  const c = ((2 * (CORNER.size + CORNER.lift) - Math.PI * desk.DOOR.R) * desk.view.k) / Math.SQRT2 + pad;
  return { l: x0 + desk.view.w - c, t: desk.view.h - c, r: x0 + desk.view.w, b: desk.view.h };
}

// Boxes no resting card should cover (desk px): name, tagline, links, folded page corner, and card box.
export function keepOut(x0: number): Edges[] {
  const desk = currentDesk(), p = 10 * desk.view.k;
  const out = [desk.nameEl, desk.taglineEl, desk.linksEl].map((el) => ({ l: el.offsetLeft, t: el.offsetTop, r: el.offsetLeft + el.offsetWidth, b: el.offsetTop + el.offsetHeight }));
  out.push(cornerBox(x0, 0));
  const d = desk.dealing && !desk.view.phone ? desk.pageDeck(Math.round(x0 / desk.view.w)) : null;
  if (d) { const sy = d.spotY ?? d.y, r = obb(d, d.spot, sy), ex = reach(r, [1, 0]), ey = reach(r, [0, 1]); out.push({ l: d.spot - ex, r: d.spot + ex, t: sy - ey, b: sy + ey }); }
  return out.map((b) => ({ l: b.l - p, t: b.t - p, r: b.r + p, b: b.b + p }));
}

export function placeable(s: Card, x: number, y: number, x0: number, boxes: Edges[], rot = s.rot): [number, number] {
  const desk = currentDesk(), r = obb(s, x, y, rot), ex = reach(r, [1, 0]), ey = reach(r, [0, 1]), m = 12 * desk.view.k;
  const onScreen = (px: number, py: number) => px - ex >= x0 + m - 0.5 && px + ex <= x0 + desk.view.w - m + 0.5 && py - ey >= m - 0.5 && py + ey <= desk.view.h - m + 0.5;
  const hits = (px: number, py: number, b: Edges) => Math.min(px + ex, b.r) > Math.max(px - ex, b.l) && Math.min(py + ey, b.b) > Math.max(py - ey, b.t);
  const loX = x0 + ex + m, hiX = x0 + desk.view.w - ex - m, midX = x0 + desk.view.w * 0.5;
  const loY = ey + m, hiY = desk.view.h - ey - m, midY = desk.view.h * 0.5;
  x = loX <= hiX ? clamp(x, loX, hiX) : midX;
  y = loY <= hiY ? clamp(y, loY, hiY) : midY;
  for (const b of boxes) {
    if (!hits(x, y, b)) continue;
    const all = [[b.r + ex + 1.5, y], [b.l - ex - 1.5, y], [x, b.b + ey + 1.5], [x, b.t - ey - 1.5]].filter(([px, py]) => onScreen(px, py));
    const clean = all.filter(([px, py]) => !boxes.some((q) => hits(px, py, q)));
    const opts = clean.length ? clean : all;
    if (opts.length) [x, y] = opts.reduce((p, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(p[0] - x, p[1] - y) ? q : p));
  }
  return [x, y];
}
