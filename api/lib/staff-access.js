// api/lib/staff-access.js
//
// Consent for staff to look inside a customer's account. Pure helpers plus the few queries both sides share.
import crypto from 'node:crypto';

export const CODE_MINUTES = 15;   // how long the 6-digit code can be used
export const ACCESS_MINUTES = 60; // how long access lasts once granted
export const MAX_ATTEMPTS = 5;

export const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
export const sameCode = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** The request's real state right now, folding in expiry. */
export function effectiveStatus(r, now = Date.now()) {
  if (!r) return null;
  if (r.status === 'pending' && Date.parse(r.code_expires_at) < now) return 'expired';
  if (r.status === 'granted' && Date.parse(r.access_expires_at) < now) return 'expired';
  return r.status;
}

/** The currently active grant for this staff member and customer, or null. */
export async function activeGrant(supabase, staffId, userId) {
  const { data } = await supabase.from('staff_access_requests').select('*').eq('staff_id', staffId).eq('user_id', userId)
    .eq('status', 'granted').gt('access_expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data || null;
}
