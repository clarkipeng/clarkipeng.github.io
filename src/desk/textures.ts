import { currentDesk } from './state.ts';
import { TOK, CORNER } from './tunables.ts';
import type { Card, Rect, CardBox } from './layout.ts';
import type { Gpu } from './gpu.ts';
import { STAMP_SIZE, paintStamp, develop } from './stamp.ts';

type Ctx = OffscreenCanvasRenderingContext2D;
interface Link { a: HTMLAnchorElement; x: number; y: number; w: number; h: number; tx: number; base: number; tw: number }
interface BackLine { t: string; f: { font: string; color: string }; y: number }
interface BackLayout { lines: BackLine[]; links: Link[]; w: number; h: number; need: number; stamp?: { x: number; y: number } | null }
type Row = [HTMLAnchorElement, number, number][];

export function mountTextures() {
const desk = currentDesk();
const { BOX_T, font, capped, STRIP, CAP_LH, HAND, measure, hinged, sources, decked, NAMES, tallySetup } = desk;

function coverRect(ia: number, ma: number, [z, px, py]: number[], contain = false) {
  const fit = contain ? Math.max : Math.min, w = fit(1, ma / ia) / z, h = fit(1, ia / ma) / z;
  return [px * (1 - w), py * (1 - h), w, h];
}

// Clean 2D rectangular front panel for the 3D card box (no fake 2.5D side walls: the 3D pass extrudes all 5 real walls).
// A semicircular thumb notch is punched to alpha = 0 along the left open edge so cards inside show through in real 3D.
const BOX_NAMES = ['projects', 'research'];
function paintBox(x: Ctx, s: Card, S: number) {
  const fw = s.w - BOX_T, fh = s.h - BOX_T, lid = Math.round((fh - 12) * 0.13);
  x.save(); x.scale(S, S); x.clearRect(0, 0, s.w, s.h);
  const g = x.createLinearGradient(0, 0, fw, fh);
  g.addColorStop(0, '#fbf9f3'); g.addColorStop(1, TOK.stock);
  x.fillStyle = g; x.fillRect(0, 0, fw, fh);
  paintVeins(x, [7, 7, fw - 14, fh - 14], rng(31 + s.region * 7), 14, 0.28);
  x.strokeStyle = TOK.inkLine; x.lineWidth = 1; x.strokeRect(7.5, 7.5, fw - 15, fh - 15);
  // Transparent semicircular thumb notch on the open left mouth (x = 0).
  x.save();
  x.globalCompositeOperation = 'destination-out';
  x.beginPath(); x.arc(0, fh / 2, 15, -Math.PI / 2, Math.PI / 2); x.closePath(); x.fill();
  x.restore();
  x.strokeStyle = 'rgba(255, 253, 246, 0.95)'; x.lineWidth = 1.3;
  x.beginPath(); x.arc(0, fh / 2, 15, -Math.PI / 2, Math.PI / 2); x.stroke();
  x.beginPath();
  x.moveTo(0.6, 0); x.lineTo(0.6, fh / 2 - 15);
  x.moveTo(0.6, fh / 2 + 15); x.lineTo(0.6, fh);
  x.moveTo(0, 0.6); x.lineTo(fw, 0.6);
  x.stroke();
  x.strokeStyle = 'rgba(60, 54, 44, 0.32)'; x.lineWidth = 1;
  x.beginPath(); x.moveTo(0, fh - 0.5); x.lineTo(fw, fh - 0.5); x.stroke();
  x.font = font(500, 26, 'Caveat'); x.fillStyle = TOK.text2; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.translate(lid + 17, fh / 2); x.rotate(-Math.PI / 2); x.fillText(BOX_NAMES[s.region], 0, 2);
  x.restore();
}

function paintVeins(x: Ctx, [x0, y0, vw, vh]: number[], r: () => number, n: number, alpha: number) {
  x.save(); x.beginPath(); x.rect(x0, y0, vw, vh); x.clip();
  const pts = Array.from({ length: n }, () => [x0 + r() * vw, y0 + r() * vh]);
  x.strokeStyle = TOK.ink; x.globalAlpha = alpha; x.lineCap = 'round';
  for (const [i, p] of pts.entries()) {
    const near = pts.map((q, j) => [Math.hypot(q[0] - p[0], q[1] - p[1]), j]).filter(([, j]) => j > i).sort((a, b) => a[0] - b[0]).slice(0, 2);
    for (const [d, j] of near) {
      const q = pts[j]; x.lineWidth = Math.max(0.6, 2 - d / 60);
      x.beginPath(); x.moveTo(p[0], p[1]);
      x.quadraticCurveTo((p[0] + q[0]) / 2 + (r() - 0.5) * 0.3 * d, (p[1] + q[1]) / 2 + (r() - 0.5) * 0.3 * d, q[0], q[1]);
      x.stroke();
    }
  }
  x.restore();
}

// Clean 2D tuck-flap texture for the articulated 3D lid (outside: closed on front panel; inside: open beside mouth).
function paintLid(x: Ctx, s: Card, S: number, outside: boolean) {
  const fw = Math.max(8, s.w - BOX_T), fh = s.h - BOX_T, rr = Math.min(18, fw * 0.6);
  x.save(); x.scale(S, S); x.clearRect(0, 0, s.w, s.h);
  x.fillStyle = outside ? TOK.stock : '#efeadf';
  x.fillRect(0, 0, fw, fh);
  if (outside) {
    x.strokeStyle = 'rgba(255, 253, 246, 0.95)'; x.lineWidth = 1.2;
    x.beginPath(); x.moveTo(0.6, 0); x.lineTo(0.6, fh); x.moveTo(0, 0.6); x.lineTo(fw, 0.6); x.stroke();
    x.strokeStyle = 'rgba(60, 54, 44, 0.28)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(0, fh - 0.5); x.lineTo(fw, fh - 0.5); x.stroke();
  } else {
    x.strokeStyle = TOK.inkLine; x.lineWidth = 1; x.globalAlpha = 0.7;
    x.beginPath(); x.moveTo(0.6, 4); x.lineTo(0.6, fh - 4); x.stroke();
  }
  x.strokeStyle = TOK.inkLine; x.lineWidth = 1; x.globalAlpha = outside ? 1 : 0.7;
  const tip = fw - 1.5;
  x.beginPath();
  x.moveTo(2.5, 5); x.lineTo(tip - rr, 5); x.quadraticCurveTo(tip, 5, tip, 5 + rr);
  x.lineTo(tip, fh - 5 - rr); x.quadraticCurveTo(tip, fh - 5, tip - rr, fh - 5); x.lineTo(2.5, fh - 5);
  x.stroke();
  x.restore();
}

function drawCard(s0: Card, S0: number) {
  const cw = Math.ceil(s0.w * S0), ch = Math.ceil(s0.h * S0), S = S0 * (s0.k || 1), s = design(s0);
  const c = new OffscreenCanvas(cw, ch), x = c.getContext('2d', s0.more ? { willReadFrequently: true } : undefined)!;
  if (s.kind === 'deck') {
    (s.lid ? paintLid : paintBox)(x, s, S, false);
    return { canvas: c, mediaPx: null };
  }
  x.fillStyle = STOCK(s.kind);
  x.fillRect(0, 0, cw, ch);
  if (s.kind === 'note') { x.fillStyle = TOK.noteStrip; x.fillRect(0, 0, cw, STRIP * S); }
  let mediaPx: Rect | null = null;
  if (s.media) {
    const m = s.media;
    mediaPx = { x: Math.round(m.x * S), y: Math.round(m.y * S), w: Math.round(m.w * S), h: Math.round(m.h * S) };
    const src = s.img!, iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    const [fx, fy, fw, fh] = coverRect(iw / ih, mediaPx.w / mediaPx.h, s.frame, s.contain);
    if (s.contain) { x.fillStyle = '#fff'; x.fillRect(mediaPx.x, mediaPx.y, mediaPx.w, mediaPx.h); }
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, fx * iw, fy * ih, fw * iw, fh * ih, mediaPx.x, mediaPx.y, mediaPx.w, mediaPx.h);
  }
  x.scale(S, S);
  x.textBaseline = 'alphabetic';
  if (capped(s)) {
    s.lines!.forEach((l, i) => {
      const last = i === s.lines!.length - 1;
      x.font = font(s.titled ? (last ? 400 : 600) : 500); x.fillStyle = s.titled ? (last ? TOK.muted : TOK.text) : TOK.body;
      x.textAlign = s.titled ? 'left' : 'center';
      x.fillText(l, s.titled ? s.media!.x : s.w / 2, s.baseline! + i * CAP_LH());
    });
  } else if (s.kind === 'paper') {
    x.fillStyle = TOK.body; x.fillRect(0, 0, 3, s.h);
    x.font = font(600, 16); x.fillStyle = TOK.text;
    s.lines!.forEach((l, i) => x.fillText(l, 21, 16 + 16 + i * 21.5));
    x.font = font(400); x.fillStyle = TOK.muted;
    x.fillText(s.sub!, 21, 16 + s.lines!.length * 21.5 + 6 + 13);
  } else if (s.kind === 'note') {
    x.font = HAND; x.fillStyle = TOK.text2;
    s.lines!.forEach((l, i) => x.fillText(l, 16, 14 + 19 + i * 26.5));
  }
  return { canvas: c, mediaPx };
}

