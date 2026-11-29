// src/components/layout/SupportAccessPrompt.jsx
//
// Staff can only look inside this account with the owner's consent. When Nora support asks, this shows a 6-digit code to
// the signed-in owner (the only place it appears); they read it to support if they want to allow it. While access is open a
// small bar says so and lets them end it at once. Mounted once in App.jsx.
import { useCallback, useEffect, useState } from 'react';

const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export default function SupportAccessPrompt() {
  const [req, setReq] = useState(null);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/support-access');
      if (res.status === 401) return;
      if (res.ok) setReq((await res.json()).request);
    } catch { /* a missed check is fine; the next one catches up */ }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    const c = setInterval(() => setNow(Date.now()), 15000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [load]);
  const act = async action => { try { await fetch('/api/support-access', post({ id: req.id, action })); } catch { /* shown as unchanged until the next check */ } setReq(null); load(); };

  if (!req) return null;
  if (req.status === 'granted') {
    const mins = Math.max(0, Math.ceil((Date.parse(req.access_expires_at) - now) / 60000));
    return (
      <div style={{ position: 'fixed', left: 12, right: 12, bottom: 12, zIndex: 2500, background: '#7c2d12', color: '#fff', borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, boxShadow: '0 6px 24px rgba(0,0,0,0.3)' }}>
        <div style={{ fontSize: 14 }}>Nora support can currently see your account ({mins} min left).</div>
        <button className="btn btn-sm" style={{ background: '#fff', color: '#7c2d12', fontWeight: 700 }} onClick={() => act('end')}>End access</button>
      </div>
    );
  }
  const left = Math.max(0, Math.ceil((Date.parse(req.code_expires_at) - now) / 60000));
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 2600, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: '#fff', color: '#1a1d29', borderRadius: 16, padding: 24, maxWidth: 380, width: '100%' }}>
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 8 }}>Nora support has asked to look at your account</div>
        <div style={{ fontSize: 13.5, color: '#475569', lineHeight: 1.5, marginBottom: 14 }}>Only share this code if you asked Nora support for help. It lets them see your account settings and activity for up to an hour. You can end it at any time.</div>
        <div style={{ fontSize: 36, fontWeight: 700, letterSpacing: '0.2em', textAlign: 'center', background: '#f1f5f9', borderRadius: 10, padding: '14px 0', marginBottom: 6 }}>{req.code}</div>
        <div style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginBottom: 16 }}>Expires in {left} min</div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost btn-sm" onClick={() => act('decline')}>I didn't ask for this: decline</button>
        </div>
      </div>
    </div>
  );
}
