// src/staff/StaffApp.jsx
//
// The Nora staff area. Deliberately nothing like the Nora app: dark, desktop-first, one task per screen.
// Sign in -> search for a company -> its control panel. No client names, emails, projects or documents appear here.
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { staffCall } from './staffApi';

const C = { bg: '#0b1020', panel: '#121a30', line: '#1f2a48', text: '#e6ebf5', dim: '#8d9ab8', accent: '#38bdf8', good: '#34d399', warn: '#fbbf24', bad: '#f87171' };
const card = { background: C.panel, border: `1px solid ${C.line}`, borderRadius: 14, padding: 22 };
const input = { width: '100%', boxSizing: 'border-box', background: '#0b1226', border: `1px solid ${C.line}`, borderRadius: 10, color: C.text, padding: '12px 14px', fontSize: 15, outline: 'none' };
const btn = (kind = 'primary', off = false) => ({
  background: kind === 'primary' ? C.accent : kind === 'danger' ? 'transparent' : 'transparent',
  color: kind === 'primary' ? '#06202e' : kind === 'danger' ? C.bad : C.text,
  border: kind === 'primary' ? 0 : `1px solid ${kind === 'danger' ? C.bad : C.line}`,
  borderRadius: 10, padding: '10px 16px', fontSize: 14, fontWeight: 600, cursor: off ? 'default' : 'pointer', opacity: off ? 0.5 : 1,
});
const label = { fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.dim, marginBottom: 8 };
const gbp = p => `${p < 0 ? '-' : ''}£${(Math.abs(p || 0) / 100).toFixed(2)}`;
const fmtDate = d => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never');
const ADDONS = [{ id: 'soc', name: 'Schedule of Condition' }, { id: 'assistant', name: 'Nora Assistant' }];

function Shell({ staff, onSignOut, onHome, children }) {
  return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px', borderBottom: `1px solid ${C.line}` }}>
        <div onClick={onHome} style={{ cursor: onHome ? 'pointer' : 'default', fontWeight: 700, letterSpacing: '0.02em' }}><span style={{ color: C.accent }}>●</span>&nbsp; Nora Staff</div>
        {staff && <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 13, color: C.dim }}>{staff.email}<button style={btn('ghost')} onClick={onSignOut}>Sign out</button></div>}
      </div>
      <div style={{ maxWidth: 860, margin: '0 auto', padding: '40px 20px 80px' }}>{children}</div>
    </div>
  );
}

function Setup({ token }) {
  const [info, setInfo] = useState(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => { staffCall('setup_info', { query: { token } }).then(setInfo).catch(e => setError(e.message)); }, [token]);
  useEffect(() => { if (info?.uri) QRCode.toDataURL(info.uri, { margin: 1, width: 220 }).then(setQr).catch(() => {}); }, [info]);
  const confirm = async () => { setError(''); try { await staffCall('setup_confirm', { method: 'POST', body: { token, code } }); setDone(true); } catch (e) { setError(e.message); } };
  return (
    <Shell>
      <div style={{ ...card, maxWidth: 460, margin: '40px auto' }}>
        <h2 style={{ margin: '0 0 6px' }}>Set up your sign-in</h2>
        {done ? (
          <>
            <p style={{ color: C.good }}>All set. From now on you sign in with your email and the 6-digit code from your authenticator app.</p>
            <a href="/" style={{ ...btn(), textDecoration: 'none', display: 'inline-block' }}>Go to sign in</a>
          </>
        ) : info ? (
          <>
            <p style={{ color: C.dim, fontSize: 14, lineHeight: 1.5 }}>Open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) and scan this code for <strong style={{ color: C.text }}>{info.email}</strong>.</p>
            {qr && <img src={qr} alt="QR code" style={{ background: '#fff', borderRadius: 10, display: 'block', margin: '14px auto' }} />}
            <div style={{ fontSize: 12, color: C.dim, textAlign: 'center', wordBreak: 'break-all', marginBottom: 14 }}>Can't scan? Type this key in: {info.secret}</div>
            <div style={label}>Then enter the 6-digit code it shows</div>
            <input style={input} inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={e => e.key === 'Enter' && code.length === 6 && confirm()} placeholder="000000" />
            <div style={{ marginTop: 14 }}><button style={btn('primary', code.length !== 6)} disabled={code.length !== 6} onClick={confirm}>Finish set-up</button></div>
          </>
        ) : !error && <p style={{ color: C.dim }}>Loading…</p>}
        {error && <p style={{ color: C.bad, fontSize: 14 }}>{error}</p>}
      </div>
    </Shell>
  );
}

