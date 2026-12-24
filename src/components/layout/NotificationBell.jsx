// The bell in the top bar: things that have happened (an LOA signed, a notice response received).
// Reads the user's own rows (row-level security); the server writes them (api/lib/notify.js).
import { useCallback, useEffect, useRef, useState } from 'react';
import sb from '../../supabaseClient';

const ICONS = { loa_signed: '✍️', loa_part_signed: '✍️', loa_opened: '👀', notice_response: '📬' };

function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export default function NotificationBell() {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);

  const load = useCallback(async () => {
    try {
      const { data, error } = await sb.from('notifications').select('id, created_at, kind, title, body, url, read_at').order('created_at', { ascending: false }).limit(30);
      if (!error && data) setItems(data);
    } catch { /* the bell just stays as it was */ }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [load]);

  useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('touchstart', close); };
  }, [open]);

  const unread = items.filter(i => !i.read_at).length;

  const markAllRead = async () => {
    const ids = items.filter(i => !i.read_at).map(i => i.id);
    if (!ids.length) return;
    const now = new Date().toISOString();
    setItems(prev => prev.map(i => (i.read_at ? i : { ...i, read_at: now })));
    try { await sb.from('notifications').update({ read_at: now }).in('id', ids); } catch { /* shows as unread again on next load */ }
  };

  const openItem = async n => {
    if (!n.read_at) {
      setItems(prev => prev.map(i => (i.id === n.id ? { ...i, read_at: new Date().toISOString() } : i)));
      try { await sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id); } catch { /* ignore */ }
    }
    setOpen(false);
    if (n.url) window.location.assign(n.url);
  };

  return (
    <div ref={wrap} style={{ position: 'relative', flexShrink: 0 }}>
      <button
        onClick={() => { setOpen(o => !o); if (!open) load(); }}
        title="Notifications"
        style={{ position: 'relative', width: 32, height: 32, borderRadius: '50%', background: 'var(--bg3)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, cursor: 'pointer', color: 'var(--text2)' }}
      >
        🔔
        {unread > 0 && (
          <span style={{ position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16, padding: '0 4px', boxSizing: 'border-box', borderRadius: 99, background: '#dc2626', color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unread > 9 ? '9+' : unread}</span>
        )}
      </button>
      {open && (
        <div style={{ position: 'fixed', top: 56, right: 8, left: 8, maxWidth: 380, marginLeft: 'auto', maxHeight: '70vh', overflowY: 'auto', background: '#fff', border: '1px solid var(--border)', borderRadius: 14, boxShadow: '0 12px 32px rgba(0,0,0,0.18)', zIndex: 10000 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
            <b style={{ fontSize: 14, color: '#111827' }}>Notifications</b>
            {unread > 0 && <button onClick={markAllRead} style={{ background: 'none', border: 0, color: '#2563eb', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>Mark all read</button>}
          </div>
          {items.length === 0 ? (
            <div style={{ padding: '28px 16px', textAlign: 'center', color: '#6b7280', fontSize: 13.5 }}>Nothing yet. You'll see things like a signed LOA or a notice response here.</div>
          ) : items.map(n => (
            <div key={n.id} onClick={() => openItem(n)} style={{ display: 'flex', gap: 10, padding: '11px 14px', borderBottom: '1px solid #f3f4f6', cursor: 'pointer', background: n.read_at ? '#fff' : '#eff6ff' }}>
              <div style={{ fontSize: 18, lineHeight: '22px' }}>{ICONS[n.kind] || '🔔'}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: n.read_at ? 500 : 700, color: '#111827' }}>{n.title}</div>
                {n.body && <div style={{ fontSize: 12.5, color: '#6b7280', marginTop: 2 }}>{n.body}</div>}
                <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 3 }}>{ago(n.created_at)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
