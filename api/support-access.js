// api/support-access.js  (customers: see and control staff access to their own account)
//
//   GET  /api/support-access              -> { request: null | { id, status: 'pending'|'granted', code?, code_expires_at?, access_expires_at? } }
//   POST /api/support-access { id, action: 'end' | 'decline' }   end a granted window, or decline a pending request
// The code is shown ONLY here, to the signed-in customer, so staff can only get it if the customer gives it to them.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { effectiveStatus } from './lib/staff-access.js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const h = req.headers?.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user?.id) return res.status(401).json({ error: 'Not signed in' });

  try {
    if (req.method === 'GET') {
      const { data } = await supabase.from('staff_access_requests').select('*').eq('user_id', user.id).in('status', ['pending', 'granted']).order('created_at', { ascending: false }).limit(1).maybeSingle();
      const st = effectiveStatus(data);
      if (!data || (st !== 'pending' && st !== 'granted')) return res.status(200).json({ request: null });
      return res.status(200).json({ request: st === 'pending'
        ? { id: data.id, status: 'pending', code: data.code, code_expires_at: data.code_expires_at }
        : { id: data.id, status: 'granted', access_expires_at: data.access_expires_at } });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { id, action } = req.body || {};
    if (!id || !['end', 'decline'].includes(action)) return res.status(400).json({ error: 'Unknown request' });
    const { data: r } = await supabase.from('staff_access_requests').select('id, status').eq('id', String(id)).eq('user_id', user.id).maybeSingle();
    if (!r) return res.status(404).json({ error: 'Not found' });
    const next = action === 'end' ? 'ended' : 'declined';
    if (r.status === 'granted' || r.status === 'pending') await supabase.from('staff_access_requests').update({ status: next, ended_at: new Date().toISOString() }).eq('id', r.id);
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[support-access]', err.message);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
