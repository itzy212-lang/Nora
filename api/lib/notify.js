// api/lib/notify.js
//
// 30 Nov 2026. One way to tell a user something happened (an LOA signed, a notice response received):
// it adds a line to their in-app notifications (the bell) and sends a push to their phone/browser.
// Best effort by design: it never throws, so a failed notification can never break the thing that caused it.
// Same for every user, whichever mail or storage provider they use.
import webpush from 'web-push';

export async function notifyUser(sb, userId, { kind, title, body = '', url = '/' }) {
  if (!userId || !kind || !title) return { saved: false, pushed: 0 };
  let saved = false, pushed = 0;
  try {
    const { error } = await sb.from('notifications').insert({ user_id: userId, kind, title: String(title).slice(0, 200), body: String(body).slice(0, 500), url });
    saved = !error;
    if (error) console.warn('[notify] could not save:', error.message);
  } catch (e) { console.warn('[notify] save failed:', e?.message); }

  try {
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return { saved, pushed };
    const { data: au } = await sb.auth.admin.getUserById(userId);
    const email = au?.user?.email;
    if (!email) return { saved, pushed };
    // push_subscriptions.user_id holds the user's plain email address (see usePushNotifications.js)
    const { data: subs } = await sb.from('push_subscriptions').select('*').eq('is_active', true).ilike('user_id', email);
    if (!subs?.length) return { saved, pushed };
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:help@sq1consulting.co.uk', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
    const payload = JSON.stringify({ title, body, tag: `${kind}-${Date.now()}`, url, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png' });
    for (const sub of subs) {
      try {
        // high urgency and a 24 hour TTL: the same settings that fixed late/dropped email notifications on Android
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { urgency: 'high', TTL: 86400 });
        pushed++;
      } catch (err) {
        if ([404, 403, 410].includes(err.statusCode)) await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        else console.warn('[notify] push failed:', err.statusCode, String(err.message || '').slice(0, 100));
      }
    }
  } catch (e) { console.warn('[notify] push step failed:', e?.message); }
  return { saved, pushed };
}
