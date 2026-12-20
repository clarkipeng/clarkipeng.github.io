import { currentDesk, type Desk } from './state.ts';
import { REF_W, REF_H, PAGE_NAMES, hexRGB } from './tunables.ts';
import { GRAIN_WGSL, GAP_WGSL, E_WGSL, DIFFUSE_WGSL, FORCE_WGSL, PAGE_WGSL, LIGHT_WGSL, POST_WGSL, objWGSL } from './wgsl.ts';
import { NCH } from './chips.ts';
import { createChipRenderer } from './chip-render.ts';

export type Gpu = NonNullable<Awaited<ReturnType<Desk['initGpu']>>>;
export type Shared = ReturnType<Desk['createShared']> & { label?: { hw: number; hh: number }; labelUV?: number[][]; atlas?: GPUTexture; objBG?: GPUBindGroup; objEntries?: GPUBindGroupEntry[]; bgAtlas?: GPUTexture; lightBG?: GPUBindGroup; postBG?: GPUBindGroup; vidTrcCalibrated?: boolean; vidTrcFix?: number };
export type Sim = ReturnType<Desk['createSim']> & { pageBG?: GPUBindGroup[]; bgAtlas?: GPUTexture; gapDirty?: number; prevChips?: number; prevCards?: number };

type Quality = { tier: { name: string; cap: number } };

export const FORCE_BYTES = NCH * 17 * 16;

