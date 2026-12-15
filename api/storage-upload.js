// api/storage-upload.js - save a file of any size into the user's storage (OneDrive or Google Drive), in pieces.
//   { action: 'begin', folder_id, name, size, mime }                  -> { session }
//   { action: 'piece', session, offset, total, base64 }               -> { done, item? }
// Each call stays under the host's 4.5 MB request limit. Nora keeps nothing between calls: the provider's own upload
// address is the session.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { getProviderContext } from './lib/provider-context.js';
import { getStorageAdapter } from './lib/storage-adapter.js';
import { requireUser, requireSelf, identity } from './lib/api-auth.js';
import { isAllowedUploadUrl, parseRange, UPLOAD_PIECE_BYTES } from './lib/upload-session.js';

const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const sbClient = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const auth = await requireUser(req, res);
    if (!auth) return;
    const { action, user_id, user_uuid, folder_id, name, size, mime, session, offset, total, base64 } = req.body || {};
    if (!requireSelf(auth, res, { email: user_id, uuid: user_uuid })) return;
    const who = identity(auth, { email: user_id, uuid: user_uuid });
    const ctx = await getProviderContext({ sb: sbClient(), userEmail: who.userEmail, userUuid: who.userUuid });
    const storage = await getStorageAdapter(ctx);
    if (!storage.beginUpload) return res.status(400).json({ error: 'This storage cannot take a large upload from here' });

    if (action === 'begin') {
      const bytes = Number(size);
      if (!folder_id || !name || !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_TOTAL_BYTES) return res.status(400).json({ error: 'A folder, a name and a size (up to 100 MB) are needed' });
      const safeName = String(name).replace(/[\\/:*?"<>|]/g, '-').trim();
      const url = await storage.beginUpload(folder_id, safeName, bytes, mime || 'application/pdf');
      return res.status(200).json({ session: url, pieceBytes: UPLOAD_PIECE_BYTES });
    }
    if (action === 'piece') {
      if (!isAllowedUploadUrl(session)) return res.status(400).json({ error: 'Invalid upload session' });
      const buffer = Buffer.from(String(base64 || ''), 'base64');
      const range = parseRange(offset, total, buffer.length);
      if (!range) return res.status(400).json({ error: 'Invalid piece range' });
      const out = await storage.uploadPiece(session, range, buffer);
      return res.status(200).json(out);
    }
    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('[storage-upload] failed:', err.message);
    return res.status(err.status || 500).json({ error: err.message });
  }
}
