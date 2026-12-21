import { MAX, LIGHT_DIR, dbg } from './tunables.ts';
import { NCH } from './chips.ts';
import { NS } from './note.ts';
import { NS_PAGE, MAX_BOXQ } from './uniforms.ts';
import { NEAR } from './camera.ts';

export const COMMON = /* wgsl */ `
struct Card {
  geo: vec4f, flat: vec4f, misc: vec4f, uv: vec4f, media: vec4f, bound: vec4f,
  buv: vec4f, off: vec4f, ink: vec4f, imp: vec4f, r0: vec4f, r1: vec4f, r2: vec4f, stamp: vec4f,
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
  eye: vec4f, right: vec4f, down: vec4f, forward: vec4f, sun: vec4f, lamp: vec4f, options: vec4f, aim: vec4f, weather: vec4f,
};
@group(0) @binding(0) var<uniform> g: G;

const DARK = vec3f(0.169, 0.169, 0.157);
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
const LIGHT_DIR = vec3f(${LIGHT_DIR.map((x) => x.toFixed(4)).join(', ')});

// 0 portfolio, 1 orbit, 2 sun, 3 point lamp. Both depth maps are parameterized
// on the paper plane, so depth precision and texel density are uniform on the paper.
override viewMode: u32 = 0u;
fn lightClip(p: vec3f, lamp: bool) -> vec4f {
  let source = select(g.sun, g.lamp, lamp);
  let t = p.z / source.z;
  let w = select(1.0, 1.0 - t, lamp);
  let q = (p.xy - t * source.xy - vec2f(780.0, 450.0) * w) / vec2f(1520.0, -1160.0);
  return vec4f(q, 0.85 * w - p.z / select(3400.0,1600.0,lamp), w);
}
fn project3(p: vec3f) -> vec4f {
  if (viewMode >= 2u) { return lightClip(p, viewMode == 3u); }
  if (viewMode == 1u) {
    let v = p - g.eye.xyz;
    let w = dot(v, g.forward.xyz);
    return vec4f(g.eye.w * dot(v, g.right.xyz) / g.right.w, -g.eye.w * dot(v, g.down.xyz) + g.options.w * w, w - g.down.w, w);
  }
  let eye = g.x.yz; let F = g.x.w; let w = max(F - p.z, ${NEAR}.0);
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
// How much direct light reaches the desk past whatever lies over it: 1 in the open, 0 under a resting card. h1 and h2 are
// the gap clearance 4.5 and 16 CSS px toward the key light.
fn cardLight(h1: f32, h2: f32) -> f32 {
  return clamp(1.0 - 1.8 * max(clamp(1.0 - h1 / 12.0, 0.0, 1.0) * 0.65, clamp(1.0 - h2 / 44.0, 0.0, 1.0) * 0.42), 0.0, 1.0);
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
struct FOut { @location(0) col: vec4f, @location(1) mat: vec4f };
const MAT_PAPER = 0u;
const MAT_INK = 1u;      // -12 um concave debossed & fiber-absorbed offset/letterpress ink
const MAT_PEN = 2u;      // -18 um scribed pen-nib groove / sticky-note acrylic adhesive
const MAT_GRAPHITE = 3u; // -6 um burnished semi-metallic carbon-platelet pencil tally
const MAT_TONER = 4u;    // +14 um convex fused polymer laser toner on clay-coated stock
const MAT_STAMP = 5u;    // +90 um rag stamp wafer + +28 um raised oil-varnish intaglio ridges
const MAT_GEL = 6u;      // +120 um translucent water-rich Physarum hydro-gel & oiled chips
const MAT_MYLAR = 7u;    // -180 um recessed high-IOR stretched PET Polaroid Mylar film

// Variable-range lossless 8-bit palette packing (matId in 0..7 + per-material continuous gloss) into colTex.a
const MAT_BASES = array<f32, 8>(0.0, 4.0, 46.0, 82.0, 100.0, 144.0, 194.0, 240.0);
const MAT_SPANS = array<f32, 8>(3.0, 41.0, 35.0, 17.0, 43.0, 49.0, 45.0, 15.0);
const MAT_LOS   = array<f32, 8>(0.018, 0.030, 0.030, 0.030, 0.220, 0.030, 0.030, 0.860);
const MAT_HIS   = array<f32, 8>(0.036, 0.580, 0.650, 0.560, 0.920, 0.980, 0.940, 0.980);
fn packAlpha(kind: u32, gloss: f32) -> f32 {
  let t = clamp((gloss - MAT_LOS[kind]) / (MAT_HIS[kind] - MAT_LOS[kind]), 0.0, 1.0);
  return (MAT_BASES[kind] + round(t * MAT_SPANS[kind])) * (1.0 / 255.0);
}
// Signed quadratic companding + sub-LSB IGN dither into 2-byte rg8unorm matTex (<0.001 rad precision, 50% less VRAM/BW)
fn packMat(n: vec3f, fpXY: vec2f) -> vec4f {
  let sgn = select(-1.0, 1.0, n.z >= 0.0);
  let c = clamp(n.xy * sgn, vec2f(-0.81), vec2f(0.81));
  let d2 = vec2f(
    fract(52.9829189 * fract(dot(fpXY, vec2f(0.06711056, 0.00583715)))),
    fract(52.9829189 * fract(dot(fpXY + vec2f(17.0, 31.0), vec2f(0.06711056, 0.00583715))))
  ) - vec2f(0.5);
  let enc = sign(c) * sqrt(abs(c)) * (0.5 / 0.9) + vec2f(0.5) + d2 * (1.0 / 255.0);
  return vec4f(clamp(enc, vec2f(0.0), vec2f(1.0)), 0.0, 0.0);
}
// Zero-pow exact IEC 61966-2-1 sRGB <-> linear transforms (<0.016/255 max error, 1-cycle sqrt + FMA, zero SFU log2/exp2)
fn linToSrgb(x0: vec3f) -> vec3f {
  let x = clamp(x0, vec3f(0.0), vec3f(1.0));
  let s = sqrt(x); let q = sqrt(s);
  let hi = vec3f(-0.065217) + q * 0.200763 + s * (vec3f(1.110671) - q * 0.322710) + x * 0.076540;
  return select(hi, x * 12.92, x <= vec3f(0.0031308));
}
fn srgbToLin(x0: vec3f) -> vec3f {
  let x = clamp(x0, vec3f(0.0), vec3f(1.0));
  let s = sqrt(x); let x2 = x * x;
  let hi = vec3f(0.000683) + x * 0.042041 + x2 * (vec3f(0.304652) + s * 0.668205 - x * 0.015570);
  return select(hi, x * (1.0 / 12.92), x <= vec3f(0.04045));
}
fn inked(col: vec3f, ink: vec3f, a: f32) -> vec3f { return srgbToLin(mix(linToSrgb(col), ink, a)); }
// Hardware -srgb render target view encodes linear RGB -> IEC sRGB in 0 ALU/SFU cycles while leaving .a linear!
fn srgb4(col: vec3f, a: f32) -> vec4f { return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), a); }
fn cardAt(j: u32) -> u32 { return u32(g.ord[j / 4u][j % 4u]); }
fn cardWorld(c: Card, l: vec3f) -> vec3f { return vec3f(c.r0.w + dot(c.r0.xyz, l), c.r1.w + dot(c.r1.xyz, l), c.r2.w + dot(c.r2.xyz, l)); }
fn cardNodePos(k: u32, m: u32) -> vec2f {
  let c = g.cards[k];
  let halfSim = c.geo.xy * c.misc.x;
  let h1 = f32(pcg(k * 97u + m * 31u + 5u) & 1023u) / 1023.0;
  let h2 = f32(pcg(k * 97u + m * 31u + 19u) & 1023u) / 1023.0;
  let angM = (f32(m) + 0.18 + h1 * 0.64) * 2.0943951 + f32(k) * 1.73;
  let pullShift = clamp((g.k.w / max(g.a.w, 1e-3) - 7.0) * 0.015, -0.18, 0.35);
  let radM = clamp(0.34 + 0.36 * h2 + pullShift, 0.15, 0.95);
  let loc = vec2f(cos(angM), sin(angM)) * halfSim * radM;
  return c.flat.xy + vec2f(c.flat.z * loc.x - c.flat.w * loc.y, c.flat.w * loc.x + c.flat.z * loc.y);
}
`;

// 3D lubrication / boundary-layer gap pass: evaluates clearance h(x,y) and the 2D air/slime film velocity (Couette shear + squeeze-film outflow, only where a card touches the table) across cards, peeled note chain, box, and chips.
export const GAP_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var gapSrc: texture_2d<f32>;
@group(0) @binding(2) var gapDst: texture_storage_2d<rgba16float, write>;

fn squeezeFlow(zh: f32, dz: f32, rIn: f32, dCss: f32, skirt: f32, wn: vec2f, vSim: vec2f, sw: f32, pCss: vec2f) -> vec3f {
  let landH = max(g.x.x, 6.0);
  let h0 = 2.2;
  let logR = log((max(zh - dz, 0.0) + h0) / (zh + h0));
  let jet = 0.35 + 1.15 * smoothstep(0.28, 0.78, vnoise(pCss * 0.045 + vec2f(g.st.w * 0.2, 7.3)));
  // Only a card on the table moves the film: it squeezes the slime out as it comes down and drags it as it slides. One
  // hovering, held up or lifting off leaves it be.
  let contact = 1.0 - smoothstep(0.6 * landH, 2.2 * landH, zh);
  let rawOut = rIn * (exp(0.62 * max(logR, 0.0)) - 1.0) * jet;
  let drCss = min(rawOut, max(0.0, -dCss) + 24.0) * (1.0 - smoothstep(0.0, skirt * (0.65 + 0.55 * jet), max(dCss, 0.0))) * contact;
  let shear = 0.94 * contact * smoothstep(10.0, -8.0, dCss);
  let burst = clamp(drCss / (1.5 * landH), 0.0, 1.0);
  return vec3f(vSim * shear + wn * (drCss * sw), burst);
}

