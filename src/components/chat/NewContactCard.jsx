/**
 * NewContactCard — the confirm card under a chat reply that proposes a contact from an email.
 * Nothing is saved until "Add to contacts" is pressed. The details can be corrected first. Saving writes the same
 * contacts record the Contacts screen does, and updates the person if they are already in the list.
 */

import { useState } from 'react';
import sb from '../../supabaseClient';
import { saveContact } from '../../utils/saveContact';
import { resetContactsCache } from '../../hooks/useEly';

const labelStyle = { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.55px' };
const inputStyle = { border: '1px solid var(--border)', borderRadius: 8, padding: '7px 10px', fontSize: 13, color: 'var(--text)', background: 'var(--bg)', outline: 'none', boxSizing: 'border-box', width: '100%', fontFamily: 'inherit' };

export default function NewContactCard({ proposal }) {
  const [form, setForm] = useState({
    name: proposal?.name || '', credentials: proposal?.credentials || '', job_title: proposal?.job_title || '', firm: proposal?.firm || '',
    email: proposal?.email || '', phone: proposal?.phone || '', notes: proposal?.notes || '',
  });
  const [status, setStatus] = useState('idle'); // idle | saving | added | updated | cancelled | error
  const [error, setError] = useState('');

  if (!proposal || status === 'cancelled') return null;
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const card = { margin: '4px 16px 12px', padding: '12px 14px', background: 'var(--bg2)', borderRadius: 12, border: '1px solid var(--border)' };

  if (status === 'added' || status === 'updated') {
    return (
      <div style={card}>
        <div style={{ fontSize: 13.5, color: 'var(--green, #16a34a)', fontWeight: 600 }}>
          {status === 'added' ? '✅ Added to contacts' : '✅ Contact updated'}
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--text2)', marginTop: 4 }}>
          {form.name}{form.firm ? `, ${form.firm}` : ''}. You’ll find them under Contacts.
        </div>
      </div>
    );
  }

  const save = async () => {
    if (status === 'saving') return;
    setStatus('saving');
    setError('');
    try {
      const { data: { user } } = await sb.auth.getUser();
      const result = await saveContact(sb, user?.id, form);
      resetContactsCache();
      setStatus(result.action);
    } catch (e) {
      setError(e?.message || 'Could not save the contact.');
      setStatus('error');
    }
  };

  const field = (text, key, extra = {}) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 200px', minWidth: 0 }}>
      <span style={labelStyle}>{text}</span>
      <input style={inputStyle} value={form[key]} onChange={set(key)} {...extra} />
    </label>
  );

  return (
    <div style={card}>
      <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text)', marginBottom: 8 }}>Add to contacts</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {field('Full name', 'name')}
        {field('Credentials', 'credentials')}
        {field('Company', 'firm')}
        {field('Role', 'job_title')}
        {field('Telephone', 'phone')}
        {field('Email', 'email')}
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 10 }}>
        <span style={labelStyle}>Other details</span>
        <textarea style={{ ...inputStyle, resize: 'vertical' }} rows={2} value={form.notes} onChange={set('notes')} />
      </label>
      {!form.name.trim() && <div style={{ fontSize: 12, color: 'var(--red, #dc2626)', marginTop: 6 }}>A contact needs a name.</div>}
      {status === 'error' && <div style={{ fontSize: 12, color: 'var(--red, #dc2626)', marginTop: 6 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button type="button" onClick={save} disabled={status === 'saving' || !form.name.trim()}
          style={{ background: 'var(--blue)', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: (status === 'saving' || !form.name.trim()) ? 0.55 : 1 }}>
          {status === 'saving' ? 'Saving…' : 'Add to contacts'}
        </button>
        <button type="button" onClick={() => setStatus('cancelled')}
          style={{ background: 'var(--bg3)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 14px', fontSize: 13, cursor: 'pointer' }}>
          Not now
        </button>
      </div>
    </div>
  );
}
