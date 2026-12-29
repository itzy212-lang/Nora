import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
// A finished notice PDF can be larger than a serverless request body may be (about 4.5 MB), so the browser
// uploads it straight to storage with this one-time URL and the server reads it from there afterwards.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const auth = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
    if (!auth) return res.status(401).json({ error: 'Sign in required' });
    const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
    const { data: { user } } = await sb.auth.getUser(auth[1]);
    if (!user) return res.status(401).json({ error: 'Invalid session' });
    const noticeId = String(req.body?.noticeId || '');
    const { data: notice } = await sb.from('notices').select('id,project_id').eq('id', noticeId).eq('user_id', user.id).maybeSingle();
    if (!notice) return res.status(403).json({ error: 'Notice access denied' });
    const path = `${notice.project_id}/served-notices/staging/${noticeId}-${randomBytes(8).toString('hex')}.pdf`;
    const { data, error } = await sb.storage.from('documents').createSignedUploadUrl(path);
    if (error || !data?.token) throw error || new Error('No upload URL');
    return res.status(200).json({ path, token: data.token });
  } catch (e) {
    console.error('notice-upload-url:', e?.message);
    return res.status(500).json({ error: 'Could not prepare the upload' });
  }
}
