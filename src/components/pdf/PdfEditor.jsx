/**
 * PdfEditor — open a PDF from the project's folder (OneDrive or Google Drive), sign it, add text such as a date,
 * remove, reorder or add pages, save a COPY back to the project folder and email it. The original is never changed.
 *
 * Props: project, onClose, onOpenComposer
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import sb from '../../supabaseClient';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getCurrentUserEmail, getCurrentUserUuid, getUserStorageInfo } from '../../utils/getCurrentUserEmail';
import { uploadDocument } from '../../utils/providers';
import { buildEditedPdf, base64ToBytes, bytesToBase64, imageKind, signatureBox } from '../../utils/pdfEdit';

let pdfjsPromise = null;
const loadPdfjs = () => (pdfjsPromise ||= import('pdfjs-dist').then(m => { m.GlobalWorkerOptions.workerSrc = pdfWorkerUrl; return m; }));

const MAX_UPLOAD_BYTES = 3.2 * 1024 * 1024; // the upload request must stay under the host's body limit
const uid = () => Math.random().toString(36).slice(2, 10);
const isPdfItem = (i) => !i.folder && (/pdf/i.test(i.mimeType || '') || /\.pdf$/i.test(i.name || '') || /google-apps\.(document|presentation)/i.test(i.mimeType || ''));

async function whoAmI() {
  const [email, uuid] = await Promise.all([getCurrentUserEmail(), getCurrentUserUuid()]);
  return { email, uuid };
}

async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
}

async function downloadPdf(item) {
  const me = await whoAmI();
  const parts = []; let offset = 0;
  for (let guard = 0; guard < 60; guard++) {
    const d = await api('/api/storage-file', { user_id: me.email, user_uuid: me.uuid, item_id: item.id, offset });
    parts.push(base64ToBytes(d.base64));
    if (d.nextOffset == null) break;
    offset = d.nextOffset;
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const bytes = new Uint8Array(total); let at = 0;
  parts.forEach(p => { bytes.set(p, at); at += p.length; });
  if (String.fromCharCode(...bytes.slice(0, 4)) !== '%PDF') throw new Error('That file is not a readable PDF.');
  return bytes;
}

// Save a file of any size: small ones in one go, bigger ones in pieces (api/storage-upload.js)
async function saveToFolder(me, folderId, name, bytes, b64) {
  if (bytes.length <= MAX_UPLOAD_BYTES) { await uploadDocument(me.uuid, me.email, folderId, name, b64, 'application/pdf'); return { name }; }
  const start = await api('/api/storage-upload', { action: 'begin', user_id: me.email, user_uuid: me.uuid, folder_id: folderId, name, size: bytes.length, mime: 'application/pdf' });
  const piece = start.pieceBytes || 2621440;
  let item = null;
  for (let at = 0; at < bytes.length; at += piece) {
    const part = bytes.subarray(at, Math.min(at + piece, bytes.length));
    const out = await api('/api/storage-upload', { action: 'piece', user_id: me.email, user_uuid: me.uuid, session: start.session, offset: at, total: bytes.length, base64: bytesToBase64(part) });
    if (out.done) item = out.item;
  }
  if (!item) throw new Error('The upload did not finish');
  return { name: item.name || name };
}

// ── Picking a document from the project's folder ──────────────────────────────
function Picker({ project, title, onPick, onCancel }) {
  const [stack, setStack] = useState([]);       // [{id,name}]
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState('');
  const [rootId, setRootId] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    (async () => {
      const info = await getUserStorageInfo();
      const id = project?.[info.folderColumn];
      if (!id) { setErr('This project has no folder yet. Create the project folder first.'); setBusy(false); return; }
      setRootId(id); setStack([{ id, name: project.bo_premise_address || 'Project folder' }]);
    })();
  }, [project]);

  const current = stack[stack.length - 1];
  useEffect(() => {
    if (!current) return;
    let live = true;
    (async () => {
      setBusy(true); setErr('');
      try {
        const me = await whoAmI();
        const d = await api('/api/storage-list', { user_id: me.email, user_uuid: me.uuid, folder_id: current.id });
        if (live) setItems((d.items || []).sort((a, b) => (b.folder - a.folder) || String(a.name).localeCompare(String(b.name))));
      } catch (e) { if (live) setErr(e.message); }
      if (live) setBusy(false);
    })();
    return () => { live = false; };
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [picked, setPicked] = useState([]);          // ids ticked in this folder, in the order ticked
  useEffect(() => { setPicked([]); }, [current?.id]);
  const pdfs = items.filter(isPdfItem);
  const togglePick = (id) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  const chooseMany = async () => {
    setBusy(true); setErr('');
    try {
      const out = [];
      for (let n = 0; n < picked.length; n++) {
        const item = items.find(i => i.id === picked[n]);
        setProgress(`Loading ${n + 1} of ${picked.length}…`);
        out.push({ name: item.name.replace(/(\.pdf)?$/i, '.pdf'), bytes: await downloadPdf(item), folderId: current.id });
      }
      setProgress('');
      onPick(out);
    } catch (e) { setErr(e.message); setBusy(false); setProgress(''); }
  };
  const fromDevice = async (e) => {
    const files = [...(e.target.files || [])]; e.target.value = '';
    if (!files.length) return;
    onPick(await Promise.all(files.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), folderId: rootId }))));
  };

  return (
    <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
      <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>{title}</div>
      <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>Tick one or more PDFs from this project's folder (they go in the order you tick them). Your originals are never changed.</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10, fontSize: 12.5 }}>
        {stack.map((s, i) => (
          <button key={s.id} onClick={() => setStack(stack.slice(0, i + 1))} style={{ background: 'none', border: 'none', color: i === stack.length - 1 ? 'var(--text)' : 'var(--blue)', cursor: 'pointer', padding: 0, fontWeight: i === stack.length - 1 ? 700 : 500 }}>
            {i > 0 ? '› ' : ''}{s.name}
          </button>
        ))}
      </div>
      {busy && <div style={{ color: 'var(--text3)', fontSize: 13, padding: '12px 0' }}>{progress || 'Loading…'}</div>}
      {err && <div style={{ color: '#dc2626', fontSize: 13, padding: '8px 0' }}>{err}</div>}
      {!busy && pdfs.length > 1 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
          <button onClick={() => setPicked(picked.length === pdfs.length ? [] : pdfs.map(i => i.id))} style={{ background: 'transparent', border: 0, color: 'var(--blue)', fontSize: 12, cursor: 'pointer' }}>{picked.length === pdfs.length ? 'Clear all' : 'Select all PDFs'}</button>
        </div>
      )}
      {!busy && items.map(it => {
        const ok = it.folder || isPdfItem(it);
        const n = picked.indexOf(it.id);
        return (
          <button key={it.id} disabled={!ok} onClick={() => (it.folder ? setStack([...stack, { id: it.id, name: it.name }]) : togglePick(it.id))}
            style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, textAlign: 'left', padding: '11px 12px', marginBottom: 6, borderRadius: 10, border: `1px solid ${n >= 0 ? 'var(--blue)' : 'var(--border)'}`, background: n >= 0 ? 'var(--blue-bg)' : 'var(--bg2)', color: ok ? 'var(--text)' : 'var(--text3)', opacity: ok ? 1 : 0.5, cursor: ok ? 'pointer' : 'default', fontSize: 13.5 }}>
            {it.folder ? <span>📁</span> : ok ? <span aria-hidden="true" style={{ width: 20, height: 20, flexShrink: 0, borderRadius: 4, border: `2px solid ${n >= 0 ? 'var(--blue)' : 'var(--text3)'}`, background: n >= 0 ? 'var(--blue)' : 'transparent', color: '#fff', fontSize: 11, lineHeight: '16px', textAlign: 'center', fontWeight: 700 }}>{n >= 0 ? n + 1 : ''}</span> : <span>📄</span>}
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</span>
            {!ok && <span style={{ fontSize: 11 }}>PDF only</span>}
          </button>
        );
      })}
      {!busy && !err && items.length === 0 && <div style={{ color: 'var(--text3)', fontSize: 13 }}>This folder is empty.</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <input ref={fileRef} type="file" accept="application/pdf" multiple style={{ display: 'none' }} onChange={fromDevice} />
        {picked.length > 0 && <button onClick={chooseMany} disabled={busy} style={btn(true)}>Add {picked.length} selected</button>}
        <button onClick={() => fileRef.current?.click()} style={btn()}>From this device</button>
        <button onClick={onCancel} style={btn()}>Cancel</button>
      </div>
    </div>
  );
}

const btn = (primary) => ({
  padding: '9px 16px', borderRadius: 99, fontSize: 13, fontWeight: 600, cursor: 'pointer',
  border: primary ? 'none' : '1px solid var(--border)', background: primary ? 'var(--blue)' : 'var(--bg2)', color: primary ? '#fff' : 'var(--text)',
});

// ── Marking where the signature's own line is ─────────────────────────────────
function BaselineDialog({ src, initial, onSave, onCancel }) {
  const [b, setB] = useState(initial ?? 0.7);
  const boxRef = useRef(null);
  const setFromEvent = (e) => {
    const r = boxRef.current.getBoundingClientRect();
    setB(Math.min(0.98, Math.max(0.02, (e.clientY - r.top) / r.height)));
  };
  return (
    <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ background: 'var(--bg)', borderRadius: 14, padding: 18, width: '100%', maxWidth: 420 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Mark your signature's line</div>
        <div style={{ fontSize: 12.5, color: 'var(--text3)', marginBottom: 10 }}>Drag the red line to the bottom of your writing, where it would sit on the line of a page. Loops and tails that drop below stay below. You only do this once.</div>
        <div ref={boxRef} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFromEvent(e); }} onPointerMove={(e) => { if (e.buttons) setFromEvent(e); }}
          style={{ position: 'relative', background: '#fff', border: '1px solid var(--border)', borderRadius: 8, touchAction: 'none', userSelect: 'none' }}>
          <img src={src} alt="Your signature" draggable={false} style={{ display: 'block', width: '100%', pointerEvents: 'none' }} />
          <div style={{ position: 'absolute', left: 0, right: 0, top: `${b * 100}%`, height: 0, borderTop: '2px solid #dc2626' }} />
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
          <button onClick={() => setB(Math.max(0.02, b - 0.01))} style={btn()}>▲</button>
          <button onClick={() => setB(Math.min(0.98, b + 0.01))} style={btn()}>▼</button>
          <div style={{ flex: 1 }} />
          <button onClick={onCancel} style={btn()}>Cancel</button>
          <button onClick={() => onSave(b)} style={btn(true)}>Save</button>
        </div>
      </div>
    </div>
  );
}

// ── One page: picture of it plus a layer you draw on ──────────────────────────
function PageView({ zoom = 1, pdfDoc, index, tool, marks, sigSrc, sigAspect, sigBaseline, onDrawSignature, onTapText, onRemoveMark, onUpdateMark }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [dims, setDims] = useState({ w: 0, h: 0, wPt: 1, hPt: 1 });
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    let cancelled = false; let task = null;
    (async () => {
      try {
        const page = await pdfDoc.getPage(index + 1);
        const cssW = Math.min(wrapRef.current?.parentElement?.clientWidth || 600, 1100) * zoom;
        const base = page.getViewport({ scale: 1 });
        const scale = cssW / base.width;
        let dpr = Math.min(window.devicePixelRatio || 1, 2);
        // A very large canvas fails on phones and tablets, so draw it a little less sharp rather than not at all
        const px = (cssW * dpr) * (base.height * scale * dpr);
        if (px > 16e6) dpr = Math.max(0.5, dpr * Math.sqrt(16e6 / px));
        const vp = page.getViewport({ scale: scale * dpr });
        const c = canvasRef.current; if (!c || cancelled) return;
        c.width = vp.width; c.height = vp.height; c.style.width = `${cssW}px`; c.style.height = `${base.height * scale}px`;
        setDims({ w: cssW, h: base.height * scale, wPt: base.width, hPt: base.height });
        task = page.render({ canvasContext: c.getContext('2d'), viewport: vp });
        await task.promise;
      } catch { /* render cancelled */ }
    })();
    return () => { cancelled = true; try { task?.cancel(); } catch { /* ignore */ } };
  }, [pdfDoc, index, zoom]);

  const pos = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { u: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), v: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e) => {
    if (tool === 'sign') { e.currentTarget.setPointerCapture(e.pointerId); const p = pos(e); setDraft({ u1: p.u, u2: p.u, v1: p.v, v2: p.v }); }
  };
  const move = (e) => { if (draft) { const p = pos(e); setDraft({ ...draft, u2: p.u, v2: p.v }); } };
  const up = () => {
    if (draft) {
      if (Math.abs(draft.u2 - draft.u1) > 0.04) onDrawSignature({ u1: draft.u1, u2: draft.u2, v: (draft.v1 + draft.v2) / 2 });
      setDraft(null);
    }
  };
  const tap = (e) => { if (tool === 'text') { const p = pos(e); onTapText({ u: p.u, v: p.v }); } };

  // Move a placed signature by dragging it, or make it wider or narrower with the corner handle (keeps its shape)
  const dragRef = useRef(null);
  const startDrag = (e, m, mode) => {
    e.stopPropagation(); e.preventDefault();
    const r = wrapRef.current.getBoundingClientRect();
    dragRef.current = { mode, id: m.id, r, left0: Math.min(m.u1, m.u2), startX: e.clientX, startY: e.clientY, orig: { u1: m.u1, u2: m.u2, v: m.v } };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e) => {
    const d = dragRef.current; if (!d) return;
    e.stopPropagation();
    if (d.mode === 'size') {
      const w = Math.min(1 - d.left0, Math.max(0.03, (e.clientX - d.r.left) / d.r.width - d.left0));
      onUpdateMark?.(d.id, { u1: d.left0, u2: d.left0 + w });
    } else {
      const lo = Math.min(d.orig.u1, d.orig.u2); const hi = Math.max(d.orig.u1, d.orig.u2);
      const du = Math.min(1 - hi, Math.max(-lo, (e.clientX - d.startX) / d.r.width));
      const dv = Math.min(1 - d.orig.v, Math.max(-d.orig.v, (e.clientY - d.startY) / d.r.height));
      onUpdateMark?.(d.id, { u1: d.orig.u1 + du, u2: d.orig.u2 + du, v: d.orig.v + dv });
    }
  };
  const endDrag = () => { dragRef.current = null; };

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: dims.w || '100%', margin: '0 auto', boxShadow: '0 1px 6px rgba(0,0,0,0.25)', background: '#fff' }}>
      <canvas ref={canvasRef} style={{ display: 'block' }} />
      <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)} onClick={tap}
        style={{ position: 'absolute', inset: 0, touchAction: tool === 'sign' ? 'none' : 'auto', cursor: tool === 'view' ? 'default' : 'crosshair' }}>
        {marks.map(m => {
          if (m.type === 'signature' && sigSrc && dims.w) {
            const b = signatureBox({ u1: m.u1, u2: m.u2, v: m.v, baseline: sigBaseline ?? 0.7, aspect: sigAspect, displayW: dims.w, displayH: dims.h });
            return (
              <div key={m.id} onPointerDown={(e) => startDrag(e, m, 'move')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} title="Drag to move"
                style={{ position: 'absolute', left: `${b.u * 100}%`, top: `${b.vTop * 100}%`, width: `${b.widthU * 100}%`, height: `${b.heightV * 100}%`, outline: '1px dashed rgba(37,99,235,0.6)', cursor: 'move', touchAction: 'none' }}>
                <img src={sigSrc} alt="" draggable={false} style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }} />
                <button onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onRemoveMark(m.id); }} aria-label="Remove" style={removeStyle}>✕</button>
                <div onPointerDown={(e) => startDrag(e, m, 'size')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} title="Drag to resize" aria-label="Resize signature"
                  style={{ position: 'absolute', right: -9, bottom: -9, width: 20, height: 20, borderRadius: 5, background: '#2563eb', border: '2px solid #fff', cursor: 'nwse-resize', touchAction: 'none', boxShadow: '0 1px 4px rgba(0,0,0,0.4)' }} />
              </div>
            );
          }
          if (m.type === 'text' && dims.w) {
            const px = (m.size || 11) * (dims.w / dims.wPt);
            return (
              <div key={m.id} style={{ position: 'absolute', left: `${m.u * 100}%`, top: `${m.v * 100}%`, transform: 'translateY(-0.8em)', fontFamily: 'Helvetica, Arial, sans-serif', fontSize: px, lineHeight: 1, color: '#000', whiteSpace: 'nowrap', outline: '1px dashed rgba(37,99,235,0.6)' }}>
                {m.text}
                <button onClick={(e) => { e.stopPropagation(); onRemoveMark(m.id); }} aria-label="Remove" style={removeStyle}>✕</button>
              </div>
            );
          }
          return null;
        })}
        {draft && <div style={{ position: 'absolute', left: `${Math.min(draft.u1, draft.u2) * 100}%`, width: `${Math.abs(draft.u2 - draft.u1) * 100}%`, top: `${((draft.v1 + draft.v2) / 2) * 100}%`, borderTop: '2px solid #2563eb' }} />}
      </div>
    </div>
  );
}
const removeStyle = { position: 'absolute', top: -10, right: -10, width: 22, height: 22, borderRadius: '50%', border: 'none', background: '#dc2626', color: '#fff', fontSize: 11, cursor: 'pointer', lineHeight: 1, padding: 0 };