const STOCK = (kind: string) => ({ photo: TOK.film, note: TOK.note } as Record<string, string>)[kind] ?? TOK.stock;
const TYPE = {
  get body() { return { font: font(400), lh: 19 * desk.TS, color: TOK.body }; },
  get link() { return { font: font(500), color: TOK.inkDeep }; },
  noteHand: { font: HAND, color: TOK.text2 },
};
const BK = {
  pad: 12, get first() { return BK.pad + 16 * desk.TS; }, get row() { return 22 * desk.TS; },
  get gap() { return 12 * desk.TS; }, get bottom() { return BK.pad - 7 + 13 * desk.TS; },
};

const linkAt = (a: HTMLAnchorElement, x: number, base: number, tw: number, h = BK.row) => ({ a, x: x - 4, y: base - 16, w: tw + 8, h, tx: x, base, tw });
function backLayout(s: Card, b: CardBox = s, loose = false): BackLayout {
  const w = b.w, m = measure(), { pad, row } = BK;
  if (s.kind === 'note') {
    m.font = TYPE.noteHand.font;
    const [first, r, bottom] = loose ? [16 + 16 * desk.TS, 24 * desk.TS, 9 + 13 * desk.TS] : [BK.first, row, BK.bottom];
    const n = s.backLinks!.length, two = !loose && first + (n - 1) * r + bottom + STRIP > b.h, per = two ? Math.ceil(n / 2) : n;
    const links = s.backLinks!.map((a, i) => linkAt(a, pad + (i >= per ? Math.round((w - 2 * pad) / 2) : 0), first + (i % per) * r, m.measureText(a.textContent!).width));
    return { lines: [], links, w, h: b.h, need: first + (per - 1) * r + bottom + STRIP };
  }
  const stamped = s.inkHex && s.img ? backText(s, b, STAMP_SIZE) : null;
  return stamped && stamped.need <= b.h ? stamped : backText(s, b, null);
}
function backText(s: Card, b: CardBox, stamp: [number, number] | null): BackLayout {
  const w = b.w, m = measure(), { pad, row } = BK, st = stamp && { x: w - pad - stamp[0] + 2, y: pad - 4 }, below = st ? st.y + stamp![1] + 4 : 0;
  const lines: BackLine[] = [], f = TYPE.body, narrow = st ? st.x - 8 - pad : 0;
  let y = BK.first - f.lh;
  m.font = f.font;
  for (const t of s.backParas!) {
    y += 8;
    let line = '';
    for (const word of t.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (line && m.measureText(test).width > (st && y + f.lh - 13 * desk.TS < below ? narrow : w - 2 * pad)) { y += f.lh; lines.push({ t: line, f, y }); line = word; } else line = test;
    }
    if (line) { y += f.lh; lines.push({ t: line, f, y }); }
  }
  m.font = TYPE.link.font;
  const rows: Row[] = [[]];
  let x = pad;
  for (const a of s.backLinks!) {
    const tw = m.measureText(a.textContent!).width;
    if (x + tw > w - pad && x > pad) { rows.push([]); x = pad; }
    rows.at(-1)!.push([a, x, tw]); x += tw + BK.gap;
  }
  const need = Math.ceil((lines.length ? y : 0) + 32 + BK.bottom + (rows.length - 1) * row);
  const base0 = b.h - BK.bottom - (rows.length - 1) * row;
  const links = rows.flatMap((r, i) => r.map(([a, lx, tw]) => linkAt(a, lx, base0 + i * row, tw)));
  return { lines, links, w, h: b.h, need: Math.max(need, Math.ceil(below + 20 + BK.bottom + (rows.length - 1) * row)), stamp: st };
}

