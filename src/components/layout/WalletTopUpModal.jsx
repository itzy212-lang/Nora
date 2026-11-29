// src/components/layout/WalletTopUpModal.jsx
//
// The "Add to wallet" pop-up, shared by the dashboard Wallet card and the Post-a-letter button. No payment provider
// yet, so choosing an amount records the request (api/wallet-topup-request.js) and it shows on the Admin page.
import { useState } from 'react';
import sb from '../../supabaseClient';

const AMOUNTS = [1000, 2500, 5000, 10000];
export const gbp = p => `£${((p || 0) / 100).toFixed(2)}`;

export default function WalletTopUpModal({ balance = 0, message = '', onClose }) {
  const [busy, setBusy] = useState(0);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState('');

  const ask = async amount => {
    setBusy(amount); setError('');
    try {
      const { data: { session } } = await sb.auth.getSession();
      const res = await fetch('/api/wallet-topup-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ amount_pence: amount }),
      });
      if (!res.ok) throw new Error('Could not send your request');
      setSent(amount);
    } catch (e) { setError(e.message); }
    setBusy(0);
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: '#fff', color: '#1a1d29', borderRadius: 16, padding: 22, width: '100%', maxWidth: 360 }}>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>Wallet</div>
        <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 6 }}>{gbp(balance)}</div>
        <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 14 }}>{message || 'Used for extras, such as posting tracked letters. Each letter is taken from it, VAT included.'}</div>
        {sent ? (
          <div style={{ fontSize: 13, color: '#16a34a' }}>Thanks, your request to add {gbp(sent)} has been sent. We will be in touch.</div>
        ) : (
          <>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Add to wallet</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {AMOUNTS.map(a => (
                <button key={a} className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => ask(a)}>{busy === a ? 'Sending…' : `Add ${gbp(a).replace('.00', '')}`}</button>
              ))}
            </div>
          </>
        )}
        {error && <div style={{ fontSize: 12.5, color: '#dc2626', marginTop: 8 }}>{error}</div>}
        <button className="btn btn-ghost btn-sm" style={{ marginTop: 14 }} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
