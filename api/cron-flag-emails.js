// api/cron-flag-emails.js
//
// 20 Dec 2026. Looks at each new incoming email that belongs to a project and, when the rules in api/lib/email-flags.js say
// it needs attention (a chaser, an urgent request, legal wording, an unanswered earlier message), creates a task for it
// with a due date, so it shows in the to-do list and on the calendar. No AI call, so it costs nothing to run.
//
// Replaces the "silent read" in the Draft panel. Works for every user and for Outlook and Gmail alike: it only reads the
// emails table, and takes the owner from the project. Emails that are not linked to a project are left alone until they are.
// Each email is checked once (emails.flag_checked_at). Run every 5 minutes by Vercel cron.

import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { assessEmail, URGENCY_DAYS } from './lib/email-flags.js';

export const config = { maxDuration: 60 };

const DAY = 86400000;
const norm = (s) => String(s || '').trim().toLowerCase();

export default async function handler(req, res) {
  // Vercel cron only (no manual escape hatch: this writes tasks).
  const auth = req.headers['authorization'] || '';
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'Unauthorized' });

  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const since = new Date(Date.now() - 14 * DAY).toISOString();

  const { data: batch, error } = await sb.from('emails')
    .select('id,user_id,project_id,thread_id,subject,sender_name,sender_email,body,received_at')
    .is('flag_checked_at', null).not('project_id', 'is', null).eq('direction', 'incoming')
    .eq('is_other', false).is('junk_at', null).gte('received_at', since)
    .order('received_at', { ascending: true }).limit(100);
  if (error) return res.status(500).json({ error: error.message });

  const projects = new Map();
  const selfCache = new Map();
  async function project(id) {
    if (projects.has(id)) return projects.get(id);
    const { data } = await sb.from('projects').select('id,user_id,bo_premise_address').eq('id', id).maybeSingle();
    projects.set(id, data || null);
    return data || null;
  }
  async function selfAddresses(ownerKey, projectOwner) {
    const key = `${ownerKey}|${projectOwner}`;
    if (selfCache.has(key)) return selfCache.get(key);
    const s = new Set();
    const keys = [ownerKey, projectOwner].filter(Boolean);
    for (const k of keys) if (String(k).includes('@')) s.add(norm(k));
    if (keys.length) {
      const { data: accts } = await sb.from('email_accounts').select('email_address').in('user_id', keys);
      for (const a of accts || []) if (a.email_address) s.add(norm(a.email_address));
      const { data: sent } = await sb.from('emails').select('sender_email').in('user_id', keys).eq('direction', 'outgoing').order('received_at', { ascending: false }).limit(200);
      for (const r of sent || []) if (r.sender_email) s.add(norm(r.sender_email));
    }
    selfCache.set(key, s);
    return s;
  }

  let flagged = 0;
  const results = [];
  for (const email of batch || []) {
    // Claim the email first so a second run (or an overlapping one) cannot flag it twice.
    const { data: claimed } = await sb.from('emails').update({ flag_checked_at: new Date().toISOString() })
      .eq('id', email.id).is('flag_checked_at', null).select('id').maybeSingle();
    if (!claimed) continue;
    try {
      const proj = await project(email.project_id);
      if (!proj) continue;
      const self = await selfAddresses(email.user_id, proj.user_id);

      let unansweredEarlier = 0;
      if (email.thread_id) {
        const { data: thread } = await sb.from('emails').select('direction,sender_email,received_at')
          .eq('thread_id', email.thread_id).neq('id', email.id).limit(200);
        const mine = (thread || []).filter((x) => x.direction === 'outgoing').map((x) => x.received_at);
        unansweredEarlier = (thread || []).filter((x) => x.direction === 'incoming' && norm(x.sender_email) === norm(email.sender_email)
          && (new Date(email.received_at) - new Date(x.received_at)) >= DAY && !mine.some((m) => m > x.received_at)).length;
      }

      const result = assessEmail({ subject: email.subject, body: email.body, senderEmail: email.sender_email, selfAddresses: self, thread: { unansweredEarlier } });
      if (!result) continue;

      const days = URGENCY_DAYS[result.level] ?? 2;
      const due = new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
      const who = email.sender_name || email.sender_email || 'sender';
      const description = `${who}: ${result.text}. Subject: ${email.subject || '(no subject)'}`.slice(0, 500);
      const { error: te } = await sb.from('tasks').insert([{
        project_id: email.project_id,
        user_id: proj.user_id || null,
        title: 'Email action - ' + who,
        description,
        status: 'open',
        due_date: due,
        priority: days <= 1 ? 'high' : 'normal',
        task_type: 'email_action',
        source: 'email_flag',
        project_address_snapshot: proj.bo_premise_address || null,
        linked_email_thread_id: email.thread_id || null,
        metadata: JSON.stringify({ email_id: email.id, sender_email: email.sender_email || '', sender_name: email.sender_name || '', subject: email.subject || '', urgency: result.level, flag_text: description }),
      }]);
      if (te) { console.warn('[cron-flag-emails] task insert failed:', te.message); continue; }
      await sb.from('emails').update({ flagged: true, flag_reason: description }).eq('id', email.id);
      flagged++;
      results.push({ email_id: email.id, level: result.level });
    } catch (e) {
      console.warn('[cron-flag-emails] email failed:', email.id, e.message);
    }
  }
  return res.status(200).json({ checked: (batch || []).length, flagged, results });
}
