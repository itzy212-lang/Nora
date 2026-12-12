/**
 * ReplyActions — the row of small round icon buttons under each of Nora's replies (same layout as Homi's):
 * Copy, Play (read aloud) and Share. One component, used by every chat, so every reply has the same actions
 * and old chats get them too.
 *
 *   text       what the reply says (what is copied, read and shared)
 *   onCopy     optional: do the copy yourself (a draft that needs cleaning first)
 *   speakText  optional: what Play reads (an email reads its sender and subject first)
 *   inline     true: just the buttons, with no wrapper (to sit inside a row of other buttons)
 */
import { useState, useCallback } from 'react';
import { useSpeech } from '../../hooks/useSpeech';

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the older way */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); document.body.removeChild(ta); return ok;
  } catch { return false; }
}

const base = {
  width: 34, height: 34, borderRadius: '50%', border: 'none', background: 'transparent', color: 'var(--text3)',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0, flexShrink: 0,
};
const svg = { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };

const CopyIcon = () => <svg {...svg}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>;
const PlayIcon = () => <svg {...svg}><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" /></svg>;
const StopIcon = () => <svg {...svg}><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>;
const ShareIcon = () => <svg {...svg}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.6" y1="13.5" x2="15.4" y2="17.5" /><line x1="15.4" y1="6.5" x2="8.6" y2="10.5" /></svg>;

export default function ReplyActions({ text, speakText, onCopy, inline = false, children }) {
  const { speak, stop, speaking } = useSpeech();
  const [note, setNote] = useState('');
  const flash = useCallback((t) => { setNote(t); setTimeout(() => setNote(''), 1500); }, []);
  const body = String(text || '');
  if (!body.trim()) return null;

  const copy = async () => {
    if (onCopy) { await onCopy(); flash('Copied'); return; }
    flash((await copyText(body)) ? 'Copied' : 'Copy was blocked');
  };
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ text: body });
      else flash((await copyText(body)) ? 'Copied' : 'Copy was blocked');
    } catch { /* cancelled */ }
  };

  const buttons = (
    <>
      <button type="button" style={base} aria-label="Copy" title="Copy" onClick={copy}><CopyIcon /></button>
      <button type="button" style={{ ...base, color: speaking ? 'var(--blue)' : base.color }} aria-label={speaking ? 'Stop reading' : 'Play'} title={speaking ? 'Stop' : 'Play'} onClick={() => (speaking ? stop() : speak(speakText || body))}>
        {speaking ? <StopIcon /> : <PlayIcon />}
      </button>
      <button type="button" style={base} aria-label="Share" title="Share" onClick={share}><ShareIcon /></button>
      {children}
      {note && <span role="status" style={{ marginLeft: 4, fontSize: 12, color: 'var(--text3)' }}>{note}</span>}
    </>
  );
  if (inline) return buttons;
  return <div role="group" aria-label="Reply actions" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2, marginTop: 2, alignSelf: 'flex-start' }}>{buttons}</div>;
}
