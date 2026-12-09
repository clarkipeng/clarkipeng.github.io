import { MAX, LIGHT_DIR, dbg } from './tunables.ts';
import { NCH } from './chips.ts';
import { NS } from './note.ts';
import { NS_PAGE, MAX_BOXQ } from './uniforms.ts';

const COMMON = /* wgsl */ `
struct Card {
  geo: vec4f, flat: vec4f, misc: vec4f, uv: vec4f, media: vec4f, bound: vec4f,
  buv: vec4f, off: vec4f, ink: vec4f, imp: vec4f, r0: vec4f, r1: vec4f, r2: vec4f,
};
struct Sheet { h0: vec4f, h1: vec4f, nd: array<vec4f, ${NS_PAGE}> };
struct BoxQuad { c: vec4f, u: vec4f, v: vec4f, uv: vec4f };
struct G {
  a: vec4f, b: vec4f, c: vec4f, d: vec4f, e: vec4f, f: vec4f, n: vec4f, k: vec4f,
  v: vec4f, x: vec4f, y: vec4f, z: vec4f, w: vec4f, u: vec4f, st: vec4f, bg: vec4f,
  pg: vec4f, jq: vec4f, pq: vec4f, lb: vec4f, la: vec4f, lt: vec4f,
  ord: array<vec4f, ${MAX / 4}>, vu: vec4f, cards: array<Card, ${MAX}>,
  ch: vec4f, chipf: array<vec4f, ${NCH * 2}>, sh: Sheet,
  boxq: array<BoxQuad, ${MAX_BOXQ}>, noteH: vec4f, noteP: array<vec4f, ${NS + 1}>, psty: array<vec4f, 6>,
};
@group(0) @binding(0) var<uniform> g: G;

const DARK = vec3f(0.169, 0.169, 0.157);
const LIGHT_DIR = vec3f(${LIGHT_DIR.map((x) => x.toFixed(4)).join(', ')});

fn project3(p: vec3f) -> vec4f {
  let eye = g.x.yz; let F = g.x.w; let w = max(F - p.z, 40.0);
  let cx = ((p.x * F - eye.x * p.z) / max(g.st.z, 1.0)) * 2.0 - w;
  let cy = w - ((p.y * F - eye.y * p.z) / max(g.bg.w, 1.0)) * 2.0;
  return vec4f(cx, cy, 0.92 * F - 0.96 * p.z, w);
}
fn boxSd(l: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(l) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn boxEdgeN(lp: vec2f, half: vec2f, r: f32) -> vec2f {
  let qb = abs(lp) - half + vec2f(r);
  var ln = select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), qb.x > qb.y);
  if (qb.x > 0.0 && qb.y > 0.0) { ln = normalize(qb); }
  return ln * select(vec2f(-1.0), vec2f(1.0), lp >= vec2f(0.0));
}
fn cardEdgeN(c: Card, lp: vec2f) -> vec2f {
  let ln = boxEdgeN(lp, c.geo.xy, c.geo.z);
  let w = vec2f(c.r0.x * ln.x + c.r0.y * ln.y, c.r1.x * ln.x + c.r1.y * ln.y);
  let wl = length(w);
  return select(vec2f(1.0, 0.0), w / wl, wl > 1e-4);
}
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn h21(p: vec2f) -> f32 { var q = fract(p * vec2f(0.1031, 0.1030)); q += dot(q, q.yx + 33.33); return fract((q.x + q.y) * q.x); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2f(1.0, 0.0)), u.x), mix(h21(i + vec2f(0.0, 1.0)), h21(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn inked(col: vec3f, ink: vec3f, a: f32) -> vec3f { return pow(mix(pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2)), ink, a), vec3f(2.2)); }
fn srgb4(col: vec3f, a: f32) -> vec4f { return vec4f(pow(clamp(col, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)), a); }
fn cardAt(j: u32) -> u32 { return u32(g.ord[j / 4u][j % 4u]); }
fn cardWorld(c: Card, l: vec3f) -> vec3f { return vec3f(c.r0.w + dot(c.r0.xyz, l), c.r1.w + dot(c.r1.xyz, l), c.r2.w + dot(c.r2.xyz, l)); }
`;