function rng(seed: number) { let t = seed >>> 0; return () => ((t = (t * 1664525 + 1013904223) >>> 0) / 4294967296); }
function grain(x: Ctx, cw: number, ch: number, amt: number, seed: number) {
  const img = x.getImageData(0, 0, cw, ch), d = img.data, r = rng(seed);
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  x.putImageData(img, 0, 0);
}
function penLine(x: Ctx, x0: number, x1: number, y: number, seed: number, width: number) {
  const r = rng(seed * 7919 + 17), tilt = (r() - 0.5) * 1.2, ph = r() * 6.28, n = Math.max(4, Math.round((x1 - x0) / 6));
  x.beginPath();
  for (let i = 0; i <= n; i++) {
    const u = i / n, px = x0 - 2 + (x1 - x0 + 3) * u;
    const py = y + tilt * (u - 0.5) + Math.sin(ph + u * 5) * 0.45;
    if (i) x.lineTo(px, py); else x.moveTo(px, py);
  }
  x.lineWidth = width; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke();
}

function drawBack(s0: Card, S0: number) {
  const S = S0 * (s0.k || 1), s = design(s0), { lines, links, w, h, stamp } = backLayout(s), { pad } = BK;
  const cw = Math.ceil(s0.w * S0), chh = Math.ceil(s0.h * S0);
  const c = new OffscreenCanvas(cw, chh), x = c.getContext('2d', { willReadFrequently: true })!;
  x.fillStyle = STOCK(s.kind); x.fillRect(0, 0, cw, chh);
  if (s.kind === 'note') grain(x, cw, chh, 5, 11);
  x.scale(S, S);
  if (s.kind === 'note') { x.fillStyle = TOK.noteStrip; x.fillRect(0, h - STRIP, w, STRIP); }
  let print = null;
  if (stamp) {
    const src = s.img!, iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    print = paintStamp(x, s.inkHex!, (p, pw, ph) => { const [fx, fy, fw, fh] = coverRect(iw / ih, pw / ph, s.frame); p.imageSmoothingQuality = 'high'; p.drawImage(src, fx * iw, fy * ih, fw * iw, fh * ih, 0, 0, pw, ph); }, stamp.x, stamp.y, S);
  }
  x.textBaseline = 'alphabetic';
  for (const l of lines) { x.font = l.f.font; x.fillStyle = l.f.color; x.fillText(l.t, pad, l.y); }
  links.forEach((k, i) => {
    const t = k.a.textContent!;
    if (s.kind === 'note') {
      x.font = TYPE.noteHand.font; x.fillStyle = TOK.text2; x.fillText(t, k.tx, k.base);
      x.strokeStyle = TOK.inkLine; penLine(x, k.tx, k.tx + k.tw, k.base + 4, i + 1, 1.3);
      return;
    }
    x.font = TYPE.link.font; x.fillStyle = TYPE.link.color; x.fillText(t, k.tx, k.base);
    x.strokeStyle = TOK.inkLine; penLine(x, k.tx, k.tx + k.tw, k.base + 4, s.id * 13 + i, 1.15);
  });
  const stampUV = stamp
    ? [
        Math.round(stamp.x * S) / (w * S),
        Math.round(stamp.y * S) / (h * S),
        (Math.round(stamp.x * S) + Math.round(STAMP_SIZE[0] * S)) / (w * S),
        (Math.round(stamp.y * S) + Math.round(STAMP_SIZE[1] * S)) / (h * S),
      ]
    : [0, 0, 0, 0];
  return { canvas: c, links, w, h, print, stampUV };
}