export function mountGpu() {
const desk = currentDesk();
const { reduced, T, canvas, AGENT_WGSL, nameEl, cam, taglineEl, linksEl, regionLabel, absorbance, STYLE } = desk;
desk.gpu = null; desk.sim = null; desk.adminSync = null;
desk.dealing = !reduced;
const Q: Quality = { tier: { name: 'high', cap: 1 } };

function deviceTier() {
  const cores = navigator.hardwareConcurrency || 4, mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 4;
  const phone = matchMedia('(pointer: coarse)').matches || desk.view.phone;
  if (phone || mem <= 4 || cores <= 4) return { name: 'low', cap: 0.35 };
  if (cores >= 8 && mem >= 8) return { name: 'high', cap: 1 };
  return { name: 'mid', cap: 0.6 };
}
const refAgents = (cssW: number, cssH: number) => Math.max(6000, Math.round((T.agents * cssW * cssH * (T.res / 0.5) ** 2) / (REF_W * REF_H)));
const SB = { STORAGE: 0x80, COPY_DST: 0x08, UNIFORM: 0x40 };

async function initGpu() {
  if (!navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || adapter.info?.isFallbackAdapter || (adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter) return null;
    const device = await adapter.requestDevice({
      requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize },
    });
    Q.tier = deviceTier();
    const ctx = canvas.getContext('webgpu')!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    const srgbFmt = `${format}-srgb` as GPUTextureFormat;
    ctx.configure({ device, format, viewFormats: [srgbFmt], alphaMode: 'opaque' });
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
      { binding: 4, visibility: 0x2, sampler: { type: 'filtering' } },
    ];
    const objBGL = bgl(objEntries);
    const vidBGL = bgl([...objEntries, { binding: 5, visibility: 0x2, externalTexture: {} }, { binding: 6, visibility: 0x2, externalTexture: {} }]);
    const pageLayout = device.createPipelineLayout({ bindGroupLayouts: [pageBGL] });
    const objLayout = device.createPipelineLayout({ bindGroupLayouts: [objBGL] });
    const vidLayout = device.createPipelineLayout({ bindGroupLayouts: [vidBGL] });
    const pipe3D = (layout: GPUPipelineLayout, m: GPUShaderModule, vs: string, fs: string, depthWriteEnabled: boolean, blend?: GPUBlendState) =>
      device.createRenderPipelineAsync({
        layout,
        vertex: { module: m, entryPoint: vs, constants: { viewMode: desk.studio ? 1 : 0 } },
        fragment: {
          module: m,
          entryPoint: fs,
          targets: [
            { format: srgbFmt, blend, writeMask: blend ? 0x7 : 0xf },
            { format: desk.studio ? 'rgba8unorm' : 'rg8unorm', writeMask: blend ? 0x0 : 0xf },
          ],
        },
        depthStencil: { format: 'depth24plus', depthWriteEnabled, depthCompare: 'less' },
      });
    const uniform = device.createBuffer({ size: desk.U.byteLength, usage: SB.UNIFORM | SB.COPY_DST });
    const postUniform = device.createBuffer({ size: 224, usage: SB.UNIFORM | SB.COPY_DST });
    const lightBGL = bgl([
      { binding: 0, visibility: 0x2, buffer: { type: 'uniform' } },
    ]);
    const postBGL = bgl([
      { binding: 0, visibility: 0x2, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 2, visibility: 0x2, texture: { sampleType: 'depth' } },
      { binding: 3, visibility: 0x2, texture: { sampleType: 'float' } },
      { binding: 4, visibility: 0x2, sampler: { type: 'filtering' } },
      { binding: 5, visibility: 0x2, texture: { sampleType: 'float' } },
    ]);
    const pageMod = mod(PAGE_WGSL), objMod = mod(objWGSL(false)), vidMod = mod(objWGSL(true)), grainMod = mod(GRAIN_WGSL);
    const lightMod = mod(LIGHT_WGSL), postMod = mod(POST_WGSL);
    const grainP = device.createRenderPipelineAsync({ layout: 'auto', vertex: { module: grainMod, entryPoint: 'vs' }, fragment: { module: grainMod, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] } });
    const lightP = device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [lightBGL] }),
      vertex: { module: lightMod, entryPoint: 'vsQuad' },
      fragment: { module: lightMod, entryPoint: 'fsLight', targets: [{ format: 'rgba16float' }] },
    });
    const postP = device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [postBGL] }),
      vertex: { module: postMod, entryPoint: 'vsQuad' },
      fragment: { module: postMod, entryPoint: 'fsPost', targets: [{ format: srgbFmt }] },
    });
    const [
      gapPipe, ePipe, agentPipe, diffusePipe, forcePipe,
      pageOpaquePipe, pageFringePipe,
      objOpaquePipe, objFringePipe, objShadowPipe,
      vidOpaquePipe, vidFringePipe,
      grainPipe, lightPipe, postPipe, chipR, studioRender,
    ] = await Promise.all([
      comp(GAP_WGSL), comp(E_WGSL), comp(AGENT_WGSL), comp(DIFFUSE_WGSL), comp(FORCE_WGSL),
      pipe3D(pageLayout, pageMod, 'vsPage', 'fsPage', true),
      pipe3D(pageLayout, pageMod, 'vsPage', 'fsPage', false, alphaBlend),
      pipe3D(objLayout, objMod, 'vsObj', 'fsObj', true),
      pipe3D(objLayout, objMod, 'vsObj', 'fsObj', false, alphaBlend),
      pipe3D(objLayout, objMod, 'vsObj', 'fsObj', false, shdBlend),
      pipe3D(vidLayout, vidMod, 'vsObj', 'fsObj', true),
      pipe3D(vidLayout, vidMod, 'vsObj', 'fsObj', false, alphaBlend),
      grainP, lightP, postP, createChipRenderer(device, srgbFmt),
      desk.studio ? import('./studio-render.ts').then(m => m.createStudioRenderer(desk.studio!, device, srgbFmt, uniform, pageLayout, pageMod, objLayout, objMod)) : null,
    ]);
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const wrapSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    device.lost.then((i) => {
      if (!desk.dead && i.reason !== 'destroyed') {
        console.warn('WebGPU device lost, recovering...', i.message);
        void desk.recoverGpu?.();
      }
    });
    return {
      device, ctx, format, srgbFmt, studioRender, uniform, postUniform, sampler, wrapSampler, chipR, pageBGL, objBGL, vidBGL, lightBGL, postBGL,
      gapPipe, ePipe, agentPipe, diffusePipe, forcePipe, grainPipe, lightPipe, postPipe,
      pageOpaquePipe, pageFringePipe,
      objOpaquePipe, objFringePipe, objShadowPipe,
      vidOpaquePipe, vidFringePipe,
    };
  } catch (err) {
    console.warn('WebGPU unavailable', err);
    return null;
  }
}