// ── A small picture of one page for the side rail (drawn only when it scrolls into view) ──
function Thumb({ pdfDoc, index, w }) {
  const ref = useRef(null);
  const boxRef = useRef(null);
  const [seen, setSeen] = useState(false);
  const [h, setH] = useState(Math.round(w * 1.414));
  useEffect(() => {
    const el = boxRef.current; if (!el) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return undefined;
    let cancelled = false; let task = null;
    (async () => {
      try {
        const page = await pdfDoc.getPage(index + 1);
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const vp = page.getViewport({ scale: (w / base.width) * dpr });
        const c = ref.current; if (!c || cancelled) return;
        c.width = vp.width; c.height = vp.height; c.style.width = `${w}px`; c.style.height = `${vp.height / dpr}px`;
        setH(Math.round(vp.height / dpr));
        task = page.render({ canvasContext: c.getContext('2d'), viewport: vp });
        await task.promise;
      } catch { /* render cancelled */ }
    })();
    return () => { cancelled = true; try { task?.cancel(); } catch { /* ignore */ } };
  }, [seen, pdfDoc, index, w]);
  return <div ref={boxRef} style={{ width: w, minHeight: h, background: '#fff', lineHeight: 0 }}><canvas ref={ref} style={{ display: 'block' }} /></div>;
}

