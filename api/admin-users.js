// api/admin-users.js  (admins only: user_plans.is_admin)
//
// GET  /api/admin-users  -> every user with their plan, in plain words.
// POST /api/admin-users  { user_id, action, ... }  actions:
//   set_addons          { addons: ['soc','assistant'] }                 the bolt-ons they pay for
//   set_complimentary   { addons: [...] | null, until: ISO date | null, note }   free Core + bolt-ons; null addons clears it; until null = indefinitely
//   set_trial           { days }                                        (re)start a free trial of everything
//   lock / unlock       { reason }                                      unlock returns them to an active plan
//   add_credit          { amount_pence, note }                          wallet money (prepaid); negative takes it away
// Nothing here is enforced yet (api/lib/entitlements.js is record-only); this only sets what will apply.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { describeAccess } from './lib/entitlements.js';
import { extrasBalances } from './lib/extras.js';
import { applyAdminAction } from './lib/admin-actions.js';
import { rekey, verifyRekey } from './lib/rekey.js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function adminFrom(req) {
  const h = req.headers?.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) return null;
  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user?.id) return null;
  const { data: row } = await supabase.from('user_plans').select('is_admin').eq('user_id', user.id).maybeSingle();
  return row?.is_admin ? user.id : null;
}

async function listUsers() {
  const users = [];
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    users.push(...(data?.users || []));
    if ((data?.users || []).length < 200) break;
  }
  const { data: plans } = await supabase.from('user_plans').select('*');
  const byId = new Map((plans || []).map(p => [p.user_id, p]));
  const { data: asked } = await supabase.from('upgrade_requests').select('user_id, addon').is('handled_at', null);
  const balances = await extrasBalances(supabase);
  const { data: topups } = await supabase.from('wallet_topup_requests').select('user_id, amount_pence').is('handled_at', null);
  const topupsById = new Map((topups || []).map(t => [t.user_id, t.amount_pence]));
  const requestsById = new Map();
  for (const r of asked || []) requestsById.set(r.user_id, [...(requestsById.get(r.user_id) || []), r.addon]);
  return users.map(u => {
    const row = byId.get(u.id) || null;
    return {
      user_id: u.id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at,
      status: row?.status || null, addons: row?.addons || [], complimentary_addons: row?.complimentary_addons ?? null,
      complimentary_until: row?.complimentary_until || null, complimentary_note: row?.complimentary_note || '',
      trial_ends_at: row?.trial_ends_at || null, locked_reason: row?.locked_reason || '', is_admin: !!row?.is_admin, auto_response_authorised: row?.auto_response_authorised === true,
      access: describeAccess(row),
      upgrade_requests: requestsById.get(u.id) || [],
      wallet_pence: balances.get(u.id)?.balance_pence ?? 0,
      wallet_requests_pence: topupsById.get(u.id) ?? null,
    };
  }).sort((a, b) => String(a.email).localeCompare(String(b.email)));
}

export default async function handler(req, res) {
  const adminId = await adminFrom(req);
  if (!adminId) return res.status(403).json({ error: 'Admins only' });

  try {
    if (req.method === 'GET') return res.status(200).json({ users: await listUsers() });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const { user_id: userId, action } = req.body || {};
    // Security re-key (not about one user): plan / run / verify. Counts only, never a secret. See api/lib/rekey.js.
    if (action === 'rekey_plan' || action === 'rekey_run') return res.status(200).json(await rekey(supabase, action === 'rekey_run' ? 'run' : 'plan'));
    if (action === 'rekey_verify') return res.status(200).json(await verifyRekey(supabase));
    if (!userId) return res.status(400).json({ error: 'No user given' });
    const result = await applyAdminAction(supabase, { actorId: adminId, userId, action, body: req.body || {} });
    if (result.status !== 200) return res.status(result.status).json(result.body);
    return res.status(200).json({ ok: true, users: await listUsers() });
  } catch (err) {
    console.error('[admin-users]', err.message);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
