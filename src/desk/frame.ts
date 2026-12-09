import { mediaUrl } from 'virtual:desk-media';
import { currentDesk } from './state.ts';
import { STEP, PAGE_NAMES, EYE_F, dbg } from './tunables.ts';
import { FORCE_BYTES, type Sim, type Gpu } from './gpu.ts';
import { createChips, NCH, FEED, CHIP } from './chips.ts';
import { NS } from './note.ts';
import { NS_PAGE } from './uniforms.ts';

export function mountFrame() {
const desk = currentDesk();
const { T, throwWorld, outside, U, CHIP_OFF, CHIP_VEC4, turn, sources, clock, reduced, drawStill, addEventListener,
  flights, deskX, deskY, Q, eyeOf, simRes, writeUniforms,
  createSim, WARM_STEPS, stepDecks, stepFlights, syncInert, syncHover, stepCards, stepTurn, stepThrows,
  stepDoor, stepMedia, cursor, clipLinks, stepWarm, placeDom, body, layout, createShared, buildAtlas,
  regionFromUrl, clipLists, regionLabel, initGpu, door, restD, pileUp,
  playlistFor, idle, preloadClips, prewarm } = desk;

// ---------- chips ----------
const chips = createChips(T, () => throwWorld().world);
const FOOD = 1;
const LIVE = 8, HURRY = 6;
const pageX0 = (region = desk.page) => (desk.view.phone ? 0 : region * desk.view.w);
const chipWait: [number, number, number][] = [];

function chipUniforms(s: Sim) {
  U.fill(0, CHIP_OFF, CHIP_OFF + CHIP_VEC4 * 4);
  const [eyeX, eyeY] = eyeOf();
  if (s === desk.sim) {
    desk.gpu!.chipR.prepare(chips, { phone: desk.view.phone, page: desk.page, turnFrom: turn.on ? turn.from : -1, cssW: desk.view.w, cssH: desk.shared!.cssH, eyeX, eyeY, T });
  }
  if (!chips.bodies.length) return;
  const bs = chips.bodies.filter((b) => b.m > 0 && b.box && (desk.view.phone || b.chip.region === s.page)).slice(0, NCH);
  U.set([bs.length, 0, 0, 0], CHIP_OFF);
  bs.forEach((b, i) => {
    const [zLo] = chips.zspan(b);
    U.set([(b.x[0] - s.origin) * s.dpr, b.x[1] * s.dpr, b.foot * 2 * s.dpr, zLo + 0.25], CHIP_OFF + 4 + i * 4);
    U.set([0, 0, (b.foot + 2 * b.cell) * s.dpr, b.landed ? FOOD : 0], CHIP_OFF + 4 + (NCH + i) * 4);
  });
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
    else { if (c) c.crumbles = true; for (const b of its) b.crumb.fill(1); chipWait.push([x, y, desk.page]); return null; }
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
  const ex = x0 + eyeX, ey = eyeY, rx = clientX - eyeX, ry = py - eyeY, rz = -EYE_F;
  let best: { b: (typeof chips.bodies)[number]; lx: number; ly: number; wz: number } | null = null;
  for (const b of chips.bodies) {
    if (b.frozen || b.m <= 0) continue;
    const R = b.R, nx = R[2], ny = R[5], nz = R[8], den = rx * nx + ry * ny + rz * nz;
    if (Math.abs(den) < 1e-4) continue;
    const t = ((b.x[0] - ex) * nx + (b.x[1] - ey) * ny + (b.x[2] - EYE_F) * nz) / den;
    const wx = ex + t * rx, wy = ey + t * ry, wz = EYE_F + t * rz;
    if (wz < minZ) continue;
    const dx = wx - b.x[0], dy = wy - b.x[1], dz = wz - b.x[2];
    const lx = R[0] * dx + R[3] * dy + R[6] * dz + b.c[0], ly = R[1] * dx + R[4] * dy + R[7] * dz + b.c[1];
    if (b.hitLocal(lx, ly) && (!best || wz > best.wz)) best = { b, lx, ly, wz };
  }
  return best;
}

// Phone-only bare-paper tap & chip rock (desktop WebGPU routes through unified pick3D in cards.ts).
let phoneSkipClick = false;
addEventListener('pointerdown', (e) => {
  if (!desk.view.phone || !desk.gpu || reduced || e.button !== 0 || turn.on || flights.on) return;
  if ((e.target as Partial<Element>).closest?.('.src, .door, a, button, input, select, label, textarea, .adm, .links')) return;
  const hit = chipHit(e.clientX, e.clientY);
  if (!hit) return;
  phoneSkipClick = true;
  const { b, lx, ly } = hit, gx = lx - b.c[0], gy = ly - b.c[1];
  if (!b.frozen) {
    b.v[2] += 28; b.w[0] += gy * 0.45; b.w[1] -= gx * 0.45;
    throwWorld().world.wake(b.p);
  }
  desk.redraw = true;
});
addEventListener('click', (e) => {
  if (!desk.view.phone) return;
  if (phoneSkipClick) { phoneSkipClick = false; return; }
  if (!desk.gpu || !desk.sim || turn.on || flights.on || e.button !== 0) return;
  if ((e.target as Partial<Element>).closest?.('.src, .door, a, button, input, select, label, textarea, .adm, .links')) return;
  dropChip(deskX(e), deskY(e));
});
const activeAgents = (sm: Sim) => Math.max(2000, Math.round(sm.n * Q.shown));

// ---------- frame ----------

type ForceMeta = { page: number; chips: { id: number; cx: number; cy: number; h: number }[] } | null;
const forceMeta: [ForceMeta, ForceMeta] = [null, null];

function encodeStep(enc: GPUCommandEncoder, only = 'gead', ts: Gpu['ts'] = null, sm: Sim = desk.sim!, count = activeAgents(sm), wantForce = false) {
  const s = sm, p = s.parity, g = desk.gpu!;
  const pass = enc.beginComputePass(ts ? { timestampWrites: { querySet: g.ts!.set, beginningOfPassWriteIndex: 0 } } : undefined);
  if (only.includes('g')) { pass.setPipeline(g.gapPipe); pass.setBindGroup(0, s.gapBG[p]); pass.dispatchWorkgroups(Math.ceil(s.W / 16), Math.ceil(s.H / 16)); }
  if (only.includes('e')) { pass.setPipeline(g.ePipe); pass.setBindGroup(0, s.eBG[p]); pass.dispatchWorkgroups(Math.ceil(s.EW / 8), Math.ceil(s.EH / 8)); }
  if (only.includes('a')) { pass.setPipeline(g.agentPipe); pass.setBindGroup(0, s.agentBG[p]); pass.dispatchWorkgroups(Math.ceil(count / 64)); }
  if (only.includes('d')) { pass.setPipeline(g.diffusePipe); pass.setBindGroup(0, s.diffuseBG[p]); pass.dispatchWorkgroups(Math.ceil(s.W / 16), Math.ceil(s.H / 16)); }
  const readForce = wantForce && only.includes('d') && (s === desk.sim || (turn.on && !turn.committed && s.page === turn.from)) && chips.bodies.length > 0 && desk.shared;
  let fSlot = -1;
  if (readForce) {
    fSlot = desk.shared!.forceBusy[0] ? (desk.shared!.forceBusy[1] ? -1 : 1) : 0;
    if (fSlot >= 0) { pass.setPipeline(g.forcePipe); pass.setBindGroup(0, s.forceBG[p]); pass.dispatchWorkgroups(NCH); }
  }
  pass.end();
  if (fSlot >= 0) {
    const sh = desk.shared!, rb = sh.forceRead[fSlot];
    sh.forceBusy[fSlot] = true;
    const live = chips.bodies.filter((b) => b.m > 0 && b.box && (desk.view.phone || b.chip.region === s.page)).slice(0, NCH);
    forceMeta[fSlot] = { page: s.page, chips: live.map((b) => ({ id: b.id, cx: b.x[0], cy: b.x[1], h: b.foot + 2 * b.cell })) };
    enc.copyBufferToBuffer(sh.forceOut, 0, rb, 0, FORCE_BYTES);
  }
  if (only.includes('d')) { s.parity = 1 - p; s.t += STEP; }
  return fSlot;
}

// One unified depth24plus 3D scene pass: deforming 3D page sheets + 3D cards + 3D card box/lid + 3D sticky note + 3D potato chips.
function pageBGOf(g: Gpu, sh: NonNullable<typeof desk.shared>, sm: Sim) {
  if (!sm.pageBG || sm.bgAtlas !== sh.atlas) {
    const mv = sm.mask.createView(), av = sh.atlas!.createView(), pv = sh.paper.createView();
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

function encodeRender(enc: GPUCommandEncoder, target: GPUTextureView, ts: Gpu['ts'] = null, s: Sim = desk.sim!) {
  const g = desk.gpu!, sh = desk.shared!;
  if (!sh.objBG || sh.bgAtlas !== sh.atlas) {
    sh.objEntries = [
      { binding: 0, resource: { buffer: g.uniform } }, { binding: 1, resource: sh.atlas!.createView() },
      { binding: 2, resource: g.sampler }, { binding: 3, resource: sh.paper.createView() },
    ];
    sh.objBG = g.device.createBindGroup({ layout: g.objBGL, entries: sh.objEntries });
    sh.bgAtlas = sh.atlas;
  }
  let objOp = g.objOpaquePipe, objFr = g.objFringePipe, objBG = sh.objBG;
  if (desk.videoSrc && desk.videoMix > 0) {
    try {
      const pl = desk.videoSrc.player!, ext = g.device.importExternalTexture({ source: pl.a });
      const extB = pl.fading && pl.b.readyState >= 2 ? g.device.importExternalTexture({ source: pl.b }) : ext;
      objOp = g.vidOpaquePipe; objFr = g.vidFringePipe;
      objBG = g.device.createBindGroup({ layout: g.vidBGL, entries: [...sh.objEntries!, { binding: 4, resource: ext }, { binding: 5, resource: extB }] });
    } catch { /* video frame not ready yet: draw poster */ }
  }

  const nCards = Math.round(U[47]), nBoxQuads = Math.round(U[46]), hasNote = U[71] >= 0;
  const pageVerts = (NS_PAGE - 1) * 6, noteVerts = (NS + 1) * 6;
  const curPageBG = pageBGOf(g, sh, s), outPageBG = turn.on ? pageBGOf(g, sh, desk.sims[turn.from]) : null;
  const pass = enc.beginRenderPass({
    colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0.95, 0.94, 0.91, 1] }],
    depthStencilAttachment: { view: sh.depth.createView(), depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    ...(ts ? { timestampWrites: { querySet: g.ts!.set, endOfPassWriteIndex: 1 } } : {}),
  });
  const drawObjs = (pipe: GPURenderPipeline, bg: GPUBindGroup, base: number, cardVerts: number, phase: 'opaque' | 'shadow' | 'fringe') => {
    pass.setPipeline(pipe); pass.setBindGroup(0, bg);
    if (nCards > 0) pass.draw(cardVerts, nCards, 0, base);
    if (nBoxQuads > 0) pass.draw(6, nBoxQuads, 0, base + 128);
    if (hasNote) pass.draw(noteVerts, 1, 0, base + 256);
    g.chipR.draw(pass, phase);
  };

  // Phase 1: Opaque 3D Surfaces (writes exact 3D depth24plus).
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
  if (ts) { enc.resolveQuerySet(g.ts!.set, 0, 2, g.ts!.resolve, 0); enc.copyBufferToBuffer(g.ts!.resolve, 0, g.ts!.read, 0, 16); }
}

const BUDGET_MS = 12, CALM_MS = 5;
function qualityCheck(dt: number) {
  Q.shown += (Q.level - Q.shown) * Math.min(1, dt * 3);
  Q.depMul = Math.max(1, desk.sim!.ref / activeAgents(desk.sim!));
  if (turn.on) return;
  const t = clock.t;
  Q.vsync = Math.max(4, Math.min(...stats.intervals.filter((x) => x > 4), 16.7));
  if (t > Q.nextCheck && t > Q.checkUntil) { Q.checkUntil = t + 1.5; Q.nextCheck = t + 15; }
  if (t > Q.checkUntil || Q.samples.length < 20) return;
  const sorted = [...Q.samples].sort((a, b) => a - b), med = sorted[sorted.length >> 1];
  Q.samples.length = 0;
  Q.gpuMs = med;
  if (t < Q.cool) return;
  const over = desk.gpu!.ts ? med > BUDGET_MS : med > 1.3 * Q.vsync;
  const calm = desk.gpu!.ts ? med < CALM_MS : med < 1.05 * Q.vsync;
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

function resizeSims() {
  desk.sims.forEach(destroySim);
  desk.sims = (desk.view.phone ? [0] : [0, 1]).map((pg) => Object.assign(createSim(desk.gpu!, pg), { t: 4.5, warm: WARM_STEPS, warmN: pg === desk.page ? 25 : 1 }));
  desk.sim = desk.sims[desk.page];
  desk.redraw = true;
}

let last = 0, acc = 0; desk.running = true;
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

function stepSim(sm: Sim, ts: Gpu['ts'], wantForce: boolean) {
  writeUniforms(desk.gpu!, sm);
  const enc = desk.gpu!.device.createCommandEncoder();
  const fSlot = encodeStep(enc, 'gead', ts, sm, activeAgents(sm), wantForce);
  desk.gpu!.device.queue.submit([enc.finish()]);
  if (fSlot >= 0) {
    const sh = desk.shared!, rb = sh.forceRead[fSlot];
    rb.mapAsync(1, 0, FORCE_BYTES).then(() => {
      if (!desk.dead && desk.shared === sh) applyForceReadback(new Float32Array(rb.getMappedRange(0, FORCE_BYTES)), forceMeta[fSlot]);
      rb.unmap(); sh.forceBusy[fSlot] = false;
    }).catch(() => { sh.forceBusy[fSlot] = false; });
  }
}

function frame(now: number) {
  if (!desk.running || desk.dead) return;
  requestAnimationFrame(frame);
  if (document.hidden || (time.paused && !time.steps)) { last = now; return; }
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
  cursor.amt *= Math.exp(-dt * 2);
  acc += dt;
  let steps = 0;
  if (window.__j?.freeze) acc = 0;
  const measure = clock.t <= Q.checkUntil;
  const ts = measure && desk.gpu!.ts && !desk.gpu!.ts.busy ? desk.gpu!.ts : null;
  if (measure && !desk.gpu!.ts && last) Q.samples.push(real * 1000);
  while (acc >= STEP && steps < 2) {
    acc -= STEP; steps++;
    clock.t += STEP; clock.frame++;
    if (turn.on) { stepSim(desk.sims[turn.from], null, !turn.committed); desk.redraw = true; }
    stepSim(desk.sim!, steps === 1 ? ts : null, true);
  }
  if (steps === 2) acc = Math.min(acc, STEP);
  if (desk.sim!.warm > 0) {
    const n = Math.min(desk.sim!.warm, desk.sim!.warmN || 1);
    desk.sim!.warm -= n;
    writeUniforms(desk.gpu!);
    const enc = desk.gpu!.device.createCommandEncoder();
    for (let k = 0; k < n; k++) encodeStep(enc);
    desk.gpu!.device.queue.submit([enc.finish()]);
  }
  if (!steps || turn.on) writeUniforms(desk.gpu!);
  clipLinks();
  const timed = ts && steps ? ts : null;
  if (steps || desk.redraw || !sameU()) {
    const enc = desk.gpu!.device.createCommandEncoder();
    encodeRender(enc, desk.gpu!.ctx.getCurrentTexture().createView(), timed);
    desk.gpu!.device.queue.submit([enc.finish()]);
    drawnU.set(U); desk.redraw = false;
  }
  if (timed) {
    timed.busy = true;
    timed.read.mapAsync(1).then(() => {
      const [t0, t1] = new BigInt64Array(timed.read.getMappedRange());
      if (t1 > t0) Q.samples.push(Number(t1 - t0) / 1e6);
      timed.read.unmap(); timed.busy = false;
    }).catch(() => { timed.busy = false; });
  }
  if (steps) stepWarm();
  qualityCheck(dt);
  for (const s of sources) if (s.dragging || s.kb || s.flipActive || s.lift > 0.001 || s.squash || s.snap || s.flip % 1) placeDom(s);
  if (clock.t > 4) body.classList.add('settled');
}

async function bench(n = 120) {
  const target = desk.gpu!.device.createTexture({ size: [desk.shared!.CW, desk.shared!.CH], format: desk.gpu!.format, usage: 0x10 });
  const run = async (kind: string) => {
    await desk.gpu!.device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      writeUniforms(desk.gpu!);
      const enc = desk.gpu!.device.createCommandEncoder();
      if (kind !== 'render') encodeStep(enc, kind.length <= 4 && kind !== 'both' && kind !== 'step' ? kind : 'gead');
      if (kind === 'render' || kind === 'both') encodeRender(enc, target.createView());
      desk.gpu!.device.queue.submit([enc.finish()]);
    }
    await desk.gpu!.device.queue.onSubmittedWorkDone();
    return +((performance.now() - t0) / n).toFixed(2);
  };
  desk.running = false;
  const out = { page: PAGE_NAMES[desk.sim!.page], canvas: `${desk.shared!.CW}x${desk.shared!.CH}`, sim: `${desk.sim!.W}x${desk.sim!.H}`, agents: desk.sim!.n, gapMs: await run('g'), eMs: await run('e'), agentsMs: await run('a'), diffuseMs: await run('d'), stepMs: await run('step'), renderMs: await run('render'), frameMs: await run('both') };
  desk.running = true; last = 0; requestAnimationFrame(frame);
  target.destroy();
  return out;
}

desk.shared = null; desk.sims = [];
const destroySim = (sm: Sim) => { for (const t of [...sm.trail, ...sm.gap, ...sm.etex, sm.mask]) t.destroy(); sm.dep.destroy(); sm.agents.destroy(); };
async function rebuild(first: boolean) {
  layout();
  if (!desk.gpu) return;
  if (!reduced) throwWorld();
  chips.clear();
  desk.sims.forEach(destroySim);
  if (desk.shared) for (const t of [desk.shared.paper, desk.shared.depth, desk.shared.atlas, desk.shared.forceOut, ...desk.shared.forceRead]) t?.destroy();
  desk.shared = createShared(desk.gpu);
  await buildAtlas(desk.gpu);
  desk.redraw = true;
  desk.sims = (desk.view.phone ? [0] : [0, 1]).map((pg) => createSim(desk.gpu!, pg));
  desk.page = desk.view.phone ? 0 : regionFromUrl();
  desk.sim = desk.sims[desk.page];
  writeUniforms(desk.gpu!);
  const ge = desk.gpu.device.createCommandEncoder(), gp = ge.beginRenderPass({ colorAttachments: [{ view: desk.shared.paper.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
  gp.setPipeline(desk.gpu.grainPipe);
  gp.setBindGroup(0, desk.gpu.device.createBindGroup({ layout: desk.gpu.grainPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: desk.gpu.uniform } }] }));
  gp.draw(3); gp.end(); desk.gpu.device.queue.submit([ge.finish()]);
  if (!first || reduced) { clock.t = 4.5; desk.sim.t = 4.5; }
  for (const sm of desk.sims) if (sm !== desk.sim) sm.warm = WARM_STEPS;
}
const introOn = () => !dbg.skipIntro && !reduced;

async function reseed() {
  if (desk.dead) return;
  desk.running = false;
  await desk.gpu!.device.queue.onSubmittedWorkDone();
  await rebuild(false);
  desk.running = true; last = 0; requestAnimationFrame(frame);
}

async function warm(steps: number) {
  for (let i = 0; i < steps; i++) {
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
  const showStill = setTimeout(() => body.classList.add('ready'), 250);
  desk.gpu = await initGpu();
  if (desk.dead) { desk.gpu?.device.destroy(); return; }
  mark('pipelines');
  if (!desk.gpu) { clearTimeout(showStill); body.classList.remove('intro'); body.classList.add('nogpu', 'ready'); desk.dealing = false; Object.assign(door, { amt: 1, d: restD(false) }); layout(); return; }
  await rebuild(true);
  if (introOn()) desk.arriveDeck(desk.page, 0.15, true, true);
  pileUp(0); pileUp(1);
  desk.dest = desk.page;
  door.amt = introOn() ? -1 : 0;
  if (reduced) Object.assign(door, { amt: 1, d: restD(false) });
  writeUniforms(desk.gpu!);
  const enc0 = desk.gpu.device.createCommandEncoder();
  encodeRender(enc0, desk.gpu.ctx.getCurrentTexture().createView());
  desk.gpu.device.queue.submit([enc0.finish()]);
  await desk.gpu.device.queue.onSubmittedWorkDone();
  await new Promise(requestAnimationFrame);
  if (desk.dead) return;
  clearTimeout(showStill);
  body.classList.add('gpu', 'ready');
  mark('sim');
  if (reduced) {
    await warm(Math.round(4 / STEP));
    const enc = desk.gpu.device.createCommandEncoder();
    writeUniforms(desk.gpu!);
    encodeRender(enc, desk.gpu.ctx.getCurrentTexture().createView());
    desk.gpu.device.queue.submit([enc.finish()]);
    body.classList.add('settled');
    let queued = false;
    if (desk.view.phone) addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (!desk.dead) drawStill(); }); } }, { passive: true });
    return;
  }
  for (const s of sources) s.playlist = playlistFor(s);
  setTimeout(() => idle(preloadClips), 300);
  prewarm(1 - desk.page, 1);
  addEventListener('scroll', () => { if (desk.view.phone) desk.redraw = true; }, { passive: true });
  requestAnimationFrame(frame);
  let timer = 0;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (document.documentElement.clientWidth === desk.view.w && innerHeight === desk.view.h) return;
      await reseed();
    }, 200);
  });
}

const bootLog: Record<string, number> = {};
return { encodeStep, encodeRender, chips, chipHit, stats, time, activeAgents, chipUniforms, reseed, bootLog, bench,
  dropChip, main };
}
