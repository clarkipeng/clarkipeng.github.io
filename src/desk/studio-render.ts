import type { Studio } from './studio.ts';
import { createRoom } from './room.ts';
import { WEATHER } from './weather.ts';
import { COMMON } from './wgsl.ts';

const LIGHTING =
  COMMON +
  /* wgsl */ `
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var materials: texture_2d<f32>;
@group(0) @binding(4) var sunlight: texture_depth_2d;
@group(0) @binding(5) var lamplight: texture_depth_2d;
@group(0) @binding(6) var compare: sampler_comparison;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
fn rayAt(pixel: vec2f) -> vec3f {
  let xy = (pixel / g.pg.xy * 2.0 - 1.0 + vec2f(0,g.options.w)) / g.eye.w;
  return g.forward.xyz + g.right.xyz * xy.x * g.right.w + g.down.xyz * xy.y;
}
fn world(pixel: vec2f, d: f32) -> vec3f {
  let ray = rayAt(pixel);
  let floorT = (g.eye.z + 9.0) / max(0.0001, -ray.z);
  return g.eye.xyz + ray * select(g.down.w / max(1.0 - d, 1e-5), floorT, d == 1.0);
}
// Shadow map depth encodes height above the receiver plane. Increase the filter
// footprint with the separation of the blocker and receiver, keeping contacts sharp.
fn visibility(tex: texture_depth_2d, p: vec3f, n: vec3f, lamp: bool) -> f32 {
  if (g.sun.w < 0.5) { return 1.0; }
  let clip = lightClip(p, lamp);
  let uv = clip.xy / clip.w * vec2f(0.5,-0.5) + 0.5;
  if (clip.w <= 0.0 || clip.z > clip.w || any(abs(uv - 0.5) >= vec2f(0.498))) { return 1.0; }
  let size = vec2f(textureDimensions(tex));
  let depthScale = select(3400.0,1600.0,lamp);
  let reference = clip.z / clip.w - (0.48 + (1.0 - n.z) * 12.0) / depthScale;
  let gap = max(0.0, reference - textureLoad(tex, vec2i(uv * size), 0)) * depthScale;
  let r = min(6.0, 1.1 + gap * select(0.016,0.047,lamp));
  var vis = 0.0;
  for (var i = 0u; i < 12u; i++) {
    let t = f32(i) * 2.399963;
    let disk = vec2f(cos(t),sin(t)) * sqrt((f32(i)+0.5)/12.0);
    vis += textureSampleCompareLevel(tex, compare, uv + disk * r / size, reference);
  }
  return vis / 12.0;
}
fn contact(pixel: vec2f, p: vec3f, n: vec3f) -> f32 {
  var sum = 0.0;
  for (var i = 0u; i < 16u; i++) {
    let t = f32(i) * 2.399963;
    let r = (2.0 + f32(i*i)*0.12) * g.pg.x / g.st.z;
    let ip = clamp(vec2i(pixel + vec2f(cos(t),sin(t))*r),vec2i(0),vec2i(g.pg.xy)-1);
    let delta = world(vec2f(ip)+0.5,textureLoad(depth,ip,0)) - p;
    let d = max(0.1,length(delta));
    sum += max(0.0,dot(n,delta) / d - 0.04) * (1.0 - smoothstep(2.0,52.0,d));
  }
  return 1.0 - min(0.66,sum * 0.11);
}
fn walnut(p: vec2f) -> vec3f {
  let row = floor(p.y / 245.0);
  let t = vec2f(p.x, p.y + row * 710.0);
  let bend = 18.0 * vnoise(t/vec2f(370.0,180.0)) + 2.3 * vnoise(t/vec2f(112.0,34.0));
  let uv = vec2f(t.x, t.y + bend);
  let pores = vnoise(uv/vec2f(16.0,1.3));
  let grain = vnoise(uv/vec2f(112.0,5.0));
  let band = vnoise(uv/vec2f(285.0,37.0));
  let seam = smoothstep(0.0,1.3,abs(fract(p.y/245.0+0.5)-0.5)*245.0);
  let value = 0.52 + 0.43 * band + 0.24 * grain + 0.17 * pores + 0.12 * h21(vec2f(row,5.0));
  return vec3f(0.235,0.123,0.068) * value * mix(0.58,1.0,seam);
}
${WEATHER}
// Distant ridges have progressively less parallax than the near treeline.
fn outdoors(p: vec3f, V: vec3f, h: f32) -> vec3f {
  let daylight = smoothstep(-0.22,0.23,h);
  let dusk = sunset(h);
  let rain = g.weather.x;
  let snow = g.weather.y;
  let cover = rain+snow;
  var drop = vec3f(0.0);
  if (rain>0.0) { drop = beads(p.xz,false) + beads(p.xz,true); }
  let q = (p.xz+drop.xy*37.0) / vec2f(2420.0,1132.0) + vec2f(0.19,-0.15);
  let x = q.x - 0.36 * V.x;
  let y = q.y - 0.23 * V.z;
  let sun = vec2f(0.52+g.sun.x*0.24,0.49+h*0.48);
  let d = length((vec2f(x,y)-sun)*vec2f(2.14,1.0));
  var sky = cloudsAt(vec2f(x,y),h,daylight,d);
  let stars = h21(floor(vec2f(x,y)*vec2f(540.0,253.0)));

  for(var j=0u; j<4u; j++){
    let k = f32(j);
    let u = x + k*0.053*V.x + k*7.9;
    let peak = vnoise(vec2f(u*5.6, k)) * 0.21 + vnoise(vec2f(u*16.0,k)) * 0.077 + vnoise(vec2f(u*65.0,k))*0.022;
    let trees = vnoise(vec2f(u*460.0,k)) * (0.008+0.008*k);
    let ridge = 0.31 - k*0.087 + peak + trees;
    let mist = mix(vec3f(0.39,0.59,0.72),vec3f(0.038,0.13,0.128),k/3.0);
    let lit = mix(mist, vec3f(0.43,0.12,0.25),dusk*(0.72-0.13*k));
    var mountain = mix(vec3f(0.012,0.025,0.057)*(1.0-k*0.21),lit,daylight);
    let canopy = vnoise(vec2f(u*185.0,y*41.0)) + 0.5*vnoise(vec2f(u*677.0,y*244.0));
    mountain *= 0.68 + 0.26*canopy + 0.11*vnoise(vec2f(u*44.0,y*12.0));
    mountain += vec3f(0.19,0.20,0.185) * smoothstep(0.0,0.25,ridge-y) * daylight * (1.0-0.23*k);
    mountain += vec3f(0.51,0.32,0.115)*exp(-d*4.3)*daylight;
    mountain += vec3f(1.0,0.6,0.19) * (1.0-daylight) * smoothstep(0.986,1.0,stars) * smoothstep(0.1,0.27,y);
    let fog = mix(vec3f(0.035,0.052,0.1),vec3f(0.32,0.42,0.54)+snow*0.3,daylight);
    let ice = smoothstep(0.48,0.74,0.51*canopy+0.39*peak+ridge-y);
    mountain = mix(mountain,fog,snow*ice*0.77);
    mountain = mix(mountain,fog,cover*(0.72-0.165*k));
    sky = mix(sky,mountain,1.0-smoothstep(ridge-0.006,ridge+0.006,y));
  }
  if (cover>0.0) {
    let flakes = precipitation(p,V,snow>0.0);
    sky = mix(sky,vec3f(0.78,0.88,1.0)*(0.57+daylight*0.6),flakes);
    if (rain>0.0) {
      let glint = smoothstep(0.22,0.62,drop.y-0.28*drop.x);
      sky = sky*(1.0-0.43*drop.z) + vec3f(0.61,0.77,0.94)*glint*drop.z*(0.39+0.43*daylight);
    }
  }
  let border = min(min(p.x+410.0,1910.0-p.x),min(p.z-230.0,1250.0-p.z));
  return sky*(0.82+0.18*smoothstep(0.0,24.0,border)) + vec3f(0.014,0.011,0.009)*g.lamp.w;
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let ip = vec2i(fp.xy);
  let d = textureLoad(depth,ip,0);
  let p = world(fp.xy,d);
  let V = normalize(-rayAt(fp.xy));
  let paint = textureLoad(scene,ip,0);
  var base = paint.rgb;
  let surface = textureLoad(materials,ip,0);
  let kind = u32(round(surface.w*255.0));
  if (kind == 2u) {
    let distance = length(p.xy - vec2f(780.0,450.0));
    let fade = smoothstep(1000.0,2800.0,distance);
    base = mix(walnut(p.xy), vec3f(0.044,0.021,0.014),fade);
  }
  let comp = (surface.xy - 0.5) * 1.8;
  let xy = comp * abs(comp);
  var n = normalize(vec3f(xy,sqrt(max(0.001,1.0-dot(xy,xy)))));
  if (kind != 0u) { n = normalize(surface.xyz*2.0-1.0); }
  let film = select(0.0,1.0,paint.a >= 239.5/255.0 && d < 1.0);
  let h = g.forward.w;
  let daylight = smoothstep(-0.21,0.34,h);
  if (d == 1.0) { return vec4f(vec3f(0.075,0.051,0.039)*(0.26+daylight),1.0); }
  let toBulb = g.lamp.xyz-g.eye.xyz;
  let rayOffset = length(cross(V,toBulb));
  let visibleBulb = smoothstep(-0.35,0.38,dot(g.aim.xyz,-normalize(toBulb)));
  let glow = vec3f(0.84,0.38,0.095)*visibleBulb*g.lamp.w * exp(-rayOffset/102.0) * smoothstep(-80.0,50.0,dot(g.lamp.xyz-p,V));
  if (kind == 8u) { return vec4f(outdoors(p,V,h)+glow,1.0); }
  let cover = g.weather.x + g.weather.y;
  let dusk = sunset(h)*(1.0-cover*0.85);
  let blue = mix(vec3f(0.034,0.056,0.115),vec3f(0.47,0.54,0.64),daylight);
  let sky = mix(blue * (1.0-g.weather.x*vec3f(0.50,0.4,0.28)+g.weather.y*vec3f(0.04,0.09,0.16)),vec3f(0.355,0.19,0.32),dusk);

  let skyGrad = 1.1 - 0.29 * smoothstep(-120.0,1100.0,p.y);
  let bounce = vec3f(0.13,0.072,0.04) * daylight * (1.0-n.z);
  let ambient = mix(vec3f(0.1),sky * skyGrad * (0.5+0.5*n.z) + bounce,g.options.x);
  var ao = 1.0;
  if (g.sun.w > 0.5) { ao = contact(fp.xy,p,n); }
  var color = base * ambient * ao;
  if (kind == 1u || kind == 3u) {
    // Indirect light falls away from the window reveal and underneath the sill.
    let border = abs(p.xz-vec2f(750.0,734.0))-vec2f(1255.0,588.0);
    let edgeDistance = length(max(vec2f(0),border));
    let tooth = h21(floor(p.xz*0.61));
    let falloff = 1.0-smoothstep(0.0,1170.0,edgeDistance);
    let belowSill = (1.0-smoothstep(90.0,150.0,p.z))*smoothstep(0.0,132.0,p.z)*(1.0-smoothstep(1180.0,1330.0,abs(p.x-750.0)));
    color *= (0.65+0.47*falloff+0.055*tooth) * (0.28+0.72*smoothstep(-800.0,100.0,p.z));
    if (kind == 1u) {
      color *= (0.62+0.38*smoothstep(0.0,80.0,edgeDistance)) * (1.0-0.6*belowSill);
    } else {
      color += sky*0.18*(1.0-smoothstep(-541.0,-424.0,p.y));
    }
  }
  if (kind == 2u) {
    let back = smoothstep(-470.0,-205.0,p.y);
    let under = smoothstep(-690.0,-87.0,p.z);
    let baseDistance = length(p.xy-vec2f(-245.0,120.0));
    color *= (0.48+0.52*back)*(0.19+0.81*under)*(0.44+0.56*smoothstep(142.0,250.0,baseDistance));
    let R = reflect(-V,n);
    let windowReflection = p + R * ((-475.0-p.y)/min(-0.01,R.y));
    let pane = abs(windowReflection.xz - vec2f(750,734));
    let reflection = (1.0-smoothstep(860.0,1680.0,pane.x)) * (1.0-smoothstep(360.0,1000.0,pane.y));
    color += sky*0.092*reflection*max(0.0,n.z)*ao*back;
  }
  if (dusk > 0.0 && g.options.x > 0.0) {
    let rim = (1.0-smoothstep(-490.0,840.0,p.y)) * (1.0-smoothstep(720.0,1720.0,abs(p.x-750.0)));
    color += vec3f(0.23,0.055,0.034)*base*rim*dusk*ao;
  }
  let metal = kind==4u || kind==5u;
  if (metal) {
    let R = reflect(-V,n);
    let fresnel = pow(1.0-clamp(dot(n,V),0.0,1.0),4.0);
    let strip = smoothstep(0.36,0.99,-R.y) * smoothstep(-0.44,0.18,R.z);
    let glint = exp(-24.0 * abs(R.x+0.28)) * smoothstep(-0.65,0.7,R.z);
    color += sky * (0.034+fresnel*0.26+0.56*strip+0.19*glint) * select(vec3f(1),vec3f(1.0,0.65,0.24),kind==4u);
  }
  if (h > 0.0 && g.options.z > 0.5) {
    let L = normalize(g.sun.xyz);
    let sun = mix(vec3f(1.62,0.65,0.21),vec3f(0.68,0.60,0.47),smoothstep(0.02,0.88,h));
    let shadow = visibility(sunlight,p,n,false);
    let spec = (0.023+0.22*film+select(0.0,0.54,metal)) * pow(max(0.0,dot(n,normalize(L+V))),68.0);
    color += sun * (1.0-0.94*cover) * shadow * smoothstep(0.0,0.22,h) * (base * max(0.0,dot(n,L)) + spec);
  }
  let power = g.lamp.w * smoothstep(-145.0,-14.0,p.z);
  if (power > 0.0) {
    let delta = g.lamp.xyz - p;
    let L = normalize(delta);
    let falloff = min(3.0,g.lamp.z * g.lamp.z / max(1.0,dot(delta,delta)));
    let spec = (0.03+0.28*film) * pow(max(0.0,dot(n,normalize(L+V))),52.0);
    // A narrower central lobe carries the task light across the desk at grazing angles.
    let alignment = clamp(dot(-L,g.aim.xyz),0.0,1.0);
    let focus = smoothstep(0.24,0.68,1.0+g.aim.z);
    let cone = 0.29*smoothstep(0.56,0.97,alignment) +
      (1.0+3.8*focus)*pow(alignment,13.0+46.0*focus);
    color += vec3f(1.36,0.83,0.40) * falloff * power * (0.13*ao + cone * visibility(lamplight,p,n,true)) * (base * max(0.0,dot(n,L)) + spec);
  }
  if (kind == 6u) { color += vec3f(4.3,2.75,1.5)*sqrt(power); }
  if (kind == 7u) {
    let edge = smoothstep(110.0,162.0,length(p-g.lamp.xyz));
    color += vec3f(1.68,0.86,0.29)*sqrt(power)*(1.12-0.51*edge);
  }
  if (kind != 5u) { color += glow; }
  let over = max(vec3f(0.0),color-0.75);
  color = min(color,vec3f(0.75)) + over / (1.0 + 4.0 * over);
  let edge = fp.xy / g.pg.xy - 0.5;
  return vec4f(color * (1.0 - dot(edge,edge)*0.39),1.0);
}
`;

