// api/ao-records.js
// Edits to what has been served on an adjoining owner: change a notice's date or how it was delivered, delete one served in error,
// and keep proof of postage (a photo or PDF) for a notice or award the user posted themselves.
//   { action: 'notices_apply', project_id, ao_id, updates: [{ id, notice_date?, delivery_method? }], deletes: [id] }
//        -> { ok, latest_notice_date }
//   { action: 'proof_upload', project_id, ao_id, kind: 'notice'|'award', record_id, filename, mime, base64 } -> { ok, proof: [...] }
//   { action: 'proof_remove', project_id, ao_id, kind, record_id, file_id } -> { ok, proof: [...] }
// Proof files go into the project's folder in the user's own storage (OneDrive or Google Drive). Removing proof here only unlinks it:
// the file stays in their storage, and nothing here ever deletes a file.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';
import { getProviderContext } from './lib/provider-context.js';
import { getStorageAdapter } from './lib/storage-adapter.js';
import { proofFileName } from './lib/proof-file-name.js';

const sbClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

export const DELIVERY_METHODS = ['posted', 'emailed', 'saved', 'self_posted'];
const MAX_PROOF_BYTES = 3.2 * 1024 * 1024; // the request limit is 4.5 MB and base64 adds a third
const iso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);


async function loadAo(sb, projectId, aoId) {
  const { data } = await sb.from('adjoining_owners').select('*').eq('project_id', projectId).eq('id', aoId).maybeSingle();
  return data || null;
}

async function handler(req, res, auth) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const sb = sbClient();
    const { action, project_id: projectId, ao_id: aoId } = req.body || {};
    if (!projectId || !aoId) return res.status(400).json({ error: 'project_id and ao_id are required' });
    const ao = await loadAo(sb, projectId, aoId);
    if (!ao) return res.status(404).json({ error: 'Adjoining owner not found' });

    if (action === 'notices_apply') {
      const updates = Array.isArray(req.body.updates) ? req.body.updates.slice(0, 200) : [];
      const deletes = (Array.isArray(req.body.deletes) ? req.body.deletes : []).map(String).slice(0, 200);
      for (const u of updates) {
        const patch = {};
        if (u.notice_date !== undefined) { const d = iso(u.notice_date); if (!d) return res.status(400).json({ error: 'A date is not valid' }); patch.notice_date = d; }
        if (u.delivery_method !== undefined) {
          if (u.delivery_method && !DELIVERY_METHODS.includes(u.delivery_method)) return res.status(400).json({ error: 'Unknown delivery method' });
          patch.delivery_method = u.delivery_method || null;
        }
        if (!Object.keys(patch).length) continue;
        const { error } = await sb.from('notices').update(patch).eq('id', u.id).eq('project_id', projectId).eq('ao_id', String(aoId));
        if (error) throw new Error(error.message);
      }
      if (deletes.length) {
        const { error } = await sb.from('notices').delete().in('id', deletes).eq('project_id', projectId).eq('ao_id', String(aoId));
        if (error) throw new Error(error.message);
      }
      const { data: latest } = await sb.from('notices').select('notice_date').eq('project_id', projectId).eq('ao_id', String(aoId)).eq('status', 'served')
        .order('notice_date', { ascending: false }).limit(1);
      return res.status(200).json({ ok: true, latest_notice_date: latest?.[0]?.notice_date || null });
    }

    if (action === 'proof_upload' || action === 'proof_remove') {
      const { kind, record_id: recordId } = req.body;
      if (!['notice', 'award'].includes(kind) || !recordId) return res.status(400).json({ error: 'kind and record_id are required' });

      // Read the record the proof belongs to.
      let record = null; let history = null;
      if (kind === 'notice') {
        const { data } = await sb.from('notices').select('id, notice_date, proof_of_postage').eq('id', recordId).eq('project_id', projectId).eq('ao_id', String(aoId)).maybeSingle();
        record = data;
      } else {
        history = Array.isArray(ao.award_history) ? ao.award_history : [];
        record = history.find((a) => String(a.id) === String(recordId)) || null;
      }
      if (!record) return res.status(404).json({ error: 'That record was not found' });
      const currentProof = Array.isArray(kind === 'notice' ? record.proof_of_postage : record.proof) ? (kind === 'notice' ? record.proof_of_postage : record.proof) : [];

      let proof;
      if (action === 'proof_remove') {
        proof = currentProof.filter((f) => String(f.id) !== String(req.body.file_id));
      } else {
        const { filename, mime, base64 } = req.body;
        if (!/^image\/|^application\/pdf$/.test(String(mime || ''))) return res.status(400).json({ error: 'Proof must be a photo or a PDF' });
        const buffer = Buffer.from(String(base64 || ''), 'base64');
        if (!buffer.length) return res.status(400).json({ error: 'The file is empty' });
        if (buffer.length > MAX_PROOF_BYTES) return res.status(413).json({ error: 'That file is too large (3 MB at most)' });

        const ctx = await getProviderContext({ sb, userEmail: auth.email, userUuid: auth.userId });
        const storage = await getStorageAdapter(ctx);
        const { data: project } = await sb.from('projects').select('onedrive_folder_id, google_drive_folder_id').eq('id', projectId).maybeSingle();
        const folderId = ctx.storage === 'googledrive'
          ? (ao.google_drive_folder_id || project?.google_drive_folder_id)
          : (ao.onedrive_folder_id || project?.onedrive_folder_id);
        if (!folderId) return res.status(400).json({ error: 'This project has no storage folder yet, so there is nowhere to keep the proof.' });

        const dateIso = String((kind === 'notice' ? record.notice_date : record.date) || '').slice(0, 10);
        const name = proofFileName(kind, dateIso, ao.address, filename);
        const item = await storage.upload(folderId, name, buffer, mime);
        proof = [...currentProof, { id: item.id, name: item.name || name, web_url: item.webUrl || null, uploaded_at: new Date().toISOString() }];
      }

      if (kind === 'notice') {
        // Adding proof from the owner's trail means the user posted it themselves. Only a notice that was merely saved (or has no
        // method yet) is changed: one posted through Nora or emailed keeps what it was.
        const patch = { proof_of_postage: proof };
        if (action === 'proof_upload' && req.body.set_method === 'self_posted') {
          const { data: cur } = await sb.from('notices').select('delivery_method').eq('id', recordId).eq('project_id', projectId).maybeSingle();
          if (!cur?.delivery_method || cur.delivery_method === 'saved') patch.delivery_method = 'self_posted';
        }
        const { error } = await sb.from('notices').update(patch).eq('id', recordId).eq('project_id', projectId);
        if (error) throw new Error(error.message);
      } else {
        const next = history.map((a) => (String(a.id) === String(recordId) ? { ...a, proof } : a));
        const { error } = await sb.from('adjoining_owners').update({ award_history: next }).eq('id', aoId).eq('project_id', projectId);
        if (error) throw new Error(error.message);
      }
      return res.status(200).json({ ok: true, proof });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('[ao-records] failed:', err.message);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

export default withUser(handler, { project: (req) => req.body?.project_id });
