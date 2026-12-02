import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function getValidToken(userId) {
  // Fixed 2026-09-25, real, confirmed bug found via direct database
  // evidence (oauth_debug), reported live: user_integrations.user_id
  // is a UUID column, but email_accounts.user_id is stored as the
  // plain email string - two tables using the same field name for two
  // different ID formats. The 2026-09-17 fix upstream (ProjectDetail.jsx
  // -> createAOFolder) correctly switched to passing the UUID, since
  // that's what user_integrations needs - but that same UUID then
  // flows straight through into this function too, which queries
  // email_accounts and has only ever matched on the email string.
  // Fixing one broke the other. Resolved here by trying the value
  // passed in first, then falling back to resolving it to the other
  // format via auth.users if that finds nothing - robust to either
  // an email or a UUID being passed in, rather than assuming one.
  let account = await lookupEmailAccount(userId);
  if (!account) {
    const resolved = await resolveToOtherIdFormat(userId);
    if (resolved) account = await lookupEmailAccount(resolved);
  }

  if (!account) throw new Error('No Outlook account found');
  if (account.reconnect_required) throw new Error('Outlook needs reconnecting');

  const expiresAt = account.token_expires_at ? new Date(account.token_expires_at).getTime() : 0;

  if (Date.now() > expiresAt - 5 * 60 * 1000) {
    const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.MICROSOFT_CLIENT_ID,
        client_secret: process.env.MICROSOFT_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: account.refresh_token,
        scope: 'offline_access Mail.Read Mail.ReadWrite Mail.Send User.Read Files.ReadWrite',
      }),
    });

    const data = await res.json();
    if (!res.ok) throw new Error('Token refresh failed: ' + JSON.stringify(data));

    await supabase.from('email_accounts').update({
      access_token: data.access_token,
      refresh_token: data.refresh_token || account.refresh_token,
      token_expires_at: new Date(Date.now() + data.expires_in * 1000).toISOString(),
    }).eq('id', account.id);

    return data.access_token;
  }

  return account.access_token;
}

async function lookupEmailAccount(userId) {
  const { data: account } = await supabase
    .from('email_accounts')
    .select('*')
    .eq('provider', 'outlook')
    .eq('user_id', userId)
    .maybeSingle();
  return account || null;
}

async function resolveToOtherIdFormat(userId) {
  // userId looks like a UUID -> resolve to its email; otherwise treat
  // it as an email and resolve to its UUID.
  const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId);
  try {
    if (looksLikeUuid) {
      const { data } = await supabase.auth.admin.getUserById(userId);
      return data?.user?.email || null;
    } else {
      const { data } = await supabase.auth.admin.listUsers();
      const match = (data?.users || []).find(u => (u.email || '').toLowerCase() === userId.toLowerCase());
      return match?.id || null;
    }
  } catch (e) {
    console.warn('[onedrive-folder] Could not resolve user id format:', e.message);
    return null;
  }
}

function safeFolderName(value, fallback = 'Untitled') {
  return String(value || fallback)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240) || fallback;
}

function graphChildrenUrl(parentId) {
  return parentId === 'root'
    ? 'https://graph.microsoft.com/v1.0/me/drive/root/children'
    : `https://graph.microsoft.com/v1.0/me/drive/items/${parentId}/children`;
}

async function findExistingFolder(token, parentId, folderName) {
  const url = graphChildrenUrl(parentId) + '?$select=id,name,webUrl,folder';
  const listRes = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const listData = await listRes.json();
  if (!listRes.ok) throw new Error('Failed to list OneDrive folder: ' + JSON.stringify(listData));

  return (listData.value || []).find((item) =>
    item.folder && String(item.name || '').toLowerCase() === String(folderName || '').toLowerCase()
  ) || null;
}

