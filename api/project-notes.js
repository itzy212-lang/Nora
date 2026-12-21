// api/project-notes.js
//
// The Notes card on a project: list, add, edit and delete the notes that Nora also reads as part of the project's memory.
//   GET  ?project_id=...                                   -> { notes: [{ id, text, ao_id, ao_label, created_at }] }
//   POST { action: 'add', project_id, text, ao_id?, ao_label? }
//   POST { action: 'update', project_id, id, text?, ao_id?, ao_label? }
//   POST { action: 'delete', project_id, ids: [...] }
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';
import { listProjectNotes, saveProjectNote, updateProjectNote, deleteProjectNotes } from './lib/project-notes.js';

const sbClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

async function handler(req, res, auth) {
  try {
    const sb = sbClient();
    if (req.method === 'GET') {
      const projectId = String(req.query?.project_id || '');
      if (!projectId) return res.status(400).json({ error: 'project_id is required' });
      return res.status(200).json({ notes: await listProjectNotes({ sb, projectId }) });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { action, project_id: projectId, id, ids, text, ao_id: aoId, ao_label: aoLabel } = req.body || {};
    if (!projectId) return res.status(400).json({ error: 'project_id is required' });
    const openaiKey = process.env.OPENAI_API_KEY;
    if (action === 'add') {
      if (!String(text || '').trim()) return res.status(400).json({ error: 'The note is empty' });
      const out = await saveProjectNote({ sb, projectId, userId: auth?.userId, text, openaiKey, aoId: aoId || null, aoLabel: aoId ? (aoLabel || null) : null });
      return res.status(200).json({ ok: true, id: out.id });
    }
    if (action === 'update') {
      if (!id) return res.status(400).json({ error: 'id is required' });
      if (text !== undefined && !String(text).trim()) return res.status(400).json({ error: 'The note is empty' });
      const out = await updateProjectNote({ sb, projectId, id, text, aoId, aoLabel, openaiKey });
      return out ? res.status(200).json({ ok: true }) : res.status(404).json({ error: 'Note not found' });
    }
    if (action === 'delete') {
      return res.status(200).json({ ok: true, deleted: await deleteProjectNotes({ sb, projectId, ids }) });
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('[project-notes] failed:', err.message);
    return res.status(500).json({ error: err.message });
  }
}

export default withUser(handler, { project: (req) => req.body?.project_id || req.query?.project_id });
