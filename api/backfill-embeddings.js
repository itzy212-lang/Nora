import './lib/log-guard.js';
import { withUser } from './lib/api-auth.js';
import './lib/ai-usage-install.js'; // AI token tracking (api/lib/ai-usage.js)
// api/backfill-embeddings.js
// One-time backfill of missing embeddings in project_memory
// Call once manually: POST /api/backfill-embeddings with x-nora-manual: true

export const config = { maxDuration: 120 };
import { createClient } from '@supabase/supabase-js';
import { allowedOwnerKeys, allowedProjectIds } from './lib/plan-owners.js';

async function handler(req, res) {
  if (req.headers['x-nora-manual'] !== 'true') return res.status(401).json({ error: 'Unauthorized' });

  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const openaiKey = process.env.OPENAI_API_KEY;

  let memoryQuery = supabase
    .from('project_memory')
    .select('id, summary')
    .is('embedding', null)
    .limit(50);
  // Plan check (api/lib/plan-owners.js): once enforcing, only projects of accounts with Nora Assistant. No change before.
  const allowedOwners = await allowedOwnerKeys(supabase, 'project_memory');
  if (allowedOwners) memoryQuery = memoryQuery.in('project_id', await allowedProjectIds(supabase, allowedOwners));
  const { data: rows } = await memoryQuery;

  let done = 0, failed = 0;
  for (const row of rows || []) {
    try {
      const embRes = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + openaiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'text-embedding-3-small', input: row.summary }),
      });
      const embData = await embRes.json();
      const embedding = embData.data?.[0]?.embedding;
      if (embedding) {
        await supabase.from('project_memory').update({ embedding }).eq('id', row.id);
        done++;
      }
    } catch (e) { failed++; }
  }

  return res.status(200).json({ ok: true, done, failed, total: rows?.length || 0 });
}

// Developer / diagnostic tool: administrators and Nora's own server only.
export default withUser(handler, { admin: true, allowInternal: true });