// Surface-gap & 1-shot 3D touchdown pass: evaluates exact 3D clearance & armed landing burst across cards, peeled note chain, box, and chips.
export const GAP_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var gapSrc: texture_2d<f32>;
@group(0) @binding(2) var gapDst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let size = vec2i(g.a.xy); let p = vec2i(gid.xy);
  if (p.x >= size.x || p.y >= size.y) { return; }
  let pw = vec2f(p) + 0.5; let sw = max(g.a.w, 1e-3); let pCss = pw / sw;
  var h = 1000.0; var outAngle = 0.0; var airZ = 0.0; var landD = 1000.0; var landAngle = 0.0;
  let skirt = 26.0;
  for (var j = 0u; j < u32(g.c.w); j++) {
    let k = cardAt(j); let c = g.cards[k];
    let dp = pCss - vec2f(c.r0.w, c.r1.w);
    if (c.imp.z < 0.5 || length(dp) * sw > c.bound.x) { continue; }
    let moving = c.imp.z > 1.5;
    if (f32(k) == g.jq.w) {
      let lx = c.flat.z * dp.x + c.flat.w * dp.y; let ly = -c.flat.w * dp.x + c.flat.z * dp.y;
      let hw = g.noteH.x; let hh = g.noteH.y; let yh = g.noteH.z; let zLift = g.noteH.w;
      let dx = max(abs(lx) - hw, 0.0); let armSkirt = 64.0;
      if (dx <= armSkirt) {
        var yLo = -hh; var yHi = yh;
        if (dx <= skirt && ly >= -hh - skirt && ly <= yh + skirt) {
          let d0 = length(vec2f(dx, max(max(-hh - ly, ly - yh), 0.0)));
          if (d0 <= skirt) {
            let h0 = max(0.0, zLift) + select(0.0, 2.6 + d0 * 0.5, d0 > 0.0);
            if (h0 < h) {
              h = h0;
              let ln0 = boxEdgeN(vec2f(lx, ly - 0.5 * (-hh + yh)), vec2f(hw, max(0.5 * (yh + hh), 4.0)), 3.0);
              outAngle = atan2(c.flat.w * ln0.x + c.flat.z * ln0.y, c.flat.z * ln0.x - c.flat.w * ln0.y);
            }
          }
        }
        var nearD = 1000.0; var nearZ = 0.0; var touchD = 1000.0;
        for (var sg = 0u; sg < ${NS}u; sg++) {
          let y0 = yh + g.noteP[sg].x; let y1 = yh + g.noteP[sg + 1u].x;
          let loS = min(y0, y1); let hiS = max(y0, y1);
          yLo = min(yLo, loS); yHi = max(yHi, hiS);
          let dyS = max(max(loS - ly, ly - hiS), 0.0);
          if (dyS <= armSkirt) {
            let f = select(0.5, clamp((ly - y0) / (y1 - y0), 0.0, 1.0), abs(y1 - y0) > 1e-3);
            let zS = max(0.0, zLift + mix(g.noteP[sg].y, g.noteP[sg + 1u].y, f));
            let dS = length(vec2f(dx, dyS));
            if (dS < nearD) { nearD = dS; nearZ = zS; }
            if (dS <= skirt) {
              if (zS < 2.8 && dS < touchD) { touchD = dS; }
              let hS = zS + select(0.0, 2.6 + dS * 0.5, dS > 0.0);
              if (hS < h) { h = hS; }
            }
          }
        }
        let midY = 0.5 * (yLo + yHi); let halfY = max(0.5 * (yHi - yLo), 4.0);
        let ln = boxEdgeN(vec2f(lx, ly - midY), vec2f(hw, halfY), 3.0);
        let angN = atan2(c.flat.w * ln.x + c.flat.z * ln.y, c.flat.z * ln.x - c.flat.w * ln.y);
        if (nearD <= skirt) { outAngle = angN; }
        if (moving && nearD <= armSkirt) {
          if (nearZ >= 2.8) { airZ = max(airZ, min(nearZ, 180.0)); }
          else if (touchD < landD) { landD = touchD; landAngle = angN; }
        }
      }
    } else {
      let sc2 = max(c.misc.x * c.misc.x, 1e-3);
      let mnz = select(max(c.r2.z, 0.22), min(c.r2.z, -0.22), c.r2.z < 0.0);
      let dz = -(dp.x * c.r0.z + dp.y * c.r1.z) / mnz;
      let d3 = vec3f(dp, dz);
      let lpSim = vec2f(dot(d3, vec3f(c.r0.x, c.r1.x, c.r2.x)), dot(d3, vec3f(c.r0.y, c.r1.y, c.r2.y))) * (sw / sc2);
      let dCss = (boxSd(lpSim, c.geo.xy, c.geo.z) * c.misc.x) / sw;
      if (dCss <= skirt) {
        let zh = max(0.0, c.r2.w + dz - c.misc.z / abs(mnz));
        let wn = cardEdgeN(c, lpSim); let angC = atan2(wn.y, wn.x);
        let hCand = zh + select(0.0, 2.6 + dCss * 0.5, dCss > 0.0);
        if (hCand < h) { h = hCand; outAngle = angC; }
        if (moving) {
          if (zh >= 3.6) { airZ = max(airZ, min(zh, 180.0)); }
          else if (dCss < landD) { landD = dCss; landAngle = angC; }
        }
      }
    }
  }
  let prev = textureLoad(gapSrc, p, 0);
  for (var i = 0u; i < u32(g.ch.x); i++) {
    let cf = g.chipf[i];
    if (cf.w > 0.05 && cf.z > 0.5) {
      let dVec = pw - cf.xy; let dLen = length(dVec);
      let dCss = (dLen - cf.z * 0.5) / sw;
      if (dCss <= 22.0) {
        let zh = max(0.0, cf.w - 0.35); let landed = g.chipf[${NCH}u + i].w > 0.5;
        let angCh = select(0.0, atan2(dVec.y, dVec.x), dLen > 0.5);
        let hCand = select(max(4.0, zh), zh + 2.6 + dCss * 0.5, dCss > 0.0);
        if (hCand < h) { h = hCand; outAngle = angCh; }
        if ((!landed && zh >= 2.8) || zh >= 14.0) { airZ = max(airZ, min(zh, 160.0)); }
        else if (dCss < landD && (zh < 3.5 || (landed && prev.g >= g.x.x))) { landD = dCss; landAngle = angCh; }
      }
    }
  }
  var nextPeak = 0.0; var burst = 0.0;
  if (g.jq.z <= 0.5) {
    if (airZ >= 2.8) {
      nextPeak = max(prev.g, airZ);
    } else if (prev.g >= g.x.x && landD <= skirt) {
      let rawK = clamp(sqrt(max(prev.g - g.x.x * 0.75, 0.0) / 135.0), 0.0, 0.90);
      burst = rawK * (1.0 - smoothstep(2.0, skirt, max(landD, 0.0)));
      outAngle = landAngle;
    }
  }
  textureStore(gapDst, p, vec4f(h, nextPeak, outAngle, burst));
}`;

export const E_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var esrc: texture_2d<f32>;
@group(0) @binding(2) var edst: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var gap: texture_2d<f32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let size = vec2i(textureDimensions(esrc)); let p = vec2i(gid.xy);
  if (p.x >= size.x || p.y >= size.y) { return; }
  let c = textureLoad(esrc, p, 0).r;
  let n4 = (textureLoad(esrc, clamp(p + vec2i(1, 0), vec2i(0), size - 1), 0).r + textureLoad(esrc, clamp(p - vec2i(1, 0), vec2i(0), size - 1), 0).r
          + textureLoad(esrc, clamp(p + vec2i(0, 1), vec2i(0), size - 1), 0).r + textureLoad(esrc, clamp(p - vec2i(0, 1), vec2i(0), size - 1), 0).r) * 0.25;
  var v = mix(c, n4, 0.3) * g.e.w;
  let w = (vec2f(p) + 0.5) * 2.0; let gp = textureLoad(gap, clamp(p * 2, vec2i(0), vec2i(g.a.xy) - 1), 0);
  v += gp.a * 0.16 + select(0.0, g.y.z * exp(-abs(gp.r - 6.0) / 6.0), gp.r > 1.5 && gp.r < 22.0);
  for (var i = 0u; i < u32(g.ch.x); i++) {
    let cf = g.chipf[i]; let cv = g.chipf[${NCH}u + i];
    if (cv.w > 0.01 && cf.z > 0.5) { let dq = (w - cf.xy) / (cf.z * 0.55); v += 0.045 * cv.w * exp(-dot(dq, dq)); }
  }
  let q = (w - g.e.xy) / (40.0 * g.a.w);
  textureStore(edst, p, vec4f(min(v + g.e.z * g.y.w * exp(-dot(q, q)), 1.0), 0.0, 0.0, 1.0));
}`;

export const DIFFUSE_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> dep: array<atomic<u32>>;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba16float, write>;
var<workgroup> tile: array<vec4f, 324>;