function createShared(g: Gpu, prevPaper?: GPUTexture) {
  const { device, srgbFmt } = g;
  const cap = desk.view.phone ? 5.5e6 : 6.0e6;
  let dev = desk.studio ? 2 : Math.min(devicePixelRatio || 1, 2);
  const cssH = desk.view.phone ? desk.view.docH : desk.view.h;
  if (desk.view.w * cssH * dev * dev > cap) dev = Math.sqrt(cap / (desk.view.w * cssH));
  const maxDim = device.limits.maxTextureDimension2D;
  dev = Math.min(dev, maxDim / Math.max(desk.view.w, cssH));
  const CW = Math.min(maxDim, Math.round(desk.view.w * dev)), CH = Math.min(maxDim, Math.round(cssH * dev));
  dev = CW / desk.view.w;
  desk.view.dpr = dev;
  canvas.width = CW; canvas.height = CH;
  canvas.style.height = cssH + 'px';
  const tex = (format: GPUTextureFormat, usage: number) => device.createTexture({ size: [CW, CH], format, usage });
  const LW = Math.max(1, Math.ceil(CW / (2 * dev))), LH = Math.max(1, Math.ceil(CH / (2 * dev)));
  const paper = prevPaper ?? device.createTexture({ size: [512, 512], format: 'rgba8unorm', usage: 0x04 | 0x10 });
  const scene = device.createTexture({ size: [CW, CH], format: g.format, viewFormats: [srgbFmt], usage: 0x04 | 0x10 });
  const mat = tex(desk.studio ? 'rgba8unorm' : 'rg8unorm', 0x04 | 0x10), depth = tex('depth24plus', 0x04 | 0x10);
  const light = device.createTexture({ size: [LW, LH], format: 'rgba16float', usage: 0x04 | 0x10 });
  const forceOut = device.createBuffer({ size: FORCE_BYTES, usage: SB.STORAGE | 0x04 });
  const forceRead = [0, 1].map(() => device.createBuffer({ size: FORCE_BYTES, usage: 0x01 | SB.COPY_DST }));
  return {
    CW, CH, LW, LH, dev, cssH, paper, paperReady: !!prevPaper, scene, mat, depth, light,
    paperView: paper.createView(), sceneSrgbView: scene.createView({ format: srgbFmt }), matView: mat.createView(), depthView: depth.createView(),
    lightView: light.createView(),
    forceOut, forceRead, forceBusy: [false, false],
  };
}