var<workgroup> wgCardG: array<vec4f, 32>;
var<workgroup> wgChipG: array<vec4f, ${NCH}>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  let nSim = min(u32(g.c.w), 32u);
  let nChips = min(u32(g.ch.x), ${NCH}u);
  let sw = max(g.a.w, 1e-3);
  if (li < nSim) {
    let k = cardAt(li);
    let c = g.cards[k];
    let maxR = c.bound.x / sw + 8.0;
    wgCardG[li] = vec4f(c.r0.w, c.r1.w, select(-1.0, maxR * maxR, c.imp.z >= 0.5), f32(k));
  }
  if (li < nChips) {
    let cf = g.chipf[li];
    wgChipG[li] = vec4f(cf.xy, (cf.z * 0.5) / sw, select(-1.0, max(0.0, cf.w - 0.35), cf.w > 0.05 && cf.z > 0.5));
  }
  workgroupBarrier();
  let size = vec2i(g.a.xy); let p = vec2i(gid.xy);
  if (p.x >= size.x || p.y >= size.y) { return; }
  let pw = vec2f(p) + 0.5; let pCss = pw / sw;
  var h = 1000.0; var flow = vec2f(0.0); var burst = 0.0;
  let skirt = 32.0;
  for (var j = 0u; j < nSim; j++) {
    let wc = wgCardG[j];
    if (wc.z < 0.0) { continue; }
    let dp = pCss - wc.xy;
    if (dot(dp, dp) > wc.z) { continue; }
    let k = u32(wc.w);
    let c = g.cards[k];
    if (f32(k) == g.jq.w) {
      let lx = c.flat.z * dp.x + c.flat.w * dp.y; let ly = -c.flat.w * dp.x + c.flat.z * dp.y;
      let hw = g.noteH.x; let hh = g.noteH.y; let yh = g.noteH.z; let zLift = g.noteH.w;
      let dx = max(abs(lx) - hw, 0.0);
      if (dx <= skirt) {
        var yLo = -hh; var yHi = yh;
        if (ly >= -hh - skirt && ly <= yh + skirt) {
          let d0 = length(vec2f(dx, max(max(-hh - ly, ly - yh), 0.0)));
          if (d0 <= skirt) {
            let h0 = max(0.0, zLift) + select(0.0, 2.6 + d0 * 0.5, d0 > 0.0);
            if (h0 < h) { h = h0; }
          }
        }
        var nearD = 1000.0; var nearZ = 0.0;
        for (var sg = 0u; sg < ${NS}u; sg++) {
          let y0 = yh + g.noteP[sg].x; let y1 = yh + g.noteP[sg + 1u].x;
          let loS = min(y0, y1); let hiS = max(y0, y1);
          yLo = min(yLo, loS); yHi = max(yHi, hiS);
          let dyS = max(max(loS - ly, ly - hiS), 0.0);
          if (dyS <= skirt) {
            let f = select(0.5, clamp((ly - y0) / (y1 - y0), 0.0, 1.0), abs(y1 - y0) > 1e-3);
            let zS = max(0.0, zLift + mix(g.noteP[sg].y, g.noteP[sg + 1u].y, f));
            let dS = length(vec2f(dx, dyS));
            if (dS < nearD) { nearD = dS; nearZ = zS; }
            let hS = zS + select(0.0, 2.6 + dS * 0.5, dS > 0.0);
            if (hS < h) { h = hS; }
          }
        }
        if (nearD <= skirt) {
          let midY = 0.5 * (yLo + yHi); let halfY = max(0.5 * (yHi - yLo), 4.0);
          let ln = boxEdgeN(vec2f(lx, ly - midY), vec2f(hw, halfY), 3.0);
          let wn = vec2f(c.flat.z * ln.x - c.flat.w * ln.y, c.flat.w * ln.x + c.flat.z * ln.y);
          let prevN = textureLoad(gapSrc, clamp(vec2i(pw - c.off.yz), vec2i(0), size - 1), 0).r;
          let dzN = select(c.imp.y, clamp(nearZ - prevN, -28.0, 28.0), prevN < 250.0);
          let dSigned = select(-min(hw - abs(lx), halfY - abs(ly - midY)), nearD, nearD > 0.0);
          let rIn = max(4.0, min(hw, halfY) + min(dSigned, 0.0));
          let sf = squeezeFlow(nearZ, dzN, rIn, dSigned, skirt, wn, c.off.yz, sw, pCss);
          if (length(sf.xy) > length(flow)) { flow = sf.xy; }
          burst = max(burst, sf.z);
        }
      }
    } else {
      let sc2 = max(c.misc.x * c.misc.x, 1e-3);
      let mnz = select(max(c.r2.z, 0.22), min(c.r2.z, -0.22), c.r2.z < 0.0);
      let dzPlane = -(dp.x * c.r0.z + dp.y * c.r1.z) / mnz;
      let d3 = vec3f(dp, dzPlane);
      let lpSim = vec2f(dot(d3, vec3f(c.r0.x, c.r1.x, c.r2.x)), dot(d3, vec3f(c.r0.y, c.r1.y, c.r2.y))) * (sw / sc2);
      let dCss = (boxSd(lpSim, c.geo.xy, c.geo.z) * c.misc.x) / sw;
      if (dCss <= skirt) {
        let zh = max(0.0, c.r2.w + dzPlane - c.misc.z / abs(mnz));
        let wn = cardEdgeN(c, lpSim);
        let hCand = zh + select(0.0, 2.6 + dCss * 0.5, dCss > 0.0);
        if (hCand < h) { h = hCand; }
        let rIn = max(4.0, (min(c.geo.x, c.geo.y) * c.misc.x) / sw + min(dCss, 0.0));
        let sf = squeezeFlow(zh, c.imp.y, rIn, dCss, skirt, wn, c.off.yz, sw, pCss);
        if (length(sf.xy) > length(flow)) { flow = sf.xy; }
        burst = max(burst, sf.z);
      }
    }
  }
  for (var i = 0u; i < nChips; i++) {
    let wc = wgChipG[i];
    if (wc.w >= 0.0) {
      let dVec = pw - wc.xy; let dCss = length(dVec) / sw - wc.z;
      if (dCss <= 16.0) {
        let zh = wc.w;
        let hCand = select(max(4.0, zh), zh + 2.6 + dCss * 0.5, dCss > 0.0);
        if (hCand < h) { h = hCand; }
        if (dCss < 2.0) {
          let cv = g.chipf[${NCH}u + i];
          if (dot(cv.xy, cv.xy) > 0.01) {
            let drag = cv.xy * (0.55 * smoothstep(2.0, -4.0, dCss));
            if (length(drag) > length(flow)) { flow = drag; }
          }
        }
      }
    }
  }
  if (g.jq.z > 0.5) { flow = vec2f(0.0); burst = 0.0; }
  textureStore(gapDst, p, vec4f(h, flow.x, flow.y, min(burst, 1.0)));
}`;

export const E_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var esrc: texture_2d<f32>;
@group(0) @binding(2) var edst: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var gap: texture_2d<f32>;
@group(0) @binding(4) var trail: texture_2d<f32>;
var<workgroup> wNodes: array<vec4f, 80>;
var<workgroup> wNodeN: atomic<u32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let size = vec2i(textureDimensions(esrc));
  let sw = max(g.a.w, 1e-3);
  if (li == 0u) { atomicStore(&wNodeN, 0u); }
  workgroupBarrier();
  let tileCenter = (vec2f(wg.xy) * 8.0 + 4.0) * 2.0;
  let nSimF = min(u32(g.c.w), 20u);
  if (li < nSimF * 3u) {
    let j = li / 3u; let m = li % 3u; let k = cardAt(j);
    let cd = g.cards[k];
    if (cd.bound.w < 2.5) {
      let np = cardNodePos(k, m);
      let nodeRad = max(16.0 * max(g.st.y / (3.5 * sw), 0.45), 4.0) * sw;
      if (distance(np, tileCenter) <= nodeRad * 2.9 + 24.0) {
        let zCss = cd.misc.w / sw;
        let edgeGain = clamp(g.d.y / 0.55, 0.0, 3.5);
        let motBoost = clamp(length(cd.off.yz) * 0.35, 0.0, 0.45);
        let amp = edgeGain * (0.98 + 0.35 * cd.ink.w + motBoost) * exp(-zCss / max(2.2 * g.x.x, 14.0));
        if (amp > 0.01) {
          let slot = atomicAdd(&wNodeN, 1u);
          if (slot < 80u) { wNodes[slot] = vec4f(np, amp, -1.0 / nodeRad); }
        }
      }
    }
  } else if (li >= 60u && li < 60u + min(u32(g.ch.x), 4u)) {
    let ci = li - 60u;
    let cf = g.chipf[ci]; let foodW = g.chipf[${NCH}u + ci].w;
    if (foodW > 0.01 && cf.z > 0.5) {
      let rad = max(cf.z * 0.5, 4.0);
      if (distance(cf.xy, tileCenter) <= rad * 1.65 + 24.0) {
        let slot = atomicAdd(&wNodeN, 1u);
        if (slot < 80u) { wNodes[slot] = vec4f(cf.xy, foodW * 1.15, 1.0 / rad); }
      }
    }
  }
  // Handle remaining chips 4..11 via threads 0..7 after first check
  if (li < 8u && 4u + li < min(u32(g.ch.x), ${NCH}u)) {
    let ci = 4u + li;
    let cf = g.chipf[ci]; let foodW = g.chipf[${NCH}u + ci].w;
    if (foodW > 0.01 && cf.z > 0.5) {
      let rad = max(cf.z * 0.5, 4.0);
      if (distance(cf.xy, tileCenter) <= rad * 1.65 + 24.0) {
        let slot = atomicAdd(&wNodeN, 1u);
        if (slot < 80u) { wNodes[slot] = vec4f(cf.xy, foodW * 1.15, 1.0 / rad); }
      }
    }
  }
  workgroupBarrier();
  let p = vec2i(gid.xy);
  if (p.x >= size.x || p.y >= size.y) { return; }
  let cSrc = textureLoad(esrc, p, 0);
  let c = cSrc.r;
  let n4 = (textureLoad(esrc, clamp(p + vec2i(1, 0), vec2i(0), size - 1), 0).r + textureLoad(esrc, clamp(p - vec2i(1, 0), vec2i(0), size - 1), 0).r
          + textureLoad(esrc, clamp(p + vec2i(0, 1), vec2i(0), size - 1), 0).r + textureLoad(esrc, clamp(p - vec2i(0, 1), vec2i(0), size - 1), 0).r) * 0.25;
  var v = mix(c, n4, 0.3) * g.e.w;
  let w = (vec2f(p) + 0.5) * 2.0;
  let gsz = vec2i(g.a.xy);
  let pFull = clamp(p * 2, vec2i(0), gsz - 1);
  let gp = textureLoad(gap, pFull, 0);
  v += gp.a * 0.22;
  let nSimE = min(u32(g.c.w), 32u);
  for (var j = 0u; j < nSimE; j++) {
    let k = cardAt(j);
    let hv = g.cards[k].misc.y;
    if (hv < 0.005) { continue; }
    let cd = g.cards[k]; let dq = w - cd.flat.xy;
    if (dot(dq, dq) > (cd.bound.x + 90.0 * sw) * (cd.bound.x + 90.0 * sw)) { continue; }
    let lp = vec2f(cd.flat.z * dq.x + cd.flat.w * dq.y, -cd.flat.w * dq.x + cd.flat.z * dq.y) / max(cd.misc.x, 1e-3);
    let d = max(boxSd(lp, cd.geo.xy, cd.geo.z) * cd.misc.x, 0.0);
    let patchW = smoothstep(0.32, 0.82, vnoise((lp / sw) * 0.032 + vec2f(f32(k) * 5.1, g.st.w * 0.12)));
    v += hv * g.y.z * patchW * exp(-d / (34.0 * sw));
  }
  for (var i = 0u; i < u32(g.ch.x); i++) {
    let cf = g.chipf[i]; let cv = g.chipf[${NCH}u + i];
    let mot = clamp(length(cv.xy) * 0.35, 0.0, 1.0);
    if (cv.w > 0.01 && cf.z > 0.5 && mot > 0.01) {
      let dq = (w - cf.xy) / (cf.z * 0.45);
      v += 0.035 * mot * cv.w * exp(-dot(dq, dq));
    }
  }
  let q = (w - g.e.xy) / (48.0 * sw);
  let q2 = dot(q, q);
  if (g.e.z > 0.0 && q2 < 12.0) {
    let cNoise = 0.60 + 0.70 * vnoise((w / sw) * 0.04 + vec2f(g.st.w * 0.2, 3.1));
    v += g.e.z * g.y.w * cNoise * exp(-q2);
  }
  let eOut = min(v, 1.0);

  // Co-located half-res nutrient field in etex.g: 4x less compute & fused with etex load in AGENT_WGSL (0 extra texture fetches!)
  var food = cSrc.g;
  let pCss = w / sw;
  let nA = vnoise(pCss * 0.014 + vec2f(g.st.w * 0.035, -g.st.w * 0.028));
  let nB = vnoise(pCss * 0.036 + vec2f(-g.st.w * 0.05, g.st.w * 0.04) + 11.3);
  let meadowFood = smoothstep(0.46, 0.84, 0.62 * nA + 0.38 * nB) * 0.58;
  var sourceFood = 0.0;
  var chipBoost = 0.0;
  var nodeProx = 0.0;
  let nNodes = min(atomicLoad(&wNodeN), 80u);
  for (var ni = 0u; ni < nNodes; ni++) {
    let wn = wNodes[ni];
    let dist = distance(w, wn.xy);
    if (wn.w < 0.0) {
      let dNorm = -dist * wn.w;
      if (dNorm < 2.9) { sourceFood = max(sourceFood, wn.z * exp(-dNorm)); }
      if (dist < 40.0 * sw) { nodeProx = max(nodeProx, 0.85 * (1.0 - smoothstep(4.0, 38.0, dist / sw))); }
    } else {
      let dNorm = dist * wn.w;
      if (dNorm < 1.55) {
        sourceFood = max(sourceFood, wn.z * exp(-dNorm * dNorm));
        chipBoost = 0.075;
      }
    }
  }
  if (g.st.w < 0.08 || g.jq.z > 0.5) {
    food = max(meadowFood, sourceFood);
  } else {
    let pFull2 = min(pFull + vec2i(1), gsz - 1);
    let trA = 0.25 * (textureLoad(trail, pFull, 0).a + textureLoad(trail, vec2i(pFull2.x, pFull.y), 0).a
                    + textureLoad(trail, vec2i(pFull.x, pFull2.y), 0).a + textureLoad(trail, pFull2, 0).a);
    let eat = trA * (0.055 + 0.085 * trA);
    let quiet = 1.0 - smoothstep(0.03, 0.20, trA);
    let meadowRegen = max(meadowFood - food, 0.0) * (0.002 + 0.011 * quiet);
    let sourceRegen = max(sourceFood - food, 0.0) * (0.010 + 0.032 * quiet + chipBoost);
    food = clamp(food - eat + max(meadowRegen, sourceRegen), 0.0, 1.35);
  }
  textureStore(edst, p, vec4f(eOut, food, nodeProx, 1.0));
}`;

