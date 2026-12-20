// Direct 3D potato-chip mesh & shadow renderer inside the shared depth24plus desk pass (zero offscreen tile arrays or duplicate readbacks).
import { CN, NCH, DIST, CHIP, type Body, type Chips } from './chips.ts';
import { lerp } from './tunables.ts';
import { EYE_F, NEAR } from './camera.ts';

type LookKey = 'chipGold' | 'chipShadow' | 'chipSize';
const LOOK = {
  crisp: 0.8, salt: 0.6, edge: 1.5, light: 2.5, fill: 0.6, relief: 0.3, gloss: 0.8,
  soft: 0.5, shadowH: 80, contact: 1, nibble: 0.6, stain: 0.4,
};

const BODY_VEC4 = 14, HEAD_VEC4 = 6, G = 40;
const NP = 64, NT = 4;
const LS = [0.15, 0.6];
const OLIVE_LIN = [0.36, 0.37, 0.20];

const CHIP_WGSL = /* wgsl */ `
struct Body {
  r0: vec4f, r1: vec4f, r2: vec4f, // rotation rows; w: world position (page CSS px, z height)
  c: vec4f,     // centre of mass in shape frame; w: mask layer
  s0: vec4f,    // radius, grid half size, thickness, saddle sag
  s1: vec4f,    // bowl, saddle cos and sin, tone
  h0: vec4f, h1: vec4f,
  w0: vec4f, w1: vec4f,
  f0: vec4f, f1: vec4f,
  z: vec4f,     // lowest & highest desk z, grid cell, seed
  st: vec4f,    // linear Beer-Lambert slime stain rgb, w: dye mix (0..1)
};
struct CU {
  a: vec4f,  // page W, page H, shadow margin, shadow fade height (CSS px)
  l0: vec4f, // gold, browned rim, salt, edge thickness
  l1: vec4f, // shadow, nibbled edges, slime stain, light contrast
  l2: vec4f, // light xy, crests/troughs, broad highlight
  l3: vec4f, // camera height F, shadow softening, contact shadow, edge bend
  l4: vec4f, // sky fill, eyeX, eyeY, pass mode (0 opaque, 1 fringe)
  b: array<Body, ${NCH}>,
};
@group(0) @binding(0) var<uniform> u: CU;
@group(0) @binding(1) var mask: texture_2d_array<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var noiseTex: texture_2d<f32>;
@group(0) @binding(4) var wrap: sampler;
var<private> bi: u32;

const LS = vec2f(${LS.join(', ')});
const GOLD0 = vec3f(0.90, 0.74, 0.30);
const GOLD1 = vec3f(0.80, 0.55, 0.14);
const BROWN = vec3f(0.42, 0.21, 0.06);

fn hash(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn hash2(p: vec2f) -> vec2f { return vec2f(hash(p), hash(p + vec2f(17.3, 5.1))); }
fn vnoise(p: vec2f) -> f32 { return textureSampleLevel(noiseTex, wrap, p / ${NP}.0, 0.0).r; }

fn project(p: vec3f) -> vec4f {
  let F = u.l3.x;
  let w = max(F - p.z, ${NEAR}.0);
  let cx = ((p.x * F - u.l4.y * p.z) / u.a.x) * 2.0 - w;
  let cy = w - ((p.y * F - u.l4.z * p.z) / u.a.y) * 2.0;
  return vec4f(cx, cy, 0.92 * F - 0.96 * p.z, w);
}

fn fold(p: vec2f, f: vec4f) -> vec3f {
  let w = u.l3.w; let span = u.b[bi].s0.x - f.z; let e = (dot(f.xy, p) - f.z) / span; let r = length(vec2f(e, w));
  let q1 = 0.5 * (1.0 + length(vec2f(1.0, w))); let q = 0.5 * (e + r) / q1;
  return vec3f(f.w * q * q, f.w * q * (1.0 + e / r) / (q1 * span) * f.xy);
}
fn surf(p: vec2f) -> vec3f {
  let b = &u.b[bi];
  let uu = b.s1.y * p.x + b.s1.z * p.y; let vv = -b.s1.z * p.x + b.s1.y * p.y; let R2 = b.s0.x * b.s0.x;
  let p1 = b.w0.x * p.x + b.w0.y * p.y + b.w0.w; let p2 = b.w1.x * p.x + b.w1.y * p.y + b.w1.w;
  let h = (b.s0.w * (uu * uu - vv * vv) + b.s1.x * dot(p, p)) / R2 + b.w0.z * sin(p1) + b.w1.z * sin(p2);
  let hu = 2.0 * b.s0.w * uu / R2; let hv = -2.0 * b.s0.w * vv / R2;
  let hx = b.s1.y * hu - b.s1.z * hv + 2.0 * b.s1.x * p.x / R2 + b.w0.z * b.w0.x * cos(p1) + b.w1.z * b.w1.x * cos(p2);
  let hy = b.s1.z * hu + b.s1.y * hv + 2.0 * b.s1.x * p.y / R2 + b.w0.z * b.w0.y * cos(p1) + b.w1.z * b.w1.y * cos(p2);
  return vec3f(h, hx, hy) + fold(p, b.f0) + fold(p, b.f1);
}
fn rimSd(p: vec2f) -> f32 {
  let b = &u.b[bi];
  let th = select(0.0, atan2(p.y, p.x), dot(p, p) > 1e-12); let h0 = b.h0; let h1 = b.h1;
  let r = b.s0.x * (1.0 + h0.x * cos(2.0 * th + h0.y) + h0.z * cos(3.0 * th + h0.w) + h1.x * cos(4.0 * th + h1.y) + h1.z * cos(5.0 * th + h1.w));
  return r - length(p);
}
fn field(p: vec2f) -> vec4f {
  let b = &u.b[bi];
  let N = f32(${CN});
  let st = (p + b.s0.y) / (2.0 * b.s0.y) * N - 0.5;
  let i = floor(st); let f = st - i;
  let f2 = f * f; let f3 = f2 * f;
  let w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0; let w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  let w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0; let w3 = f3 / 6.0;
  let g0 = w0 + w1; let g1 = w2 + w3;
  let h0 = (i - 1.0 + w1 / g0 + 0.5) / N; let h1 = (i + 1.0 + w3 / g1 + 0.5) / N;
  let l = i32(b.c.w);
  let a = textureSampleLevel(mask, samp, vec2f(h0.x, h0.y), l, 0.0); let c = textureSampleLevel(mask, samp, vec2f(h1.x, h0.y), l, 0.0);
  let d = textureSampleLevel(mask, samp, vec2f(h0.x, h1.y), l, 0.0); let e = textureSampleLevel(mask, samp, vec2f(h1.x, h1.y), l, 0.0);
  return g0.y * (g0.x * a + g1.x * c) + g1.y * (g0.x * d + g1.x * e);
}
struct Sd { all: f32, rim: f32, eat: f32, stain: f32 };
fn chipSd(p: vec2f) -> Sd {
  let b = &u.b[bi];
  let fl = field(p); let cell = b.z.z;
  let q = p / cell + b.z.w;
  let rag = (vnoise(q * 0.4) * 0.7 + vnoise(q * 0.9) * 0.3 - 0.5) * u.l1.y * cell * 2.0;
  let eat = (fl.r - 0.5) * 6.0 * cell + rag * (1.0 - smoothstep(0.75, 1.0, fl.r)) - fl.b * ${DIST}.0 * cell;
  let rim = rimSd(p);
  return Sd(min(rim, eat), rim, eat, fl.g);
}
fn toWorld(l: vec2f, z: f32) -> vec3f {
  let b = &u.b[bi];
  let p = vec3f(l, z) - b.c.xyz;
  return vec3f(dot(b.r0.xyz, p) + b.r0.w, dot(b.r1.xyz, p) + b.r1.w, dot(b.r2.xyz, p) + b.r2.w);
}
fn corner(vi: u32, half: f32) -> vec2f {
  return (vec2f(f32(vi % ${G + 1}u), f32(vi / ${G + 1}u)) / ${G}.0 * 2.0 - 1.0) * half;
}

struct VO { @builtin(position) pos: vec4f, @location(0) l: vec2f, @location(1) z: f32, @location(2) @interpolate(flat) i: u32 };
@vertex fn vsChip(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  let idx = ii % ${NCH}u; bi = idx;
  let b = &u.b[idx];
  let l = corner(vi, b.s0.y + 1.5);
  let lp = max(length(l), 1e-3);
  let lc = l * min(1.0, (rimSd(l) + lp) / lp);
  let sc = surf(lc);
  let fl = field(lc);
  let nl = normalize(vec3f(-sc.y, -sc.z, 1.0));
  let nz = dot(b.r2.xyz, nl);
  let sgn = clamp(nz * 4.0, -1.0, 1.0);
  let off = (fl.a - 0.5 + 0.5 * sgn * max(fl.r, 0.25)) * b.s0.z;
  let p = vec3f(l, sc.x) + nl * off - b.c.xyz;
  let w = vec3f(dot(b.r0.xyz, p) + b.r0.w, dot(b.r1.xyz, p) + b.r1.w, dot(b.r2.xyz, p) + b.r2.w);
  return VO(project(w), l, w.z, ii);
}
@vertex fn vsShadow(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  bi = ii;
  let b = &u.b[ii];
  let l = corner(vi, b.s0.y + u.a.z);
  let lp = max(length(l), 1e-3);
  let w = toWorld(l, surf(l * min(1.0, (rimSd(l) + lp) / lp)).x);
  let zFloor = select(0.05, b.z.x + 0.32, b.z.x > 0.5 && b.z.x < 12.0);
  let h = max(w.z - zFloor, 0.0);
  return VO(project(vec3f(w.xy + LS * min(h, u.a.w), zFloor)), l, h, ii);
}

struct ChipFOut { @location(0) col: vec4f, @location(1) mat: vec4f };

@fragment fn fsShadow(v: VO) -> ChipFOut {
  bi = v.i;
  let s = chipSd(v.l).all;
  let h = max(v.z, 0.0);
  if (s < -u.a.z * 1.2 || h >= u.a.w) { discard; }
  let contact = exp(-h / 2.0) * smoothstep(-(1.0 + 0.4 * h), 0.5, s);
  let ws = min(1.0 + u.l3.y * h, u.a.z);
  let soft = smoothstep(-ws, ws, s) / (1.0 + h / 20.0);
  let room = smoothstep(-u.a.z, 0.0, s) * exp(-h / 30.0);
  let fade = 1.0 - smoothstep(0.5, 1.0, h / u.a.w);
  let sh = clamp(u.l1.x * (0.55 * u.l3.z * contact + 0.6 * soft + 0.2 * room * room) * fade, 0.0, 0.85);
  if (sh < 0.003) { discard; }
  let tr = 1.0 - sh;
  return ChipFOut(vec4f(0.0, 0.0, 0.0, 1.0 - tr * tr * sqrt(max(tr, 0.0))), vec4f(0.5, 0.5, 0.0, 0.0));
}

@fragment fn fsChip(v: VO) -> ChipFOut {
  let isFringe = v.i >= ${NCH}u;
  bi = v.i % ${NCH}u;
  let b = &u.b[bi];
  let l = v.l;
  let sd = chipSd(l);
  let cover = clamp(sd.all / max(fwidth(sd.all), 0.05) + 0.5, 0.0, 1.0);
  if (!isFringe) { if (cover < 0.98) { discard; } }
  else if (cover < 0.005 || cover >= 0.98) { discard; }
  let s = surf(l);
  let nl = normalize(vec3f(-s.y, -s.z, 1.0));
  var n = vec3f(dot(b.r0.xyz, nl), dot(b.r1.xyz, nl), dot(b.r2.xyz, nl));
  if (n.z < 0.0) { n = -n; }
  let hn = smoothstep(0.0, 1.0, clamp((v.z - b.z.x) / max(b.z.y - b.z.x, 1.0), 0.0, 1.0));
  let q = l / b.z.z + b.z.w;
  var alb = mix(GOLD0, GOLD1, clamp(u.l0.x + (b.s1.w - 0.5) * 0.3, 0.0, 1.0)) * (0.9 + 0.12 * vnoise(q * 0.12) + 0.08 * vnoise(q * 0.6));
  let crisp = (1.0 - smoothstep(0.2, (1.5 + 2.0 * vnoise(q * 0.7)) * (1.0 + 2.0 * hn), sd.rim)) * (0.5 + 0.5 * vnoise(q * 1.7 + 4.0)) * u.l0.y;
  alb = mix(alb, BROWN, clamp(crisp, 0.0, 1.0) * 0.7);
  alb = mix(alb, b.st.rgb, clamp(sd.stain * (u.l1.z + 0.35 * b.st.w) * (1.0 - smoothstep(0.0, 4.5, sd.eat)) * 1.65, 0.0, 0.88));
  let wet = (1.0 - smoothstep(0.0, min(5.0 + 2.0 * vnoise(q * 0.6 + 7.0), 3.0 * b.z.z), sd.eat)) * smoothstep(0.0, 0.15, sd.stain);
  let wetCol = mix(vec3f(0.62, 0.55, 0.38), clamp(b.st.rgb * 1.15, vec3f(0.14), vec3f(0.96)), b.st.w);
  alb = mix(alb, alb * wetCol, wet * 0.8);
  let L = normalize(vec3f(u.l2.xy, 0.8)); let H = normalize(L + vec3f(0.0, 0.0, 1.0));
  let lam = dot(n, L) - L.z;
  let dl = 1.0 + u.l1.w * lam; let dk = max(1.0 - dl, 0.0);
  let f = select(1.0 - (1.0 - u.l4.x) * dk / (1.0 + dk), dl, dl > 1.0) * (1.0 - u.l2.z * (0.4 - 0.5 * hn));
  var col = alb * select(pow(vec3f(f), vec3f(0.75, 1.0, 1.4)), vec3f(f), f > 1.0);
  col += vec3f(1.0, 0.9, 0.7) * pow(max(dot(n, H), 0.0), 16.0) * 0.3 * u.l2.w * (0.4 + 0.6 * hn);
  let side = 1.0 - smoothstep(0.0, b.s0.z * sqrt(max(1.0 - n.z * n.z, 0.0)) * u.l0.w + 0.2, sd.all);
  col *= 1.0 - 0.45 * side;
  let cq = l / 4.0; let ci = floor(cq); let sp = hash2(ci + b.z.w); let dd = length((cq - ci - (0.2 + 0.6 * sp)) * 4.0);
  let salt = select(0.0, 1.0 - smoothstep(0.2, 0.75, dd), hash(ci * 1.7 + 4.2 + b.z.w) < 0.12 * u.l0.z);
  col = mix(col, vec3f(0.95, 0.92, 0.84) * (0.8 + 0.4 * lam), salt * 0.35);
  let chipLin = clamp(col, vec3f(0.0), vec3f(1.0));
  let chipGloss = clamp(0.24 + 0.44 * wet + 0.48 * salt, 0.03, 0.92);
  let blister = vec2f(vnoise(q * 0.7 + vec2f(0.35, 0.0)) - vnoise(q * 0.7 - vec2f(0.35, 0.0)),
                      vnoise(q * 0.7 + vec2f(0.0, 0.35)) - vnoise(q * 0.7 - vec2f(0.0, 0.35))) * 0.32;
  let facet = (sp - vec2f(0.5)) * (0.85 * salt);
  let nCoat = normalize(vec3f(n.xy + blister + facet, max(n.z, 0.15)));
  let nc = clamp(nCoat.xy, vec2f(-0.81), vec2f(0.81));
  let nEnc = sign(nc) * sqrt(abs(nc)) * (0.5 / 0.9) + vec2f(0.5);
  // MAT_GEL (6u): codes 194..239 (span 45), gloss in [0.03, 0.94]; hardware -srgb ROP encodes chipLin in 0 ALU cycles!
  let gCode = (194.0 + round(clamp((chipGloss - 0.03) / 0.91, 0.0, 1.0) * 45.0)) * (1.0 / 255.0);
  return ChipFOut(
    vec4f(chipLin, select(gCode, cover, isFringe)),
    vec4f(clamp(nEnc, vec2f(0.0), vec2f(1.0)), 0.0, 0.0)
  );
}`;

