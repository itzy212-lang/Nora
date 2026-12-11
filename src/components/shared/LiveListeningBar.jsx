// The bar shown while live dictation is listening, the same look as in Homi: cancel, a live sound wave, and stop.
// Cancel puts the text back as it was before dictating. Stop keeps the words. Neither sends anything.
export default function LiveListeningBar({ levels = [], starting = false, stopping = false, onCancel, onStop }) {
  const circle = { width: 36, height: 36, borderRadius: '50%', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer', padding: 0 };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px' }}>
      <button type="button" onClick={onCancel} aria-label="Cancel dictation" title="Cancel" style={{ ...circle, background: 'transparent', color: 'var(--text3, #64748b)' }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" /></svg>
      </button>
      <div aria-hidden style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, height: 36, minWidth: 0, flex: 1, overflow: 'hidden' }}>
        {levels.map((v, i) => (
          <span key={i} style={{ width: 2, flexShrink: 0, borderRadius: 99, background: 'var(--text3, #64748b)', height: `${Math.max(3, Math.round(Math.sqrt(v) * 24))}px` }} />
        ))}
      </div>
      <button type="button" onClick={onStop} disabled={stopping} aria-label={starting ? 'Starting' : 'Stop dictation'} title={starting ? 'Starting…' : 'Stop'}
        style={{ ...circle, background: 'rgba(239,68,68,0.12)', color: '#dc2626', opacity: stopping ? 0.6 : 1, cursor: stopping ? 'default' : 'pointer' }}>
        <span style={{ width: 12, height: 12, borderRadius: 2, background: 'currentColor' }} />
      </button>
    </div>
  );
}