export const DIFFUSE_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> dep: array<u32>;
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
  let pix = u32(p.y) * u32(size.x) + u32(p.x);
  let rawDep = dep[pix];
  if (rawDep != 0u) { dep[pix] = 0u; }
  // Unpack 4 x 8-bit fixed-point channels (1/128 scale) from 1 x u32: 50% less bandwidth & 75% fewer global atomics!
  let d = vec4f(f32(rawDep & 0xffu), f32((rawDep >> 8u) & 0xffu), f32((rawDep >> 16u) & 0xffu), f32(rawDep >> 24u)) * (1.0 / 128.0);
  let pw = vec2f(p) + 0.5;
  let uGrav = sheetGrav(pw);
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
fn hTorus(jx: i32, jy: i32, a: i32, b: i32, c: i32, d: i32) -> f32 {
  let det = a * d - b * c;
  let u0 = ((d * jx - b * jy) % det + det) % det;
  let v0 = ((-c * jx + a * jy) % det + det) % det;
  return f32(pcg(u32(u0) * 1664525u + u32(v0) * 1013904223u + 374761393u) & 65535u) * (1.0 / 65535.0);
}
fn vnoiseRot(u: vec2f, a: i32, b: i32, c: i32, d: i32) -> f32 {
  let q = vec2f(f32(a) * u.x + f32(b) * u.y, f32(c) * u.x + f32(d) * u.y);
  let i = vec2i(floor(q));
  let f = q - vec2f(i);
  let s = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hTorus(i.x, i.y, a, b, c, d), hTorus(i.x + 1, i.y, a, b, c, d), s.x),
    mix(hTorus(i.x, i.y + 1, a, b, c, d), hTorus(i.x + 1, i.y + 1, a, b, c, d), s.x),
    s.y
  );
}
fn evalPaperFine(u: vec2f) -> f32 {
  let fib1 = vnoiseRot(u, 18, 14, -180, 240);
  let fib2 = vnoiseRot(u + vec2f(0.29, 0.61), 5, -17, 240, 70);
  let micro = vnoiseRot(u + vec2f(0.13, 0.47), 358, 0, 0, 358);
  return (fib1 * 0.52 + fib2 * 0.48) * 0.56 + micro * 0.44;
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let v = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(v[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let inv = 1.0 / 512.0;
  let u = fp.xy * inv;
  let coarse = vnoiseRot(u, 6, 0, 0, 6) * 0.5 + vnoiseRot(u + vec2f(0.37, 0.71), 20, 0, 0, 20) * 0.3 + vnoiseRot(u + vec2f(0.19, 0.53), 54, 0, 0, 54) * 0.2;
  let fine = evalPaperFine(u);
  let dfU = (evalPaperFine(u - vec2f(inv, 0.0)) - evalPaperFine(u + vec2f(inv, 0.0))) * 0.5;
  let dfV = (evalPaperFine(u - vec2f(0.0, inv)) - evalPaperFine(u + vec2f(0.0, inv))) * 0.5;
  return vec4f(coarse, fine, clamp(dfU * 1.6 + 0.5, 0.0, 1.0), clamp(dfV * 1.6 + 0.5, 0.0, 1.0));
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
  if (mode == 7u) {
    let face = vi / 6u;
    let q = qv[vi % 6u];
    let edge = select(0.0, 1.0, (face & 1u) != 0u);
    let p = vec2f(W,H) * select(vec2f(edge,q.x), vec2f(q.x,edge), face >= 2u);
    let z = -9.0 * q.y;
    return PVO(project3(vec3f(p,z)), p, z, f32(face), ii);
  }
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

@fragment fn fsPage(v: PVO, @builtin(front_facing) front: bool) -> FOut {
  let W = g.st.z; let H = g.bg.w; let dev = g.pg.x / max(W, 1.0);
  let mode = v.tag & 15u; let pageId = (v.tag >> 4u) & 1u;
  let sdCss = boxSd(v.mp - 0.5 * vec2f(W, H), 0.5 * vec2f(W, H), 0.0);
  let sdPx = sdCss * dev; let fw = max(fwidth(sdPx), 1.0);
  let vq = (v.pos.xy / g.pg.xy - 0.5) * vec2f(1.6, 1.2);
  let pgMax = vec2i(g.pg.xy) - 1;
  let ipScreen = clamp(vec2i(v.pos.xy), vec2i(0), pgMax);
  if (mode == 7u) {
    let side = select(-1.0,1.0,(u32(round(v.th)) & 1u) != 0u);
    let n = select(vec3f(side,0,0),vec3f(0,side,0),v.th > 1.5);
    let col = vec3f(0.69,0.62,0.52) * (0.95 + 0.05 * cos(v.z * 5.0));
    return FOut(srgb4(col, packAlpha(MAT_PAPER, 0.025)), packMat(n,v.pos.xy));
  }
  if (mode == 0u) {
    let otherId = 1u - pageId;
    let c0 = srgb4(bareCol(g.psty[otherId * 3u].rgb, g.psty[otherId * 3u + 2u].z, textureLoad(paper, ipScreen & vec2i(511), 0).rg, vq) * stacked(v.pos.xy, 1.0), packAlpha(MAT_PAPER, 0.025));
    return FOut(c0, vec4f(0.5, 0.5, 0.0, 0.0));
  }
  let isFringe = mode == 2u || mode == 4u;
  let cov = select(select(0.0, 1.0, sdCss <= 0.0), clamp(0.5 - sdPx / fw, 0.0, 1.0), v.z > 0.15);
  if (!isFringe) { if (cov < 0.98) { discard; } }
  else if (v.z <= 0.15 || cov < 0.005 || cov >= 0.98) { discard; }

  let st0 = g.psty[pageId * 3u]; let st1 = g.psty[pageId * 3u + 1u]; let st2 = g.psty[pageId * 3u + 2u];
  let bg = st0.rgb; let opacity = st0.w; let baseInk = st1.rgb; let soft = st1.w;
  let gain = st2.x; let gamma = st2.y; let grainAmt = st2.z;
  let h0 = g.sh.h0; let h1 = g.sh.h1; let dir = h0.xy;
  let ipMat = clamp(vec2i(clamp(v.mp * dev, vec2f(0.5), g.pg.xy - 0.5)), vec2i(0), pgMax);
  let gr4 = textureLoad(paper, ipMat & vec2i(511), 0);
  let gr = gr4.rg;
  let fiberSlope = (gr4.ba - vec2f(0.5)) * (1.0 / 1.6);
  let cTh = cos(v.th); let sTh = sin(v.th);
  let sheetN = normalize(vec3f(dir * sTh, cTh) * select(-1.0, 1.0, front));

  if (!front) {
    var bc = bg * (1.0 + ((gr.x - 0.5) * 0.06 + (gr.y - 0.5) * 0.045) * grainAmt / 0.16) * 0.97;
    let dC = v.mp - vec2f(W, H);
    let lx = dot(dC, vec2f(-0.70710678, -0.70710678)); let ly = dot(dC, vec2f(0.70710678, -0.70710678));
    let lu = vec2f(ly / max(2.0 * g.lb.y, 1e-3) + 0.5, (lx - g.lb.x) / max(2.0 * g.lb.z, 1e-3) + 0.5);
    let lab = select(g.la, g.lt, mode >= 3u);
    var backGloss = 0.025;
    var backKind = MAT_PAPER;
    let backN = normalize(vec3f(sheetN.xy + fiberSlope * 0.16, sheetN.z));
    if (all(lu > vec2f(0.0)) && all(lu < vec2f(1.0))) {
      let labA = 0.92 * textureSampleLevel(atlas, samp, mix(lab.xy, lab.zw, lu), 0.0).a;
      bc = inked(bc, DARK, labA);
      backGloss = mix(0.025, 0.38, labA);
      backKind = select(MAT_PAPER, MAT_PEN, labA > 0.15);
    }
    return FOut(srgb4(bc * rollLight(dir, v.th, true), select(packAlpha(backKind, backGloss), cov, isFringe)), packMat(backN, v.pos.xy));
  }

  let s = g.a.w; let p = v.mp * s; let tp = 1.0 / g.a.xy;
  let maskDim = vec2i(textureDimensions(mask));
  let inMask = maskDim.y > 1 && ipMat.x < maskDim.x && ipMat.y < maskDim.y;
  let m = select(vec4f(0.0), textureLoad(mask, min(ipMat, maskDim - 1), 0), inMask);
  let o1 = 0.85 * s; let o = max(soft, max(0.55 * s, o1 * clamp(g.w.x, 0.0, 1.0)));
  let tl = textureSampleLevel(trail, samp, (p + vec2f(-o, -o)) * tp, 0.0);
  let tr = textureSampleLevel(trail, samp, (p + vec2f(o, -o)) * tp, 0.0);
  let bl = textureSampleLevel(trail, samp, (p + vec2f(-o, o)) * tp, 0.0);
  let br = textureSampleLevel(trail, samp, (p + vec2f(o, o)) * tp, 0.0);
  let t4 = 0.25 * (tl + tr + bl + br); let a = t4.a;
  let maxCoreA = max(max(tl.a, tr.a), max(bl.a, br.a));
  let textClear = clamp(m.b * (0.84 + 0.34 * (gr.x - 0.5)), 0.0, 1.0);
  let fadeIn = smoothstep(0.6, 2.6, select(g.st.w, 5.0, mode >= 3u)) * (1.0 - 0.82 * textClear) * opacity;
  let o2 = 3.0 * s;
  var al = 0.0; var ar = 0.0; var at = 0.0; var ab = 0.0; var aHalo = 0.0;
  if (fadeIn > 1e-4 && maxCoreA * gain > 4e-4) {
    al = textureSampleLevel(trail, samp, (p + vec2f(-o2, 0.0)) * tp, 0.0).a;
    ar = textureSampleLevel(trail, samp, (p + vec2f(o2, 0.0)) * tp, 0.0).a;
    at = textureSampleLevel(trail, samp, (p + vec2f(0.0, -o2)) * tp, 0.0).a;
    ab = textureSampleLevel(trail, samp, (p + vec2f(0.0, o2)) * tp, 0.0).a;
    aHalo = 0.25 * (al + ar + at + ab);
  }
  var col = bareCol(bg, grainAmt, gr, vq);
  var coreConc = 0.0;
  var conc = 0.0;
  if ((a + aHalo) * gain > 1e-4 && fadeIn > 1e-4) {
    coreConc = veinConc(a, gain, gamma);
    let wickConc = pow(clamp(aHalo * gain * (0.78 + 0.14 * gr.x), 0.0, 1.0), mix(1.12, gamma, 0.36)) * (0.15 + 0.17 * gr.y);
    conc = (coreConc * 0.88 + wickConc) * (1.0 - 0.55 * grainAmt + 1.15 * grainAmt * gr.y) * fadeIn;
  }
  let inkA = select(baseInk, t4.rgb / max(a, 1e-4), a > 1e-3);
  var surfN = sheetN;

  if (g.w.x > 0.001 && fadeIn > 1e-3 && maxCoreA * gain > 0.04) {
    let gh1 = textureSampleLevel(gap, samp, (p + LIGHT_DIR.xy * (4.5 * s)) * tp, 0.0).r;
    let gh2 = textureSampleLevel(gap, samp, (p + LIGHT_DIR.xy * (16.0 * s)) * tp, 0.0).r;
    let pH = mix(1.0, gamma, 0.6);
    let uC = clamp(a * gain, 0.0, 1.4);
    let hc = pow(max(uC, 1e-4), pH);
    // Exact chain-rule derivative d(u^p)/da = gain * p * u^(p - 1): replaces 8 neighbor pow() SFU calls with 1!
    let dHda = gain * pH * (hc / max(uC, 0.035));
    let g1 = vec2f((tr.a - tl.a) + (br.a - bl.a), (bl.a - tl.a) + (br.a - tr.a)) * (dHda / (4.0 * max(o, o1)));
    let g2 = vec2f(ar - al, ab - at) * (dHda / (2.0 * o2));
    let gel = smoothstep(0.02, 0.22, conc);
    let nLocal = normalize(vec3f(-(0.35 * g1 + 0.65 * g2) * (g.w.x * 0.48 * s * clamp(fadeIn, 0.0, 1.0)), 1.0));
    let nAlong = dot(nLocal.xy, dir); let nPerp = nLocal.x * (-dir.y) + nLocal.y * dir.x;
    let normal = normalize(vec3f(dir * (nAlong * cTh + nLocal.z * sTh) + vec2f(-dir.y, dir.x) * nPerp, -nAlong * sTh + nLocal.z * cTh));
    surfN = normal;
    let light = normalize(vec3f(LIGHT_DIR.xy, 0.88)); let half_dir = normalize(light + vec3f(0.0, 0.0, 1.0));
    let directVis = cardLight(gh1, gh2);
    let lambert = dot(normal, light) - light.z;
    let lit = max(lambert, 0.0) * directVis; let shade = max(-lambert, 0.0);
    let amp = clamp(g.w.x / 6.0, 0.0, 1.35);
    conc *= 1.0 + (0.24 * shade - 0.10 * lit) * gel * amp;
    col *= exp(-inkA * conc);
    let nh0 = max(dot(normal, half_dir), 0.0); let nh2 = nh0 * nh0; let nh4 = nh2 * nh2;
    let hz2 = half_dir.z * half_dir.z; let hz4 = hz2 * hz2;
    let sheen = max(0.0, nh4 * nh4 * nh4 * nh2 - hz4 * hz4 * hz4 * hz2);
    let castSh = max((tl.a - a) * dHda, 0.0) * clamp(0.10 * g.w.x, 0.0, 0.6) * clamp(fadeIn, 0.0, 1.0) * (0.4 + 0.6 * directVis);
    col *= (1.0 + (0.14 * lit - 0.11 * shade) * gel * amp) * (1.0 - 0.12 * castSh);
    col = mix(col, vec3f(0.98, 0.975, 0.945), directVis * smoothstep(0.08, 0.42, conc) * 0.045 * sheen * amp);
  } else if (conc > 1e-5) {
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
  // Cotton rag fiber relief across bare desk + deep -25 um concave letterpress deboss & ink-squeeze rim on "Clark Peng" headline (m.r) and bio type (m.g)
  let bioInk = max(m.r, m.g);
  var pressSlope = fiberSlope * mix(0.095, 0.28, bioInk);
  var headRim = 0.0;
  if (bioInk > 0.03) {
    let maskMax = maskDim - 1;
    let mR = textureLoad(mask, min(ipMat + vec2i(1, 0), maskMax), 0).rg;
    let mD = textureLoad(mask, min(ipMat + vec2i(0, 1), maskMax), 0).rg;
    let dHead = vec2f(m.r - mR.x, m.r - mD.x);
    let dSub = vec2f(m.g - mR.y, m.g - mD.y);
    pressSlope -= dHead * 0.56 + dSub * 0.30;
    headRim = clamp(length(dHead) * 1.8, 0.0, 1.0) * m.r;
    col *= 1.0 - 0.06 * headRim;
  }
  let gelWeight = smoothstep(0.04, 0.32, coreConc * fadeIn);
  surfN = normalize(vec3f(surfN.xy + pressSlope * (1.0 - gelWeight * 0.85), surfN.z));
  let gelGloss = clamp(coreConc * fadeIn, 0.0, 1.0) * 0.90;
  let typeGloss = max(m.r * (0.46 + 0.10 * headRim), m.g * 0.32);
  let pageGloss = clamp(0.025 + max(gelGloss, typeGloss), 0.025, 0.91);
  let pageKind = select(select(MAT_PAPER, MAT_INK, bioInk > 0.12), MAT_GEL, gelGloss > typeGloss && gelGloss > 0.05);
  return FOut(srgb4(col, select(packAlpha(pageKind, pageGloss), cov, isFringe)), packMat(surfN, v.pos.xy));
}`;

// Unified 3D solid & shadow pipeline for cards (3D slabs with side walls), 3D card box + articulated hinged lid, and 3D sticky note strip.
export const objWGSL = (video: boolean) => COMMON + /* wgsl */ `
@group(0) @binding(1) var atlas: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var paper: texture_2d<f32>;
@group(0) @binding(4) var wrapSamp: sampler;
${video ? '@group(0) @binding(5) var vidA: texture_external;\n@group(0) @binding(6) var vidB: texture_external;' : ''}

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
fn atlasUV(rect: vec4f, un: vec2f) -> vec2f {
  let halfTex = 0.5 / vec2f(textureDimensions(atlas));
  return clamp(mix(rect.xy, rect.zw, un), rect.xy + halfTex, rect.zw - halfTex);
}
fn sampleAtlas(rect: vec4f, un: vec2f, gx: vec2f, gy: vec2f) -> vec4f {
  let span = (rect.zw - rect.xy) * vec2f(textureDimensions(atlas));
  let tx = gx * span; let ty = gy * span;
  let footprint = vec2f(dot(tx, tx), dot(ty, ty));
  if (max(footprint.x, footprint.y) <= 1.0) {
    return textureSampleLevel(atlas, samp, atlasUV(rect, un), 0.0);
  }
  // Integrate the projected pixel on a 2x2 grid. Bilinear sampling already covers
  // one texel, so grow the footprint continuously from zero as the card recedes.
  let radius = 0.25 * sqrt(max(vec2f(0.0), 1.0 - 1.0 / max(footprint, vec2f(1.0))));
  let a = gx * radius.x + gy * radius.y;
  let b = gx * radius.x - gy * radius.y;
  return 0.25 * (textureSampleLevel(atlas, samp, atlasUV(rect, un - a), 0.0) +
                 textureSampleLevel(atlas, samp, atlasUV(rect, un + a), 0.0) +
                 textureSampleLevel(atlas, samp, atlasUV(rect, un - b), 0.0) +
                 textureSampleLevel(atlas, samp, atlasUV(rect, un + b), 0.0));
}
fn sat3(c: vec3f) -> f32 { return max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b); }
fn stampInkOf(c: vec3f) -> f32 { return clamp((0.91 - dot(c, LUMA)) * 2.25 + max(sat3(c) - 0.07, 0.0) * 1.45, 0.0, 1.0); }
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
    if (phase == 2u) {
      if (c.imp.w >= 0.995) { return empty; }
      let uX = cardDir(c, vec3f(1.0, 0.0, 0.0));
      let uY = cardDir(c, vec3f(0.0, 1.0, 0.0));
      let eX = normalize(select(vec2f(1.0, 0.0), uX.xy, dot(uX.xy, uX.xy) > 1e-6));
      let eY = vec2f(-eX.y, eX.x) * select(-1.0, 1.0, eX.x * uY.y - eX.y * uY.x >= 0.0);
      let cXY = vec2f(c.r0.w, c.r1.w);
      var minX = -hw; var maxX = hw;
      var minY = 1e9; var maxY = -1e9;
      var minZ = 1e9;
      for (var k = 0u; k <= ${NS + 1}u; k++) {
        var lyK = -hh; var lzK = 0.0;
        if (k > 0u) {
          let idx = k - 1u; let np = g.noteP[idx];
          lyK = yh + np.x; lzK = np.y + 0.8 * min(f32(idx) * 0.5, 1.0);
        }
        let wpK = cardWorld(c, vec3f(0.0, lyK, lzK + 0.4));
        let hK = max(wpK.z - 1.1, 0.0);
        let lK = clamp(hK / 60.0, 0.0, 1.5);
        minZ = min(minZ, wpK.z);
        let p0 = wpK.xy - cXY;
        let pF = p0 - LIGHT_DIR.xy * (5.0 + 16.0 * lK + 0.32 * min(hK, 90.0));
        let sx0 = dot(p0, eX); let sy0 = dot(p0, eY);
        let sxF = dot(pF, eX); let syF = dot(pF, eY);
        minX = min(minX, min(sx0, sxF) - hw); maxX = max(maxX, max(sx0, sxF) + hw);
        minY = min(minY, min(sy0, syF)); maxY = max(maxY, max(sy0, syF));
      }
      let margin = 56.0 * max(g.u.x, 1.0);
      let lp = vec2f(mix(minX - margin, maxX + margin, q.x * 0.5 + 0.5), mix(minY - margin, maxY + margin, q.y * 0.5 + 0.5));
      let shZ = clamp(minZ - 0.5, 0.04, 2.85);
      let sl = vec3f(dot(eX, -LIGHT_DIR.xy), dot(eY, -LIGHT_DIR.xy), 0.0);
      return OVO(project3(vec3f(cXY + eX * lp.x + eY * lp.y, shZ)), lp, vec2f(hw, hh), vec2f(0.0, c.imp.w), sl, vec4u(2u, 6u, cid, 30u));
    }
    let seg = min(vi / 6u, ${NS}u); let end = select(0u, 1u, q.y > 0.0);
    let foldCover = clamp((-g.noteP[4].x - (hh + yh)) / max(0.25 * (hh + yh), 1.0), 0.0, 1.0);
    if (seg == 0u && foldCover >= 0.999) { return empty; }
    var ly = select(-hh - pad, yh, end == 1u); var lz = 0.0; var th = 0.0; var matY = ly; var lpY = ly;
    if (seg > 0u) {
      let idx = seg - 1u + end; let np = g.noteP[idx]; th = np.z;
      matY = yh + (f32(idx) / f32(${NS})) * (hh - yh);
      lpY = matY;
      ly = yh + np.x; lz = np.y + 0.8 * min(f32(idx) * 0.5, 1.0);
      if (idx == 0u && end == 0u && foldCover > 0.0) {
        let fp = pad * foldCover;
        lpY -= fp; matY += 0.6 * foldCover; ly -= cos(th) * fp; lz -= sin(th) * fp;
      }
      if (idx == ${NS}u && end == 1u) { matY += pad; lpY += pad; ly += cos(th) * pad; lz += sin(th) * pad; }
    }
    let lx = q.x * (hw + select(pad, pad - 3.0 * foldCover, seg == 0u));
    let wp = cardWorld(c, vec3f(lx, ly, lz + 0.4));
    let wn = cardDir(c, vec3f(0.0, -sin(th), cos(th)));
    return OVO(project3(wp), vec2f(lx, lpY), vec2f(hw, hh), vec2f(lx / max(2.0 * hw, 1e-3) + 0.5, matY / max(2.0 * hh, 1e-3) + 0.5), wn, vec4u(phase, 6u, cid, 30u));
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

  let faceId = vi / 6u; let eye = select(vec3f(g.x.yz, g.x.w), g.eye.xyz, viewMode == 1u);
  if (faceId < 2u) {
    let top = faceId == 0u; let zOff = select(-hd, hd, top);
    let wn = cardDir(c, vec3f(0.0, 0.0, select(-1.0, 1.0, top)));
    if (viewMode < 2u && dot(wn, eye - cardWorld(c, vec3f(0.0, 0.0, zOff))) <= 0.0) { return empty; }
    let qf = vec2f(select(-q.x, q.x, top), q.y);
    let lp = qf * (vec2f(hw, hh) + pad);
    let un = vec2f(select(-lp.x, lp.x, top) / (2.0 * hw) + 0.5, lp.y / (2.0 * hh) + 0.5);
    return OVO(project3(cardWorld(c, vec3f(lp, zOff))), lp, vec2f(hw, hh), un, wn, vec4u(phase, faceId, cid, radTag));
  }
  if (phase == 1u || hd < 0.15) { return empty; }
  let sgn = select(-1.0, 1.0, (faceId & 1u) == 0u); let onX = faceId < 4u;
  let nLoc = select(vec3f(0.0, sgn, 0.0), vec3f(sgn, 0.0, 0.0), onX);
  let uLoc = vec3f(-nLoc.y, nLoc.x, 0.0);
  let span = max(1.0, select(hw, hh, onX) - rad * 0.82);
  let ext = select(hh, hw, onX);
  let wn = cardDir(c, nLoc);
  if (viewMode < 2u && dot(wn, eye - cardWorld(c, nLoc * ext)) <= 0.0) { return empty; }
  let lPos = nLoc * ext + uLoc * (q.x * span) + vec3f(0.0, 0.0, q.y * hd);
  return OVO(project3(cardWorld(c, lPos)), vec2f(q.x * span, q.y * hd), vec2f(span, hd), q * 0.5 + 0.5, wn, vec4u(0u, 2u, cid, 0u));
}

@fragment fn fsCaster(v: OVO) {
  if (v.info.y != 2u && boxSd(v.lp, v.half, f32(v.info.w) * 0.1) > 0.0) { discard; }
}

@fragment fn fsObj(v: OVO, @builtin(front_facing) front: bool) -> FOut {
  let phase = v.info.x; let kind = v.info.y; let id = v.info.z; let rad = f32(v.info.w) * 0.1;
  let dev = g.pg.x / max(g.st.z, 1.0);
  var sdLp = v.lp; var sdHalf = v.half;
  if (kind == 6u && phase != 2u) {
    let foldCover = clamp((-g.noteP[4].x - (v.half.y + g.noteH.z)) / max(0.25 * (v.half.y + g.noteH.z), 1.0), 0.0, 1.0);
    let yLo = mix(-v.half.y, g.noteH.z, foldCover);
    sdLp.y = v.lp.y - 0.5 * (yLo + v.half.y);
    sdHalf.y = 0.5 * (v.half.y - yLo);
  }
  let sd = boxSd(sdLp, sdHalf, rad);
  let fw = max(fwidth(sd), 1.0 / max(dev, 1.0));
  let fwLp = max(vec2f(fwidth(v.lp.x), fwidth(v.lp.y)), vec2f(0.35));
  let uvSign = vec2f(1.0, select(1.0, -1.0, kind == 6u && !front));
  let uGradX = dpdx(v.uv) * uvSign; let uGradY = dpdy(v.uv) * uvSign;

  if (phase == 2u) {
    if (kind == 6u) {
      let c = g.cards[id];
      let yh = g.noteH.z;
      let uX = cardDir(c, vec3f(1.0, 0.0, 0.0));
      let uY = cardDir(c, vec3f(0.0, 1.0, 0.0));
      let eX = normalize(select(vec2f(1.0, 0.0), uX.xy, dot(uX.xy, uX.xy) > 1e-6));
      let eY = vec2f(-eX.y, eX.x) * select(-1.0, 1.0, eX.x * uY.y - eX.y * uY.x >= 0.0);
      let cXY = vec2f(c.r0.w, c.r1.w);
      let noteIdx = array<u32, 10>(0u, 1u, 2u, 4u, 6u, 8u, 10u, 12u, 14u, 16u);
      var nyMin = 1e9; var nyMax = -1e9;
      var fyMin = 1e9; var fyMax = -1e9;
      var sumWN = 0.0; var sumHN = 0.0; var sumXN = 0.0;
      var sumWF = 0.0; var sumHF = 0.0; var sumXF = 0.0;
      var prevN = vec2f(0.0); var prevF = vec2f(0.0); var prevH = 0.0;
      for (var m = 0u; m <= 10u; m++) {
        var lyM = -v.half.y; var lzM = 0.0;
        if (m > 0u) {
          let idx = noteIdx[m - 1u]; let np = g.noteP[idx];
          lyM = yh + np.x; lzM = np.y + 0.8 * min(f32(idx) * 0.5, 1.0);
        }
        let wpM = cardWorld(c, vec3f(0.0, lyM, lzM + 0.4));
        let hM = max(wpM.z - 1.1, 0.0);
        let lM = clamp(hM / 60.0, 0.0, 1.5);
        let baseD = wpM.xy - cXY;
        let dN = baseD - LIGHT_DIR.xy * (0.8 + 2.0 * lM + 0.32 * min(hM, 90.0));
        let dF = baseD - LIGHT_DIR.xy * (5.0 + 16.0 * lM + 0.32 * min(hM, 90.0));
        let curN = vec2f(dot(dN, eX), dot(dN, eY));
        let curF = vec2f(dot(dF, eX), dot(dF, eY));
        nyMin = min(nyMin, curN.y); nyMax = max(nyMax, curN.y);
        fyMin = min(fyMin, curF.y); fyMax = max(fyMax, curF.y);
        if (m > 0u) {
          let dny = curN.y - prevN.y;
          let tn = clamp((v.lp.y - prevN.y) / select(max(dny, 1e-3), min(dny, -1e-3), dny < 0.0), 0.0, 1.0);
          let yn = mix(prevN.y, curN.y, tn);
          let hn = mix(prevH, hM, tn);
          let wnSeg = 1.0 / (1.0 + (v.lp.y - yn) * (v.lp.y - yn) * 0.12 + hn * hn * 0.025);
          sumWN += wnSeg; sumHN += hn * wnSeg; sumXN += mix(prevN.x, curN.x, tn) * wnSeg;

          let dfy = curF.y - prevF.y;
          let tf = clamp((v.lp.y - prevF.y) / select(max(dfy, 1e-3), min(dfy, -1e-3), dfy < 0.0), 0.0, 1.0);
          let yf = mix(prevF.y, curF.y, tf);
          let hf = mix(prevH, hM, tf);
          let wfSeg = 1.0 / (1.0 + (v.lp.y - yf) * (v.lp.y - yf) * 0.022);
          sumWF += wfSeg; sumHF += hf * wfSeg; sumXF += mix(prevF.x, curF.x, tf) * wfSeg;
        }
        prevN = curN; prevF = curF; prevH = hM;
      }
      let lNear = clamp((sumHN / max(sumWN, 1e-5)) / 60.0, 0.0, 1.5);
      let lFar = clamp((sumHF / max(sumWF, 1e-5)) / 60.0, 0.0, 1.5);
      let xNear = sumXN / max(sumWN, 1e-5);
      let xFar = sumXF / max(sumWF, 1e-5);
      let bNear = (1.2 + 3.0 * lNear) * g.u.x;
      let bFar = (14.0 + 22.0 * lFar) * g.u.x;
      let dNear = boxSd(vec2f(v.lp.x - xNear, v.lp.y - 0.5 * (nyMin + nyMax)), vec2f(v.half.x, max(0.5 * (nyMax - nyMin), 1.0)), rad);
      let dFar = boxSd(vec2f(v.lp.x - xFar, v.lp.y - 0.5 * (fyMin + fyMax)), vec2f(v.half.x, max(0.5 * (fyMax - fyMin), 1.0)), rad);
      let near = (1.0 - smoothstep(-bNear, bNear, dNear)) * 0.11 * exp(-lNear * 1.4) * g.u.y;
      let far = (1.0 - smoothstep(-bFar, bFar, dFar)) * ((0.06 + 0.075 * min(lFar, 1.0)) / (1.0 + 0.35 * lFar * lFar)) * g.u.y;
      let sh = clamp((near + far) * (1.0 - v.uv.y), 0.0, 0.85);
      if (sh < 0.003) { discard; }
      let tr = 1.0 - sh;
      return FOut(vec4f(0.0, 0.0, 0.0, 1.0 - tr * tr * sqrt(max(tr, 0.0))), vec4f(0.5, 0.5, 0.0, 0.0));
    }
    let l = clamp(v.uv.x / 60.0, 0.0, 1.5); let ex = v.wn.z; let isBox = kind == 3u;
    let aniso = sqrt(clamp(max(fwLp.x, fwLp.y) / max(min(fwLp.x, fwLp.y), 0.2), 1.0, 6.0));
    let bNear = (2.1 + 3.4 * l) * g.u.x * aniso; let bFar = (17.0 + 24.0 * l + ex) * g.u.x * aniso;
    let dNear = boxSd(v.lp - v.wn.xy * (0.8 + 2.0 * l), v.half, rad);
    let dFar = boxSd(v.lp - v.wn.xy * (5.0 + 16.0 * l + ex), v.half, rad);
    let near = (1.0 - smoothstep(-bNear, bNear, dNear)) * select(0.11, 0.20, isBox) * exp(-l * 1.4) * g.u.y;
    let far = (1.0 - smoothstep(-bFar, bFar, dFar)) * (0.078 + 0.085 * min(l, 1.0) + select(0.0, 0.045, isBox)) * g.u.y;
    let sh = clamp((near + far) * (1.0 - v.uv.y), 0.0, 0.85);
    if (sh < 0.003) { discard; }
    // Linear-light shadow transmittance matching perceptual 1 - sh attenuation (zero pow(1/2.2) SFU)
    let tr = 1.0 - sh;
    return FOut(vec4f(0.0, 0.0, 0.0, 1.0 - tr * tr * sqrt(max(tr, 0.0))), vec4f(0.5, 0.5, 0.0, 0.0));
  }

  let L3 = normalize(LIGHT_DIR);
  if (kind == 2u) {
    let wn = normalize(v.wn);
    var sideCol = mix(vec3f(0.80, 0.77, 0.70), vec3f(0.98, 0.96, 0.92), 0.5 + 0.5 * dot(wn, L3));
    if (g.cards[id].bound.w > 0.5 && g.cards[id].bound.w < 1.5) { sideCol *= vec3f(1.0, 0.95, 0.62); }
    return FOut(srgb4(sideCol, packAlpha(MAT_PAPER, 0.030)), packMat(wn, v.pos.xy));
  }

  var cov = clamp(0.5 - sd / fw, 0.0, 1.0);
  if ((kind >= 3u && kind <= 5u) || kind == 7u) {
    let bq = g.boxq[id]; let wn = normalize(v.wn) * select(-1.0, 1.0, front);
    let shade = 0.78 + 0.26 * max(0.0, dot(wn, L3));
    let un = clamp(v.uv, vec2f(0.0), vec2f(1.0));
    var col = vec3f(0.62, 0.58, 0.50);
    var boxGloss = 0.032;
    var boxKind = MAT_PAPER;
    let boxGr = textureSampleLevel(paper, wrapSamp, v.lp * (dev / 512.0) + vec2f(f32(id) * 0.317, f32(kind) * 0.193), 0.0);
    let boxFiber = (boxGr.ba - vec2f(0.5)) * (1.0 / 1.6);
    var boxN = normalize(vec3f(wn.xy + boxFiber * 0.18, wn.z));
    if (kind == 4u || kind == 5u) {
      if (kind == 5u || front) {
        let tex = sampleAtlas(bq.uv, un, uGradX, uGradY);
        if (kind == 4u) { cov *= tex.a; }
        let texLin = tex.rgb;
        let boxInk = clamp((0.85 - dot(texLin, LUMA)) * 2.5, 0.0, 1.0) * smoothstep(0.0, 2.0, -sd);
        if (boxInk > 0.06) {
          // Top-left of box front (kind == 4u) holds hand-drawn HB graphite pencil tally marks; center/border is debossed ink
          let isTally = kind == 4u && un.x < 0.44 && un.y < 0.30 && un.x > 0.04 && un.y > 0.04;
          boxN = normalize(vec3f(wn.xy + boxFiber * select(0.42, 0.72, isTally) * boxInk, wn.z));
          boxKind = select(MAT_INK, MAT_GRAPHITE, isTally);
          boxGloss = mix(0.035, select(0.44, 0.54, isTally), smoothstep(0.08, 0.52, boxInk));
        }
        col = texLin * (shade / 0.94);
      }
    } else if (kind == 7u) {
      col = select(vec3f(0.80, 0.755, 0.665), vec3f(0.945, 0.92, 0.855) * (shade / 0.94), front);
      col = mix(col, select(vec3f(0.55, 0.50, 0.42), vec3f(1.0, 0.99, 0.96), front), 0.32 * (1.0 - smoothstep(0.0, 1.2, -sd)));
    } else if (!front) {
      col = mix(vec3f(0.58, 0.54, 0.46), vec3f(0.28, 0.25, 0.20), clamp(0.65 * un.x + 0.35 * un.y, 0.0, 1.0));
    } else if (v.wn.y > 0.45) {
      col = mix(vec3f(0.64, 0.59, 0.48), vec3f(0.41, 0.37, 0.28), un.y) * (1.0 - 0.18 * (1.0 - smoothstep(0.0, 1.2, min(v.half.y - abs(v.lp.y), v.half.x - abs(v.lp.x)))));
    } else {
      col = mix(mix(vec3f(0.97, 0.95, 0.90), vec3f(0.91, 0.88, 0.81), 0.5 * (un.x + un.y)) * (shade / 0.94), vec3f(1.0, 0.99, 0.96), 0.35 * (1.0 - smoothstep(0.0, 1.2, -sd)));
    }
    if (dropPhase(phase, cov)) { discard; }
    return FOut(srgb4(col, select(packAlpha(boxKind, boxGloss), cov, phase == 1u)), packMat(boxN, v.pos.xy));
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
  let rectUV = select(c.uv, c.buv, isBack);
  // Hardware rgba8unorm-srgb atlas texture unit decodes to exact IEC linear light BEFORE bilinear filtering in 0 shader cycles
  var cc = sampleAtlas(rectUV, un, uGradX, uGradY).rgb;

  let vidMix = ${video ? 'select(0.0, clamp(g.v.y, 0.0, 1.0), !isBack && f32(id) == g.v.x)' : '0.0'};
  ${video ? `if (vidMix > 0.0) {
    let mu = (un - c.media.xy) / max(c.media.zw - c.media.xy, vec2f(1e-5));
    if (all(mu >= vec2f(0.0)) && all(mu <= vec2f(1.0))) {
      let vuv = g.vu.xy + mu * g.vu.zw;
      let o = 0.25 * g.vu.zw / max(c.media.zw - c.media.xy, vec2f(1e-5));
      let mixB = clamp(g.v.z, 0.0, 1.0);
      let isContainV = c.bound.z > 0.5;
      let trcFix = g.u.w > 0.5;
      var linA = vec3f(0.0); var linB = vec3f(0.0);
      for (var i = 0; i < 4; i++) {
        let t = vuv + o * (uGradX * (f32(i & 1) * 2.0 - 1.0) + uGradY * (f32(i >> 1) * 2.0 - 1.0));
        let inT = !isContainV || (all(t >= vec2f(0.0)) && all(t <= vec2f(1.0)));
        var lA = vec3f(1.0);
        if (inT) {
          let rawA = srgbToLin(textureSampleBaseClampToEdge(vidA, samp, t).rgb);
          lA = select(rawA, srgbToLin(pow(max(rawA, vec3f(0.0)), vec3f(1.0 / 1.961))), trcFix);
        }
        linA += 0.25 * lA;
        if (mixB > 0.001) {
          var lB = vec3f(1.0);
          if (inT) {
            let rawB = srgbToLin(textureSampleBaseClampToEdge(vidB, samp, t).rgb);
            lB = select(rawB, srgbToLin(pow(max(rawB, vec3f(0.0)), vec3f(1.0 / 1.961))), trcFix);
          }
          linB += 0.25 * lB;
        }
      }
      var vidLin = linA;
      if (mixB > 0.001) { vidLin = mix(vidLin, linB, mixB); }
      cc = mix(cc, vidLin, vidMix);
    }
  }` : ''}

  let rawLum = dot(cc, LUMA);
  let rawSat = sat3(cc);
  let isNote = kind == 6u;
  let isContain = c.bound.z > 0.5;
  let innerMask = smoothstep(0.0, 2.0, -sd);
  var gloss = select(0.030, 0.018, isNote);
  var matKind = MAT_PAPER;
  var inStampCollar = false;

  let cn = normalize(v.wn) * select(-1.0, 1.0, front || !isNote);
  let grazingFade = smoothstep(0.14, 0.42, abs(cn.z));
  let tX = normalize(vec3f(c.r0.x, c.r1.x, c.r2.x));
  let tY = select(normalize(vec3f(c.r0.y, c.r1.y, c.r2.y)), normalize(cross(cn, tX)), isNote);
  let uAxis = select(tX, -tX, kind == 1u);
  let vAxis = select(tY, -tY, isNote && !front);

  // Object-locked cellulose fiber weave: moves, rotates, tilts, and flips in 3D with each physical card (single cached 512x512 tap!)
  let cardSeed = vec2f(f32(id) * 0.271, f32(id) * 0.619 + select(0.0, 0.483, isBack));
  let gr4 = textureSampleLevel(paper, wrapSamp, v.lp * (dev / 512.0) + cardSeed, 0.0);
  let gr = gr4.rg;
  let fiberLocal = (gr4.ba - vec2f(0.5)) * (1.0 / 1.6);
  let fiberU = select(fiberLocal.x, -fiberLocal.x, kind == 1u);
  let fiberV = select(fiberLocal.y, -fiberLocal.y, isNote && !front);

  // Unique subtle physical cardstock bow per card + fine 300gsm cotton Bristol tooth (wood-pulp sticky note is toothier)
  let hCard = f32(pcg(id * 73u + 19u) & 1023u) / 1023.0;
  let bowAng = hCard * 6.2831853;
  let baseTooth = select(0.072, 0.155, isNote);
  var slopeU = (un.x - 0.5) * (0.042 + 0.018 * cos(bowAng)) + fiberU * baseTooth;
  var slopeV = (un.y - 0.5) * (0.042 + 0.018 * sin(bowAng)) + fiberV * baseTooth;

  let uStep = clamp(length(vec2f(uGradX.x, uGradY.x)) * 0.72, 1e-4, 0.012);
  let vStep = clamp(length(vec2f(uGradX.y, uGradY.y)) * 0.72, 1e-4, 0.012);

  let mu = (un - c.media.xy) / max(c.media.zw - c.media.xy, vec2f(1e-5));
  let inPhoto = !isBack && c.media.z > 0.0 && all(mu >= vec2f(0.0)) && all(mu <= vec2f(1.0));
  if (inPhoto) {
    let ms = (c.media.zw - c.media.xy) * v.half * 2.0;
    let dL0 = mu.x * ms.x; let dR0 = (1.0 - mu.x) * ms.x;
    let dT0 = mu.y * ms.y; let dB0 = (1.0 - mu.y) * ms.y;
    let edge = min(min(dL0, dR0), min(dT0, dB0));
    if (!isContain) {
      // -180 um recessed Polaroid emulsion: zero paper-fiber tooth (smooth stretched PET Mylar), directional die-cut wall shadow + liquid meniscus
      slopeU -= fiberU * baseTooth;
      slopeV -= fiberV * baseTooth;
      let lUV = vec2f(dot(uAxis, L3), dot(vAxis, L3));
      let shW = 1.4 + 1.2 * max(select(-lUV.x, lUV.x, dL0 < dR0), select(-lUV.y, lUV.y, dT0 < dB0));
      cc *= 1.0 - 0.15 * (1.0 - smoothstep(0.0, shW, edge));
      let mWave = sin(mu.x * 15.0 + hCard * 6.28) * 0.010;
      slopeU += (mu.x - 0.5) * 0.088 + 0.155 * (exp(-dR0 / 3.5) - exp(-dL0 / 3.5)) + mWave;
      slopeV += (mu.y - 0.5) * 0.088 + 0.155 * (exp(-dB0 / 3.5) - exp(-dT0 / 3.5)) - mWave * 0.7;
      gloss = 0.95;
      matKind = MAT_MYLAR;
    } else {
      // Clay-coated calendered figure plate (93% smoother than raw cardstock) + +14 um RAISED convex fused laser-toner polymer beads
      let figInk = clamp((0.93 - rawLum) * 2.2 + rawSat * 1.85, 0.0, 1.0);
      let tonerSeal = smoothstep(0.08, 0.48, figInk);
      slopeU -= fiberU * baseTooth * mix(0.93, 0.98, tonerSeal);
      slopeV -= fiberV * baseTooth * mix(0.93, 0.98, tonerSeal);
      let stillRelief = 1.0 - vidMix;
      if (figInk > 0.05 && stillRelief > 0.01) {
        let cU = sampleAtlas(rectUV, un + vec2f(uStep, 0.0), uGradX, uGradY).rgb;
        let cV = sampleAtlas(rectUV, un + vec2f(0.0, vStep), uGradX, uGradY).rgb;
        let inkU = clamp((0.93 - dot(cU, LUMA)) * 2.2 + sat3(cU) * 1.85, 0.0, 1.0);
        let inkV = clamp((0.93 - dot(cV, LUMA)) * 2.2 + sat3(cV) * 1.85, 0.0, 1.0);
        // Subtle +14 um convex melted styrene-acrylate toner bead + microscopic fuser-roller polymer orange-peel
        slopeU += (clamp(figInk - inkU, -0.35, 0.35) * 0.21 + fiberU * 0.014 * tonerSeal) * grazingFade * stillRelief;
        slopeV += (clamp(figInk - inkV, -0.35, 0.35) * 0.21 + fiberV * 0.014 * tonerSeal) * grazingFade * stillRelief;
      }
      let tonerThick = mix(0.58, 0.85, smoothstep(0.28, 0.82, figInk));
      gloss = mix(0.13, tonerThick, tonerSeal);
      matKind = MAT_TONER;
    }
  } else if (isBack && c.stamp.z > c.stamp.x) {
    let stSpan = max(c.stamp.zw - c.stamp.xy, vec2f(1e-5));
    let su = (un - c.stamp.xy) / stSpan;
    if (all(su >= vec2f(-0.04)) && all(su <= vec2f(1.05))) {
      inStampCollar = true;
      let sp = su * vec2f(38.0, 46.0);
      let dBox = boxSd(sp - vec2f(19.0, 23.0), vec2f(19.0, 23.0), 0.0);
      let cTB = vec2f(clamp(round(sp.x / 3.8), 0.0, 10.0) * 3.8, select(0.0, 46.0, sp.y > 23.0));
      let dTB = distance(sp, cTB) - 1.25;
      let cLR = vec2f(select(0.0, 38.0, sp.x > 19.0), clamp(round(sp.y / 3.8333333), 1.0, 11.0) * 3.8333333);
      let dLR = distance(sp, cLR) - 1.25;
      let useTB = dTB < dLR;
      let dBite = select(dLR, dTB, useTB);
      let biteC = select(cLR, cTB, useTB);
      let bridgeFiber = (gr.x - 0.5) * 0.24 * smoothstep(0.10, 0.55, dBite);
      let sdStamp = max(dBox + bridgeFiber, -dBite);
      let stPx = (abs(uGradX) + abs(uGradY)) * (vec2f(38.0, 46.0) / stSpan);
      let fwSt = clamp(max(stPx.x, stPx.y), 0.16, 1.5);
      let inStamp = clamp(0.5 - sdStamp / fwSt, 0.0, 1.0);
      if (inStamp > 0.005) {
        let boxN = select(vec2f(0.0, select(-1.0, 1.0, sp.y > 23.0)), vec2f(select(-1.0, 1.0, sp.x > 19.0), 0.0), (abs(sp.x - 19.0) - 19.0) > (abs(sp.y - 23.0) - 23.0));
        let biteVec = biteC - sp;
        let bLen = length(biteVec);
        let biteN = select(vec2f(0.0, -1.0), biteVec / max(bLen, 1e-4), bLen > 1e-4);
        let edgeNLocal = select(boxN, biteN, -dBite >= dBox);
        let lStamp = vec2f(dot(uAxis, L3), dot(vAxis, L3));
        let rNorm = sdStamp / (0.38 + 0.35 * fwSt);
        let rimBand = exp(-rNorm * rNorm);
        let rimLit = dot(edgeNLocal, lStamp);
        cc += vec3f(0.095, 0.090, 0.082) * max(rimLit, 0.0) * rimBand * inStamp;
        cc *= 1.0 - 0.085 * max(-rimLit, 0.0) * rimBand * inStamp;

        // +90 um adhered rag-paper stamp wafer with PVA-gum drying cockle + slight upward perforation-tooth curl + scalloped rim bevel
        let toothCurl = exp(min(dBox, 0.0) * 0.45) * 0.10;
        var stU = (su.x - 0.5) * (0.115 + toothCurl) + edgeNLocal.x * (0.38 * rimBand);
        var stV = (su.y - 0.5) * (-0.095 + toothCurl) + edgeNLocal.y * (0.38 * rimBand);

        let inEngrave = smoothstep(0.45, 1.4, -sdStamp);
        let stampInk = stampInkOf(cc) * inEngrave;
        if (inEngrave > 0.01) {
          let inkU = stampInkOf(sampleAtlas(c.buv, un + vec2f(uStep, 0.0), uGradX, uGradY).rgb) * inEngrave;
          let inkV = stampInkOf(sampleAtlas(c.buv, un + vec2f(0.0, vStep), uGradX, uGradY).rgb) * inEngrave;
          // +28 um TALLEST raised linseed-oil intaglio ridges (seals over rag fibers, steep convex flanks + debossed valley AO)
          let inkSeal = smoothstep(0.10, 0.55, stampInk);
          stU += (clamp(stampInk - inkU, -0.50, 0.50) * 0.98 - fiberU * baseTooth * 0.86 * inkSeal) * grazingFade;
          stV += (clamp(stampInk - inkV, -0.50, 0.50) * 0.98 - fiberV * baseTooth * 0.86 * inkSeal) * grazingFade;
          let valleyAO = (1.0 - stampInk) * smoothstep(0.06, 0.42, max(inkU, inkV));
          cc *= 1.0 - 0.088 * valleyAO;
        }
        slopeU += stU * inStamp;
        slopeV += stV * inStamp;
        gloss = mix(gloss, mix(0.30, 0.97, smoothstep(0.08, 0.44, stampInk)), inStamp);
        matKind = select(MAT_PAPER, MAT_STAMP, inStamp > 0.35);
      }
    }
  }

  if (!inPhoto && !inStampCollar) {
    if (!isBack && !isContain && c.media.z > 0.0) {
      // Cut inner bevel of the +180 um die-cut cardstock frame sloping down into the recessed Polaroid window
      let pLocal = (un - vec2f(0.5)) * 2.0 * v.half;
      let mHalf = (c.media.zw - c.media.xy) * v.half;
      let mCenter = ((c.media.xy + c.media.zw) - vec2f(1.0)) * v.half;
      let sdMedia = boxSd(pLocal - mCenter, mHalf, 0.0);
      if (sdMedia > 0.0 && sdMedia < 1.9) {
        let lipN = boxEdgeN(pLocal - mCenter, mHalf, 0.0);
        let lFront = vec2f(dot(uAxis, L3), dot(vAxis, L3));
        let lipW = exp(-sdMedia * 1.65);
        cc += vec3f(0.042, 0.040, 0.036) * max(-dot(lipN, lFront), 0.0) * lipW;
        slopeU -= lipN.x * 0.34 * lipW;
        slopeV -= lipN.y * 0.34 * lipW;
      }
    }
    // Sticky-note back repositionable acrylic adhesive strip: seals rough wood-pulp into smooth tacky polymer satin
    if (isNote && !front && v.lp.y <= g.noteH.z - 2.5) {
      slopeU -= fiberU * baseTooth * 0.82;
      slopeV -= fiberV * baseTooth * 0.82;
      gloss = 0.25;
      matKind = MAT_PEN;
    }
    let textInk = select(
      clamp((0.855 - rawLum) * 2.6 + max(rawSat - 0.09, 0.0) * 1.85, 0.0, 1.0),
      clamp((0.66 - rawLum) * 2.5, 0.0, 1.0),
      isNote
    ) * innerMask;
    if (textInk > 0.02) {
      let lumU = dot(sampleAtlas(rectUV, un + vec2f(uStep, 0.0), uGradX, uGradY).rgb, LUMA);
      let lumV = dot(sampleAtlas(rectUV, un + vec2f(0.0, vStep), uGradX, uGradY).rgb, LUMA);
      let inkU = select(clamp((0.855 - lumU) * 2.6, 0.0, 1.0), clamp((0.66 - lumU) * 2.5, 0.0, 1.0), isNote);
      let inkV = select(clamp((0.855 - lumV) * 2.6, 0.0, 1.0), clamp((0.66 - lumV) * 2.5, 0.0, 1.0), isNote);
      let inkW = smoothstep(0.05, 0.48, textInk);
      let isPenStroke = isNote || (isBack && (un.y > 0.72 || rawSat > 0.11));
      // NEGATIVE gradient = CONCAVE deboss (-12 um offset/letterpress impression or -18 um scribed pen-nib groove INTO paper!)
      let dInk = vec2f(clamp(textInk - inkU, -0.45, 0.45), clamp(textInk - inkV, -0.45, 0.45));
      let debossDepth = select(0.36, 0.48, isPenStroke) * grazingFade;
      let fiberBleed = select(0.24, 0.16, isPenStroke);
      slopeU += (-dInk.x * debossDepth + fiberU * fiberBleed) * inkW;
      slopeV += (-dInk.y * debossDepth + fiberV * fiberBleed) * inkW;
      // Physical letterpress/pen rim squeeze: pigment pools slightly darker & glossier against pressed stroke perimeter walls
      let edgeSqueeze = clamp(length(dInk) * 2.1, 0.0, 1.0) * textInk;
      let densePigment = smoothstep(0.34, 0.04, rawLum);
      let targetInkGloss = select(mix(0.20, 0.55, densePigment) + 0.06 * edgeSqueeze, select(0.63, 0.44, isNote), isPenStroke);
      cc *= 1.0 - (0.055 * (gr.y - 0.5) + 0.045 * edgeSqueeze) * inkW;
      gloss = mix(gloss, targetInkGloss, inkW);
      matKind = select(MAT_PAPER, select(MAT_INK, MAT_PEN, isPenStroke), inkW > 0.14);
    }
  }

  let dL = dot(cn, L3);
  let shade = select(0.82 + 0.18 * abs(cn.z), (0.82 + 0.18 * (max(dL, 0.0) + 0.45 * max(-dL, 0.0))) / (0.82 + 0.18 * L3.z), isNote);
  // Polaroid dye-diffusion emulsion under PET Mylar has zero cellulose paper grain; uncoated/coated paper stocks retain natural fiber texture
  let stockGrain = select(1.0 + (gr.y - 0.5) * 0.03, 1.0, matKind == MAT_MYLAR);
  cc *= stockGrain * shade;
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
  if (soak > 0.05) {
    gloss = max(gloss, soak * 0.84);
    matKind = select(matKind, MAT_GEL, soak > 0.18);
  }
  let nCoat = normalize(cn + uAxis * slopeU + vAxis * slopeV);
  return FOut(
    srgb4(cc * exp(-1.5 * soak * min(c.ink.rgb, vec3f(1.2))), select(packAlpha(matKind, gloss), cov, phase == 1u)),
    packMat(nCoat, v.pos.xy)
  );
}`;

export function mountWgsl() {
const LOAD = Math.max(0, Math.round(Number(dbg.load) || 0));
const AGENT_WGSL = COMMON + /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> agents: array<vec4u>;
@group(0) @binding(2) var<storage, read_write> dep: array<atomic<u32>>;
@group(0) @binding(3) var trail: texture_2d<f32>;
@group(0) @binding(4) var etex: texture_2d<f32>;
@group(0) @binding(5) var gap: texture_2d<f32>;
@group(0) @binding(6) var light: texture_2d<f32>; // the renderer's light, 2 CSS px per texel: x sun, y lamp, z moon

var<private> rs: u32;
var<workgroup> wgChip: array<vec4f, ${NCH}>;

fn rnd() -> f32 { rs = pcg(rs); return f32(rs >> 8u) / 16777216.0; }
fn wrap(p: vec2f) -> vec2f { return p - floor(p / g.a.xy) * g.a.xy; }
fn dir(a: f32) -> vec2f { return vec2f(cos(a), sin(a)); }
fn toward(a: f32, b: f32, k: f32) -> f32 { return a + k * atan2(sin(b - a), cos(b - a)); }
fn packAgent(pos: vec2f, ang0: f32, puff: f32, ink: vec3f, nrg: f32, dith: f32) -> vec4u {
  let ang = ang0 - 6.2831853 * floor((ang0 + 3.14159265) * 0.15915494);
  let scInk = clamp(ink * (1.0 / 3.2) + vec3f(dith), vec3f(0.0), vec3f(1.0));
  return vec4u(bitcast<u32>(pos.x), bitcast<u32>(pos.y), pack2x16float(vec2f(ang, puff)), pack4x8unorm(vec4f(scInk, clamp(nrg, 0.0, 1.0))));
}
// The light falling on the desk here, less what the cards over it block: 0 in the dark or a card's shade, 1 in full light.
fn litAt(wp: vec2f, gsz: vec2i) -> f32 {
  let sw = max(g.a.w, 1e-3);
  let lp = clamp(vec2i(wp / sw * 0.5), vec2i(0), vec2i(textureDimensions(light)) - 1);
  let h1 = textureLoad(gap, clamp(vec2i(wp + LIGHT_DIR.xy * (4.5 * sw)), vec2i(0), gsz - 1), 0).r;
  let h2 = textureLoad(gap, clamp(vec2i(wp + LIGHT_DIR.xy * (16.0 * sw)), vec2i(0), gsz - 1), 0).r;
  return min(dot(textureLoad(light, lp, 0).rgb, vec3f(1.0)), 1.0) * cardLight(h1, h2);
}
fn sense(p: vec2f, gsz: vec2i, eMax: vec2i) -> vec2f {
  let wp = wrap(p); let ip = clamp(vec2i(wp), vec2i(0), gsz - 1);
  var v = textureLoad(trail, ip, 0).a;
  let ef = textureLoad(etex, clamp(vec2i(wp * 0.5), vec2i(0), eMax), 0).rg;
  let fRes = ef.g;
  let hungerFade = mix(0.54, 1.12, clamp(fRes * 2.2, 0.0, 1.0));
  v = v * hungerFade + (0.92 * fRes) / (1.0 + 0.9 * v);
  // Light pull (g.st.x): light draws agents in (> 0) or drives them off (< 0).
  return vec2f(v + ef.r * g.f.x + g.st.x * litAt(wp, gsz), fRes);
}

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  let nSim = u32(g.c.w);
  let sw = max(g.a.w, 1e-3);
  let nChips = min(u32(g.ch.x), ${NCH}u);
  if (nChips > 0u) {
    if (li < nChips) {
      let cf = g.chipf[li]; let foodW = g.chipf[${NCH}u + li].w;
      wgChip[li] = vec4f(cf.xy, select(0.0, max(cf.z * 0.5, 4.0), foodW > 0.01 && cf.z > 0.5), foodW);
    }
    workgroupBarrier();
  }

  let i = gid.x + u32(g.pq.z);
  let nAgents = arrayLength(&agents);
  if (i >= nAgents || f32(i) >= g.a.z) { return; }
  rs = pcg(i * 1664525u + pcg(u32(g.d.w) + 17u));
  let rawA = agents[i];
  var pos = vec2f(bitcast<f32>(rawA.x), bitcast<f32>(rawA.y));
  let ap = unpack2x16float(rawA.z);
  var ang = ap.x; var puff = ap.y;
  let in4 = unpack4x8unorm(rawA.w);
  var ink = in4.rgb * 3.2;
  var nrg = in4.a;
  if (g.jq.z > 0.5) {
    var best = -1.0; var bd = 1e12;
    for (var k = 0u; k < u32(g.d.z); k++) {
      if (g.cards[k].off.w >= 0.0) { continue; }
      let dd = distance(pos, g.cards[k].flat.xy);
      if (dd < bd) { bd = dd; best = f32(k); }
    }
    if (best >= 0.0) {
      agents[i] = packAgent(pos, ang, -1.0 - best, g.n.xyz, 0.05, 0.0);
    }
    return;
  }
  if (ap.y < 0.0) {
    let cid = u32(round(-ap.y - 1.0));
    let c = g.cards[cid];
    let since = c.off.w - f32(pcg(i ^ 0x9e3779b9u) >> 8u) / 16777216.0 * g.u.z;
    if (since < 0.0) { return; }
    puff = 0.0;
    if (since < 0.25) {
      let np = cardNodePos(cid, i % 3u);
      let outV = np - c.flat.xy;
      let baseAng = select(rnd() * 6.2831853, atan2(outV.y, outV.x), dot(outV, outV) > 1.0);
      ang = baseAng + (rnd() - 0.5) * 2.4;
      pos = wrap(np + dir(ang) * (rnd() * 14.0 * g.a.w));
      puff = 0.12 + 0.56 * pow(rnd(), 1.6);
      nrg = 0.85;
    }
  }
  if (rnd() < g.d.x * 0.45 && nSim > 0u) {
    let wgId = i >> 7u;
    let totalWg = max((nAgents + 127u) >> 7u, 1u);
    let ntx = max(u32(round(sqrt(f32(totalWg) * (g.a.x / max(g.a.y, 1.0))))), 1u);
    let nty = max((totalWg + ntx - 1u) / ntx, 1u);
    let tid = wgId % (ntx * nty);
    let home = (vec2f(f32(tid % ntx) + rnd(), f32(tid / ntx) + rnd()) / vec2f(f32(ntx), f32(nty))) * g.a.xy;
    agents[i] = packAgent(min(home, g.a.xy - 0.5), (rnd() - 0.5) * 6.2831853, 0.0, g.n.xyz, 0.05, 0.0);
    return;
  }
  let gsz = vec2i(g.a.xy);
  if (g.pq.w > 0.5) {
    let gp = textureLoad(gap, clamp(vec2i(pos), vec2i(0), gsz - 1), 0);
    pos = wrap(pos + gp.gb * (0.86 + 0.28 * rnd()));
    if (gp.a > 0.02) {
      let fl = length(gp.gb);
      if (fl > 1e-3) {
        let k = min(gp.a, 1.0) * (0.78 + 0.22 * rnd());
        ang = toward(ang, atan2(gp.b, gp.g) + (rnd() - 0.5) * 1.15, k);
        puff = max(puff, k);
      }
    }
  }
  puff *= g.y.y;
  let eMax = vec2i(textureDimensions(etex)) - 1;
  let ep = textureLoad(etex, clamp(vec2i(pos * 0.5), vec2i(0), eMax), 0);
  let e = ep.r;
  let sdBase = g.c.x;
  var nodeProx = ep.b;
  var chipSteer = 0.0;
  var chipAng = ang;
  for (var ci = 0u; ci < nChips; ci++) {
    let wc = wgChip[ci];
    let rad = wc.z;
    if (rad <= 0.0) { continue; }
    let foodW = wc.w;
    let rOuter = rad * 4.7 + sdBase;
    let dc = wc.xy - pos;
    if (dot(dc, dc) > rOuter * rOuter) { continue; }
    let ph0 = wc.x * 0.037 + wc.y * 0.053;
    let lobeAng = ph0 + f32(i % 3u) * 2.15 + 0.35 * sin(f32(i % 7u));
    let targetPt = wc.xy + vec2f(cos(lobeAng), sin(lobeAng)) * (rad * 0.46);
    let dq = targetPt - pos;
    let rReach = rad * 4.2 + sdBase;
    let d2 = dot(dq, dq);
    if (d2 <= rReach * rReach) {
      let dist = sqrt(d2);
      let rn = dist / rad;
      nodeProx = max(nodeProx, foodW * (1.0 - smoothstep(0.4, 3.6, rn)));
      let toAng = atan2(dq.y, dq.x);
      let spokeVal = 0.5 - 0.34 * sin(toAng * 3.0 + ph0) + 0.24 * cos(toAng * 4.0 - ph0 * 1.4);
      let corridor = smoothstep(0.38, 0.82, spokeVal);
      let wPull = foodW * corridor * smoothstep(4.0, 0.65, rn) * smoothstep(0.12, 0.65, rn);
      if (wPull > chipSteer && dist > 1.5) {
        chipSteer = wPull;
        chipAng = toAng;
      }
    }
  }
  let sd = sdBase * mix(1.0, 0.20, nodeProx);
  let sa = mix(g.c.y, 0.68, nodeProx * 0.55);
  let turn = g.c.z * mix(1.0, 1.45, nodeProx) * (1.0 - min(puff, 1.0));
  if (chipSteer > 0.001) {
    ang = toward(ang, chipAng + (rnd() - 0.5) * 0.45, 0.065 * chipSteer);
  }
  let fwd = dir(ang); let csa = cos(sa); let ssa = sin(sa);
  let dirL = vec2f(fwd.x * csa + fwd.y * ssa, fwd.y * csa - fwd.x * ssa);
  let dirR = vec2f(fwd.x * csa - fwd.y * ssa, fwd.y * csa + fwd.x * ssa);
  let sf = sense(pos + fwd * sd, gsz, eMax);
  let sl = sense(pos + dirL * sd, gsz, eMax);
  let sr = sense(pos + dirR * sd, gsz, eMax);
  let f = sf.x; let l = sl.x; let r = sr.x;
  if (f < l && f < r) { ang += (rnd() - 0.5) * 2.0 * turn; } else if (l > r) { ang -= turn; } else if (r > l) { ang += turn; }
  // Light scatter (g.pg.z): in light an agent loses its way, turning at random, up to any direction at 1 in full light.
  ang += (rnd() - 0.5) * 6.2831853 * g.pg.z * litAt(pos, gsz);
  ${LOAD ? `var burn = pos.x; for (var z = 0u; z < ${LOAD}u; z++) { burn = fract(burn * 1.618 + 0.37); } ang += burn * 1e-12;` : ''}
  pos = wrap(pos + dir(ang) * g.b.x * (1.0 + g.f.y * e + g.y.x * puff));

  let pCss = pos / sw;
  var maxW = 0.0;
  var im = u32(g.w.z);
  if (im != 0u) {
    let rateIn = 1.0 / max(60.0 * g.pq.x * 0.14, 1.0);
    while (im != 0u) {
      let j = firstTrailingBit(im); im &= im - 1u;
      let k = cardAt(j);
      let reachCss = g.cards[k].bound.x / sw + 64.0;
      let dp = vec3f(pCss.x - g.cards[k].r0.w, pCss.y - g.cards[k].r1.w, -g.cards[k].r2.w);
      if (dot(dp, dp) > reachCss * reachCss) { continue; }
      let c = g.cards[k];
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
  }
  let trHere = textureLoad(trail, clamp(vec2i(pos), vec2i(0), gsz - 1), 0);
  if (trHere.a > 0.06) {
    ink = mix(ink, trHere.rgb / trHere.a, 0.008 * (1.0 - maxW));
  }
  let rateOut = (1.0 - maxW) / max(60.0 * g.pq.y, 12.0);
  ink = mix(ink, g.n.xyz, clamp(rateOut, 0.0, 1.0));

  let foodHere = max(sf.y, 0.5 * (sl.y + sr.y));
  let relay = clamp((trHere.a - 0.22) * 0.92, 0.0, 0.78);
  nrg = clamp(max(nrg * 0.985, max(foodHere * 1.35, max(relay, maxW * 1.4))), 0.0, 1.0);

  let q = vec2u(min(pos, g.a.xy - 1.0)); let at = q.y * u32(g.a.x) + q.x;
  let amt = g.b.y * (0.07 + 1.32 * nrg) * (1.0 + 2.0 * e) * 128.0;
  let uA = amt + rnd();
  if (uA >= 1.0) {
    // Unbiased stochastic rounding at 1/128 fixed-point scale, packed into a SINGLE u32 atomicAdd per agent!
    // Check 8-bit lane headroom on hot vein pixels (>55 deposits) via 1 cached atomicLoad only when needed, preventing carry wrap across lanes.
    let dA = min(u32(uA), 15u);
    let dR = min(u32(max(ink.r, 0.0) * amt + rnd()), 15u);
    let dG = min(u32(max(ink.g, 0.0) * amt + rnd()), 15u);
    let dB = min(u32(max(ink.b, 0.0) * amt + rnd()), 15u);
    let pack4 = dR | (dG << 8u) | (dB << 16u) | (dA << 24u);
    if (pack4 != 0u) {
      let cur = atomicLoad(&dep[at]);
      if ((cur & 0xc0c0c0c0u) == 0u) {
        atomicAdd(&dep[at], pack4);
      } else if (maxW > 0.05 || (cur >> 24u) < 72u) {
        let okR = select(0u, dR, (cur & 0xffu) < 224u);
        let okG = select(0u, dG, ((cur >> 8u) & 0xffu) < 224u);
        let okB = select(0u, dB, ((cur >> 16u) & 0xffu) < 224u);
        let okA = select(0u, dA, (cur >> 24u) < 224u);
        let safePack = okR | (okG << 8u) | (okB << 16u) | (okA << 24u);
        if (safePack != 0u) { atomicAdd(&dep[at], safePack); }
      }
    }
  }
  agents[i] = packAgent(pos, ang, puff, ink, nrg, (rnd() - 0.5) * (1.0 / 255.0));
}`;
return { AGENT_WGSL };
}

const POST_COMMON = /* wgsl */ `
struct PostU {
  res: vec4f,     // xy: CW, CH; z: viewH; w: scrollY (device px)
  misc: vec4f,    // x: dpr; y: LW; z: LH; w: bootFade
  sunVec: vec4f,  // xyz: normalized S; w: sunActive (0 or 1)
  sunRay: vec4f,  // xy: sunDir2D; z: slopeZ; w: maxReachCss
  sunCol: vec4f,  // rgb: Rayleigh sunColor; w: nightPreserve
  skyAmb: vec4f,  // rgb: skyAmbientBase; w: aspect
  moonVec: vec4f, // xyz: normalized M; w: moonActive
  breeze: vec4f,  // xy: canopy breeze; zw: sunScreenUv
  lampPos: vec4f, // xyz: lamp3 (CSS px, z base); w: lampActive
  lampAim: vec4f, // xyz: spotAxis; w: focusBoost
  lampCol: vec4f, // rgb: lampColor * lampSwitch * surge; w: mieStrength
  focus: vec4f,   // xy: focusScreenPx; zw: lampCanvasPx
  twiDir: vec4f,  // xyz: bay-window twilight/moon sky dir; w: twilightAmt
  twiCol: vec4f,  // rgb: twilight afterglow -> dusk -> moonlight color; w: sheenGain
};
@group(0) @binding(0) var<uniform> u: PostU;

@vertex fn vsQuad(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let v = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(v[i], 0.0, 1.0);
}

fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
fn depthToZ(d: f32) -> f32 {
  if (d >= 0.9999) { return 0.0; }
  return clamp(1800.0 * (0.92 - d) / max(0.96 - d, 1e-4), -4.0, 1200.0);
}
`;

// Quarter-res analytical studio window, mullions, swaying tree canopy, and architect lamp illumination field (16x fewer pixels on 2x Retina, 0 heightfield raymarch artifacts).
export const LIGHT_WGSL = POST_COMMON + /* wgsl */ `
fn hash21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}
fn pnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p);
  let s = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), s.x),
             mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn fbm2(p: vec2f) -> f32 {
  return pnoise(p) * 0.65 + pnoise(p * 2.17 + 7.1) * 0.35;
}
fn fbm3(p: vec2f) -> f32 {
  return pnoise(p) * 0.55 + pnoise(p * 2.13 + 7.1) * 0.30 + pnoise(p * 4.41 + 19.3) * 0.15;
}

fn traceStudioWindow(P: vec3f, S: vec3f, fullTree: bool) -> f32 {
  let aspect = u.skyAmb.w;
  let nWall = vec2f(0.3746, 0.9272);
  let tWall = vec2f(0.9272, -0.3746);
  let wOrigin = vec2f(-0.08 * min(aspect, 1.25), -0.22);
  let denom = dot(S.xy, nWall);
  if (denom >= -0.04) { return 0.0; }
  let tau = dot(wOrigin - P.xy, nWall) / denom;
  if (tau <= 0.0) { return 0.0; }

  let hitXY = P.xy + tau * S.xy;
  let wx = dot(hitXY - wOrigin, tWall);
  let wz = P.z + tau * S.z;

  let soft = select(0.068 + 0.055 * tau, 0.032 + 0.038 * tau, fullTree);
  let halfW = max(0.68, aspect * 0.45);
  let inX = smoothstep(-halfW - soft, -halfW + soft, wx) * (1.0 - smoothstep(halfW - soft, halfW + soft, wx));
  let inZ = smoothstep(0.025 - soft, 0.025 + soft, wz) * (1.0 - smoothstep(1.24 - soft, 1.24 + soft, wz));
  let paneOpen = inX * inZ;
  if (paneOpen <= 0.001) { return 0.0; }

  let barHalf = 0.011;
  let barSoft = select(0.048 + 0.045 * tau, 0.020 + 0.026 * tau, fullTree);
  let mOff = halfW * 0.34;
  let vBar1 = smoothstep(barHalf, barHalf + barSoft, abs(wx + mOff));
  let vBar2 = smoothstep(barHalf, barHalf + barSoft, abs(wx - mOff));
  let hBar1 = smoothstep(barHalf, barHalf + barSoft, abs(wz - 0.50));
  let hBar2 = smoothstep(barHalf, barHalf + barSoft, abs(wz - 0.86));
  let muntins = mix(select(0.58, 0.26, fullTree), 1.0, vBar1 * vBar2 * hBar1 * hBar2);

  let tauTree = (dot(wOrigin - P.xy, nWall) - 0.32) / denom;
  let treeXY = P.xy + tauTree * S.xy;
  let tx = dot(treeXY - wOrigin, tWall);
  let tz = P.z + tauTree * S.z;
  let cornerMask = smoothstep(0.36, 0.96, tz) * (0.40 + 0.60 * smoothstep(0.10, halfW * 0.82, abs(tx)));
  var foliage = 1.0;
  if (cornerMask > 0.002) {
    let q = (vec2f(tx, tz) + u.breeze.xy) * 4.8;
    let canopy = select(fbm2(q), fbm3(q), fullTree);
    foliage = 1.0 - cornerMask * (1.0 - smoothstep(0.34, 0.64, canopy)) * 0.68;
  }

  return paneOpen * muntins * foliage;
}

@fragment fn fsLight(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let fullFp = fp.xy * (u.res.xy / u.misc.yz);
  let dpr = u.misc.x;
  let screenRes = vec2f(u.res.x, max(u.res.z, 1.0));
  let screenFp = vec2f(fullFp.x, fullFp.y - u.res.w);
  let uv = clamp(screenFp / screenRes, vec2f(0.001), vec2f(0.999));
  let P = vec3f((uv.x - 0.5) * u.skyAmb.w, uv.y, 0.0);

  var sunVis = 0.0;
  if (u.sunVec.w > 0.0) {
    sunVis = traceStudioWindow(P, u.sunVec.xyz, true);
  }

  var lampVis = 0.0;
  if (u.lampPos.w > 0.0) {
    let lamp3 = vec3f(u.lampPos.xy, max(u.lampPos.z, 90.0));
    let toFrag = vec3f(screenFp / dpr, 0.0) - lamp3;
    let r2 = dot(toFrag, toFrag);
    let lDir3 = -toFrag / max(sqrt(r2), 1.0);
    let spotCone = smoothstep(0.36, 0.86, dot(-lDir3, u.lampAim.xyz));
    let distAtten = 1.0 / (1.0 + r2 * (1.0 / 462400.0));
    let headSpill = 0.46 / (1.0 + r2 * (1.0 / 144400.0));
    let focusDiff = (screenFp - u.focus.xy) / vec2f(max(screenRes.x * 0.62, screenRes.y * 0.48), screenRes.y * 0.82);
    let readingFill = exp(-dot(focusDiff, focusDiff) * 5.2) * (0.24 + 0.44 * u.lampAim.w);
    lampVis = clamp(max(spotCone * distAtten * 1.44, headSpill) + readingFill, 0.0, 1.0);
  }

  var moonVis = 0.0;
  if (u.moonVec.w > 0.0) {
    moonVis = traceStudioWindow(P, u.moonVec.xyz, false);
  }

  return vec4f(clamp(sunVis, 0.0, 1.0), clamp(lampVis, 0.0, 1.0), clamp(moonVis, 0.0, 1.0), 1.0);
}
`;

export const POST_WGSL = POST_COMMON + /* wgsl */ `
@group(0) @binding(1) var colTex: texture_2d<f32>;
@group(0) @binding(2) var depTex: texture_depth_2d;
@group(0) @binding(3) var lightTex: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var matTex: texture_2d<f32>;

const P_BASES = array<f32, 8>(0.0, 4.0, 46.0, 82.0, 100.0, 144.0, 194.0, 240.0);
const P_INVSP = array<f32, 8>(1.0 / 3.0, 1.0 / 41.0, 1.0 / 35.0, 1.0 / 17.0, 1.0 / 43.0, 1.0 / 49.0, 1.0 / 45.0, 1.0 / 15.0);
const P_LOS   = array<f32, 8>(0.018, 0.030, 0.030, 0.030, 0.220, 0.030, 0.030, 0.860);
const P_GSPAN = array<f32, 8>(0.018, 0.550, 0.620, 0.530, 0.700, 0.950, 0.910, 0.120);

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn h21p(p: vec2f) -> f32 { var q = fract(p * vec2f(0.1031, 0.1030)); q += dot(q, q.yx + 33.33); return fract((q.x + q.y) * q.x); }
fn pnoisep(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21p(i), h21p(i + vec2f(1.0, 0.0)), s.x), mix(h21p(i + vec2f(0.0, 1.0)), h21p(i + vec2f(1.0, 1.0)), s.x), s.y);
}

fn ggxD(NoH: f32, rough: f32, minA2: f32) -> f32 {
  let a = rough * rough;
  let a2 = max(a * a, minA2);
  let d = NoH * NoH * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

const N_WIN = vec3f(0.380, 0.740, -0.555);
const T_WIN_X = vec3f(0.890, -0.456, 0.0);
const U_WIN_Y = vec3f(0.253, 0.493, 0.832);

// Off-axis studio window reflection: softly out-of-focus at head-on rest (never stamping dark crossbars over dark artwork!)
// and blooming naturally when cards tilt, flip, or catch curved Mylar meniscus / twilight grazing angles.
fn evalWindowRefl(P: vec3f, R: vec3f, rough: f32, aspect: f32) -> vec3f {
  let pWin0 = vec3f(-0.16 * aspect, -0.14, 0.94);
  let denom = dot(R, N_WIN);
  if (denom >= -0.05) { return vec3f(0.0); }
  let tau = dot(pWin0 - P, N_WIN) / denom;
  if (tau <= 0.0) { return vec3f(0.0); }

  let dH = (P + tau * R) - pWin0;
  let wx = dot(dH, T_WIN_X);
  let wy = dot(dH, U_WIN_Y);

  let blur = 0.085 + rough * rough * 0.44;
  let inX = smoothstep(-0.62 - blur, -0.62 + blur, wx) * (1.0 - smoothstep(0.56 - blur, 0.56 + blur, wx));
  let mainY = smoothstep(-0.46 - blur, -0.46 + blur, wy) * (1.0 - smoothstep(0.26 - blur, 0.26 + blur, wy));
  let transY = smoothstep(0.32 - blur, 0.32 + blur, wy) * (1.0 - smoothstep(0.62 - blur, 0.62 + blur, wy)) * 0.78;
  let pane = inX * max(mainY, transY);
  if (pane <= 0.001) { return vec3f(0.0); }

  let barHalf = 0.012;
  let barBlur = 0.055 + rough * rough * 0.34;
  let v1 = smoothstep(barHalf, barHalf + barBlur, abs(wx + 0.19));
  let v2 = smoothstep(barHalf, barHalf + barBlur, abs(wx - 0.17));
  let h1 = smoothstep(barHalf, barHalf + barBlur, abs(wy + 0.09));
  let h2 = smoothstep(barHalf, barHalf + barBlur, abs(wy - 0.11));
  // Soft out-of-focus architectural mullions (0.78..0.94): never harsh black tic-tac-toe bars over dark photos!
  let muntinContrast = mix(0.78, 0.95, smoothstep(0.08, 0.48, rough));
  let muntins = mix(muntinContrast, 1.0, v1 * v2 * h1 * h2);

  // Swaying outdoor tree canopy visible only in upper-outer window panes (culls Perlin noise on 65% of window rays)
  let treeCorner = smoothstep(-0.08, 0.46, wy) * (0.35 + 0.65 * smoothstep(0.08, 0.48, abs(wx)));
  var foliage = 1.0;
  if (treeCorner > 0.005) {
    let qTree = (vec2f(wx, wy) + u.breeze.xy) * 4.6;
    let leafNoise = pnoisep(qTree) * 0.65 + pnoisep(qTree * 2.13 + 7.1) * 0.35;
    let leafBlur = smoothstep(0.08, 0.52, rough);
    foliage = 1.0 - treeCorner * (1.0 - smoothstep(0.28 - 0.20 * leafBlur, 0.68 + 0.20 * leafBlur, leafNoise)) * mix(0.24, 0.08, leafBlur);
  }

  // Vertical zenith-to-horizon color temperature gradient across the window panes
  let hT = smoothstep(-0.42, 0.46, wy);
  let skyTint = mix(vec3f(1.12, 1.02, 0.90), vec3f(0.88, 0.96, 1.12), hT);
  let skyIntensity = (0.72 + 0.32 * hT) * (0.86 + 0.18 * smoothstep(0.50, -0.50, wx));
  return skyTint * (pane * skyIntensity * muntins * foliage);
}

@fragment fn fsPost(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let sz = vec2i(u.res.xy);
  let ip = clamp(vec2i(fp.xy), vec2i(0), sz - 1);
  // Hardware -srgb view on colTex decodes IEC sRGB -> linear float in 0 ALU/SFU cycles while leaving .a linear!
  let colSample = textureLoad(colTex, ip, 0);
  var surfLin = colSample.rgb;
  let surfLum = luma(surfLin);
  let code = u32(round(colSample.a * 255.0));
  let loHalf = select(select(2u, 3u, code >= 82u), select(0u, 1u, code >= 4u), code < 46u);
  let hiHalf = select(select(6u, 7u, code >= 240u), select(4u, 5u, code >= 144u), code < 194u);
  let matId = select(hiHalf, loHalf, code < 100u);
  let gloss = P_LOS[matId] + clamp((f32(code) - P_BASES[matId]) * P_INVSP[matId], 0.0, 1.0) * P_GSPAN[matId];

  let nComp = (textureLoad(matTex, ip, 0).xy - vec2f(0.5)) * 1.8;
  let nXY = nComp * abs(nComp);
  let dpr = u.misc.x;
  let isPaper = matId == 0u;
  let z0 = select(0.0, depthToZ(textureLoad(depTex, ip, 0)), !isPaper || u.twiDir.w > 0.01 || u.lampPos.w > 0.0);

  let lf = textureSampleLevel(lightTex, samp, fp.xy / u.res.xy, 0.0).rgb; // x: sunVis, y: lampVis, z: windowSkyVis
  let screenRes = vec2f(u.res.x, max(u.res.z, 1.0));
  let screenFp = vec2f(fp.x, fp.y - u.res.w);
  let uv = clamp(screenFp / screenRes, vec2f(0.001), vec2f(0.999));
  let aspect = u.skyAmb.w;
  let resCssY = max(screenRes.y / dpr, 1.0);
  let P = vec3f((uv.x - 0.5) * aspect, uv.y, z0 / resCssY);

  let n2 = dot(nXY, nXY);
  let N_coat = select(normalize(vec3f(nXY, 0.2)), vec3f(nXY, sqrt(1.0 - n2)), n2 <= 0.96);
  let hasTilt = n2 > 0.00025;
  let N = N_coat;

  let isInk = matId == 1u;      // -12 um debossed fiber-absorbed offset/letterpress ink
  let isPen = matId == 2u;      // -18 um scribed pen groove / sticky-note acrylic adhesive
  let isGraphite = matId == 3u; // -6 um burnished semi-metallic carbon-platelet pencil tally
  let isToner = matId == 4u;    // +14 um raised fused polymer laser toner on clay-coated stock
  let isStamp = matId == 5u;    // +90 um stamp wafer + +28 um raised oil-varnish intaglio ridges
  let isGel = matId == 6u;      // +120 um translucent water-rich hydro-gel / oiled chip
  let isMylar = matId == 7u;    // -180 um recessed high-IOR stretched PET Polaroid Mylar

  let coat = select(smoothstep(0.06, 0.18, gloss), 0.0, isPaper);
  // Absorbed paper ink stays micro-diffused by cellulose fibers (min rough 0.26); fused toner (0.14), intaglio oil (0.075), and PET Mylar (0.056) form true smooth films
  let minRough = select(select(select(select(0.075, 0.145, isToner), 0.26, isInk), 0.22, isPen || isGraphite), 0.056, isMylar);
  let rough = clamp(1.02 - gloss * 0.94, minRough, 0.88);

  let twiAmt = u.twiDir.w;
  var V = vec3f(0.0, 0.0, 1.0);
  var NoV = 1.0;
  var omv2 = 0.0;
  var F_coat = vec3f(0.0);
  if (coat > 0.01 || twiAmt > 0.01) {
    // Subtle live head-parallax tied to cursor focus so window mullions & ink/stamp glints shift naturally as you inspect the desk
    let focusOff = clamp(u.focus.xy / screenRes, vec2f(0.0), vec2f(1.0)) - vec2f(0.5);
    let eyePos = vec3f((0.14 - focusOff.x * 0.085) * aspect, 1.08 - focusOff.y * 0.075, 1.10);
    V = normalize(eyePos - P);
    NoV = clamp(dot(N_coat, V), 0.08, 1.0);
    let omv = 1.0 - NoV;
    omv2 = omv * omv;
    if (coat > 0.01) {
      let f5 = omv2 * omv2 * omv;
      // Distinct physical IOR / F0 per material layer
      var f0 = vec3f(0.039); // coated paper / stamp rag paper base (IOR ~1.49)
      if (isInk) {
        f0 = vec3f(0.046, 0.038, 0.030);
      } else if (isPen) {
        f0 = select(vec3f(0.036, 0.036, 0.037), vec3f(0.055, 0.043, 0.052), gloss > 0.30);
      } else if (isGraphite) {
        f0 = vec3f(0.115, 0.115, 0.122);
      } else if (isToner) {
        f0 = mix(vec3f(0.038), vec3f(0.053, 0.053, 0.054), smoothstep(0.28, 0.75, gloss));
      } else if (isStamp) {
        f0 = mix(vec3f(0.039, 0.038, 0.036), vec3f(0.056, 0.050, 0.042), smoothstep(0.36, 0.85, gloss));
      } else if (isGel) {
        f0 = select(vec3f(0.023, 0.024, 0.023), vec3f(0.046, 0.046, 0.045), z0 > 0.15);
      } else if (isMylar) {
        let petPh = NoV * 11.5 + (P.x - P.y) * 2.6;
        let petIrid = vec3f(cos(petPh), cos(petPh + 2.094), cos(petPh + 4.189)) * (0.0034 * smoothstep(0.14, 0.62, omv));
        f0 = vec3f(0.060, 0.061, 0.063) + petIrid;
      }
      F_coat = (f0 + (vec3f(1.0) - f0) * mix(f5, omv2 * omv, select(0.0, 0.35, isGraphite))) * coat;
    }
  }

  let moonVis = lf.z * u.moonVec.w;
  let winFalloff = clamp(1.16 - uv.y * 0.52 + (0.5 - uv.x) * u.twiDir.x * 0.45, 0.45, 1.32);
  var totalLight = u.skyAmb.rgb * mix(1.0, winFalloff, u.twiDir.w * 0.55) + vec3f(0.042, 0.058, 0.104) * moonVis;
  var specSheen = vec3f(0.0);
  var sunGlowAdd = vec3f(0.0);

  if (coat > 0.01) {
    let R = reflect(-V, N_coat);
    let winRefl = evalWindowRefl(P, R, rough, aspect);
    if (winRefl.x + winRefl.y + winRefl.z > 0.002) {
      // Subtle resting Mylar glass depth (~2.5%) that blooms naturally when a card tilts, hovers, flips, or curls at the meniscus!
      let tiltBloom = mix(0.26, 1.0, smoothstep(0.035, 0.22, length(nXY)));
      let daySkyCol = (u.skyAmb.rgb * 1.15 + u.sunCol.rgb * (0.55 * clamp(u.sunVec.w, 0.0, 1.0) * (0.35 + 0.65 * lf.x))) * tiltBloom;
      let twiSkyCol = u.twiCol.rgb * (u.twiDir.w * u.twiCol.w * 2.1 * mix(0.55, 1.0, tiltBloom) * mix(0.58 + 0.42 * winFalloff, 0.30 + 0.70 * lf.z, clamp(u.moonVec.w, 0.0, 1.0)));
      let focusSharp = 1.0 / (1.0 + rough * rough * 1.85);
      specSheen += (daySkyCol + twiSkyCol) * winRefl * F_coat * focusSharp;
    }
  }

  // Live 3D diffuse micro-relief strength: exaggerates subtle debossed letterpress (-12 um) vs raised toner (+14 um) & intaglio (+28 um) under raking light
  let reliefAmp = select(1.0, 1.35, isInk || isPen || isToner || isStamp);

  if (twiAmt > 0.01) {
    let W = u.twiDir.xyz;
    let Hw = normalize(W + V);
    let NoHw = max(dot(N_coat, Hw), 0.0);
    let winMask = mix(0.55 + 0.45 * winFalloff, 0.35 + 0.65 * lf.z, clamp(u.moonVec.w, 0.0, 1.0));
    if (coat > 0.01 && dot(N_coat, W) > 0.0) {
      let dW = min(ggxD(NoHw, max(rough, 0.18), 0.016), 13.0);
      specSheen += u.twiCol.rgb * F_coat * ((dW / (4.0 * NoV)) * 2.75 * twiAmt * winMask * u.twiCol.w);
    }
    let nh = max(dot(N, Hw), 0.0);
    let nh2 = nh * nh;
    // Oren-Nayar grazing cellulose fiber velvet on bare uncoated paper
    let paperFiber = (nh2 * nh2 * 0.024 + omv2 * 0.012) * winFalloff * select(0.0, 1.0, isPaper);
    specSheen += u.twiCol.rgb * (paperFiber * twiAmt * winMask * u.twiCol.w);
  }

  if (u.sunVec.w > 0.0) {
    let S = u.sunVec.xyz;
    var nDotS = 1.0;
    if (hasTilt) {
      let sRel = normalize(vec3f(S.x * reliefAmp, S.y * reliefAmp, S.z * 1.12));
      let dSunRel = (dot(N, sRel) - sRel.z) * select(0.55, 1.25, !isPaper);
      nDotS = clamp(1.0 + dSunRel, 0.58, select(1.04, 1.22, !isPaper));
    }
    totalLight += u.sunCol.rgb * (lf.x * nDotS);
    if (lf.x > 0.02 && coat > 0.01 && dot(N_coat, S) > 0.0) {
      let Hs = normalize(S + V);
      let NoHs = max(dot(N_coat, Hs), 0.0);
      let lowSun = 1.0 + 1.15 * (1.0 - clamp(S.z * 1.6, 0.0, 1.0));
      let dS = min(ggxD(NoHs, max(rough, 0.11), 0.007), 22.0);
      specSheen += u.sunCol.rgb * F_coat * ((dS / (4.0 * NoV)) * 1.85 * lf.x * lowSun);
    }
    if (u.lampCol.w > 0.001) {
      let dSun = length((uv - u.breeze.zw) * vec2f(aspect, 1.0));
      sunGlowAdd = u.sunCol.rgb * (exp(-dSun * 2.2) * u.lampCol.w);
    }
  }

  if (u.lampPos.w > 0.0 && lf.y > 0.001) {
    let lampZ = max(u.lampPos.z, z0 + 90.0);
    let lDir3 = normalize(vec3f(u.lampPos.xy, lampZ) - vec3f(screenFp / dpr, z0));
    var nDotL = 1.0;
    if (hasTilt) {
      let lRel = normalize(vec3f(lDir3.x * reliefAmp, lDir3.y * reliefAmp, lDir3.z * 1.08));
      let dLampRel = (dot(N, lRel) - lRel.z) * select(0.52, 1.25, !isPaper);
      nDotL = clamp(1.0 + dLampRel, 0.60, select(1.035, 1.22, !isPaper));
    }
    if (coat > 0.01 && dot(N_coat, lDir3) > 0.0) {
      let Hl = normalize(lDir3 + V);
      let NoHl = max(dot(N_coat, Hl), 0.0);
      let dBulb = min(ggxD(NoHl, max(rough, 0.10), 0.006), 24.0);
      let dHood = min(ggxD(NoHl, max(rough, 0.26), 0.038), 7.0);
      let bulbCol = mix(u.lampCol.rgb, vec3f(luma(u.lampCol.rgb) * 1.25), 0.32);
      specSheen += (bulbCol * (dBulb * 1.38) + u.lampCol.rgb * (dHood * 1.55)) * (F_coat / (4.0 * NoV)) * lf.y;
    }
    totalLight += u.lampCol.rgb * (lf.y * 1.03 * nDotL);
  }

  let nightPreserve = u.sunCol.w;
  if (nightPreserve > 0.02 && isMylar) {
    let floorLight = vec3f(0.25 + 0.36 * clamp(lf.y * u.lampPos.w, 0.0, 1.0));
    totalLight = mix(totalLight, max(totalLight, floorLight), 0.55 * nightPreserve);
  }

  // Saunderson total-internal-reflection darkening & chroma depth: strongest in thick Mylar film & intaglio varnish, absent on porous paper ink
  let filmDepth = select(0.0, smoothstep(0.45, 0.95, gloss), isMylar || isToner || isStamp || (isGel && z0 <= 0.15));
  if (filmDepth > 0.02) {
    surfLin = mix(vec3f(surfLum), surfLin, 1.0 + 0.085 * filmDepth) * mix(1.0, 0.93 + 0.07 * surfLum, filmDepth);
  }

  // Compress bright reflections over the photograph, retaining the moving glint on tilted film.
  if (isMylar) { specSheen /= 1.0 + 24.0 * luma(specSheen); }
  let specAntiBleach = 1.0 - 0.50 * smoothstep(0.66, 0.94, surfLum);
  let fMean = dot(F_coat, vec3f(0.3333));
  // Natural incandescent film shoulder: keeps matte white Bristol cardstock warm ivory (~0.95) so pure 1.0 highlights belong exclusively to specular glints!
  let diffuseShoulder = surfLin * totalLight * (1.0 - fMean * 0.72);
  let baseRolled = diffuseShoulder / (vec3f(1.0) + max(diffuseShoulder - vec3f(0.76), vec3f(0.0)) * 0.82);
  var lit = baseRolled + specSheen * specAntiBleach + sunGlowAdd * (0.35 + 0.65 * surfLum);
  let chShoulder = lit / (vec3f(1.0) + max(lit - vec3f(0.88), vec3f(0.0)) * 0.52);
  let lumShoulder = luma(chShoulder);
  lit = mix(chShoulder, vec3f(lumShoulder), smoothstep(0.86, 1.12, lumShoulder) * 0.34);

  lit = mix(surfLin, lit, u.misc.w);
  // 1-LSB perceptual IGN dither scaled by local dLin/dSrgb derivative (2.4 / 255 * L^(7/12), clamped to sRGB toe slope 1/(12.92*255))
  // before 0-cycle hardware -srgb ROP encoding!
  let lClamp = clamp(lit, vec3f(0.0), vec3f(1.0));
  let lSq = sqrt(lClamp);
  let dStep = max(vec3f(1.0 / (12.92 * 255.0)), lSq * sqrt(sqrt(lSq)) * (2.28 / 255.0));
  return vec4f(clamp(lClamp + dStep * (ign(fp.xy) - 0.5), vec3f(0.0), vec3f(1.0)), 1.0);
}
`;
