import { mediaUrl } from 'virtual:desk-media';
import { currentDesk } from './state.ts';
import { STEP, PAGE_NAMES, smooth, clamp, lerp, dbg } from './tunables.ts';
import { FORCE_BYTES, type Sim, type Gpu } from './gpu.ts';
import { rayPlane } from './camera.ts';
import { createChips, NCH, FEED, CHIP } from './chips.ts';
import { NS } from './note.ts';
import { NS_PAGE } from './uniforms.ts';

export function mountFrame() {
const desk = currentDesk();
const { T, throwWorld, outside, U, G_AT, CHIP_OFF, CHIP_VEC4, turn, sources, clock, reduced, drawStill, addEventListener,
  flights, deskX, deskY, Q, eyeOf, simRes, writeUniforms,
  createSim, WARM_STEPS, stepDecks, stepFlights, syncInert, syncHover, stepCards, stepTurn, stepThrows,
  stepDoor, stepMedia, cursor, clipLinks, linksEl, placeDom, body, layout, createShared, buildAtlas,
  regionFromUrl, clipLists, regionLabel, initGpu, door, restD, pileUp,
  playlistFor, idle, preloadClips } = desk;

// ---------- chips ----------
const chips = createChips(T, () => throwWorld().world);
const FOOD = 1;
const LIVE = 8, HURRY = 6;
const pageX0 = (region = desk.page) => (desk.view.phone ? 0 : region * desk.view.w);
const chipWait: [number, number, number][] = [];

const prevChipPos = new WeakMap<Sim, Map<number, [number, number]>>();
function chipUniforms(s: Sim, stepping = false) {
  U.fill(0, CHIP_OFF, CHIP_OFF + CHIP_VEC4 * 4);
  const [eyeX, eyeY] = eyeOf();
  if (s === desk.sim) {
    desk.gpu!.chipR.prepare(chips, { phone: desk.view.phone, page: desk.page, turnFrom: turn.on ? turn.from : -1, cssW: desk.view.w, cssH: desk.shared!.cssH, eyeX, eyeY, T });
  }
  if (!chips.bodies.length) return;
  let pMap = prevChipPos.get(s);
  if (!pMap) { pMap = new Map(); prevChipPos.set(s, pMap); }
  const bs = chips.bodies.filter((b) => b.m > 0 && b.box && (desk.view.phone || b.chip.region === s.page)).slice(0, NCH);
  const seen = new Set<number>();
  U.set([bs.length, 0, 0, 0], CHIP_OFF);
  bs.forEach((b, i) => {
    seen.add(b.id);
    const [zLo] = chips.zspan(b), cx = (b.x[0] - s.origin) * s.dpr, cy = b.x[1] * s.dpr;
    const prev = pMap!.get(b.id);
    const dx = prev ? cx - prev[0] : 0, dy = prev ? cy - prev[1] : 0;
    if (stepping || !prev) pMap!.set(b.id, [cx, cy]);
    U.set([cx, cy, b.foot * 2 * s.dpr, zLo + 0.25], CHIP_OFF + 4 + i * 4);
    U.set([dx, dy, (b.foot + 2 * b.cell) * s.dpr, b.landed ? FOOD : 0], CHIP_OFF + 4 + (NCH + i) * 4);
  });
  if (stepping) for (const id of pMap.keys()) if (!seen.has(id)) pMap.delete(id);
}

function stepChips(dt: number) {
  while (chipWait.length && chips.bodies.length < NCH) { const [x, y, p] = chipWait.shift()!; if (p === desk.page) dropChip(x, y); }
  if (!chips.bodies.length) return;
  if (!turn.on && !desk.view.phone) {
    const moved = new Set<(typeof chips.bodies)[number]['chip']>();
    for (const b of chips.bodies) if (b.chip.region !== desk.page) {
      const dx = (desk.page - b.chip.region) * desk.view.w;
      b.p.x[0] += dx; b.p.px[0] += dx; moved.add(b.chip);
      if (!T.leftover) b.crumb.fill(1);
    }
    for (const c of moved) c.region = desk.page;
  }
  for (const b of [...chips.bodies]) {
    const bx0 = pageX0(b.chip.region);
    if (outside(b.x[0] - bx0 - b.p.bound, b.x[1] - b.p.bound, b.x[0] - bx0 + b.p.bound, b.x[1] + b.p.bound)) chips.remove(b);
  }
  chips.step(dt, (b) => desk.view.phone || b.chip.region === desk.page || (turn.on && !turn.committed && b.chip.region === turn.from));
  if (chips.bodies.some((b) => !b.sleep || b.dirty)) desk.redraw = true;
}

function dropChip(x: number, y: number) {
  const live = [...new Set(chips.bodies.map((b) => b.chip))].sort((a, b) => a.born - b.born), calm = live.filter((c) => c.hurry === 1);
  if (calm.length >= LIVE) calm[0].hurry = HURRY;
  if (chips.bodies.length >= NCH) {
    const c = live.find((c) => !c.crumbles), its = chips.bodies.filter((b) => b.chip === c);
    if (reduced) its.forEach((b) => chips.remove(b));
    else {
      if (c) c.crumbles = true;
      for (const b of its) b.crumb.fill(1);
      if (chipWait.length >= NCH) chipWait.shift();
      chipWait.push([x, y, desk.page]);
      return null;
    }
  }
  const R = T.chipSize * desk.view.k, x0 = pageX0(), z0 = CHIP.drop * (R / 31) + R * 0.45;
  const [wx, wy] = reduced ? [x, y] : desk.unproj(desk.page, x - x0, desk.view.phone ? y - scrollY : y, z0);
  const b = chips.drop(wx, wy, R, (Math.random() * 2 ** 31) >>> 0, { region: desk.page, born: clock.t, still: reduced });
  desk.redraw = true;
  if (reduced) drawStill();
  return b;
}

function chipHit(clientX: number, clientY: number, minZ = -1) {
  if (!desk.gpu || turn.on) return null;
  if (!desk.view.phone) {
    const pick = desk.pick3D(clientX, clientY);
    return pick?.kind === 'chip' && pick.wz >= minZ ? { b: pick.chip, lx: pick.lx, ly: pick.ly, wz: pick.wz } : null;
  }
  const [eyeX, eyeY] = eyeOf(), x0 = pageX0(), py = clientY + scrollY;
  let best: { b: (typeof chips.bodies)[number]; lx: number; ly: number; wz: number } | null = null;
  for (const b of chips.bodies) {
    if (b.frozen || b.m <= 0) continue;
    const R = b.R, hit = rayPlane(x0 + eyeX, eyeY, x0 + clientX, py, b.x[0], b.x[1], b.x[2], R[2], R[5], R[8]);
    if (!hit || hit[2] < minZ) continue;
    const [wx, wy, wz] = hit;
    const dx = wx - b.x[0], dy = wy - b.x[1], dz = wz - b.x[2];
    const lx = R[0] * dx + R[3] * dy + R[6] * dz + b.c[0], ly = R[1] * dx + R[4] * dy + R[7] * dz + b.c[1];
    if (b.hitLocal(lx, ly) && (!best || wz > best.wz)) best = { b, lx, ly, wz };
  }
  return best;
}

// Phone-only bare-paper tap & chip rock (desktop WebGPU routes through unified pick3D in cards.ts).
addEventListener('pointerdown', (e) => {
  if (!desk.view.phone || !desk.gpu || reduced || e.button !== 0 || turn.on || flights.on) return;
  if ((e.target as Partial<Element>).closest?.('.src, .door, a, button, input, select, label, textarea, .adm, .links')) return;
  const hit = chipHit(e.clientX, e.clientY);
  if (!hit || !desk.gesture.begin(e, { end: () => true })) return; // the tap rocks the chip: its click drops no new one
  const { b, lx, ly } = hit, gx = lx - b.c[0], gy = ly - b.c[1];
  if (!b.frozen) {
    b.v[2] += 28; b.w[0] += gy * 0.45; b.w[1] -= gx * 0.45;
    throwWorld().world.wake(b.p);
  }
  desk.redraw = true;
});
addEventListener('click', (e) => {
  if (!desk.view.phone) return;
  if (!desk.gpu || !desk.sim || turn.on || flights.on || e.button !== 0) return;
  if ((e.target as Partial<Element>).closest?.('.src, .door, a, button, input, select, label, textarea, .adm, .links')) return;
  dropChip(deskX(e), deskY(e));
});
const activeAgents = (sm: Sim) => Math.min(sm.n, Math.max(Math.min(2000, sm.n), Math.round(sm.n * Q.shown)));

// ---------- frame ----------

type ForceMeta = { page: number; chips: { id: number; cx: number; cy: number; h: number }[] } | null;
const forceMeta: [ForceMeta, ForceMeta] = [null, null];

function encodeStep(enc: GPUCommandEncoder, only = 'gead', ts: Gpu['ts'] = null, sm: Sim = desk.sim!, count = activeAgents(sm), wantForce = false) {
  const s = sm, p = s.parity, g = desk.gpu!;
  const pass = enc.beginComputePass(ts ? { timestampWrites: { querySet: g.ts!.set, beginningOfPassWriteIndex: 0 } } : undefined);
  const runGap = only === 'g' || (only.includes('g') && (s.gapDirty ?? 3) > 0);
  if (runGap) { pass.setPipeline(g.gapPipe); pass.setBindGroup(0, s.gapBG[p]); pass.dispatchWorkgroups(Math.ceil(s.W / 16), Math.ceil(s.H / 16)); }
  if (only.includes('e')) { pass.setPipeline(g.ePipe); pass.setBindGroup(0, s.eBG[p]); pass.dispatchWorkgroups(Math.ceil(s.EW / 8), Math.ceil(s.EH / 8)); }
  if (only.includes('a')) { pass.setPipeline(g.agentPipe); pass.setBindGroup(0, s.agentBG[p]); pass.dispatchWorkgroups(Math.ceil(count / 128)); }
  if (only.includes('d')) {
    pass.setPipeline(g.diffusePipe); pass.setBindGroup(0, s.diffuseBG[p]); pass.dispatchWorkgroups(Math.ceil(s.W / 16), Math.ceil(s.H / 16));
    if ((s.gapDirty ?? 0) > 0) s.gapDirty!--;
  }
  const readForce = wantForce && only.includes('d') && (s === desk.sim || (turn.on && !turn.committed && s.page === turn.from)) && chips.bodies.length > 0 && desk.shared;
  let fSlot = -1;
  let liveChips: (typeof chips.bodies) | null = null;
  if (readForce) {
    liveChips = chips.bodies.filter((b) => b.m > 0 && b.box && (desk.view.phone || b.chip.region === s.page)).slice(0, NCH);
    if (liveChips.length > 0) {
      fSlot = desk.shared!.forceBusy[0] ? (desk.shared!.forceBusy[1] ? -1 : 1) : 0;
      if (fSlot >= 0) { pass.setPipeline(g.forcePipe); pass.setBindGroup(0, s.forceBG[p]); pass.dispatchWorkgroups(liveChips.length); }
    }
  }
  pass.end();
  if (fSlot >= 0 && liveChips) {
    const sh = desk.shared!, rb = sh.forceRead[fSlot];
    sh.forceBusy[fSlot] = true;
    forceMeta[fSlot] = { page: s.page, chips: liveChips.map((b) => ({ id: b.id, cx: b.x[0], cy: b.x[1], h: b.foot + 2 * b.cell })) };
    enc.copyBufferToBuffer(sh.forceOut, 0, rb, 0, FORCE_BYTES);
  }
  if (only.includes('d')) { s.parity = 1 - p; s.t += STEP; }
  return fSlot;
}

// One unified depth24plus 3D scene pass: deforming 3D page sheets + 3D cards + 3D card box/lid + 3D sticky note + 3D potato chips.
function pageBGOf(g: Gpu, sh: NonNullable<typeof desk.shared>, sm: Sim) {
  if (!sm.pageBG || sm.bgAtlas !== sh.atlas) {
    const mv = sm.mask.createView(), av = sh.atlas!.createView(), pv = sh.paperView;
    sm.pageBG = [0, 1].map((p) => g.device.createBindGroup({
      layout: g.pageBGL,
      entries: [
        { binding: 0, resource: { buffer: g.uniform } }, { binding: 1, resource: sm.trail[p].createView() },
        { binding: 2, resource: mv }, { binding: 3, resource: av }, { binding: 4, resource: g.sampler },
        { binding: 5, resource: pv }, { binding: 6, resource: sm.gap[p].createView() },
      ],
    }));
    sm.bgAtlas = sh.atlas;
  }
  return sm.pageBG[sm.parity];
}

const postBuf = new Float32Array(56);
let dayClock = 0, dayOverride = -1, focusX = -1, focusY = -1, focusBoost = 0, pageMix = -1;
const sstep = (a: number, b: number, x: number) => smooth(clamp((x - a) / (b - a)));
const setDayPhase = (p: number) => { dayOverride = p; desk.redraw = true; };
function dayPhase() {
  if (dayOverride >= 0) return dayOverride % 1;
  if (!T.dayCycle) return -1;
  if (T.dayCycle === 2 || reduced) return 0.945;
  if (T.dayCycle === 3) return 0.50;
  return ((0.96 + dayClock / Math.max(10, T.dayLength)) % 1 + 1) % 1;
}
function fillPostUniforms(sh: NonNullable<typeof desk.shared>, ph: number) {
  const viewH = Math.max(1, desk.view.h * sh.dev), scY = (desk.view.phone ? scrollY : 0) * sh.dev;
  const targetPage = desk.view.phone ? 0 : desk.page;
  if (pageMix < 0) pageMix = targetPage;
  if (focusX < 0) { focusX = sh.CW * lerp(0.36, 0.48, pageMix); focusY = viewH * lerp(0.38, 0.46, pageMix); }
  const bootFade = reduced || dayOverride >= 0 || !introOn() ? 1 : smooth(clamp(dayClock / 0.95));
  const aspect = sh.CW / viewH;

  // Precompute all spatially-constant celestial, Rayleigh, twilight, and spotlight vectors ONCE on CPU instead of 5M times/frame on GPU!
  const ang = ph * Math.PI * 2, sinP = Math.sin(ang), cosP = Math.cos(ang);
  const azX = sinP * 0.50, rawElev = 0.60 * cosP + 0.08;
  // Extend western/eastern horizon afterglow smoothly through civil twilight in place (never swinging azimuth!)
  const sunDisk = sstep(-0.035, 0.09, rawElev);
  const afterglow = sstep(-0.125, -0.02, rawElev) * (1 - sstep(-0.01, 0.12, rawElev));
  const sunTotal = clamp(sunDisk + afterglow * 0.55, 0, 1);

  let sx = 0, sy = -1, sz = 0, sActive = 0, sdx = 0, sdy = -1, slopeZ = 1, maxReach = 60;
  let sr = 0, sg = 0, sb = 0, mieStr = 0;
  if (sunTotal > 0.001) {
    sActive = 1;
    const uz = Math.max(rawElev + 0.055, 0.065), sLen = Math.hypot(azX, -0.58, uz);
    sx = azX / sLen; sy = -0.58 / sLen; sz = uz / sLen;
    const xyLen = Math.max(Math.hypot(azX, -0.58), 1e-3);
    sdx = azX / xyLen; sdy = -0.58 / xyLen;
    slopeZ = uz / xyLen;
    maxReach = clamp(52 / Math.max(slopeZ, 0.22), 55, 195);
    const airMass = 1 / Math.max(rawElev + 0.095, 0.068) - 1.3;
    // Calibrated photographic auto-exposure: sunlit desk sits near ~1.04 neutral white (zero portrait/card blowout!) while dappled shade sits at ~0.78
    const sunGain = lerp(0.54, 0.31, sstep(0.02, 0.42, rawElev));
    const diskR = sunGain * Math.exp(-airMass * 0.048) * sunDisk;
    const diskG = (sunGain * 0.89) * Math.exp(-airMass * 0.175) * sunDisk;
    const diskB = (sunGain * 0.72) * Math.exp(-airMass * 0.400) * sunDisk;
    sr = diskR + afterglow * 0.22;
    sg = diskG + afterglow * 0.13;
    sb = diskB + afterglow * 0.20;
    // Subtle horizon glow strictly during low golden-hour sun (zero midday milky veil over photos!)
    mieStr = 0.045 * (1 - sstep(0.0, 0.20, rawElev)) * sunDisk + afterglow * 0.035;
  }

  // Strictly monotonic twilight dimming curve with luminous blue-hour floor (no muddy gray dead-zone)
  const daySkyT = Math.pow(sstep(-0.155, 0.18, rawElev), 1.18);
  const blueHour = sstep(-0.165, -0.01, rawElev) * (1 - sstep(-0.01, 0.20, rawElev));
  const skyR = lerp(0.052, 0.76, daySkyT) * (1 - 0.14 * blueHour) + 0.038 * blueHour;
  const skyG = lerp(0.066, 0.79, daySkyT) * (1 - 0.06 * blueHour) + 0.052 * blueHour;
  const skyB = lerp(0.112, 0.85, daySkyT) + 0.105 * blueHour;

  // Moonlight fades in gently at its own calm evening angle AFTER western sunset bars fade (zero windshield-wiper swing!)
  const moonElev = -0.52 * cosP + 0.04;
  const moonUp = sstep(0.04, 0.24, moonElev) * (1 - sstep(-0.10, 0.01, rawElev));
  const mAz = -sinP * 0.30, mUz = Math.max(moonElev, 0.22), mLen = Math.hypot(mAz, -0.58, mUz);
  const winActive = moonUp;

  // Broad window-sky grazing sheen (rose-gold sunset -> luminous sapphire blue hour -> silver-blue night sheen)
  const horizonGlow = sstep(-0.10, 0.02, rawElev) * (1 - sstep(0.06, 0.36, rawElev));
  const duskGlow = sstep(-0.17, -0.06, rawElev) * (1 - sstep(-0.01, 0.14, rawElev));
  const nightSheen = 1 - sstep(-0.14, 0.02, rawElev);
  const shAz = sinP * 0.34 * sstep(-0.14, 0.04, rawElev);
  const wLen = Math.hypot(shAz, -0.62, 0.36);
  const wxRaw = shAz, wzRaw = 0.36;
  const twiR = horizonGlow * 0.38 + duskGlow * 0.16 + nightSheen * 0.085;
  const twiG = horizonGlow * 0.23 + duskGlow * 0.24 + nightSheen * 0.125;
  const twiB = horizonGlow * 0.20 + duskGlow * 0.46 + nightSheen * 0.220;
  const sheenGain = clamp(0.32 + 0.60 * Math.max(horizonGlow, Math.max(duskGlow, nightSheen * 0.85)), 0.32, 0.92);

  // Elevation-coupled tungsten architect lamp: crossfades smoothly with twilight at BOTH dusk and dawn (zero dark dead-zone or sudden pop!)
  // Mounted off the top-left corner of the desk so flat resting cards/charts never suffer direct overhead bulb washout!
  const lampSwitch = 1 - sstep(-0.135, -0.005, rawElev);
  const baseMountX = desk.view.phone ? -sh.CW * 0.28 : -sh.CW * 0.16;
  const baseMountY = desk.view.phone ? -viewH * 0.32 : -viewH * 0.26;
  const kMount = 0.03 + 0.05 * focusBoost;
  const focusScrollY = desk.view.phone ? clamp(focusY + Math.sin(scrollY * 0.004) * viewH * 0.18, 0, viewH) : focusY;
  const lampScreenX = lerp(baseMountX, focusX, kMount), lampScreenY = lerp(baseMountY, focusScrollY, kMount);
  const lampCssX = lampScreenX / sh.dev, lampCssY = lampScreenY / sh.dev, lampZ = desk.view.phone ? 560 : 500;

  const defAimX = sh.CW * lerp(0.38, 0.48, pageMix), defAimY = viewH * lerp(0.42, 0.46, pageMix);
  const kAim = 0.42 + 0.22 * focusBoost;
  const aimDx = lerp(defAimX, focusX, kAim) / sh.dev - lampCssX;
  const aimDy = lerp(defAimY, focusScrollY, kAim) / sh.dev - lampCssY;
  const aimDz = -lampZ, aimLen = Math.max(Math.hypot(aimDx, aimDy, aimDz), 1e-3);

  const fil = smooth(clamp(lampSwitch / 0.85));
  const lGain = lampSwitch;
  const lr = lerp(1.32, 1.16, fil) * lGain, lg = lerp(0.58, 0.88, fil) * lGain, lb = lerp(0.20, 0.56, fil) * lGain;

  postBuf[0] = sh.CW; postBuf[1] = sh.CH; postBuf[2] = viewH; postBuf[3] = scY;
  postBuf[4] = sh.dev; postBuf[5] = sh.LW; postBuf[6] = sh.LH; postBuf[7] = bootFade;
  postBuf[8] = sx; postBuf[9] = sy; postBuf[10] = sz; postBuf[11] = sActive;
  postBuf[12] = sdx; postBuf[13] = sdy; postBuf[14] = slopeZ; postBuf[15] = maxReach;
  postBuf[16] = sr; postBuf[17] = sg; postBuf[18] = sb; postBuf[19] = 1 - daySkyT;
  postBuf[20] = skyR; postBuf[21] = skyG; postBuf[22] = skyB; postBuf[23] = aspect;
  postBuf[24] = mAz / mLen; postBuf[25] = -0.58 / mLen; postBuf[26] = mUz / mLen; postBuf[27] = winActive > 0.005 ? winActive : 0;
  postBuf[28] = Math.sin(ang * 2) * 0.036 + Math.cos(ang * 3) * 0.015;
  postBuf[29] = Math.cos(ang * 2) * 0.022;
  postBuf[30] = 0.5 + sinP * 0.40;
  postBuf[31] = -0.10 - Math.max(rawElev, 0) * 0.16;
  postBuf[32] = lampCssX; postBuf[33] = lampCssY; postBuf[34] = lampZ; postBuf[35] = lampSwitch > 0.002 ? lampSwitch : 0;
  postBuf[36] = aimDx / aimLen; postBuf[37] = aimDy / aimLen; postBuf[38] = aimDz / aimLen; postBuf[39] = focusBoost;
  postBuf[40] = lr; postBuf[41] = lg; postBuf[42] = lb; postBuf[43] = mieStr;
  postBuf[44] = focusX; postBuf[45] = focusScrollY; postBuf[46] = lampScreenX; postBuf[47] = lampScreenY + scY;
  postBuf[48] = wxRaw / wLen; postBuf[49] = -0.62 / wLen; postBuf[50] = wzRaw / wLen; postBuf[51] = clamp(horizonGlow + duskGlow + nightSheen * 0.85, 0, 1);
  postBuf[52] = twiR; postBuf[53] = twiG; postBuf[54] = twiB; postBuf[55] = sheenGain;
}
let lastLinksColor = '', lastNight = false;
function syncLinksTone(ph: number) {
  let dark = 0;
  if (ph >= 0) {
    const rawElev = 0.60 * Math.cos(ph * Math.PI * 2) + 0.08;
    dark = 1 - smooth((rawElev + 0.13) / 0.29);
    if (desk.view.phone) {
      const lampOn = 1 - smooth((rawElev + 0.135) / 0.13);
      dark *= 1 - lampOn * 0.92;
    }
  }
  const night = dark > 0.45;
  if (night !== lastNight) { lastNight = night; body.classList.toggle('night', night); }
  const nextCol = dark < 0.02 ? '' : `rgb(${Math.round(lerp(61, 226, dark))}, ${Math.round(lerp(60, 230, dark))}, ${Math.round(lerp(56, 242, dark))})`;
  if (nextCol !== lastLinksColor) { lastLinksColor = nextCol; linksEl.style.color = nextCol; }
}

function calibrateVideoTrc(g: Gpu, sh: NonNullable<typeof desk.shared>, va: HTMLVideoElement) {
  sh.vidTrcCalibrated = true;
  try {
    const sw = va.videoWidth, sh0 = va.videoHeight;
    if (sw < 16 || sh0 < 16) return;
    const W = 16, H = 16, ox = Math.floor(sw * 0.45), oy = Math.floor(sh0 * 0.45);
    const c2d = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
    c2d.drawImage(va, ox, oy, W, H, 0, 0, W, H);
    const p2d = c2d.getImageData(0, 0, W, H).data;
    const tex = g.device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: 0x02 | 0x01 | 0x10 });
    g.device.queue.copyExternalImageToTexture({ source: va, origin: [ox, oy] }, { texture: tex }, [W, H]);
    const bpr = 256, buf = g.device.createBuffer({ size: bpr * H, usage: 0x01 | 0x08 });
    const enc = g.device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [W, H]);
    g.device.queue.submit([enc.finish()]);
    const srgbToLin1 = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    buf.mapAsync(1).then(() => {
      const m = new Uint8Array(buf.getMappedRange());
      let errRaw = 0, errFix = 0, n = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, j = y * bpr + x * 4;
        for (let k = 0; k < 3; k++) {
          const ref = p2d[i + k], ext = m[j + k];
          if (ref < 24 || ref > 224) continue;
          errRaw += Math.abs(ext - ref);
          const vFix = Math.max(0, srgbToLin1(ext / 255)) ** (1 / 1.961) * 255;
          errFix += Math.abs(vFix - ref);
          n++;
        }
      }
      buf.unmap(); buf.destroy(); tex.destroy();
      if (n < 12) { sh.vidTrcCalibrated = false; return; }
      sh.vidTrcFix = errFix + n * 1.5 < errRaw ? 1 : 0;
      desk.redraw = true;
    }).catch(() => { try { buf.destroy(); tex.destroy(); } catch { /* ignore */ } });
  } catch { /* fallback 0 */ }
}

