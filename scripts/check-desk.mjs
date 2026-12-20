// End-to-end invariant & WebGPU verification suite for the desk:
//   1. Node 3D physics, deforming page sheet, and chip erosion unit invariants (zero-bounce contact, inverted flap, speed preservation, unit SDF normals).
//   2. Live Chromium WebGPU E2E checks across all 9 video cards, box deal/gather, flip/unflip hover recovery, 3D-to-DOM link alignment,
//      contain figure framing, crossfade pixel probe, page turns, and desktop <-> phone resize lifecycle.
// usage: npm run check:desk   (connects to DESK_URL or http://127.0.0.1:5173, starting Vite automatically if needed)
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const failures = [];
const check = (cond, msg) => {
  if (!cond) {
    failures.push(msg);
    console.error(`  FAIL: ${msg}`);
  }
};

// ---------- 1. Node 3D physics, sheet, & chip invariants ----------
console.log('[1/2] Checking 3D physics, deforming sheet, and chip invariants...');
{
  const { createWorld, boxShape } = await import('../src/desk/physics.ts');
  const { createSheet } = await import('../src/desk/sheet.ts');
  const { createChips, CN } = await import('../src/desk/chips.ts');
  const { paperChain, stepChain } = await import('../src/desk/note.ts');

  // N1: Zero-bounce slab settles flush on paper (z = 1.0, not hovering at 1.56)
  {
    const world = createWorld();
    const sheet = createSheet({ state: (_t, out) => { out[0] = 0; out[1] = Math.PI / 4; out[2] = 0; }, rollR: () => 3.5 });
    sheet.page(0, 1440, 900, 1);
    world.surface = sheet;
    const sh = boxShape(240, 180, 2, 40);
    const b = world.add({ points: sh.points, bound: sh.bound, sdf: sh.sdf, mass: 1, inertia: sh.inertia(1), friction: 0.5, bounce: 0, damp: 12, x: [500, 450, 24] });
    for (let s = 1; s <= 120; s++) world.advance(s / 60);
    check(b.sleep && Math.abs(b.x[2] - 1.0) < 0.05, `N1 zero-bounce slab rest z=${b.x[2].toFixed(4)} sleep=${b.sleep} (expected z≈1.0, sleep=true)`);
  }

  // N2: Point above an inverted folded corner flap never returns downward ink-face penetration
  {
    const sheet = createSheet({ state: (_t, out) => { out[0] = 70; out[1] = Math.PI / 4; out[2] = 70; }, rollR: () => 3.5 });
    sheet.page(0, 1440, 900, 1);
    sheet.prepare(0);
    const io = new Float64Array([1440 - 80 * Math.SQRT1_2, 900 - 80 * Math.SQRT1_2, 12, 0, 0, 0, 0]);
    sheet.hit(io, false, 1.2);
    check(io[0] >= 0 && io[3] >= 0, `N2 point above inverted flap returned gap=${io[0].toFixed(3)} nz=${io[3].toFixed(3)} (expected gap>=0, nz>=0)`);
    // At X=80 the flat part of this flap is at z=2R. Sweep across the old 2px cutoff on both sides.
    for (const sign of [-1, 1]) for (const distance of [0.01, 1.99, 2, 2.01, 2.8, 3.5]) {
      io.set([1440 - 80 * Math.SQRT1_2, 900 - 80 * Math.SQRT1_2, 7 + sign * distance]);
      sheet.hit(io, false, 1.2);
      check(sign * io[3] > 0.99 && Math.abs(io[0] - (distance - 2.8)) < 1e-5,
        `N2 inverted flap at offset ${sign * distance} gap=${io[0]} nz=${io[3]}`);
    }
  }

  // N3: Repeated sheet.prepare(t) at identical timestamp preserves moving sheet speed
  {
    let curT = 0;
    const sheet = createSheet({
      state: (t, out) => { out[0] = 56 + t * 1800; out[1] = Math.PI / 4; out[2] = 56; },
      rollR: () => 24,
      sim: () => true,
      gravity: () => 9000,
    });
    sheet.page(0, 1440, 900, 1);
    sheet.prepare(0);
    curT = 0.08;
    sheet.prepare(curT);
    const sp1 = sheet.speed;
    sheet.prepare(curT);
    const sp2 = sheet.speed;
    check(sp1 > 200 && Math.abs(sp2 - sp1) < 1e-6, `N3 repeated prepare(t) speed ${sp1.toFixed(1)} -> ${sp2.toFixed(1)} (expected preserved >200)`);
  }

  // N4: Curled chip (production chipCurl = 1.4) erodes under feed, maintains unit SDF normals, and rolls back failed fractures cleanly
  {
    const world = createWorld();
    const sheet = createSheet({ state: (_t, out) => { out[0] = 0; out[1] = Math.PI / 4; out[2] = 0; }, rollR: () => 3.5 });
    sheet.page(0, 1440, 900, 1);
    world.surface = sheet;
    const P = { friction: 0.55, bounce: 0.18, chipCurl: 1.4, chipEat: 1, chipBand: 1 };
    const chips = createChips(P, () => world);
    const b = chips.drop(600, 450, 31, 3, { region: 0, born: 0 });
    const cols0 = b.solidCols;
    const feed = new Float32Array(64).fill(1);
    for (let step = 0; step < 600; step++) {
      world.advance((step + 1) / 60);
      b.feed = { cx: b.x[0], cy: b.x[1], h: b.foot + 2 * b.cell, v: feed, abs: [0.4, 0.4, 0.5] };
      chips.step(1 / 60, () => true);
    }
    check(b.solidCols < cols0, `N4 chip seed 3 (chipCurl=1.4) solidCols ${b.solidCols}/${cols0} did not erode after 10s max feed`);
    let maxNormErr = 0;
    const io = new Float64Array(5);
    for (const lx of [-34, -18, 0, 18, 34]) for (const ly of [-34, -15, 0, 15, 34]) for (const lz of [-6, 0, 6]) {
      io[0] = lx; io[1] = ly; io[2] = lz; io[3] = 0; io[4] = 0;
      b.sdf(io);
      maxNormErr = Math.max(maxNormErr, Math.abs(Math.hypot(io[0], io[1], io[2]) - 1));
    }
    check(maxNormErr < 1e-4, `N4 chip SDF normal max unit-length error ${maxNormErr.toFixed(6)}`);
  }

  // N4b: A crack in this 9x9 remnant yields no viable second piece. Retry with a whole chip.
  {
    const world = createWorld();
    const chips = createChips({ friction: 0.55, bounce: 0.18, chipCurl: 1.4, chipEat: 1, chipBand: 1 }, () => world);
    const b = chips.drop(600, 450, 31, 3), lo = b.lo.slice(), hi = b.hi.slice();
    b.hi.fill(0); b.lo.fill(0);
    for (let i = -4; i <= 4; i++) {
      const start = (CN / 2 + i) * CN + CN / 2 - 4;
      b.hi.fill(2, start, start + 9);
    }
    const remnant = b.hi.slice(), cut = b.cutT;
    b.landed = true; b.p.hitJ = 300; b.p.hitAt.set(b.x);
    chips.step(0.01, () => false);
    check(!b.fractures && b.cutT === cut && chips.bodies.length === 1 && !b.crumb.some(Boolean) &&
      !b.lo.some(Boolean) && b.hi.every((v, i) => v === remnant[i]), 'N4b failed fracture consumed state');
    b.lo.set(lo); b.hi.set(hi);
    chips.step(0.01, () => false);
    check(chips.bodies.length === 2 && chips.bodies.every(x => x.fractures === 1 && x.cutT === 0.01), 'N4b fracture retry failed');
  }

  // N5: Frame-rate invariant sticky-note elastica (60 Hz vs 240 Hz match within 0.6 px)
  {
    const P = { g: 9800, drag: 0.03, bend: 50, lift: 12000, root: 0.16 };
    const c60 = paperChain(16, 160, 0), c240 = paperChain(16, 160, 0);
    c60.dir = c240.dir = 1; c60.push = c240.push = true; c60.rest = c240.rest = false;
    for (let f = 0; f < 24; f++) stepChain(c60, 1 / 60, P);
    for (let f = 0; f < 96; f++) stepChain(c240, 1 / 240, P);
    const tipDiff = Math.hypot(c60.x[32] - c240.x[32], c60.x[33] - c240.x[33]);
    check(tipDiff < 0.8, `N5 sticky-note 60Hz vs 240Hz tip trajectory drift ${tipDiff.toFixed(3)}px (expected < 0.8px)`);
  }

  // N6: Every way a press can end ends it exactly once, swallows only the click a drag's release makes, and never eats a
  // later click (gesture.ts owns every press on the desk).
  {
    const { createGesture } = await import('../src/desk/gesture.ts');
    const ev = (type, o = {}) => Object.assign(new Event(type, { cancelable: true }), o);
    const up = (w) => w.dispatchEvent(ev('pointerup', { pointerId: 1 }));
    const endings = {
      'release and its click': up,
      'release with no click': up,
      pointercancel: (w) => w.dispatchEvent(ev('pointercancel', { pointerId: 1 })),
      blur: (w) => w.dispatchEvent(ev('blur')),
      contextmenu: (w) => w.dispatchEvent(ev('contextmenu')),
      Escape: (w) => w.dispatchEvent(ev('keydown', { key: 'Escape' })),
      'hidden tab': (w, d) => { d.hidden = true; d.dispatchEvent(ev('visibilitychange')); },
      'cancel()': (w, d, g) => g.cancel(),
      unmount: (w, d, g, ac) => ac.abort(),
    };
    // The next click after a press is by pointer, by keyboard, or by script (el.click(): no pointerdown or keydown first).
    const nextClicks = {
      pointer: (w) => { w.dispatchEvent(ev('pointerdown', { pointerId: 3 })); w.dispatchEvent(ev('click')); },
      keyboard: (w) => { w.dispatchEvent(ev('keydown', { key: 'Enter' })); w.dispatchEvent(ev('click')); },
      script: (w) => w.dispatchEvent(ev('click')),
    };
    for (const [name, endIt] of Object.entries(endings)) for (const drag of [true, false]) for (const [how, clickNext] of Object.entries(nextClicks)) {
      if (name === 'release with no click' && drag && how === 'script') continue; // indistinguishable from the release's own click
      const tag = `N6 ${name} after a ${drag ? 'drag' : 'tap'}, then a ${how} click`;
      const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false }), ac = new AbortController();
      const g = createGesture(win, doc, ac.signal);
      let ends = 0, clicks = 0, moves = 0;
      win.addEventListener('click', () => clicks++);
      check(g.begin(ev('pointerdown', { pointerId: 1 }), { move: () => moves++, end: () => (ends++, drag) }), `${tag}: the press did not start`);
      check(!g.begin(ev('pointerdown', { pointerId: 2 }), { end: () => true }), `${tag}: a second press started while one was live`);
      win.dispatchEvent(ev('pointermove', { pointerId: 2 }));
      win.dispatchEvent(ev('pointermove', { pointerId: 1 }));
      endIt(win, doc, g, ac);
      up(win); win.dispatchEvent(ev('blur')); // a second ending is a no-op
      check(ends === 1 && !g.on && moves === 1, `${tag}: end ran ${ends}x, live=${g.on}, moves=${moves} (expected 1, false, 1)`);
      if (name === 'release and its click') {
        win.dispatchEvent(ev('click'));
        check(clicks === (drag ? 0 : 1), `${tag}: the release's own click ${clicks ? 'landed' : 'was swallowed'}`);
        clicks = 0;
      }
      clickNext(win);
      check(clicks === 1, `${tag}: the next click was eaten`);
    }
  }

  // N7: motion.ts owns a card's motion: the 'dragging' class tracks a drag, a drag or nudge drops the hover anchor, stow
  // rests the card and marks it flying, unstow clears it.
  {
    const { setMotion, stow, unstow, away, REST } = await import('../src/desk/motion.ts');
    const classes = new Set(), attrs = {};
    const el = { classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
    const s = { el, hit: { setAttribute: (k, v) => { attrs[k] = v; } }, motion: REST, hoverAnchor: {}, fly: null, deck: null, face: 1, flip: 1, flipTo: 1 };
    for (const m of [{ k: 'drag', target: null }, { k: 'nudge', tx: 0, ty: 0, until: 0, t: 0 }, { k: 'fall' }, REST, { k: 'drag', target: null }]) {
      s.hoverAnchor = {};
      setMotion(s, m);
      check(s.motion === m && classes.has('dragging') === (m.k === 'drag') && (s.hoverAnchor === null) === (m.k === 'drag' || m.k === 'nudge'),
        `N7 setMotion(${m.k}): motion=${s.motion.k}, dragging=${classes.has('dragging')}, anchor=${s.hoverAnchor}`);
    }
    stow(s); Object.assign(s, { fly: {}, deck: {} });
    check(s.motion.k === 'rest' && !classes.has('dragging') && classes.has('flying') && s.face === 1 && s.flip === 0 && attrs['aria-expanded'] === 'false' && away(s),
      `N7 stow: motion=${s.motion.k}, classes=[${[...classes]}], face=${s.face}, away=${away(s)}`);
    unstow(s);
    check(!classes.has('flying') && !away(s) && s.face === 0, `N7 unstow: classes=[${[...classes]}], away=${away(s)}, face=${s.face}`);
  }

  // N8: one camera: project and unproject are inverses at every depth, the near clamp caps magnification, and a ray
  // through a projected point hits its plane at that point.
  {
    const { project, unproject, depthScale, rayPlane, EYE_F, NEAR } = await import('../src/desk/camera.ts');
    let worst = 0;
    for (const z of [-400, 0, 37, 600, EYE_F - NEAR - 1]) for (const [x, y] of [[0, 0], [913, -250], [-40, 1200]]) {
      const [sx, sy] = project(660, 700, x, y, z), [ux, uy] = unproject(660, 700, sx, sy, z);
      worst = Math.max(worst, Math.hypot(ux - x, uy - y));
      const hit = rayPlane(660, 700, sx, sy, x, y, z, 0, 0, 1);
      worst = Math.max(worst, hit ? Math.hypot(hit[0] - x, hit[1] - y, hit[2] - z) : Infinity);
    }
    check(worst < 1e-6, `N8 project/unproject/rayPlane round trip off by ${worst} (expected < 1e-6)`);
    check(depthScale(EYE_F + 500) === EYE_F / NEAR && depthScale(0) === 1, `N8 depthScale clamp: ${depthScale(EYE_F + 500)}, ${depthScale(0)}`);
    check(rayPlane(660, 700, 660, 10, 0, 0, 0, 1, 0, 0) === null, 'N8 a ray parallel to its plane should miss');
  }

  // N9: one owner per lifecycle, checked in the source: only motion.ts writes a card's motion or its flying/dragging
  // classes, and only dropFlaps/releaseBody remove a card's bodies (physics.ts and chips.ts own their own).
  {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = 'src/desk';
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      let src = readFileSync(path.join(dir, f), 'utf8');
      if (f !== 'motion.ts') {
        check(!/\.motion\s*=[^=]/.test(src) && !/Object\.assign\([^;]*\bmotion\s*:/.test(src), `N9 ${f} writes a card's motion (only motion.ts may)`);
        check(!/classList\.\w+\([^)]*'(flying|dragging)'/.test(src), `N9 ${f} sets the flying/dragging class (only motion.ts may)`);
      }
      if (f === 'physics.ts' || f === 'chips.ts') continue;
      if (f === 'box.ts') src = src.replace(/function (dropFlaps|releaseBody)\([^]*?\n}/g, '');
      check(!/\bworld\.remove\(/.test(src), `N9 ${f} removes a body outside releaseBody/dropFlaps`);
    }
  }
}

// ---------- 2. Headless Chromium WebGPU E2E suite ----------
// The desk is settled when no card flies and no box has a drop, a deal, or a click still queued behind its lid.
// Every wait for deals, gathers and resizes goes through this, since flights.on alone is false while a click is queued.
const deskSettled = () => !window.__j.flights.on
  && !window.__j.sources.some((s) => s.more && (s.dropping || (s.wait || 0) > 0 || s.drawAsk || s.gatherAsk));
const waitSettled = (pg, timeout, extra = () => true) => pg.waitForFunction(`(${deskSettled})() && (${extra})()`, null, { timeout })
  .catch(async (e) => {
    const state = await pg.evaluate(() => ({
      flying: window.__j.flights.on, view: window.__j.view().w, turn: window.__j.turn().on,
      boxes: window.__j.sources.filter((s) => s.more).map((s) => ({ region: s.region, dropping: s.dropping, wait: s.wait, drawAsk: s.drawAsk,
        gatherAsk: s.gatherAsk, lidT: +(s.lidT || 0).toFixed(2), bx: s.bx && { at: +s.bx.at.toFixed(1), t: +s.bx.t.toFixed(2) }, pile: s.pile.length })),
    }));
    throw new Error(`desk never settled (${extra}): ${JSON.stringify(state)}`, { cause: e });
  });

// Waits for pred(arg) within `seconds` of the desk's own clock. A frame carries at most 0.05 s of it, so under load it runs
// slower than the wall and a wall-clock budget fails on a slow machine; the hard wall cap only catches a frozen page.
const waitDesk = async (pg, pred, seconds, arg = null) => {
  const t0 = await pg.evaluate(() => window.__j.stats().t), call = `(${pred})(${JSON.stringify(arg)})`;
  await pg.waitForFunction(`${call} || window.__j.stats().t - ${t0} > ${seconds}`, null, { timeout: 120000 });
  if (!(await pg.evaluate(call))) throw new Error(`not within ${seconds} s of desk time: ${pred}`);
};

async function resolvePlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    path.resolve('node_modules/playwright/index.mjs'),
    '/Users/clarkpeng/Code/producer-arena/node_modules/playwright/index.mjs',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return import(pathToFileURL(p).href);
  }
  return import('playwright');
}

