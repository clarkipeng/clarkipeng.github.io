import { COMMON } from './wgsl.ts';
import { bulb, lampAxis, lampJoint } from './studio.ts';

type V = [number, number, number];
const offset = (p: V, d: V, t: number): V => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: V): V => offset([0, 0, 0], v, 1 / Math.hypot(...v));
const up: V = [0, 0, 1],
  across: V = [0, 1, 0];

// One static vertex buffer for the room and fixture. A lathed section is specified
// by [distance along the axis, radius] pairs and can turn back to form a hollow shell.
function buildRoom() {
  const vertices: number[] = [];
  let head = false;
  const plaster = 1,
    wood = 2,
    trim = 3,
    brass = 4,
    enamel = 5,
    light = 6,
    reflector = 7,
    glass = 8,
    iron = 9;
  function vertex(p: V, n: V, material: number) {
    vertices.push(...p, ...n, head ? -material : material);
  }
  function block(a: V, b: V, material: number) {
    for (let i = 0; i < 3; i++)
      for (const sign of [-1, 1]) {
        const n: V = [0, 0, 0];
        n[i] = sign;
        for (const k of [0, 1, 2, 2, 1, 3]) {
          const p: V = [...a];
          if (sign > 0) p[i] = b[i];
          if (k & 1) p[(i + 1) % 3] = b[(i + 1) % 3];
          if (k & 2) p[(i + 2) % 3] = b[(i + 2) % 3];
          vertex(p, n, material);
        }
      }
  }
  function lathe(origin: V, axis: V, material: number, profile: [number, number][], count = 64) {
    const u = unit(cross(axis, Math.abs(axis[2]) < 0.95 ? up : across)),
      v = cross(axis, u);
    for (let i = 1; i < profile.length; i++) {
      const [a, r] = profile[i - 1],
        [b, s] = profile[i];
      for (let j = 0; j < count; j++)
        for (const k of [0, 1, 2, 2, 1, 3]) {
          const t = ((j + (k & 1)) * 2 * Math.PI) / count;
          const radial = offset(offset([0, 0, 0], u, Math.cos(t)), v, Math.sin(t));
          const p = offset(offset(origin, axis, k & 2 ? b : a), radial, k & 2 ? s : r);
          vertex(p, unit(offset(offset([0, 0, 0], radial, b - a), axis, r - s)), material);
        }
    }
  }
  function rod(a: V, b: V, r: number, material: number) {
    const d = offset(b, a, -1),
      l = Math.hypot(...d);
    lathe(
      a,
      unit(d),
      material,
      [
        [0, 0],
        [0, r],
        [l, r],
        [l, 0],
      ],
      20,
    );
  }
  // The tabletop meets the back wall below the sill. The window is a real opening.
  block([-640, -455, -88], [2130, 1230, -9], wood);
  block([-630, -445, -123], [2120, 1220, -88], iron);
  for (const x of [-565, 1970]) for (const y of [-350, 1040]) block([x, y, -2000], [x + 85, y + 85, -123], wood);
  block([-6000, -4900, -2040], [6000, 6500, -2000], wood);
  const left = -460,
    right = 1960,
    bottom = 168,
    top = 1300;
  block([-6000, -600, -2000], [left, -465, 5600], plaster);
  block([right, -600, -2000], [6000, -465, 5600], plaster);
  block([left, -600, -2000], [right, -465, bottom], plaster);
  block([left, -600, top], [right, -465, 5600], plaster);
  block([left - 80, -560, bottom - 32], [right + 80, -330, bottom + 9], trim);
  block([left - 55, -460, bottom - 65], [right + 55, -425, bottom - 32], trim);
  for (const x of [left, right]) {
    block([x - 42, -555, bottom], [x + 42, -426, top + 40], trim);
    block([x - 48, -446, bottom], [x + 48, -425, top + 52], trim);
  }
  for (const z of [bottom + 21, top]) block([left - 46, -559, z - 36], [right + 46, -428, z + 36], trim);
  // Casing, inset beading, roller blind and its pull.
  block([left - 65, -450, top + 22], [right + 65, -399, top + 59], trim);
  block([left - 61, -432, bottom - 6], [right + 61, -338, bottom + 13], trim);
  for (const x of [left + 49, right - 49]) block([x - 8, -552, bottom + 56], [x + 8, -478, top - 43], trim);
  for (const z of [bottom + 63, top - 42]) block([left + 40, -552, z - 7], [right - 40, -478, z + 7], trim);
  rod([left - 49, -397, top - 11], [right + 49, -397, top - 11], 38, trim);
  for (const x of [left - 39, right + 39]) rod([x - 8, -397, top - 11], [x + 8, -397, top - 11], 43, brass);
  rod([right - 34, -385, 1288], [right - 34, -385, 746], 3, iron);
  lathe([right - 34, -385, 730], up, brass, [
    [0, 0],
    [2, 14],
    [18, 8],
    [21, 0],
  ]);
  const sashStart = vertices.length / 7;
  for (const x of [310, 1190]) {
    block([x - 23, -545, bottom], [x + 23, -461, top], trim);
    block([x - 12, -461, bottom], [x + 12, -450, top], trim);
  }
  block([left, -534, 912], [right, -469, 950], trim);
  block([708, -468, 931], [792, -447, 948], brass);
  rod([714, -440, 957], [779, -440, 957], 7, brass);
  rod([747, -440, 937], [747, -440, 957], 8, brass);
  const fixtureStart = vertices.length / 7;
  const base: V = [-245, 120, -9],
    pivot: V = [-245, 120, 109],
    elbow: V = [-456, 90, 509];
  lathe(base, up, enamel, [
    [0, 0],
    [0, 164],
    [10, 168],
    [24, 163],
    [37, 142],
    [46, 79],
    [48, 0],
  ]);
  lathe(base, up, brass, [
    [9, 168],
    [14, 168],
  ]);
  lathe(base, up, enamel, [
    [45, 43],
    [60, 40],
    [65, 24],
    [122, 24],
    [122, 0],
  ]);
  lathe([-180, 190, 28], up, brass, [
    [0, 13],
    [7, 13],
    [9, 10],
    [10, 0],
  ]);
  lathe([-180, 190, 37], up, iron, [
    [0, 8],
    [7, 8],
    [8, 0],
  ]);
  let last: V = [-245, 0, -2];
  for (let i = 1; i <= 32; i++) {
    const f = i / 32;
    const next: V = [-245 - 340 * f + 57 * Math.sin(5.7 * f), -455 * f, -3.3];
    rod(last, next, 5, iron);
    last = next;
  }
  const axis = unit(lampAxis),
    joint = lampJoint;
  for (const side of [-1, 1]) {
    const delta: V = [side * 19, 0, 0];
    rod(offset(pivot, delta, 1), offset(elbow, delta, 1), 11, enamel);
    rod(offset(elbow, up, side * 17), offset(joint, up, side * 17), 10, enamel);
  }
  for (const p of [pivot, elbow, joint]) {
    lathe(p, across, enamel, [
      [-33, 0],
      [-33, 33],
      [-27, 39],
      [27, 39],
      [33, 33],
      [33, 0],
    ]);
    lathe(p, across, brass, [
      [32, 0],
      [32, 22],
      [38, 22],
      [43, 17],
      [43, 0],
    ]);
    lathe(p, across, iron, [
      [44, 0],
      [44, 7],
      [45, 7],
      [45, 0],
    ]);
  }
  head = true;
  rod(joint, offset(bulb, axis, -117), 26, brass);
  lathe(bulb, axis, enamel, [
    [-181, 0],
    [-181, 41],
    [-174, 55],
    [-128, 55],
    [-113, 80],
    [-89, 99],
    [-52, 114],
    [26, 155],
    [34, 158],
    [39, 154],
  ]);
  lathe(bulb, axis, reflector, [
    [39, 154],
    [30, 148],
    [-50, 108],
    [-102, 70],
    [-116, 0],
  ]);
  lathe(bulb, axis, brass, [
    [29, 155],
    [31, 160],
    [39, 160],
    [44, 152],
    [40, 148],
  ]);
  lathe(bulb, axis, brass, [
    [-147, 56],
    [-138, 56],
  ]);
  lathe(
    bulb,
    axis,
    light,
    Array.from({ length: 25 }, (_, i) => [-54 * Math.cos((i * Math.PI) / 24), 54 * Math.sin((i * Math.PI) / 24)]),
  );
  head = false;
  const glassStart = vertices.length / 7;
  block([left, -586, bottom], [right, -580, top], glass);
  return { data: new Float32Array(vertices), sashStart, fixtureStart, glassStart };
}

