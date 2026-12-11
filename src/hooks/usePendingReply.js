// When you leave a chat while Nora is still writing (to look at the Inbox, say), the reply is still saved by the
// request that is running. This remembers which chat was waiting, so when you come back the chat reopens, shows
// that Nora is still working, and fills in her reply as soon as it has been saved. Nothing about the reply
// itself changes; this only finds it again.
import { useEffect, useRef, useState } from 'react';

const KEY = (k) => `nora.pendingReply.${k}`;
const WAIT_MS = 5 * 60 * 1000;   // how long to keep waiting for a reply that has not turned up
const POLL_MS = 3000;

export function markPendingReply(key, sessionId) {
  if (!key || !sessionId) return;
  try { sessionStorage.setItem(KEY(key), JSON.stringify({ sessionId, startedAt: Date.now() })); } catch { /* storage unavailable: recovery is simply off */ }
}
export function clearPendingReply(key) {
  if (!key) return;
  try { sessionStorage.removeItem(KEY(key)); } catch { /* ignore */ }
}
export function readPendingReply(key) {
  if (!key) return null;
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY(key)) || 'null');
    return p?.sessionId && p?.startedAt ? p : null;
  } catch { return null; }
}

/**
 * storeKey: what the chat is stored under (e.g. the project id).
 * loadSession(sessionId) -> { messages } (the chat hook's own loader).
 * onRestored(messages): put the reloaded messages on screen.
 * onGaveUp(): no reply turned up in time.
 * busyRef: true while this very component is waiting on its own request (then it needs no help).
 */
export function usePendingReply({ storeKey, loadSession, onRestored, onGaveUp, busyRef }) {
  const [waiting, setWaiting] = useState(false);
  // Callbacks are read through a ref so a new function on each render does not restart the waiting.
  const cbRef = useRef({});
  cbRef.current = { loadSession, onRestored, onGaveUp };

  useEffect(() => {
    if (!storeKey) return undefined;
    let stopped = false;
    let timer = null;

    const check = async () => {
      if (stopped || busyRef?.current) return;
      const p = readPendingReply(storeKey);
      if (!p) { setWaiting(false); return; }
      let bundle = null;
      try { bundle = await cbRef.current.loadSession(p.sessionId); } catch { bundle = null; }
      if (stopped) return;
      const msgs = bundle?.messages || [];
      if (msgs.length) cbRef.current.onRestored?.(msgs);
      const last = msgs[msgs.length - 1];
      if (last && last.role !== 'user') { clearPendingReply(storeKey); setWaiting(false); return; }
      if (Date.now() - p.startedAt > WAIT_MS) {
        clearPendingReply(storeKey); setWaiting(false); cbRef.current.onGaveUp?.(); return;
      }
      setWaiting(true);
      timer = setTimeout(check, POLL_MS);
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') { clearTimeout(timer); check(); }
    };
    check();
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [storeKey, busyRef]);

  return { waiting };
}