type Views = { sceneSrgbView: GPUTextureView; matView: GPUTextureView; depthView: GPUTextureView };

export async function createStudioRenderer(
  studio: Studio,
  device: GPUDevice,
  format: GPUTextureFormat,
  uniform: GPUBuffer,
  pageLayout: GPUPipelineLayout,
  page: GPUShaderModule,
  objLayout: GPUPipelineLayout,
  objects: GPUShaderModule,
) {
  const module = device.createShaderModule({ code: LIGHTING });
  const cast = (viewMode: number, sheet: boolean) =>
    device.createRenderPipelineAsync({
      layout: sheet ? pageLayout : objLayout,
      vertex: { module: sheet ? page : objects, entryPoint: sheet ? 'vsPage' : 'vsObj', constants: { viewMode } },
      fragment: sheet ? undefined : { module: objects, entryPoint: 'fsCaster', targets: [] },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less', depthBiasSlopeScale: 1.5 },
    });
  async function source(mode: number) {
    const [paper, obj] = await Promise.all([cast(mode, true), cast(mode, false)]);
    const view = device
      .createTexture({
        size: [2048, 2048],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
      .createView();
    return { paper, obj, view };
  }
  const [room, sun, lamp, post] = await Promise.all([
    createRoom(device, uniform, format),
    source(2),
    source(3),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    }),
  ]);
  const sampler = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' });
  let bind: GPUBindGroup, last: Views | undefined;
  const finish = (
    enc: GPUCommandEncoder,
    target: GPUTextureView,
    sh: Views,
    pageBG: GPUBindGroup,
    objBG: GPUBindGroup,
    pageVerts: number,
    cards: number,
    box: number,
    noteVerts: number,
  ) => {
    if (last !== sh) {
      const inputs = [{ buffer: uniform }, sh.sceneSrgbView, sh.depthView, sh.matView, sun.view, lamp.view, sampler];
      bind = device.createBindGroup({
        layout: post.getBindGroupLayout(0),
        entries: inputs.map((resource, binding) => ({ binding, resource })),
      });
      last = sh;
    }
    for (const light of [sun, lamp]) {
      if (light === sun ? !studio.sunShadow : !studio.lampShadow) continue;
      const pass = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: light.view,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      if (light === sun) room(pass, studio.sash, true);
      pass.setPipeline(light.paper);
      pass.setBindGroup(0, pageBG);
      pass.draw(pageVerts, 1, 0, 1);
      pass.draw(24, 1, 0, 7);
      pass.setPipeline(light.obj);
      pass.setBindGroup(0, objBG);
      if (cards) pass.draw(36, cards);
      if (box) pass.draw(6, box, 0, 128);
      if (noteVerts) pass.draw(noteVerts, 1, 0, 256);
      pass.end();
    }
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(post);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  };
  return { drawRoom: (pass: GPURenderPassEncoder) => room(pass, studio.sash, false), finish };
}
