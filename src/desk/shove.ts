import { currentDesk } from './state.ts';
import { clamp, CORNER } from './tunables.ts';
import type { Card } from './layout.ts';

export interface Obb { x: number; y: number; hw: number; hh: number; u: number[]; v: number[] }
export interface Edges { l: number; t: number; r: number; b: number }

export function mountShove() {
const desk = currentDesk();
const { nameEl, taglineEl, linksEl, DOOR } = desk;

// Oriented bounding-box & keep-out geometry used by 3D desk-plane boundary forces.
const dot2 = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1];
function obb(s: Card, x = s.x, y = s.y, rot = s.rot): Obb {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  return { x, y, hw: s.w / 2, hh: s.h / 2, u: [c, n], v: [-n, c] };
}
const reach = (r: Obb, n: number[]) => r.hw * Math.abs(dot2(r.u, n)) + r.hh * Math.abs(dot2(r.v, n));

// Boxes no resting card should cover (desk px): name, tagline, links, folded page corner, and card box.
function keepOut(x0: number) {
  const p = 10 * desk.view.k, out = [nameEl, taglineEl].map((el) => ({ l: el.offsetLeft, t: el.offsetTop, r: el.offsetLeft + el.offsetWidth, b: el.offsetTop + el.offsetHeight }));
  const lb = linksEl.getBoundingClientRect();
  out.push({ l: x0 + lb.left, t: lb.top, r: x0 + lb.right, b: lb.bottom });
  out.push(cornerBox(x0, 0));
  const d = desk.dealing && !desk.view.phone ? desk.pageDeck(Math.round(x0 / desk.view.w)) : null;
  if (d) { const sy = d.spotY ?? d.y, r = obb(d, d.spot, sy), ex = reach(r, [1, 0]), ey = reach(r, [0, 1]); out.push({ l: d.spot - ex, r: d.spot + ex, t: sy - ey, b: sy + ey }); }
  return out.map((b) => ({ l: b.l - p, t: b.t - p, r: b.r + p, b: b.b + p }));
}

function cornerBox(x0: number, p = 10 * desk.view.k): Edges {
  const c = (2 * (CORNER.size + CORNER.lift) - Math.PI * DOOR.R) * desk.view.k / Math.SQRT2 + p;
  return { l: x0 + desk.view.w - c, t: desk.view.h - c, r: x0 + desk.view.w, b: desk.view.h };
}

function placeable(s: Card, x: number, y: number, x0: number, boxes: Edges[]) {
  const r = obb(s), ex = reach(r, [1, 0]), ey = reach(r, [0, 1]), m = 12 * desk.view.k;
  const onScreen = (px: number, py: number) => px - ex >= x0 + m - 0.5 && px + ex <= x0 + desk.view.w - m + 0.5 && py - ey >= m - 0.5 && py + ey <= desk.view.h - m + 0.5;
  x = clamp(x, Math.min(x0 + ex + m, s.x), Math.max(x0 + desk.view.w - ex - m, s.x));
  y = clamp(y, Math.min(ey + m, s.y), Math.max(desk.view.h - ey - m, s.y));
  for (const b of boxes) {
    if (Math.min(x + ex, b.r) <= Math.max(x - ex, b.l) || Math.min(y + ey, b.b) <= Math.max(y - ey, b.t)) continue;
    const opts = [[b.r + ex + 1.5, y], [b.l - ex - 1.5, y], [x, b.b + ey + 1.5], [x, b.t - ey - 1.5]].filter(([px, py]) => onScreen(px, py));
    if (opts.length) [x, y] = opts.reduce((p, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(p[0] - x, p[1] - y) ? q : p));
  }
  return [x, y];
}

return { obb, reach, placeable, keepOut, cornerBox };
}
