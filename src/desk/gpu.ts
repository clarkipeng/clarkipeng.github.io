import { currentDesk, type Desk } from './state.ts';
import { REF_W, REF_H, PAGE_NAMES, hexRGB, dbg } from './tunables.ts';
import { GRAIN_WGSL, GAP_WGSL, E_WGSL, DIFFUSE_WGSL, FORCE_WGSL, PAGE_WGSL, objWGSL } from './wgsl.ts';
import { NCH } from './chips.ts';
import { createChipRenderer } from './chip-render.ts';

export type Gpu = NonNullable<Awaited<ReturnType<Desk['initGpu']>>>;
export type Shared = ReturnType<Desk['createShared']> & { label?: { hw: number; hh: number }; labelUV?: number[][]; atlas?: GPUTexture; objBG?: GPUBindGroup; objEntries?: GPUBindGroupEntry[]; bgAtlas?: GPUTexture };
export type Sim = ReturnType<Desk['createSim']> & { ready?: boolean; pre?: boolean; rate?: number; warmN?: number; pageBG?: GPUBindGroup[]; bgAtlas?: GPUTexture };

type Quality = { tier: { name: string; cap: number }; level: number; shown: number; resScale: number; depMul: number; gpuMs: number; samples: number[];
  cool: number; calm: number; nextCheck: number; checkUntil: number; vsync?: number };

export const FORCE_BYTES = NCH * 17 * 16;

export function mountGpu() {
const desk = currentDesk();
const { reduced, T, canvas, AGENT_WGSL, nameEl, cam, taglineEl, linksEl, regionLabel, absorbance, STYLE } = desk;
desk.gpu = null; desk.sim = null; desk.adminSync = null;
desk.dealing = !reduced;
const Q: Quality = { tier: { name: 'high', cap: 1 }, level: 1, shown: 1, resScale: 1, depMul: 1, gpuMs: 0, samples: [], cool: 0, calm: 0, nextCheck: 0, checkUntil: 2.5 };

function deviceTier(adapter: GPUAdapter) {
  const cores = navigator.hardwareConcurrency || 4, mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 4;
  const phone = matchMedia('(pointer: coarse)').matches || desk.view.phone;
  if (adapter.info?.isFallbackAdapter || (adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter) return { name: 'low', cap: 0.25 };
  if (phone || mem <= 4 || cores <= 4) return { name: 'low', cap: 0.35 };
  if (cores >= 8 && mem >= 8) return { name: 'high', cap: 1 };
  return { name: 'mid', cap: 0.6 };
}
const simRes = () => T.res * Q.resScale;
const refAgents = (cssW: number, cssH: number) => Math.max(6000, Math.round((T.agents * cssW * cssH * (simRes() / 0.5) ** 2) / (REF_W * REF_H)));
const SB = { STORAGE: 0x80, COPY_DST: 0x08, UNIFORM: 0x40 };

async function initGpu() {
  if (dbg.nogpu || !navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return null;
    const hasTs = adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({
      requiredFeatures: hasTs ? ['timestamp-query'] : [],
      requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
    });
    Q.tier = deviceTier(adapter);
    const ts = hasTs ? { set: device.createQuerySet({ type: 'timestamp', count: 2 }), resolve: device.createBuffer({ size: 16, usage: 0x0200 | 0x0004 }),
      read: device.createBuffer({ size: 16, usage: 0x0001 | 0x0008 }), busy: false } : null;
    const ctx = canvas.getContext('webgpu')!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'opaque' });
    const mod = (code: string) => device.createShaderModule({ code });
    const comp = (code: string) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod(code), entryPoint: 'main' } });
    const alphaBlend: GPUBlendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    };
    const shdBlend: GPUBlendState = {
      color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'zero', dstFactor: 'one' },
    };
    const bgl = (entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ entries });
    const vis = 0x1 | 0x2; // VERTEX | FRAGMENT
    const pageBGL = bgl([
      { binding: 0, visibility: vis, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 2, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 3, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 4, visibility: 0x2, sampler: { type: 'filtering' } },
      { binding: 5, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 6, visibility: 0x2, texture: { sampleType: 'float' } },
    ]);
    const objEntries: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: vis, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 2, visibility: 0x2, sampler: { type: 'filtering' } },
      { binding: 3, visibility: 0x2, texture: { sampleType: 'float' } },
    ];
    const objBGL = bgl(objEntries);
    const vidBGL = bgl([...objEntries, { binding: 4, visibility: 0x2, externalTexture: {} }, { binding: 5, visibility: 0x2, externalTexture: {} }]);
    const pageLayout = device.createPipelineLayout({ bindGroupLayouts: [pageBGL] });
    const objLayout = device.createPipelineLayout({ bindGroupLayouts: [objBGL] });
    const vidLayout = device.createPipelineLayout({ bindGroupLayouts: [vidBGL] });
    const pipe3D = (layout: GPUPipelineLayout, m: GPUShaderModule, vs: string, fs: string, depthWriteEnabled: boolean, blend?: GPUBlendState) =>
      device.createRenderPipelineAsync({
        layout,
        vertex: { module: m, entryPoint: vs },
        fragment: { module: m, entryPoint: fs, targets: [{ format, blend }] },
        depthStencil: { format: 'depth24plus', depthWriteEnabled, depthCompare: 'less' },
      });
    const uniform = device.createBuffer({ size: desk.U.byteLength, usage: SB.UNIFORM | SB.COPY_DST });
    const pageMod = mod(PAGE_WGSL), objMod = mod(objWGSL(false)), vidMod = mod(objWGSL(true)), grainMod = mod(GRAIN_WGSL);
    const grainP = device.createRenderPipelineAsync({ layout: 'auto', vertex: { module: grainMod, entryPoint: 'vs' }, fragment: { module: grainMod, entryPoint: 'fs', targets: [{ format: 'rg8unorm' }] } });
    const [
      gapPipe, ePipe, agentPipe, diffusePipe, forcePipe,
      pageOpaquePipe, pageFringePipe,
      objOpaquePipe, objFringePipe, objShadowPipe,
      vidOpaquePipe, vidFringePipe,
      grainPipe, chipR,
    ] = await Promise.all([
      comp(GAP_WGSL), comp(E_WGSL), comp(AGENT_WGSL), comp(DIFFUSE_WGSL), comp(FORCE_WGSL),
      pipe3D(pageLayout, pageMod, 'vsPage', 'fsPage', true),
      pipe3D(pageLayout, pageMod, 'vsPage', 'fsPage', false, alphaBlend),
      pipe3D(objLayout, objMod, 'vsObj', 'fsObj', true),
      pipe3D(objLayout, objMod, 'vsObj', 'fsObj', false, alphaBlend),
      pipe3D(objLayout, objMod, 'vsObj', 'fsObj', false, shdBlend),
      pipe3D(vidLayout, vidMod, 'vsObj', 'fsObj', true),
      pipe3D(vidLayout, vidMod, 'vsObj', 'fsObj', false, alphaBlend),
      grainP, createChipRenderer(device, format),
    ]);
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    device.lost.then((i) => { console.warn('WebGPU device lost', i.message); });
    return {
      device, ctx, format, uniform, sampler, ts, chipR, pageBGL, objBGL, vidBGL,
      gapPipe, ePipe, agentPipe, diffusePipe, forcePipe, grainPipe,
      pageOpaquePipe, pageFringePipe,
      objOpaquePipe, objFringePipe, objShadowPipe,
      vidOpaquePipe, vidFringePipe,
    };
  } catch (err) {
    console.warn('WebGPU unavailable', err);
    return null;
  }
}

