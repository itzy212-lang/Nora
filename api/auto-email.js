// api/auto-email.js
//
// POST { project_id, ao_id, outcome }  (Authorization: Bearer <user token>)
// Called by Nora when the surveyor records an adjoining owner's response. If the user has switched this automatic email
// on (Settings > Automations), emails the building owner, from the user's own Outlook or Gmail, or saves it as a draft.
// The same change never sends twice (auto_email_log).
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { buildAoResponseEmail, outcomeKnown } from './lib/auto-email.js';
import { findAoById, boAddressOf } from './lib/notify-context.js';
import { sendOrDraft } from './lib/mail-out.js';
import { notifyUser } from './lib/notify.js';

const EVENT = 'ao_responded';
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
  if (!token) return res.status(401).json({ error: 'Sign in to Nora' });
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return res.status(401).json({ error: 'Invalid session' });

  const { project_id, ao_id, outcome } = req.body || {};
  if (!project_id || !outcomeKnown(outcome)) return res.status(200).json({ ok: true, skipped: 'nothing to send' });

  const { data: setting } = await sb.from('auto_email_settings').select('enabled, mode').eq('user_id', user.id).eq('event', EVENT).maybeSingle();
  if (!setting?.enabled) return res.status(200).json({ ok: true, skipped: 'switched off' });

  const { data: project } = await sb.from('projects').select('*').eq('id', project_id).maybeSingle();
  if (!project || project.user_id !== user.id) return res.status(403).json({ error: 'Project not accessible' });

  const ao = findAoById(project, ao_id);
  const aoAddress = ao?.premise || ao?.premise_address || ao?.property_address || ao?.address || ao?.site_address || '';
  const key = `${project.id}:${ao_id}:${outcome}`;
  const { error: dupe } = await sb.from('auto_email_log').insert({ user_id: user.id, event: EVENT, dedupe_key: key, result: 'pending' });
  if (dupe) return res.status(200).json({ ok: true, skipped: 'already sent for this change' });

  const { data: firm } = await sb.from('firm_settings').select('surveyor_name').eq('user_id', user.id).maybeSingle();
  const owners = [{ name: project.bo_1_name || project.bo_name, email: project.bo_1_email || project.bo_email }, { name: project.bo_2_name, email: project.bo_2_email }].filter(o => o.email);
  const results = [];
  for (const bo of owners) {
    const mail = buildAoResponseEmail({ bo, aoAddress, boAddress: boAddressOf(project), outcome, surveyorName: firm?.surveyor_name || '' });
    if (!mail) continue;
    results.push(await sendOrDraft({ sb, userUuid: user.id, to: [bo.email], subject: mail.subject, text: mail.text, mode: setting.mode }));
  }
  const okCount = results.filter(r => r.ok).length;
  const result = !owners.length ? 'no building owner email' : okCount === results.length ? (setting.mode === 'draft' ? 'drafted' : 'sent') : `failed: ${results.find(r => !r.ok)?.reason || 'unknown'}`;
  await sb.from('auto_email_log').update({ result, recipients: owners.map(o => o.email).join(', ') }).eq('user_id', user.id).eq('event', EVENT).eq('dedupe_key', key);

  const place = `${boAddressOf(project)}${aoAddress ? ' · adjoining owner at ' + aoAddress : ''}`;
  if (result === 'sent' || result === 'drafted') {
    await notifyUser(sb, user.id, { kind: 'auto_email', title: `${place}: building owner email ${result}`, body: result === 'sent' ? 'Automatic email sent to the building owner.' : 'A draft is waiting in your Drafts folder.', url: `/?project=${encodeURIComponent(project.id)}` });
  } else {
    await notifyUser(sb, user.id, { kind: 'auto_email_failed', title: `${place}: automatic email not sent`, body: result.replace(/^failed: /, ''), url: `/?project=${encodeURIComponent(project.id)}` });
  }
  return res.status(200).json({ ok: true, result });
}
