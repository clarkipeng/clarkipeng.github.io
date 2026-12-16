import { clips, mediaUrl } from 'virtual:desk-media';
import { currentDesk } from './state.ts';
import { MOTION, dbg } from './tunables.ts';
import type { Card, Clip, Video } from './layout.ts';


export function mountPlayer() {
const desk = currentDesk();
const { body, reduced, sources, T } = desk;
// ---------- media: crossfading playlists ----------

// media/clips.json maps each media card key to { poster, cover, clips }, enforced by check:clips.
const clipLists = clips;
function playlistFor(s: Card): Clip[] | null {
  if (!s.media) return null;
  const e = clipLists[s.key];
  return e?.clips?.length ? e.clips.map((c) => (typeof c === 'string' ? { src: mediaUrl('/desk-media/' + c), start: 0 } : { src: mediaUrl('/desk-media/' + c.src), start: Number(c.start) || 0 })) : null;
}
function makeVideo(clip: Clip, lazy = false) {
  const v = document.createElement('video') as Video;
  v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = lazy ? 'none' : 'auto';
  v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
  v.clipStart = clip.start;
  if (!lazy) v.src = clip.src; else v.dataset.src = clip.src;
  if (dbg.mlog) for (const ev of ['play', 'playing', 'pause', 'seeked', 'ended', 'waiting', 'stalled', 'error']) {
    v.addEventListener(ev, () => console.log('[media]', ev, v.currentSrc.split('/').pop(), v.currentTime.toFixed(2), 'rs', v.readyState));
  }
  Object.assign(v.style, { position: 'fixed', left: '0', top: '0', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none' });
  body.append(v);
  return v;
}
// Every play/pause/seek on an element runs in order with a bounded timeout, so a stalled promise never wedges the queue.
const withTimeout = (fn: () => unknown, ms = 3500) => Promise.race([Promise.resolve().then(fn), new Promise((r) => setTimeout(r, ms))]);
const chain = (v: Video, fn: () => unknown) => (v.op = (v.op || Promise.resolve()).then(() => withTimeout(fn), () => withTimeout(fn)));
async function playWithRetry(v: Video) {
  for (let k = 0; k < 5; k++) {
    if (desk.dead) return;
    try { await v.play(); return; } catch (err) {
      if (desk.dead) return;
      const name = (err as Error).name;
      if (name === 'AbortError' && v.paused) return;
      if (dbg.mlog) console.warn('play() rejected', v.currentSrc.split('/').pop(), name, (err as Error).message);
      await new Promise((r) => setTimeout(r, 120 * (k + 1)));
    }
  }
}
const play = (v: Video) => chain(v, () => playWithRetry(v));
// Pause, switch source without aborting an in-flight fetch (avoiding net::ERR_ABORTED), and rewind once metadata is ready.
function assignSrcWhenIdle(v: Video, src: string, start: number) {
  v.clipStart = start;
  const cur = v.getAttribute('src');
  if (cur && v.src.endsWith(src)) return false;
  if (cur && v.networkState === v.NETWORK_LOADING && v.readyState < 4) {
    v.dataset.pendingSrc = src;
    if (!v.dataset.pendingHook) {
      v.dataset.pendingHook = '1';
      const flush = () => {
        delete v.dataset.pendingHook;
        const p = v.dataset.pendingSrc;
        if (p && !desk.dead) { delete v.dataset.pendingSrc; delete v.dataset.src; v.src = p; }
      };
      for (const ev of ['canplaythrough', 'error', 'stalled']) v.addEventListener(ev, flush, { once: true });
      setTimeout(flush, 1500);
    }
    return true;
  }
  delete v.dataset.pendingSrc;
  delete v.dataset.src;
  v.src = src;
  return true;
}
const halt = (v: Video, clip: Clip) => chain(v, () => {
  v.pause();
  v.clipStart = clip.start;
  const cur = v.getAttribute('src');
  if (v.preload === 'none' && !cur) { v.dataset.src = clip.src; return; }
  if (assignSrcWhenIdle(v, clip.src, clip.start)) return;
  if (v.readyState >= 1 && Math.abs(v.currentTime - clip.start) > 0.01) {
    try { v.currentTime = clip.start; } catch { /* metadata pending */ }
  }
});
// Play from the clip's start: rewinds first unless it is already mid-clip.
const playFromStart = (v: Video) => chain(v, () => {
  const st = v.clipStart || 0;
  if (v.readyState >= 1) {
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    if (v.ended || v.currentTime < st || (dur && v.currentTime >= dur - 0.05)) {
      try { v.currentTime = st; } catch { /* seek pending */ }
    }
  } else if (st > 0) {
    v.addEventListener('loadedmetadata', () => {
      if (!desk.dead) try { v.currentTime = st; } catch { /* noop */ }
    }, { once: true });
  }
}).then(() => play(v));

// A card's player: two video elements; the first clip loads now, the next only once this card's video starts.
function makePlayer(s: Card) { s.player = new Player(s.playlist!); }
const wake = (v: Video, clip: Clip) => chain(v, () => {
  v.clipStart = clip.start;
  v.preload = 'auto';
  delete v.dataset.pendingSrc;
  const cur = v.getAttribute('src');
  if (!cur || !v.src.endsWith(clip.src)) { delete v.dataset.src; v.src = clip.src; }
  else if (v.networkState === v.NETWORK_EMPTY) v.load();
});
const idle = (fn: () => void) => ((window as Partial<Window>).requestIdleCallback ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200));
// Preload: once the intro is over and the page is idle, each card's first clip loads, one at a time, the page you are on
// first, so a first hover plays at once. Later clips stay lazy. Nothing preloads on Save-Data or a 2g connection, on
// phones (no hover), with reduced motion, or without WebGPU; then a player is made on first hover, as before.
const canAutoVideo = () => {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !desk.dead && !reduced && !!desk.gpu && !c?.saveData && !/2g$/.test(c?.effectiveType || '');
};
function preloadClips() {
  if (desk.view.phone || !canAutoVideo()) return;
  const queue = sources.filter((s) => s.playlist && !s.player).sort((a, b) => Number(a.region !== desk.page) - Number(b.region !== desk.page) || a.order - b.order);
  const next = () => {
    const s = queue.shift();
    if (desk.dead || !s) return;
    if (!s.player) makePlayer(s);
    const v = s.player!.v[0];
    if (v.readyState >= 4) { idle(next); return; }
    let done = false;
    const go = () => { if (!done) { done = true; idle(next); } };
    for (const ev of ['canplaythrough', 'error', 'stalled']) v.addEventListener(ev, go, { once: true });
    setTimeout(go, 6000); // a slow clip does not hold up the rest
  };
  next();
}

// Hover playback, one state machine per media card:
//   rest: the card shows its thumbnail, both elements paused at their clip's start.
//   on:   the pointer is over the card. The video fades in (T.fadeIn) as it plays from 0, and the playlist runs with
//         XFADE crossfades for as long as the pointer stays.
//   out:  the pointer left. The current clip plays to its end, then the card fades back to the thumbnail (T.fadeOut)
//         and only then pauses and rewinds. Re-entering during "out" just continues.
// Two elements take turns: the current one plays clip i; XFADE before it ends the other starts clip i + 1 and the shader
// crossfades. The idle element then preloads the clip after that.
const XFADE = 0.6; // s
class Player {
  declare list: Clip[]; declare v: Video[]; declare cur: number; declare i: number; declare fade: number; declare fading: boolean;
  declare state: string; declare outNow: boolean; declare mix: number; declare retry: number; declare quick?: boolean;
  declare outWait: number; declare fadeWait: number;
  constructor(list: Clip[]) {
    this.list = list;
    this.v = [makeVideo(list[0]), makeVideo(list[1 % list.length], true)]; // the next clip waits until this one plays
    this.cur = 0; this.i = 0; this.fade = 0; this.fading = false;
    this.state = 'rest'; this.outNow = false; this.mix = 0; this.retry = 0;
    this.outWait = 0; this.fadeWait = 0;
  }
  get a() { return this.v[this.cur]; }
  get b() { return this.v[1 - this.cur]; }
  // Showing video: an element has a decoded frame and is playing, or holds its last frame (ended) while the card fades.
  playing() { return this.v.some((v) => v.readyState >= 2 && v.videoWidth > 0 && !v.error && v.currentTime > (v.clipStart || 0) && (!v.paused || v.ended)); }
  // Another card wants the video: get out of its way quickly.
  forceOut() { if (this.state !== 'rest') { this.state = 'out'; this.outNow = true; this.quick = true; } }
  reset() {
    this.fading = false; this.fade = 0; this.i = 0; this.cur = 0; this.quick = false;
    this.outWait = 0; this.fadeWait = 0;
    halt(this.v[0], this.list[0]); halt(this.v[1], this.list[1 % this.list.length]);
  }
  step(dt: number, hovered: boolean) {
    if (hovered && this.state === 'rest') {
      this.state = 'on'; this.outNow = false; this.quick = false; this.outWait = 0; this.fadeWait = 0; this.retry = 0.5;
      playFromStart(this.a);
      wake(this.b, this.list[(this.i + 1) % this.list.length]);
    } else if (hovered && this.state === 'out') {
      this.state = 'on'; this.outNow = false; this.quick = false; this.outWait = 0;
    } else if (!hovered && this.state === 'on') {
      this.state = 'out'; this.outWait = 0;
      this.outNow = !this.playing() || this.mix < 0.02;
    }
    if (this.state === 'rest') return;
    const { a, b } = this;
    if (this.state === 'on' && !this.fading && a.paused && !a.ended && !a.error && (this.retry -= dt) < 0) {
      this.retry = 0.5; play(a);
    }
    if (!this.fading) {
      const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
      if (this.state === 'on' && dur && (a.ended || a.currentTime >= dur - XFADE - 0.05)) {
        this.fading = true; this.fade = 0; this.fadeWait = 0; this.retry = 0.5;
        wake(b, this.list[(this.i + 1) % this.list.length]);
        playFromStart(b);
        if (dbg.mlog) console.log('[media] crossfade', a.currentSrc.split('/').pop(), 'at', a.currentTime.toFixed(2), 'of', dur.toFixed(2), '->', b.currentSrc.split('/').pop(), 'from', b.currentTime.toFixed(2));
      } else if (this.state === 'out' && !this.outNow) {
        this.outWait += dt;
        if (a.ended || a.paused || !!a.error || (dur && a.currentTime >= dur - 0.03) || this.outWait > (dur ? dur + 1.5 : 1.5)) {
          this.outNow = true;
        }
      }
    } else {
      if (b.readyState >= 2 && b.videoWidth > 0 && !b.paused && !b.error) {
        this.fade += dt / XFADE;
        this.fadeWait = 0;
      } else {
        this.fadeWait += dt;
        if (b.paused && !b.ended && !b.error && (this.retry -= dt) < 0) { this.retry = 0.5; play(b); }
        if (this.fadeWait > 2.0 || b.error) {
          this.fading = false; this.fade = 0; this.fadeWait = 0;
          if (this.state === 'out') this.outNow = true;
          else playFromStart(a);
        }
      }
      if (this.fading && this.fade >= 1) {
        this.fading = false; this.fade = 0; this.fadeWait = 0;
        this.cur = 1 - this.cur; this.i = (this.i + 1) % this.list.length;
        halt(this.b, this.list[(this.i + 1) % this.list.length]); // the idle element preloads the next clip
        if (this.state === 'out') this.outNow = true; // the clip that was ending has ended
      }
    }
    const live = this.playing();
    const target = this.state === 'on' ? (live ? 1 : 0) : this.outNow || !live ? 0 : 1;
    this.mix = target > this.mix ? Math.min(target, this.mix + dt / T.fadeIn) : Math.max(target, this.mix - dt / (this.quick ? MOTION.quick : T.fadeOut));
    if (this.state === 'out' && (this.outNow || !live) && this.mix === 0) {
      this.state = 'rest'; this.outNow = false; this.outWait = 0; this.reset();
      if (dbg.mlog) console.log('[media] rest');
    }
  }
}

desk.videoSrc = null; desk.videoMix = 0; desk.probing = false; desk.probeKey = null; // probeKey: the probe holds hover on that card
function phoneFocus(): Card | null {
  if (!canAutoVideo()) return null;
  const mid = scrollY + desk.view.h * 0.48, maxD = desk.view.h * 0.46;
  let best: Card | null = null, bestD = maxD;
  for (const s of sources) {
    if (!s.playlist || s.flipTo || s.face >= 0.5) continue;
    const d = Math.abs(s.y - mid) - (s === desk.videoSrc ? 45 : 0);
    if (d < bestD) { best = s; bestD = d; }
  }
  if (best && !best.player) makePlayer(best);
  return best;
}

// Start decoding/playing a newly hovered card immediately while the previous card quick-fades out, then hand over the shader slot seamlessly.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && desk.videoSrc?.player?.state === 'on') {
    const a = desk.videoSrc.player.a;
    if (a.paused && !a.ended && !a.error) play(a);
  }
}, { signal: desk.signal });

function stepMedia(dt: number) {
  if (desk.probing) return;
  const hov = desk.view.phone ? phoneFocus() : sources.find((s) => s.player && s.hoverOn && !s.flipTo && s.face < 0.5) || null;
  if (hov && desk.videoSrc && hov !== desk.videoSrc) desk.videoSrc.player!.forceOut();
  if (hov && (!desk.videoSrc || desk.videoSrc.player!.state === 'rest' || desk.videoSrc.player!.mix <= 0.02)) {
    if (desk.videoSrc && desk.videoSrc !== hov && desk.videoSrc.player!.state !== 'rest') {
      desk.videoSrc.player!.mix = 0;
      desk.videoSrc.player!.state = 'rest';
      desk.videoSrc.player!.outNow = false;
      desk.videoSrc.player!.reset();
    }
    desk.videoSrc = hov;
  }
  for (const s of sources) s.player?.step(dt, s === hov);
  desk.videoMix = desk.videoSrc ? desk.videoSrc.player!.mix : 0;
  if (desk.videoSrc && desk.videoSrc.player!.state === 'rest' && desk.videoSrc !== hov) desk.videoSrc = null;
}
return { Player, idle, makePlayer, stepMedia, clipLists, playlistFor, preloadClips, chain, play };
}