const ROOM =
  COMMON +
  /* wgsl */ `
struct Vertex { @builtin(position) p: vec4f, @location(0) n: vec3f, @location(1) @interpolate(flat) id: u32 }
// Rotate the shade and the bulb together, including in the sun's depth pass.
// Both axes point down, so this shortest-arc rotation never encounters opposite vectors.
fn swivel(v: vec3f) -> vec3f {
  let rest = normalize(vec3f(${lampAxis.join(',')}));
  let k = cross(rest,g.aim.xyz);
  return v + cross(k,v) + cross(k,cross(k,v))/(1.0+dot(rest,g.aim.xyz));
}
@vertex fn vsRoom(@location(0) pos: vec3f, @location(1) n: vec3f, @location(2) id: f32) -> Vertex {
  if (id < 0.0) {
    let local = pos - vec3f(${bulb.join(',')});
    return Vertex(project3(g.lamp.xyz+swivel(local)),swivel(n),u32(-id));
  }
  return Vertex(project3(pos), n, u32(id));
}
@fragment fn fsRoom(v: Vertex) -> FOut {
  let palette = array<vec3f,10>(
    vec3f(0), vec3f(0.61,0.56,0.47), vec3f(0.23,0.125,0.055), vec3f(0.89,0.85,0.73),
    vec3f(0.66,0.34,0.085), vec3f(0.029,0.074,0.068), vec3f(0.95,0.89,0.69),
    vec3f(0.84,0.78,0.58), vec3f(0.59,0.74,0.84), vec3f(0.045,0.034,0.028));
  return FOut(vec4f(palette[v.id],0.0), vec4f(normalize(v.n)*0.5+0.5,f32(v.id)/255.0));
}
`;

