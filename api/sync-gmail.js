import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { isBlockedSender, isRoutedToOthers, isOtherFromGmailLabels } from './lib/email-filters.js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const APP_BASE_URL = process.env.APP_BASE_URL || 'https://nora-d9wy.vercel.app';

const supabase = createClient(supabaseUrl, supabaseServiceKey);

const GMAIL_API_BASE = 'https://www.googleapis.com/gmail/v1/users/me';

async function refreshGoogleToken(refreshToken, userId) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.VITE_GOOGLE_OAUTH_CLIENT_ID,
      client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = await res.json().catch(() => ({}));
  // Say what Google actually answered (never the tokens), so a revoked or expired grant is obvious in the logs.
  if (!res.ok) throw new Error(`Google refused the token refresh (HTTP ${res.status}): ${data.error || 'no error code'}${data.error_description ? ` - ${data.error_description}` : ''}`);

  await supabase
    .from('user_integrations')
    .update({ gmail_access_token: data.access_token })
    .eq('user_id', userId);

  return data.access_token;
}

function parseEmailAddress(headerValue) {
  if (!headerValue) return { name: '', email: '' };
  const match = headerValue.match(/^(.*?)\s*<(.+)>$/);
  if (match) {
    return { name: match[1].replace(/"/g, '').trim(), email: match[2].trim() };
  }
  return { name: '', email: headerValue.trim() };
}

function parseEmailList(headerValue) {
  if (!headerValue) return [];
  return headerValue.split(',').map(part => parseEmailAddress(part.trim())).filter(r => r.email);
}

function looksLikeReplyOrForward(subject) {
  return /^\s*(re|fw|fwd)\s*:/i.test(subject || '');
}

async function inheritThreadProject(threadId, emailId, subject) {
  if (!threadId || !looksLikeReplyOrForward(subject)) return null;
  try {
    const { data } = await supabase
      .from('emails')
      .select('project_id')
      .eq('thread_id', threadId)
      .not('project_id', 'is', null)
      .limit(1)
      .maybeSingle();

    if (!data?.project_id) return null;

    await supabase
      .from('emails')
      .update({
        project_id: data.project_id,
        link_status: 'auto_linked',
        project_match_confidence: 95,
        project_match_source: 'thread_inherited',
      })
      .eq('id', emailId);

    return data.project_id;
  } catch (err) {
    console.warn('Thread inherit failed:', err.message);
    return null;
  }
}

async function matchByPartyEmail(senderEmail, emailId) {
  if (!senderEmail) return null;
  const email = senderEmail.toLowerCase().trim();
  try {
    const { data: boMatches } = await supabase
      .from('projects')
      .select('id')
      .or(`bo_1_email.ilike.${email},bo_2_email.ilike.${email}`)
      .limit(2);

    if (boMatches?.length === 1) {
      await supabase
        .from('emails')
        .update({ project_id: boMatches[0].id, link_status: 'auto_linked', project_match_confidence: 92, project_match_source: 'bo_email_match' })
        .eq('id', emailId);
      return boMatches[0].id;
    }

    const { data: allProjects } = await supabase
      .from('projects')
      .select('id, aos')
      .not('aos', 'eq', '[]')
      .limit(200);

    const aoMatches = [];
    for (const project of allProjects || []) {
      const aos = Array.isArray(project.aos) ? project.aos : [];
      const matched = aos.some((ao) => {
        const aoEmail = (ao.email || '').toLowerCase().trim();
        const aoEmail2 = (ao.email2 || '').toLowerCase().trim();
        return (aoEmail && aoEmail === email) || (aoEmail2 && aoEmail2 === email);
      });
      if (matched) aoMatches.push(project.id);
    }

    if (aoMatches.length === 1) {
      await supabase
        .from('emails')
        .update({ project_id: aoMatches[0], link_status: 'auto_linked', project_match_confidence: 88, project_match_source: 'ao_email_match' })
        .eq('id', emailId);
      return aoMatches[0];
    }

    return null;
  } catch (err) {
    console.warn('Party email match failed:', err.message);
    return null;
  }
}

async function embedEmail(emailId, userId) {
  try {
    // Identifies this server and the mailbox owner, so the plan check (api/lib/ai-gate.js) applies to that user.
    const auth = process.env.CRON_SECRET && userId ? { Authorization: `Bearer ${process.env.CRON_SECRET}`, 'x-nora-user': String(userId) } : {};
    await fetch(`${APP_BASE_URL}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ action: 'embed_record', record_id: emailId, table: 'emails' }),
    });
  } catch (err) {
    console.warn('Embed error (non-fatal):', err.message);
  }
}


// Added 2026-10-17: record a Gmail message's attachments (as sync_outlook does
// for Outlook) so the paperclip, Save, Forward and Project-files features work
// for Gmail accounts too. Only metadata is stored; bytes are fetched from Gmail
// when needed. attachment_external_id is 'gmail:<messageId>:<partId>' (unique).
export function collectGmailAttachments(payload) {
  const out = [];
  const walk = (part) => {
    if (!part) return;
    const headers = part.headers || [];
    const h = (n) => headers.find(x => x.name?.toLowerCase() === n)?.value || '';
    if (part.filename && (part.body?.attachmentId || part.body?.data)) {
      const contentId = h('content-id').replace(/[<>]/g, '');
      const inline = /^\s*inline/i.test(h('content-disposition')) && !!contentId && /^image\//i.test(part.mimeType || '');
      out.push({ partId: part.partId, filename: part.filename, contentType: part.mimeType || 'application/octet-stream', size: part.body?.size || null, inline, contentId: contentId || null });
    }
    (part.parts || []).forEach(walk);
  };
  walk(payload);
  return out;
}

async function recordGmailAttachments(msgData, emailId) {
  const atts = collectGmailAttachments(msgData.payload);
  for (const a of atts) {
    try {
      await supabase.from('email_attachments').upsert({
        email_id: emailId, email_external_id: msgData.id,
        attachment_external_id: `gmail:${msgData.id}:${a.partId}`,
        filename: a.filename, content_type: a.contentType, size_bytes: a.size,
        is_inline: a.inline, content_id: a.contentId, thread_id: msgData.threadId || null,
      }, { onConflict: 'attachment_external_id' });
    } catch (e) { console.warn('Gmail attachment record failed (non-fatal):', e.message); }
  }
}

function extractBody(payload) {
  if (!payload) return { body: '', bodyPreview: '' };

  const findPart = (parts, mimeType) => {
    for (const part of parts || []) {
      if (part.mimeType === mimeType && part.body?.data) return part;
      if (part.parts) {
        const nested = findPart(part.parts, mimeType);
        if (nested) return nested;
      }
    }
    return null;
  };

  let body = '';
  if (payload.parts) {
    const htmlPart = findPart(payload.parts, 'text/html');
    const textPart = findPart(payload.parts, 'text/plain');
    const chosen = htmlPart || textPart;
    if (chosen?.body?.data) {
      body = Buffer.from(chosen.body.data, 'base64').toString('utf-8');
    }
  } else if (payload.body?.data) {
    body = Buffer.from(payload.body.data, 'base64').toString('utf-8');
  }

  const bodyPreview = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  return { body, bodyPreview };
}

async function syncGmailEmails(userId, accessToken) {
  const { data: account } = await supabase
    .from('user_integrations')
    .select('gmail_last_synced_at')
    .eq('user_id', userId)
    .single();

  const lastSync = account?.gmail_last_synced_at
    ? new Date(account.gmail_last_synced_at)
    : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  // Gmail's after: operator is documented for YYYY/MM/DD; epoch
  // seconds work in practice but are undocumented and were unreliable
  // when tried, so use the documented date format instead.
  const afterDate = new Date((lastSync.getTime() - 2 * 60 * 1000));
  const afterDateStr = `${afterDate.getUTCFullYear()}/${String(afterDate.getUTCMonth() + 1).padStart(2, '0')}/${String(afterDate.getUTCDate()).padStart(2, '0')}`;
  const query = `after:${afterDateStr}`;

  const listUrl = new URL(`${GMAIL_API_BASE}/messages`);
  listUrl.searchParams.set('q', query);
  listUrl.searchParams.set('maxResults', '50');
  listUrl.searchParams.set('fields', 'messages(id),resultSizeEstimate');

  const messagesRes = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const messagesText = await messagesRes.text();
  // Gmail's partial-response (fields=) can return an empty body when there
  // are zero matches instead of "{}" — guard against that before parsing.
  const messagesData = messagesText ? JSON.parse(messagesText) : {};
  if (!messagesRes.ok) throw new Error(messagesData.error?.message || 'Failed to list messages');

  const messageIds = messagesData.messages || [];
  let processed = 0, skipped = 0, failed = 0, threadLinked = 0, partyLinked = 0, blocked = 0;

  // 27 Nov 2026: senders this user has marked as junk. Mail from them is dropped before it is saved,
  // so it is never stored, embedded, classified or notified. Plain lookup, no AI.
  let blockedRows = [];
  try {
    const { data } = await supabase.from('blocked_senders').select('kind, value, action').eq('user_id', userId);
    blockedRows = data || [];
  } catch { /* if the lookup fails, sync as normal */ }

  for (const msg of messageIds) {
    try {
      const { data: existing } = await supabase
        .from('emails')
        .select('id')
        .eq('external_id', msg.id)
        .maybeSingle();

      if (existing) { skipped++; continue; }

      const msgUrl = new URL(`${GMAIL_API_BASE}/messages/${msg.id}`);
      msgUrl.searchParams.set('format', 'full');

      const msgRes = await fetch(msgUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const msgData = await msgRes.json();
      if (!msgRes.ok) throw new Error(msgData.error?.message || 'Failed to fetch message');

      const headers = msgData.payload.headers || [];
      const getHeader = (name) => headers.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value || '';

      const from = parseEmailAddress(getHeader('From'));
      const isOutgoing = (msgData.labelIds || []).includes('SENT');
      if (!isOutgoing && isBlockedSender(blockedRows, from.email)) { blocked++; continue; }
      // Promotions / Social / Forums tabs: kept for reading in the Others folder, nothing else is done with them.
      const isOther = !isOutgoing && (isOtherFromGmailLabels(msgData.labelIds) || isRoutedToOthers(blockedRows, from.email));
      const toList = parseEmailList(getHeader('To'));
      const ccList = parseEmailList(getHeader('Cc'));
      const bccList = parseEmailList(getHeader('Bcc'));
      const replyToList = parseEmailList(getHeader('Reply-To'));

      const receivedAt = getHeader('Date') ? new Date(getHeader('Date')) : new Date(Number(msgData.internalDate));
      const subject = getHeader('Subject') || '(No subject)';
      const { body, bodyPreview } = extractBody(msgData.payload);

      const rawRecipients = {
        from: { name: from.name, email: from.email },
        to: toList,
        cc: ccList,
        bcc: bccList,
        reply_to: replyToList,
      };

      const { data: inserted, error: insertErr } = await supabase
        .from('emails')
        .insert({
          user_id: userId,
          provider: 'gmail',
          external_id: msg.id,
          thread_id: msgData.threadId || null,
          subject,
          sender_email: from.email,
          sender_name: from.name,
          to_email: toList.map(r => r.email).join('; '),
          to_emails: toList,
          cc_emails: ccList.map(r => r.email).join('; ') || null,
          bcc_emails: bccList.map(r => r.email).join('; ') || null,
          reply_to_emails: replyToList.map(r => r.email).join('; ') || null,
          raw_recipients: rawRecipients,
          body,
          body_preview: bodyPreview,
          received_at: receivedAt.toISOString(),
          is_read: !(msgData.labelIds || []).includes('UNREAD'),
          direction: (msgData.labelIds || []).includes('SENT') ? 'outgoing' : 'incoming',
          is_other: isOther,
        })
        .select('id')
        .single();

      if (insertErr) {
        console.error('Insert failed:', insertErr.message);
        failed++;
        continue;
      }

      processed++;
      if (isOther) continue; // Others: no embedding, attachments, project linking
      embedEmail(inserted.id, userId);
      await recordGmailAttachments(msgData, inserted.id);

      let linked = false;
      if (msgData.threadId) {
        const inherited = await inheritThreadProject(msgData.threadId, inserted.id, subject);
        if (inherited) { threadLinked++; linked = true; }
      }
      if (!linked && from.email) {
        const partyMatch = await matchByPartyEmail(from.email, inserted.id);
        if (partyMatch) partyLinked++;
      }
    } catch (err) {
      console.error(`Failed to process message ${msg.id}:`, err.message);
      failed++;
    }
  }

  await supabase
    .from('user_integrations')
    .update({ gmail_last_synced_at: new Date().toISOString() })
    .eq('user_id', userId);

  return { processed, skipped, failed, threadLinked, partyLinked, blocked };
}

// Extracted 2026-09-17 so the same real sync logic can be called both
// on-demand (this file's handler, triggered by opening/refreshing
// Inbox) and from a background cron looping over every connected
// account (cron-sync-gmail.js), matching how sync_outlook already
// works — a real gap this closes: until now there was no periodic
// background sync for Gmail at all, only Outlook.
export async function syncOneGmailAccount(userId) {
  const { data: integration, error: intErr } = await supabase
    .from('user_integrations')
    .select('gmail_access_token, gmail_refresh_token')
    .eq('user_id', userId)
    .single();

  if (intErr || !integration) {
    return { ok: false, error: 'Gmail not connected' };
  }

  let accessToken = integration.gmail_access_token;

  if (integration.gmail_refresh_token) {
    // Always refresh — Gmail access tokens are short-lived (1hr) and
    // we don't currently track expiry, so refresh proactively.
    try {
      accessToken = await refreshGoogleToken(integration.gmail_refresh_token, userId);
    } catch (err) {
      console.warn(`[syncOneGmailAccount] token refresh failed for ${userId}, trying existing token:`, err.message);
    }
  }

  if (!accessToken) {
    return { ok: false, error: 'No valid Gmail token' };
  }

  const result = await syncGmailEmails(userId, accessToken);
  return { ok: true, ...result };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { user_id } = req.body;

    if (!user_id) {
      return res.status(400).json({ error: 'Missing user_id' });
    }

    const result = await syncOneGmailAccount(user_id);

    if (!result.ok) {
      const status = result.error === 'Gmail not connected' ? 404
        : result.error === 'No valid Gmail token' ? 401 : 500;
      return res.status(status).json({ error: result.error });
    }

    // Trigger the same cross-provider auto-link pass Outlook uses.
    // Kept here (on-demand path) rather than inside
    // syncOneGmailAccount, since the background cron
    // (cron-sync-gmail.js) calls this once after its whole loop
    // instead of once per account — matching sync_outlook's own
    // pattern exactly.
    try {
      await fetch(`${supabaseUrl}/functions/v1/auto-link-emails`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${supabaseServiceKey}`,
        },
        body: '{}',
      });
    } catch (err) {
      console.warn('auto-link-emails trigger failed (non-fatal):', err.message);
    }

    return res.status(200).json({
      success: true,
      newEmails: result.processed,
      skippedEmails: result.skipped,
      failedEmails: result.failed,
      threadLinked: result.threadLinked,
      partyLinked: result.partyLinked,
    });

  } catch (error) {
    console.error('Sync Gmail error:', error);
    return res.status(500).json({ error: error.message });
  }
}
