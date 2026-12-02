// api/lib/admin-actions.js
//
// The things an administrator can do to one company's plan and wallet. One implementation, used by the staff area
// (api/staff.js) and the older in-app Admin page (api/admin-users.js) so they can never disagree.
// Returns { status, body } and never throws for a bad request.
import { ADDONS } from './entitlements.js';
import { MAX_CREDIT_CHANGE_PENCE } from './extras.js';

const validAddons = a => Array.isArray(a) && a.every(x => ADDONS.includes(x));

export async function applyAdminAction(supabase, { actorId, userId, action, body: b = {} }) {
  const bad = error => ({ status: 400, body: { error } });
  const { data: existing } = await supabase.from('user_plans').select('user_id, status').eq('user_id', userId).maybeSingle();
  if (!existing) return { status: 404, body: { error: 'That user has no plan record' } };

  if (action === 'add_credit') {
    const amount = Math.round(Number(b.amount_pence));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > MAX_CREDIT_CHANGE_PENCE) return bad('Enter an amount up to £1,000');
    const { error } = await supabase.from('extras_credits').insert({ user_id: userId, amount_pence: amount, note: String(b.note || '').slice(0, 300) || null, added_by: actorId });
    if (error) return { status: 500, body: { error: error.message } };
    if (amount > 0) await supabase.from('wallet_topup_requests').update({ handled_at: new Date().toISOString() }).eq('user_id', userId).is('handled_at', null);
    return { status: 200, body: { ok: true } };
  }

  let patch;
  if (action === 'set_addons') {
    if (!validAddons(b.addons)) return bad('Unknown bolt-on');
    // A trial becomes a normal (active) plan; a locked account stays locked until it is unlocked.
    patch = { addons: [...new Set(b.addons)], ...(existing.status === 'trial' ? { status: 'active' } : {}) };
  } else if (action === 'set_complimentary') {
    if (b.addons === null) patch = { complimentary_addons: null, complimentary_until: null, complimentary_note: null };
    else {
      if (!validAddons(b.addons)) return bad('Unknown bolt-on');
      let until = null;
      if (b.until) {
        until = new Date(b.until);
        if (Number.isNaN(until.getTime()) || until.getTime() <= Date.now()) return bad('The end date must be in the future');
        until = until.toISOString();
      }
      patch = { complimentary_addons: [...new Set(b.addons)], complimentary_until: until, complimentary_note: String(b.note || '').slice(0, 300) || null };
    }
  } else if (action === 'set_trial') {
    const days = Math.round(Number(b.days));
    if (!(days >= 1 && days <= 365)) return bad('Trial length must be 1 to 365 days');
    patch = { status: 'trial', trial_ends_at: new Date(Date.now() + days * 864e5).toISOString(), locked_reason: null };
  } else if (action === 'lock') {
    if (userId === actorId) return bad('You cannot lock your own account');
    patch = { status: 'locked', locked_reason: String(b.reason || '').slice(0, 300) || null };
  } else if (action === 'unlock') {
    patch = { status: 'active', locked_reason: null };
  } else if (action === 'set_auto_response') {
    // The administrator's grant for automatic email responses. Off by default for every account. Switching it off
    // also takes effect immediately for the subscriber's own switches (they stop working without being changed).
    if (typeof b.enabled !== 'boolean') return bad('Say whether automatic responses are allowed');
    patch = { auto_response_authorised: b.enabled };
  } else {
    return bad('Unknown action');
  }

  const { error } = await supabase.from('user_plans').update({ ...patch, updated_at: new Date().toISOString() }).eq('user_id', userId);
  if (error) return { status: 500, body: { error: error.message } };
  // A bolt-on switched on (paid or free) answers any open request for it.
  const nowOn = [...(patch.addons || []), ...(patch.complimentary_addons || [])];
  if (nowOn.length) await supabase.from('upgrade_requests').update({ handled_at: new Date().toISOString() }).eq('user_id', userId).is('handled_at', null).in('addon', nowOn);
  return { status: 200, body: { ok: true } };
}
