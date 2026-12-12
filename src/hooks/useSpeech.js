/**
 * useSpeech.js — shared Text-to-Speech hook for Nora
 * Plays the natural voice from /api/speak (Google Gemini voice, server side) and, if that is switched off or
 * fails for any reason, falls back to the phone's own voice (Web Speech API) so Play always works.
 */

import { useState, useEffect, useCallback, useRef } from 'react';

const AUTO_PLAY_KEY = 'nora_tts_autoplay';

// Natural voice playback. The audio element is created and started inside the tap, before the network call,
// because phones only allow sound that starts from a tap.
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let currentAudio = null;
let currentAbort = null;
let currentUrl = null;
function stopNatural() {
  try { currentAbort?.abort(); } catch { /* ignore */ }
  currentAbort = null;
  if (currentAudio) { try { currentAudio.pause(); } catch { /* ignore */ } currentAudio = null; }
  if (currentUrl) { try { URL.revokeObjectURL(currentUrl); } catch { /* ignore */ } currentUrl = null; }
}
// Cut text into pieces of about 1,200 characters at sentence ends, so each request is quick.
export function splitForSpeech(text, max = 1200) {
  const sentences = String(text).replace(/\s+/g, ' ').trim().match(/[^.!?\n]+[.!?]*\s*/g) || [];
  const out = []; let cur = '';
  for (let sent of sentences) {
    while (sent.length > max) { if (cur) { out.push(cur); cur = ''; } out.push(sent.slice(0, max)); sent = sent.slice(max); }
    if ((cur + sent).length > max) { out.push(cur); cur = sent; } else cur += sent;
  }
  if (cur.trim()) out.push(cur);
  return out.filter(x => x.trim()).length ? out.filter(x => x.trim()) : [String(text)];
}
let naturalUnavailable = false; // once the server says no (voice not set up), stop asking this session

// Shared speaking state across all hook instances
let globalSpeaking = false;
const listeners = new Set();
function notifyListeners() {
  listeners.forEach(fn => fn(globalSpeaking));
}

// Load voices — they load async in Chrome, synchronously in Firefox/Safari
function getVoices() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return [];
  return window.speechSynthesis.getVoices();
}

function pickVoice() {
  const voices = getVoices();
  if (!voices.length) return null;
  return (
    voices.find(v => v.lang === 'en-GB' && /daniel|google uk/i.test(v.name)) ||
    voices.find(v => v.lang === 'en-GB') ||
    voices.find(v => v.lang.startsWith('en-')) ||
    voices[0]
  );
}

// Pre-warm voices on module load so they are ready when speak() is called
if (typeof window !== 'undefined' && window.speechSynthesis) {
  // Chrome loads voices async — listen for the event
  if (window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = () => getVoices();
  }
  // Firefox / Safari load them synchronously — trigger load
  getVoices();
}

