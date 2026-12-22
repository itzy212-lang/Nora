// "Notices and awards" section of the adjoining owner's Edit screen. The timeline on the owner's card is read-only; this is where
// a served notice or award can be corrected (date, how it was delivered), deleted if it was served in error, and given proof of postage
// when the user posted it themselves. Dates, delivery and deletes are applied when the owner is saved; proof files are saved straight away
// into the project's folder in the user's own storage (api/ao-records.js).
import { useCallback, useEffect, useState } from 'react';
import sb from '../../supabaseClient';
import { noticeSectionsLabel } from '../../../api/lib/notice-activity.js';
import { newAwardId, AWARD_METHODS } from '../../utils/awardHistory';
import { prepareProofFile } from '../../utils/proofFiles';

const METHOD_LABELS = { posted: 'Posted through Nora', self_posted: 'Posted by me', emailed: 'Emailed', saved: 'Saved only', '': 'Not recorded' };
const NOTICE_METHODS = ['posted', 'self_posted', 'emailed', 'saved'];

async function post(body) {
  const res = await fetch('/api/ao-records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function ProofList({ proof = [], onRemove, onAdd, canAdd, busy, addHint }) {
  return (
    <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {proof.map((f) => (
        <div key={f.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}>
          <span style={{ color: 'var(--text3)' }}>Proof of postage:</span>
          {f.web_url ? <a href={f.web_url} target="_blank" rel="noreferrer" style={{ color: 'var(--blue)', fontWeight: 600 }}>{f.name}</a> : <span>{f.name}</span>}
          <button type="button" onClick={() => onRemove(f.id)} title="Unlink this file (it stays in your storage)" style={{ background: 'transparent', border: 'none', color: 'var(--text3)', cursor: 'pointer', fontSize: 13 }}>✕</button>
        </div>
      ))}
      {canAdd ? (
        <label style={{ fontSize: 12, color: 'var(--blue)', cursor: busy ? 'default' : 'pointer', width: 'fit-content' }}>
          {busy ? 'Uploading…' : '+ Add proof of postage (photo or PDF)'}
          <input type="file" accept="image/*,application/pdf" disabled={busy} style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onAdd(f); }} />
        </label>
      ) : addHint ? <span style={{ fontSize: 11, color: 'var(--text3)' }}>{addHint}</span> : null}
    </div>
  );
}

