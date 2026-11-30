// src/hooks/useLongPressCopy.js
// Added 2026-09-03, on request: the long-press-to-copy behaviour on a
// user's own message bubble had drifted — Main Chat had it (though
// too sensitive, fixed separately today), Project Chat never had it
// at all, and native text selection had crept in where it shouldn't
// be. Reported directly as exactly the kind of drift the shared
// component work months ago was meant to prevent. This is the one
// place this behaviour is now defined; every chat surface's own
// bubble calls this instead of implementing its own copy of it.
import { useRef, useState } from 'react';
import { showToast } from '../utils/toast';

const HOLD_MS = 2000;

// Fixed 2026-08-06 (kept from the original Main Chat implementation):
// the clipboard write must happen synchronously within a direct
// user-gesture event handler. Deferring it via setTimeout loses the
// "recent user activation" that navigator.clipboard.writeText and
// the execCommand('copy') fallback both require on mobile browsers —
// causing a silent failure with no error and nothing copied.
async function performCopy(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* refused (no recent tap): try the older way below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// Same styles every bubble that supports this gesture should apply —
// disables native text selection, since the gesture is "hold to copy
// the whole message", not selecting individual words.
const longPressBubbleStyle = { userSelect: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' };

// Plain, non-hook version for call sites that render bubbles inside a
// loop (e.g. a .map() callback), where a React hook cannot be called
// per-iteration. Wire directly onto the bubble element's
// onTouchStart/onMouseDown and onTouchEnd/onMouseUp(/onMouseLeave).
function createLongPressCopyHandlers(getText, onCopied) {
  let start = null;
  return {
    onPressStart: () => { start = Date.now(); },
    onPressEnd: async () => {
      const s = start;
      start = null;
      if (!s || Date.now() - s < HOLD_MS) return;
      const text = typeof getText === 'function' ? getText() : getText;
      const ok = await performCopy(text);
      if (ok) onCopied?.();
    },
  };
}

// Rewritten 30 Nov 2026: it had stopped working. The copy only happened when the finger/mouse was RELEASED after a 2 second
// hold, but on phones the browser takes over a long press (selection / context menu) and cancels the touch, so the release
// never arrived and nothing was copied. Now: hold for about half a second and it copies straight away, shows "Copied", and
// works the same with a finger or a mouse. Moving the finger (scrolling) cancels it.
const COPY_HOLD_MS = 550;

export function useLongPressCopy(getText) {
  const timer = useRef(null);
  const armed = useRef(false);
  const done = useRef(false);
  const lastTouch = useRef(0);
  const startPos = useRef(null);
  const [copied, setCopied] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);

  const doCopy = async () => {
    const text = typeof getText === 'function' ? getText() : getText;
    const ok = await performCopy(text);
    if (ok) {
      done.current = true;
      setNeedsTap(false);
      setCopied(true);
      showToast('Copied');
      setTimeout(() => setCopied(false), 1800);
    }
    return ok;
  };

  // Phones only allow copying from a real tap, and a long press is not one. If the automatic copy is refused,
  // show a "Copy" button right on the message; tapping it always works.
  const copyFromTap = async () => {
    const ok = await doCopy();
    if (!ok) showToast('Could not copy');
    setNeedsTap(false);
  };

  const clear = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };

  const start = e => {
    if (e?.type === 'mousedown' && (e.button ?? 0) !== 0) return;
    if (e?.type === 'mousedown' && Date.now() - lastTouch.current < 800) return; // emulated mouse event after a touch
    if (e?.type === 'touchstart') {
      lastTouch.current = Date.now();
      const t = e.touches?.[0];
      startPos.current = t ? { x: t.clientX, y: t.clientY } : null;
    }
    clear();
    armed.current = false;
    done.current = false;
    timer.current = setTimeout(async () => { timer.current = null; armed.current = true; const ok = await doCopy(); if (!ok) setNeedsTap(true); }, COPY_HOLD_MS);
  };

  const end = async () => {
    clear();
    if (armed.current && !done.current) { const ok = await doCopy(); if (!ok) setNeedsTap(true); } // the early attempt was refused; the release is a real gesture
    armed.current = false;
  };

  const cancel = () => { clear(); armed.current = false; };

  const move = e => {
    const t = e.touches?.[0];
    if (t && startPos.current && Math.hypot(t.clientX - startPos.current.x, t.clientY - startPos.current.y) > 10) cancel();
  };

  // Spread directly onto the bubble. userSelect none: the gesture is "hold to copy the whole message".
  const handlers = {
    onMouseDown: start,
    onMouseUp: end,
    onMouseLeave: cancel,
    onTouchStart: start,
    onTouchEnd: end,
    onTouchMove: move,
    onTouchCancel: end,
    onContextMenu: e => { if (Date.now() - lastTouch.current < 2000) e.preventDefault(); },
    style: longPressBubbleStyle,
  };

  return { handlers, copied, needsTap, copyFromTap, dismissTap: () => setNeedsTap(false) };
}

export { createLongPressCopyHandlers, performCopy, longPressBubbleStyle, HOLD_MS };

// Added 2026-09-03, on request: generic version of the same
// long-press mechanism above, for any action (not just copying
// text) — e.g. opening an address in the phone's maps app. Same
// timing and gesture, different action performed on release.
export function createLongPressActionHandlers(action) {
  let start = null;
  return {
    onPressStart: () => { start = Date.now(); },
    onPressEnd: () => {
      const s = start;
      start = null;
      if (!s || Date.now() - s < HOLD_MS) return;
      action?.();
    },
  };
}