function developStamp(s: Card) {
  const p = s.print!;
  desk.gpu!.device.queue.writeTexture({ texture: desk.shared!.atlas!, origin: [p.x, p.y] }, develop(p, s.dev), { bytesPerRow: p.w * 4 }, [p.w, p.h]);
  desk.redraw = true;
}
function drawLidOutside(s: Card, S: number) {
  const c = new OffscreenCanvas(Math.ceil(s.w * S), Math.ceil(s.h * S));
  paintLid(c.getContext('2d')!, design(s), S * (s.k || 1), true);
  return { canvas: c, links: [], w: s.w, h: s.h, print: null, stampUV: [0, 0, 0, 0] };
}
const design = (s: Card): Card => (s.k && s.k !== 1 ? { ...s, w: s.w / s.k, h: s.h / s.k } : s);
function placeBackLinks(_s: Card, links: Link[]) {
  for (const k of links) Object.assign(k.a.style, { left: k.x + 'px', top: k.y + 'px', width: k.w + 'px', height: k.h + 'px' });
}

function paintPlainBack(s: Card, S: number) {
  const cs = desk.view.cs || 1, region = s.region, portrait = s.w <= s.h, w = s.w, h = s.h;
  const c = new OffscreenCanvas(Math.ceil(w * S), Math.ceil(h * S)), x = c.getContext('2d')!;
  x.scale(S, S); x.fillStyle = STOCK(s.kind); x.fillRect(0, 0, w, h);
  if (hinged(s)) { x.translate(w, h); x.rotate(Math.PI); }
  x.font = font(500, 26 * cs, 'Caveat'); x.fillStyle = TOK.text2; x.textAlign = 'center'; x.textBaseline = 'middle';
  if (portrait) { x.translate(w * 0.27, h / 2); x.rotate(-Math.PI / 2); } else { x.translate(w / 2, h * 0.73); x.rotate(Math.PI); }
  x.fillText(BOX_NAMES[region], 0, 2);
  return c;
}

