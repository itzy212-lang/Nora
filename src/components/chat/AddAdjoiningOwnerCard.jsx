/**
 * AddAdjoiningOwnerCard — the confirm card under a Project Chat reply that proposes a new adjoining
 * owner from an email. Nothing is added until "Add adjoining owner" is pressed. Saving goes through
 * the same function as the Add adjoining owner form on the project (ProjectDetail handleSaveAO), so the
 * record, the adjoining_owners table row and the storage subfolder (OneDrive or Google Drive, whichever
 * the user has) are identical to adding the owner by hand.
 */

import { useState } from 'react';

const label = { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.55px' };

export default function AddAdjoiningOwnerCard({ proposal, onAdd }) {
  const [status, setStatus] = useState('idle'); // idle | adding | done | cancelled | error
  const [error, setError] = useState('');

  const owners = proposal?.owners || [];
  const premise = proposal?.premise || '';
  const service = proposal?.service_address || '';
  const problems = [];
  if (!premise) problems.push('the adjoining owner’s property address');
  if (!owners.length) problems.push('the owner’s name');

  const add = async () => {
    if (status === 'adding' || status === 'done' || typeof onAdd !== 'function') return;
    setStatus('adding');
    setError('');
    try {
      // One address given: it is used for both the property and the service address.
      const ok = await onAdd({
        premise,
        service: service || premise,
        ao1: { name: owners[0]?.name || '', email: owners[0]?.email || '', phone: owners[0]?.phone || '' },
        ao2: { name: owners[1]?.name || '', email: owners[1]?.email || '', phone: owners[1]?.phone || '' },
        surv: { name: '', firm: '', email: '', phone: '' },
        third: { name: '', firm: '', email: '', phone: '' },
        socDate: '',
      });
      if (ok === false) throw new Error('The adjoining owner could not be saved.');
      setStatus('done');
    } catch (e) {
      setError(e?.message || 'Could not add the adjoining owner.');
      setStatus('error');
    }
  };

  const card = { margin: '4px 16px 12px', padding: '12px 14px', background: 'var(--bg2)', borderRadius: 12, border: '1px solid var(--border)' };

  if (!proposal || status === 'cancelled') return null;

  if (status === 'done') {
    return (
      <div style={card}>
        <div style={{ fontSize: 13.5, color: 'var(--green, #16a34a)', fontWeight: 600 }}>✅ Adjoining owner added</div>
        <div style={{ fontSize: 12.5, color: 'var(--text2)', marginTop: 4 }}>
          {owners.map(o => o.name).join(' & ')} — {premise}. You’ll find it under Adjoining owners on the project.
        </div>
      </div>
    );
  }

  return (
    <div style={card}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 8 }}>New adjoining owner — please check before I add it</div>

      <div style={label}>Adjoining owner{owners.length > 1 ? 's' : ''}</div>
      <div style={{ marginBottom: 6 }}>
        {owners.length === 0 && <div style={{ fontSize: 13.5 }}><em style={{ color: 'var(--text3)' }}>not found</em></div>}
        {owners.map((o, i) => (
          <div key={i} style={{ fontSize: 13.5 }}>
            <strong>{o.name}</strong>
            <div style={{ color: 'var(--text3)', fontSize: 12.5 }}>
              {o.email || <em>no email address found</em>}{o.phone ? ` · ${o.phone}` : ''}
            </div>
          </div>
        ))}
      </div>

      <div style={label}>Property</div>
      <div style={{ fontSize: 13.5, marginBottom: 6 }}>{premise || <em style={{ color: 'var(--text3)' }}>not found</em>}</div>

      <div style={label}>Service / registered address</div>
      <div style={{ fontSize: 13.5, marginBottom: 6 }}>
        {service || (premise ? <span style={{ color: 'var(--text3)' }}>Same as the property</span> : <em style={{ color: 'var(--text3)' }}>not found</em>)}
      </div>

      {problems.length > 0 && (
        <div style={{ fontSize: 12.5, color: '#b45309', margin: '6px 0' }}>
          Still needed: {problems.join('; ')}. Tell me in the chat and I’ll update the details.
        </div>
      )}
      {status === 'error' && <div role="alert" style={{ fontSize: 12.5, color: 'var(--red, #b91c1c)', margin: '6px 0' }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button
          type="button"
          onClick={add}
          disabled={problems.length > 0 || status === 'adding'}
          style={{ fontSize: 12.5, padding: '6px 14px', borderRadius: 99, border: 'none', background: problems.length ? 'var(--border)' : 'var(--blue, #3b82f6)', color: '#fff', fontWeight: 600, cursor: problems.length ? 'default' : 'pointer' }}
        >
          {status === 'adding' ? 'Adding…' : 'Add adjoining owner'}
        </button>
        <button
          type="button"
          onClick={() => setStatus('cancelled')}
          disabled={status === 'adding'}
          style={{ fontSize: 12.5, padding: '6px 14px', borderRadius: 99, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text3)', cursor: 'pointer' }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
