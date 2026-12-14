import { currentDesk } from './state.ts';

// One owner for every press on the desk: a card, a chip, the box, the page's corner, a phone tap on a chip. A press
// begins on its pointerdown and ends exactly once: released (end gets the pointerup) or cancelled (end gets null: a
// pointercancel, the window losing focus, a hidden tab, a right-click, Escape, cancel(), unmount). When end says the
// press was a drag (or was cancelled while held), the one click its release makes is swallowed; the next pointerdown or
// keydown disarms whatever a release or cancel left, so no later click is ever eaten.
export type Press = { move?: (e: PointerEvent) => void; end: (up: PointerEvent | null) => boolean };

export function createGesture(win: EventTarget, doc: EventTarget & { hidden: boolean }, signal: AbortSignal) {
  let live: { press: Press; stop: AbortController } | null = null, swallow = false, swallowTrusted = false;
  const finish = (up: PointerEvent | null) => {
    const l = live;
    if (!l) return;
    live = null; l.stop.abort();
    const wasDrag = l.press.end(up);
    swallow = wasDrag && !!up;
    swallowTrusted = !up && wasDrag;
  };
  const cancel = () => finish(null);
  const disarm = () => { swallow = false; swallowTrusted = false; };
  win.addEventListener('pointerdown', disarm, { capture: true, signal });
  win.addEventListener('keydown', disarm, { capture: true, signal });
  win.addEventListener('click', (e) => {
    if (!swallow && !(swallowTrusted && e.isTrusted)) return;
    swallow = false; swallowTrusted = false; e.preventDefault(); e.stopImmediatePropagation();
  }, { capture: true, signal });
  win.addEventListener('blur', cancel, { signal });
  win.addEventListener('contextmenu', cancel, { signal });
  win.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') cancel(); }, { signal });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) cancel(); }, { signal });
  signal.addEventListener('abort', cancel);
  return {
    get on() { return !!live; },
    cancel,
    // Starts a press for e's pointer; false, and nothing starts, while another press is live.
    begin(e: PointerEvent, press: Press) {
      if (live) return false;
      const pid = e.pointerId, stop = new AbortController(), opts = { signal: stop.signal }; // unmount cancels, which stops these
      const mine = (f: (m: PointerEvent) => void) => (m: Event) => { if ((m as PointerEvent).pointerId === pid) f(m as PointerEvent); };
      live = { press, stop };
      if (press.move) win.addEventListener('pointermove', mine(press.move), opts);
      win.addEventListener('pointerup', mine(finish), opts);
      win.addEventListener('pointercancel', mine(cancel), opts);
      return true;
    },
  };
}

export function mountGesture() {
  return { gesture: createGesture(window, document, currentDesk().signal) };
}
