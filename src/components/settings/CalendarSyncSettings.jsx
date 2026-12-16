import { useCallback, useEffect, useState } from 'react';
import { startMicrosoftConnect } from '../../utils/connectMicrosoft';
import { startGoogleConnect } from '../../utils/connectGoogle';

// Settings > Integrations: two-way sync between Nora's calendar and the user's own Outlook or Google calendar.
// Which one is whichever they use for email. Same for every user.

const NAME = { outlook: 'Outlook', gmail: 'Google', homi: 'Homi' };
const LABEL = { outlook: 'Outlook / Microsoft 365', gmail: 'Google Calendar', homi: 'Homi (family calendar)' };

async function call(action, extra = {}) {
  const res = await fetch('/api/calendar-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...extra }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export default function CalendarSyncSettings() {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    try { setInfo(await call('status')); } catch (e) { setMessage(e.message); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  // Coming back from Homi's approval page: say how it went and tidy the address.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const outcome = q.get('homi');
    if (!outcome) return;
    q.delete('homi');
    const rest = q.toString();
    window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
    setMessage(outcome === 'linked' ? 'Homi is connected. Turn on calendar sync below.' : 'Homi was not connected.');
  }, []);

  const run = async (action, extra) => {
    setBusy(true); setMessage('');
    try {
      const data = await call(action, extra);
      setInfo(data);
      if (data.ok === false && !data.needsReconnect) setMessage(data.lastError || 'The sync did not complete.');
      if (data.counts) window.dispatchEvent(new CustomEvent('nora:calendar-synced'));
    } catch (e) { setMessage(e.message); } finally { setBusy(false); }
  };

  // Google is connected for the calendar only when mail is not already Google, so a mail/storage choice is never changed by this.
  const connectGoogleForCalendar = () => startGoogleConnect({ calendarOnly: info?.connections?.emailProvider !== 'gmail' });
  // Homi: sign in to Homi (any account, not necessarily the same email as here) and approve, then Homi sends them back.
  const connectHomi = async () => {
    setBusy(true); setMessage('');
    try {
      const data = await call('homiConnect', { returnTo: window.location.origin + window.location.pathname });
      window.location.assign(data.url);
    } catch (e) { setMessage(e.message); setBusy(false); }
  };
  const disconnectHomi = async () => {
    if (!window.confirm('Disconnect Homi? Nora stops syncing with it. Anything already copied across stays where it is.')) return;
    setBusy(true); setMessage('');
    try { await call('homiDisconnect'); await refresh(); } catch (e) { setMessage(e.message); } finally { setBusy(false); }
  };
  const reconnect = () => (info?.provider === 'gmail' ? connectGoogleForCalendar() : info?.provider === 'homi' ? connectHomi() : startMicrosoftConnect());
  const choose = p => run('setProvider', { provider: p });
  const connected = info?.provider ? info.connections?.[info.provider] : false;
  const provider = info?.provider ? NAME[info.provider] : '';
  const box = { marginBottom: 30, paddingBottom: 20, borderBottom: '1px solid var(--border)' };
  const btn = { cursor: 'pointer', borderRadius: 99 };

  if (!info) return <div style={box}><h3>Calendar sync</h3><p style={{ color: 'var(--text3)', fontSize: 13 }}>{message || 'Loading…'}</p></div>;

  return (
    <div style={box}>
      <h3>Calendar sync</h3>
      <p style={{ color: 'var(--text3)', fontSize: 13, marginBottom: 8 }}>Which calendar do you use? It does not have to be the same as your email.</p>
      <div style={{ display: 'flex', gap: 15, marginBottom: 12 }}>
        {['outlook', 'gmail', 'homi'].map(p => (
          <label key={p} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="radio" name="calendar_provider" checked={info.provider === p} disabled={busy} onChange={() => choose(p)} />
            <span>{LABEL[p]}</span>
          </label>
        ))}
      </div>
      {!info.provider ? null : !connected && info.provider === 'homi' && !info.connections?.homiAvailable ? (
        <p style={{ marginBottom: 12, fontSize: 13, color: 'var(--text3)' }}>The link to Homi has not been set up on this server yet.</p>
      ) : !connected && info.provider === 'homi' ? (
        <div style={{ marginBottom: 12, fontSize: 13 }}>
          Homi is not connected yet. You will sign in to Homi with your own Homi account and approve the link; it does not need the same email address as your Nora login.
          <div style={{ marginTop: 8 }}><button className="btn btn-sm btn-primary" style={btn} disabled={busy} onClick={connectHomi}>Connect Homi</button></div>
        </div>
      ) : !connected ? (
        <div style={{ marginBottom: 12, fontSize: 13 }}>
          {provider} is not connected yet. Connect it to use its calendar{info.provider === 'gmail' && info.connections?.emailProvider !== 'gmail' ? ' (your email stays as it is)' : ''}.
          <div style={{ marginTop: 8 }}><button className="btn btn-sm btn-primary" style={btn} onClick={reconnect}>Connect {provider}</button></div>
        </div>
      ) : (
        <>
          {info.provider === 'homi' ? (
            <p style={{ color: 'var(--text3)', fontSize: 13, marginBottom: 12 }}>
              Two-way sync with your Homi calendar. Nora's appointments (Schedules of Condition, site visits, meetings and calls)
              appear in Homi in full for you only; the rest of your family sees just that you are busy. Your Homi events appear in Nora's calendar as read-only
              busy blocks so you can see what clashes. Changes made in Nora come across; they are changed in Nora, not in Homi. Nothing in Nora is deleted by the sync.
            </p>
          ) : (
          <p style={{ color: 'var(--text3)', fontSize: 13, marginBottom: 12 }}>
            Two-way sync with your {provider} calendar. Nora's appointments (Schedules of Condition, site visits, meetings and calls) are written to a
            separate calendar called "Nora", and your other appointments appear in Nora's calendar as read-only busy blocks so you can see when you are free.
            Changes made in either place come across; if both change, the latest edit wins. Nothing in Nora is deleted by the sync. Tasks and deadlines are not synced.
          </p>
          )}

          {info.provider === 'homi' && (
            <p style={{ fontSize: 12, marginBottom: 12 }}><button className="btn btn-sm" style={btn} disabled={busy} onClick={disconnectHomi}>Disconnect Homi</button></p>
          )}

          {info.needsReconnect && (
            <div style={{ background: 'var(--amber-bg, #fff7e0)', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', marginBottom: 12, fontSize: 13 }}>
              {info.provider === 'homi' ? 'Homi needs connecting again. Connect once more, then press "Sync now".' : `Nora needs your permission to use your ${provider} calendar. Reconnect ${provider} once and approve calendar access, then press "Sync now".`}
              <div style={{ marginTop: 8 }}>
                <button className="btn btn-sm btn-primary" style={btn} onClick={reconnect}>Reconnect {provider}</button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {info.enabled ? (
              <>
                <span style={{ fontSize: 13, color: 'var(--text2)' }}>✅ Syncing with {provider}</span>
                <button className="btn btn-sm" style={btn} disabled={busy} onClick={() => run('sync', { force: true })}>{busy ? 'Syncing…' : 'Sync now'}</button>
                <button className="btn btn-sm" style={btn} disabled={busy} onClick={() => run('disable')}>Turn off</button>
              </>
            ) : (
              <button className="btn btn-sm btn-primary" style={btn} disabled={busy} onClick={() => run('enable')}>{busy ? 'Turning on…' : `Turn on ${provider} calendar sync`}</button>
            )}
          </div>

          {info.enabled && info.lastSyncAt && !info.needsReconnect && (
            <p style={{ fontSize: 12, color: 'var(--text3)', marginTop: 8 }}>Last synced {new Date(info.lastSyncAt).toLocaleString()}</p>
          )}
          {info.enabled && info.lastError && !info.needsReconnect && (
            <p style={{ fontSize: 12, color: 'var(--red, #b42318)', marginTop: 4 }}>Last attempt: {info.lastError}</p>
          )}
          {message && <p style={{ fontSize: 12, color: 'var(--red, #b42318)', marginTop: 8 }}>{message}</p>}
          {info.enabled === false && (
            <p style={{ fontSize: 12, color: 'var(--text3)', marginTop: 8 }}>{info.provider === 'homi' ? 'Turning it off leaves your Homi calendar exactly as it is.' : 'Turning it off leaves your calendar and the "Nora" calendar in it exactly as they are.'}</p>
          )}
        </>
      )}
    </div>
  );
}