const vidEntries: GPUBindGroupEntry[] = [
  { binding: 0, resource: null as unknown as GPUBindingResource },
  { binding: 1, resource: null as unknown as GPUBindingResource },
  { binding: 2, resource: null as unknown as GPUBindingResource },
  { binding: 3, resource: null as unknown as GPUBindingResource },
  { binding: 4, resource: null as unknown as GPUBindingResource },
  { binding: 5, resource: null as unknown as GPUBindingResource },
  { binding: 6, resource: null as unknown as GPUBindingResource },
];

function encodeRender(enc: GPUCommandEncoder, target: GPUTextureView, ts: Gpu['ts'] = null, s: Sim = desk.sim!) {
  const g = desk.gpu!, sh = desk.shared!, ph = dayPhase(), usePost = ph >= 0 && !desk.probing;
  syncLinksTone(ph);
  if (!sh.objBG || sh.bgAtlas !== sh.atlas) {
    sh.objEntries = [
      { binding: 0, resource: { buffer: g.uniform } }, { binding: 1, resource: sh.atlas!.createView() },
      { binding: 2, resource: g.sampler }, { binding: 3, resource: sh.paperView },
      { binding: 4, resource: g.wrapSampler },
    ];
    for (let i = 0; i < 5; i++) vidEntries[i].resource = sh.objEntries[i].resource;
    sh.objBG = g.device.createBindGroup({ layout: g.objBGL, entries: sh.objEntries });
    sh.bgAtlas = sh.atlas;
  }
  let objOp = g.objOpaquePipe, objFr = g.objFringePipe, objBG = sh.objBG;
  if (desk.videoSrc && desk.videoMix > 0) {
    const pl = desk.videoSrc.player!, va = pl.a;
    if (va.readyState >= 2 && va.videoWidth > 0 && !va.error) {
      if (!sh.vidTrcCalibrated) calibrateVideoTrc(g, sh, va);
      try {
        const ext = g.device.importExternalTexture({ source: va });
        const extB = pl.fading && pl.b.readyState >= 2 && pl.b.videoWidth > 0 && !pl.b.error ? g.device.importExternalTexture({ source: pl.b }) : ext;
        vidEntries[5].resource = ext; vidEntries[6].resource = extB;
        objBG = g.device.createBindGroup({ layout: g.vidBGL, entries: vidEntries });
        objOp = g.vidOpaquePipe; objFr = g.vidFringePipe;
      } catch { /* video frame not ready yet: draw poster */ }
    }
  }

  const nCards = Math.round(U[G_AT.drawLen]), nBoxQuads = Math.round(U[G_AT.boxQuads]), hasNote = U[G_AT.note] >= 0;
  const pageVerts = (NS_PAGE - 1) * 6, noteVerts = (NS + 1) * 6;
  const curPageBG = pageBGOf(g, sh, s), outPageBG = turn.on ? pageBGOf(g, sh, desk.sims[turn.from]) : null;
  const sceneView = usePost ? sh.sceneSrgbView : target;
  const pass = enc.beginRenderPass({
    colorAttachments: [
      { view: sceneView, loadOp: 'clear', storeOp: 'store', clearValue: [0.95, 0.94, 0.91, 1 / 255] },
      { view: sh.matView, loadOp: 'clear', storeOp: usePost ? 'store' : 'discard', clearValue: [0.5, 0.5, 0, 0] },
    ],
    depthStencilAttachment: { view: sh.depthView, depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: usePost ? 'store' : 'discard' },
    ...(!usePost && ts ? { timestampWrites: { querySet: g.ts!.set, endOfPassWriteIndex: 1 } } : {}),
  });
  const drawObjs = (pipe: GPURenderPipeline, bg: GPUBindGroup, base: number, cardVerts: number, phase: 'opaque' | 'shadow' | 'fringe') => {
    pass.setPipeline(pipe); pass.setBindGroup(0, bg);
    if (nCards > 0) pass.draw(cardVerts, nCards, 0, base);
    if (nBoxQuads > 0) pass.draw(6, nBoxQuads, 0, base + 128);
    if (hasNote) pass.draw(phase === 'shadow' ? 6 : noteVerts, 1, 0, base + 256);
    g.chipR.draw(pass, phase);
  };

  // Phase 1: Opaque 3D Surfaces (desk sheet first avoids Apple TBDR punch-through visibility flush stall before card rounded corners).
  pass.setPipeline(g.pageOpaquePipe);
  if (turn.on && outPageBG) {
    pass.setBindGroup(0, curPageBG); pass.draw(6, 1, 0, (s.page << 4) | 6);
    pass.setBindGroup(0, outPageBG); pass.draw(pageVerts, 1, 0, (turn.from << 4) | 3);
  } else {
    pass.setBindGroup(0, curPageBG);
    if (!desk.view.phone && door.d > 0.5) pass.draw(6, 1, 0, (s.page << 4) | 0);
    pass.draw(pageVerts, 1, 0, (s.page << 4) | 1);
  }
  drawObjs(objOp, objBG, 0, 36, 'opaque');

  // Phase 2: 3D Soft Cast Shadows (Early-Z tested so casters never shadow themselves or surfaces above them).
  drawObjs(g.objShadowPipe, sh.objBG, 2048, 6, 'shadow');

  // Phase 3: 1.5px Sub-Pixel SDF Anti-Aliased Fringes (Early-Z skips 99% of interior pixels automatically).
  if (turn.on && outPageBG) { pass.setPipeline(g.pageFringePipe); pass.setBindGroup(0, outPageBG); pass.draw(pageVerts, 1, 0, (turn.from << 4) | 4); }
  else if (!desk.view.phone && door.d > 0.5) { pass.setPipeline(g.pageFringePipe); pass.setBindGroup(0, curPageBG); pass.draw(pageVerts, 1, 0, (s.page << 4) | 2); }
  drawObjs(objFr, objBG, 1024, 12, 'fringe');

  pass.end();

  if (usePost) {
    fillPostUniforms(sh, ph);
    g.device.queue.writeBuffer(g.postUniform, 0, postBuf);
    if (!sh.lightBG || !sh.postBG) {
      sh.lightBG = g.device.createBindGroup({
        layout: g.lightBGL,
        entries: [{ binding: 0, resource: { buffer: g.postUniform } }],
      });
      sh.postBG = g.device.createBindGroup({
        layout: g.postBGL,
        entries: [
          { binding: 0, resource: { buffer: g.postUniform } },
          { binding: 1, resource: sh.sceneSrgbView },
          { binding: 2, resource: sh.depthView },
          { binding: 3, resource: sh.lightView },
          { binding: 4, resource: g.sampler },
          { binding: 5, resource: sh.matView },
        ],
      });
    }
    const lightPass = enc.beginRenderPass({
      colorAttachments: [{ view: sh.lightView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    });
    lightPass.setPipeline(g.lightPipe);
    lightPass.setBindGroup(0, sh.lightBG);
    lightPass.draw(3);
    lightPass.end();

    const postPass = enc.beginRenderPass({
      colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0.95, 0.94, 0.91, 1] }],
      ...(ts ? { timestampWrites: { querySet: g.ts!.set, endOfPassWriteIndex: 1 } } : {}),
    });
    postPass.setPipeline(g.postPipe);
    postPass.setBindGroup(0, sh.postBG);
    postPass.draw(3);
    postPass.end();
  }
  if (ts) { enc.resolveQuerySet(g.ts!.set, 0, 2, g.ts!.resolve, 0); enc.copyBufferToBuffer(g.ts!.resolve, 0, g.ts!.read, 0, 16); }
}