function createSim(g: Gpu, page: number) {
  const { device } = g;
  const { CW, CH, dev, cssH } = desk.shared!;
  const maxDim = device.limits.maxTextureDimension2D;
  const maxBuf = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize);
  const maxWg = device.limits.maxComputeWorkgroupsPerDimension;
  let res = Math.min(T.res, maxDim / Math.max(desk.view.w, cssH));
  const maxPixels = Math.min(Math.floor(maxBuf / 4), 1.6e6);
  if (desk.view.w * cssH * res * res > maxPixels) res = Math.sqrt(maxPixels / (desk.view.w * cssH));
  const W = Math.max(1, Math.min(maxDim, Math.round(desk.view.w * res)));
  const H = Math.max(1, Math.min(maxDim, Math.floor(maxPixels / W), Math.round(cssH * res))), dpr = W / desk.view.w;
  const tex = (w: number, h: number, format: GPUTextureFormat, usage: number) => device.createTexture({ size: [w, h], format, usage });
  const TU = { COPY_DST: 0x02, TEXTURE: 0x04, STORAGE: 0x08, RENDER: 0x10 };
  const trail = [0, 1].map(() => tex(W, H, 'rgba16float', TU.TEXTURE | TU.STORAGE | GPUTextureUsage.COPY_SRC));
  const gap = [0, 1].map(() => tex(W, H, 'rgba16float', TU.TEXTURE | TU.STORAGE | GPUTextureUsage.COPY_SRC));
  const EW = Math.ceil(W / 2), EH = Math.ceil(H / 2);
  const etex = [0, 1].map(() => tex(EW, EH, 'rgba16float', TU.TEXTURE | TU.STORAGE | GPUTextureUsage.COPY_SRC));
  const dep = device.createBuffer({ size: W * H * 4, usage: SB.STORAGE | GPUBufferUsage.COPY_SRC });
  const ref = refAgents(desk.view.w, cssH);
  const n = Math.min(Math.floor(maxBuf / 16), maxWg * 128, Math.max(6000, Math.round(T.agents * 1.9)), Math.round(ref * Q.tier.cap));
  const origin = page * desk.view.w;
  const [ir, ig, ib] = absorbance(hexRGB(STYLE[PAGE_NAMES[page]].ink));
  const f32Tmp = new Float32Array(1), u32Tmp = new Uint32Array(f32Tmp.buffer);
  const toF16 = (v: number) => {
    f32Tmp[0] = v; const x = u32Tmp[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
    return e <= 0 ? s : e >= 31 ? s | 0x7bff : s | (e << 10) | (m >>> 13);
  };
  const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const packedInk0 = (u8(ir / 3.2) | (u8(ig / 3.2) << 8) | (u8(ib / 3.2) << 16) | (u8(0.08) << 24)) >>> 0;
  const ntx = Math.max(1, Math.round(Math.sqrt((n / 64) * (W / Math.max(H, 1)))));
  const nty = Math.max(1, Math.round(n / (64 * ntx))), nTiles = ntx * nty;
  const initBuf = new ArrayBuffer(n * 16), fInit = new Float32Array(initBuf), uInit = new Uint32Array(initBuf);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const tid = Math.min(nTiles - 1, Math.floor((i * nTiles) / n));
    const tx = tid % ntx, ty = Math.floor(tid / ntx);
    fInit[o] = ((tx + Math.random()) / ntx) * W;
    fInit[o + 1] = ((ty + Math.random()) / nty) * H;
    uInit[o + 2] = toF16((Math.random() - 0.5) * 6.2831853);
    uInit[o + 3] = packedInk0;
  }
  const agents = device.createBuffer({ size: initBuf.byteLength, usage: SB.STORAGE | SB.COPY_DST | GPUBufferUsage.COPY_SRC });
  device.queue.writeBuffer(agents, 0, initBuf);

  let mask: GPUTexture;
  let maskW = 1, maskH = 1;
  if (page === 0) {
    const sy = desk.view.phone ? scrollY : 0, sx = desk.view.phone ? 0 : cam.x - origin;
    let maxCssY = desk.nameBox!.baseline + desk.nameBox!.size * 0.4 + 100;
    let maxCssX = desk.nameBox!.x + desk.nameBox!.size * 6.5 + 100;
    for (const el of [taglineEl, linksEl, ...(desk.view.phone ? [regionLabel] : [])]) {
      const r = el.getBoundingClientRect();
      if (r.width > 0) {
        maxCssY = Math.max(maxCssY, r.bottom + sy + 96);
        maxCssX = Math.max(maxCssX, r.right + sx + 96);
      }
    }
    maskW = Math.max(1, Math.min(CW, Math.ceil(maxCssX * dev)));
    maskH = Math.max(1, Math.min(CH, Math.ceil(maxCssY * dev)));
    mask = tex(maskW, maskH, 'rgba8unorm', TU.TEXTURE | TU.COPY_DST | TU.RENDER);
    const mc = new OffscreenCanvas(maskW, maskH), mx = mc.getContext('2d')!;
    mx.fillStyle = '#000'; mx.fillRect(0, 0, maskW, maskH);
    mx.globalCompositeOperation = 'lighter';
    const ns = getComputedStyle(nameEl);
    mx.font = `${ns.fontWeight} ${desk.nameBox!.size * dev}px Inter`;
    mx.letterSpacing = `${parseFloat(ns.letterSpacing) * dev}px`;
    const drawName = (color: string, blur: number) => { mx.filter = blur ? `blur(${blur * dev}px)` : 'none'; mx.fillStyle = color; mx.fillText('Clark Peng', desk.nameBox!.x * dev, desk.nameBox!.baseline * dev); };
    drawName('#f00', 0);
    drawName('rgba(0, 0, 255, 0.55)', 14); drawName('rgba(0, 0, 255, 0.45)', 30);
    const ts = getComputedStyle(taglineEl), node = taglineEl.firstChild as Text, range = document.createRange();
    const tagLines: { t: string; x: number; top: number }[] = [];
    mx.save(); mx.scale(dev, dev);
    mx.filter = 'none'; mx.letterSpacing = '0px'; mx.fillStyle = '#0f0';
    mx.font = `${ts.fontWeight} ${ts.fontSize} Inter`;
    const ascent = mx.measureText('Hg').fontBoundingBoxAscent;
    let line: { t: string; x: number; top: number } | null = null;
    const flush = () => {
      if (!line) return;
      const t = line.t.trimEnd();
      mx.fillText(t, line.x + sx, line.top + sy + ascent);
      tagLines.push({ t, x: line.x + sx, top: line.top + sy + ascent });
    };
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i); range.setEnd(node, i + 1);
      const r = range.getClientRects()[0];
      if (!r) continue;
      if (!line || r.top > line.top + 2) { if (node.data[i] === ' ') continue; flush(); line = { t: '', x: r.left, top: r.top }; }
      line.t += node.data[i];
    }
    flush();
    for (const [blurPx, alpha] of [[12, 0.48], [26, 0.42]] as const) {
      mx.filter = `blur(${blurPx * dev}px)`;
      mx.fillStyle = `rgba(0, 0, 255, ${alpha})`;
      mx.strokeStyle = `rgba(0, 0, 255, ${alpha})`;
      mx.lineWidth = 14;
      mx.lineJoin = 'round';
      for (const l of tagLines) {
        mx.strokeText(l.t, l.x, l.top);
        mx.fillText(l.t, l.x, l.top);
      }
      for (const el of [linksEl, regionLabel]) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        mx.beginPath(); mx.roundRect(r.left + sx - 6, r.top + sy - 4, r.width + 12, r.height + 8, 14); mx.fill();
      }
    }
    mx.restore();
    device.queue.copyExternalImageToTexture({ source: mc }, { texture: mask }, [maskW, maskH]);
  } else {
    mask = tex(1, 1, 'rgba8unorm', TU.TEXTURE | TU.COPY_DST);
    device.queue.writeTexture({ texture: mask }, new Uint8Array(4), { bytesPerRow: 4 }, [1, 1]);
  }

  return bindSim(g, desk.shared!, { page, origin, W, H, EW, EH, n, ref, dpr, trail, gap, etex, dep, agents, mask, maskW, maskH, parity: 0, t: 0, warm: 0, gapDirty: 3 });
}
return { initGpu, createShared, createSim, Q };
}

