import { currentDesk, type Desk } from './state.ts';
import { PHONE, clamp, REF_W, REF_H, TOK, lin, PAPER, CORNER } from './tunables.ts';
import { type Chain, NS, paperChain } from './note.ts';
import type { Body as PBody } from './physics.ts';
import type { Mark, TallySurface } from './tally.ts';
import type { Print } from './stamp.ts';
import { type Motion, REST, setMotion, unstow } from './motion.ts';
import { EYE_F, depthScale, project } from './camera.ts';
import { fitSlot, keepOut } from './bounds.ts';

// ---------- types ----------

export type Ease = (u: number) => number;
export type V3 = number[]; // [x, y, z]
// A rectangle (CSS or design px).
export interface Rect { x: number; y: number; w: number; h: number }
// A card's size and what it shows, for one width (cardBox, fitCard; design px).
export interface CardBox { w: number; h: number; media: Rect | null; lines?: string[]; sub?: string; titled?: boolean; baseline?: number }
export interface OutFlight { out: true; in?: undefined; at: number; dur?: number; x: number; y: number; r: number; deck: Card; ur: number; rank?: number; x0?: number; y0?: number; z0?: number; r0?: number; slotIdx?: number; launched?: boolean }
export interface InFlight { in: true; out?: undefined; deck: Card; at: number; dur: number; open: boolean; say: string; x0?: number; y0?: number; z0?: number; r0?: number; phi0?: number; poised?: boolean; guide?: { at: number; duration: number; pos: Float64Array; q: Float64Array }; slotIdx: number; launched?: boolean; inside?: boolean }
type Flight = OutFlight | InFlight;
// A tween of one value (the card box's tuck).
interface Tween { at: number; from: number; to: number; t: number; dur: number; ease: Ease }
// The card box's pencil tally (tallySetup).
interface Tally { t: number; free: number; gen: number; marks: Mark[]; shown: boolean; surf?: TallySurface; dirty?: boolean }
// A clip: its address and where it starts (s).
export interface Clip { src: string; start: number }
// A video element with its queued play/pause/seek chain and the start of the clip it holds.
export type Video = HTMLVideoElement & { op?: Promise<unknown>; clipStart: number };
// A card on the desk, or a page's card box (more) or its lid (lid). Fields after the DOM's are set by layout,
// placeDecks, buildAtlas and the like before anything reads them.
export interface Card {
  id: number; el: HTMLElement; hit: HTMLElement; img: HTMLImageElement | null; key: string; kind: string;
  backEl: HTMLElement | null; backParas: string[] | null;
  region: number; featured: boolean; inkHex: string | undefined; still: string | undefined;
  backLinks: HTMLAnchorElement[] | null; flip: number; flipTo: number; face: number; deck: Card | null;
  frame: number[]; baseFrame: number[]; focus: number[] | null; contain: boolean;
  slot: { x: number; y: number; w: number; r: number } | null; baseW: number; order: number; more: boolean; lid: boolean;
  overflow: boolean; shape: number; landing?: [number, number];
  x: number; y: number; w: number; h: number; rot: number; home: number; lift: number;
  hover: number; hoverOn: boolean; z: number; readonly motion: Motion; // written only by motion.ts
  rel: number;
  hoverAnchor?: [number, number, number, number, number, number] | null;
  flipActive?: boolean; flipU?: number; flipFrom?: number; flipX?: number; flipY?: number; pvy?: number; pvz?: number;
  tossed?: boolean; tossedT?: number; fade?: number; eat?: number; exit?: number[] | null;
  ts?: number; pileSlot?: number;
  domW?: number; domH?: number; domZ?: number; domTf?: string; domTo?: string;
  // layout
  k: number; media: Rect | null; lines?: string[]; sub?: string; titled?: boolean; baseline?: number; px?: number; py?: number;
  // the desk
  fly?: Flight | null; pulling?: boolean; pullU?: number;
  ch?: Chain | null; over?: boolean; snap?: number; squash: number; squashV: number; wasAwake?: boolean;
  said?: number; rotFrom: number; rotTo: number;
  focused?: boolean; gone?: boolean;
  // media
  playlist: Clip[] | null; player?: InstanceType<Desk['Player']>;
  // the atlas (buildAtlas)
  atlasAt: { x: number; y: number }; uv: number[]; buv: number[]; puv?: number[]; mediaAspect: number; mediaUV: number[]; stampUV?: number[]; raster: OffscreenCanvas;
  print?: Print | null; dev: number; // its stamp's print in the atlas, and how far it has developed (0 to 1)
  // a card box
  spot: number; spotY?: number; wait?: number; dropping?: boolean; dealOnTouch?: boolean; peekT?: number;
  pile: Card[]; lidT: number; lidPrev?: number; dirty: boolean; bx: Tween; room: { pw: number; ph: number };
  body?: PBody | null; flaps?: PBody[] | null; noteSplit?: boolean; tally?: Tally; outFor: number; gatherAsk: boolean; drawAsk: { all: boolean; n: number } | null;
  welcome?: boolean; near?: boolean;
}

