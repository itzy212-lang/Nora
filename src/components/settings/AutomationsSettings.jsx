// Settings > Automations: automatic emails. Each one is ready-written; the user only switches it on and chooses whether it
// is sent straight away or saved as a draft to check first. Sent from their own connected Outlook or Gmail.
import { useEffect, useState } from 'react';
import sb from '../../supabaseClient';

const EVENTS = [
  {
    id: 'ao_responded',
    title: 'An adjoining owner responds to a notice',
    what: 'When you record an adjoining owner as consented or dissented, the building owner gets an email saying which adjoining property it was and what the response was, and that you will be in touch about the next steps.',
    example: 'Hi Varun,\n\nJust to let you know, the adjoining owner of 6 Village Close has consented to the works.\n\nYour surveyor will be in touch about the next steps.',
  },
];

export default function AutomationsSettings() {
  const [rows, setRows] = useState({});
  const [mail, setMail] = useState('outlook');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showExample, setShowExample] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await sb.auth.getUser();
        if (!user) return;
        const [{ data: s }, { data: integ }] = await Promise.all([
          sb.from('auto_email_settings').select('event, enabled, mode').eq('user_id', user.id),
          sb.from('user_integrations').select('email_provider').eq('user_id', user.id).maybeSingle(),
        ]);
        setRows(Object.fromEntries((s || []).map(r => [r.event, r])));
        setMail(integ?.email_provider === 'gmail' ? 'gmail' : 'outlook');
      } catch { setError('Could not load your settings.'); }
      setLoading(false);
    })();
  }, []);

  const save = async (event, patch) => {
    setError('');
    const current = rows[event] || { enabled: false, mode: 'send' };
    const next = { ...current, ...patch };
    setRows(r => ({ ...r, [event]: next }));
    try {
      const { data: { user } } = await sb.auth.getUser();
      const { error: e } = await sb.from('auto_email_settings').upsert({ user_id: user.id, event, enabled: next.enabled, mode: next.mode, updated_at: new Date().toISOString() }, { onConflict: 'user_id,event' });
      if (e) throw e;
    } catch { setRows(r => ({ ...r, [event]: current })); setError('Could not save that. Try again.'); }
  };

  if (loading) return <div style={{ padding: 20, color: '#9ca3af' }}>Loading…</div>;

  return (
    <div style={{ maxWidth: 640 }}>
      <h3 style={{ margin: '0 0 6px' }}>Automatic emails</h3>
      <p style={{ margin: '0 0 18px', fontSize: 13.5, color: 'var(--text2, #6b7280)' }}>
        Switch an email on and Nora sends it for you when the event happens, from your own {mail === 'gmail' ? 'Gmail' : 'Outlook'}. Nothing is sent unless it is switched on. You will see a notification each time one goes out.
      </p>
      {error && <p style={{ color: '#dc2626' }}>{error}</p>}
      {EVENTS.map(ev => {
        const row = rows[ev.id] || { enabled: false, mode: 'send' };
        return (
          <div key={ev.id} style={{ border: '1px solid var(--border, #e5e7eb)', borderRadius: 12, padding: 16, marginBottom: 12, background: 'var(--bg, #fff)' }}>
            <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input type="checkbox" checked={!!row.enabled} onChange={e => save(ev.id, { enabled: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2 }} />
              <span>
                <b style={{ fontSize: 15 }}>{ev.title}</b>
                <div style={{ fontSize: 13, color: 'var(--text2, #6b7280)', marginTop: 4 }}>{ev.what}</div>
              </span>
            </label>
            {row.enabled && (
              <div style={{ marginTop: 12, marginLeft: 32, fontSize: 13.5 }}>
                <label style={{ display: 'block', marginBottom: 6, cursor: 'pointer' }}>
                  <input type="radio" name={`mode-${ev.id}`} checked={row.mode !== 'draft'} onChange={() => save(ev.id, { mode: 'send' })} /> Send automatically
                </label>
                <label style={{ display: 'block', cursor: mail === 'gmail' ? 'default' : 'pointer', opacity: mail === 'gmail' ? 0.55 : 1 }}>
                  <input type="radio" name={`mode-${ev.id}`} disabled={mail === 'gmail'} checked={row.mode === 'draft'} onChange={() => save(ev.id, { mode: 'draft' })} /> Save as a draft for me to check first
                </label>
                {mail === 'gmail' && <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>Drafts are not available with Gmail yet. This email will be sent automatically.</div>}
              </div>
            )}
            <button onClick={() => setShowExample(showExample === ev.id ? '' : ev.id)} style={{ background: 'none', border: 0, color: '#2563eb', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', marginTop: 10, marginLeft: 32, padding: 0 }}>
              {showExample === ev.id ? 'Hide example' : 'See an example'}
            </button>
            {showExample === ev.id && <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, background: 'var(--bg3, #f3f4f6)', borderRadius: 8, padding: 12, margin: '8px 0 0 32px' }}>{ev.example}</pre>}
          </div>
        );
      })}
    </div>
  );
}