async function buildAtlas(g: Gpu) {
  const maxDim = g.device.limits.maxTextureDimension2D;
  let S = desk.shared!.dev;
  const packAt = (scale: number) => {
    const drawn: ReturnType<typeof drawCard>[] = [];
    for (const src of sources) drawn.push(drawCard(src, scale));
    const backs = sources.filter((src) => src.backEl || src.lid).map((src) => ({ src, ...(src.lid ? drawLidOutside(src, scale) : drawBack(src, scale)) }));
    const plainFor = sources.filter(decked), plain = plainFor.map((s) => paintPlainBack(s, scale));
    const lf = font(500, CORNER.label * desk.view.k * scale, 'Caveat'), mc = measure();
    mc.font = lf;
    const lw = Math.ceil(Math.max(...NAMES.map((t) => mc.measureText(t).width)) + 6 * scale), lh = Math.ceil(24 * desk.view.k * scale);
    const labels = NAMES.map((t) => {
      const c = new OffscreenCanvas(lw, lh), x = c.getContext('2d')!;
      Object.assign(x, { font: lf, fillStyle: '#000', textAlign: 'center', textBaseline: 'middle' });
      x.fillText(t, lw / 2, lh / 2);
      return c;
    });
    const extra = [...plain, ...labels];
    const allCanvases = [...drawn, ...backs, ...extra.map((c) => ({ canvas: c }))];
    const tryWidth = (wLim: number) => {
      let x = 0, y = 0, rowH = 0;
      const places = allCanvases.map(({ canvas: c }) => {
        if (x + c.width > wLim) { x = 0; y += rowH + 2; rowH = 0; }
        const p = { x, y }; x += c.width + 2; rowH = Math.max(rowH, c.height); return p;
      });
      return { AW: wLim, AH: Math.max(1, y + rowH), places };
    };
    let layout = tryWidth(Math.min(4096, maxDim));
    if (layout.AH > maxDim && maxDim > 4096) layout = tryWidth(Math.min(8192, maxDim));
    if (layout.AH > maxDim && maxDim > 8192) layout = tryWidth(maxDim);
    return { drawn, backs, plainFor, extra, lw, lh, ...layout };
  };
  let packed = packAt(S);
  if (packed.AH > maxDim) {
    S *= Math.sqrt(maxDim / (packed.AH * 1.05));
    packed = packAt(S);
  }
  const { drawn, backs, plainFor, extra, lw, lh, AW, AH, places } = packed;
  desk.shared!.label = { hw: lw / 2 / S, hh: lh / 2 / S };
  const atlas = g.device.createTexture({ size: [AW, Math.min(AH, maxDim)], format: 'rgba8unorm-srgb', usage: 0x04 | 0x02 | 0x10 });
  drawn.forEach(({ canvas: c, mediaPx }, i) => {
    const p = places[i], src = sources[i];
    g.device.queue.copyExternalImageToTexture({ source: c }, { texture: atlas, origin: p }, [c.width, c.height]);
    src.atlasAt = { x: p.x, y: p.y };
    if (src.more) src.raster = c;
    const t = src.kind === 'deck' ? BOX_T * (src.k || 1) : 0;
    const uw = src.w - t, uh = src.h - t;
    src.uv = [p.x / AW, p.y / AH, (p.x + uw * S) / AW, (p.y + uh * S) / AH];
    src.mediaUV = mediaPx ? [mediaPx.x / (src.w * S), mediaPx.y / (src.h * S), (mediaPx.x + mediaPx.w) / (src.w * S), (mediaPx.y + mediaPx.h) / (src.h * S)] : [0, 0, 0, 0];
  });
  backs.forEach(({ src, canvas: c, links, print, stampUV }, i) => {
    const p = places[drawn.length + i];
    src.print = print && { ...print, x: p.x + print.x, y: p.y + print.y };
    src.stampUV = stampUV;
    g.device.queue.copyExternalImageToTexture({ source: c }, { texture: atlas, origin: p }, [c.width, c.height]);
    const t = src.kind === 'deck' ? BOX_T * (src.k || 1) : 0;
    src.buv = [p.x / AW, p.y / AH, (p.x + (src.w - t) * S) / AW, (p.y + (src.h - t) * S) / AH];
    placeBackLinks(src, links);
  });
  const rest = extra.map((c, i) => {
    const p = places[drawn.length + backs.length + i];
    g.device.queue.copyExternalImageToTexture({ source: c }, { texture: atlas, origin: p }, [c.width, c.height]);
    return [p.x / AW, p.y / AH, (p.x + c.width) / AW, (p.y + c.height) / AH];
  });
  plainFor.forEach((s, i) => (s.puv = rest[i]));
  desk.shared!.labelUV = rest.slice(plainFor.length);
  desk.shared!.atlas = atlas;
  for (const src of sources) if (src.print && src.dev < 1) developStamp(src);
  for (const src of sources) if (src.more) tallySetup(src);
}

return { backLayout, design, BOX_NAMES, coverRect, buildAtlas, drawBack, drawCard, developStamp };
}
