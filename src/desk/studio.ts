// Optional lighting study. All views use the same fixed-size page and object buffers.
import type { Desk } from './state.ts';
import { clamp, smooth, REF_W, REF_H } from './tunables.ts';

export const bulb: [number, number, number] = [113, 140, 644];
export const lampAxis: [number, number, number] = [0.72, 0.52, -1];
export const headLength = 224;
export const lampJoint = bulb.map((x, i) => x - (headLength * lampAxis[i]) / Math.hypot(...lampAxis)) as typeof bulb;
export const STUDIO_FLOATS = 9 * 4;
export type Studio = ReturnType<typeof mountStudio>;

export function mountStudio(desk: Desk) {
  const { root, signal } = desk;
  const panel = document.createElement('section');
  panel.className = 'studio';
  panel.ariaLabel = 'Desk light study';
  panel.innerHTML = `
    <div class="orbit" tabindex="0" role="group" aria-label="Drag or use arrow keys to orbit. Scroll or press plus and minus to zoom."></div>
    <div class="studio-head"><a href="${location.pathname}">← Portfolio</a><span>Point to aim · Drag to orbit · Scroll to zoom</span>
      <div class="views"><button data-reset>Room</button><button data-close>Close-up</button><button data-desk>Desk</button><button data-top>Overhead</button></div></div>
    <div class="rig">
      <div><button data-play aria-pressed="false">Play day</button><input aria-label="Time of day" type="range" min="0" max="1439" value="570"><output></output></div>
      <div class="weather"><button data-sunset>Sunset</button><button data-weather="clear">Clear</button>
        <button data-weather="rain">Rain</button><button data-weather="snow">Snow</button>
        <button data-wind aria-pressed="true">Wind</button><button data-follow aria-pressed="true" title="Aim the lamp at the pointer">Follow</button></div>
      <div><button data-lift aria-pressed="true">Lift</button>
        <button data-key="shade" aria-pressed="true">Shadows</button><button data-key="sky" aria-pressed="true">Sky</button>
        <button data-key="sun" aria-pressed="true">Sun</button><button data-key="window" aria-pressed="true">Panes</button><button data-key="lamp" aria-pressed="true">Lamp</button></div>
    </div>`;
  // Visibility must stay on until the handwritten note has been measured via innerText.
  const original = root.querySelectorAll<HTMLElement>('#page, .door');
  for (const el of original) el.inert = true;
  root.append(panel);
  root.classList.add('studying');
  function dispose() {
    for (const el of original) el.inert = false;
    panel.remove();
    root.classList.remove('studying');
  }
  signal.addEventListener('abort', dispose);
  const stage = panel.querySelector<HTMLElement>('.orbit')!,
    time = panel.querySelector('input')!;
  const out = panel.querySelector('output')!,
    play = panel.querySelector<HTMLButtonElement>('[data-play]')!;
  const params = new URLSearchParams(location.search);
  const sunset = 17 * 60 + 35;
  if (params.has('sunset')) time.valueAsNumber = sunset;
  const home = { yaw: 0.21, tilt: 1.12, zoom: 1, room: true, close: false };
  const camera = { ...home };
  let minutes = time.valueAsNumber,
    lift = 1,
    playing = false,
    frame = 0;
  const sun = panel.querySelector<HTMLButtonElement>('[data-key=sun]')!;
  const flags = { shade: 1, sky: 1, sun: 1, window: 1, lamp: 1 };
  let t = 0,
    height = 0;
  const lampFade = 0.26;
  const refresh = () => {
    t = (minutes / 720 - 1) * Math.PI;
    height = Math.cos(t);
    sun.disabled = height <= 0;
    const m = Math.floor(minutes);
    const label = [Math.floor(m / 60), m % 60].map((x) => String(x).padStart(2, '0')).join(':');
    if (out.value !== label) {
      out.value = label;
      time.value = String(m);
      time.ariaValueText = label;
    }
    desk.redraw = true;
    if (desk.reduced && root.classList.contains('settled') && desk.gpu && desk.sim) desk.drawStill();
  };
  function run(on: boolean) {
    playing = on;
    play.ariaPressed = String(on);
    play.textContent = on ? 'Pause' : 'Play day';
    cancelAnimationFrame(frame);
    let last = performance.now();
    function tick(now: number) {
      minutes = (minutes + Math.max(0, Math.min(100, now - last)) * 0.03) % 1440;
      last = now;
      refresh();
      frame = requestAnimationFrame(tick);
    }
    if (on) frame = requestAnimationFrame(tick);
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(frame));
  time.oninput = () => {
    run(false);
    minutes = time.valueAsNumber;
    refresh();
  };
  play.onclick = () => run(!playing);
  panel.querySelector<HTMLButtonElement>('[data-reset]')!.onclick = () => {
    Object.assign(camera, home);
    refresh();
  };
  panel.querySelector<HTMLButtonElement>('[data-close]')!.onclick = () => {
    Object.assign(camera, { yaw: 0.71, tilt: 1.38, zoom: 1, room: false, close: true });
    refresh();
  };
  panel.querySelector<HTMLButtonElement>('[data-desk]')!.onclick = () => {
    Object.assign(camera, { yaw: -0.34, tilt: 0.81, zoom: 1, room: false, close: false });
    refresh();
  };
  panel.querySelector<HTMLButtonElement>('[data-top]')!.onclick = () => {
    Object.assign(camera, { yaw: 0, tilt: 0, zoom: 1, room: false, close: false });
    refresh();
  };
  const weatherButtons = panel.querySelectorAll<HTMLButtonElement>('[data-weather]');
  const follow = panel.querySelector<HTMLButtonElement>('[data-follow]')!;
  const wind = panel.querySelector<HTMLButtonElement>('[data-wind]')!;
  let rain = 0,
    snow = 0,
    seconds = 0,
    drift = 0,
    breeze = 1;
  function chooseWeather(mode: string | null) {
    rain = Number(mode === 'rain');
    snow = Number(mode === 'snow');
    for (const button of weatherButtons)
      button.ariaPressed = String(button.dataset.weather === (rain ? 'rain' : snow ? 'snow' : 'clear'));
    refresh();
  }
  chooseWeather(params.get('weather'));
  for (const button of weatherButtons) button.onclick = () => chooseWeather(button.dataset.weather!);
  panel.querySelector<HTMLButtonElement>('[data-sunset]')!.onclick = () => {
    run(false);
    minutes = sunset;
    refresh();
  };
  wind.onclick = () => {
    wind.ariaPressed = String(wind.ariaPressed !== 'true');
    if (desk.reduced || window.__j?.freeze) breeze = Number(wind.ariaPressed === 'true');
    refresh();
  };
  follow.onclick = () => {
    follow.ariaPressed = String(follow.ariaPressed !== 'true');
    if (follow.ariaPressed === 'false') {
      targetX = aimX;
      targetY = aimY;
    }
  };
  for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-key], [data-lift]')) {
    btn.onclick = () => {
      const on = btn.ariaPressed !== 'true';
      btn.ariaPressed = String(on);
      if (btn.dataset.key) flags[btn.dataset.key as keyof typeof flags] = Number(on);
      else {
        lift = Number(on);
        if (desk.sim) desk.sim.gapDirty = 3;
      }
      refresh();
    };
  }
  function orbit(dx: number, dy: number, scale = 1) {
    camera.yaw = clamp(camera.yaw + dx, -1.18, 1.18);
    camera.tilt = clamp(camera.tilt + dy, 0, 1.46);
    camera.zoom = clamp(camera.zoom * scale, 0.72, 2.6);
    refresh();
  }
  // Intersect the camera ray with the paper. Preserve the aim while orbiting or over controls.
  const view = new Float32Array(16);
  let lensShift = 0;
  let aimX = bulb[0] + bulb[2] * lampAxis[0],
    aimY = bulb[1] + bulb[2] * lampAxis[1];
  let targetX = aimX,
    targetY = aimY;
  function point(e: PointerEvent) {
    if (follow.ariaPressed !== 'true' || !flags.lamp || !view[3]) return;
    const x = (((2 * e.clientX) / innerWidth - 1) * view[7]) / view[3];
    const y = ((2 * e.clientY) / innerHeight - 1 + lensShift) / view[3];
    const ray = (i: number) => view[12 + i] + view[4 + i] * x + view[8 + i] * y;
    if (ray(2) >= 0) return;
    const distance = -view[2] / ray(2);
    const px = view[0] + distance * ray(0),
      py = view[1] + distance * ray(1);
    if (px < -640 || px > 2130 || py < -455 || py > 1230) return;
    targetX = clamp(px, 0, 1900);
    targetY = clamp(py, -220, 1170);
    if (desk.reduced || window.__j?.freeze) {
      aimX = targetX;
      aimY = targetY;
      refresh();
    }
  }
  const pointers = new Map<number, PointerEvent>();
  stage.onpointerdown = (e) => {
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
  };
  stage.onpointerup = (e) => {
    if (e.pointerType === 'touch' && pointers.size === 1 && pointers.get(e.pointerId)?.type === 'pointerdown') point(e);
  };
  stage.onlostpointercapture = (e) => {
    pointers.delete(e.pointerId);
  };
  stage.onpointermove = (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) {
      if (!e.buttons && !pointers.size) point(e);
      return;
    }
    pointers.set(e.pointerId, e);
    const other = [...pointers.values()].find((p) => p !== e);
    if (other) {
      const distance = (p: PointerEvent) => Math.max(1, Math.hypot(other.clientX - p.clientX, other.clientY - p.clientY));
      orbit(0, 0, distance(e) / distance(prev));
    } else orbit((e.clientX - prev.clientX) * 0.006, (prev.clientY - e.clientY) * 0.005);
  };
  stage.onwheel = (e) => {
    e.preventDefault();
    orbit(0, 0, Math.exp(-e.deltaY * 0.0015));
  };
  stage.onkeydown = (e) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', '='];
    const i = keys.indexOf(e.key);
    if (i < 0) return;
    e.preventDefault();
    orbit(i < 2 ? (i ? 0.1 : -0.1) : 0, i === 2 ? 0.1 : i === 3 ? -0.1 : 0, i < 4 ? 1 : i === 5 ? 0.9 : 1.1);
  };
  desk.addEventListener('resize', refresh);
  refresh();
  return {
    dispose,
    advance(dt: number) {
      if (window.__j?.freeze) return;
      seconds += dt;
      breeze += (Number(wind.ariaPressed === 'true') - breeze) * (1 - Math.exp(-dt * 4));
      drift += dt * breeze * (1 + 0.42 * Math.sin(1.35 * seconds) + 0.19 * Math.sin(2.7 * seconds));
      const turn = 1 - Math.exp(-dt * 10);
      aimX += (targetX - aimX) * turn;
      aimY += (targetY - aimY) * turn;
    },
    get lift() {
      return lift;
    },
    get sunShadow() {
      return !!(flags.shade && flags.sun && height > 0);
    },
    get lampShadow() {
      return !!(flags.shade && flags.lamp);
    },
    get sash() {
      return !!flags.window;
    },
    write(u: Float32Array, offset: number) {
      const { yaw, tilt, zoom } = camera;
      const a = Math.cos(yaw),
        b = Math.sin(yaw),
        c = Math.cos(tilt),
        s = Math.sin(tilt);
      const aspect = innerWidth / Math.max(1, innerHeight);
      const distance = camera.close ? 1510 : camera.room ? 3250 : 2000;
      const focal = (camera.room ? Math.min(2.23, 1.55 * aspect) : Math.min(2.76, 1.78 * aspect)) * zoom;
      const focus = camera.close ? [157, 170, 372] : camera.room ? [710, 240, 325] : [REF_W * 0.54, REF_H * 0.5, 0];
      const shift = camera.close ? 0.03 : camera.room ? -0.015 : (0.07 + 0.11 * s) * Math.min(aspect, 1);
      const ax = aimX - lampJoint[0],
        ay = aimY - lampJoint[1],
        az = -lampJoint[2];
      const length = Math.hypot(ax, ay, az);
      const ratio = headLength / length;
      u.set(
        [
          focus[0] + distance * b * s,
          focus[1] + distance * a * s,
          focus[2] + distance * c,
          focal,
          a,
          -b,
          0,
          aspect,
          b * c,
          a * c,
          -s,
          100,
          -b * s,
          -a * s,
          -c,
          height,
          Math.sin(t) * 0.82,
          -0.98,
          Math.max(0.1, height),
          flags.shade,
          lampJoint[0] + ax * ratio,
          lampJoint[1] + ay * ratio,
          lampJoint[2] + az * ratio,
          flags.lamp * (1 - 0.84 * smooth((height + 0.12) / (lampFade + 0.12))),
          flags.sky,
          flags.window,
          flags.sun,
          shift,
          ax / length,
          ay / length,
          az / length,
          breeze,
          rain,
          snow,
          seconds,
          drift,
        ],
        offset,
      );
      view.set(u.subarray(offset, offset + 16));
      lensShift = shift;
    },
  };
}