export function useSpeech() {
  const [speaking, setSpeaking] = useState(false);
  const [autoPlay, setAutoPlayState] = useState(() => {
    try { return localStorage.getItem(AUTO_PLAY_KEY) === 'true'; }
    catch { return false; }
  });

  const utteranceRef = useRef(null);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  // Subscribe to global speaking state
  useEffect(() => {
    const handler = (val) => { if (isMounted.current) setSpeaking(val); };
    listeners.add(handler);
    return () => listeners.delete(handler);
  }, []);

  const stop = useCallback(() => {
    stopNatural();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    globalSpeaking = false;
    notifyListeners();
  }, []);

  const speak = useCallback((text) => {
    if (typeof window === 'undefined') return;
    if (!text || !String(text).trim()) return;

    stopNatural();
    if (window.speechSynthesis) window.speechSynthesis.cancel();

    // Phones only let the built-in voice speak if it is started inside the tap, so unlock it now in case the
    // natural voice fails and we have to fall back to it a moment later.
    try { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); } } catch { /* ignore */ }

    if (!naturalUnavailable) {
      const audio = new Audio(SILENT_WAV);
      audio.play().catch(() => {});            // unlocks sound inside the tap
      const ctrl = new AbortController();
      currentAudio = audio; currentAbort = ctrl;
      globalSpeaking = true; notifyListeners();
      const fallBack = () => {
        if (currentAudio !== audio) return;     // stopped or replaced meanwhile
        stopNatural();
        globalSpeaking = false; notifyListeners();
        speakWithPhoneVoice(text);
      };
      // Long text (an email) is read in short pieces: the first starts playing while the next is fetched, so
      // there is no long wait and no single huge request.
      const pieces = splitForSpeech(String(text));
      const fetchPiece = async (piece) => {
        const res = await fetch('/api/speak', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: piece }), signal: ctrl.signal,
        });
        if (res.status === 503 || res.status === 401 || res.status === 402) naturalUnavailable = true;
        if (!res.ok) throw new Error('speak ' + res.status);
        return res.blob();
      };
      (async () => {
        let started = false;
        try {
          let next = fetchPiece(pieces[0]);
          for (let i = 0; i < pieces.length; i++) {
            const blob = await next;
            if (currentAudio !== audio) return;
            if (i + 1 < pieces.length) { next = fetchPiece(pieces[i + 1]); next.catch(() => {}); }
            if (currentUrl) { try { URL.revokeObjectURL(currentUrl); } catch { /* ignore */ } }
            currentUrl = URL.createObjectURL(blob);
            audio.src = currentUrl;
            const finished = new Promise((resolve, reject) => { audio.onended = resolve; audio.onerror = () => reject(new Error('audio')); });
            await audio.play();
            started = true;
            await finished;
            if (currentAudio !== audio) return;
          }
          if (currentAudio === audio) { stopNatural(); globalSpeaking = false; notifyListeners(); }
        } catch (e) {
          if (e?.name === 'AbortError') return;
          if (started) { if (currentAudio === audio) { stopNatural(); globalSpeaking = false; notifyListeners(); } return; } // part-way: just stop
          fallBack();
        }
      })();
      return;
    }
    speakWithPhoneVoice(text);
  }, []);

  const speakWithPhoneVoice = useCallback((text) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();

    const clean = String(text)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/Kind regards,?\s*$/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (!clean) return;

    // Small delay so Chrome's autoplay policy doesn't block it
    // and voices have time to load if not already ready
    const doSpeak = () => {
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = 'en-GB';
      utter.rate = 1.05;
      utter.pitch = 1.0;
      utter.volume = 1.0;

      const voice = pickVoice();
      if (voice) utter.voice = voice;

      utter.onstart = () => { globalSpeaking = true; notifyListeners(); };
      utter.onend   = () => { globalSpeaking = false; notifyListeners(); };
      utter.onerror = (e) => {
        // 'interrupted' is normal when stop() is called — don't treat as error
        if (e.error !== 'interrupted') {
          console.warn('[useSpeech] error:', e.error);
        }
        globalSpeaking = false;
        notifyListeners();
      };

      utteranceRef.current = utter;
      window.speechSynthesis.speak(utter);
    };

    // If voices aren't loaded yet, wait for them
    if (!getVoices().length) {
      const onVoices = () => {
        window.speechSynthesis.onvoiceschanged = null;
        doSpeak();
      };
      window.speechSynthesis.onvoiceschanged = onVoices;
      // Fallback if event never fires
      setTimeout(doSpeak, 300);
    } else {
      doSpeak();
    }
  }, []);

  const setAutoPlay = useCallback((val) => {
    setAutoPlayState(val);
    try { localStorage.setItem(AUTO_PLAY_KEY, val ? 'true' : 'false'); }
    catch {}
    if (!val) stop();
  }, [stop]);

  return { speak, stop, speaking, autoPlay, setAutoPlay };
}

export function getAutoPlay() {
  try { return localStorage.getItem(AUTO_PLAY_KEY) === 'true'; }
  catch { return false; }
}

export function setAutoPlayGlobal(val) {
  try { localStorage.setItem(AUTO_PLAY_KEY, val ? 'true' : 'false'); }
  catch {}
  if (!val && typeof window !== 'undefined' && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}