function valueNoise() {
  const lat = Float32Array.from({ length: NP * NP }, () => Math.random()), at = (i: number, j: number) => lat[((j + NP) % NP) * NP + ((i + NP) % NP)];
  const out = new Uint8Array(NP * NT * NP * NT), n = NP * NT, sm = (f: number) => f * f * (3 - 2 * f);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const px = (x + 0.5) / NT, py = (y + 0.5) / NT, i = Math.floor(px), j = Math.floor(py), sx = sm(px - i), sy = sm(py - j);
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sx, b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
    out[y * n + x] = Math.round((a + (b - a) * sy) * 255);
  }
  return out;
}

export async function createChipRenderer(device: GPUDevice, format: GPUTextureFormat) {
  const cm = device.createShaderModule({ code: CHIP_WGSL });
  const alphaBlend: GPUBlendState = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
  const shdBlend: GPUBlendState = { color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
  const bgl = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: 3, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 3, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 2, visibility: 3, sampler: { type: 'filtering' } },
      { binding: 3, visibility: 2, texture: { sampleType: 'float' } },
      { binding: 4, visibility: 2, sampler: { type: 'filtering' } },
    ],
  });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
  const mk = (vs: string, fs: string, blend: GPUBlendState | undefined, depthWriteEnabled: boolean) => device.createRenderPipelineAsync({
    layout, vertex: { module: cm, entryPoint: vs },
    fragment: {
      module: cm,
      entryPoint: fs,
      targets: [
        { format, blend, writeMask: blend ? 0x7 : 0xf },
        { format: 'rg8unorm', writeMask: blend ? 0x0 : 0xf },
      ],
    },
    depthStencil: { format: 'depth24plus', depthWriteEnabled, depthCompare: 'less' },
  });
  const [opaquePipe, fringePipe, shadowPipe] = await Promise.all([
    mk('vsChip', 'fsChip', undefined, true),
    mk('vsChip', 'fsChip', alphaBlend, false),
    mk('vsShadow', 'fsShadow', shdBlend, false),
  ]);
  const U = new Float32Array((HEAD_VEC4 + NCH * BODY_VEC4) * 4);
  // All three passes share a grid. Keep the original diagonal and winding at every cell.
  const indexCount = G * G * 6;
  const grid = device.createBuffer({ size: indexCount * 2, usage: GPUBufferUsage.INDEX, mappedAtCreation: true });
  const indices = new Uint16Array(grid.getMappedRange());
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const a = y * (G + 1) + x, b = a + G + 1;
    indices.set([a, a + 1, b, b, a + 1, b + 1], (y * G + x) * 6);
  }
  grid.unmap();
  const ubuf = device.createBuffer({ size: U.byteLength, usage: 0x40 | 0x08 });
  const masks = device.createTexture({ size: [CN, CN, NCH], format: 'rgba8unorm', usage: 0x04 | 0x02 });
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const noise = device.createTexture({ size: [NP * NT, NP * NT], format: 'r8unorm', usage: 0x04 | 0x02 });
  device.queue.writeTexture({ texture: noise }, valueNoise(), { bytesPerRow: NP * NT }, [NP * NT, NP * NT]);
  const wrap = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
  const bg = device.createBindGroup({
    layout: bgl,
    entries: [
      { binding: 0, resource: { buffer: ubuf } },
      { binding: 1, resource: masks.createView({ dimension: '2d-array' }) },
      { binding: 2, resource: sampler },
      { binding: 3, resource: noise.createView() },
      { binding: 4, resource: wrap },
    ],
  });
  const slots = new Map<number, number>(), bytes = new Uint8Array(CN * CN * 4);
  const CPOS = new Float64Array(3), CROT = new Float64Array(9);
  let liveCount = 0;

  function assign(bodies: Body[]) {
    const live = new Set(bodies.map((b) => b.id));
    for (const id of slots.keys()) if (!live.has(id)) slots.delete(id);
    const used = new Set(slots.values());
    for (const b of bodies) {
      if (slots.has(b.id)) continue;
      let s = 0; while (used.has(s)) s++;
      slots.set(b.id, s); used.add(s); b.dirty = true;
    }
  }

  function prepare(world: Chips, { phone, page, turnFrom, cssW, cssH, eyeX, eyeY, T }: { phone: boolean; page: number; turnFrom: number; cssW: number; cssH: number; eyeX: number; eyeY: number; T: Record<LookKey, number> }) {
    if (!world.bodies.length) { liveCount = 0; return 0; }
    const bodies = world.bodies.filter((b) => b.m > 0 && b.box && (phone || b.chip.region === page || b.chip.region === turnFrom)).slice(0, NCH);
    liveCount = bodies.length;
    if (!liveCount) return 0;
    assign(bodies);
    const L = Math.hypot(LS[0], LS[1]), M = 3 + T.chipSize * 0.3;
    U.set([
      cssW, cssH, M, LOOK.shadowH,
      T.chipGold, LOOK.crisp, LOOK.salt, LOOK.edge,
      T.chipShadow, LOOK.nibble, LOOK.stain, LOOK.light,
      -LS[0] / L, -LS[1] / L, LOOK.relief, LOOK.gloss,
      EYE_F, LOOK.soft, LOOK.contact, CHIP.bend,
      LOOK.fill, eyeX, eyeY, 0,
    ]);
    bodies.forEach((b, idx) => {
      const sl = slots.get(b.id)!, x0 = phone ? 0 : b.chip.region * cssW;
      if (b.dirty) {
        device.queue.writeTexture({ texture: masks, origin: [0, 0, sl] }, world.maskBytes(b, bytes), { bytesPerRow: CN * 4 }, [CN, CN, 1]);
        b.dirty = false;
      }
      const [lo, hi] = world.zspan(b), S = b.S;
      const dyeW = Math.min(1, b.stained * 2.2);
      const [ar, ag, ab] = b.stainAbs;
      const dye = [0.90 * Math.exp(-ar * 1.65), 0.88 * Math.exp(-ag * 1.65), 0.83 * Math.exp(-ab * 1.65)];
      const stCol = OLIVE_LIN.map((o, k) => lerp(o, dye[k], dyeW));
      world.pose(b, CPOS, CROT);
      U.set([
        CROT[0], CROT[1], CROT[2], CPOS[0] - x0,
        CROT[3], CROT[4], CROT[5], CPOS[1],
        CROT[6], CROT[7], CROT[8], CPOS[2],
        ...b.c, sl,
        S.R, S.B, S.t, S.sag,
        S.bowl, S.ca, S.sa, S.tone,
        ...S.harm, ...S.warp, ...S.folds,
        lo, hi, b.cell, (S.seed % 997) * 0.01,
        ...stCol, dyeW,
      ], (HEAD_VEC4 + idx * BODY_VEC4) * 4);
    });
    device.queue.writeBuffer(ubuf, 0, U);
    return liveCount;
  }

  function draw(pass: GPURenderPassEncoder, phase: 'opaque' | 'shadow' | 'fringe') {
    if (!liveCount) return;
    pass.setPipeline(phase === 'opaque' ? opaquePipe : phase === 'shadow' ? shadowPipe : fringePipe);
    pass.setBindGroup(0, bg);
    pass.setIndexBuffer(grid, 'uint16');
    pass.drawIndexed(indexCount, liveCount, 0, 0, phase === 'fringe' ? NCH : 0);
  }

  return { prepare, draw };
}