const BUDGET_MS = 10.5, CALM_MS = 4.8;
function qualityCheck(dt: number) {
  Q.shown += (Q.level - Q.shown) * Math.min(1, dt * 3);
  Q.depMul = Math.max(1, desk.sim!.ref / activeAgents(desk.sim!));
  if (turn.on) return;
  const t = clock.t;
  let minIv = 16.7;
  for (let i = 0; i < stats.intervals.length; i++) {
    const iv = stats.intervals[i];
    if (iv > 4 && iv < minIv) minIv = iv;
  }
  Q.vsync = Math.max(4, minIv);
  if (t > Q.nextCheck && t > Q.checkUntil) { Q.checkUntil = t + 1.5; Q.nextCheck = t + 4; }
  if (t > Q.checkUntil || Q.samples.length < 20) return;
  const sorted = [...Q.samples].sort((a, b) => a - b), med = sorted[sorted.length >> 1];
  Q.samples.length = 0;
  Q.gpuMs = med;
  if (t < Q.cool) return;
  const budget = Math.min(BUDGET_MS, Q.vsync * 0.62), calmMs = Math.min(CALM_MS, Q.vsync * 0.42);
  const over = desk.gpu!.ts ? med > budget : med > 1.25 * Q.vsync;
  const calm = desk.gpu!.ts ? med < calmMs : med < 1.05 * Q.vsync;
  if (over) {
    Q.calm = 0; Q.cool = t + 2; Q.checkUntil = t + 2;
    if (Q.level > 0.36) Q.level = Math.max(0.35, Q.level * 0.7);
    else if (Q.resScale > 0.61) { Q.resScale *= 0.8; resizeSims(); }
    if (dbg.mlog) console.log('[quality] down: level', Q.level.toFixed(2), 'res', simRes().toFixed(2), 'median', med.toFixed(1));
  } else if (calm && Q.level < 1 && ++Q.calm >= 3) {
    Q.calm = 0; Q.cool = t + 4; Q.level = Math.min(1, Q.level / 0.7);
    if (dbg.mlog) console.log('[quality] up: level', Q.level.toFixed(2));
  }
}