export async function createRoom(device: GPUDevice, uniform: GPUBuffer, format: GPUTextureFormat) {
  const mesh = buildRoom();
  const buffer = device.createBuffer({ size: mesh.data.byteLength, usage: GPUBufferUsage.VERTEX, mappedAtCreation: true });
  new Float32Array(buffer.getMappedRange()).set(mesh.data);
  buffer.unmap();
  const module = device.createShaderModule({ code: ROOM });
  const pipeline = (viewMode: number) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vsRoom',
        constants: { viewMode },
        buffers: [
          {
            arrayStride: 28,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32' },
            ],
          },
        ],
      },
      fragment: viewMode === 1 ? { module, entryPoint: 'fsRoom', targets: [{ format }, { format: 'rgba8unorm' }] } : undefined,
      depthStencil: {
        format: 'depth24plus',
        depthWriteEnabled: true,
        depthCompare: 'less',
        depthBiasSlopeScale: viewMode === 1 ? 0 : 1.1,
      },
    });
  const pipelines = await Promise.all([pipeline(1), pipeline(2)]);
  const groups = pipelines.map((p) =>
    device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uniform } }] }),
  );
  return (pass: GPURenderPassEncoder, sash: boolean, shadow: boolean) => {
    const index = Number(shadow);
    pass.setPipeline(pipelines[index]);
    pass.setBindGroup(0, groups[index]);
    pass.setVertexBuffer(0, buffer);
    pass.draw(sash ? mesh.fixtureStart : mesh.sashStart);
    const end = shadow ? mesh.glassStart : mesh.data.length / 7;
    pass.draw(end - mesh.fixtureStart, 1, mesh.fixtureStart);
  };
}
