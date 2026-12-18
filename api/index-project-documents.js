// api/index-project-documents.js
//
// Reads the text of the documents in a project's storage folder (OneDrive or Google Drive, whichever the user has)
// into project memory, so Nora can find what a letter, notice or award actually says without opening the file.
//   POST { project_id, max_files? }  ->  { indexed, skipped, remaining, done }
// Each call handles a few files so it stays well inside the function time limit; the app calls it again while
// `remaining` is above zero. Files already read (same item, same modified time) are not read again. Drawings and
// structural drawings/calculations are never read (api/lib/document-index-rules.js). Text is taken from the file's own
// text layer, so no AI is used to read a document; only a small embedding is made per section.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import { withUser } from './lib/api-auth.js';
import { getProviderContext } from './lib/provider-context.js';
import { getStorageAdapter } from './lib/storage-adapter.js';
import { MAX_FILE_BYTES, extOf, skipByName, skipFolderByName, skipByContent, chunkText } from './lib/document-index-rules.js';

const sbClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const MAX_WALK_ITEMS = 600;
const MAX_DEPTH = 4;

async function embedAll(texts) {
  const key = process.env.OPENAI_API_KEY;
  if (!key || !texts.length) return texts.map(() => null);
  const out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    try {
      const r = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'text-embedding-3-small', input: batch }),
      });
      const d = await r.json();
      for (let j = 0; j < batch.length; j++) out.push(r.ok ? (d.data?.[j]?.embedding || null) : null);
    } catch { batch.forEach(() => out.push(null)); }
  }
  return out;
}

// Every readable-looking file under the project folder, with the folder names above it.
async function walk(storage, rootId) {
  const files = [];
  const queue = [{ id: rootId, names: [], depth: 0 }];
  let seen = 0;
  while (queue.length && seen < MAX_WALK_ITEMS) {
    const { id, names, depth } = queue.shift();
    let items = [];
    try { items = await storage.list(id); } catch { continue; }
    for (const it of items) {
      seen++;
      if (it.folder) { if (depth < MAX_DEPTH && !skipFolderByName(it.name)) queue.push({ id: it.id, names: [...names, it.name], depth: depth + 1 }); continue; }
      files.push({ ...it, folderNames: names });
    }
  }
  return files;
}

async function extract(buffer, name) {
  const ext = extOf(name);
  if (ext === 'pdf') { const p = await pdfParse(buffer); return { text: p.text || '', pages: p.numpages || 1 }; }
  if (ext === 'docx') { const r = await mammoth.extractRawText({ buffer }); return { text: r.value || '', pages: 1 }; }
  return { text: buffer.toString('utf-8'), pages: 1 };
}

async function handler(req, res, auth) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { project_id, max_files } = req.body || {};
    const limit = Math.max(1, Math.min(8, Number(max_files) || 4));
    const sb = sbClient();
    const ctx = await getProviderContext({ sb, userEmail: auth.email, userUuid: auth.userId });
    const storage = await getStorageAdapter(ctx);
    const { data: project } = await sb.from('projects').select('id, onedrive_folder_id, google_drive_folder_id, bo_premise_address').eq('id', project_id).maybeSingle();
    const rootId = storage.provider === 'googledrive' ? project?.google_drive_folder_id : project?.onedrive_folder_id;
    if (!rootId) return res.status(200).json({ indexed: 0, skipped: 0, remaining: 0, done: true, note: 'This project has no folder yet.' });

    const { data: known } = await sb.from('project_documents').select('item_id, modified').eq('project_id', project_id);
    const knownMap = new Map((known || []).map(r => [r.item_id, r.modified]));

    const files = await walk(storage, rootId);
    const todo = files.filter(f => knownMap.get(f.id) !== (f.modified || ''));
    const batch = todo.slice(0, limit);
    let indexed = 0, skipped = 0;

    for (const f of batch) {
      const record = (status, reason = '', chunks = 0) => sb.from('project_documents').upsert({
        project_id, item_id: f.id, name: f.name, path: [...f.folderNames, f.name].join(' / '), modified: f.modified || '',
        status, reason, chunks, indexed_at: new Date().toISOString(),
      }, { onConflict: 'project_id,item_id' });

      const byName = skipByName(f.name, f.folderNames);
      if (byName) { await record('skipped', byName); skipped++; continue; }
      if ((f.size || 0) > MAX_FILE_BYTES) { await record('skipped', 'too large'); skipped++; continue; }
      try {
        const dl = await storage.download(f.id);
        const { text, pages } = await extract(dl.buffer, dl.name || f.name);
        const byContent = extOf(f.name) === 'pdf' ? skipByContent({ text, pages }) : (text.trim().length < 200 ? 'almost no text' : '');
        if (byContent) { await record('skipped', byContent); skipped++; continue; }
        const chunks = chunkText(text);
        const vectors = await embedAll(chunks);
        await sb.from('project_memory').delete().eq('project_id', project_id).eq('source_type', 'document').eq('source_id', f.id);
        const rows = chunks.map((c, i) => ({
          project_id, source_type: 'document', source_id: f.id, title: f.name.slice(0, 200),
          content: c, summary: c, importance_score: 0.6,
          metadata: { file_name: f.name, path: [...f.folderNames, f.name].join(' / '), file_modified: f.modified || null, section: i + 1, of: chunks.length, source: 'project_file' },
          ...(vectors[i] ? { embedding: vectors[i] } : {}),
        }));
        if (rows.length) { const { error } = await sb.from('project_memory').insert(rows); if (error) throw new Error(error.message); }
        await record('indexed', '', rows.length);
        indexed++;
      } catch (e) {
        console.warn('[index-project-documents] file failed:', f.name, e.message);
        await record('failed', String(e.message || e).slice(0, 200));
        skipped++;
      }
    }
    const remaining = Math.max(0, todo.length - batch.length);
    return res.status(200).json({ indexed, skipped, remaining, done: remaining === 0 });
  } catch (err) {
    console.error('[index-project-documents] failed:', err.message);
    return res.status(err.status || 500).json({ error: err.message });
  }
}

export default withUser(handler, { project: req => req.body?.project_id });