fn sheetGrav(pSim: vec2f) -> vec2f {
  if (g.w.y < 0.5) { return vec2f(0.0); }
  let h0 = g.sh.h0;
  if (h0.z < 0.5 || h0.w <= 0.0) { return vec2f(0.0); }
  let m = dot(pSim / max(g.a.w, 1e-3) - vec2f(g.st.z, g.bg.w), h0.xy);
  if (m < 0.0 || m > h0.w + 8.0) { return vec2f(0.0); }
  var lo = 0u; var hi = ${NS_PAGE - 1}u;
  for (var it = 0u; it < 6u; it++) {
    let mid = (lo + hi) >> 1u;
    if (g.sh.nd[mid].z <= m) { lo = mid; } else { hi = mid; }
  }
  let n0 = g.sh.nd[lo]; let n1 = g.sh.nd[hi];
  let t = clamp((m - n0.z) / max(n1.z - n0.z, 1e-4), 0.0, 1.0);
  if (mix(n0.y, n1.y, t) < 0.5) { return vec2f(0.0); }
  return h0.xy * clamp(0.28 * sin(mix(n0.w, n1.w, t)), -0.35, 0.35);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let size = vec2i(g.a.xy); let origin = vec2i(wg.xy) * 16 - 1;
  for (var t = li; t < 324u; t += 256u) {
    tile[t] = textureLoad(src, (origin + vec2i(i32(t % 18u), i32(t / 18u)) + size) % size, 0);
  }
  workgroupBarrier();
  let p = vec2i(gid.xy);
  if (p.x >= size.x || p.y >= size.y) { return; }
  let lp = p - origin;
  let k = (u32(p.y) * u32(size.x) + u32(p.x)) * 4u;
  let d = vec4f(f32(atomicExchange(&dep[k], 0u)), f32(atomicExchange(&dep[k + 1u], 0u)), f32(atomicExchange(&dep[k + 2u], 0u)), f32(atomicExchange(&dep[k + 3u], 0u))) / 4096.0;
  let uGrav = sheetGrav(vec2f(p) + 0.5);
  var c = tile[u32(lp.y) * 18u + u32(lp.x)];
  if (any(uGrav != vec2f(0.0))) {
    c = vec4f(0.0);
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        c += tile[u32(lp.y + dy) * 18u + u32(lp.x + dx)] * (max(0.0, 1.0 - abs(f32(dx) + uGrav.x)) * max(0.0, 1.0 - abs(f32(dy) + uGrav.y)));
      }
    }
  }
  var blurSum = vec4f(0.0);
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) { blurSum += tile[u32(lp.y + dy) * 18u + u32(lp.x + dx)]; }
  }
  var v = mix(c, blurSum / 9.0, g.b.w) * g.b.z + d;
  if (v.a > 1.0) { v /= v.a; }
  if (g.jq.z > 0.5) { v = vec4f(0.0); }
  textureStore(dst, p, v);
}`;

// GPU -> CPU readback of the 8x8 slime-under-chip eating grid + mean ink dye per active chip.
export const FORCE_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var trail: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> fout: array<vec4f>;
var<workgroup> sA: array<vec4f, 64>;
var<workgroup> sFeed: array<f32, 64>;
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let ci = wg.x; let size = vec2i(g.a.xy);
  var trSum = vec4f(0.0); var feedVal = 0.0;
  if (f32(ci) < g.ch.x) {
    let fp = g.chipf[ci].xy + ((vec2f(f32(li % 8u), f32(li / 8u)) + 0.5) / 4.0 - 1.0) * g.chipf[${NCH}u + ci].z;
    for (var k = 0; k < 4; k++) { trSum += textureLoad(trail, clamp(vec2i(fp + vec2f(f32(k & 1), f32(k >> 1)) * 2.0 - 1.0), vec2i(0), size - 1), 0); }
    feedVal = clamp(trSum.a * 0.375, 0.0, 1.0);
  }
  sA[li] = trSum; sFeed[li] = feedVal;
  workgroupBarrier();
  if (li < 16u) {
    let b = li * 4u;
    fout[${NCH}u + ci * 16u + li] = vec4f(sFeed[b], sFeed[b + 1u], sFeed[b + 2u], sFeed[b + 3u]);
  }
  for (var st = 32u; st > 0u; st >>= 1u) {
    if (li < st) { sA[li] += sA[li + st]; }
    workgroupBarrier();
  }
  if (li == 0u) { fout[ci] = sA[0]; }
}`;

