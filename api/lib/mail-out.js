// api/lib/mail-out.js
//
// 30 Nov 2026. Sends a plain email, or saves it as a draft, from the user's OWN connected mailbox: Outlook or Gmail
// (user_integrations.email_provider). The same call for every user.
//   Outlook: send, or save as a draft in Drafts.
//   Gmail:   send only. Saving a draft needs Google's "compose" permission, which Nora has not asked users for yet,
//            so a draft request on Gmail is reported as unsupported rather than silently sent.
import { getValidMicrosoftToken } from '../onedrive-helper.js';
import { getGoogleToken } from './google-auth.js';
import { getProviderContext } from './provider-context.js';

const b64url = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const mimeSubject = s => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);

export function buildRawMime({ from, to, subject, text }) {
  return [
    `From: ${from}`, `To: ${to.join(', ')}`, `Subject: ${mimeSubject(subject)}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(text, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');
}

/** Returns { ok, how: 'sent'|'drafted', reason }. Never throws. */
export async function sendOrDraft({ sb, userUuid, to, subject, text, mode = 'send' }) {
  try {
    const recipients = [...new Set(to.map(x => String(x || '').trim().toLowerCase()))].filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
    if (!recipients.length) return { ok: false, reason: 'No valid email address for the recipient' };
    const { data: { user } } = await sb.auth.admin.getUserById(userUuid);
    if (!user?.email) return { ok: false, reason: 'Account email unavailable' };
    const ctx = await getProviderContext({ sb, userEmail: user.email, userUuid });

    if (ctx.mail === 'gmail') {
      if (mode === 'draft') return { ok: false, reason: 'Saving drafts is not available for Gmail yet. Switch this email to send automatically.' };
      const token = await getGoogleToken(sb, ctx.integ, 'gmail');
      if (!token) return { ok: false, reason: 'Gmail is not connected. Reconnect it in Settings.' };
      const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: b64url(buildRawMime({ from: user.email, to: recipients, subject, text })) }),
      });
      if (!r.ok) { console.warn('[mail-out] gmail send failed', r.status); return { ok: false, reason: `Gmail refused it (${r.status}). Reconnect Gmail in Settings.` }; }
      return { ok: true, how: 'sent' };
    }

    const token = await getValidMicrosoftToken(user.email);
    if (!token) return { ok: false, reason: 'Outlook is not connected. Reconnect it in Settings.' };
    const message = { subject, body: { contentType: 'Text', content: text }, toRecipients: recipients.map(address => ({ emailAddress: { address } })) };
    const r = mode === 'draft'
      ? await fetch('https://graph.microsoft.com/v1.0/me/messages', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(message) })
      : await fetch('https://graph.microsoft.com/v1.0/me/sendMail', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ message, saveToSentItems: true }) });
    if (!r.ok) { console.warn('[mail-out] outlook failed', r.status); return { ok: false, reason: `Outlook refused it (${r.status}).` }; }
    return { ok: true, how: mode === 'draft' ? 'drafted' : 'sent' };
  } catch (e) {
    console.warn('[mail-out] failed:', e?.message);
    return { ok: false, reason: 'Could not send' };
  }
}
