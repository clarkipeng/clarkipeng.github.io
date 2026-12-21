import type { Card } from './layout.ts';

// What a card on the desk is doing, as one tagged record: a card can't be dragged and falling at once, and leaving a
// state drops what it held (a nudge's target, a drag's pointer). A nudge ends by the clock, not a timer, so nothing
// outlives it.
export type DragTarget = { cx: number; cy: number; lx: number; ly: number; ox?: number; oy?: number; yaw: number; vx: number; vy: number };
export type Motion =
  | { k: 'rest' }
  | { k: 'fall' } // let go: settling until its body sleeps
  | { k: 'nudge'; tx: number; ty: number; until: number; t: number } // arrow keys: held up toward (tx, ty) until `until` (ms), then lowered there; t is the time spent lowering
  | { k: 'drag'; target: DragTarget | null }; // the pointer's latest position, null before the first move
export const REST: Motion = { k: 'rest' };

// The only writer of a card's motion and of its element's 'dragging' class.
export function setMotion(s: Card, m: Motion) {
  (s as { motion: Motion }).motion = m;
  s.el.classList.toggle('dragging', m.k === 'drag');
  if (m.k === 'drag' || m.k === 'nudge') s.hoverAnchor = null;
}

// A card is away from the desk while it flies or sits in its box; its element's 'flying' class follows stow and unstow.
export const away = (s: Card) => !!(s.fly || s.deck);

// Into a flight or the box, closed and still; the caller then sets s.fly or s.deck. Its face eases shut on the way
// (a dealt card's starts shut).
export function stow(s: Card) {
  setMotion(s, REST);
  Object.assign(s, { flip: 0, flipTo: 0, flipActive: false, ch: null });
  s.el.classList.add('flying'); s.el.classList.remove('flipped', 'turning');
  s.hit.setAttribute('aria-expanded', 'false');
}

// Back on the desk: a flight landed, the box tipped it out, or its page sent it home.
export function unstow(s: Card) {
  Object.assign(s, { fly: null, deck: null, face: 0, flip: 0, flipTo: 0, lift: 0, pulling: false, pullU: 0 });
  s.el.classList.remove('flying', 'flipped', 'turning');
}