export const GRAIN_WGSL = COMMON + /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let v = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(v[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let pc = fp.xy * g.n.w / g.a.w;
  let coarse = vnoise(pc / 41.0) * 0.5 + vnoise(pc / 13.0 + 7.0) * 0.3 + vnoise(pc / 4.7 + 3.0) * 0.2;
  let r1 = vec2f(0.8 * pc.x + 0.6 * pc.y, -0.6 * pc.x + 0.8 * pc.y);
  let r2 = vec2f(0.28 * pc.x - 0.96 * pc.y, 0.96 * pc.x + 0.28 * pc.y);
  let fib = vnoise(r1 * vec2f(0.09, 1.2)) * 0.5 + vnoise(r2 * vec2f(0.07, 1.0) + 11.0) * 0.5;
  return vec4f(coarse, fib * 0.55 + vnoise(pc * 1.4) * 0.45, 0.0, 1.0);
}`;

// Deforming 3D Page Mesh pipeline: renders each page directly from its live (trail, mask, gap) as a 3D curved vertex strip mesh.
export const PAGE_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var trail: texture_2d<f32>;
@group(0) @binding(2) var mask: texture_2d<f32>;
@group(0) @binding(3) var atlas: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var paper: texture_2d<f32>;
@group(0) @binding(6) var gap: texture_2d<f32>;

struct PVO {
  @builtin(position) pos: vec4f,
  @location(0) mp: vec2f,
  @location(1) z: f32,
  @location(2) th: f32,
  @location(3) @interpolate(flat) tag: u32,
};

fn veinConc(a: f32, gain: f32, gamma: f32) -> f32 { return pow(clamp(a * gain, 0.0, 1.0), gamma); }
fn veinH(a: f32, gain: f32, gamma: f32) -> f32 { return pow(clamp(a * gain, 0.0, 1.4), mix(1.0, gamma, 0.6)); }
fn bareCol(bg: vec3f, grainAmt: f32, gr: vec2f, vq: vec2f) -> vec3f {
  return bg * (1.0 + ((gr.x - 0.5) * 0.06 + (gr.y - 0.5) * 0.045) * grainAmt / 0.16) * (1.0 - 0.04 * dot(vq, vq));
}
fn stacked(pDev: vec2f, w: f32) -> f32 {
  let u = 1.6 * g.v.w; let e = min(g.pg.x - pDev.x, g.pg.y - pDev.y);
  if (w < 0.001 || e > 4.0 * u) { return 1.0; }
  var f = 1.0;
  for (var j = 1; j <= 3; j++) {
    let out = f32(4 - j) * u - e;
    f *= 1.0 - 0.2 * exp(-max(out, 0.0) / 0.8) * smoothstep(-0.5, 0.5, out) - 0.02 * smoothstep(-0.5, 0.5, out);
  }
  return mix(1.0, f, w);
}
fn rollLight(dir: vec2f, th: f32, back: bool) -> f32 {
  let L = normalize(LIGHT_DIR); let H = normalize(L + vec3f(0.0, 0.0, 1.0));
  let n = select(1.0, -1.0, back) * vec2f(sin(th), cos(th));
  let nl = n.x * dot(L.xy, dir) + n.y * L.z; let nh = n.x * dot(H.xy, dir) + n.y * H.z;
  return 1.0 + 0.3 * (nl - L.z) + 0.07 * pow(max(nh, 0.0), 60.0) - 0.07 * pow(H.z, 60.0);
}

@vertex fn vsPage(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PVO {
  let W = g.st.z; let H = g.bg.w; let mode = ii & 15u;
  var qv = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(1.0, 1.0), vec2f(1.0, 0.0));
  if (mode == 0u) {
    let sz = min(vec2f(W, H), vec2f(240.0 * g.jq.y)); let p = vec2f(W, H) - sz + qv[vi % 6u] * sz;
    return PVO(project3(vec3f(p, -1.5)), p, -1.5, 0.0, ii);
  }
  if (mode == 6u) {
    let p = qv[vi % 6u] * vec2f(W, H);
    return PVO(project3(vec3f(p, -0.25)), p, 0.0, 0.0, ii);
  }
  let h0 = g.sh.h0; let sSpan = g.sh.h1.w; let dir = h0.xy;
  let c = max(-dir.x, 1e-4); let s = max(-dir.y, 1e-4);
  var cv = array<vec2u, 6>(vec2u(0u, 0u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(1u, 1u), vec2u(1u, 0u));
  let seg = ${NS_PAGE - 2}u - min(vi / 6u, ${NS_PAGE - 2}u);
  let corner = cv[vi % 6u]; let idx = seg + corner.x;
  let nd = g.sh.nd[idx];
  var Xp = nd.x; var Z = nd.y; var m = nd.z; let th = nd.w;
  let pad = select(0.0, 2.5, h0.z > 0.5);
  if (idx == 0u && h0.z > 0.5) { m -= pad; Xp -= pad * cos(th); Z = max(0.0, Z + pad * sin(th)); }
  let mClamped = clamp(m, 0.0, sSpan);
  let yLo = max((mClamped * c - W) / s, (-mClamped * s) / c) - pad;
  let yHi = min((mClamped * c) / s, (H - mClamped * s) / c) + pad;
  let yN = select(yLo, yHi, corner.y == 1u);
  let mp = vec2f(W + m * dir.x - yN * dir.y, H + m * dir.y + yN * dir.x);
  let wp = vec3f(W + Xp * dir.x - yN * dir.y, H + Xp * dir.y + yN * dir.x, Z);
  return PVO(project3(wp), mp, Z, th, ii);
}

@fragment fn fsPage(v: PVO, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let W = g.st.z; let H = g.bg.w; let dev = g.pg.x / max(W, 1.0);
  let mode = v.tag & 15u; let pageId = (v.tag >> 4u) & 1u;
  let sdCss = boxSd(v.mp - 0.5 * vec2f(W, H), 0.5 * vec2f(W, H), 0.0);
  let sdPx = sdCss * dev; let fw = max(fwidth(sdPx), 1.0);
  let vq = (v.pos.xy / g.pg.xy - 0.5) * vec2f(1.6, 1.2);
  let ipScreen = clamp(vec2i(v.pos.xy), vec2i(0), vec2i(g.pg.xy) - 1);
  if (mode == 0u) {
    let otherId = 1u - pageId;
    return srgb4(bareCol(g.psty[otherId * 3u].rgb, g.psty[otherId * 3u + 2u].z, textureLoad(paper, ipScreen, 0).rg, vq) * stacked(v.pos.xy, 1.0), 1.0);
  }
  let isFringe = mode == 2u || mode == 4u;
  let cov = select(select(0.0, 1.0, sdCss <= 0.0), clamp(0.5 - sdPx / fw, 0.0, 1.0), v.z > 0.15);
  if (!isFringe) { if (cov < 0.98) { discard; } }
  else if (v.z <= 0.15 || cov < 0.005 || cov >= 0.98) { discard; }

  let st0 = g.psty[pageId * 3u]; let st1 = g.psty[pageId * 3u + 1u]; let st2 = g.psty[pageId * 3u + 2u];
  let bg = st0.rgb; let opacity = st0.w; let baseInk = st1.rgb; let soft = st1.w;
  let gain = st2.x; let gamma = st2.y; let grainAmt = st2.z;
  let h0 = g.sh.h0; let h1 = g.sh.h1; let dir = h0.xy;
  let ipMat = clamp(vec2i(clamp(v.mp * dev, vec2f(0.5), g.pg.xy - 0.5)), vec2i(0), vec2i(g.pg.xy) - 1);
  let gr = textureLoad(paper, ipMat, 0).rg;

  if (!front) {
    var bc = bg * (1.0 + ((gr.x - 0.5) * 0.06 + (gr.y - 0.5) * 0.045) * grainAmt / 0.16) * 0.97;
    let dC = v.mp - vec2f(W, H);
    let lx = dot(dC, vec2f(-0.70710678, -0.70710678)); let ly = dot(dC, vec2f(0.70710678, -0.70710678));
    let lu = vec2f(ly / max(2.0 * g.lb.y, 1e-3) + 0.5, (lx - g.lb.x) / max(2.0 * g.lb.z, 1e-3) + 0.5);
    let lab = select(g.la, g.lt, mode >= 3u);
    if (all(lu > vec2f(0.0)) && all(lu < vec2f(1.0))) {
      bc = inked(bc, DARK, 0.92 * textureSampleLevel(atlas, samp, mix(lab.xy, lab.zw, lu), 0.0).a);
    }
    return srgb4(bc * rollLight(dir, v.th, true), select(1.0, cov, isFringe));
  }

  let s = g.a.w; let p = v.mp * s; let tp = 1.0 / g.a.xy;
  let m = textureLoad(mask, ipMat, 0);
  let o1 = 0.85 * s; let o = max(soft, o1 * clamp(g.w.x, 0.0, 1.0));
  let tl = textureSampleLevel(trail, samp, (p + vec2f(-o, -o)) * tp, 0.0);
  let tr = textureSampleLevel(trail, samp, (p + vec2f(o, -o)) * tp, 0.0);
  let bl = textureSampleLevel(trail, samp, (p + vec2f(-o, o)) * tp, 0.0);
  let br = textureSampleLevel(trail, samp, (p + vec2f(o, o)) * tp, 0.0);
  let t4 = 0.25 * (tl + tr + bl + br); let a = t4.a;
  let fadeIn = smoothstep(0.6, 2.6, select(g.st.w, 5.0, mode >= 3u)) * (1.0 - 0.85 * m.b) * opacity;
  var col = bareCol(bg, grainAmt, gr, vq);
  var conc = veinConc(a, gain, gamma) * (1.0 - 0.5 * grainAmt + grainAmt * gr.y) * fadeIn;
  let inkA = select(baseInk, t4.rgb / max(a, 1e-4), a > 1e-3);

  if (g.w.x > 0.001 && fadeIn > 1e-3 && max(max(tl.a, tr.a), max(bl.a, br.a)) * gain > 0.04) {
    let gh1 = textureSampleLevel(gap, samp, (p + LIGHT_DIR.xy * (4.5 * s)) * tp, 0.0).r;
    let gh2 = textureSampleLevel(gap, samp, (p + LIGHT_DIR.xy * (16.0 * s)) * tp, 0.0).r;
    let slimeOcc = max(clamp(1.0 - gh1 / 12.0, 0.0, 1.0) * 0.65, clamp(1.0 - gh2 / 44.0, 0.0, 1.0) * 0.42);
    let hc = veinH(a, gain, gamma);
    let htl = veinH(tl.a, gain, gamma); let htr = veinH(tr.a, gain, gamma);
    let hbl = veinH(bl.a, gain, gamma); let hbr = veinH(br.a, gain, gamma);
    let o2 = 3.0 * s;
    let hl = veinH(textureSampleLevel(trail, samp, (p + vec2f(-o2, 0.0)) * tp, 0.0).a, gain, gamma);
    let hr = veinH(textureSampleLevel(trail, samp, (p + vec2f(o2, 0.0)) * tp, 0.0).a, gain, gamma);
    let ht = veinH(textureSampleLevel(trail, samp, (p + vec2f(0.0, -o2)) * tp, 0.0).a, gain, gamma);
    let hb = veinH(textureSampleLevel(trail, samp, (p + vec2f(0.0, o2)) * tp, 0.0).a, gain, gamma);
    let g1 = vec2f((htr - htl) + (hbr - hbl), (hbl - htl) + (hbr - htr)) / (4.0 * max(o, o1));
    let g2 = vec2f(hr - hl, hb - ht) / (2.0 * o2);
    let gel = smoothstep(0.02, 0.22, conc);
    let nLocal = normalize(vec3f(-(0.35 * g1 + 0.65 * g2) * (g.w.x * 0.48 * s * clamp(fadeIn, 0.0, 1.0)), 1.0));
    let cTh = cos(v.th); let sTh = sin(v.th);
    let nAlong = dot(nLocal.xy, dir); let nPerp = nLocal.x * (-dir.y) + nLocal.y * dir.x;
    let normal = normalize(vec3f(dir * (nAlong * cTh + nLocal.z * sTh) + vec2f(-dir.y, dir.x) * nPerp, -nAlong * sTh + nLocal.z * cTh));
    let light = normalize(vec3f(LIGHT_DIR.xy, 0.88)); let half_dir = normalize(light + vec3f(0.0, 0.0, 1.0));
    let directVis = clamp(1.0 - slimeOcc * 1.8, 0.0, 1.0);
    let lambert = dot(normal, light) - light.z;
    let lit = max(lambert, 0.0) * directVis; let shade = max(-lambert, 0.0);
    let amp = clamp(g.w.x / 6.0, 0.0, 1.35);
    conc *= 1.0 + (0.24 * shade - 0.10 * lit) * gel * amp;
    col *= exp(-inkA * conc);
    let sheen = max(0.0, pow(max(dot(normal, half_dir), 0.0), 14.0) - pow(half_dir.z, 14.0));
    let castSh = max(htl - hc, 0.0) * clamp(0.10 * g.w.x, 0.0, 0.6) * clamp(fadeIn, 0.0, 1.0) * (0.4 + 0.6 * directVis);
    col *= (1.0 + (0.14 * lit - 0.11 * shade) * gel * amp) * (1.0 - 0.12 * castSh);
    col = mix(col, vec3f(0.98, 0.975, 0.945), directVis * smoothstep(0.08, 0.42, conc) * 0.045 * sheen * amp);
  } else {
    col *= exp(-inkA * conc);
  }
  col = inked(col * exp(-g.k.xyz * m.r * (0.93 + 0.14 * gr.y)), DARK, m.g);
  if (h0.z > 0.5) {
    if (v.z > 0.15) { col *= rollLight(dir, v.th, false); }
    else if (h1.y < 1e5) {
      let xFold = dot(v.mp - vec2f(W, H), dir);
      if (xFold > h1.y - 2.0) { col *= 1.0 - 0.22 * exp(-max(xFold - h1.y, 0.0) / (3.0 + 0.8 * max(h1.x, 1.0))); }
    }
  }
  if (mode == 6u && g.pg.w > 0.5) {
    if (h0.z > 0.5 && h1.y < 1e5) {
      let zSh = clamp(h1.x * 1.3 + 16.0, 6.0, 120.0);
      let pL = v.mp + LIGHT_DIR.xy * (0.45 * zSh);
      let xL = dot(pL - vec2f(W, H), dir);
      let blurCss = 5.0 + 0.28 * zSh;
      let inPage = 1.0 - smoothstep(-blurCss, blurCss, boxSd(pL - 0.5 * vec2f(W, H), 0.5 * vec2f(W, H), 0.0));
      let inSpan = smoothstep(h1.y - blurCss, h1.y + blurCss * 0.6, xL) * (1.0 - smoothstep(h0.w - blurCss * 0.5, h0.w + blurCss, xL));
      col *= 1.0 - 0.20 * inPage * inSpan;
    }
    col *= stacked(v.pos.xy, g.lb.w);
  }
  return srgb4(col, select(1.0, cov, isFringe));
}`;

// Unified 3D solid & shadow pipeline for cards (3D slabs with side walls), 3D card box + articulated hinged lid, and 3D sticky note strip.
export const objWGSL = (video: boolean) => COMMON + /* wgsl */ `
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var paper: texture_2d<f32>;
${video ? '@group(0) @binding(4) var vidA: texture_external;\n@group(0) @binding(5) var vidB: texture_external;' : ''}

struct OVO {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,
  @location(1) half: vec2f,
  @location(2) uv: vec2f,
  @location(3) wn: vec3f,
  @location(4) @interpolate(flat) info: vec4u,
};

fn cardDir(c: Card, d: vec3f) -> vec3f {
  return normalize(vec3f(dot(c.r0.xyz, d), dot(c.r1.xyz, d), dot(c.r2.xyz, d)));
}
fn shLocal(ux: vec3f, vy: vec3f, extraZ: f32) -> vec3f {
  return vec3f(dot(ux.xy, -LIGHT_DIR.xy), dot(vy.xy, -LIGHT_DIR.xy), extraZ);
}
fn sampleAtlas(rect: vec4f, un: vec2f, gx: vec2f, gy: vec2f) -> vec4f {
  let sp = rect.zw - rect.xy;
  return textureSampleGrad(atlas, samp, mix(rect.xy, rect.zw, un), gx * sp, gy * sp);
}
fn dropPhase(phase: u32, cov: f32) -> bool { return select(cov < 0.005 || cov >= 0.98, cov < 0.98, phase == 0u); }

@vertex fn vsObj(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> OVO {
  var empty: OVO;
  let phase = ii >> 10u; let slot = ii & 1023u;
  var qv = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(1.0, 1.0), vec2f(1.0, -1.0));
  let q = qv[vi % 6u]; let sw = max(g.a.w, 1e-3); let pad = 2.0;

  if (slot >= 256u) {
    if (g.jq.w < 0.0) { return empty; }
    let cid = u32(g.jq.w); let c = g.cards[cid];
    let hw = g.noteH.x; let hh = g.noteH.y; let yh = g.noteH.z;
    let seg = min(vi / 6u, ${NS}u); let end = select(0u, 1u, q.y > 0.0);
    var ly = select(-hh - pad, yh, end == 1u); var lz = 0.0; var th = 0.0; var matY = ly;
    if (seg > 0u) {
      let idx = seg - 1u + end; let np = g.noteP[idx]; th = np.z;
      matY = yh + (f32(idx) / f32(${NS})) * (hh - yh);
      ly = yh + np.x; lz = np.y + 0.8 * min(f32(idx) * 0.5, 1.0);
      if (idx == ${NS}u && end == 1u) { matY += pad; ly += cos(th) * pad; lz += sin(th) * pad; }
    }
    let lx = q.x * (hw + select(pad, 36.0, phase == 2u));
    var wp = cardWorld(c, vec3f(lx, ly, lz + 0.4));
    if (phase == 2u) {
      let h = max(wp.z, 0.0);
      if (seg == 0u && end == 0u) { wp.y -= 28.0 * sign(c.r1.y + 1e-4); }
      if (seg == ${NS}u && end == 1u) { wp += cardDir(c, vec3f(0.0, 32.0, 0.0)) * vec3f(1.0, 1.0, 0.0); }
      let sl = shLocal(cardDir(c, vec3f(1.0, 0.0, 0.0)), cardDir(c, vec3f(0.0, 1.0, 0.0)), 0.0);
      return OVO(project3(vec3f(wp.xy - LIGHT_DIR.xy * (0.32 * min(h, 80.0)), 0.06)), vec2f(lx, matY), vec2f(hw, hh), vec2f(h, 0.0), sl, vec4u(2u, 6u, cid, 30u));
    }
    let wn = cardDir(c, vec3f(0.0, -sin(th), cos(th)));
    return OVO(project3(wp), vec2f(lx, matY), vec2f(hw, hh), vec2f(lx / max(2.0 * hw, 1e-3) + 0.5, matY / max(2.0 * hh, 1e-3) + 0.5), wn, vec4u(phase, 6u, cid, 30u));
  }

  if (slot >= 128u) {
    let qi = slot - 128u;
    if (f32(qi) >= g.z.z) { return empty; }
    let bq = g.boxq[qi]; let kind = u32(round(bq.c.w));
    let hw = max(length(bq.u.xyz), 1e-3); let hh = max(length(bq.v.xyz), 1e-3);
    let ux = bq.u.xyz / hw; let vy = bq.v.xyz / hh;
    if (phase == 2u) {
      if (kind != 3u) { return empty; }
      let liftH = max(0.0, bq.u.w);
      let lp = q * (vec2f(hw, hh) + (54.0 + 0.45 * min(liftH, 120.0)) * max(g.u.x, 1.0));
      let wp3 = bq.c.xyz + ux * lp.x + vy * lp.y;
      return OVO(project3(vec3f(wp3.xy - LIGHT_DIR.xy * (0.30 * min(max(0.0, wp3.z), 160.0)), 0.05)), lp, vec2f(hw, hh), vec2f(liftH, bq.v.w), shLocal(ux, vy, 9.0), vec4u(2u, 3u, qi, 10u));
    }
    if (kind == 3u) { return empty; }
    let lp = q * (vec2f(hw, hh) + 1.5);
    let wn = normalize(vec3f(ux.y * vy.z - ux.z * vy.y, ux.z * vy.x - ux.x * vy.z, ux.x * vy.y - ux.y * vy.x));
    let kTag = select(select(select(3u, 7u, kind == 4u), 5u, kind == 2u), 4u, kind == 1u);
    return OVO(project3(bq.c.xyz + ux * lp.x + vy * lp.y), lp, vec2f(hw, hh), lp / (2.0 * vec2f(hw, hh)) + 0.5, wn, vec4u(phase, kTag, qi, 8u));
  }

  if (f32(slot) >= g.z.w) { return empty; }
  let cid = cardAt(slot);
  if (f32(cid) == g.jq.w || g.cards[cid].bound.w > 2.5) { return empty; }
  let c = g.cards[cid];
  let hw = c.geo.x / sw; let hh = c.geo.y / sw; let hd = c.misc.z; let rad = c.geo.z / sw;
  let radTag = u32(clamp(rad * 10.0, 0.0, 500.0));
  if (phase == 2u) {
    if (c.imp.w >= 0.995) { return empty; }
    let lp = q * (vec2f(hw, hh) + (42.0 + 48.0 * c.geo.w) * max(g.u.x, 1.0));
    let wp3 = cardWorld(c, vec3f(lp, 0.0));
    let shZ = clamp(wp3.z - 1.5, 0.04, 2.85);
    let sl = shLocal(cardDir(c, vec3f(1.0, 0.0, 0.0)), cardDir(c, vec3f(0.0, 1.0, 0.0)), 0.0);
    return OVO(project3(vec3f(wp3.xy - LIGHT_DIR.xy * (0.32 * min(max(0.0, wp3.z), 160.0)), shZ)), lp, vec2f(hw, hh), vec2f(max(0.0, c.imp.x), c.imp.w), sl, vec4u(2u, 0u, cid, radTag));
  }

  let faceId = vi / 6u; let eye = vec3f(g.x.yz, g.x.w);
  if (faceId < 2u) {
    let top = faceId == 0u; let zOff = select(-hd, hd, top);
    let wn = cardDir(c, vec3f(0.0, 0.0, select(-1.0, 1.0, top)));
    if (dot(wn, eye - cardWorld(c, vec3f(0.0, 0.0, zOff))) <= 0.0) { return empty; }
    let qf = vec2f(select(-q.x, q.x, top), q.y);
    let lp = qf * (vec2f(hw, hh) + pad);
    let un = vec2f(select(-lp.x, lp.x, top) / (2.0 * hw) + 0.5, lp.y / (2.0 * hh) + 0.5);
    return OVO(project3(cardWorld(c, vec3f(lp, zOff))), lp, vec2f(hw, hh), un, wn, vec4u(phase, faceId, cid, radTag));
  }
  if (phase == 1u || hd < 0.15) { return empty; }
  let sgn = select(-1.0, 1.0, (faceId & 1u) == 0u); let onX = faceId < 4u;
  let nLoc = select(vec3f(0.0, sgn, 0.0), vec3f(sgn, 0.0, 0.0), onX);
  let uLoc = vec3f(-nLoc.y, nLoc.x, 0.0);
  let span = max(1.0, select(hw, hh, onX) - rad * 0.35);
  let ext = select(hh, hw, onX);
  let wn = cardDir(c, nLoc);
  if (dot(wn, eye - cardWorld(c, nLoc * ext)) <= 0.0) { return empty; }
  let lPos = nLoc * ext + uLoc * (q.x * span) + vec3f(0.0, 0.0, q.y * hd);
  return OVO(project3(cardWorld(c, lPos)), vec2f(q.x * span, q.y * hd), vec2f(span, hd), q * 0.5 + 0.5, wn, vec4u(0u, 2u, cid, 0u));
}

@fragment fn fsObj(v: OVO, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let phase = v.info.x; let kind = v.info.y; let id = v.info.z; let rad = f32(v.info.w) * 0.1;
  let dev = g.pg.x / max(g.st.z, 1.0);
  let sd = boxSd(v.lp, v.half, rad);
  let fw = max(fwidth(sd), 1.0 / max(dev, 1.0));
  let fwLp = max(vec2f(fwidth(v.lp.x), fwidth(v.lp.y)), vec2f(0.35));
  let uGradX = dpdx(v.uv); let uGradY = dpdy(v.uv);

  if (phase == 2u) {
    let l = clamp(v.uv.x / 60.0, 0.0, 1.5); let ex = v.wn.z; let isBox = kind == 3u;
    let aniso = sqrt(clamp(max(fwLp.x, fwLp.y) / max(min(fwLp.x, fwLp.y), 0.2), 1.0, 6.0));
    let bNear = (1.2 + 3.0 * l) * g.u.x * aniso; let bFar = (14.0 + 22.0 * l + ex) * g.u.x * aniso;
    let dNear = boxSd(v.lp - v.wn.xy * (0.8 + 2.0 * l), v.half, rad);
    let dFar = boxSd(v.lp - v.wn.xy * (5.0 + 16.0 * l + ex), v.half, rad);
    let near = (1.0 - smoothstep(-bNear, bNear, dNear)) * select(0.11, 0.20, isBox) * exp(-l * 1.4) * g.u.y;
    let far = (1.0 - smoothstep(-bFar, bFar, dFar)) * (0.06 + 0.10 * min(l, 1.0) + select(0.0, 0.045, isBox)) * g.u.y;
    let sh = clamp((near + far) * (1.0 - v.uv.y), 0.0, 0.85);
    if (sh < 0.003) { discard; }
    return vec4f(0.0, 0.0, 0.0, 1.0 - pow(1.0 - sh, 1.0 / 2.2));
  }

  let L3 = normalize(LIGHT_DIR);
  let gr = textureLoad(paper, clamp(vec2i(v.pos.xy), vec2i(0), vec2i(g.pg.xy) - 1), 0).rg;

  if (kind == 2u) {
    var sideCol = mix(vec3f(0.80, 0.77, 0.70), vec3f(0.98, 0.96, 0.92), 0.5 + 0.5 * dot(normalize(v.wn), L3));
    if (g.cards[id].bound.w > 0.5 && g.cards[id].bound.w < 1.5) { sideCol *= vec3f(1.0, 0.95, 0.62); }
    return srgb4(sideCol, 1.0);
  }

  var cov = clamp(0.5 - sd / fw, 0.0, 1.0);
  if ((kind >= 3u && kind <= 5u) || kind == 7u) {
    let bq = g.boxq[id]; let wn = normalize(v.wn);
    let shade = 0.78 + 0.26 * max(0.0, dot(wn * select(-1.0, 1.0, front), L3));
    let un = clamp(v.uv, vec2f(0.0), vec2f(1.0));
    var col = vec3f(0.62, 0.58, 0.50);
    if (kind == 4u || kind == 5u) {
      if (kind == 5u || front) {
        let tex = sampleAtlas(bq.uv, un, uGradX, uGradY);
        if (kind == 4u) { cov *= tex.a; }
        col = pow(tex.rgb, vec3f(2.2)) * (shade / 0.94);
      }
    } else if (kind == 7u) {
      col = select(vec3f(0.80, 0.755, 0.665), vec3f(0.945, 0.92, 0.855) * (shade / 0.94), front);
      col = mix(col, select(vec3f(0.55, 0.50, 0.42), vec3f(1.0, 0.99, 0.96), front), 0.32 * (1.0 - smoothstep(0.0, 1.2, -sd)));
    } else if (!front) {
      col = mix(vec3f(0.58, 0.54, 0.46), vec3f(0.28, 0.25, 0.20), clamp(0.65 * un.x + 0.35 * un.y, 0.0, 1.0));
    } else if (wn.y > 0.45) {
      col = mix(vec3f(0.64, 0.59, 0.48), vec3f(0.41, 0.37, 0.28), un.y) * (1.0 - 0.18 * (1.0 - smoothstep(0.0, 1.2, min(v.half.y - abs(v.lp.y), v.half.x - abs(v.lp.x)))));
    } else {
      col = mix(mix(vec3f(0.97, 0.95, 0.90), vec3f(0.91, 0.88, 0.81), 0.5 * (un.x + un.y)) * (shade / 0.94), vec3f(1.0, 0.99, 0.96), 0.35 * (1.0 - smoothstep(0.0, 1.2, -sd)));
    }
    if (dropPhase(phase, cov)) { discard; }
    return srgb4(col, select(1.0, cov, phase == 1u));
  }

  let c = g.cards[id]; var soak = 0.0;
  if (c.off.x > 0.0) {
    let vEat = 0.65 * clamp(-sd / max(min(v.half.x, v.half.y), 1.0), 0.0, 1.0) + 0.35 * (0.6 * vnoise(v.lp / 9.0) + 0.4 * vnoise(v.lp / 3.0 + 5.0));
    let fEat = 1.05 * c.off.x;
    cov *= smoothstep(fEat, fEat + 0.03, vEat); soak = 1.0 - smoothstep(fEat, fEat + 0.1, vEat);
  }
  if (dropPhase(phase, cov)) { discard; }

  var un = clamp(v.uv, vec2f(0.0), vec2f(1.0));
  let isBack = kind == 1u || (kind == 6u && !front);
  if (kind == 6u && !front) { un.y = 1.0 - un.y; }
  var cc = pow(sampleAtlas(select(c.uv, c.buv, isBack), un, uGradX, uGradY).rgb, vec3f(2.2));

  ${video ? `if (!isBack && f32(id) == g.v.x && g.v.y > 0.0) {
    let mu = (un - c.media.xy) / max(c.media.zw - c.media.xy, vec2f(1e-5));
    if (all(mu >= vec2f(0.0)) && all(mu <= vec2f(1.0))) {
      let vuv = g.vu.xy + mu * g.vu.zw;
      let o = 0.25 * g.vu.zw / max((c.media.zw - c.media.xy) * 2.0 * v.half * dev, vec2f(1.0));
      var ra = vec3f(0.0); var rb = vec3f(0.0);
      for (var i = 0; i < 4; i++) {
        let t = vuv + o * vec2f(f32(i & 1) * 2.0 - 1.0, f32(i >> 1) * 2.0 - 1.0);
        ra += 0.25 * textureSampleBaseClampToEdge(vidA, samp, t).rgb;
        rb += 0.25 * textureSampleBaseClampToEdge(vidB, samp, t).rgb;
      }
      cc = mix(cc, mix(pow(clamp(ra, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), pow(clamp(rb, vec3f(0.0), vec3f(1.0)), vec3f(2.2)), clamp(g.v.z, 0.0, 1.0)), clamp(g.v.y, 0.0, 1.0));
    }
  }` : ''}

  let mu = (un - c.media.xy) / max(c.media.zw - c.media.xy, vec2f(1e-5));
  let inPhoto = !isBack && c.media.z > 0.0 && all(mu >= vec2f(0.0)) && all(mu <= vec2f(1.0));
  let cn = normalize(v.wn) * select(-1.0, 1.0, front || kind != 6u);
  if (inPhoto) {
    let ms = (c.media.zw - c.media.xy) * v.half * 2.0;
    let edge = min(min(mu.x, 1.0 - mu.x) * ms.x, min(mu.y, 1.0 - mu.y) * ms.y);
    cc *= 1.0 - 0.09 * (1.0 - smoothstep(0.0, 1.5, edge));
    let band = dot(v.lp / max(length(v.half), 1.0), vec2f(0.55, 0.83)) + 0.3 + 0.5 * c.geo.w - dot(cn.xy, vec2f(0.55, 0.83)) * 1.6;
    cc += 0.015 * exp(-band * band * 6.0) * (1.0 - cc);
  }
  let dL = dot(cn, L3);
  let shade = select(0.82 + 0.18 * abs(cn.z), (0.82 + 0.18 * (max(dL, 0.0) + 0.45 * max(-dL, 0.0))) / (0.82 + 0.18 * L3.z), kind == 6u);
  cc *= (1.0 + (gr.y - 0.5) * 0.03) * shade;
  if (c.bound.y >= 0.0) {
    let landscape = v.half.x > v.half.y;
    let fromTip = select(v.half.x + v.lp.x, v.half.y - v.lp.y, landscape);
    let alongM = select(v.lp.y, v.lp.x, landscape);
    let notchR = 15.0 * g.jq.y;
    let notchDepth = sqrt(max(0.0, notchR * notchR - alongM * alongM));
    let shIn = smoothstep(-0.5, 16.0, fromTip - c.bound.y - notchDepth * 0.92);
    cc = mix(cc, cc * vec3f(0.46, 0.43, 0.38), shIn * 0.78);
    cc = mix(cc, vec3f(1.0, 0.99, 0.96), 0.35 * (1.0 - smoothstep(0.0, 1.3, abs(fromTip))));
  }
  return srgb4(cc * exp(-1.5 * soak * min(c.ink.rgb, vec3f(1.2))), select(1.0, cov, phase == 1u));
}`;

export function mountWgsl() {
const LOAD = Math.max(0, Math.round(Number(dbg.load) || 0));
const AGENT_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> agents: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> dep: array<atomic<u32>>;
@group(0) @binding(3) var trail: texture_2d<f32>;
@group(0) @binding(4) var etex: texture_2d<f32>;
@group(0) @binding(5) var gap: texture_2d<f32>;

var<private> rs: u32;
fn rnd() -> f32 { rs = pcg(rs); return f32(rs >> 8u) / 16777216.0; }
fn wrap(p: vec2f) -> vec2f { return p - floor(p / g.a.xy) * g.a.xy; }
fn eAt(p: vec2f) -> f32 { return textureLoad(etex, clamp(vec2i(p * 0.5), vec2i(0), vec2i(textureDimensions(etex)) - 1), 0).r; }
fn dir(a: f32) -> vec2f { return vec2f(cos(a), sin(a)); }
fn toward(a: f32, b: f32, k: f32) -> f32 { return a + k * atan2(sin(b - a), cos(b - a)); }
fn cardFlatSd(k: u32, p: vec2f) -> f32 {
  let c = g.cards[k]; let q = p - c.flat.xy;
  return boxSd(vec2f(c.flat.z * q.x + c.flat.w * q.y, -c.flat.w * q.x + c.flat.z * q.y) / max(c.misc.x, 1e-3), c.geo.xy, c.geo.z) * c.misc.x;
}
const RING2 = 2.25;
fn ridgeAt(d: f32, at: f32) -> f32 { let b = (d - at) / max(g.st.y, 0.5); return exp(-b * b); }
fn food(k: u32, p: vec2f) -> f32 { let d = cardFlatSd(k, p); return max(ridgeAt(d, g.k.w), ridgeAt(d, g.k.w * RING2)); }
fn sense(p: vec2f) -> f32 {
  let wp = wrap(p); let size = vec2i(g.a.xy); let ip = clamp(vec2i(wp), vec2i(0), size - 1);
  var v = textureLoad(trail, ip, 0).a;
  let reach = g.k.w * RING2 + 3.0 * g.st.y;
  for (var j = 0u; j < u32(g.c.w); j++) {
    let k = cardAt(j);
    if (g.cards[k].misc.w > 18.0 * g.a.w) { continue; }
    if (distance(wp, g.cards[k].flat.xy) > g.cards[k].bound.x + reach) { continue; }
    v = max(v, g.d.y * food(k, wp));
  }
  for (var i = 0u; i < u32(g.ch.x); i++) {
    let cf = g.chipf[i]; let foodW = g.chipf[${NCH}u + i].w;
    if (foodW > 0.01 && cf.z > 0.5) {
      let r = (wp - cf.xy) / (cf.z * 0.5); let d2 = dot(r, r);
      if (d2 < 9.0) { v = max(v, foodW * exp(-d2)); }
    }
  }
  return v + eAt(wp) * g.f.x;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x + u32(g.pq.z);
  let nAgents = arrayLength(&agents) / 2u;
  if (i >= nAgents || f32(i) >= g.a.z) { return; }
  rs = pcg(i * 1664525u + pcg(u32(g.d.w) + 17u));
  let a = agents[2u * i]; var pos = a.xy; var ang = a.z; var puff = a.w;
  var ink = agents[2u * i + 1u].rgb;
  let nSim = u32(g.c.w); let nOrd = u32(g.z.w);
  if (g.jq.z > 0.5) {
    var best = -1.0; var bd = 1e12;
    for (var k = 0u; k < u32(g.d.z); k++) {
      if (g.cards[k].off.w >= 0.0) { continue; }
      let dd = distance(pos, g.cards[k].flat.xy);
      if (dd < bd) { bd = dd; best = f32(k); }
    }
    if (best >= 0.0) {
      agents[2u * i] = vec4f(pos, ang, -1.0 - best);
      agents[2u * i + 1u] = vec4f(g.n.xyz, 0.0);
    }
    return;
  }
  if (a.w < 0.0) {
    let c = g.cards[u32(-a.w - 1.0)];
    let since = c.off.w - f32(pcg(i ^ 0x9e3779b9u) >> 8u) / 16777216.0 * g.u.z;
    if (since < 0.0) { return; }
    puff = 0.0;
    if (since < 0.25) {
      let h = c.geo.xy * c.misc.x + vec2f(1.5 * g.a.w); let cs = c.flat.zw;
      let t = rnd() * 2.0 * (h.x + h.y); let side = select(-1.0, 1.0, rnd() < 0.5);
      var l = vec2f(h.x * side, t - 2.0 * h.x - h.y); var n = vec2f(side, 0.0);
      if (t < 2.0 * h.x) { l = vec2f(t - h.x, h.y * side); n = vec2f(0.0, side); }
      pos = wrap(c.flat.xy + vec2f(cs.x * l.x - cs.y * l.y, cs.y * l.x + cs.x * l.y));
      ang = atan2(cs.y * n.x + cs.x * n.y, cs.x * n.x - cs.y * n.y) + (rnd() - 0.5) * 1.2;
      puff = 0.42 + 0.16 * rnd();
    }
  }
  if (rnd() < g.d.x && nSim > 0u) {
    agents[2u * i] = vec4f(vec2f(rnd(), rnd()) * g.a.xy, rnd() * 6.2831853, 0.0);
    agents[2u * i + 1u] = vec4f(g.n.xyz, 0.0);
    return;
  }
  let sw = max(g.a.w, 1e-3); let gsz = vec2i(g.a.xy);
  let gp = textureLoad(gap, clamp(vec2i(pos), vec2i(0), gsz - 1), 0);
  if (gp.a > 0.02) {
    let k = min(gp.a, 1.0) * (0.8 + 0.2 * rnd());
    ang = toward(ang, gp.b + (rnd() - 0.5) * 1.2, k);
    puff = max(puff, k);
  }
  puff *= g.y.y;
  let e = eAt(pos); let sd = g.c.x; let sa = g.c.y; let turn = g.c.z * (1.0 - min(puff, 1.0));
  let f = sense(pos + dir(ang) * sd); let l = sense(pos + dir(ang - sa) * sd); let r = sense(pos + dir(ang + sa) * sd);
  if (f < l && f < r) { ang += (rnd() - 0.5) * 2.0 * turn; } else if (l > r) { ang -= turn; } else if (r > l) { ang += turn; }
  ${LOAD ? `var burn = pos.x; for (var z = 0u; z < ${LOAD}u; z++) { burn = fract(burn * 1.618 + 0.37); } ang += burn * 1e-12;` : ''}
  pos = wrap(pos + dir(ang) * g.b.x * (1.0 + g.f.y * e + g.y.x * puff));

  let pCss = pos / sw;
  let rateIn = 1.0 / max(60.0 * g.pq.x * 0.25, 1.0);
  var maxW = 0.0;
  for (var j = 0u; j < nOrd; j++) {
    let k = cardAt(j); let c = g.cards[k];
    if (c.ink.w <= 0.02 || (c.imp.z < 0.5 && c.off.x <= 0.0)) { continue; }
    let reachCss = c.bound.x / sw + 64.0;
    let dp = vec3f(pCss.x - c.r0.w, pCss.y - c.r1.w, -c.r2.w);
    if (dot(dp, dp) > reachCss * reachCss) { continue; }
    let half3 = vec3f(c.geo.x / sw, c.geo.y / sw, c.misc.z);
    let lLoc = vec3f(dot(vec3f(c.r0.x, c.r1.x, c.r2.x), dp), dot(vec3f(c.r0.y, c.r1.y, c.r2.y), dp), dot(vec3f(c.r0.z, c.r1.z, c.r2.z), dp));
    let wNear = cardWorld(c, clamp(lLoc, -half3, half3));
    let dXY = distance(pCss, wNear.xy); let dZ = max(0.0, wNear.z - 1.5);
    let w3 = c.ink.w * exp(-((dXY * dXY) / (36.0 * 36.0) + (dZ * dZ) / (5.0 * 5.0)));
    if (w3 > 0.002) {
      maxW = max(maxW, w3);
      ink = mix(ink, c.ink.rgb, clamp(w3 * (rateIn + puff * 0.75), 0.0, 1.0));
    }
  }
  let trHere = textureLoad(trail, clamp(vec2i(pos), vec2i(0), gsz - 1), 0);
  if (trHere.a > 0.06) {
    ink = mix(ink, trHere.rgb / trHere.a, 0.008 * (1.0 - maxW));
  }
  let rateOut = (1.0 - maxW) / max(60.0 * g.pq.y, 12.0);
  ink = mix(ink, g.n.xyz, clamp(rateOut, 0.0, 1.0));

  let q = vec2u(min(pos, g.a.xy - 1.0)); let at = (q.y * u32(g.a.x) + q.x) * 4u;
  let amt = g.b.y * (1.0 + 2.0 * e) * 4096.0;
  atomicAdd(&dep[at], u32(max(ink.r, 0.0) * amt)); atomicAdd(&dep[at + 1u], u32(max(ink.g, 0.0) * amt));
  atomicAdd(&dep[at + 2u], u32(max(ink.b, 0.0) * amt)); atomicAdd(&dep[at + 3u], u32(amt));
  agents[2u * i] = vec4f(pos, ang, puff);
  agents[2u * i + 1u] = vec4f(ink, 0.0);
}`;
return { AGENT_WGSL };
}
