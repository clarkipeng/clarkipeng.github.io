import { currentDesk } from './state.ts';
import { TOK, CORNER } from './tunables.ts';
import type { Card, Rect, CardBox } from './layout.ts';
import type { Gpu } from './gpu.ts';
import { STAMP_SIZE, paintStamp, develop } from './stamp.ts';

type Ctx = OffscreenCanvasRenderingContext2D;
interface Link { a: HTMLAnchorElement; x: number; y: number; w: number; h: number; tx: number; base: number; tw: number }
interface BackLine { t: string; f: { font: string; color: string }; y: number }
interface BackLayout { lines: BackLine[]; links: Link[]; w: number; h: number; need: number; stamp?: { x: number; y: number } | null }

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
  g.addColorStop(0, '#eee9d9'); g.addColorStop(0.45, TOK.stock); g.addColorStop(1, '#f6f1e3');
  x.fillStyle = g; x.fillRect(0, 0, fw + 1, fh + 1);
  paintVeins(x, [7, 7, fw - 14, fh - 14], rng(31 + s.region * 7), 14, 0.42);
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
  const fold = x.createLinearGradient(0, 0, fw, 0);
  fold.addColorStop(0, outside ? '#ded8c6' : '#cfc5ac');
  fold.addColorStop(0.16, outside ? '#f6f2e7' : '#e4ddca');
  fold.addColorStop(1, outside ? TOK.stock : '#f1ecdf');
  x.fillStyle = fold;
  x.fillRect(0, 0, fw + 1, fh + 1);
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
      x.font = s.titled && !last ? font(600, (TOK.fs + 1) * desk.TS) : font(s.titled ? 450 : 500); x.fillStyle = s.titled ? (last ? TOK.muted : TOK.text) : TOK.body;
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
    const top = STRIP + (s.h - STRIP - s.lines!.length * 26.5) / 2;
    s.lines!.forEach((l, i) => x.fillText(l, 16, top + 19 + i * 26.5));
  }
  return { canvas: c, mediaPx };
}

const STOCK = (kind: string) => ({ photo: TOK.film, note: TOK.note } as Record<string, string>)[kind] ?? TOK.stock;
const TYPE = {
  get size() { return (TOK.fs + 1) * desk.TS; },
  get body() { return { font: font(400, TYPE.size), lh: TOK.lhBody * desk.TS, color: TOK.body }; },
  get link() { return { font: font(550, TYPE.size), color: TOK.inkDeep }; },
  noteHand: { font: HAND, color: TOK.text2 },
};
const BK = {
  pad: 16, touch: 44, get first() { return BK.pad + TYPE.size; },
  get row() { return desk.view.phone ? BK.touch : 26 * desk.TS; },
  get gap() { return 16 * desk.TS; },
  get bottom() { return BK.pad + BK.row / 2 - TYPE.size / 3; },
};

function linkAt(a: HTMLAnchorElement, tx: number, base: number, tw: number, size = TYPE.size): Link {
  const h = BK.row, w = Math.max(tw + 12, h);
  return { a, x: tx - (w - tw) / 2, y: base - size / 3 - h / 2, w, h, tx, base, tw };
}
function backLayout(s: Card, b: CardBox = s): BackLayout {
  const w = b.w, m = measure();
  if (s.kind === 'note') {
    m.font = TYPE.noteHand.font;
    // Leave the fold clear. Size the sheet and the projected targets from the same two columns.
    const rows = Math.ceil(s.backLinks!.length / 2), target = 44, notePad = 12;
    const need = STRIP + 2 * notePad + rows * target;
    const pitch = (Math.max(b.h, need) - STRIP - 2 * notePad) / rows;
    const widths = s.backLinks!.map(a => m.measureText(a.textContent!).width);
    const leftWidth = Math.max(target, ...widths.slice(0, rows)), rightWidth = Math.max(target, ...widths.slice(rows));
    const margin = (w - leftWidth - rightWidth) / 3;
    const links = s.backLinks!.map((a, i) => {
      const tx = i < rows ? margin : w - margin - rightWidth, cy = notePad + (i % rows + 0.5) * pitch;
      const tw = widths[i];
      return { a, tx, tw, base: cy + 6, x: tx - 4, y: cy - target / 2, w: Math.max(tw + 8, target), h: target };
    });
    return { lines: [], links, w, h: b.h, need };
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
    if (lines.length) y += 8;
    let line = '';
    for (const word of t.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (line && m.measureText(test).width > (st && y + f.lh - TYPE.size < below ? narrow : w - 2 * pad)) { y += f.lh; lines.push({ t: line, f, y }); line = word; } else line = test;
    }
    if (line) { y += f.lh; lines.push({ t: line, f, y }); }
  }
  m.font = TYPE.link.font;
  // Use the fewest rows that fit, balancing the columns so a fourth link never sits alone.
  const items = s.backLinks!.map((a) => ({ a, tw: m.measureText(a.textContent!).width }));
  let rows = 1, cols = items.length;
  const left: number[] = [];
  for (;; rows++) {
    cols = Math.ceil(items.length / rows);
    let x = pad;
    for (let i = 0; i < cols; i++) {
      left[i] = x;
      let width = 0;
      for (let j = i; j < items.length; j += cols) width = Math.max(width, items[j].tw);
      x += width + BK.gap;
    }
    if (cols <= 1 || x - BK.gap <= w - pad) break;
  }
  const footer = BK.bottom + (rows - 1) * row;
  const links = items.map(({ a, tw }, i) => linkAt(a, left[i % cols], b.h - footer + Math.floor(i / cols) * row, tw));
  const need = Math.ceil(Math.max((lines.length ? y : 0) + 32, below + 20) + footer);
  return { lines, links, w, h: b.h, need, stamp: st };
}

