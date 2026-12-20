// Only the study's window shader evaluates clouds and precipitation. Displacement
// integrates the wind independently of the day scrubber and the fall clock.
export const WEATHER = /* wgsl */ `
fn sunset(h: f32) -> f32 {
  return smoothstep(-0.26,0.025,h) * (1.0-smoothstep(0.075,0.39,h));
}
fn cloudField(uv: vec2f) -> f32 {
  var p = uv;
  var sum = 0.0;
  var weight = 0.52;
  for (var j=0; j<5; j++) {
    sum += weight * vnoise(p);
    p = mat2x2f(1.72,1.13,-1.13,1.72)*p + vec2f(8.1,31.7);
    weight *= 0.5;
  }
  return sum;
}
fn cloudsAt(uv: vec2f, h: f32, day: f32, d: f32) -> vec3f {
  let pink = sunset(h);
  let cover = g.weather.x + g.weather.y;
  let height = smoothstep(0.30,0.98,uv.y);
  let low = mix(vec3f(0.03,0.052,0.14),vec3f(0.95,1.05,1.15),day);
  let high = mix(vec3f(0.005,0.009,0.043),vec3f(0.105,0.39,0.88),day);
  var sky = mix(low,high,height);
  let twilight = mix(vec3f(1.48,0.40,0.19),vec3f(0.065,0.058,0.34),height);
  sky = mix(sky,twilight,pink);
  let drift = g.weather.w;
  let wind = vec2f(drift*0.047,0);
  let p = uv*vec2f(4.8,8.2)-wind;
  let body = cloudField(p);
  let veil = cloudField(p*vec2f(1.3,2.5)-wind*0.63+5.2);
  let density = body*0.80+veil*0.20;
  let mask = smoothstep(0.395,0.60,density+cover*0.12);
  let edge = smoothstep(0.36,0.49,density)*(1.0-smoothstep(0.50,0.64,density));
  var cloud = mix(vec3f(0.038,0.053,0.11),vec3f(0.95,0.97,1.0),day);
  cloud *= 0.72+0.42*edge+0.24*veil;
  let rose = mix(vec3f(1.24,0.225,0.36),vec3f(0.43,0.083,0.305),height);
  cloud = mix(cloud,rose+vec3f(0.52,0.16,0.095)*edge,pink);
  sky = mix(sky,cloud,mask*0.94);
  sky += vec3f(1.6,0.74,0.25)*(0.48*exp(-d*5.0)+1.95*exp(-d*19.0)+5.0*(1.0-smoothstep(0.046,0.053,d))) *
         day*g.options.z*(1.0-mask*0.64);
  let storm = mix(vec3f(0.026,0.044,0.093),vec3f(0.27,0.37,0.50)+g.weather.y*0.26,day);
  sky = mix(sky,storm*(1.3-0.75*height+0.82*(0.5-density)),cover*0.89);
  let stars = h21(floor(uv*vec2f(540.0,253.0)));
  return sky + (1.0-day)*(1.0-mask)*(1.0-cover)*smoothstep(0.995,1.0,stars)*0.48;
}

// Each layer crosses the eye ray at a different distance behind the glass.
// Work in world units so drops stay outside when the camera moves.
fn precipitation(p: vec3f, V: vec3f, snow: bool) -> f32 {
  var amount = 0.0;
  let time = g.weather.z;
  for(var i=0; i<4; i++) {
    let k = f32(i);
    let offset = (180.0 + k*k*315.0)/max(0.05,V.y);
    var world = (p - V*offset).xz;
    let speed = select(1440.0,117.0,snow)*(1.0+0.24*k);
    let lateral = select(328.0,84.0,snow)*(1.0+0.16*k);
    world.x -= g.weather.w*lateral;
    world.y += time*speed;
    let pitch = select(vec2f(105,264),vec2f(136,141),snow);
    let grid = world/pitch + k*17.2;
    let id = floor(grid);
    let r = h21(id);
    let rnd = vec2f(r,h21(id+23.4));
    var delta = (fract(grid)-0.5-(rnd-0.5)*0.62)*pitch;
    if (snow) {
      delta.x += 11.0*sin(time*(1.3+0.2*k)+r*52.0);
      let radius = mix(2.6,7.0,h21(id+57.0));
      amount += (1.0-smoothstep(radius*0.3,radius+1.9,length(delta)))*(0.88-k*0.13);
    } else {
      let taper = abs(delta.y)/(24.0+20.0*r);
      let line = abs(delta.x+delta.y*(lateral/speed)*g.aim.w);
      amount += (1.0-smoothstep(0.15,2.6,line))*(1.0-smoothstep(0.05,1.0,taper))*(0.54-k*0.075);
    }
  }
  return min(1.0,amount);
}

// Fine beads adhere to the pane. A second, larger layer trickles down the glass.
fn beads(p: vec2f, running: bool) -> vec3f {
  let cell = select(vec2f(67,75),vec2f(126,202),running);
  let column = floor(p.x/cell.x);
  let rate = 40.0+78.0*h21(vec2f(column,52.0));
  let time = g.weather.z;
  let fall = select(0.0,rate*time+12.0*sin(3.0*time+column),running);
  let grid = (p+vec2f(0,fall))/cell;
  let id = floor(grid);
  let r = h21(id+8.0);
  let size = select(1.5+3.7*r,4.0+4.0*r,running);
  let q = (fract(grid)-0.5-(vec2f(h21(id),h21(id+16.0))-0.5)*0.66)*cell/vec2f(size,size*select(1.2,1.8,running));
  let m = (1.0-smoothstep(0.72,1.12,length(q)))*smoothstep(0.16,0.42,r);
  return vec3f(q*m,m);
}
`;
