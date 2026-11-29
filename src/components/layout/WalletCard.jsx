// src/components/layout/WalletCard.jsx
//
// The dashboard "Wallet" card: balance for extras such as posted letters. Tap it to add to the wallet.
import { useState } from 'react';
import useMyPlan from '../../utils/useMyPlan';
import WalletTopUpModal, { gbp } from './WalletTopUpModal';

export default function WalletCard({ cardStyle, isMobile }) {
  const plan = useMyPlan();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div onClick={() => setOpen(true)} role="button" tabIndex={0}
        style={{ ...cardStyle, padding: isMobile ? '16px' : '18px 20px', minWidth: 0, cursor: 'pointer' }}>
        <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: 8 }}>Wallet</div>
        <div style={{ fontSize: isMobile ? 22 : 26, fontWeight: 700, color: 'var(--text)', letterSpacing: '-0.5px', lineHeight: 1.1 }}>{plan ? gbp(plan.wallet_pence ?? 0) : '£—'}</div>
      </div>
      {open && <WalletTopUpModal balance={plan?.wallet_pence ?? 0} onClose={() => setOpen(false)} />}
    </>
  );
}