function rng(seed: number) { let t = seed >>> 0; return () => ((t = (t * 1664525 + 1013904223) >>> 0) / 4294967296); }
function grain(x: Ctx, cw: number, ch: number, amt: number, seed: number) {
  const img = x.getImageData(0, 0, cw, ch), d = img.data, r = rng(seed);
  for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  x.putImageData(img, 0, 0);
}
// One hand-drawn path in hit-target coordinates, shared by the printed ink and the interactive stroke.
function penLine(k: Link, seed: number) {
  const r = rng(seed * 7919 + 17), tilt = (r() - 0.5) * 1.2, ph = r() * 6.28, n = Math.max(4, Math.round(k.tw / 6));
  let path = '';
  for (let i = 0; i <= n; i++) {
    const u = i / n, px = k.tx - k.x - 2 + (k.tw + 3) * u;
    const py = k.base - k.y + 5 + tilt * (u - 0.5) + Math.sin(ph + u * 5) * 0.45;
    path += `${i ? 'L' : 'M'}${px.toFixed(2)} ${py.toFixed(2)}`;
  }
  return path;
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
  const note = s.kind === 'note', type = note ? TYPE.noteHand : TYPE.link;
  x.font = type.font; x.fillStyle = type.color; x.strokeStyle = TOK.inkLine;
  x.lineWidth = note ? 1.3 : 1.15; x.lineCap = x.lineJoin = 'round';
  const printed = links.map((k, i) => {
    const path = penLine(k, (note ? 1 : s.id * 13) + i);
    x.fillText(k.a.textContent!, k.tx, k.base);
    x.save(); x.translate(k.x, k.y); x.stroke(new Path2D(path)); x.restore();
    return { ...k, path };
  });
  const stampUV = stamp
    ? [
        Math.round(stamp.x * S) / (w * S),
        Math.round(stamp.y * S) / (h * S),
        (Math.round(stamp.x * S) + Math.round(STAMP_SIZE[0] * S)) / (w * S),
        (Math.round(stamp.y * S) + Math.round(STAMP_SIZE[1] * S)) / (h * S),
      ]
    : [0, 0, 0, 0];
  return { canvas: c, links: printed, w, h, print, stampUV };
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
function placeBackLinks(links: (Link & { path: string })[]) {
  for (const k of links) {
    Object.assign(k.a.style, { left: k.x + 'px', top: k.y + 'px', width: k.w + 'px', height: k.h + 'px' });
    k.a.querySelector('svg')?.remove();
    k.a.insertAdjacentHTML('beforeend', `<svg aria-hidden="true"><path pathLength="1" d="${k.path}"/></svg>`);
  }
}

function paintPlainBack(s: Card, S: number) {
  const cs = desk.view.cs || 1, region = s.region, portrait = s.w <= s.h, w = s.w, h = s.h;
  const c = new OffscreenCanvas(Math.ceil(w * S), Math.ceil(h * S)), x = c.getContext('2d')!;
  x.scale(S, S); x.fillStyle = STOCK(s.kind); x.fillRect(0, 0, w + 1, h + 1);
  if (hinged(s)) { x.translate(w, h); x.rotate(Math.PI); }
  x.font = font(500, 26 * cs, 'Caveat'); x.fillStyle = TOK.text2; x.textAlign = 'center'; x.textBaseline = 'middle';
  if (portrait) { x.translate(w * 0.27, h / 2); x.rotate(-Math.PI / 2); } else { x.translate(w / 2, h * 0.73); x.rotate(Math.PI); }
  x.fillText(BOX_NAMES[region], 0, 2);
  return c;
}

async function buildAtlas(g: Gpu) {
  const maxDim = g.device.limits.maxTextureDimension2D;
  // Draw small lettering at Retina density even on a 1x canvas. The scene and its
  // simulation stay at their own resolutions. Keep the atlas within the device limits.
  let S = 2;
  const packAt = (scale: number) => {
    const drawn: ReturnType<typeof drawCard>[] = [];
    for (const src of sources) drawn.push(drawCard(src, scale));
    const backs = sources.filter((src) => src.backEl || src.lid).map((src) => ({ src, ...(src.lid ? drawLidOutside(src, scale) : drawBack(src, scale)) }));
    // The scrolling layout never deals cards. Keep every interactive back and omit the box-only prints.
    const plainFor = desk.view.phone ? [] : sources.filter(decked);
    const plain = plainFor.map((s) => paintPlainBack(s, scale));
    const lf = font(500, CORNER.label * desk.view.k * scale, 'Caveat'), mc = measure();
    mc.font = lf;
    const lw = Math.ceil(Math.max(...NAMES.map((t) => mc.measureText(t).width)) + 6 * scale), lh = Math.ceil((CORNER.label + 6) * desk.view.k * scale);
    const labels = NAMES.map((t) => {
      const c = new OffscreenCanvas(lw, lh), x = c.getContext('2d')!;
      Object.assign(x, { font: lf, fillStyle: '#000', textAlign: 'center', textBaseline: 'middle' });
      x.fillText(t, lw / 2, lh / 2);
      return c;
    });
    const extra = [...plain, ...labels];
    const allCanvases = [...drawn, ...backs, ...extra.map((c) => ({ canvas: c }))];
    // Shelf-pack tall cards together while preserving the draw and upload order.
    const order = allCanvases.map((_, i) => i).sort((a, b) => allCanvases[b].canvas.height - allCanvases[a].canvas.height);
    const tryWidth = (wLim: number) => {
      let x = 0, y = 0, rowH = 0, used = 0;
      const places = new Array<{ x: number; y: number }>(allCanvases.length);
      for (const i of order) {
        const c = allCanvases[i].canvas;
        if (x + c.width > wLim) { x = 0; y += rowH + 2; rowH = 0; }
        places[i] = { x, y };
        used = Math.max(used, x + c.width);
        x += c.width + 2; rowH = Math.max(rowH, c.height);
      }
      return { AW: used, AH: Math.max(1, y + rowH), places };
    };
    let layout = tryWidth(Math.min(4096, maxDim));
    if (layout.AH > maxDim && maxDim > 4096) layout = tryWidth(Math.min(8192, maxDim));
    if (layout.AH > maxDim && maxDim > 8192) layout = tryWidth(maxDim);
    return { drawn, backs, plainFor, extra, lw, lh, ...layout };
  };
  let packed = packAt(S);
  while (Math.max(packed.AW, packed.AH) > maxDim) {
    S *= Math.min(maxDim / packed.AW, Math.sqrt(maxDim / (packed.AH * 1.05)));
    packed = packAt(S);
  }
  const { drawn, backs, plainFor, extra, lw, lh, AW, AH, places } = packed;
  desk.shared!.label = { hw: lw / 2 / S, hh: lh / 2 / S };
  const atlas = g.device.createTexture({ size: [AW, AH], format: 'rgba8unorm-srgb', usage: 0x04 | 0x02 | 0x10 });
  drawn.forEach(({ canvas: c, mediaPx }, i) => {
    const p = places[i], src = sources[i];
    g.device.queue.copyExternalImageToTexture({ source: c }, { texture: atlas, origin: p }, [c.width, c.height]);
    src.atlasAt = { x: p.x, y: p.y };
    src.puv = undefined;
    if (src.more) src.raster = c;
    const t = src.kind === 'deck' ? BOX_T * (src.k || 1) : 0;
    const uw = src.w - t, uh = src.h - t;
    src.uv = [p.x / AW, p.y / AH, (p.x + uw * S) / AW, (p.y + uh * S) / AH];
    // The clip must use the same pixel-rounded crop as the still, including at fractional scales.
    if (mediaPx) src.mediaAspect = mediaPx.w / mediaPx.h;
    src.mediaUV = mediaPx ? [mediaPx.x / (src.w * S), mediaPx.y / (src.h * S), (mediaPx.x + mediaPx.w) / (src.w * S), (mediaPx.y + mediaPx.h) / (src.h * S)] : [0, 0, 0, 0];
  });
  backs.forEach(({ src, canvas: c, links, print, stampUV }, i) => {
    const p = places[drawn.length + i];
    src.print = print && { ...print, x: p.x + print.x, y: p.y + print.y };
    src.stampUV = stampUV;
    g.device.queue.copyExternalImageToTexture({ source: c }, { texture: atlas, origin: p }, [c.width, c.height]);
    const t = src.kind === 'deck' ? BOX_T * (src.k || 1) : 0;
    src.buv = [p.x / AW, p.y / AH, (p.x + (src.w - t) * S) / AW, (p.y + (src.h - t) * S) / AH];
    placeBackLinks(links);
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
  for (const src of sources) if (src.more) tallySetup(src, S);
}

return { backLayout, design, BOX_NAMES, coverRect, buildAtlas, drawBack, drawCard, developStamp };
}