type Fields = {
  page: number; origin: number; W: number; H: number; EW: number; EH: number; n: number; ref: number; dpr: number;
  trail: GPUTexture[]; gap: GPUTexture[]; etex: GPUTexture[]; dep: GPUBuffer; agents: GPUBuffer; mask: GPUTexture;
  maskW: number; maskH: number; parity: number; t: number; warm: number; gapDirty: number;
};

export function bindSim(g: Gpu, shared: Shared, fields: Fields) {
  const { device } = g;
  const { trail, gap, etex, dep, agents } = fields;
  const bg = (pipe: GPUComputePipeline, entries: GPUBindingResource[]) => device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.map((r, i) => ({ binding: i, resource: r })) });
  const U0 = { buffer: g.uniform };
  const view_ = (t: GPUTexture) => t.createView();
  return {
    ...fields,
    gapBG: [0, 1].map((p) => bg(g.gapPipe, [U0, view_(gap[p]), view_(gap[1 - p])])),
    eBG: [0, 1].map((p) => bg(g.ePipe, [U0, view_(etex[p]), view_(etex[1 - p]), view_(gap[1 - p]), view_(trail[p])])),
    agentBG: [0, 1].map((p) => bg(g.agentPipe, [U0, { buffer: agents }, { buffer: dep }, view_(trail[p]), view_(etex[1 - p]), view_(gap[1 - p]), shared.lightView])),
    diffuseBG: [0, 1].map((p) => bg(g.diffusePipe, [U0, { buffer: dep }, view_(trail[p]), view_(trail[1 - p])])),
    forceBG: [0, 1].map((p) => bg(g.forcePipe, [U0, view_(trail[1 - p]), { buffer: shared.forceOut }])),
  };
}