// ── Where should an added document go? (same choices as the notice screen) ──
const INSERT_OPTIONS = [
  { value: 'after_last', label: 'After last page' },
  { value: 'after_current', label: 'After current page' },
  { value: 'after_first', label: 'After first page' },
  { value: 'after_number', label: 'After page…' },
];
function PositionDialog({ name, currentIdx, total, onConfirm, onCancel }) {
  const [mode, setMode] = useState('after_last');
  const [num, setNum] = useState('');
  const go = () => {
    let at = total;
    if (mode === 'after_current') at = currentIdx + 1;
    else if (mode === 'after_first') at = 1;
    else if (mode === 'after_number') { const n = Number.parseInt(num, 10); at = Number.isFinite(n) ? Math.max(0, Math.min(total, n)) : total; }
    onConfirm(at);
  };
  return (
    <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 30, padding: 16 }}>
      <div style={{ background: '#161820', border: '1px solid #2a2d3a', borderRadius: 12, padding: 24, width: 380, maxWidth: '100%' }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: '#f1f5f9', marginBottom: 4 }}>Add document</div>
        <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>Insert position</div>
        {INSERT_OPTIONS.map(o => (
          <label key={o.value} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#94a3b8', marginBottom: 8, cursor: 'pointer' }}>
            <input type="radio" name="insertMode" checked={mode === o.value} onChange={() => setMode(o.value)} style={{ accentColor: '#3b82f6' }} />
            {o.label}{o.value === 'after_current' ? ` (page ${currentIdx + 1})` : ''}
          </label>
        ))}
        {mode === 'after_number' && <input type="number" min={0} max={total} value={num} onChange={e => setNum(e.target.value)} placeholder={`0–${total}`} autoFocus
          style={{ marginLeft: 24, width: 80, padding: '4px 8px', background: '#1e2130', border: '1px solid #334155', borderRadius: 4, color: '#e2e8f0', fontSize: 13 }} />}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button onClick={onCancel} style={dBtn('ghost')}>Cancel</button>
          <button onClick={go} style={dBtn('primary')}>Insert</button>
        </div>
      </div>
    </div>
  );
}
const dBtn = (kind, off) => ({
  padding: '8px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.5 : 1,
  border: kind === 'ghost' ? '1px solid #2a2d3a' : 'none',
  background: kind === 'primary' ? '#3b82f6' : kind === 'danger' ? '#b91c1c' : 'transparent',
  color: kind === 'ghost' ? '#94a3b8' : '#fff',
});