let simGen = 0;
function resizeSims() {
  simGen++;
  desk.sims.forEach(destroySim);
  desk.sims = (desk.view.phone ? [0] : [0, 1]).map((pg) => Object.assign(createSim(desk.gpu!, pg), { t: 4.5, warm: WARM_STEPS, warmN: pg === desk.page ? 25 : 1 }));
  desk.sim = desk.sims[desk.page];
  holdHidden();
  desk.redraw = true;
}
// A page out of sight waits held (see holdPage), from the moment its sim exists; a reduced-motion desk deals nothing and warms its pages instead.
const holdHidden = () => { if (!reduced) for (const sm of desk.sims) if (sm !== desk.sim) desk.holdPage(sm.page); };

let last = 0, acc = 0, rafId = 0; desk.running = true;
const scheduleFrame = () => {
  if (!rafId && desk.running && !desk.dead) {
    rafId = requestAnimationFrame((t) => { rafId = 0; frame(t); });
  }
};
const stopFrame = () => {
  desk.running = false;
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
};
desk.signal.addEventListener('abort', stopFrame);
const time = { rate: 1, paused: false, steps: 0 };
const stats: { intervals: number[]; throwMs?: number } = { intervals: [] };
const drawnU = new Float32Array(U.length);
desk.redraw = true;
const sameU = () => { const a = drawnU; for (let i = 0; i < U.length; i++) if (U[i] !== a[i] && (i < 16 || i > 18)) return false; return true; };

