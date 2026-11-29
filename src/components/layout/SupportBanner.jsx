// src/components/layout/SupportBanner.jsx
//
// Shown across the top of a support session (staff looking at a customer's account with their consent). It checks that the
// customer's consent is still open; the moment it is not, the session signs out. "End session" ends the consent itself.
import { useCallback, useEffect, useState } from 'react';
import sb from '../../supabaseClient';

export default function SupportBanner() {
  const [grantId, setGrantId] = useState(null);
  const [ended, setEnded] = useState(false);
  const [mins, setMins] = useState(null);

  const endLocally = useCallback(async () => {
    try { await sb.auth.signOut({ scope: 'local' }); } catch { /* the tab is closing anyway */ }
    try { sessionStorage.clear(); } catch { /* ignore */ }
    setEnded(true);
    try { window.close(); } catch { /* the message below is shown if the browser refuses */ }
  }, []);

  const check = useCallback(async () => {
    try {
      const res = await fetch('/api/support-access');
      if (res.status === 401) { setEnded(true); return; }
      const { request } = await res.json();
      if (!request || request.status !== 'granted') { await endLocally(); return; }
      setGrantId(request.id);
      setMins(Math.max(0, Math.ceil((Date.parse(request.access_expires_at) - Date.now()) / 60000)));
    } catch { /* a missed check is retried shortly */ }
  }, [endLocally]);

  useEffect(() => { check(); const t = setInterval(check, 20000); return () => clearInterval(t); }, [check]);
  useEffect(() => { document.body.style.paddingTop = ended ? '0' : '40px'; return () => { document.body.style.paddingTop = '0'; }; }, [ended]);

  const end = async () => {
    try { if (grantId) await fetch('/api/support-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: grantId, action: 'end' }) }); } catch { /* ignore */ }
    await endLocally();
  };

  if (ended) {
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 100000, background: '#0b1020', color: '#e6ebf5', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'system-ui, sans-serif', textAlign: 'center', padding: 24 }}>
        <div><div style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>Support session ended</div><div style={{ color: '#8d9ab8', marginBottom: 14 }}>To look again, ask the customer for a new code.</div><a href="https://admin.noraworks.co.uk/" style={{ color: '#38bdf8', fontWeight: 600 }}>Back to the staff area</a></div>
      </div>
    );
  }
  return (
    <div style={{ position: 'fixed', top: 0, left: 0, right: 0, height: 40, zIndex: 100000, background: '#b45309', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '0 14px', fontSize: 13.5, fontFamily: 'system-ui, sans-serif', fontWeight: 600 }}>
      <span>SUPPORT SESSION. You are in the customer's real account{mins !== null ? ` · ${mins} min left` : ''}. Changes you make are real.</span>
      <button onClick={end} style={{ background: '#fff', color: '#b45309', border: 0, borderRadius: 6, padding: '4px 12px', fontWeight: 700, cursor: 'pointer' }}>End session</button>
    </div>
  );
}
