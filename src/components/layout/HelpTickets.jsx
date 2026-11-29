// src/components/layout/HelpTickets.jsx
//
// "Help" in the left-hand menu: ask Nora's team a question, and see the replies. Tickets are text only.
import { useCallback, useEffect, useState } from 'react';

const STATUS = { new: 'Sent', open: 'Being looked at', waiting: 'Reply from Nora', done: 'Done' };
const when = d => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const box = { background: '#fff', border: '1px solid var(--border, #e5e7eb)', borderRadius: 12, padding: 16 };
const field = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', border: '1px solid var(--border, #d1d5db)', borderRadius: 8, fontSize: 14, fontFamily: 'inherit' };

async function api(path, options) {
  const res = await fetch(path, options);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Something went wrong');
  return json;
}
const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export default function HelpTickets({ fromView = '' }) {
  const [tickets, setTickets] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [thread, setThread] = useState(null);
  const [creating, setCreating] = useState(false);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadList = useCallback(() => api('/api/tickets').then(r => setTickets(r.tickets)).catch(e => setError(e.message)), []);
  useEffect(() => { loadList(); }, [loadList]);
  useEffect(() => { if (openId) api(`/api/tickets?id=${openId}`).then(setThread).catch(e => setError(e.message)); else setThread(null); }, [openId]);

  const create = async () => {
    setBusy(true); setError('');
    try { const r = await api('/api/tickets', post({ subject, message, page: fromView })); setCreating(false); setSubject(''); setMessage(''); await loadList(); setOpenId(r.id); }
    catch (e) { setError(e.message); }
    setBusy(false);
  };
  const send = async () => {
    setBusy(true); setError('');
    try { await api('/api/tickets', post({ ticket_id: openId, message: reply })); setReply(''); setThread(await api(`/api/tickets?id=${openId}`)); loadList(); }
    catch (e) { setError(e.message); }
    setBusy(false);
  };

  return (
    <div style={{ padding: '24px 20px', maxWidth: 720, margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>Help</h2>
        {!creating && !openId && <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>New ticket</button>}
        {(creating || openId) && <button className="btn btn-ghost btn-sm" onClick={() => { setCreating(false); setOpenId(null); setError(''); }}>← All tickets</button>}
      </div>
      {error && <div style={{ color: 'var(--red, #dc2626)', fontSize: 13, marginBottom: 10 }}>{error}</div>}

      {creating && (
        <div style={box}>
          <div style={{ fontSize: 13, color: 'var(--text3, #6b7280)', marginBottom: 10 }}>Tell us what you need. Please don't include client names or addresses.</div>
          <input style={{ ...field, marginBottom: 10 }} placeholder="Subject" value={subject} onChange={e => setSubject(e.target.value)} maxLength={150} />
          <textarea style={{ ...field, minHeight: 140 }} placeholder="What happened, and what did you expect?" value={message} onChange={e => setMessage(e.target.value)} maxLength={5000} />
          <div style={{ marginTop: 12 }}><button className="btn btn-primary btn-sm" disabled={busy || !subject.trim() || !message.trim()} onClick={create}>{busy ? 'Sending…' : 'Send ticket'}</button></div>
        </div>
      )}

      {!creating && openId && thread && (
        <div>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>{thread.ticket.subject}</div>
          <div style={{ fontSize: 12, color: 'var(--text3, #6b7280)', marginBottom: 14 }}>{STATUS[thread.ticket.status]}</div>
          <div style={{ display: 'grid', gap: 10 }}>
            {thread.messages.map(m => (
              <div key={m.id} style={{ ...box, background: m.author === 'staff' ? '#eef6ff' : '#fff' }}>
                <div style={{ fontSize: 12, color: 'var(--text3, #6b7280)', marginBottom: 4 }}>{m.author === 'staff' ? 'Nora team' : 'You'} · {when(m.created_at)}</div>
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{m.body}</div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 14 }}>
            <textarea style={{ ...field, minHeight: 90 }} placeholder={thread.ticket.status === 'done' ? 'Write here to reopen this ticket' : 'Write a reply'} value={reply} onChange={e => setReply(e.target.value)} maxLength={5000} />
            <div style={{ marginTop: 10 }}><button className="btn btn-primary btn-sm" disabled={busy || !reply.trim()} onClick={send}>{busy ? 'Sending…' : 'Send reply'}</button></div>
          </div>
        </div>
      )}

      {!creating && !openId && (
        tickets === null ? <div style={{ color: 'var(--text3, #6b7280)' }}>Loading…</div>
        : tickets.length === 0 ? <div style={{ ...box, color: 'var(--text3, #6b7280)' }}>No tickets yet. Tap "New ticket" if you need help.</div>
        : <div style={{ display: 'grid', gap: 10 }}>
            {tickets.map(t => (
              <div key={t.id} onClick={() => setOpenId(t.id)} style={{ ...box, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ minWidth: 0 }}><div style={{ fontWeight: 600 }}>{t.subject}</div><div style={{ fontSize: 12, color: 'var(--text3, #6b7280)' }}>{when(t.last_message_at)}</div></div>
                <div style={{ fontSize: 12, color: t.status === 'waiting' ? 'var(--blue, #2563eb)' : 'var(--text3, #6b7280)', fontWeight: t.status === 'waiting' ? 600 : 400, whiteSpace: 'nowrap' }}>{STATUS[t.status]}</div>
              </div>
            ))}
          </div>
      )}
    </div>
  );
}