function applyForceReadback(raw: Float32Array, meta: ForceMeta) {
  if (!meta || !meta.chips.length) return;
  const byId = new Map(chips.bodies.map((b) => [b.id, b]));
  const fCount = NCH * 4, cellN = FEED * FEED;
  meta.chips.forEach((mc, ci) => {
    const b = byId.get(mc.id);
    if (!b || (!desk.view.phone && b.chip.region !== meta.page)) return;
    const start = fCount + ci * cellN, ao = ci * 4, ta = raw[ao + 3];
    const abs = ta > 1e-3 ? [raw[ao] / ta, raw[ao + 1] / ta, raw[ao + 2] / ta] : null;
    b.feed = { cx: mc.cx, cy: mc.cy, h: mc.h, v: raw.slice(start, start + cellN), abs };
  });
}

function mapForceSlot(fSlot: number) {
  if (fSlot < 0) return;
  const sh = desk.shared!, rb = sh.forceRead[fSlot], gen = simGen;
  rb.mapAsync(1, 0, FORCE_BYTES).then(() => {
    if (!desk.dead && desk.shared === sh && simGen === gen) applyForceReadback(new Float32Array(rb.getMappedRange(0, FORCE_BYTES)), forceMeta[fSlot]);
    try { rb.unmap(); } catch { /* destroyed */ }
    sh.forceBusy[fSlot] = false;
  }).catch(() => { sh.forceBusy[fSlot] = false; });
}

