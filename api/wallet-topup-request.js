// api/wallet-topup-request.js
//
// POST /api/wallet-topup-request  { amount_pence }   (Authorization: Bearer <user token>)
// The signed-in user asks to add money to their wallet. No payment provider yet, so this records the request; it
// shows against that user on the Admin page and clears when credit is added. One open request per user (a new
// ask replaces the amount). Same for every user and every mail/storage provider.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
export const TOPUP_AMOUNTS_PENCE = [1000, 2500, 5000, 10000];

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const h = req.headers?.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user?.id) return res.status(401).json({ error: 'Not signed in' });

  const amount = Math.round(Number(req.body?.amount_pence));
  if (!TOPUP_AMOUNTS_PENCE.includes(amount)) return res.status(400).json({ error: 'Choose one of the amounts' });

  await supabase.from('wallet_topup_requests').delete().eq('user_id', user.id).is('handled_at', null);
  const { error: insertError } = await supabase.from('wallet_topup_requests').insert({ user_id: user.id, amount_pence: amount });
  if (insertError) return res.status(500).json({ error: 'Could not save your request' });
  return res.status(200).json({ ok: true });
}
