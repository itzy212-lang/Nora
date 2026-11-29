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

const STATUS = {
  new: { name: 'New', colour: C.accent },
  open: { name: 'Open', colour: C.warn },
  waiting: { name: 'Waiting on customer', colour: C.dim },
  done: { name: 'Done', colour: C.good },
};
const ago = d => {
  const m = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60000));
  return m < 60 ? `${m || 1}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

function Pill({ status }) {
  const s = STATUS[status] || STATUS.new;
  return <span style={{ color: s.colour, border: `1px solid ${s.colour}`, borderRadius: 999, padding: '2px 10px', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>{s.name}</span>;
}

function Home({ onOpenCompany, onOpenTicket }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [filter, setFilter] = useState('active');
  const [dash, setDash] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { staffCall('dashboard', { query: { status: filter } }).then(setDash).catch(e => setError(e.message)); }, [filter]);
  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return undefined; }
    const t = setTimeout(() => { staffCall('search', { query: { q } }).then(r => { setResults(r.results); setError(''); }).catch(e => setError(e.message)); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const counts = dash?.counts || {};
  return (
    <div style={{ paddingTop: 12 }}>
      <input style={{ ...input, fontSize: 17, padding: '15px 18px' }} placeholder="Find a company: name or email" value={q} onChange={e => setQ(e.target.value)} />
      {error && <p style={{ color: C.bad }}>{error}</p>}
      {results ? (
        <div style={{ marginTop: 16, display: 'grid', gap: 10 }}>
          {results.length === 0 && <div style={{ color: C.dim, textAlign: 'center', padding: 20 }}>Nothing found.</div>}
          {results.map(r => (
            <div key={r.user_id} onClick={() => onOpenCompany(r.user_id)} style={{ ...card, padding: '16px 20px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{r.company || 'No company name'}</div>
                <div style={{ color: C.dim, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.email}</div>
              </div>
              <div style={{ color: C.accent, fontSize: 13, whiteSpace: 'nowrap' }}>{r.plan} →</div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, margin: '24px 0' }}>
            {['new', 'open', 'waiting', 'done'].map(k => (
              <div key={k} onClick={() => setFilter(filter === k ? 'active' : k)} style={{ ...card, padding: 18, cursor: 'pointer', borderColor: filter === k ? STATUS[k].colour : C.line }}>
                <div style={label}>{STATUS[k].name}</div>
                <div style={{ fontSize: 34, fontWeight: 700, color: STATUS[k].colour }}>{counts[k] ?? '–'}</div>
              </div>
            ))}
          </div>
          <div style={{ ...label, marginBottom: 12 }}>{filter === 'active' ? 'Tickets needing attention' : `${STATUS[filter].name} tickets`}</div>
          <div style={{ display: 'grid', gap: 8 }}>
            {dash && dash.tickets.length === 0 && <div style={{ ...card, color: C.dim, textAlign: 'center' }}>No tickets here.</div>}
            {(dash?.tickets || []).map(t => (
              <div key={t.id} onClick={() => onOpenTicket(t.id)} style={{ ...card, padding: '14px 18px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.subject}</div>
                  <div style={{ color: C.dim, fontSize: 13 }}>{t.company || t.user_email || 'Unknown'} · {ago(t.last_message_at)}{t.last_from === 'customer' && t.status !== 'new' ? ' · customer replied' : ''}</div>
                </div>
                <Pill status={t.status} />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Ticket({ id, onBack, onOpenCompany }) {
  const [d, setD] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => staffCall('ticket', { query: { id } }).then(setD).catch(e => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (error && !d) return <div style={{ paddingTop: 30 }}><p style={{ color: C.bad }}>{error}</p><button style={btn('ghost')} onClick={onBack}>Back</button></div>;
  if (!d) return <p style={{ color: C.dim, paddingTop: 30 }}>Loading…</p>;
  const send = async note => {
    setBusy(true); setError('');
    try { await staffCall('ticket_reply', { method: 'POST', body: { id, body: text, note } }); setText(''); await load(); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const setStatus = async status => { try { await staffCall('ticket_status', { method: 'POST', body: { id, status } }); await load(); } catch (e) { setError(e.message); } };
  const t = d.ticket;
  return (
    <div style={{ paddingTop: 16 }}>
      <button style={{ ...btn('ghost'), marginBottom: 16 }} onClick={onBack}>← Back</button>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, marginBottom: 6 }}>
        <h1 style={{ margin: 0, fontSize: 24 }}>{t.subject}</h1><Pill status={t.status} />
      </div>
      <div style={{ color: C.dim, marginBottom: 18, fontSize: 14 }}>
        <span style={{ color: C.accent, cursor: 'pointer' }} onClick={() => onOpenCompany(t.user_id)}>{t.company || t.user_email || 'Open company'}</span>
        {t.plan_label ? ` · ${t.plan_label}` : ''}{t.page ? ` · from the ${t.page} page` : ''} · opened {ago(t.created_at)}
      </div>
      <div style={{ display: 'grid', gap: 10, marginBottom: 18 }}>
        {d.messages.map(m => (
          <div key={m.id} style={{ ...card, padding: '14px 18px', background: m.author === 'note' ? '#2a2410' : m.author === 'staff' ? '#0f2036' : C.panel, borderColor: m.author === 'note' ? '#5a4a12' : C.line }}>
            <div style={{ fontSize: 12, color: C.dim, marginBottom: 6 }}>{m.author === 'staff' ? 'Nora team' : m.author === 'note' ? 'Private note (customer cannot see)' : 'Customer'} · {new Date(m.created_at).toLocaleString('en-GB')}</div>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 15, lineHeight: 1.5 }}>{m.body}</div>
          </div>
        ))}
      </div>
      <textarea style={{ ...input, minHeight: 110, fontFamily: 'inherit' }} placeholder="Write a reply to the customer, or a private note" value={text} onChange={e => setText(e.target.value)} />
      {error && <p style={{ color: C.bad }}>{error}</p>}
      <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
        <button style={btn('primary', busy || !text.trim())} disabled={busy || !text.trim()} onClick={() => send(false)}>Reply to customer</button>
        <button style={btn('ghost', busy || !text.trim())} disabled={busy || !text.trim()} onClick={() => send(true)}>Save private note</button>
        <span style={{ flex: 1 }} />
        {t.status !== 'open' && <button style={btn('ghost')} onClick={() => setStatus('open')}>Mark open</button>}
        {t.status !== 'done' ? <button style={btn('ghost')} onClick={() => setStatus('done')}>Mark done</button> : <button style={btn('ghost')} onClick={() => setStatus('open')}>Reopen</button>}
      </div>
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

function AccessPanel({ userId }) {
  const [acc, setAcc] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const loadStatus = useCallback(() => staffCall('access_status', { query: { user_id: userId } }).then(setAcc).catch(e => setError(e.message)), [userId]);
  useEffect(() => { loadStatus(); const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, [loadStatus]);
  const state = acc?.state === 'granted' && Date.parse(acc.access_expires_at) < now ? 'expired' : acc?.state === 'pending' && Date.parse(acc.code_expires_at) < now ? 'expired' : acc?.state;

  // The code is the only step: once it is right, this tab goes straight into the customer's real Nora.
  // The new tab is opened inside the click (so pop-up blockers allow it) and pointed at the customer's account once ready.
  const goIn = async tab => {
    try { const r = await staffCall('support_session', { method: 'POST', body: { user_id: userId } }); if (tab) tab.location.href = r.url; else window.location.href = r.url; }
    catch (e) { if (tab) tab.close(); throw e; }
  };
  const request = async () => { setBusy(true); setError(''); try { setAcc(await staffCall('access_request', { method: 'POST', body: { user_id: userId } })); } catch (e) { setError(e.message); } setBusy(false); };
  const enter = async () => {
    const tab = window.open('', '_blank');
    setBusy(true); setError('');
    try { await staffCall('access_verify', { method: 'POST', body: { user_id: userId, code } }); await goIn(tab); setCode(''); await loadStatus(); }
    catch (e) { if (tab) tab.close(); setError(e.message); }
    setBusy(false);
  };
  const again = async () => { const tab = window.open('', '_blank'); setBusy(true); setError(''); try { await goIn(tab); } catch (e) { setError(e.message); loadStatus(); } setBusy(false); };

  return (
    <Section title="Customer account">
      {(!state || state === 'none' || state === 'ended' || state === 'expired' || state === 'declined') && (
        <div>
          <div style={{ color: C.dim, fontSize: 14, marginBottom: 12 }}>
            {state === 'ended' ? 'Access was ended. ' : state === 'expired' ? 'Access has expired. ' : state === 'declined' ? 'The customer declined. ' : ''}To go into this account, request access. The customer sees a 6-digit code in their Nora and reads it to you.
          </div>
          <button style={btn('primary', busy)} disabled={busy} onClick={request}>Request access</button>
        </div>
      )}
      {state === 'pending' && (
        <div>
          <div style={{ color: C.dim, fontSize: 14, marginBottom: 12 }}>Ask the customer to open Nora and read you the 6-digit code on their screen. Type it here and their account opens in a new tab.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input autoFocus style={{ ...input, width: 160, letterSpacing: '0.2em', textAlign: 'center' }} inputMode="numeric" maxLength={6} placeholder="000000" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={e => e.key === 'Enter' && code.length === 6 && enter()} />
            <button style={btn('primary', busy || code.length !== 6)} disabled={busy || code.length !== 6} onClick={enter}>{busy ? 'Opening…' : 'Go in'}</button>
          </div>
        </div>
      )}
      {state === 'granted' && (
        <div>
          <div style={{ color: C.good, fontSize: 14, marginBottom: 12 }}>Access is open until {new Date(acc.access_expires_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.</div>
          <button style={btn('primary', busy)} disabled={busy} onClick={again}>{busy ? 'Opening…' : 'Go into their account'}</button>
        </div>
      )}
      {error && <p style={{ color: C.bad, fontSize: 14, marginBottom: 0 }}>{error}</p>}
    </Section>
  );
}

function BillingPanel({ userId }) {
  const [b, setB] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(1);
  const [allInv, setAllInv] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [startDate, setStartDate] = useState('');
  const reload = () => staffCall('billing', { query: { user_id: userId } }).then(setB).catch(e => setError(e.message));
  const doIt = async (key, op, body, ok) => {
    setBusy(key); setNote('');
    try { await staffCall(op, { method: 'POST', body }); setNote(ok || ''); await reload(); } catch (e) { setNote(e.message); }
    setBusy('');
  };
  useEffect(() => { reload(); }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p style={{ color: C.bad }}>{error}</p>;
  if (!b) return <p style={{ color: C.dim }}>Loading…</p>;
  const sub = b.subscription;
  const monthName = m => new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const row = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', fontSize: 14 };
  const sub2 = { ...label, marginTop: 22, marginBottom: 6 };
  return (
    <>
     <Section title="Subscription" right={<span style={{ fontWeight: 700 }}>Wallet {gbp(b.wallet.balance_pence)}</span>}>
      <div style={row}><span>{sub.plan}</span><span>{sub.monthly_net_pence ? `${gbp(sub.monthly_net_pence)} + VAT a month` : 'Nothing to pay'}</span></div>
      {sub.not_charged_now && <div style={{ color: C.dim, fontSize: 13 }}>Not being charged at the moment{sub.note ? ` (${sub.note})` : ''}.</div>}
      <div style={sub2}>Invoices</div>
      {sub.invoices.length === 0 ? <div style={{ color: C.dim, fontSize: 14 }}>No invoices yet.</div> : (allInv ? sub.invoices : sub.invoices.slice(0, 3)).map(i => (
        <div key={i.id} style={{ ...row, borderTop: `1px solid ${C.line}`, alignItems: 'center', flexWrap: 'wrap' }}>
          <span><b>{i.number || 'Invoice'}</b> <span style={{ color: C.dim }}>· {fmtDate(i.issued_at)} · {gbp(i.gross_pence)}</span></span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <b style={{ color: i.status === 'paid' ? C.good : i.status === 'void' ? C.dim : C.warn }}>{i.status === 'paid' ? 'Paid' : i.status === 'void' ? 'Cancelled' : 'Not paid'}</b>
            <a href={`/api/staff?op=invoice_download&id=${i.id}`} style={{ ...btn('ghost'), padding: '6px 12px', textDecoration: 'none' }}>Download</a>
            <button style={{ ...btn('ghost', !!busy), padding: '6px 12px' }} disabled={!!busy} onClick={() => doIt('mail' + i.id, 'invoice_email', { id: i.id }, 'Invoice emailed')}>{i.emailed_at ? 'Email again' : 'Email'}</button>
            {i.status !== 'void' && <button style={{ ...btn('ghost', !!busy), padding: '6px 12px' }} disabled={!!busy} onClick={() => doIt('mark' + i.id, 'invoice_mark', { id: i.id, status: i.status === 'paid' ? 'unpaid' : 'paid' })}>{i.status === 'paid' ? 'Mark not paid' : 'Mark paid'}</button>}
          </span>
        </div>
      ))}
      <div style={{ ...label, marginTop: 22 }}>Monthly invoicing</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', color: C.dim, fontSize: 14 }}>
        Subscription starts <input type="date" style={{ ...input, width: 170, padding: '8px 10px' }} value={startDate || (sub.subscribed_at ? sub.subscribed_at.slice(0, 10) : '')} onChange={e => setStartDate(e.target.value)} />
        <button style={btn('ghost', !!busy || !startDate)} disabled={!!busy || !startDate} onClick={() => doIt('start', 'subscription_start', { user_id: userId, date: startDate }, 'Start date saved')}>Save date</button>
        <button style={btn('primary', !!busy || !sub.subscribed_at)} disabled={!!busy || !sub.subscribed_at} onClick={() => doIt('gen', 'invoice_generate', { user_id: userId }, 'Invoices up to date')}>Create invoices due</button>
      </div>
      <div style={{ color: C.dim, fontSize: 12, marginTop: 6 }}>One invoice a month, on the same day of the month they subscribed, billed in advance. Pressing it twice never doubles up.</div>
      {note && <div style={{ color: C.accent, fontSize: 13, marginTop: 8 }}>{note}</div>}
      {sub.invoices.length > 3 && <button style={{ ...btn('ghost'), marginTop: 8 }} onClick={() => setAllInv(!allInv)}>{allInv ? 'Show fewer' : `Show all ${sub.invoices.length}`}</button>}
     </Section>
     <Section title="Month by month">
      {b.statements.length === 0 ? <div style={{ color: C.dim, fontSize: 14 }}>Nothing yet.</div> : b.statements.map((m, idx) => (
        <div key={m.month} style={{ borderTop: `1px solid ${C.line}`, padding: '8px 0' }}>
          <div onClick={() => setOpen(open === idx + 1 ? 0 : idx + 1)} style={{ ...row, cursor: 'pointer', fontWeight: 600 }}>
            <span>{monthName(m.month)}{m.current ? ' (so far)' : ''}</span><span>{open === idx + 1 ? '−' : '+'}</span>
          </div>
          {open === idx + 1 && (
            <div style={{ fontSize: 14 }}>
              <div style={row}><span style={{ color: C.dim }}>Starting balance</span><span>{gbp(m.opening_pence)}</span></div>
              {m.topups.map((t, i) => <div key={i} style={row}><span style={{ color: C.dim }}>Top-up · {fmtDate(t.at)}</span><span>+{gbp(t.amount_pence)}</span></div>)}
              {m.lines.length === 0 && <div style={{ color: C.dim, padding: '4px 0' }}>No usage this month.</div>}
              {m.lines.map((l, i) => <div key={i} style={row}><span>{l.description} · {fmtDate(l.at)}</span><span>-{gbp(l.net_pence)}</span></div>)}
              {m.lines.length > 0 && (<>
                <div style={{ ...row, borderTop: `1px solid ${C.line}` }}><span style={{ color: C.dim }}>Usage</span><span>{gbp(m.net_pence)}</span></div>
                <div style={row}><span style={{ color: C.dim }}>VAT</span><span>{gbp(m.vat_pence)}</span></div>
                <div style={row}><span>Total used</span><span>-{gbp(m.gross_pence)}</span></div>
              </>)}
              <div style={{ ...row, borderTop: `1px solid ${C.line}`, fontWeight: 700 }}><span>Wallet balance</span><span>{gbp(m.closing_pence)}</span></div>
            </div>
          )}
        </div>
      ))}
     </Section>
    </>
  );
}

function Company({ userId, onBack, onOpenTicket }) {
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [credit, setCredit] = useState('');
  const [trialDays, setTrialDays] = useState('14');
  const [lockReason, setLockReason] = useState('');
  const [tab, setTab] = useState('main');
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
      <button style={{ ...btn('ghost'), marginBottom: 18 }} onClick={onBack}>← Home</button>
      <div style={{ marginBottom: 22 }}>
        <h1 style={{ margin: 0, fontSize: 28 }}>{c.company || 'No company name'}</h1>
        <div style={{ color: C.dim, marginTop: 4 }}>{c.email} · joined {fmtDate(c.created_at)} · last signed in {fmtDate(c.last_sign_in_at)}</div>
      </div>
      {error && <p style={{ color: C.bad }}>{error}</p>}
      <div style={{ display: 'flex', gap: 6, borderBottom: `1px solid ${C.line}`, marginBottom: 22 }}>
        {[['main', 'Main'], ['billing', 'Billing']].map(([id, name]) => (
          <div key={id} onClick={() => setTab(id)} style={{ padding: '10px 18px', cursor: 'pointer', fontWeight: 600, color: tab === id ? C.text : C.dim, borderBottom: `2px solid ${tab === id ? C.accent : 'transparent'}`, marginBottom: -1 }}>{name}</div>
        ))}
      </div>
      {tab === 'billing' && <BillingPanel userId={userId} />}
      {tab === 'main' && <>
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

      <Section title="Tickets">
        {c.tickets.length === 0 ? <div style={{ color: C.dim, fontSize: 14 }}>No tickets from this company.</div> : c.tickets.map(t => (
          <div key={t.id} onClick={() => onOpenTicket(t.id)} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '8px 0', cursor: 'pointer', borderTop: `1px solid ${C.line}` }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.subject}</span><Pill status={t.status} />
          </div>
        ))}
      </Section>
      <AccessPanel userId={userId} />

      {c.recent_staff_activity.length > 0 && (
        <Section title="Recent staff activity">
          {c.recent_staff_activity.map((a, i) => <div key={i} style={{ color: C.dim, fontSize: 13, padding: '3px 0' }}>{new Date(a.at).toLocaleString('en-GB')} · {a.action.replace('action:', '').replace(/_/g, ' ')}</div>)}
        </Section>
      )}
      </>}
    </div>
  );
}

export default function StaffApp() {
  const setupToken = (window.location.hash.match(/setup=([^&]+)/) || [])[1];
  const [staff, setStaff] = useState(undefined); // undefined = checking
  const [view, setView] = useState({ type: 'home' });
  useEffect(() => { if (setupToken) return; staffCall('me').then(r => setStaff(r.staff)).catch(() => setStaff(null)); }, [setupToken]);
  if (setupToken) return <Setup token={decodeURIComponent(setupToken)} />;
  if (staff === undefined) return <Shell><p style={{ color: C.dim }}>Loading…</p></Shell>;
  if (!staff) return <Login onDone={setStaff} />;
  const signOut = async () => { try { await staffCall('logout', { method: 'POST', body: {} }); } catch { /* ignore */ } setStaff(null); setView({ type: 'home' }); };
  return (
    <Shell staff={staff} onSignOut={signOut} onHome={() => setView({ type: 'home' })}>
      {view.type === 'company' ? <Company userId={view.id} onBack={() => setView({ type: 'home' })} onOpenTicket={id => setView({ type: 'ticket', id, from: view })} />
        : view.type === 'ticket' ? <Ticket id={view.id} onBack={() => setView(view.from || { type: 'home' })} onOpenCompany={id => setView({ type: 'company', id })} />
        : <Home onOpenCompany={id => setView({ type: 'company', id })} onOpenTicket={id => setView({ type: 'ticket', id })} />}
    </Shell>
  );
}
