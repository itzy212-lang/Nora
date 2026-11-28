// src/components/layout/WalletCard.jsx
//
// The dashboard "Wallet" card: balance for extras such as posted letters. Tap it to ask for a top-up. No payment
// provider yet, so asking records the request (api/wallet-topup-request.js) and it shows on the Admin page.
import { useState } from 'react';
import sb from '../../supabaseClient';
import useMyPlan from '../../utils/useMyPlan';

const AMOUNTS = [1000, 2500, 5000, 10000];
const gbp = p => `£${((p || 0) / 100).toFixed(2)}`;

export default function WalletCard({ cardStyle, isMobile }) {
  const plan = useMyPlan();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(0);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState('');
  if (!plan) return null;
  const balance = plan.wallet_pence ?? 0;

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
    <>
      <div onClick={() => { setOpen(true); setSent(0); setError(''); }} role="button" tabIndex={0}
        style={{ ...cardStyle, padding: isMobile ? '16px' : '18px 20px', minWidth: 0, cursor: 'pointer' }}>
        <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: 8 }}>Wallet</div>
        <div style={{ fontSize: isMobile ? 22 : 26, fontWeight: 700, color: 'var(--text)', letterSpacing: '-0.5px', lineHeight: 1.1 }}>{gbp(balance)}</div>
      </div>
      {open && (
        <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 16, padding: 22, width: '100%', maxWidth: 360 }}>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>Wallet</div>
            <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 6 }}>{gbp(balance)}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text3)', marginBottom: 14 }}>Used for extras, such as posting tracked letters. Each letter is taken from it, VAT included.</div>
            {sent ? (
              <div style={{ fontSize: 13, color: 'var(--green)' }}>Thanks, your request to add {gbp(sent)} has been sent. We will be in touch.</div>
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
            {error && <div style={{ fontSize: 12.5, color: 'var(--red)', marginTop: 8 }}>{error}</div>}
            <button className="btn btn-ghost btn-sm" style={{ marginTop: 14 }} onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}