function stepSim(sm: Sim, ts: Gpu['ts'], wantForce: boolean, countOverride?: number) {
  const nAct = countOverride ?? activeAgents(sm);
  writeUniforms(desk.gpu!, sm, false, true, nAct);
  const enc = desk.gpu!.device.createCommandEncoder();
  const fSlot = encodeStep(enc, 'gead', ts, sm, nAct, wantForce);
  desk.gpu!.device.queue.submit([enc.finish()]);
  mapForceSlot(fSlot);
}

function frame(now: number) {
  if (!desk.running || desk.dead) return;
  scheduleFrame();
  if (document.hidden || (time.paused && !time.steps)) { last = now; return; }
  clock.raf++;
  const real = last ? Math.min(0.05, (now - last) / 1000) : STEP, dt = time.paused ? (time.steps--, STEP) : real * time.rate;
  if (last) { stats.intervals.push(now - last); if (stats.intervals.length > 240) stats.intervals.shift(); }
  last = now;
  stepDecks(dt);
  stepFlights(dt);
  syncInert();
  syncHover(dt);
  stepTurn(dt);
  stepDoor(dt);
  stepCards(dt);
  stepThrows(dt);
  stepMedia(dt);
  stepChips(dt);
  if (!window.__j?.freeze) dayClock += dt;
  if (desk.shared) {
    const sh = desk.shared, viewH = desk.view.h * sh.dev;
    const pTarget = desk.view.phone ? 0 : desk.page;
    const kp = 1 - Math.exp(-dt * 4);
    pageMix = pageMix < 0 ? pTarget : lerp(pageMix, pTarget, kp);
    const ox = desk.view.phone ? 0 : desk.cam.x, oy = desk.view.phone ? scrollY : 0;
    let activeCard: typeof sources[number] | null = null, openCard: typeof sources[number] | null = null;
    for (let i = 0; i < sources.length; i++) {
      const c = sources[i];
      if (c.more || c.gone || c.deck || (!desk.view.phone && c.region !== desk.page)) continue;
      if (c.motion.k === 'drag' || c.hover > 0.25) { activeCard = c; break; }
      if (!openCard && c.face > 0.5) openCard = c;
    }
    activeCard ||= openCard;
    const hasCur = cursor.x > -100 && cursor.y > -100;
    const tx = activeCard ? clamp((activeCard.x - ox) * sh.dev, 0, sh.CW)
      : hasCur ? clamp((cursor.x - ox) * sh.dev, 0, sh.CW) : sh.CW * lerp(0.36, 0.48, pageMix);
    const ty = activeCard ? clamp((activeCard.y - oy) * sh.dev, 0, viewH)
      : hasCur ? clamp((cursor.y - oy) * sh.dev, 0, viewH) : viewH * lerp(0.38, 0.46, pageMix);
    const tb = activeCard ? 1 : hasCur ? 0.35 : 0;
    const k = 1 - Math.exp(-dt * 5);
    focusX = focusX < 0 ? tx : lerp(focusX, tx, k);
    focusY = focusY < 0 ? ty : lerp(focusY, ty, k);
    focusBoost = lerp(focusBoost, tb, k);
  }
  if (T.dayCycle === 1 && !reduced) desk.redraw = true;
  cursor.amt *= Math.exp(-dt * 2);
  acc += dt;
  let steps = 0;
  if (window.__j?.freeze) acc = 0;
  const measure = clock.t <= Q.checkUntil;
  const ts = measure && desk.gpu!.ts && !desk.gpu!.ts.busy ? desk.gpu!.ts : null;
  if (measure && !desk.gpu!.ts && last) Q.samples.push(real * 1000);
  const maxSteps = dt > STEP * 1.65 ? 2 : 1;
  const canFuse = !turn.on;
  let fusedStep = false;
  while (acc >= STEP && steps < maxSteps) {
    acc -= STEP; steps++;
    clock.t += STEP; clock.frame++;
    if (canFuse && maxSteps === 1) {
      fusedStep = true;
    } else {
      if (turn.on) {
        const smFrom = desk.sims[turn.from];
        stepSim(smFrom, null, !turn.committed, Math.max(4000, Math.round(activeAgents(smFrom) * 0.45)));
        desk.redraw = true;
      }
      if (!turn.on || turn.arrived) stepSim(desk.sim!, steps === 1 ? ts : null, true);
    }
  }
  if (acc >= STEP) acc = STEP * 0.95;
  clipLinks();
  const timed = ts && steps ? ts : null;
  if (fusedStep) {
    const sm = desk.sim!, g = desk.gpu!, sh = desk.shared!;
    if (!sh.vidTrcCalibrated && desk.videoSrc && desk.videoMix > 0) {
      const va = desk.videoSrc.player!.a;
      if (va.readyState >= 2 && va.videoWidth > 0 && !va.error) calibrateVideoTrc(g, sh, va);
    }
    writeUniforms(g, sm, false, true);
    const enc = g.device.createCommandEncoder();
    const fSlot = encodeStep(enc, 'gead', timed, sm, activeAgents(sm), true);
    encodeRender(enc, g.ctx.getCurrentTexture().createView({ format: g.srgbFmt }), timed);
    g.device.queue.submit([enc.finish()]);
    mapForceSlot(fSlot);
    drawnU.set(U); desk.redraw = false;
  } else {
    if (!steps || turn.on) writeUniforms(desk.gpu!);
    if (steps || desk.redraw || !sameU()) {
      const enc = desk.gpu!.device.createCommandEncoder();
      encodeRender(enc, desk.gpu!.ctx.getCurrentTexture().createView({ format: desk.gpu!.srgbFmt }), timed);
      desk.gpu!.device.queue.submit([enc.finish()]);
      drawnU.set(U); desk.redraw = false;
    }
  }
  if (timed) {
    const gen = simGen;
    timed.busy = true;
    timed.read.mapAsync(1).then(() => {
      if (!desk.dead && simGen === gen) {
        const [t0, t1] = new BigInt64Array(timed.read.getMappedRange());
        if (t1 > t0) Q.samples.push(Number(t1 - t0) / 1e6);
      }
      try { timed.read.unmap(); } catch { /* destroyed */ }
      timed.busy = false;
    }).catch(() => { timed.busy = false; });
  }
  qualityCheck(dt);
  for (const s of sources) if (s.motion.k === 'drag' || s.motion.k === 'nudge' || s.flipActive || s.hover > 0.001 || s.lift > 0.001 || s.squash || s.snap || s.flip % 1) placeDom(s);
  if (clock.t > 4) body.classList.add('settled');
}