export default function AORecordsEditor({ projectId, ao, form, setForm }) {
  const aoKey = String(ao?.id || ao?.num || '');
  const [notices, setNotices] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [msg, setMsg] = useState('');
  const [persistedAwards] = useState(() => new Set((Array.isArray(ao?.award_history) ? ao.award_history : []).map((a) => String(a.id))));

  const load = useCallback(async () => {
    const { data } = await sb.from('notices')
      .select('id, notice_date, created_at, delivery_method, status, proof_of_postage, section_1, section_2, section_3, section_6, section_10, run_number')
      .eq('project_id', projectId).eq('ao_id', aoKey).neq('status', 'draft').order('notice_date', { ascending: true });
    setNotices(data || []);
    setLoaded(true);
  }, [projectId, aoKey]);
  useEffect(() => { load(); }, [load]);

  const edits = form.noticeEdits || {};
  const deletes = form.noticeDeletes || [];
  const setEdit = (id, patch) => setForm((f) => ({ ...f, noticeEdits: { ...(f.noticeEdits || {}), [id]: { ...((f.noticeEdits || {})[id] || {}), ...patch } } }));
  const toggleDelete = (id) => setForm((f) => {
    const cur = f.noticeDeletes || [];
    if (cur.includes(id)) return { ...f, noticeDeletes: cur.filter((x) => x !== id) };
    if (!window.confirm('Delete this notice? It will no longer form part of the history once you save. If it was actually posted, keep the proof of postage somewhere safe.')) return f;
    return { ...f, noticeDeletes: [...cur, id] };
  });

  const upload = async (kind, recordId, file) => {
    setBusyId(recordId); setMsg('');
    try {
      const prepared = await prepareProofFile(file);
      const out = await post({ action: 'proof_upload', project_id: projectId, ao_id: aoKey, kind, record_id: recordId, ...prepared });
      applyProof(kind, recordId, out.proof);
    } catch (e) { setMsg(e.message); }
    setBusyId('');
  };
  const removeProof = async (kind, recordId, fileId) => {
    setMsg('');
    try { const out = await post({ action: 'proof_remove', project_id: projectId, ao_id: aoKey, kind, record_id: recordId, file_id: fileId }); applyProof(kind, recordId, out.proof); }
    catch (e) { setMsg(e.message); }
  };
  const applyProof = (kind, recordId, proof) => {
    if (kind === 'notice') setNotices((ns) => ns.map((n) => (n.id === recordId ? { ...n, proof_of_postage: proof } : n)));
    else setForm((f) => ({ ...f, awardHistory: (f.awardHistory || []).map((a) => (a.id === recordId ? { ...a, proof } : a)) }));
  };

  const awards = form.awardHistory || [];
  const setAward = (id, patch) => setForm((f) => ({ ...f, awardHistory: (f.awardHistory || []).map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
  const removeAward = (a) => {
    if (!window.confirm(`Delete this award${a.date ? ` (${a.date})` : ''}? It will no longer form part of the history once you save.`)) return;
    setForm((f) => ({ ...f, awardHistory: (f.awardHistory || []).filter((x) => x.id !== a.id) }));
  };

  const input = { border: '1px solid var(--border)', borderRadius: 8, padding: '5px 8px', fontSize: 13, background: 'var(--bg)', color: 'var(--text)' };
  const row = { padding: '10px 0', borderBottom: '1px solid var(--border)' };

  return (
    <div style={{ marginTop: 18 }}>
      <label style={{ fontSize: 11, color: 'var(--text3)', display: 'block', marginBottom: 6 }}>
        Notices and awards served — correct a date or how it was sent, delete one served in error, or attach proof of postage
      </label>

      {!loaded ? <div style={{ fontSize: 12, color: 'var(--text3)' }}>Loading…</div> : null}
      {loaded && notices.length === 0 && <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>No notices recorded.</div>}
      {notices.map((n) => {
        const e = edits[n.id] || {};
        const gone = deletes.includes(n.id);
        const date = (e.notice_date ?? n.notice_date ?? '').slice(0, 10);
        const method = e.delivery_method ?? n.delivery_method ?? '';
        return (
          <div key={n.id} style={{ ...row, opacity: gone ? 0.5 : 1 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 600, textDecoration: gone ? 'line-through' : 'none', flex: '1 1 140px' }}>{noticeSectionsLabel(n)}</span>
              <input id={`ao-notice-date-${n.id}`} type="date" value={date} disabled={gone} onChange={(ev) => setEdit(n.id, { notice_date: ev.target.value })} style={input} />
              <select id={`ao-notice-method-${n.id}`} value={method} disabled={gone} onChange={(ev) => setEdit(n.id, { delivery_method: ev.target.value })} style={input}>
                <option value="">{METHOD_LABELS['']}</option>
                {NOTICE_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </select>
              <button type="button" onClick={() => toggleDelete(n.id)} style={{ background: 'transparent', border: `1px solid ${gone ? 'var(--border)' : 'var(--red)'}`, color: gone ? 'var(--text2)' : 'var(--red)', borderRadius: 99, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}>
                {gone ? 'Undo' : 'Delete'}
              </button>
            </div>
            {!gone && (
              <ProofList proof={n.proof_of_postage || []} busy={busyId === n.id}
                canAdd={method === 'self_posted' || (n.proof_of_postage || []).length > 0}
                addHint={method === 'self_posted' ? '' : 'Choose "Posted by me" to attach proof of postage'}
                onAdd={(file) => upload('notice', n.id, file)} onRemove={(fid) => removeProof('notice', n.id, fid)} />
            )}
          </div>
        );
      })}

      <div style={{ fontSize: 11, color: 'var(--text3)', margin: '14px 0 4px' }}>Awards served</div>
      {awards.length === 0 && <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>No award served.</div>}
      {awards.map((a, i) => {
        const saved = persistedAwards.has(String(a.id));
        return (
          <div key={a.id} style={row}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 600, flex: '1 1 140px' }}>Award served{awards.length > 1 && i === awards.length - 1 ? ' (latest)' : ''}</span>
              <input id={`ao-award-date-${a.id}`} type="date" value={String(a.date || '').slice(0, 10)} onChange={(ev) => setAward(a.id, { date: ev.target.value })} style={input} />
              <select id={`ao-award-method-${a.id}`} value={a.method || ''} onChange={(ev) => setAward(a.id, { method: ev.target.value })} style={input}>
                <option value="">{METHOD_LABELS['']}</option>
                {AWARD_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </select>
              <button type="button" onClick={() => removeAward(a)} style={{ background: 'transparent', border: '1px solid var(--red)', color: 'var(--red)', borderRadius: 99, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}>Delete</button>
            </div>
            <ProofList proof={a.proof || []} busy={busyId === a.id}
              canAdd={saved && (a.method === 'self_posted' || (a.proof || []).length > 0)}
              addHint={!saved ? 'Save first, then attach proof of postage' : (a.method === 'self_posted' ? '' : 'Choose "Posted by me" to attach proof of postage')}
              onAdd={(file) => upload('award', a.id, file)} onRemove={(fid) => removeProof('award', a.id, fid)} />
          </div>
        );
      })}
      <button type="button" onClick={() => setForm((f) => ({ ...f, awardHistory: [...(f.awardHistory || []), { id: newAwardId(), date: '', method: '', proof: [] }] }))}
        style={{ marginTop: 8, background: 'transparent', border: '1px dashed var(--border)', color: 'var(--blue)', borderRadius: 99, padding: '5px 12px', fontSize: 12, cursor: 'pointer' }}>
        + Add an award served
      </button>

      {msg && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 8 }}>{msg}</div>}
      <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 10 }}>
        Changing or deleting a notice here does not move any deadline reminders that were set when it was served.
      </div>
    </div>
  );
}