function createShared(g: Gpu) {
  const { device } = g;
  const cap = desk.view.phone ? 6.5e6 : 9e6;
  let dev = Math.min(devicePixelRatio || 1, 2);
  const cssH = desk.view.phone ? desk.view.docH : desk.view.h;
  if (desk.view.w * cssH * dev * dev > cap) dev = Math.sqrt(cap / (desk.view.w * cssH));
  dev = Math.min(dev, device.limits.maxTextureDimension2D / Math.max(desk.view.w, cssH));
  const CW = Math.round(desk.view.w * dev), CH = Math.round(cssH * dev);
  dev = CW / desk.view.w;
  desk.view.dpr = dev;
  canvas.width = CW; canvas.height = CH;
  canvas.style.height = cssH + 'px';
  const tex = (format: GPUTextureFormat, usage: number) => device.createTexture({ size: [CW, CH], format, usage });
  const forceOut = device.createBuffer({ size: FORCE_BYTES, usage: SB.STORAGE | 0x04 });
  const forceRead = [0, 1].map(() => device.createBuffer({ size: FORCE_BYTES, usage: 0x01 | SB.COPY_DST }));
  return { CW, CH, dev, cssH, paper: tex('rg8unorm', 0x04 | 0x10), depth: tex('depth24plus', 0x10), forceOut, forceRead, forceBusy: [false, false] };
}