// ── The editor ────────────────────────────────────────────────────────────────
export default function PdfEditor({ project, onClose, onOpenComposer }) {
  const [stage, setStage] = useState('pick');          // pick | edit | saved
  const [adding, setAdding] = useState(false);
  const [sources, setSources] = useState({});          // id -> bytes
  const [docs, setDocs] = useState({});                // id -> pdf.js document
  const [names, setNames] = useState({});
  const [firstId, setFirstId] = useState(null);
  const [saveFolderId, setSaveFolderId] = useState(null);
  const [pages, setPages] = useState([]);              // [{key,source,index}]
  const [marks, setMarks] = useState([]);              // [{id,pageKey,type,...}]
  const [tool, setTool] = useState('view');
  const [sig, setSig] = useState({ loading: true, src: '', bytes: null, aspect: 0.4, baseline: null, firmId: null });
  const [askBaseline, setAskBaseline] = useState(false);
  const [textAt, setTextAt] = useState(null);          // { pageKey,u,v }
  const [textValue, setTextValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [split, setSplit] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const lastPicked = useRef(null);
  const [viewKeys, setViewKeys] = useState([null, null]);   // page key shown in the left / right pane
  const [activePane, setActivePane] = useState(0);
  const [zooms, setZooms] = useState([1, 1]);                // zoom of the left / right pane, each on its own
  const ZSTEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
  const stepZoom = (side, dir) => setZooms(z => {
    const cur = z[side]; const i = ZSTEPS.findIndex(x => x >= cur - 0.001);
    const next = ZSTEPS[Math.min(ZSTEPS.length - 1, Math.max(0, (dir > 0 ? (ZSTEPS[i] > cur + 0.001 ? i : i + 1) : i - 1)))];
    const n = [...z]; n[side] = next; return n;
  });
  const setZoom = (side, v) => setZooms(z => { const n = [...z]; n[side] = v; return n; });
  const [pendingAdd, setPendingAdd] = useState(null);       // a document picked from the folder, waiting for its position
  const [mobileOpen, setMobileOpen] = useState(false);      // phone: page list or the page itself
  const [winW, setWinW] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);
  useEffect(() => {
    const on = () => setWinW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const narrow = winW < 700;
  const canSplit = winW >= 900;
  const [result, setResult] = useState(null);          // { name, b64, saved, folderNote }

  // The saved signature (Settings) and where its line is
  useEffect(() => {
    (async () => {
      try {
        const { data } = await sb.from('firm_settings').select('*').limit(1).maybeSingle();
        const uuid = await getCurrentUserUuid();
        let baseline = data?.signature_baseline ?? null;
        if (baseline == null) { try { const v = localStorage.getItem(`nora.sigBaseline.${uuid}`); if (v != null) baseline = Number(v); } catch { /* ignore */ } }
        const raw = data?.signature_b64;
        if (!raw) { setSig(s => ({ ...s, loading: false, baseline })); return; }
        const bytes = base64ToBytes(raw);
        const kind = imageKind(bytes);
        const src = String(raw).startsWith('data:') ? raw : `data:image/${kind === 'jpg' ? 'jpeg' : 'png'};base64,${raw}`;
        const img = new Image();
        img.onload = () => setSig({ loading: false, src, bytes, aspect: img.naturalHeight / img.naturalWidth, baseline, firmId: data.id, uuid });
        img.onerror = () => setSig(s => ({ ...s, loading: false }));
        img.src = src;
      } catch { setSig(s => ({ ...s, loading: false })); }
    })();
  }, []);

  // Keep both panes pointing at pages that still exist
  useEffect(() => {
    if (!pages.length) return;
    const has = (k) => pages.some(p => p.key === k);
    setViewKeys(([a, b]) => {
      const na = has(a) ? a : pages[0].key;
      const nb = has(b) ? b : (pages[Math.min(1, pages.length - 1)].key);
      return na === a && nb === b ? [a, b] : [na, nb];
    });
  }, [pages]);
  useEffect(() => { if (!canSplit && split) setSplit(false); }, [canSplit, split]);

  const firstRef = useRef(null);
  const insertDoc = useCallback(async ({ name, bytes, folderId }, position) => {
    const id = uid();
    try {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      setSources(s => ({ ...s, [id]: bytes }));
      setDocs(d => ({ ...d, [id]: doc }));
      setNames(n => ({ ...n, [id]: name }));
      const added = Array.from({ length: doc.numPages }, (_, i) => ({ key: uid(), source: id, index: i }));
      setPages(p => { const at = Math.min(Math.max(position ?? p.length, 0), p.length); return [...p.slice(0, at), ...added, ...p.slice(at)]; });
      setViewKeys(v => (activePane === 1 && split ? [v[0], added[0].key] : [added[0].key, v[1]]));
      if (!firstRef.current) { firstRef.current = id; setFirstId(id); setSaveFolderId(folderId); }
      setStage('edit'); setAdding(false); setPendingAdd(null); setError('');
      return added.length;
    } catch (e) { setError(`Could not open ${name}: ${e.message}`); setAdding(false); setPendingAdd(null); return 0; }
  }, [activePane, split]);
  // Several documents go in one after another from the chosen place, in the order they were ticked
  const insertMany = useCallback(async (items, position) => {
    let at = position;
    for (const it of items) { const n = await insertDoc(it, at); if (at != null) at += n; }
  }, [insertDoc]);
  // The first document opens straight away; any later one asks where it should go.
  const addSource = useCallback((picked) => {
    const items = Array.isArray(picked) ? picked : [picked];
    if (!items.length) return;
    if (firstRef.current) { setPendingAdd(items); setAdding(false); } else insertMany(items, 0);
  }, [insertMany]);

  const movePage = (i, d) => setPages(p => { const n = [...p]; const j = i + d; if (j < 0 || j >= n.length) return p; [n[i], n[j]] = [n[j], n[i]]; return n; });
  // Remove one or more pages. The pane that was showing a removed page moves on to the page that now sits at the same
  // place, so deleting page 28 leaves you looking at what used to be page 29.
  const deleteKeys = (keys) => {
    const gone = new Set(keys);
    const left = pages.filter(x => !gone.has(x.key));
    if (!left.length) { alert('A PDF needs at least one page.'); return false; }
    const after = (oldKey) => {
      if (!gone.has(oldKey)) return oldKey;
      const i = pages.findIndex(x => x.key === oldKey);
      const newIdx = Math.min(left.length - 1, i - pages.slice(0, i).filter(x => gone.has(x.key)).length);
      return left[Math.max(0, newIdx)].key;
    };
    setViewKeys(v => [after(v[0]), after(v[1] || v[0])]);
    setPages(left);
    setMarks(m => m.filter(x => !gone.has(x.pageKey)));
    setSelected(new Set());
    return true;
  };
  const deletePage = (i) => { deleteKeys([pages[i].key]); };
  const toggleSelect = (key, shift) => {
    setSelected(prev => {
      const n = new Set(prev);
      const i = pages.findIndex(x => x.key === key);
      const j = lastPicked.current == null ? -1 : pages.findIndex(x => x.key === lastPicked.current);
      if (shift && j >= 0) { const [a, b] = i < j ? [i, j] : [j, i]; for (let k = a; k <= b; k++) n.add(pages[k].key); }
      else if (n.has(key)) n.delete(key); else n.add(key);
      return n;
    });
    lastPicked.current = key;
  };

  const needSignature = () => {
    if (!sig.src) { alert('You have not saved a signature yet. Add one in Settings → Firm (Upload signature image), then come back.'); return false; }
    return true;
  };
  const chooseTool = (t) => { if (t === 'sign' && !needSignature()) return; setTool(tool === t ? 'view' : t); };

  const drawSignature = (pageKey, line) => {
    setMarks(m => [...m, { id: uid(), pageKey, type: 'signature', ...line }]);
    if (sig.baseline == null) setAskBaseline(true);
  };
  const saveBaseline = async (b) => {
    setSig(s => ({ ...s, baseline: b })); setAskBaseline(false);
    try { localStorage.setItem(`nora.sigBaseline.${sig.uuid}`, String(b)); } catch { /* ignore */ }
    if (sig.firmId) { try { await sb.from('firm_settings').update({ signature_baseline: b }).eq('id', sig.firmId); } catch { /* column may not exist yet: the device copy is used */ } }
  };

  const todayText = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const confirmText = () => {
    if (textValue.trim() && textAt) setMarks(m => [...m, { id: uid(), pageKey: textAt.pageKey, type: 'text', u: textAt.u, v: textAt.v, text: textValue.trim(), size: 11 }]);
    setTextAt(null); setTextValue(''); setTool('view');
  };

  const [saveName, setSaveName] = useState(null);   // the name box before saving; null = closed
  const defaultName = () => `${(names[firstId] || 'Document.pdf').replace(/\.pdf$/i, '')} - ${marks.some(m => m.type === 'signature') ? 'signed' : 'edited'}.pdf`;
  const save = async (chosen) => {
    setSaveName(null);
    setBusy(true); setError('');
    try {
      const order = pages.map(p => p.key);
      const bytes = await buildEditedPdf({
        sources, pages: pages.map(p => ({ source: p.source, index: p.index })),
        marks: marks.map(m => ({ ...m, page: order.indexOf(m.pageKey) })).filter(m => m.page >= 0),
        signature: sig.bytes ? { bytes: sig.bytes, baseline: sig.baseline ?? 0.7 } : null,
      });
      let name = String(chosen || defaultName()).replace(/[\\/:*?"<>|]/g, '-').trim();
      if (!/\.pdf$/i.test(name)) name += '.pdf';
      const b64 = bytesToBase64(bytes);
      let saved = false; let note = '';
      if (saveFolderId) {
        try {
          const me = await whoAmI();
          const done = await saveToFolder(me, saveFolderId, name, bytes, b64);
          saved = true;
          if (done.name && done.name !== name) { note = `A file called ${name} was already there, so this one was saved as ${done.name}.`; name = done.name; }
        } catch (e) { note = `Could not save to the project folder (${e.message}). You can still download it or email it.`; }
      } else note = 'No folder to save into.';
      setResult({ name, b64, saved, note, size: bytes.length });
      setStage('saved');
    } catch (e) { setError(`Could not build the PDF: ${e.message}`); }
    setBusy(false);
  };

  const download = () => {
    const blob = new Blob([base64ToBytes(result.b64)], { type: 'application/pdf' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = result.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const emailIt = () => {
    const att = { name: result.name, type: 'application/pdf', data: result.b64 };
    onClose();
    onOpenComposer?.({ mode: 'compose', projectId: project?.id, subject: result.name.replace(/\.pdf$/i, ''), attachments: [att] });
  };
  const tryClose = () => { if (stage === 'edit' && marks.length && !window.confirm('Close without saving? Your changes will be lost.')) return; onClose(); };

  const pageMarks = useCallback((key) => marks.filter(m => m.pageKey === key), [marks]);

  const curSide = split ? activePane : 0;
  const curKey = viewKeys[curSide];
  const curIdx = Math.max(0, pages.findIndex(x => x.key === curKey));
  const allSel = pages.length > 0 && selected.size === pages.length;

  const pageCard = (p, i) => {
    const sel = selected.has(p.key);
    const inLeft = viewKeys[0] === p.key; const inRight = split && viewKeys[1] === p.key;
    const edge = inRight ? '#22c55e' : inLeft ? '#3b82f6' : sel ? '#64748b' : '#2a2d3a';
    const open = () => { setViewKeys(v => (curSide === 1 ? [v[0], p.key] : [p.key, v[1]])); if (narrow) setMobileOpen(true); };
    return (
      <div key={p.key} onClick={open} style={{ position: 'relative', display: 'flex', gap: 9, padding: 8, marginBottom: 8, background: inLeft || inRight ? '#1a2340' : '#191c26', border: `1px solid ${edge}`, borderRadius: 7, cursor: 'pointer', alignItems: narrow ? 'center' : 'flex-start' }}>
        <input type="checkbox" checked={sel} onClick={e => { e.stopPropagation(); toggleSelect(p.key, e.shiftKey); }} onChange={() => {}} aria-label={`Select page ${i + 1}`}
          style={{ marginTop: narrow ? 0 : 3, width: narrow ? 20 : 14, height: narrow ? 20 : 14, flexShrink: 0, accentColor: '#3b82f6', cursor: 'pointer' }} />
        <div style={{ width: 48, flexShrink: 0, borderRadius: 2, overflow: 'hidden', background: '#fff' }}><Thumb pdfDoc={docs[p.source]} index={p.index} w={48} /></div>
        <div style={{ minWidth: 0, paddingTop: 2, flex: 1 }}>
          <div style={{ fontSize: 12, color: '#e2e8f0', fontWeight: inLeft || inRight ? 600 : 500 }}>Page {i + 1}{marks.some(m => m.pageKey === p.key) ? ' ✎' : ''}</div>
          <div title={names[p.source]} style={{ marginTop: 5, fontSize: 10, color: '#64748b', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{names[p.source]}</div>
        </div>
      </div>
    );
  };

  const sidebarHead = (
    <div style={{ padding: 10, borderBottom: '1px solid #2a2d3a' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{pages.length} pages</span>
        <button onClick={() => setSelected(allSel ? new Set() : new Set(pages.map(x => x.key)))} disabled={!pages.length} style={{ background: 'transparent', border: 0, color: '#93c5fd', fontSize: 11, cursor: 'pointer' }}>{allSel ? 'Clear all' : 'Select all'}</button>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button onClick={() => setAdding(true)} style={{ ...dBtn('ghost'), padding: '6px 8px', flex: 1, fontSize: 11 }}>+ Attach PDF</button>
        <button onClick={() => { if (selected.size && window.confirm(`Delete ${selected.size} selected page${selected.size === 1 ? '' : 's'} from the PDF?`)) deleteKeys([...selected]); }} disabled={!selected.size}
          style={{ ...dBtn('danger', !selected.size), padding: '6px 8px', flex: 1, fontSize: 11 }}>Delete {selected.size || ''}</button>
      </div>
    </div>
  );

  const paneView = (side) => {
    const key = viewKeys[side];
    const i = pages.findIndex(x => x.key === key);
    const p = pages[i];
    if (!p) return null;
    const go = (j) => setViewKeys(v => (side ? [v[0], pages[j].key] : [pages[j].key, v[1]]));
    return (
      <div key={side} onPointerDown={() => setActivePane(side)} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, outline: split && activePane === side ? `2px solid ${side ? '#22c55e' : '#3b82f6'}` : 'none', outlineOffset: 2 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#1f2937', fontSize: 12, padding: '0 0 6px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, marginRight: 4 }}>Page {i + 1} of {pages.length}</span>
          <button onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous page" style={miniBtn}>◀</button>
          <button onClick={() => go(i + 1)} disabled={i === pages.length - 1} aria-label="Next page" style={miniBtn}>▶</button>
          <span style={{ width: 8 }} />
          <button onClick={() => stepZoom(side, -1)} disabled={zooms[side] <= ZSTEPS[0]} aria-label="Zoom out" style={{ ...miniBtn, minWidth: 30, fontSize: 15 }}>−</button>
          <span style={{ minWidth: 38, textAlign: 'center' }}>{Math.round(zooms[side] * 100)}%</span>
          <button onClick={() => stepZoom(side, 1)} disabled={zooms[side] >= ZSTEPS[ZSTEPS.length - 1]} aria-label="Zoom in" style={{ ...miniBtn, minWidth: 30, fontSize: 15 }}>+</button>
          <button onClick={() => setZoom(side, 1)} style={miniBtn}>Fit width</button>
          <button onClick={() => setZoom(side, 2)} style={miniBtn}>200%</button>
        </div>
        <div onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); stepZoom(side, e.deltaY < 0 ? 1 : -1); } }} style={{ flex: 1, overflow: 'auto', paddingBottom: 90, touchAction: 'pan-x pan-y pinch-zoom' }}>
          <PageView key={`${p.key}-${split ? 's' : 'o'}-${narrow ? 'n' : 'w'}`} zoom={zooms[side]} pdfDoc={docs[p.source]} index={p.index} tool={tool} marks={pageMarks(p.key)} sigSrc={sig.src} sigAspect={sig.aspect} sigBaseline={sig.baseline}
            onDrawSignature={(line) => drawSignature(p.key, line)} onTapText={(at) => { setTextAt({ pageKey: p.key, ...at }); setTextValue(''); }}
            onRemoveMark={(id) => setMarks(m => m.filter(x => x.id !== id))} onUpdateMark={(id, patch) => setMarks(m => m.map(x => (x.id === id ? { ...x, ...patch } : x)))} />
        </div>
      </div>
    );
  };

  return createPortal((
    <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: '#0f1117', display: 'flex', flexDirection: 'column', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      '--bg': '#0f1117', '--bg2': '#161820', '--bg3': '#191c26', '--text': '#f1f5f9', '--text2': '#94a3b8', '--text3': '#64748b', '--border': '#2a2d3a', '--blue': '#3b82f6', '--blue-bg': '#1a2340', color: '#f1f5f9' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: 'env(safe-area-inset-top, 0px) 20px 0', minHeight: 52, background: '#161820', borderBottom: '1px solid #2a2d3a', flexShrink: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, overflow: 'hidden' }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: '#f1f5f9', whiteSpace: 'nowrap' }}>PDF editor</span>
          {firstId && <span style={{ fontSize: 12, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{names[firstId]} · saves a copy, original untouched</span>}
        </div>
        <button onClick={tryClose} disabled={busy} style={dBtn('ghost', busy)}>Close</button>
      </div>

      {error && <div style={{ background: '#451a1a', color: '#fecaca', padding: '8px 14px', fontSize: 13 }}>{error}</div>}

      {stage === 'pick' && <Picker project={project} title="Open a document" onPick={addSource} onCancel={onClose} />}

      {stage === 'edit' && (
        <>
          <div style={{ display: 'flex', gap: 8, padding: '8px 14px', borderBottom: '1px solid #2a2d3a', overflowX: 'auto', flexShrink: 0, background: '#13151e' }}>
            <button onClick={() => chooseTool('sign')} style={{ ...dBtn(tool === 'sign' ? 'primary' : 'ghost'), whiteSpace: 'nowrap' }}>✍ Signature</button>
            <button onClick={() => chooseTool('text')} style={{ ...dBtn(tool === 'text' ? 'primary' : 'ghost'), whiteSpace: 'nowrap' }}>T Text / date</button>
            {sig.src && <button onClick={() => setAskBaseline(true)} style={{ ...dBtn('ghost'), whiteSpace: 'nowrap' }}>Signature line</button>}
            {canSplit && <button onClick={() => setSplit(v => !v)} style={{ ...dBtn(split ? 'primary' : 'ghost'), whiteSpace: 'nowrap' }}>{split ? '▣ Split on' : '▥ Split'}</button>}
          </div>
          {tool === 'sign' && <div style={{ padding: '6px 14px', fontSize: 12.5, background: '#1a2340', color: '#93c5fd' }}>Draw a line where the signature should sit. Then drag the blue corner to make it bigger or smaller, drag the signature to move it, or tap ✕ to remove it.</div>}
          {tool === 'text' && <div style={{ padding: '6px 14px', fontSize: 12.5, background: '#1a2340', color: '#93c5fd' }}>Tap where the text should start.</div>}

          {narrow ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              {!mobileOpen ? (
                <>
                  {sidebarHead}
                  <div style={{ flex: 1, overflowY: 'auto', padding: 10, paddingBottom: 90 }}>{pages.map(pageCard)}</div>
                </>
              ) : (
                <>
                  <div style={{ padding: '8px 14px', borderBottom: '1px solid #2a2d3a', flexShrink: 0 }}><button onClick={() => setMobileOpen(false)} style={dBtn('ghost')}>← Pages</button></div>
                  <div style={{ flex: 1, background: '#d1d5db', padding: 6, display: 'flex', minHeight: 0 }}>{paneView(0)}</div>
                </>
              )}
            </div>
          ) : (
            <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
              <aside style={{ width: 230, background: '#13151e', borderRight: '1px solid #2a2d3a', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
                {sidebarHead}
                <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>{pages.map(pageCard)}</div>
              </aside>
              <main style={{ flex: 1, minWidth: 0, background: '#d1d5db', display: 'flex', gap: 12, padding: 12, overflow: 'hidden' }}>
                {(split ? [0, 1] : [0]).map(paneView)}
              </main>
            </div>
          )}

          <button onClick={() => setSaveName(defaultName())} disabled={busy} style={{ ...dBtn('primary', busy), position: 'fixed', right: 24, bottom: 'calc(24px + env(safe-area-inset-bottom, 0px))', zIndex: 750, padding: '11px 22px', fontSize: 14, boxShadow: '0 10px 30px rgba(15,23,42,0.35)' }}>
            {busy ? 'Saving…' : 'Save copy →'}
          </button>
        </>
      )}

      {stage === 'saved' && result && (
        <div style={{ padding: 20, overflowY: 'auto' }}>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>{result.saved ? '✓ Saved a copy to the project folder' : 'Your copy is ready'}</div>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 4 }}>{result.name}</div>
          {result.note && <div style={{ fontSize: 13, color: '#b45309', marginBottom: 10 }}>{result.note}</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <button onClick={emailIt} style={btn(true)}>✉ Email it</button>
            <button onClick={download} style={btn()}>Download</button>
            <button onClick={() => setStage('edit')} style={btn()}>Keep editing</button>
            <button onClick={onClose} style={btn()}>Done</button>
          </div>
        </div>
      )}

      {adding && stage !== 'pick' && (
        <div style={{ position: 'absolute', inset: 0, background: '#0f1117', zIndex: 15, display: 'flex', flexDirection: 'column' }}>
          <Picker project={project} title="Add a document" onPick={addSource} onCancel={() => setAdding(false)} />
        </div>
      )}
      {pendingAdd && <PositionDialog name={pendingAdd.length === 1 ? pendingAdd[0].name : `${pendingAdd.length} documents`} currentIdx={curIdx} total={pages.length} onConfirm={(at) => { const items = pendingAdd; setPendingAdd(null); insertMany(items, at); }} onCancel={() => setPendingAdd(null)} />}
      {saveName !== null && (
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 30, padding: 16 }}>
          <div style={{ background: '#161820', border: '1px solid #2a2d3a', borderRadius: 12, padding: 24, width: 440, maxWidth: '100%' }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#f1f5f9', marginBottom: 4 }}>Save a copy</div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 14 }}>{pages.length} page{pages.length === 1 ? '' : 's'}. It is saved into the project folder; the original files are not changed.</div>
            <label htmlFor="pdf-save-name" style={{ fontSize: 12, color: '#64748b' }}>File name</label>
            <input id="pdf-save-name" autoFocus value={saveName} onChange={e => setSaveName(e.target.value)} onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === 'Enter' && saveName.trim()) save(saveName); }}
              style={{ width: '100%', boxSizing: 'border-box', marginTop: 4, padding: '10px 12px', fontSize: 16, borderRadius: 8, border: '1px solid #334155', background: '#1e2130', color: '#f1f5f9' }} />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
              <button onClick={() => setSaveName(null)} style={dBtn('ghost')}>Cancel</button>
              <button onClick={() => save(saveName)} disabled={!saveName.trim()} style={dBtn('primary', !saveName.trim())}>Save</button>
            </div>
          </div>
        </div>
      )}
      {askBaseline && sig.src && <BaselineDialog src={sig.src} initial={sig.baseline} onSave={saveBaseline} onCancel={() => setAskBaseline(false)} />}
      {textAt && (
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: '#161820', border: '1px solid #2a2d3a', borderRadius: 14, padding: 18, width: '100%', maxWidth: 400 }}>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Add text</div>
            <input autoFocus value={textValue} onChange={e => setTextValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') confirmText(); }} placeholder="Type here"
              style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 16, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)' }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <button onClick={() => setTextValue(todayText())} style={btn()}>Today's date</button>
              <div style={{ flex: 1 }} />
              <button onClick={() => { setTextAt(null); setTool('view'); }} style={btn()}>Cancel</button>
              <button onClick={confirmText} style={btn(true)}>Add</button>
            </div>
          </div>
        </div>
      )}
    </div>
  ), document.body);
}
const miniBtn = { padding: '5px 10px', borderRadius: 8, border: 'none', background: '#334155', color: '#e2e8f0', fontSize: 12, cursor: 'pointer' };