async function bench(n = 120) {
  const target = desk.gpu!.device.createTexture({ size: [desk.shared!.CW, desk.shared!.CH], format: desk.gpu!.format, viewFormats: [desk.gpu!.srgbFmt], usage: 0x10 });
  const targetView = target.createView({ format: desk.gpu!.srgbFmt });
  const run = async (kind: string) => {
    await desk.gpu!.device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      writeUniforms(desk.gpu!);
      const enc = desk.gpu!.device.createCommandEncoder();
      if (kind !== 'render') encodeStep(enc, kind.length <= 4 && kind !== 'both' && kind !== 'step' ? kind : 'gead');
      if (kind === 'render' || kind === 'both') encodeRender(enc, targetView);
      desk.gpu!.device.queue.submit([enc.finish()]);
    }
    await desk.gpu!.device.queue.onSubmittedWorkDone();
    return +((performance.now() - t0) / n).toFixed(2);
  };
  stopFrame();
  const out = { page: PAGE_NAMES[desk.sim!.page], canvas: `${desk.shared!.CW}x${desk.shared!.CH}`, sim: `${desk.sim!.W}x${desk.sim!.H}`, agents: desk.sim!.n, gapMs: await run('g'), eMs: await run('e'), agentsMs: await run('a'), diffuseMs: await run('d'), stepMs: await run('step'), renderMs: await run('render'), frameMs: await run('both') };
  target.destroy();
  if (!desk.dead) { desk.running = true; last = 0; scheduleFrame(); }
  return out;
}