function createSim(g: Gpu, page: number) {
  const { device } = g;
  const { CW, CH, dev, cssH } = desk.shared!;
  const res = simRes();
  const W = Math.round(desk.view.w * res), H = Math.round(cssH * res), dpr = W / desk.view.w;
  const tex = (w: number, h: number, format: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format, usage });
  const TU = { COPY_DST: 0x02, TEXTURE: 0x04, STORAGE: 0x08, RENDER: 0x10 };
  const trail = [0, 1].map(() => tex(W, H, 'rgba16float', TU.TEXTURE | TU.STORAGE));
  const gap = [0, 1].map(() => tex(W, H, 'rgba16float', TU.TEXTURE | TU.STORAGE));
  const EW = Math.ceil(W / 2), EH = Math.ceil(H / 2);
  const etex = [0, 1].map(() => tex(EW, EH, 'r32float', TU.TEXTURE | TU.STORAGE));
  const dep = device.createBuffer({ size: W * H * 16, usage: SB.STORAGE });
  const ref = refAgents(desk.view.w, cssH), n = Math.round(ref * Q.tier.cap);
  const origin = page * desk.view.w;
  const [ir, ig, ib] = absorbance(hexRGB(STYLE[PAGE_NAMES[page]].ink));
  const init = new Float32Array(n * 8);
  for (let i = 0, o = 0; i < n; i++, o += 8) {
    init[o] = Math.random() * W; init[o + 1] = Math.random() * H;
    init[o + 2] = Math.random() * 6.2832; init[o + 3] = 0;
    init[o + 4] = ir; init[o + 5] = ig; init[o + 6] = ib; init[o + 7] = 0;
  }
  const agents = device.createBuffer({ size: init.byteLength, usage: SB.STORAGE | SB.COPY_DST });
  device.queue.writeBuffer(agents, 0, init);

  const mask = tex(CW, CH, 'rgba8unorm', TU.TEXTURE | TU.COPY_DST | TU.RENDER);
  const mc = new OffscreenCanvas(CW, CH), mx = mc.getContext('2d')!;
  mx.fillStyle = '#000'; mx.fillRect(0, 0, CW, CH);
  mx.globalCompositeOperation = 'lighter';
  if (page === 0) {
    const ns = getComputedStyle(nameEl);
    mx.font = `${ns.fontWeight} ${desk.nameBox!.size * dev}px Inter`;
    mx.letterSpacing = `${parseFloat(ns.letterSpacing) * dev}px`;
    const drawName = (color: string, blur: number) => { mx.filter = blur ? `blur(${blur * dev}px)` : 'none'; mx.fillStyle = color; mx.fillText('Clark Peng', desk.nameBox!.x * dev, desk.nameBox!.baseline * dev); };
    drawName('#f00', 0);
    drawName('#00f', 10); drawName('#00f', 10);
    const sy = desk.view.phone ? scrollY : 0, sx = desk.view.phone ? 0 : cam.x - origin;
    const ts = getComputedStyle(taglineEl), node = taglineEl.firstChild as Text, range = document.createRange();
    mx.save(); mx.scale(dev, dev);
    mx.filter = 'none'; mx.letterSpacing = '0px'; mx.fillStyle = '#0f0';
    mx.font = `${ts.fontWeight} ${ts.fontSize} Inter`;
    const ascent = mx.measureText('Hg').fontBoundingBoxAscent;
    let line: { t: string; x: number; top: number } | null = null;
    const flush = () => line && mx.fillText(line.t.trimEnd(), line.x + sx, line.top + sy + ascent);
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i); range.setEnd(node, i + 1);
      const r = range.getClientRects()[0];
      if (!r) continue;
      if (!line || r.top > line.top + 2) { if (node.data[i] === ' ') continue; flush(); line = { t: '', x: r.left, top: r.top }; }
      line.t += node.data[i];
    }
    flush();
    mx.restore();
    mx.filter = `blur(${12 * dev}px)`; mx.fillStyle = '#00f';
    for (const el of [taglineEl, linksEl, regionLabel]) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      mx.beginPath(); mx.roundRect((r.left + sx - 10) * dev, (r.top + sy - 8) * dev, (r.width + 20) * dev, (r.height + 16) * dev, 10 * dev); mx.fill();
    }
  }
  device.queue.copyExternalImageToTexture({ source: mc }, { texture: mask }, [CW, CH]);

  const bg = (pipe: GPUComputePipeline, entries: GPUBindingResource[]) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.map((r, i) => ({ binding: i, resource: r })) });
  const U0 = { buffer: g.uniform };
  const view_ = (t: GPUTexture) => t.createView();
  return {
    page, origin, W, H, EW, EH, n, ref, dpr, trail, gap, etex, dep, agents, mask, parity: 0, t: 0, warm: 0,
    gapBG: [0, 1].map((p) => bg(g.gapPipe, [U0, view_(gap[p]), view_(gap[1 - p])])),
    eBG: [0, 1].map((p) => bg(g.ePipe, [U0, view_(etex[p]), view_(etex[1 - p]), view_(gap[1 - p])])),
    agentBG: [0, 1].map((p) => bg(g.agentPipe, [U0, { buffer: agents }, { buffer: dep }, view_(trail[p]), view_(etex[1 - p]), view_(gap[1 - p])])),
    diffuseBG: [0, 1].map((p) => bg(g.diffusePipe, [U0, { buffer: dep }, view_(trail[p]), view_(trail[1 - p])])),
    forceBG: [0, 1].map((p) => bg(g.forcePipe, [U0, view_(trail[1 - p]), { buffer: desk.shared!.forceOut }])),
  };
}
return { initGpu, createShared, createSim, Q, simRes };
}