async function findOrCreateFolder(token, parentId, folderName) {
  const sanitised = safeFolderName(folderName);
  const existing = await findExistingFolder(token, parentId, sanitised);
  if (existing) return existing;

  const createRes = await fetch(graphChildrenUrl(parentId), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: sanitised,
      folder: {},
      '@microsoft.graph.conflictBehavior': 'fail',
    }),
  });

  const created = await createRes.json();

  if (createRes.status === 409 || createRes.status === 400) {
    const retry = await findExistingFolder(token, parentId, sanitised);
    if (retry) return retry;
  }

  if (!createRes.ok) throw new Error('Failed to create folder: ' + JSON.stringify(created));
  return created;
}

async function getActiveJobsFolder(token, rootFolderId) {
  if (rootFolderId) return { id: rootFolderId, name: 'Configured root folder', webUrl: '' };
  return findOrCreateFolder(token, 'root', 'Active Jobs');
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const {
      user_id,
      action,
      project_address,
      ao_address,
      project_folder_id,
      root_folder_id,
      folder_name
    } = req.body || {};

    if (!user_id || !action) return res.status(400).json({ error: 'Missing user_id or action' });

    const token = await getValidToken(user_id);

    if (action === 'create_project_folder') {
      if (!project_address) return res.status(400).json({ error: 'Missing project_address' });
      const root = await getActiveJobsFolder(token, root_folder_id);
      const projectFolder = await findOrCreateFolder(token, root.id, project_address);
      return res.status(200).json({
        success: true,
        folder_id: projectFolder.id,
        folder_name: projectFolder.name,
        web_url: projectFolder.webUrl,
        root_folder_id: root.id,
      });
    }

    if (action === 'rename_folder') {
      // Added 2026-08-21, on request: when a lead's address is filled
      // in properly after being created with just a name (or any
      // project's address is corrected later), the OneDrive folder
      // created back at the original name should be renamed to match
      // — not left behind, and not duplicated by creating a second
      // folder under the new name.
      const { folder_id, new_name } = req.body || {};
      if (!folder_id || !new_name) return res.status(400).json({ error: 'Missing folder_id or new_name' });
      const sanitised = safeFolderName(new_name);
      const renameRes = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${folder_id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: sanitised }),
      });
      if (!renameRes.ok) {
        const errText = await renameRes.text().catch(() => '');
        return res.status(renameRes.status).json({ error: `Graph rename failed: ${errText}` });
      }
      const renamed = await renameRes.json();
      return res.status(200).json({ success: true, folder_id: renamed.id, folder_name: renamed.name, web_url: renamed.webUrl });
    }

    if (action === 'create_ao_folder' || action === 'create_subfolder') {
      const subfolderName = ao_address || folder_name;
      if (!subfolderName) return res.status(400).json({ error: 'Missing ao_address or folder_name' });

      let parentId = project_folder_id;
      if (!parentId && project_address) {
        const root = await getActiveJobsFolder(token, root_folder_id);
        const projectFolder = await findOrCreateFolder(token, root.id, project_address);
        parentId = projectFolder.id;
      }
      if (!parentId) {
        const root = await getActiveJobsFolder(token, root_folder_id);
        parentId = root.id;
      }

      const folder = await findOrCreateFolder(token, parentId, subfolderName);
      return res.status(200).json({
        success: true,
        folder_id: folder.id,
        folder_name: folder.name,
        web_url: folder.webUrl,
      });
    }

    if (action === 'get_folder_contents') {
      if (!project_folder_id) return res.status(400).json({ error: 'Missing project_folder_id' });
      const listRes = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/items/${project_folder_id}/children?$select=id,name,size,webUrl,file,folder,lastModifiedDateTime&$orderby=lastModifiedDateTime desc`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = await listRes.json();
      if (!listRes.ok) throw new Error('Failed to list folder contents: ' + JSON.stringify(data));
      return res.status(200).json({ success: true, items: data.value || [] });
    }

    return res.status(400).json({ error: 'Unknown action: ' + action });
  } catch (err) {
    console.error('onedrive-folder error:', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
}

export default withUser(handler, { claim: req => ({ email: req.body?.user_id }) });
