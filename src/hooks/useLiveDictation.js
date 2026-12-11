import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { applyMessage, emptyText, spoken } from '../utils/dictation/turns';

// Live dictation: the words appear as they are spoken. Audio goes straight from the phone to the speech service with a
// one-minute pass from Nora's server (api/dictation.js); the key never reaches the browser. Sending is always the person's own decision.
//
//   const live = useLiveDictation({ onText, onEnd });
//   const r = await live.start();   // { ok: true } once listening, or { ok: false, why } so the caller can use the recording method instead
//   live.stop();                    // keeps the words; asks the service to finish the sentence in progress first (never more than 1.5 s)
// onText(text) is called with everything said in THIS dictation so far. onEnd(why) is called if it stops by itself after it began.

const MAX_SECONDS = 600;
const BEGIN_TIMEOUT_MS = 8000;

export const liveDictationSupported = () =>
  typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof WebSocket !== 'undefined' &&
  'AudioWorkletNode' in window && typeof AudioContext !== 'undefined';

const blank = () => ({ text: emptyText(), ready: false, queue: [], ended: false, startedAt: 0 });

export function useLiveDictation({ onText, onEnd } = {}) {
  const [state, setState] = useState('idle'); // idle | starting | listening | stopping
  const [levels, setLevels] = useState(() => Array(28).fill(0)); // how loud each moment was, for the sound wave
  const cb = useRef({ onText, onEnd });
  useLayoutEffect(() => { cb.current = { onText, onEnd }; });
  const stateRef = useRef('idle');
  useLayoutEffect(() => { stateRef.current = state; }, [state]);
  const r = useRef(blank());

  const teardown = useCallback((report) => {
    const s = r.current;
    s.settle?.({ ok: false, why: 'cancelled' }); // anyone still waiting for this dictation to start is released
    if (s.timer) clearTimeout(s.timer);
    if (s.cap) clearTimeout(s.cap);
    if (s.begin) clearTimeout(s.begin);
    try { s.node?.port.close(); s.node?.disconnect(); } catch {}
    try { s.stream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { void s.ctx?.close(); } catch {}
    try { if (s.ws && s.ws.readyState <= 1) { s.ws.send(JSON.stringify({ type: 'Terminate' })); s.ws.close(); } } catch {}
    if (report && s.session) {
      const seconds = s.startedAt ? Math.max(0, Math.round((Date.now() - s.startedAt) / 1000)) : 0;
      fetch('/api/dictation?action=finish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: s.session, seconds }), keepalive: true }).catch(() => {});
    }
    r.current = blank();
    setLevels(Array(28).fill(0));
    setState('idle');
  }, []);

  const finishNow = useCallback(() => { if (stateRef.current !== 'idle') teardown(true); }, [teardown]);

  const start = useCallback(() => new Promise((resolve) => {
    if (stateRef.current !== 'idle') return resolve({ ok: false, why: 'busy' });
    setState('starting');
    r.current = blank();
    const s = r.current;
    let settled = false;
    const settle = (v) => { if (!settled) { settled = true; resolve(v); } };
    s.settle = settle;
    const fail = (why) => {
      settle({ ok: false, why }); // first, so the caller hears the real reason rather than 'cancelled'
      if (r.current !== s) return;
      const wasListening = stateRef.current === 'listening' || stateRef.current === 'stopping';
      teardown(!!s.session);
      if (wasListening) cb.current.onEnd?.(why);
    };

    (async () => {
      try {
        // Everything that needs the tap is started now, in the same moment: the audio engine, the microphone and the pass.
        const ctx = new AudioContext(); s.ctx = ctx;
        const resumed = ctx.resume().catch(() => {});
        const micP = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).then((stream) => ({ stream }), () => ({ denied: true }));
        const passP = fetch('/api/dictation', { method: 'POST' }).then(async (res) => ({ res, j: await res.json().catch(() => null) }), () => ({ res: null, j: null }));
        const [mic, pass] = await Promise.all([micP, passP]);
        if (mic.stream) s.stream = mic.stream;
        if (r.current !== s) { try { mic.stream?.getTracks().forEach((t) => t.stop()); } catch {} return settle({ ok: false, why: 'cancelled' }); }
        if (pass.j?.sessionId) s.session = pass.j.sessionId;
        if (mic.denied) return fail('mic');
        if (!pass.res || !pass.res.ok || !pass.j?.token) {
          const code = pass.res?.status;
          return fail(code === 401 ? 'signin' : code === 429 ? 'limit' : code === 503 || code === 402 ? 'unavailable' : 'failed');
        }
        await resumed;
        await ctx.audioWorklet.addModule('/dictation-worklet.js');
        const node = new AudioWorkletNode(ctx, 'capture'); s.node = node;
        ctx.createMediaStreamSource(mic.stream).connect(node);

        const url = `wss://${pass.j.host}/v3/ws?sample_rate=16000&encoding=pcm_s16le&speech_model=universal-streaming-english&format_turns=true&token=${encodeURIComponent(pass.j.token)}`;
        const ws = new WebSocket(url); ws.binaryType = 'arraybuffer'; s.ws = ws;
        s.begin = setTimeout(() => fail('failed'), BEGIN_TIMEOUT_MS);

        node.port.onmessage = (e) => {
          setLevels((h) => [...h.slice(1), Math.min(1, (e.data.level || 0) * 6)]);
          if (s.ended) return;
          if (s.ready && ws.readyState === 1) ws.send(e.data.pcm);
          else if (s.queue.length < 200) s.queue.push(e.data.pcm); // up to ten seconds waiting for the connection
        };
        ws.onmessage = (e) => {
          if (r.current !== s) return;
          let m; try { m = JSON.parse(String(e.data)); } catch { return; }
          if (m.type === 'Begin') {
            clearTimeout(s.begin);
            if (Array.isArray(pass.j.terms) && pass.j.terms.length) ws.send(JSON.stringify({ type: 'UpdateConfiguration', keyterms_prompt: pass.j.terms }));
            s.ready = true; s.startedAt = Date.now();
            for (const p of s.queue) ws.send(p);
            s.queue = [];
            setState('listening');
            s.cap = setTimeout(() => finishNow(), MAX_SECONDS * 1000);
            settle({ ok: true });
          } else if (m.type === 'Turn') {
            s.text = applyMessage(s.text, m);
            cb.current.onText?.(spoken(s.text));
            if (s.ended && m.end_of_turn && m.turn_is_formatted) finishNow();
          }
        };
        ws.onerror = () => { if (r.current === s && stateRef.current !== 'idle') fail('failed'); };
        ws.onclose = () => {
          if (r.current !== s) return;
          if (stateRef.current === 'stopping') finishNow();
          else if (stateRef.current === 'listening' || stateRef.current === 'starting') fail('failed');
        };
      } catch { fail('failed'); }
    })();
  }), [finishNow, teardown]);

  /** Stop listening and keep the words. */
  const stop = useCallback(() => {
    const s = r.current;
    if (stateRef.current === 'starting') { teardown(!!s.session); return; }
    if (stateRef.current !== 'listening') return;
    if (!s.text.live) { teardown(true); return; } // nothing half-said: finish at once
    setState('stopping'); s.ended = true;
    try { s.ws?.send(JSON.stringify({ type: 'ForceEndpoint' })); } catch {}
    s.timer = setTimeout(() => finishNow(), 1500);
  }, [finishNow, teardown]);

  /** Stop and drop the dictation. The caller puts the text back as it was. */
  const cancel = useCallback(() => { teardown(!!r.current.session); }, [teardown]);

  useEffect(() => () => { teardown(true); }, [teardown]);

  return { state, levels, start, stop, cancel };
}
