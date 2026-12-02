// api/push-subscribe.js
// Saves or removes a Web Push subscription for the current user

import { withUser } from './lib/api-auth.js';
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';

function getSupabase() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function handler(req, res, auth) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const sb = getSupabase();
  const { subscription, user_id } = req.body || {};

  if (!subscription?.endpoint) return res.status(400).json({ error: 'No subscription endpoint' });

  if (req.method === 'DELETE') {
    // Only the signed-in user's own subscription can be removed.
    await sb.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint).in('user_id', [String(auth.userId), String(auth.email)]);
    return res.status(200).json({ ok: true });
  }

  if (req.method === 'POST') {
    // Fixed 2026-08-14: real, confirmed bug — wrote to keys_p256dh/
    // keys_auth, columns that don't exist on push_subscriptions (the
    // real columns are p256dh/auth). The two existing subscription
    // rows have correct data from before this drifted; any new
    // subscription attempt from here would have failed outright.
    //
    // Fixed 2026-09-17: user_id also previously fell back to a
    // hardcoded 'help@sq1consulting.co.uk' whenever the frontend
    // didn't send one — same class of bug as the SOC/OneDrive/useEly
    // fixes, and the direct cause of a separate bug already fixed
    // (send-email-push.js broadcasting every new email to every
    // subscriber with no ownership filter). The frontend
    // (usePushNotifications.js) now refuses to call this at all
    // without a real user id; this is defense-in-depth.
    if (!user_id) {
      return res.status(400).json({ error: 'user_id is required' });
    }
    const { error } = await sb.from('push_subscriptions').upsert({
      user_id,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys?.p256dh || '',
      auth: subscription.keys?.auth || '',
      is_active: true,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'endpoint' });

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default withUser(handler, { claim: req => ({ email: req.body?.user_id || undefined }) });