// The window: CSS px, whether it is a phone's column, the desk's scale (k) and the cards' (cs); phones: research's label
// and the cards' column height.
export interface View { w: number; h: number; phone: boolean; k: number; docH: number; dpr: number; cs?: number; sx?: number; sy?: number; sw?: number; sh?: number; labelY?: number; cardsH?: number }

export function mountLayout() {
const desk = currentDesk();
const { HAND, font, T } = desk;
// ---------- page ----------

const body = desk.root;
// desk.html holds every one of these
const canvas = desk.root.querySelector<HTMLCanvasElement>('#field')!;
const nameEl = desk.root.querySelector<HTMLElement>('.name')!;
const taglineEl = desk.root.querySelector<HTMLElement>('.tagline')!;
const linksEl = desk.root.querySelector<HTMLElement>('.links')!;
const regionLabel = desk.root.querySelector<HTMLElement>('.region-label')!;
const pageEl = desk.root.querySelector<HTMLElement>('#page')!;
const doorEl = desk.root.querySelector<HTMLElement>('.door')!;

// Each page's deck; cards without a data-slot (more than the hand-placed slots) start in it.
{
  const list = pageEl.querySelector('.sources')!;
  for (const region of ['main', 'research']) { // every page has a deck for its cards, and a card box (its body and its lid) for when it is empty
    list.insertAdjacentHTML('beforeend', `<li class="src deck more" data-key="deck-${region}" data-region="${region}" data-slot="0,0,170,0" data-order="99"><div class="hit" role="button" tabindex="0" aria-label="Card box"></div></li>`);
    list.insertAdjacentHTML('beforeend', `<li class="src deck lid" data-key="lid-${region}" data-region="${region}" data-slot="0,0,40,0" data-order="98" aria-hidden="true"><div class="hit"></div></li>`);
  }
}

const sources = [...desk.root.querySelectorAll<HTMLElement>('.src')].map((el, id) => {
  const d = el.dataset;
  const [sx, sy, sw, sr] = (d.slot || `0,0,${d.w || 260},0`).split(',').map(Number); // no slot: an overflow card
  const backEl = el.querySelector<HTMLElement>('.back');
  const kind = ['deck', 'note', 'paper'].find((k) => el.classList.contains(k)) || 'photo';
  return {
    id, el, hit: el.querySelector<HTMLElement>('.hit')!, img: el.querySelector('img'), key: d.key, kind,
    // Back of the card: optional title, paragraphs, and link buttons, straight from the DOM.
    backEl, backParas: backEl ? [...backEl.querySelectorAll('p')].map((x) => x.textContent!) : null, // an element's text is never null
    region: d.region === 'research' ? 1 : 0, featured: !!d.slot && !el.classList.contains('deck'),
    inkHex: d.ink, // the card's own ink (paper style), diffused to nearby agents in 3D while open
    still: d.still, // an explicit still (a paper figure) that clips.json does not replace
    backLinks: backEl ? [...backEl.querySelectorAll('a')] : null, flip: 0, flipTo: 0, face: 0, deck: null, // face: 0 front up, 1 back up (one value, set by a flip, a flight, or the box's preview); deck: the box it is in (or going into)
    frame: (d.frame || '1,0.5,0.5').split(',').map(Number), // zoom, then where the crop sits (like object-position)
    // focus: the zoom and crop on the picture's subject, for the poster and the clips alike (so the
    // hover fade stays seamless)
    baseFrame: (d.frame || '1,0.5,0.5').split(',').map(Number), focus: d.focus ? d.focus.split(',').map(Number) : null,
    contain: d.fit === 'contain', // a paper figure shows whole, on a white mat, instead of filling its window
    slot: d.slot ? { x: sx, y: sy, w: sw, r: sr } : null, baseW: sw, order: Number(d.order), more: el.classList.contains('more'), lid: el.classList.contains('lid'),
    overflow: !d.slot && !el.classList.contains('deck'), shape: +(d.shape || 1.5), // width / height: every card keeps its own shape, its longest side at the shared cap
    x: 0, y: 0, w: 0, h: 0, rot: sr, home: sr, lift: 0,
    hover: 0, hoverOn: false, z: id, motion: REST,
    rel: 1e3, dev: desk.reduced ? 1 : 0, squash: 0, squashV: 0, lidT: 0, outFor: 0, pile: [], dirty: false, gatherAsk: false, drawAsk: null,
  } as unknown as Card; // the rest: see Card
});
// A landscape phone can be wide enough for the desk but too short for the smallest deal.
const minDeskScale = 0.62;
const scrollLayout = (w: number, h: number) => !desk.studio && (w < PHONE || h < REF_H * minDeskScale);
desk.view = { w: innerWidth, h: innerHeight, phone: scrollLayout(innerWidth, innerHeight), k: 1, docH: innerHeight, dpr: 1 };
desk.nameBox = null; // CSS px: { x, baseline, size }

// Card geometry in CSS px. Media rect is where the image (or video) sits.
// The card box, a little bigger than a postcard all round so a card inside it is hidden; its lid lies open beside it.
// The box fits its page's largest upright card with room all round (design px, d.room).
// The box has walls BOX_T deep: its front panel sits that much up and right of its base (seen from above the page's
// middle, its open end and the wall facing down the page show), and its lid is that deep end wall plus the tuck flap.
const BOX_T = 26;
const STRIP = 22; // the sticky note's strip, design px (the stylesheet's .note gradient matches)
// The sticky note turns over its top edge, about its horizontal axis, like a real one lifted to read its back; every other
// card turns over its side.
const hinged = (s: Card) => s.kind === 'note';
// Its strip stays stuck: the rest of it turns over it as paper (s.ch, note.ts) and lies on it, back up.
const noteMesh = (s: Card) => hinged(s) && !!s.ch && !s.fly && !s.deck;
const paperL = (s: Card) => s.h / (s.k || 1) - STRIP; // the sheet past the strip, design px
// The sheet's profile for the mesh (CSS px from the strip's edge, along the note and up, and its angle there): the
// chain's joints, through a Catmull-Rom spline, at NS + 1 even steps along it.
const NOTE_P = new Float32Array((NS + 1) * 4);
function noteProfile(s: Card) {
  const { n, x } = s.ch!, k = s.k || 1, q = (j: number, a: number) => (j < 0 ? 2 * x[a] - x[2 + a] : j > n ? 2 * x[2 * n + a] - x[2 * n - 2 + a] : x[2 * j + a]);
  for (let i = 0, th = 0; i <= NS; i++) {
    const t = (i * n) / NS, j = Math.min(Math.floor(t), n - 1), u = t - j;
    const cr = (a: number) => { // the spline through joints j-1..j+2 at u, and its slope
      const p0 = q(j - 1, a), p1 = q(j, a), p2 = q(j + 1, a), p3 = q(j + 2, a), b = p2 - p0, c = 2 * p0 - 5 * p1 + 4 * p2 - p3, d = 3 * (p1 - p2) + p3 - p0;
      return [p1 + 0.5 * u * (b + u * (c + u * d)), b + u * (2 * c + 3 * u * d)];
    };
    const [y, dy] = cr(0), [z, dz] = cr(1), a = Math.atan2(dz, dy);
    th = i ? th + Math.atan2(Math.sin(a - th), Math.cos(a - th)) : a; // unwrapped, so rows never turn the long way between
    NOTE_P[i * 4] = y * k; NOTE_P[i * 4 + 1] = z * k; NOTE_P[i * 4 + 2] = th;
  }
  return NOTE_P;
}
const boxSize = (s: Card): [number, number] => { const p = desk.pageDeck(s.region)!.room; return s.lid ? [BOX_T + Math.round(p.ph * 0.13), p.ph + 12 + BOX_T] : [p.pw + 14 + BOX_T, p.ph + 12 + BOX_T]; };
function cardBox(s: Card, w: number, h = 0): CardBox {
  if (s.kind === 'deck') return { w, h, media: null }; // the deck's spot (the box's size), or the box's lid
  if (s.kind === 'note') {
    const lines = wrapLines(s.hit.innerText.replace(/\n/g, ' \n '), w - 32, HAND);
    return { w, h: h || STRIP + 28 + lines.length * 26.5, media: null, lines };
  }
  if (s.kind === 'paper') {
    const lines = wrapLines(s.hit.querySelector('b')!.textContent!, w - 39, '600 16px Inter'); // a paper card has its title and venue
    return { w, h: 16 + lines.length * 21.5 + 6 + 17 + 16, media: null, lines, sub: s.hit.querySelector('small')!.textContent! };
  }
  const { side, top, bottom } = borders(s, w, Math.max(w, h));
  const media = { x: side, y: top, w: w - 2 * side, h: h - top - bottom };
  const cap = capLines(s, w - 2 * side), baseline = media.y + media.h + (bottom - cap.lines.length * CAP_LH()) / 2 + CAP_LH() / 2 + 4.5 * desk.TS;
  return { w, h, media, ...cap, baseline };
}
// A photo card's caption lines at tw wide (design px): the title's, then the line under it; or its one line (.hand).
const CAP_LH = () => 19 * desk.TS;
function capLines(s: Card, tw: number): { lines: string[]; titled?: boolean } {
  const hand = s.el.querySelector('.hand');
  if (hand) return { lines: [hand.textContent!] };
  const title = s.el.querySelector('.cap b')!.textContent!, sub = s.el.querySelector('.cap span')!.textContent!;
  return { lines: [...wrapLines(title, tw, font(600, (TOK.fs + 1) * desk.TS)), sub], titled: true };
}
// Photo cards are framed like instant film (Polaroid 600: 4.5 mm sides, about 6 mm on top and 22 mm below on a 107 mm
// sheet), as fractions of the cards' shared longest side.
const FILM = { side: 0.042, top: 0.052, bottom: 0.19 };
// The film's borders for a photo card w wide with longest side L (design px); the strip fits its page's longest caption.
function borders(s: Card, w: number, L: number) {
  const side = Math.round(FILM.side * L), rows = sources.filter((o) => capped(o) && o.region === s.region)
    .map((o) => capLines(o, (o === s || desk.view.phone ? w : o.shape >= 1 ? L : L * o.shape) - 2 * side).lines.length);
  return { side, top: Math.round(FILM.top * L), bottom: Math.ceil(Math.max(FILM.bottom * L, Math.max(...rows) * CAP_LH() + 20)) };
}
// Every card keeps its own shape (data-shape, width / height) with its longest side at one shared cap (CARD_MAX on the
// reference desk), so all share one scale and sharpness; the sticky note keeps its own size. (Clark, 2026-11-23, replacing
// the one card size.)
const CARD_MAX = 280, REF_SCALE = 0.75; // screen px at 1440x900 under the default 0.75 cardScale; scales with the desk
const capped = (s: Card) => s.kind === 'photo';
const cappedDims = (s: Card, cap: number): [number, number] => (s.shape >= 1 ? [cap, cap / s.shape] : [cap * s.shape, cap]);
// Each page's pile, upright: as wide as its widest card's short side and as tall as its longest long side (design px).
function pileSizes() {
  for (const d of sources) if (d.more) {
    const cards = sources.filter((s) => s.region === d.region && desk.decked(s)), k = desk.view.cs || 1;
    d.room = { pw: Math.max(1, ...cards.map((s) => Math.min(s.w, s.h) / k)), ph: Math.max(1, ...cards.map((s) => Math.max(s.w, s.h) / k)) };
  }
}
// The note keeps its own shape, one size for both faces: the front's own size when the back's copy fits on it at the
// shared type scale; otherwise it grows taller.
function fitCard(s: Card, w: number) {
  const box = cardBox(s, w), need = s.backEl ? desk.backLayout(s, box).need : 0;
  return need <= box.h ? box : { ...box, h: need };
}
let measureCtx: OffscreenCanvasRenderingContext2D | null = null;
const measure = () => (measureCtx ||= new OffscreenCanvas(8, 8).getContext('2d')!);
function wrapLines(text: string, maxW: number, font: string) {
  const m = measure(); m.font = font;
  const out: string[] = []; let line = '';
  for (const word of text.split(' ')) {
    if (word === '\n') { out.push(line.trim()); line = ''; continue; }
    const test = line ? line + ' ' + word : word;
    if (m.measureText(test).width > maxW && line) { out.push(line.trim()); line = word; } else line = test;
  }
  if (line.trim()) out.push(line.trim());
  return out;
}

function layout() {
  desk.cancelInteractions?.();
  desk.endFlights(); // a new layout puts every card in its place
  for (const s of sources) s.frame = s.focus ?? s.baseFrame;
  const vw = desk.studio ? REF_W : document.documentElement.clientWidth, vh = desk.studio ? REF_H : innerHeight;
  const phone = scrollLayout(vw, vh);
  body.classList.toggle('phone', phone);
  body.classList.toggle('desk', !phone);
  desk.view = { ...desk.view, w: vw, h: vh, phone };
  desk.page = desk.dest = phone ? 0 : desk.regionFromUrl();
  if (!phone) {
    const k = clamp(Math.min(vw / REF_W, vh / REF_H), minDeskScale, 1.35);
    const sw = Math.min(vw, REF_W * k), sh = vw < REF_W * k ? Math.min(vh, REF_H) : Math.min(vh, REF_H * k);
    const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    desk.view = { ...desk.view, k, docH: vh, sx, sy, sw, sh };
    desk.nameBox = { x: sx + 54 * k, baseline: sy + 46 * k + 60 * k * 0.8, size: 60 * k };
    // Sizes are set at full scale (design px); cardScale (default 0.75) scales every card's outer size on the desk and in
    // its deck, while the sticky note also scales with the desk k so its proportions hold from tablets to 4K monitors.
    const c = clamp(T.cardScale, 0.6, 1), noteK = c * clamp(k, 0.75, 1.35);
    desk.TS = 1; // the sizes are the full-scale ones
    const fixed = new Map(sources.filter((s) => !capped(s) && s.kind !== 'deck').map((s) => [s, fitCard(s, Math.round((s.slot?.w ?? s.baseW) / REF_SCALE))]));
    desk.TS = Math.max(1, 12 / (TOK.fs * c)); desk.view.cs = c;
    // The longest side (design px) scales with the desk like the layout, but never below the smallest at which every back fits.
    const fitsAt = (cp: number) => sources.every((s) => !capped(s) || !s.backEl || ((b: CardBox) => desk.backLayout(s, b).need <= b.h)(cardBox(s, ...cappedDims(s, cp))));
    let lo = 120, hi = 900; while (hi - lo > 0.5) { const mid = (lo + hi) / 2; if (fitsAt(mid)) hi = mid; else lo = mid; }
    const cap = Math.max((CARD_MAX * k) / REF_SCALE, Math.ceil(hi));
    for (const s of sources) if (s.kind !== 'deck') {
      const box = capped(s) ? cardBox(s, ...cappedDims(s, cap)) : fixed.get(s)!;
      const sk = capped(s) ? c : noteK;
      Object.assign(s, box, { k: sk, w: box.w * sk, h: box.h * sk });
    }
    pileSizes();
    for (const s of sources) {
      if (s.kind === 'deck') { const box = cardBox(s, ...boxSize(s)); Object.assign(s, box, { k: c, w: box.w * c, h: box.h * c }); }
      s.landing = undefined;
      if (s.slot) { [s.x, s.y, s.rot] = desk.homeOf(s); s.home = s.rot; } // cards without a slot wait on their deck
    }
    desk.placeDecks();
    for (const s of sources) if (!s.slot && s.kind !== 'deck' && desk.dealing) { const d = desk.pageDeck(s.region)!; Object.assign(s, { x: d.x, y: d.y, rot: d.rot }); } // a card without a slot waits on its deck
  } else {
    for (const s of sources) {
      if (s.more) s.pile = [];
      if (s.kind !== 'deck') {
        unstow(s); setMotion(s, REST);
        Object.assign(s, { tossed: false, over: false, snap: 0, flipActive: false });
        s.el.inert = false;
      }
    }
    const full = Math.min(vw - 40, 380);
    const pad = (vw - full) / 2;
    desk.view.labelY = 0;
    desk.nameBox = { x: pad, baseline: 30 + 44 * 0.8, size: 44 };
    let y = 0;
    desk.TS = 14 / TOK.fs; desk.view.cs = 1; for (const s of sources) s.k = 1; // phones show cards at full size, the cap the column's width
    for (const s of sources) if (capped(s)) Object.assign(s, cardBox(s, ...cappedDims(s, full)));
    pileSizes();
    for (const s of sources) if (s.kind === 'deck') Object.assign(s, cardBox(s, ...boxSize(s))); // phones scroll to research: no decks
    desk.placeDecks();
    const order = [...sources].filter((s) => s.kind !== 'deck').sort((a, b) => a.order - b.order);
    for (const [i, s] of order.entries()) {
      if (s.region && !desk.view.labelY) { desk.view.labelY = y + 10; y += 56; } // research becomes a section further down
      const w = Math.round(s.kind === 'note' || s.kind === 'paper' ? Math.min(full * 0.82, 280) : full);
      if (!capped(s)) Object.assign(s, fitCard(s, w));
      s.rot = s.home = (s.slot?.r ?? 0) * 0.6;
      const rad = Math.abs(s.rot) * (Math.PI / 180), ex = (s.w * Math.cos(rad) + s.h * Math.sin(rad)) / 2;
      s.px = vw / 2 + (i % 2 ? 1 : -1) * Math.min(10, Math.max(0, vw / 2 - 14 - ex));
      if (hinged(s)) {
        // The note turns up over its strip. Reserve that space in the column and when scrolling it into view.
        const fold = s.h - 2 * STRIP;
        y += Math.max(0, fold - 16);
        s.el.style.scrollMarginTop = fold + 'px';
      }
      s.py = y + s.h / 2; y += s.h + 30;
    }
    desk.view.cardsH = y;
  }
  // Text blocks.
  Object.assign(nameEl.style, { left: desk.nameBox.x + 'px', top: desk.nameBox.baseline - desk.nameBox.size * 0.8 + 'px', fontSize: desk.nameBox.size + 'px' });
  const tagTop = desk.nameBox.baseline + desk.nameBox.size * 0.3;
  Object.assign(taglineEl.style, { left: desk.nameBox.x + 6 + 'px', top: tagTop + 'px', maxWidth: (phone ? desk.view.w - 2 * desk.nameBox.x - 6 : 390 * desk.view.k) + 'px' });
  if (phone) {
    const tb = taglineEl.getBoundingClientRect();
    const linksTop = tagTop + tb.height + 14;
    Object.assign(linksEl.style, { left: desk.nameBox.x + 6 + 'px', top: linksTop + 'px', maxWidth: desk.view.w - 2 * desk.nameBox.x + 'px' });
    const top = linksTop + linksEl.getBoundingClientRect().height + 36;
    for (const s of sources) { s.x = s.px ?? -1e4; s.y = (s.py ?? 0) + top; }
    Object.assign(regionLabel.style, { left: desk.nameBox.x + 6 + 'px', top: top + desk.view.labelY! + 'px' }); // set above
    desk.view.docH = Math.ceil(top + desk.view.cardsH! + 40);
    desk.root.querySelector<HTMLElement>('#page')!.style.height = desk.view.docH + 'px';
  } else {
    Object.assign(linksEl.style, { left: '', top: '', maxWidth: '' });
    desk.root.querySelector<HTMLElement>('#page')!.style.height = '';
    for (const region of [0, 1]) {
      const boxes = keepOut(region * vw);
      for (const s of sources) if (s.featured && s.region === region) {
        if (hinged(s)) s.el.style.scrollMarginTop = '';
        // Reserve both sides of the hinge so the unfolded note keeps its links accessible; if a narrow portrait tablet
        // cannot fit the unfolded span near the note's slot, keep the resting note in place rather than teleporting it.
        const fold = hinged(s) ? s.h - 2 * STRIP * s.k : 0;
        if (fold > 0) {
          const saved = boxes.slice(), [fx, fy] = fitSlot(s, boxes, fold);
          if (Math.hypot(fx - s.x, fy - s.y) > 90 * desk.view.k) {
            boxes.length = 0; boxes.push(...saved);
            s.landing = fitSlot(s, boxes, 0);
          } else s.landing = [fx, fy];
        } else s.landing = fitSlot(s, boxes, 0);
        if (!s.deck) [s.x, s.y] = s.landing;
      }
    }
    for (const r of [0, 1]) desk.pileUp(r); // each deck holds its page's cards that are not on the desk
  }
  // Without the deal (no WebGPU, reduced motion) a card that would wait on its deck lies in the best free spot instead,
  // found once everything else (cards, name, tagline, links, corner) is in its final place on this layout.
  if (!phone && !desk.dealing) for (const s of sources) if (s.overflow) {
    s.slot = null;
    const [x, y, r] = desk.freeSlot(s);
    const { w, sx = 0, sy = 0, sw = w, sh = desk.view.h } = desk.view;
    s.slot = { x: ((x - s.region * w - sx) / sw) * REF_W, y: ((y - sy) / sh) * REF_H, w: s.baseW, r };
    Object.assign(s, { x, y, rot: r, home: r });
  }
  desk.turn.on = false; desk.clipLinks();
  desk.cam.x = desk.view.phone ? 0 : desk.page * desk.view.w; desk.placePage(); desk.setInert(desk.page); placeDoor();
  for (const s of sources) {
    if (hinged(s) && (s.ch || s.flipTo)) s.ch = s.flipTo ? paperChain(NS, paperL(s), 1) : null;
    placeDom(s);
  }
}

// The corner's DOM: its hit area and focus ring over the WebGPU-drawn corner fold.
function placeDoor() {
  const k = desk.view.k, c = CORNER.size * k * Math.SQRT2, S = Math.ceil((2 * (CORNER.size + CORNER.lift) - Math.PI * desk.DOOR.R + 14) * k * Math.SQRT2);
  const m = 3, tip = S - ((2 * CORNER.size - Math.PI * desk.DOOR.R) * k) / Math.SQRT2 - m * Math.SQRT2;
  const svg = doorEl.querySelector('svg')!, set = (sel: string, d: string) => svg.querySelector(sel)!.setAttribute('d', d);
  for (const [a, v] of [['width', S], ['height', S], ['viewBox', `0 0 ${S} ${S}`]]) svg.setAttribute(String(a), String(v));
  const ch = (CORNER.size + CORNER.lift) * k * Math.SQRT2, tipH = S - ((2 * (CORNER.size + CORNER.lift) - Math.PI * desk.DOOR.R) * k) / Math.SQRT2;
  set('.hit', `M${S} ${S - ch}L${tipH} ${tipH}L${S - ch} ${S}H${S}Z`);
  set('.ring', `M${S - m} ${S - c - m}L${tip} ${tip}L${S - c - m} ${S - m}H${S - m}Z`);
}

const DOM_POS = new Float64Array(3), DOM_ROT = new Float64Array(9);
// The DOM box (focus ring and flipped-card .back link hit areas) follows the drawn 3D card via exact project3 homography.
function placeDom(s: Card) {
  const sc0 = 1 - 0.014 * (s.squash || 0), k = s.k || 1, w = s.w / k, h = s.h / k, zi = Math.round(s.z);
  if (s.domW !== w) { s.domW = w; s.el.style.width = w + 'px'; }
  if (s.domH !== h) { s.domH = h; s.el.style.height = h + 'px'; }
  if (s.ts !== desk.TS) { s.ts = desk.TS; s.el.style.setProperty('--ts', String(desk.TS)); }
  if (s.domZ !== zi) { s.domZ = zi; s.el.style.zIndex = String(zi); }
  const gpu3D = !!desk.gpu && !desk.view.phone && !s.more;
  const noteCh = hinged(s) && !!s.ch;
  const Ld = Math.max(1, h - STRIP);
  const noteOpen3D = gpu3D && noteCh && !!s.flipTo && s.ch!.x[2 * s.ch!.n] < -0.5 * Ld;
  const projected = gpu3D && (!noteCh || noteOpen3D) && desk.bodyPose(s, DOM_POS, DOM_ROT);
  // Reduced motion draws with WebGPU but has no rigid body to project. The fold then moves within the DOM card.
  if (hinged(s) && s.backEl) placeFold(s, projected);
  if (projected) {
    const ox = s.region * desk.view.w, px = DOM_POS[0] - ox, py = DOM_POS[1], pz = Math.min(DOM_POS[2], 1200);
    const [eyeX, eyeY] = desk.eyeOf(), hd = Math.max(0.4, desk.T.cardThick * desk.view.k);
    const hw = (s.w / 2) * sc0, hh = (s.h / 2) * sc0;
    const nx = DOM_ROT[2], ny = DOM_ROT[5], nz = DOM_ROT[8];
    let p0x: number, p0y: number, p0z: number, ux: number, uy: number, uz: number, vx: number, vy: number, vz: number;
    if (noteOpen3D) {
      const np = noteProfile(s), yh = (STRIP * k - s.h / 2) * sc0;
      const ly1 = yh + np[14 * 4] * sc0, lz1 = (np[14 * 4 + 1] + 0.8) * sc0 + 0.4;
      const ly2 = yh + np[6 * 4] * sc0, lz2 = (np[6 * 4 + 1] + 0.8) * sc0 + 0.4;
      const dly = (ly2 - ly1) / (0.5 * Ld), dlz = (lz2 - lz1) / (0.5 * Ld);
      const l0x = -hw, l0y = ly1 - dly * (0.125 * Ld), l0z = lz1 - dlz * (0.125 * Ld);
      p0x = px + DOM_ROT[0] * l0x + DOM_ROT[1] * l0y + nx * l0z;
      p0y = py + DOM_ROT[3] * l0x + DOM_ROT[4] * l0y + ny * l0z;
      p0z = pz + DOM_ROT[6] * l0x + DOM_ROT[7] * l0y + nz * l0z;
      const su = (2 * hw) / Math.max(w, 1e-3);
      ux = DOM_ROT[0] * su; uy = DOM_ROT[3] * su; uz = DOM_ROT[6] * su;
      vx = DOM_ROT[1] * dly + nx * dlz; vy = DOM_ROT[4] * dly + ny * dlz; vz = DOM_ROT[7] * dly + nz * dlz;
    } else {
      const top = (eyeX - px) * nx + (eyeY - py) * ny + (EYE_F - pz) * nz >= 0 ? 1 : -1;
      const l0x = -top * hw, l0y = -hh, l0z = top * hd;
      p0x = px + DOM_ROT[0] * l0x + DOM_ROT[1] * l0y + nx * l0z;
      p0y = py + DOM_ROT[3] * l0x + DOM_ROT[4] * l0y + ny * l0z;
      p0z = pz + DOM_ROT[6] * l0x + DOM_ROT[7] * l0y + nz * l0z;
      const su = (top * 2 * hw) / Math.max(w, 1e-3), sv = (2 * hh) / Math.max(h, 1e-3);
      ux = DOM_ROT[0] * su; uy = DOM_ROT[3] * su; uz = DOM_ROT[6] * su;
      vx = DOM_ROT[1] * sv; vy = DOM_ROT[4] * sv; vz = DOM_ROT[7] * sv;
    }
    const kx = (eyeX + ox) / EYE_F, ky = eyeY / EYE_F, kz = 1 / EYE_F;
    const m00 = ux - kx * uz, m10 = uy - ky * uz, m30 = -kz * uz;
    const m01 = vx - kx * vz, m11 = vy - ky * vz, m31 = -kz * vz;
    const m03 = p0x + ox - kx * p0z, m13 = p0y - ky * p0z, m33 = 1 - kz * p0z;
    const tf = `matrix3d(${m00.toFixed(6)},${m10.toFixed(6)},0,${m30.toFixed(7)},${m01.toFixed(6)},${m11.toFixed(6)},0,${m31.toFixed(7)},0,0,1,0,${m03.toFixed(3)},${m13.toFixed(3)},0,${m33.toFixed(6)})`;
    if (s.domTo !== '0 0') { s.domTo = '0 0'; s.el.style.transformOrigin = '0 0'; }
    if (s.domTf !== tf) { s.domTf = tf; s.el.style.transform = tf; }
    return;
  }
  let sc = sc0, x = s.x, y = s.y;
  if (gpu3D) {
    const ox = s.region * desk.view.w, [ex, ey] = desk.eyeOf(), hd = Math.max(0.4, desk.T.cardThick * desk.view.k);
    const z = Math.min(1200, s.body ? s.body.x[2] : hd + s.lift * desk.T.lift) + hd;
    [x, y] = project(ex, ey, x - ox, y, z); x += ox; sc *= depthScale(z);
  }
  const rotDeg = gpu3D && s.body ? (Math.atan2(-s.body.R[1], s.body.R[4]) * 180) / Math.PI : s.rot;
  const tf = `translate(${(x - w / 2).toFixed(2)}px, ${(y - h / 2).toFixed(2)}px) rotate(${rotDeg.toFixed(3)}deg) scale(${(sc * k).toFixed(4)})`;
  if (s.domTo !== '') { s.domTo = ''; s.el.style.transformOrigin = ''; }
  if (s.domTf !== tf) { s.domTf = tf; s.el.style.transform = tf; }
}

function placeFold(s: Card, gpu3D: boolean) {
  const k = s.k || 1, L = Math.max(1, s.h / k - STRIP), tip = s.flipTo && s.ch ? s.ch.x[2 * s.ch.n] : 0;
  const open = tip < -0.5 * L, C = open ? STRIP + tip : 0, sy = open ? -tip / L : 1;
  const backEl = s.backEl!;
  if (gpu3D) {
    backEl.style.transformOrigin = '';
    backEl.style.transform = '';
    backEl.style.clipPath = open ? `inset(0 0 ${STRIP}px)` : '';
    Object.assign(s.hit.style, { top: '', bottom: open ? STRIP + 'px' : '' });
    return;
  }
  backEl.style.transformOrigin = open ? '0 0' : '';
  backEl.style.transform = open ? `translateY(${C.toFixed(2)}px) scaleY(${sy.toFixed(4)})` : '';
  backEl.style.clipPath = open ? `inset(0 0 ${STRIP}px)` : '';
  Object.assign(s.hit.style, { top: open ? C + 'px' : '', bottom: open ? L + 'px' : '' });
}

// ---------- color ----------

const absorbance = (ink: number[]) => ink.map((c, i) => -Math.log(Math.max(lin(c), 0.045) / lin(PAPER[i])));
return { sources, doorEl, pageEl, linksEl, placeDom, hinged, paperL, nameEl, taglineEl, BOX_T,
  measure, body, capped, STRIP, CAP_LH, canvas, regionLabel, absorbance, noteProfile, noteMesh, layout };
}