function Login({ onDone }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setError('');
    try { const r = await staffCall('login', { method: 'POST', body: { email, code } }); onDone(r.staff); }
    catch (e) { setError(e.message); }
    setBusy(false);
  };
  const ready = email.includes('@') && code.length === 6;
  return (
    <Shell>
      <div style={{ ...card, maxWidth: 400, margin: '60px auto' }}>
        <h2 style={{ margin: '0 0 18px' }}>Sign in</h2>
        <div style={label}>Staff email</div>
        <input style={{ ...input, marginBottom: 16 }} type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} />
        <div style={label}>Authenticator code</div>
        <input style={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={e => e.key === 'Enter' && ready && go()} />
        {error && <p style={{ color: C.bad, fontSize: 14, marginBottom: 0 }}>{error}</p>}
        <div style={{ marginTop: 18 }}><button style={btn('primary', !ready || busy)} disabled={!ready || busy} onClick={go}>{busy ? 'Checking…' : 'Sign in'}</button></div>
      </div>
    </Shell>
  );
}

function Search({ onOpen }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return undefined; }
    const t = setTimeout(() => { staffCall('search', { query: { q } }).then(r => { setResults(r.results); setError(''); }).catch(e => setError(e.message)); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div style={{ paddingTop: 40 }}>
      <h1 style={{ fontSize: 30, margin: '0 0 8px', textAlign: 'center' }}>Find a company</h1>
      <p style={{ color: C.dim, textAlign: 'center', margin: '0 0 26px' }}>Search by company name or email address.</p>
      <input autoFocus style={{ ...input, fontSize: 18, padding: '16px 18px' }} placeholder="Company name or email" value={q} onChange={e => setQ(e.target.value)} />
      {error && <p style={{ color: C.bad }}>{error}</p>}
      {results && (
        <div style={{ marginTop: 18, display: 'grid', gap: 10 }}>
          {results.length === 0 && <div style={{ color: C.dim, textAlign: 'center', padding: 20 }}>Nothing found.</div>}
          {results.map(r => (
            <div key={r.user_id} onClick={() => onOpen(r.user_id)} style={{ ...card, padding: '16px 20px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{r.company || 'No company name'}</div>
                <div style={{ color: C.dim, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.email}</div>
              </div>
              <div style={{ color: C.accent, fontSize: 13, whiteSpace: 'nowrap' }}>{r.plan} →</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ title, children, right }) {
  return (
    <div style={{ ...card, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}><div style={label}>{title}</div>{right}</div>
      {children}
    </div>
  );
}

function Company({ userId, onBack }) {
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [credit, setCredit] = useState('');
  const [trialDays, setTrialDays] = useState('14');
  const [lockReason, setLockReason] = useState('');
  const load = useCallback(() => staffCall('company', { query: { user_id: userId } }).then(setC).catch(e => setError(e.message)), [userId]);
  useEffect(() => { load(); }, [load]);
  if (error) return <div style={{ paddingTop: 40 }}><p style={{ color: C.bad }}>{error}</p><button style={btn('ghost')} onClick={onBack}>Back</button></div>;
  if (!c) return <p style={{ color: C.dim, paddingTop: 40 }}>Loading…</p>;

  const run = async (key, body) => {
    setBusy(key); setError('');
    try { await staffCall('action', { method: 'POST', body: { user_id: userId, ...body } }); await load(); } catch (e) { setError(e.message); }
    setBusy('');
  };
  const toggleAddon = id => run('addons', { action: 'set_addons', addons: c.addons.includes(id) ? c.addons.filter(a => a !== id) : [...c.addons, id] });
  const locked = c.status === 'locked';

  return (
    <div style={{ paddingTop: 24 }}>
      <button style={{ ...btn('ghost'), marginBottom: 18 }} onClick={onBack}>← Search</button>
      <div style={{ marginBottom: 22 }}>
        <h1 style={{ margin: 0, fontSize: 28 }}>{c.company || 'No company name'}</h1>
        <div style={{ color: C.dim, marginTop: 4 }}>{c.email} · joined {fmtDate(c.created_at)} · last signed in {fmtDate(c.last_sign_in_at)}</div>
      </div>
      {error && <p style={{ color: C.bad }}>{error}</p>}

      <Section title="Plan" right={<span style={{ color: locked ? C.bad : C.good, fontSize: 13, fontWeight: 600 }}>{c.access.label}{c.access.note ? ` · ${c.access.note}` : ''}</span>}>
        <div style={{ display: 'grid', gap: 10 }}>
          {ADDONS.map(a => (
            <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15 }}>
              <input type="checkbox" checked={c.addons.includes(a.id)} disabled={!!busy} onChange={() => toggleAddon(a.id)} /> {a.name}
              {c.upgrade_requests.includes(a.id) && <span style={{ color: C.warn, fontSize: 12 }}>asked for this</span>}
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 18, flexWrap: 'wrap', color: C.dim, fontSize: 14 }}>
          Free trial of <input style={{ ...input, width: 70, padding: '8px 10px' }} value={trialDays} onChange={e => setTrialDays(e.target.value.replace(/\D/g, ''))} /> days
          <button style={btn('ghost', !!busy)} disabled={!!busy} onClick={() => run('trial', { action: 'set_trial', days: Number(trialDays) })}>Start trial</button>
        </div>
      </Section>

      <Section title="Wallet" right={c.wallet.asked_pence ? <span style={{ color: C.warn, fontSize: 13 }}>Asked to add {gbp(c.wallet.asked_pence)}</span> : null}>
        <div style={{ fontSize: 30, fontWeight: 700 }}>{gbp(c.wallet.balance_pence)}</div>
        <div style={{ color: C.dim, fontSize: 13, marginBottom: 14 }}>{gbp(c.wallet.added_pence)} added · {gbp(c.wallet.spent_pence)} spent on letters</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input style={{ ...input, width: 130 }} type="number" step="0.01" placeholder="Add £" value={credit} onChange={e => setCredit(e.target.value)} />
          <button style={btn('primary', !!busy || !(Math.abs(Number(credit)) > 0))} disabled={!!busy || !(Math.abs(Number(credit)) > 0)}
            onClick={async () => { await run('credit', { action: 'add_credit', amount_pence: Math.round(Number(credit) * 100), note: 'Added by staff' }); setCredit(''); }}>Add to wallet</button>
        </div>
        <div style={{ color: C.dim, fontSize: 12, marginTop: 8 }}>Use a minus to take money away.</div>
      </Section>

      <Section title="Usage">
        <div style={{ display: 'flex', gap: 40 }}>
          <div><div style={{ fontSize: 26, fontWeight: 700 }}>{c.counts.projects}</div><div style={{ color: C.dim, fontSize: 13 }}>projects</div></div>
          <div><div style={{ fontSize: 26, fontWeight: 700 }}>{c.counts.letters_posted}</div><div style={{ color: C.dim, fontSize: 13 }}>letters posted</div></div>
        </div>
      </Section>

      <Section title="Account">
        {locked ? (
          <div><div style={{ color: C.bad, marginBottom: 10 }}>Locked{c.locked_reason ? `: ${c.locked_reason}` : ''}</div>
            <button style={btn('primary', !!busy)} disabled={!!busy} onClick={() => run('unlock', { action: 'unlock' })}>Unlock account</button></div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input style={{ ...input, flex: 1, minWidth: 200 }} placeholder="Reason (optional)" value={lockReason} onChange={e => setLockReason(e.target.value)} />
            <button style={btn('danger', !!busy)} disabled={!!busy} onClick={() => window.confirm('Lock this account?') && run('lock', { action: 'lock', reason: lockReason })}>Lock account</button>
          </div>
        )}
      </Section>

      <Section title="Tickets"><div style={{ color: C.dim, fontSize: 14 }}>Coming next.</div></Section>
      <Section title="Customer data"><div style={{ color: C.dim, fontSize: 14 }}>Personal information is hidden. Viewing it will need an access code approved by the customer (coming next).</div></Section>

      {c.recent_staff_activity.length > 0 && (
        <Section title="Recent staff activity">
          {c.recent_staff_activity.map((a, i) => <div key={i} style={{ color: C.dim, fontSize: 13, padding: '3px 0' }}>{new Date(a.at).toLocaleString('en-GB')} · {a.action.replace('action:', '').replace(/_/g, ' ')}</div>)}
        </Section>
      )}
    </div>
  );
}

export default function StaffApp() {
  const setupToken = (window.location.hash.match(/setup=([^&]+)/) || [])[1];
  const [staff, setStaff] = useState(undefined); // undefined = checking
  const [open, setOpen] = useState(null);
  useEffect(() => { if (setupToken) return; staffCall('me').then(r => setStaff(r.staff)).catch(() => setStaff(null)); }, [setupToken]);
  if (setupToken) return <Setup token={decodeURIComponent(setupToken)} />;
  if (staff === undefined) return <Shell><p style={{ color: C.dim }}>Loading…</p></Shell>;
  if (!staff) return <Login onDone={setStaff} />;
  const signOut = async () => { try { await staffCall('logout', { method: 'POST', body: {} }); } catch { /* ignore */ } setStaff(null); setOpen(null); };
  return (
    <Shell staff={staff} onSignOut={signOut} onHome={() => setOpen(null)}>
      {open ? <Company userId={open} onBack={() => setOpen(null)} /> : <Search onOpen={setOpen} />}
    </Shell>
  );
}
