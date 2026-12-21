// Notes card for a project. The same notes are what Nora reads as part of the project's memory (api/project-notes.js), so what is
// added, edited or deleted here changes what Nora knows straight away. Notes can be about one adjoining owner, the building
// owner or the whole project; the list on the page stays short and the overlay holds all of them.
import { useCallback, useEffect, useMemo, useState } from 'react';

const BO_VALUE = '__bo__';

const aoLabelOf = ao => {
  const name = [ao?.name, ao?.name2].filter(Boolean).join(' & ');
  const addr = ao?.premise || ao?.address || ao?.reg_addr || '';
  return [name, addr].filter(Boolean).join(', ');
};
const fmtNoteDate = iso => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase() : '');
const short = s => (String(s || '').length > 46 ? String(s).slice(0, 44) + '…' : String(s || ''));

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

export default function ProjectNotes({ project, card, ModalShell }) {
  const projectId = project?.id;
  const [notes, setNotes] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      const d = await api(`/api/project-notes?project_id=${encodeURIComponent(projectId)}`);
      setNotes(d.notes || []);
      setError('');
    } catch (e) { setError(e.message); }
    setLoaded(true);
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  // Who a note can be about: each adjoining owner, the building owner, or the whole project.
  const targets = useMemo(() => {
    const list = [{ value: '', label: 'Whole project' }, { value: BO_VALUE, label: 'Building owner' }];
    (project?.aos || []).forEach(ao => list.push({ value: String(ao.id || ao.num), label: aoLabelOf(ao) || `Adjoining owner ${ao.num || ''}` }));
    return list;
  }, [project?.aos]);
  const targetLabel = value => (value ? (targets.find(t => t.value === value)?.label || '') : '');
  const tagOf = n => (n.ao_id === BO_VALUE ? 'Building owner' : (n.ao_label || targetLabel(n.ao_id) || ''));

  const shown = notes.slice(0, 4);

  return (
    <>
      <div style={{ ...card({ padding: '14px 16px' }) }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div onClick={() => setOpen(true)} style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', cursor: 'pointer', flex: 1 }}>
            📝 Notes{notes.length ? <span style={{ fontWeight: 400, color: 'var(--text3)' }}> · {notes.length}</span> : null}
          </div>
          <button className="btn btn-sm btn-primary" style={{ cursor: 'pointer', fontSize: 11, borderRadius: 99 }} onClick={() => setOpen(true)}>
            + Note
          </button>
        </div>

        <div onClick={() => setOpen(true)} style={{ cursor: 'pointer' }}>
          {!loaded ? (
            <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>Loading…</div>
          ) : error ? (
            <div style={{ fontSize: 12, color: 'var(--red)' }}>{error}</div>
          ) : shown.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>No notes yet. Tell Nora "remember that…" in a chat, or add one here.</div>
          ) : (
            shown.map((n, i) => (
              <div key={n.id} style={{ fontSize: 12, padding: '6px 0', borderBottom: i < shown.length - 1 ? '1px solid var(--border)' : 'none' }}>
                <div style={{ fontSize: 10.5, color: 'var(--text3)', marginBottom: 2, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  {fmtNoteDate(n.created_at)}{tagOf(n) ? ` · ${short(tagOf(n))}` : ''}
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                  <div style={{ width: 7, height: 7, borderRadius: '50%', marginTop: 4, flexShrink: 0, background: 'var(--blue)' }} />
                  <span style={{ color: 'var(--text2)', lineHeight: 1.4, flex: 1, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{n.text}</span>
                </div>
              </div>
            ))
          )}
          {notes.length > shown.length && (
            <div style={{ fontSize: 11.5, color: 'var(--blue)', marginTop: 8 }}>Show all {notes.length} notes</div>
          )}
        </div>
      </div>

      {open && (
        <NotesOverlay
          ModalShell={ModalShell} projectId={projectId} notes={notes} targets={targets} tagOf={tagOf}
          reload={load} onClose={() => { setOpen(false); load(); }}
        />
      )}
    </>
  );
}

function NotesOverlay({ ModalShell, projectId, notes, targets, tagOf, reload, onClose }) {
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(() => new Set());
  const [editing, setEditing] = useState(null); // { id, text, ao }
  const [draft, setDraft] = useState('');
  const [draftAo, setDraftAo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const visible = notes.filter(n => filter === 'all' || (n.ao_id || '') === (filter === 'project' ? '' : filter));
  const toggle = id => setSelected(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });
  const allSelected = visible.length > 0 && visible.every(n => selected.has(n.id));
  const labelFor = v => (v ? (targets.find(t => t.value === v)?.label || null) : null);

  const run = async fn => {
    setBusy(true); setMsg('');
    try { await fn(); await reload(); } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const add = () => run(async () => {
    if (!draft.trim()) return;
    await api('/api/project-notes', { action: 'add', project_id: projectId, text: draft.trim(), ao_id: draftAo, ao_label: labelFor(draftAo) });
    setDraft('');
  });
  const saveEdit = () => run(async () => {
    if (!editing.text.trim()) { setMsg('The note is empty'); return; }
    await api('/api/project-notes', { action: 'update', project_id: projectId, id: editing.id, text: editing.text.trim(), ao_id: editing.ao, ao_label: labelFor(editing.ao) });
    setEditing(null);
  });
  const del = () => {
    const ids = [...selected];
    if (!ids.length || !window.confirm(`Delete ${ids.length} note${ids.length === 1 ? '' : 's'}? Nora will no longer know ${ids.length === 1 ? 'it' : 'them'}.`)) return;
    run(async () => { await api('/api/project-notes', { action: 'delete', project_id: projectId, ids }); setSelected(new Set()); });
  };

  const input = { width: '100%', boxSizing: 'border-box', border: '1px solid var(--border)', borderRadius: 10, padding: '8px 10px', fontSize: 13, background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit' };
  const select = { ...input, width: 'auto', maxWidth: '100%', padding: '6px 8px', fontSize: 12 };

  return (
    <ModalShell title="Notes" onClose={onClose}>
      <div style={{ padding: '14px 22px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <textarea id="project-note-new" value={draft} onChange={e => setDraft(e.target.value)} rows={3} style={{ ...input, resize: 'vertical' }}
            placeholder="Add a note, for example: Susan Singh has lasting power of attorney, her email is…" />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select id="project-note-new-about" value={draftAo} onChange={e => setDraftAo(e.target.value)} style={select}>
              {targets.map(t => <option key={t.value || 'project'} value={t.value}>{t.value ? `About: ${t.label}` : 'About: whole project'}</option>)}
            </select>
            <button className="btn btn-sm btn-primary" disabled={busy || !draft.trim()} onClick={add} style={{ cursor: 'pointer', borderRadius: 99, marginLeft: 'auto' }}>Add note</button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <select id="project-note-filter" value={filter} onChange={e => { setFilter(e.target.value); setSelected(new Set()); }} style={select}>
            <option value="all">All notes ({notes.length})</option>
            <option value="project">Whole project</option>
            {targets.filter(t => t.value).map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <label style={{ fontSize: 12, color: 'var(--text2)', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map(n => n.id)))} /> Select all
          </label>
          <button disabled={busy || selected.size === 0} onClick={del}
            style={{ marginLeft: 'auto', padding: '5px 12px', borderRadius: 99, fontSize: 12, fontWeight: 600, cursor: selected.size ? 'pointer' : 'default', opacity: selected.size ? 1 : 0.45, background: 'transparent', color: 'var(--red)', border: '1px solid var(--red)' }}>
            Delete{selected.size ? ` (${selected.size})` : ''}
          </button>
        </div>
        {msg && <div style={{ fontSize: 12, color: 'var(--red)' }}>{msg}</div>}

        <div>
          {visible.length === 0 && <div style={{ fontSize: 12.5, color: 'var(--text3)', fontStyle: 'italic' }}>No notes here.</div>}
          {visible.map((n, i) => (
            <div key={n.id} style={{ display: 'flex', gap: 10, padding: '10px 0', borderBottom: i < visible.length - 1 ? '1px solid var(--border)' : 'none', alignItems: 'flex-start' }}>
              <input type="checkbox" checked={selected.has(n.id)} onChange={() => toggle(n.id)} style={{ marginTop: 3 }} aria-label="Select note" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 10.5, color: 'var(--text3)', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  {fmtNoteDate(n.created_at)}{tagOf(n) ? ` · ${tagOf(n)}` : ' · Whole project'}
                </div>
                {editing?.id === n.id ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <textarea id={`project-note-edit-${n.id}`} value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })} rows={3} style={{ ...input, resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      <select id={`project-note-edit-about-${n.id}`} value={editing.ao} onChange={e => setEditing({ ...editing, ao: e.target.value })} style={select}>
                        {targets.map(t => <option key={t.value || 'project'} value={t.value}>{t.value ? `About: ${t.label}` : 'About: whole project'}</option>)}
                      </select>
                      <button className="btn btn-sm btn-primary" disabled={busy} onClick={saveEdit} style={{ cursor: 'pointer', borderRadius: 99, marginLeft: 'auto' }}>Save</button>
                      <button className="btn btn-sm" onClick={() => setEditing(null)} style={{ cursor: 'pointer', borderRadius: 99 }}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <span style={{ color: 'var(--text2)', fontSize: 13, lineHeight: 1.45, flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{n.text}</span>
                    <button onClick={() => setEditing({ id: n.id, text: n.text, ao: n.ao_id || '' })} style={{ background: 'transparent', border: 'none', color: 'var(--blue)', fontSize: 12, cursor: 'pointer' }}>Edit</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </ModalShell>
  );
}