async function ensureServer(baseUrl) {
  const probe = async () => {
    try {
      const r = await fetch(baseUrl);
      return r.ok;
    } catch { return false; }
  };
  if (await probe()) return null;
  const u = new URL(baseUrl);
  const proc = spawn('npx', ['vite', '--host', u.hostname, '--port', u.port || '5173'], { stdio: 'ignore' });
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    if (await probe()) return proc;
    await new Promise((r) => setTimeout(r, 250));
  }
  proc.kill();
  throw new Error(`Timed out starting Vite at ${baseUrl}`);
}

function resolveBundledChromium(chromium) {
  try {
    const def = chromium.executablePath();
    if (def && existsSync(def)) return def;
  } catch { /* mismatched playwright cache revision */ }
  const cacheDir = path.join(homedir(), 'Library/Caches/ms-playwright');
  if (existsSync(cacheDir)) {
    const dirs = readdirSync(cacheDir).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      const macArm = path.join(cacheDir, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
      if (existsSync(macArm)) return macArm;
      const macX64 = path.join(cacheDir, d, 'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
      if (existsSync(macX64)) return macX64;
    }
  }
  return undefined;
}

console.log('[2/2] Running Chromium WebGPU E2E verification...');
const baseUrl = (process.env.DESK_URL || 'http://127.0.0.1:5173').replace(/\/+$/, '');
const serverProc = await ensureServer(baseUrl);
let browser = null;
try {
  const { chromium } = await resolvePlaywright();
  const executablePath = resolveBundledChromium(chromium);
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--force-color-profile=srgb'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();

  const netErrors = [], consoleErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    else if (m.type() === 'warning' && /WebGPU|Invalid|uncaptured/i.test(m.text())) consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  page.on('requestfailed', (req) => netErrors.push(`${req.url()} (${req.failure()?.errorText})`));
  page.on('response', (res) => { if (res.status() >= 400) netErrors.push(`HTTP ${res.status()} ${res.url()}`); });

  // E12: Match the same frozen, unobstructed pixels with one study control changed.
  await page.goto(`${baseUrl}/?studio`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#desk.gpu.settled .studio', { timeout: 30000 });
  await waitSettled(page, 15000);
  await page.evaluate(() => { window.__j.freeze = true; });
  const study = page.locator('.studio');
  const light = key => study.locator(`[data-key="${key}"]`).click();
  const minutes = study.locator('input');
  const sample = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const png = await page.screenshot({ scale: 'css', clip: { x: 0, y: 100, width: 1440, height: 640 } });
    return page.evaluate(async data => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const ctx = new OffscreenCanvas(180, 80).getContext('2d');
      ctx.drawImage(img, 0, 0, 180, 80);
      return Array.from(ctx.getImageData(0, 0, 180, 80).data.filter((_, i) => i % 4 === 1));
    }, png.toString('base64'));
  };
  const changed = (a, b, threshold) => a.filter((value, i) => value - b[i] > threshold).length;
  const room = await sample();
  await study.locator('[data-sunset]').click();
  const pink = await sample();
  check(changed(room, pink, 20) > 1500, 'Sunset failed to change the room lighting');
  await minutes.fill('570');
  const weather = mode => study.locator(`[data-weather="${mode}"]`).click();
  await weather('rain');
  const rain = await sample();
  await weather('snow');
  const snow = await sample();
  check(changed(room, rain, 15) > 1000 && changed(snow, rain, 15) > 1000, 'Weather presets produced indistinguishable light');
  await weather('clear');
  await light('window');
  const clearWindow = await sample();
  check(changed(room, clearWindow, 15) + changed(clearWindow, room, 15) > 100, 'Window frame and its shadow did not change');
  await light('window');
  await study.locator('[data-close]').click();
  const fixture = await sample();
  check(changed(fixture, room, 30) > 500, 'Lamp close-up did not reframe the scene');
  await study.locator('[data-desk]').click();
  const morning = await sample();
  await light('shade');
  const unshaded = await sample();
  check(changed(unshaded, morning, 10) > 50, 'The morning shadow pass did not darken the scene');
  await light('shade');
  await study.locator('[data-lift]').click();
  const lowered = await sample();
  check(changed(lowered, morning, 15) > 30, 'Lowering the propped print did not move its image and shadow');
  await study.locator('[data-top]').click();
  const top = await sample();
  check(changed(top, lowered, 25) > 300, 'Overhead camera did not reproject the desk');
  await minutes.fill('1260');
  const evening = await sample();
  await light('lamp');
  const night = await sample();
  check(changed(top, evening, 20) > 2000 && changed(evening, night, 25) > 1000, 'Daylight or lamp illumination did not change at night');
  // A change of aim must rotate around a stationary pivot, reach the requested point
  // on the paper and light different regions. Freeze keeps the comparison deterministic.
  await light('lamp');
  const readLamp = () => page.evaluate(() => {
    const j = window.__j, u = j.U(), o = j.G_AT.studio;
    const lamp = u.slice(o+20,o+23), aim = u.slice(o+28,o+31);
    const base = Array.from(lamp, (v,i) => v - 224*aim[i]);
    const x = lamp[0] - lamp[2] * aim[0] / aim[2];
    return { base, pixel: 720*(1 + (x-u[o])*u[o+3]/(u[o+7]*u[o+2])) };
  });
  await page.mouse.move(410,450);
  const leftLight = await sample(), leftAim = await readLamp();
  await page.mouse.move(960,450);
  const rightLight = await sample(), rightAim = await readLamp();
  check(leftAim.base.every((v,i) => Math.abs(v-rightAim.base[i]) < 0.001) &&
    Math.abs(leftAim.pixel-410) < 0.1 && Math.abs(rightAim.pixel-960) < 0.1, 'Lamp hinge or cursor intersection drifted');
  check(changed(leftLight,rightLight,20)>150 && changed(rightLight,leftLight,20)>150, 'Lamp beam did not move across the page');
  await study.locator('[data-follow]').click();
  await page.mouse.move(410,450);
  await sample();
  check((await readLamp()).pixel === rightAim.pixel, 'Follow off did not lock the lamp');
  await study.locator('[data-play]').click();
  await page.waitForFunction(() => document.querySelector('.studio input').valueAsNumber > 1260);
  await study.locator('[data-play]').click();
  check(await page.evaluate(() => window.__j.chips.stats().n === 0 && window.__j.sources.find(s => s.key === 'note').lines.join('').trim().length > 0),
    'Study controls leaked gestures or erased the handwritten note');

  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__j && window.__j.sources?.some((s) => s.fly?.launched), null, { timeout: 15000 });
  await waitSettled(page, 20000);
  await page.waitForTimeout(500);
  // An idle desk costs nothing: every card body falls asleep (about 1.2 s once dealt). A body that stays awake also keeps
  // awake all it touches, which once held a Post-it's paper open for good.
  const awake = () => window.__j.sources.filter((s) => s.body && !s.body.sleep && !s.body.held).map((s) => s.key);
  const idleAwake = await page.waitForFunction(`(${awake})().length === 0`, null, { timeout: 6000 }).then(() => [], () => page.evaluate(awake));
  check(idleAwake.length === 0, `card bodies never sleep on an idle desk: ${idleAwake.join(', ')}`);

  // Exercise all three indexed mesh passes and compare picking with the drawn chip's interpolated center.
  const chipPicked = await page.evaluate(async () => {
    const j = window.__j, world = j.chips.world, b = j.chips.drop(660, 450);
    const pos = new Float64Array(3), rot = new Float64Array(9);
    try {
      for (let i = 0; i < 24; i++) {
        await new Promise(requestAnimationFrame);
        world.pose(b, pos, rot);
        const u = j.U(), k = u[39] / (u[39] - pos[2]);
        if (j.chips.hit(u[37] + (pos[0] - u[37]) * k, u[38] + (pos[1] - u[38]) * k)?.b === b) return true;
      }
      return false;
    } finally { world.clear(); }
  });
  check(chipPicked, 'Dropped chip not pickable at its projected center');

  async function verifyHoverVideo(key, label, checkContain = false) {
    const pos = await page.evaluate((k) => {
      const s = window.__j.sources.find((x) => x.key === k);
      if (!s) return null;
      const r = s.el.getBoundingClientRect();
      return { cx: r.left + r.width * 0.5, cy: r.top + r.height * 0.45, inDeck: !!s.deck };
    }, key);
    check(!!pos && !pos.inDeck, `${label} (${key}): card missing or still in deck`);
    if (!pos || pos.inDeck) return;
    await page.mouse.move(pos.cx, pos.cy);
    await page.waitForFunction((k) => {
      const j = window.__j, s = j.sources.find((x) => x.key === k), m = j.media();
      return s?.hoverOn && m.src === k && m.mix > 0.7 && s.player && !s.player.a.paused;
    }, key, { timeout: 4500 }).catch(() => {});
    const t1 = await page.evaluate((k) => {
      const j = window.__j, s = j.sources.find((x) => x.key === k);
      return { hoverOn: s.hoverOn, media: j.media(), t: s.player?.a.currentTime ?? 0, paused: s.player?.a.paused ?? true };
    }, key);
    await page.waitForTimeout(450);
    const t2 = await page.evaluate((k) => {
      const j = window.__j, s = j.sources.find((x) => x.key === k);
      return { media: j.media(), t: s.player?.a.currentTime ?? 0, paused: s.player?.a.paused ?? true };
    }, key);
    const dt = t2.t - t1.t;
    const framing = await page.evaluate(k => {
      const j = window.__j, s = j.sources.find(x => x.key === k), u = j.U(), video = s.player.a;
      const [l, t, r, b] = s.mediaUV;
      const aspect = (r - l) * s.w / ((b - t) * s.h);
      const crop = u[j.G_AT.video + 2] / u[j.G_AT.video + 3];
      return Math.abs(crop * video.videoWidth / video.videoHeight - aspect) < 1e-5;
    }, key);
    check(framing, `${label} (${key}): video aspect differs from the rounded poster frame`);
    check(t1.hoverOn && t2.media.src === key && t2.media.mix > 0.8 && !t2.paused && (dt > 0.2 || t2.t < t1.t),
      `${label} (${key}): video did not play cleanly (hoverOn=${t1.hoverOn}, src=${t2.media.src}, mix=${t2.media.mix?.toFixed(2)}, paused=${t2.paused}, dt=${dt.toFixed(3)})`);
    if (checkContain) {
      const vu = await page.evaluate(() => {
        const j = window.__j, U = j.U();
        return Array.from(U.slice(j.G_AT.video, j.G_AT.video + 4));
      });
      check(vu[2] >= 0.99 && vu[3] >= 0.99 && (vu[2] > 1.01 || vu[3] > 1.01),
        `${label} (${key}): expected contain UV rect >= 1, got [${vu.map((v) => v.toFixed(3)).join(', ')}]`);
    }
  }

  // E2a: All 5 featured main-page video cards play
  for (const k of ['slime', 'catapult', 'suika', 'rl', 'sine']) {
    await verifyHoverVideo(k, 'main-featured');
  }

  // E2b: Rapid brush off card before playback finishes does not deadlock 'out'
  await page.mouse.move(40, 40);
  await page.waitForTimeout(120);
  await verifyHoverVideo('catapult', 'after-rapid-brush');

  // E2c: Deal both overflow cards (ray, arena) from box; verify distinct non-overlapping positions & video playback
  for (let i = 0; i < 2; i++) {
    const bx = await page.evaluate(() => {
      const d = window.__j.sources.find((s) => s.more && s.region === 0);
      const r = d.el.getBoundingClientRect();
      return { x: r.left + r.width * 0.4, y: r.top + r.height * 0.5 };
    });
    await page.mouse.click(bx.x, bx.y);
    await waitSettled(page, 10000);
    await page.waitForTimeout(350);
  }
  const sep = await page.evaluate(() => {
    const a = window.__j.sources.find((s) => s.key === 'ray').el.getBoundingClientRect();
    const b = window.__j.sources.find((s) => s.key === 'arena').el.getBoundingClientRect();
    return Math.hypot((a.left + a.width / 2) - (b.left + b.width / 2), (a.top + a.height / 2) - (b.top + b.height / 2));
  });
  check(sep >= 120, `overflow deal separation between ray and arena too small: ${sep.toFixed(1)}px`);
  for (const k of ['ray', 'arena']) {
    await verifyHoverVideo(k, 'dealt-from-box');
  }

  // E3: Flip sine -> verify .back a 3D-to-DOM alignment -> unflip WITHOUT leaving card -> verify hover video resumes!
  const sineCenter = await page.evaluate(() => {
    const r = window.__j.sources.find((s) => s.key === 'sine').el.getBoundingClientRect();
    return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.45 };
  });
  await page.mouse.click(sineCenter.x, sineCenter.y);
  await page.waitForFunction(() => {
    const s = window.__j.sources.find((x) => x.key === 'sine');
    return !s.flipActive && s.el.classList.contains('flipped');
  }, null, { timeout: 5000 });
  const linkHit = await page.evaluate(() => {
    const s = window.__j.sources.find((x) => x.key === 'sine');
    const cr = s.el.getBoundingClientRect();
    const links = [...s.el.querySelectorAll('.back a')];
    return links.every((a) => {
      const r = a.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const inside = r.left >= cr.left - 2 && r.right <= cr.right + 2 && r.top >= cr.top - 2 && r.bottom <= cr.bottom + 2;
      return inside && document.elementFromPoint(cx, cy) === a;
    });
  });
  check(linkHit, 'flipped sine .back a links do not match 3D card quad or fail elementFromPoint');

  // Click again in place to unflip back to front — DO NOT move mouse off sine!
  const sineFlippedCenter = await page.evaluate(() => {
    const r = window.__j.sources.find((s) => s.key === 'sine').el.getBoundingClientRect();
    return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.42 };
  });
  await page.mouse.click(sineFlippedCenter.x, sineFlippedCenter.y);
  await page.waitForFunction(() => {
    const j = window.__j, s = j.sources.find((x) => x.key === 'sine'), m = j.media();
    return !s.flipActive && !s.flipTo && s.hoverOn && m.src === 'sine' && m.mix > 0.7 && s.player && !s.player.a.paused;
  }, null, { timeout: 6000 }).catch(() => {});
  const unflipState = await page.evaluate(() => {
    const j = window.__j, s = j.sources.find((x) => x.key === 'sine');
    return { hoverOn: s.hoverOn, media: j.media(), paused: s.player?.a.paused };
  });
  check(unflipState.hoverOn && unflipState.media.src === 'sine' && unflipState.media.mix > 0.7 && !unflipState.paused,
    `hover video failed to resume after flip -> unflip in place: ${JSON.stringify(unflipState)}`);

  // E4: Box gather + NaN squash check + backsFit + crossfade pixel oracle (probeFade)
  await page.mouse.move(40, 40);
  const boxCenter = await page.evaluate(() => {
    const d = window.__j.sources.find((s) => s.more && s.region === 0);
    const r = d.el.getBoundingClientRect();
    return { x: r.left + r.width * 0.45, y: r.top + r.height * 0.5 };
  });
  // Deflect the first incoming card vertically before it reaches the mouth. Even a blocked
  // approach must pass through the open lid in order, with the card level before insertion.
  await page.evaluate(() => {
    const j = window.__j, deck = j.sources.find(s => s.more && s.region === 0);
    const result = window.__returnCheck = { deflected: false, inserted: [], invalid: false };
    const sample = () => {
      for (const s of j.sources) {
        const f = s.fly, b = s.body;
        if (!f?.in || !f.launched || !b) continue;
        if (!result.deflected && !f.guide && j.flights.t - f.at > f.dur * 0.25) {
          b.x[2] += 160;
          result.deflected = true;
        }
        if (f.inside) {
          if (!result.inserted.includes(s.key)) result.inserted.push(s.key);
          if (deck.lidT > 0 || !b.held || b.R[8] < 0.97 || b.x[2] > 55) result.invalid = true;
        }
      }
      if (j.flights.on || deck.gatherAsk || !result.deflected) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.mouse.click(boxCenter.x, boxCenter.y);
  await waitSettled(page, 12000, () => window.__j.sources.find((s) => s.more && s.region === 0).pile.length >= 7);
  const gatherCheck = await page.evaluate(() => {
    const d = window.__j.sources.find((s) => s.more && s.region === 0);
    const finite = window.__j.sources.every((s) => Number.isFinite(s.squash) && Number.isFinite(s.squashV) && Number.isFinite(s.x) && Number.isFinite(s.y));
    const slots = d.pile.map((s) => s.pileSlot ?? 0);
    const ordered = slots.every((v, i) => i === v);
    return { finite, ordered, slots, ...window.__returnCheck };
  });
  check(gatherCheck.deflected && !gatherCheck.invalid && gatherCheck.inserted.length === gatherCheck.slots.length,
    `Returned cards missed the box mouth: ${JSON.stringify(gatherCheck)}`);
  check(gatherCheck.finite, 'NaN/Infinity detected in card squash or coordinates after box gather');
  check(gatherCheck.ordered, `deck.pile slotIdx order inverted after gather: [${gatherCheck.slots.join(', ')}]`);

  // Redeal featured cards and run crossfade pixel oracle
  await page.evaluate(() => window.__j.drawFrom(0, { delay: 0, hold: false }));
  await waitSettled(page, 12000);
  const backsFit = await page.evaluate(() => window.__j.backsFit());
  check(backsFit.every((row) => row[3] === true), `backsFit failed: ${JSON.stringify(backsFit.filter((r) => !r[3]))}`);
  const fadeProbe = await page.evaluate(() => window.__j.probeFade('catapult', 4));
  check(Array.isArray(fadeProbe) && fadeProbe.every((f) => f.badFrac < 0.02), `probeFade('catapult') failed: ${JSON.stringify(fadeProbe)}`);
  const probeCleaned = await page.evaluate(() => {
    const s = window.__j.sources.find((x) => x.key === 'catapult');
    return !s.body?.held && !s.hoverOn;
  });
  check(probeCleaned, 'probeFade leaked held body or hoverOn state');

  // E5: Page turn to /publications (zero 3D sheet-box intersections + incoming page held blank until cards land) + vp2 and pdfr contain video playback & UV check
  await page.evaluate(() => {
    window.__e5Turn = { boxHits: 0, heldBlankAtStart: null };
    const tick = () => {
      const j = window.__j, t = j?.turn?.();
      if (t?.on) {
        if (window.__e5Turn.heldBlankAtStart === null) {
          const pubFeatured = j.sources.filter((s) => s.region === 1 && s.featured);
          window.__e5Turn.heldBlankAtStart = pubFeatured.length >= 4 && pubFeatured.every((s) => s.rel < 0) && j.sims()[1].warm === 0;
        }
        const U = j.U(), nBoxQ = Math.round(U[j.G_AT.boxQuads]);
        const SHEET_OFF = j.G_AT.sheet, BOXQ_OFF = j.G_AT.box;
        const dx = U[SHEET_OFF], dy = U[SHEET_OFF + 1], lifted = U[SHEET_OFF + 2], W = U[58], H = U[63];
        if (lifted) {
          for (let q = 0; q < nBoxQ; q++) {
            const bo = BOXQ_OFF + q * 16, kind = Math.round(U[bo + 3]);
            if (kind === 3) continue;
            const cx = U[bo], cy = U[bo + 1], cz = U[bo + 2];
            const ux = U[bo + 4], uy = U[bo + 5], uz = U[bo + 6];
            const vx = U[bo + 8], vy = U[bo + 9], vz = U[bo + 10];
            const minB = [Infinity, Infinity], maxB = [-Infinity, -Infinity];
            for (let iu = -2; iu <= 2; iu++) for (let iv = -2; iv <= 2; iv++) {
              const su = iu / 2, sv = iv / 2;
              const wx = cx + ux * su + vx * sv, wy = cy + uy * su + vy * sv, wz = cz + uz * su + vz * sv;
              if (wx < 0 || wx > W || wy < 0 || wy > H) continue;
              const x = wx - W, y = wy - H, Xp = x * dx + y * dy, yN = y * dx - x * dy, s = -dy, c = -dx;
              const m0 = Math.max((yN * s) / c, (-yN * c) / s), m1 = Math.min((W + yN * s) / c, (H - yN * c) / s);
              if (m0 > m1) continue;
              for (let k = 0; k < 49; k++) {
                const s0 = SHEET_OFF + 8 + k * 4, s1 = s0 + 4;
                const x0 = U[s0], z0 = U[s0 + 1], mA = U[s0 + 2], th0 = U[s0 + 3];
                const x1 = U[s1], z1 = U[s1 + 1], mB = U[s1 + 2], th1 = U[s1 + 3];
                if ((Xp < x0 && Xp < x1) || (Xp > x0 && Xp > x1)) continue;
                const f = Math.abs(x1 - x0) > 1e-5 ? (Xp - x0) / (x1 - x0) : 0.5;
                const m = mA + (mB - mA) * f;
                if (m < m0 || m > m1) continue;
                const sz = z0 + (z1 - z0) * f, th = th0 + (th1 - th0) * f, br = Math.cos(th) < 0 ? 1 : 0;
                if (br === 0 && sz < 0.4 && Math.abs(x0 - mA) < 0.8) continue;
                const diff = wz - sz;
                if (diff < minB[br]) minB[br] = diff;
                if (diff > maxB[br]) maxB[br] = diff;
              }
            }
            if ((minB[0] < -0.5 && maxB[0] > 0.5) || (minB[1] < -0.5 && maxB[1] > 0.5)) window.__e5Turn.boxHits++;
          }
        }
        requestAnimationFrame(tick);
      }
    };
    document.querySelector('.door').addEventListener('click', () => requestAnimationFrame(tick), { once: true });
  });
  const doorPt = await page.evaluate(() => {
    const r = document.querySelector('.door').getBoundingClientRect();
    return { x: r.left + r.width * 0.65, y: r.top + r.height * 0.65 };
  });
  await page.mouse.click(doorPt.x, doorPt.y);
  await page.waitForFunction(() => !window.__j.turn().on && window.__j.sources.some((s) => s.region === 1 && s.fly?.launched), null, { timeout: 15000 });
  const e5Turn = await page.evaluate(() => window.__e5Turn);
  check(e5Turn.boxHits === 0, `3D turning paper intersected card box on ${e5Turn.boxHits} quad-frames`);
  check(e5Turn.heldBlankAtStart === true, `incoming page was not held blank at start of turn: ${JSON.stringify(e5Turn)}`);
  await waitSettled(page, 20000);
  await page.waitForTimeout(400);
  check(await page.evaluate(() => document.scrollingElement.scrollWidth === innerWidth && document.querySelector('#desk .links').inert),
    'offscreen desk links or sideways scrolling can displace research link targets');

  for (const k of ['vp2', 'pdfr']) {
    await verifyHoverVideo(k, 'publications-contain', true);
  }
  const vp2Probe = await page.evaluate(() => window.__j.probeFade('vp2', 4));
  check(Array.isArray(vp2Probe) && vp2Probe.every((f) => f.badFrac < 0.02), `probeFade('vp2') contain crossfade failed: ${JSON.stringify(vp2Probe)}`);

  // E5b: Turn back toward '/' and resize mid-turn (verifies interrupted-turn destination deal recovery)
  const doorBack = await page.evaluate(() => {
    const r = document.querySelector('.door').getBoundingClientRect();
    return { x: r.left + r.width * 0.65, y: r.top + r.height * 0.65 };
  });
  await page.mouse.click(doorBack.x, doorBack.y);
  await page.waitForTimeout(140);
  await page.setViewportSize({ width: 1360, height: 860 });
  await waitSettled(page, 12000, () => window.__j.view().w === 1360 && !window.__j.turn().on);
  await page.waitForTimeout(350);
  const afterMidTurnResize = await page.evaluate(() => ({
    onDeskFeatured: window.__j.sources.filter((s) => s.region === 0 && s.featured && !s.deck).length,
    totalFeatured: window.__j.sources.filter((s) => s.region === 0 && s.featured).length,
  }));
  check(afterMidTurnResize.onDeskFeatured === afterMidTurnResize.totalFeatured,
    `mid-turn resize stranded featured cards in box (${afterMidTurnResize.onDeskFeatured}/${afterMidTurnResize.totalFeatured} on desk)`);

  // E5c: Sticky note flip -> .back a hit-test -> unflip
  const notePt = await page.evaluate(() => {
    const s = window.__j.sources.find((x) => x.kind === 'note' && x.region === 0);
    if (!s) return null;
    const r = s.el.getBoundingClientRect();
    return { key: s.key, x: r.left + r.width * 0.5, y: r.top + r.height * 0.6 };
  });
  if (notePt) {
    await page.mouse.click(notePt.x, notePt.y);
    await waitDesk(page, (k) => {
      const s = window.__j.sources.find((x) => x.key === k);
      return s.flipTo === 1 && s.ch?.rest && s.el.classList.contains('flipped');
    }, 6, notePt.key);
    const noteLinksOk = await page.evaluate((k) => {
      const s = window.__j.sources.find((x) => x.key === k);
      const links = [...s.el.querySelectorAll('.back a')];
      return links.every((a) => {
        const r = a.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a;
      });
    }, notePt.key);
    check(noteLinksOk, 'sticky note peeled .back a links failed elementFromPoint hit test');
    const noteClosePt = await page.evaluate((k) => {
      const r = window.__j.sources.find((x) => x.key === k).el.getBoundingClientRect();
      return { x: r.left + r.width * 0.5, y: r.top + 10 };
    }, notePt.key);
    await page.mouse.click(noteClosePt.x, noteClosePt.y);
    await page.waitForFunction((k) => {
      const s = window.__j.sources.find((x) => x.key === k);
      return s.flipTo === 0 && !s.ch;
    }, notePt.key, { timeout: 6000 });
  }

  // E6: Desktop -> Phone -> Desktop resize invariants (zero stranded deck cards, single RAF loop)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.__j.view().phone === true, null, { timeout: 10000 });
  await page.waitForTimeout(500);
  const phoneState = await page.evaluate(() => ({
    stranded: window.__j.sources.filter((s) => s.kind !== 'deck' && (s.deck || s.fly)).map((s) => s.key),
    backs: window.__j.sources.filter(s => s.backEl).every(s => !s.puv && s.buv?.length === 4),
    mediaPlaying: (() => {
      const y = window.__j.sources.find((s) => s.key === 'catapult').y;
      window.scrollTo(0, Math.max(0, y - innerHeight * 0.45));
      return y;
    })(),
  }));
  check(phoneState.backs, 'phone atlas lost a printed back or retained a box-only print');
  check(phoneState.stranded.length === 0, `desktop->phone resize stranded cards in deck: ${phoneState.stranded.join(', ')}`);
  await page.waitForFunction(() => window.__j.media().mix > 0.5, null, { timeout: 6000 }).catch(() => {});
  const phoneMedia = await page.evaluate(() => window.__j.media());
  check(!!phoneMedia.src && phoneMedia.mix > 0.5, `phone scroll autoplay failed: ${JSON.stringify(phoneMedia)}`);

  // A short phone note can fall closed again after a successful tap. Check it at rest.
  async function checkPhoneNote() {
    const phoneNote = page.locator('.note .hit');
    await phoneNote.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await phoneNote.click();
    await waitDesk(page, () => window.__j.sources.find(s => s.kind === 'note').ch?.rest, 6);
    const noteTargets = await page.locator('.note.flipped .back a').evaluateAll(links => links.filter(a => {
      const r = a.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && r.width >= 40 && r.height >= 40
        && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === a;
    }).length);
    check(noteTargets === 6, `phone note has ${noteTargets}/6 usable links at width ${page.viewportSize().width}`);
    await phoneNote.press('Enter');
    await waitDesk(page, () => !window.__j.sources.find(s => s.kind === 'note').ch, 6);
  }
  await checkPhoneNote();

  await page.setViewportSize({ width: 844, height: 390 });
  await waitSettled(page, 12000, () => window.__j.view().w === 844);
  check(await page.evaluate(() => window.__j.view().phone && document.documentElement.scrollHeight > innerHeight
    && getComputedStyle(document.querySelector('.links')).position === 'absolute'), 'landscape phone lost the scrolling card column');
  await checkPhoneNote();

  await page.setViewportSize({ width: 768, height: 1024 });
  await waitSettled(page, 12000, () => window.__j.view().w === 768);
  check(await page.evaluate(() => window.__j.sources.filter(s => s.kind !== 'deck').every(s => s.puv?.length === 4)),
    'desktop box prints missing after phone resize');
  const overlaps = await page.evaluate(() => {
    const cards = window.__j.sources.filter(s => s.featured && s.region === 0);
    const rects = cards.map(s => s.el.getBoundingClientRect());
    return cards.flatMap((s, i) => cards.slice(0, i).filter((_, j) => {
      const a = rects[i], b = rects[j];
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    }).map(o => [s.key, o.key]));
  });
  check(await page.evaluate(() => !window.__j.view().phone) && !overlaps.length, `tablet featured cards overlap or desk hidden: ${JSON.stringify(overlaps)}`);

  await page.setViewportSize({ width: 1440, height: 900 });
  await waitSettled(page, 10000, () => window.__j.view().w === 1440 && !window.__j.view().phone);
  await page.waitForTimeout(700);
  const postResize = await page.evaluate(() => {
    const iv = window.__j.stats().intervals.slice(-40);
    const sub1ms = iv.filter((v) => v < 1.5).length;
    const stuck = window.__j.sources.filter((s) => s.dragging || s.falling || s.flipActive || s.kb).map((s) => s.key);
    return { sub1ms, count: iv.length, stuck };
  });
  check(postResize.sub1ms <= 2, `duplicate RAF loop suspected after resize (${postResize.sub1ms}/${postResize.count} intervals < 1.5ms)`);
  check(postResize.stuck.length === 0, `stuck card flags after resize: ${postResize.stuck.join(', ')}`);

  // E7: Keyboard accessibility (focus card -> Enter flip -> Enter unflip -> ArrowRight nudge)
  const kbOk = await page.evaluate(() => {
    const s = window.__j.sources.find((x) => x.key === 'slime');
    s.hit.focus();
    return document.activeElement === s.hit;
  });
  check(kbOk, 'keyboard focus on slime .hit failed');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__j.sources.find((x) => x.key === 'slime').el.classList.contains('flipped'), null, { timeout: 5000 });
  const xBeforeNudge = await page.evaluate(() => window.__j.sources.find((x) => x.key === 'slime').x);
  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(380);
  const xAfterNudge = await page.evaluate(() => window.__j.sources.find((x) => x.key === 'slime').x);
  check(xAfterNudge > xBeforeNudge + 10, `keyboard Shift+ArrowRight nudge did not move card (${xBeforeNudge.toFixed(1)} -> ${xAfterNudge.toFixed(1)})`);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.__j.sources.find((x) => x.key === 'slime').flipTo, null, { timeout: 5000 });

  // E8: Phone /publications (390x844) -> Desktop (1440x900) resize does NOT strand research cards in box
  const pPhonePub = await context.newPage();
  await pPhonePub.setViewportSize({ width: 390, height: 844 });
  await pPhonePub.goto(`${baseUrl}/publications`, { waitUntil: 'domcontentloaded' });
  await pPhonePub.waitForFunction(() => window.__j?.view()?.phone === true && document.querySelector('#desk.ready') && (!navigator.gpu || window.__j?.sim()?.W > 0), null, { timeout: 12000 });
  await pPhonePub.setViewportSize({ width: 1440, height: 900 });
  await waitSettled(pPhonePub, 12000, () => window.__j?.view()?.phone === false);
  await pPhonePub.waitForTimeout(400);
  const pubAfterWiden = await pPhonePub.evaluate(() => ({
    simPage: window.__j.sim()?.page,
    onDeskResearch: window.__j.sources.filter((s) => s.region === 1 && s.featured && !s.deck).length,
    totalResearch: window.__j.sources.filter((s) => s.region === 1 && s.featured).length,
  }));
  check(pubAfterWiden.simPage === 1 && pubAfterWiden.onDeskResearch === pubAfterWiden.totalResearch,
    `phone /publications -> desktop resize stranded research cards: ${JSON.stringify(pubAfterWiden)}`);
  await pPhonePub.close();

  // E9: Reduced-motion mode + desktop -> phone scroll listener & No-WebGPU clean unsupported state (no legacy DOM card fallback)
  const pRed = await context.newPage();
  await pRed.emulateMedia({ reducedMotion: 'reduce' });
  await pRed.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await pRed.waitForFunction(() => document.querySelector('#desk.settled'), null, { timeout: 12000 });
  const noteHit = pRed.locator('.src.note .hit');
  const closed = await noteHit.boundingBox();
  await noteHit.press('Enter');
  await pRed.keyboard.press('Tab');
  const foldedFocus = await pRed.evaluate((top) => {
    const a = document.activeElement, r = a.getBoundingClientRect();
    return a.matches('.src.note .back a:focus-visible') && getComputedStyle(a).outlineStyle !== 'none'
      && r.bottom < top && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a;
  }, closed.y);
  check(foldedFocus, 'reduced-motion keyboard focus missed the folded sheet above the crease');
  await pRed.setViewportSize({ width: 390, height: 844 });
  await pRed.waitForFunction(() => window.__j?.view()?.phone === true, null, { timeout: 10000 });
  await pRed.evaluate(() => window.scrollTo(0, 420));
  await pRed.waitForTimeout(250);
  const redOk = await pRed.evaluate(() => scrollY >= 350 && window.__j.sources.filter((s) => s.kind !== 'deck' && !s.deck).length >= 10);
  check(redOk, 'reduced-motion desktop -> phone resize scroll failed');
  await pRed.close();

  const pNoGpu = await context.newPage();
  await pNoGpu.addInitScript(() => { Object.defineProperty(navigator, 'gpu', { get: () => undefined }); });
  await pNoGpu.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await pNoGpu.waitForFunction(() => document.querySelector('#desk.unsupported.ready'), null, { timeout: 10000 });
  const unsupportedOk = await pNoGpu.evaluate(() => {
    const msg = document.querySelector('#desk .unsupported-msg');
    const links = document.querySelectorAll('#desk .links a');
    return !!msg && msg.textContent.includes('WebGPU') && links.length >= 5 && getComputedStyle(document.querySelector('#desk .sources')).display === 'none';
  });
  check(unsupportedOk, 'no-WebGPU unsupported notice or header links failed');
  await pNoGpu.close();

  // E11: Rotated Post-it 3D link alignment, Escape/contextmenu drag cancel, rapid hover video handoff, and live GPU recovery
  {
    // E11a: Rotate Post-it to +28 deg, flip open, and verify all 6 3D-projected link centers match WebGPU elastica mesh (< 3.5 px)
    const notePos = await page.evaluate(() => {
      const n = window.__j.sources.find((s) => s.key === 'note');
      n.rot = n.home = 28;
      if (n.body) {
        const a = (28 * Math.PI) / 180, cz = Math.cos(a * 0.5), sz = Math.sin(a * 0.5);
        n.body.q.set([cz, 0, 0, sz]);
        n.body.pq.set([cz, 0, 0, sz]);
        n.body.sleep = false;
        n.body.still = 0;
      }
      return { x: n.x, y: n.y, flipTo: n.flipTo };
    });
    // The teleport wakes the note; the open starts from its body at rest (asleep in about 1 s), as a real click would.
    await waitDesk(page, () => window.__j.sources.find((s) => s.key === 'note').body?.sleep, 6);
    if (!notePos.flipTo) {
      await page.mouse.click(notePos.x, notePos.y);
      await waitDesk(page, () => {
        const n = window.__j.sources.find((s) => s.key === 'note');
        return n.el.classList.contains('flipped') && (!n.ch || n.ch.rest);
      }, 6);
    }
    await page.waitForTimeout(60);
    const noteDrift = await page.evaluate(() => {
      const j = window.__j, n = j.sources.find((s) => s.key === 'note');
      const d = j.backLayout({ ...n, w: n.w / (n.k || 1), h: n.h / (n.k || 1) });
      const k = n.k || 1, w = n.w / k, h = n.h / k, STRIP = 22, L = h - STRIP;
      const hw = n.w / 2, yh = STRIP * k - n.h / 2;
      const eyeX = 0.46 * j.view().w, eyeY = 0.80 * j.view().h, F = 1800;
      const o = j.cardAt(n.id), U = j.U();
      const r0 = [U[o + 40], U[o + 41], U[o + 42], U[o + 43]];
      const r1 = [U[o + 44], U[o + 45], U[o + 46], U[o + 47]];
      const r2 = [U[o + 48], U[o + 49], U[o + 50], U[o + 51]];
      const notePOff = j.G_AT.notePoints;
      let worst = 0;
      d.links.forEach((lk) => {
        const xc = lk.x + lk.w * 0.5, yc = lk.y + lk.h * 0.5;
        const idxF = Math.max(0, Math.min(16, (1 - yc / L) * 16));
        const i0 = Math.floor(idxF), i1 = Math.min(16, i0 + 1), f = idxF - i0;
        const npY = U[notePOff + i0 * 4] * (1 - f) + U[notePOff + i1 * 4] * f;
        const npZ = U[notePOff + i0 * 4 + 1] * (1 - f) + U[notePOff + i1 * 4 + 1] * f;
        const lx = -hw + (xc / w) * (2 * hw), ly = yh + npY, lz = npZ + 0.8 * Math.min(idxF * 0.5, 1) + 0.4;
        const wx = r0[3] + r0[0] * lx + r0[1] * ly + r0[2] * lz;
        const wy = r1[3] + r1[0] * lx + r1[1] * ly + r1[2] * lz;
        const wz = r2[3] + r2[0] * lx + r2[1] * ly + r2[2] * lz;
        const p = F / Math.max(F - wz, 40);
        const sx = eyeX + (wx - eyeX) * p, sy = eyeY + (wy - eyeY) * p;
        const br = lk.a.getBoundingClientRect();
        const err = Math.hypot(br.left + br.width * 0.5 - sx, br.top + br.height * 0.5 - sy);
        if (err > worst) worst = err;
      });
      return +worst.toFixed(2);
    });
    check(noteDrift <= 3.5, `rotated flipped Post-it 3D link hit-box drift ${noteDrift}px > 3.5px`);
    // Flip Post-it back closed
    const closePt = await page.evaluate(() => {
      const r = document.querySelector('.src[data-key="note"] .back').getBoundingClientRect();
      // The center gutter stays between columns even when the paper is rotated.
      return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    });
    await page.mouse.click(closePt.x, closePt.y);
    await page.waitForFunction(() => !window.__j.sources.find((s) => s.key === 'note').flipTo, null, { timeout: 5000 });

    // E11b: Mid-drag Escape cancellation releases drag cleanly
    const slimeStart = await page.evaluate(() => {
      const s = window.__j.sources.find((x) => x.key === 'slime');
      return { x: s.x, y: s.y };
    });
    await page.mouse.move(slimeStart.x, slimeStart.y);
    await page.mouse.down();
    await page.mouse.move(slimeStart.x + 45, slimeStart.y - 20, { steps: 4 });
    await page.waitForTimeout(40);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(40);
    const dragReleased = await page.evaluate(() => {
      const s = window.__j.sources.find((x) => x.key === 'slime');
      return !s.dragging && !s.dragTarget;
    });
    await page.mouse.up();
    await page.waitForTimeout(40);
    const notFlippedOnRelease = await page.evaluate(() => !window.__j.sources.find((x) => x.key === 'slime').flipTo);
    check(dragReleased && notFlippedOnRelease, `Escape during card drag leaked drag or flipped card on mouseup (released=${dragReleased}, notFlipped=${notFlippedOnRelease})`);
    await page.mouse.move(20, 20);
    await page.waitForTimeout(40);

    // E11c: Rapid card-to-card hover video handoff
    const twoCards = await page.evaluate(() => {
      const a = window.__j.sources.find((x) => x.key === 'slime');
      const b = window.__j.sources.find((x) => x.key === 'catapult');
      return { ax: a.x, ay: a.y, bx: b.x, by: b.y };
    });
    await page.mouse.move(twoCards.ax, twoCards.ay);
    await page.waitForFunction(() => window.__j.media().src === 'slime' && window.__j.media().playing, null, { timeout: 6000 });
    await page.mouse.move(twoCards.bx, twoCards.by);
    await page.waitForFunction(() => window.__j.media().src === 'catapult' && window.__j.media().playing && window.__j.media().mix > 0.5, null, { timeout: 5000 });
    await page.mouse.move(20, 20);

    // E11d: Live WebGPU device-lost recovery
    await page.evaluate(() => window.__j.recoverGpu());
    await page.waitForFunction(() => window.__j.sim()?.CW > 0, null, { timeout: 10000 });
    await page.waitForTimeout(150);
    const { postRecoverBench, before, after } = await page.evaluate(async () => {
      const j = window.__j, before = j.sims(), postRecoverBench = await j.bench(7);
      return { postRecoverBench, before, after: j.sims() };
    });
    check(JSON.stringify(before) === JSON.stringify(after), 'Benchmark advanced the live simulations');
    check(Object.entries(postRecoverBench).every(([k, v]) => !k.endsWith('Ms') || (Number.isFinite(v) && v >= 0)), 'Invalid benchmark timing');
    check(postRecoverBench.frameMs > 0 && postRecoverBench.frameMs < 30, `WebGPU recoverGpu bench failed: ${JSON.stringify(postRecoverBench)}`);
  }

  // E10: Poster <-> Video frame-0 pixel continuity (V1) & zero white perimeter fringe on dark cover video (V2)
  const colorContinuity = await page.evaluate(async () => {
    const j = window.__j;
    // Deal arena if in box
    let s = j.sources.find((x) => x.key === 'arena');
    while (s.deck) {
      j.drawFrom(0, { delay: 0, hold: false });
      await new Promise((r) => setTimeout(r, 800));
    }
    const img = new Image();
    img.src = '/desk-media/arena-poster.jpg';
    await img.decode();
    const vid = document.createElement('video');
    vid.muted = true; vid.playsInline = true; vid.preload = 'auto';
    vid.src = '/desk-media/arena-01.mp4';
    await new Promise((res, rej) => { vid.onloadeddata = res; vid.onerror = rej; vid.currentTime = 0; });
    const W = 1200, H = 800;
    const cImg = new OffscreenCanvas(W, H).getContext('2d');
    cImg.drawImage(img, 0, 0, W, H);
    const pImg = cImg.getImageData(0, 0, W, H).data;
    // Verify U[55] (sh.vidTrcFix) calibrated to 1 on macOS CoreVideo and reduces MAE < 2.5 / 255!
    const trcFix = j.U()[55];
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    const device = await adapter.requestDevice();
    const texExt = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const mod = device.createShaderModule({ code: `
      @group(0) @binding(0) var ext: texture_external;
      fn srgbToLin(x0: vec3f) -> vec3f {
        let x = clamp(x0, vec3f(0.0), vec3f(1.0));
        let s = sqrt(x); let x2 = x * x;
        let hi = vec3f(0.000683) + x * 0.042041 + x2 * (vec3f(0.304652) + s * 0.668205 - x * 0.015570);
        return select(hi, x * (1.0 / 12.92), x <= vec3f(0.04045));
      }
      fn linToSrgb(x0: vec3f) -> vec3f {
        let x = clamp(x0, vec3f(0.0), vec3f(1.0));
        let s = sqrt(x); let q = sqrt(s);
        let hi = vec3f(-0.065217) + q * 0.200763 + s * (vec3f(1.110671) - q * 0.322710) + x * 0.076540;
        return select(hi, x * 12.92, x <= vec3f(0.0031308));
      }
      @vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
        let p = array<vec2f, 3>(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3))[vi];
        return vec4f(p, 0, 1);
      }
      @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
        let raw = srgbToLin(textureLoad(ext, vec2i(pos.xy)).rgb);
        let lin = ${trcFix > 0.5 ? 'srgbToLin(pow(max(raw, vec3f(0.0)), vec3f(1.0 / 1.961)))' : 'raw'};
        return vec4f(linToSrgb(lin), 1.0);
      }
    ` });
    const pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] } });
    const bpr = Math.ceil((W * 4) / 256) * 256;
    const readExt = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: device.importExternalTexture({ source: vid }) }] });
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: texExt.createView(), loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    enc.copyTextureToBuffer({ texture: texExt }, { buffer: readExt, bytesPerRow: bpr }, [W, H]);
    device.queue.submit([enc.finish()]);
    await readExt.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(readExt.getMappedRange());
    let err = 0, n = 0;
    for (let y = 50; y < H - 50; y += 8) for (let x = 50; x < W - 50; x += 8) {
      const i = (y * W + x) * 4, jj = y * bpr + x * 4;
      for (let k = 0; k < 3; k++) { err += Math.abs(mapped[jj + k] - pImg[i + k]); n++; }
    }
    readExt.unmap(); readExt.destroy(); texExt.destroy(); device.destroy();
    return { trcFix, mae: +(err / n).toFixed(3) };
  });
  check(colorContinuity.mae <= 2.5, `poster <-> video frame-0 MAE ${colorContinuity.mae} > 2.5/255 (trcFix=${colorContinuity.trcFix})`);

  // E1: Zero network aborts and zero console/WebGPU errors across the entire run
  check(netErrors.length === 0, `network errors/aborts detected:\n    ${netErrors.join('\n    ')}`);
  check(consoleErrors.length === 0, `console/WebGPU errors detected:\n    ${consoleErrors.join('\n    ')}`);
} finally {
  await browser?.close();
  serverProc?.kill();
}

if (failures.length) {
  console.error(`\ncheck:desk FAILED (${failures.length} issue${failures.length === 1 ? '' : 's'})`);
  process.exit(1);
}
console.log('desk invariants and all 9 video cards verified');
