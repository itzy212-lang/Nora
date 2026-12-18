// api/project-memory-add.js
//
// Files a piece of text in a project's memory word for word, for example a letter drafted in Main Chat. Nora reads
// project memory when it answers about the project, so what is saved here is known to it afterwards.
//   POST { project_id, title?, content }  ->  { ok, id }
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';

const sbClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const MAX_CHARS = 20000;

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { project_id, title, content } = req.body || {};
    const text = String(content || '').trim();
    if (!project_id || !text) return res.status(400).json({ error: 'project_id and content are required' });
    const sb = sbClient();
    const day = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
    const body = `Letter saved to this project on ${day} (exact wording):\n\n${text.slice(0, MAX_CHARS)}`;
    let embedding = null;
    if (process.env.OPENAI_API_KEY) {
      try {
        const r = await fetch('https://api.openai.com/v1/embeddings', {
          method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'text-embedding-3-small', input: body.slice(0, 8000) }),
        });
        const d = await r.json();
        if (r.ok) embedding = d.data?.[0]?.embedding || null;
      } catch { /* the row is still saved; the nightly backfill fills a missing embedding */ }
    }
    const { data, error } = await sb.from('project_memory').insert({
      project_id, source_type: 'saved_letter', title: String(title || `Letter ${day}`).slice(0, 200),
      content: body, summary: body, importance_score: 0.9,
      metadata: { source: 'main_chat_save', saved_at: new Date().toISOString() },
      ...(embedding ? { embedding } : {}),
    }).select('id').single();
    if (error) throw new Error(error.message);
    return res.status(200).json({ ok: true, id: data.id });
  } catch (err) {
    console.error('[project-memory-add] failed:', err.message);
    return res.status(500).json({ error: err.message });
  }
}

export default withUser(handler, { project: req => req.body?.project_id });
