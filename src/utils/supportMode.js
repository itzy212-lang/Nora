// src/utils/supportMode.js
//
// A "support session": Nora staff, with the customer's consent, open the customer's real Nora in a separate browser tab.
// Everything a support tab stores stays in that tab (sessionStorage) and is gone when the tab closes, so it never mixes
// with the staff member's own Nora login or caches, and no customer data is left on the staff computer.
//
// This file must be imported before anything else that reads storage (see src/main.jsx).
const FLAG = 'nora_support_mode';

function readHashToken() {
  if (typeof window === 'undefined') return null; // imported outside a browser (unit tests, server): no support session
  const m = String(window.location.hash || '').match(/[#&]support=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

export const supportToken = readHashToken();
let flagged = false;
try { if (supportToken) sessionStorage.setItem(FLAG, '1'); flagged = sessionStorage.getItem(FLAG) === '1'; } catch { flagged = !!supportToken; }
export const isSupportMode = flagged;

if (isSupportMode) {
  // Send every localStorage read/write in this tab to sessionStorage instead.
  try { Object.defineProperty(window, 'localStorage', { value: window.sessionStorage, configurable: true }); } catch { /* the Supabase client below also uses sessionStorage */ }
}

/** Signs this tab in as the customer using the one-time token from the staff area. Returns an error message or null. */
export async function startSupportSession(sb) {
  if (!supportToken) return null;
  try {
    const { error } = await sb.auth.verifyOtp({ token_hash: supportToken, type: 'magiclink' });
    history.replaceState(null, '', window.location.pathname + window.location.search);
    return error ? 'This support link has expired or was already used. Open the account again from the staff area.' : null;
  } catch { return 'Could not start the support session.'; }
}