desk.shared = null; desk.sims = [];
const destroySim = (sm: Sim) => { for (const t of [...sm.trail, ...sm.gap, ...sm.etex, sm.mask]) t.destroy(); sm.dep.destroy(); sm.agents.destroy(); };
async function rebuild(first: boolean) {
  const interruptedTurn = !first && (turn.on || sources.some((s) => s.more && s.region === desk.page && (s.dropping || s.dealOnTouch)));
  chipWait.length = 0;
  layout();
  if (!desk.gpu || desk.dead) return;
  if (!reduced) throwWorld();
  chips.clear();
  simGen++;
  desk.sims.forEach(destroySim);
  const sameDpr = lastRawDpr === (devicePixelRatio || 1);
  lastRawDpr = devicePixelRatio || 1;
  const keptPaper = desk.shared?.paper, keptTrcCal = sameDpr ? desk.shared?.vidTrcCalibrated : false, keptTrcFix = sameDpr ? desk.shared?.vidTrcFix : undefined;
  if (desk.shared) for (const t of [desk.shared.scene, desk.shared.mat, desk.shared.depth, desk.shared.light, desk.shared.atlas, desk.shared.forceOut, ...desk.shared.forceRead]) t?.destroy();
  desk.shared = createShared(desk.gpu, keptPaper);
  desk.shared.vidTrcCalibrated = keptTrcCal;
  desk.shared.vidTrcFix = keptTrcFix;
  focusX = -1; focusY = -1;
  await buildAtlas(desk.gpu);
  if (desk.dead) return;
  desk.redraw = true;
  desk.sims = (desk.view.phone ? [0] : [0, 1]).map((pg) => createSim(desk.gpu!, pg));
  desk.page = desk.view.phone ? 0 : regionFromUrl();
  desk.dest = desk.page;
  desk.sim = desk.sims[desk.page];
  if (interruptedTurn && !desk.view.phone && desk.dealing) {
    const deck = desk.pageDeck(desk.page);
    if (deck) {
      for (const s of [...deck.pile]) if (s.featured) desk.sendHome(s);
      deck.dirty = true; desk.moveDeck(deck);
    }
  }
  for (const s of sources) placeDom(s);
  writeUniforms(desk.gpu!);
  if (!desk.shared.paperReady) {
    const ge = desk.gpu.device.createCommandEncoder(), gp = ge.beginRenderPass({ colorAttachments: [{ view: desk.shared.paperView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    gp.setPipeline(desk.gpu.grainPipe);
    gp.draw(3); gp.end(); desk.gpu.device.queue.submit([ge.finish()]);
  }
  holdHidden();
  if (!first || reduced) { clock.t = 4.5; desk.sim.t = 4.5; }
  if (reduced) for (const sm of desk.sims) if (sm !== desk.sim) sm.warm = WARM_STEPS;
}
const introOn = () => !dbg.skipIntro && !reduced;

let lastRawDpr = devicePixelRatio || 1;
let reseeding: Promise<void> | null = null, reseedQueued = false, recovering = false;
async function recoverGpu() {
  if (desk.dead || recovering) return;
  recovering = true;
  try {
    stopFrame();
    desk.cancelInteractions();
    try { desk.gpu?.ctx.unconfigure(); } catch { /* lost */ }
    desk.shared = null; desk.sims = []; desk.sim = null; desk.gpu = null;
    simGen++;
    const nextGpu = await initGpu();
    if (desk.dead || !nextGpu) return;
    desk.gpu = nextGpu;
    await rebuild(false);
    if (desk.dead || !desk.gpu) return;
    if (reduced) { drawStill(); return; }
    desk.running = true; last = 0; scheduleFrame();
  } finally {
    recovering = false;
  }
}
async function reseed() {
  if (desk.dead) return;
  if (reseeding) { reseedQueued = true; return reseeding; }
  reseeding = (async () => {
    do {
      reseedQueued = false;
      if (desk.dead) return;
      if (!desk.gpu) { layout(); return; }
      stopFrame();
      await desk.gpu.device.queue.onSubmittedWorkDone();
      if (desk.dead) return;
      await rebuild(false);
    } while (reseedQueued && !desk.dead);
    if (desk.dead || !desk.gpu) return;
    if (reduced) { drawStill(); return; }
    desk.running = true; last = 0; scheduleFrame();
  })().finally(() => { reseeding = null; });
  return reseeding;
}

async function warm(steps: number) {
  for (let i = 0; i < steps; i++) {
    if (desk.dead) return;
    clock.t += STEP; clock.frame++;
    writeUniforms(desk.gpu!);
    const enc = desk.gpu!.device.createCommandEncoder();
    encodeStep(enc);
    desk.gpu!.device.queue.submit([enc.finish()]);
    if (i % 20 === 19) await desk.gpu!.device.queue.onSubmittedWorkDone();
  }
}

async function main() {
  const t0 = performance.now(), mark = (k: string) => (bootLog[k] = Math.round(performance.now() - t0));
  for (const s of sources) {
    const e = clipLists[s.key];
    if (e?.cover && !s.still) { s.img!.src = mediaUrl('/desk-media/' + e.cover); s.still = 'cover'; }
    else if (!s.still && e?.poster) s.img!.src = mediaUrl('/desk-media/' + e.poster);
  }
  layout();
  const fontsReady = Promise.all([document.fonts.load('800 60px Inter'), document.fonts.load('500 23px Caveat'), document.fonts.load('600 13px Inter'), document.fonts.load('400 13px Inter')]);
  await Promise.race([fontsReady, new Promise((r) => setTimeout(r, 3000))]);
  mark('fonts');
  layout();
  if (desk.view.phone && regionFromUrl()) scrollTo(0, regionLabel.getBoundingClientRect().top + scrollY - 24);
  await Promise.all(sources.map((s) => s.img?.decode().catch(() => {})));
  mark('images');
  body.classList.toggle('intro', introOn());
  desk.gpu = await initGpu();
  if (desk.dead) { desk.gpu?.device.destroy(); return; }
  mark('pipelines');
  let timer = 0;
  const watchDpr = () => {
    if (desk.dead) return;
    const mq = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
    mq.addEventListener('change', () => {
      if (desk.dead) return;
      watchDpr();
      void reseed();
    }, { once: true, signal: desk.signal });
  };
  const attachResize = () => {
    addEventListener('resize', () => {
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (desk.dead || (document.documentElement.clientWidth === desk.view.w && innerHeight === desk.view.h && (devicePixelRatio || 1) === lastRawDpr)) return;
        await reseed();
      }, 200);
    });
    watchDpr();
    if (!desk.dead && (document.documentElement.clientWidth !== desk.view.w || innerHeight !== desk.view.h || (devicePixelRatio || 1) !== lastRawDpr)) void reseed();
  };
  if (!desk.gpu) {
    body.classList.remove('intro');
    body.classList.add('unsupported', 'ready');
    desk.dealing = false;
    layout();
    const note = Object.assign(document.createElement('p'), { className: 'unsupported-msg', textContent: 'Interactive desk requires WebGPU.' });
    note.style.left = (desk.nameBox ? desk.nameBox.x + 6 : 36) + 'px';
    note.style.top = (desk.taglineEl.offsetTop + desk.taglineEl.offsetHeight + 18) + 'px';
    desk.pageEl.append(note);
    return;
  }
  await rebuild(true);
  if (desk.dead) return;
  if (introOn()) desk.arriveDeck(desk.page, 0.15, true, true);
  pileUp(0); pileUp(1);
  desk.dest = desk.page;
  door.amt = introOn() ? -1 : 0;
  if (reduced) Object.assign(door, { amt: 1, d: restD(false) });
  writeUniforms(desk.gpu!);
  const enc0 = desk.gpu.device.createCommandEncoder();
  encodeRender(enc0, desk.gpu.ctx.getCurrentTexture().createView({ format: desk.gpu.srgbFmt }));
  desk.gpu.device.queue.submit([enc0.finish()]);
  await desk.gpu.device.queue.onSubmittedWorkDone();
  await new Promise(requestAnimationFrame);
  if (desk.dead) return;
  body.classList.add('gpu', 'ready');
  mark('sim');
  attachResize();
  if (reduced) {
    await warm(Math.round(4 / STEP));
    if (desk.dead) return;
    const enc = desk.gpu.device.createCommandEncoder();
    writeUniforms(desk.gpu!);
    encodeRender(enc, desk.gpu.ctx.getCurrentTexture().createView({ format: desk.gpu.srgbFmt }));
    desk.gpu.device.queue.submit([enc.finish()]);
    body.classList.add('settled');
    let queued = false;
    addEventListener('scroll', () => { if (desk.view.phone && !queued) { queued = true; requestAnimationFrame(() => { queued = false; if (!desk.dead) drawStill(); }); } }, { passive: true });
    return;
  }
  for (const s of sources) s.playlist = playlistFor(s);
  setTimeout(() => { if (!desk.dead) idle(preloadClips); }, 300);
  addEventListener('scroll', () => { if (desk.view.phone) desk.redraw = true; }, { passive: true });
  scheduleFrame();
}

const bootLog: Record<string, number> = {};
return { encodeStep, encodeRender, chips, chipHit, stats, time, activeAgents, chipUniforms, reseed, recoverGpu, bootLog, bench,
  dropChip, setDayPhase, main };
}
