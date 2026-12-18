/**
 * SaveToProjectBar — under a letter/draft in Main Chat: files the exact wording in the project's memory (which Nora
 * reads), and also puts a Word copy in the project's folder (OneDrive or Google Drive). The chat itself is not moved.
 */
import { useState } from 'react';
import { uploadDocument } from '../../utils/providers';
import { getCurrentUserEmail, getCurrentUserUuid, getUserStorageInfo } from '../../utils/getCurrentUserEmail';

const pill = { fontSize: 12, padding: '5px 12px', borderRadius: 99, cursor: 'pointer' };

// Looks like a letter or email rather than ordinary chat.
export function looksLikeLetter(msg) {
  if (!msg || msg.role === 'user') return false;
  if (msg.draft || msg.messageType === 'draft') return true;
  return /^(dear|hi|hello)\b/im.test(String(msg.content || '')) && /(regards|sincerely|yours|thanks)/i.test(String(msg.content || ''));
}

async function buildDocx(text) {
  const { Document, Packer, Paragraph, TextRun } = await import('docx');
  const paragraphs = String(text).replace(/\r/g, '').split('\n').map(line => new Paragraph({ children: [new TextRun({ text: line, font: 'Arial', size: 22 })], spacing: { after: 120 } }));
  const doc = new Document({ sections: [{ children: paragraphs }] });
  const blob = await Packer.toBlob(doc);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

const stripDraftMarkers = (t) => String(t || '').replace(/<<<\/?(END_)?DRAFT>>>/g, '').replace(/<<<END_DRAFT>>>/g, '').trim();

export default function SaveToProjectBar({ text, projects = [], defaultProjectId = '' }) {
  const [open, setOpen] = useState(false);
  const [projectId, setProjectId] = useState(defaultProjectId ? String(defaultProjectId) : '');
  const [status, setStatus] = useState('idle'); // idle | saving | done | error
  const [msg, setMsg] = useState('');

  const save = async () => {
    const project = projects.find(p => String(p.id) === projectId);
    if (!project) return;
    setStatus('saving'); setMsg('');
    try {
      const body = stripDraftMarkers(text);
      const first = (body.match(/^subject:\s*(.+)$/im)?.[1] || body.split('\n').find(l => l.trim()) || 'Letter').trim();
      const clean = first.replace(/[\\/:*?"<>|]/g, '-').slice(0, 60);
      const day = new Date().toISOString().slice(0, 10);
      const name = `Letter ${day} - ${clean}.docx`;
      // 1. Project memory, word for word: this is what Nora reads when it answers about the project.
      const memRes = await fetch('/api/project-memory-add', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: project.id, title: `Letter ${day} - ${clean}`, content: body }),
      });
      if (!memRes.ok) { const d = await memRes.json().catch(() => ({})); throw new Error(d.error || 'Could not save it to the project'); }
      // 2. A Word copy in the project's folder, for people. Nora does not read this one, so a failure here is not fatal.
      let fileNote = '';
      try {
        const { storage, folderColumn } = await getUserStorageInfo();
        const folderId = project[folderColumn] || project.onedrive_folder_id || project.google_drive_folder_id;
        if (folderId) {
          const b64 = await buildDocx(body);
          const uuid = await getCurrentUserUuid();
          const email = await getCurrentUserEmail();
          const out = await uploadDocument(uuid, email, folderId, name, b64, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
          if (!(out && out.success === false)) fileNote = ` A Word copy is in its ${storage === 'googledrive' ? 'Google Drive' : 'OneDrive'} folder.`;
        }
      } catch { /* memory is saved; the Word copy is only a convenience */ }
      setStatus('done');
      setMsg(`Saved to ${project.ref || project.bo_premise_address || 'the project'}’s memory, word for word. Nora will know it from now on.${fileNote}`);
    } catch (e) {
      setStatus('error'); setMsg(e?.message || 'Could not save it.');
    }
  };

  if (status === 'done') return <div style={{ margin: '0 16px 8px', fontSize: 12.5, color: 'var(--green, #16a34a)' }}>✓ {msg}</div>;
  if (!open) {
    return (
      <div style={{ margin: '0 16px 8px' }}>
        <button type="button" onClick={() => setOpen(true)} style={{ ...pill, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text3)' }}>📁 Save to project</button>
      </div>
    );
  }
  return (
    <div style={{ margin: '0 16px 10px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <select value={projectId} onChange={e => setProjectId(e.target.value)} disabled={status === 'saving'} style={{ fontSize: 12.5, padding: '5px 8px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)', maxWidth: '100%' }}>
        <option value="">Choose a project…</option>
        {projects.map(p => <option key={p.id} value={String(p.id)}>{[p.ref, p.bo_premise_address || p.address].filter(Boolean).join(' – ')}</option>)}
      </select>
      <button type="button" onClick={save} disabled={!projectId || status === 'saving'} style={{ ...pill, border: 'none', background: projectId ? 'var(--blue, #3b82f6)' : 'var(--border)', color: '#fff', fontWeight: 600 }}>{status === 'saving' ? 'Saving…' : 'Save'}</button>
      <button type="button" onClick={() => setOpen(false)} disabled={status === 'saving'} style={{ ...pill, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text3)' }}>Cancel</button>
      {status === 'error' && <div role="alert" style={{ flexBasis: '100%', fontSize: 12.5, color: 'var(--red, #b91c1c)' }}>{msg}</div>}
    </div>
  );
}
