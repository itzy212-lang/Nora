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

// ── Picking a document from the project's folder ──────────────────────────────
function Picker({ project, title, onPick, onCancel }) {
  const [stack, setStack] = useState([]);       // [{id,name}]
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');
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

  const choose = async (item) => {
    setBusy(true); setErr('');
    try { onPick({ name: item.name.replace(/(\.pdf)?$/i, '.pdf'), bytes: await downloadPdf(item), folderId: current.id }); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const fromDevice = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    onPick({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()), folderId: rootId });
  };

  return (
    <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
      <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>{title}</div>
      <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12 }}>Pick a PDF from this project's folder. Your original is never changed.</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10, fontSize: 12.5 }}>
        {stack.map((s, i) => (
          <button key={s.id} onClick={() => setStack(stack.slice(0, i + 1))} style={{ background: 'none', border: 'none', color: i === stack.length - 1 ? 'var(--text)' : 'var(--blue)', cursor: 'pointer', padding: 0, fontWeight: i === stack.length - 1 ? 700 : 500 }}>
            {i > 0 ? '› ' : ''}{s.name}
          </button>
        ))}
      </div>
      {busy && <div style={{ color: 'var(--text3)', fontSize: 13, padding: '12px 0' }}>Loading…</div>}
      {err && <div style={{ color: '#dc2626', fontSize: 13, padding: '8px 0' }}>{err}</div>}
      {!busy && items.map(it => {
        const ok = it.folder || isPdfItem(it);
        return (
          <button key={it.id} disabled={!ok} onClick={() => (it.folder ? setStack([...stack, { id: it.id, name: it.name }]) : choose(it))}
            style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, textAlign: 'left', padding: '11px 12px', marginBottom: 6, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg2)', color: ok ? 'var(--text)' : 'var(--text3)', opacity: ok ? 1 : 0.5, cursor: ok ? 'pointer' : 'default', fontSize: 13.5 }}>
            <span>{it.folder ? '📁' : '📄'}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</span>
            {!ok && <span style={{ fontSize: 11 }}>PDF only</span>}
          </button>
        );
      })}
      {!busy && !err && items.length === 0 && <div style={{ color: 'var(--text3)', fontSize: 13 }}>This folder is empty.</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <input ref={fileRef} type="file" accept="application/pdf" style={{ display: 'none' }} onChange={fromDevice} />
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
function PageView({ zoom = 1, pdfDoc, index, tool, marks, sigSrc, sigAspect, sigBaseline, onDrawSignature, onTapText, onRemoveMark }) {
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

  return (
    <div ref={wrapRef} style={{ position: 'relative', width: dims.w || '100%', margin: '0 auto', boxShadow: '0 1px 6px rgba(0,0,0,0.25)', background: '#fff' }}>
      <canvas ref={canvasRef} style={{ display: 'block' }} />
      <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDraft(null)} onClick={tap}
        style={{ position: 'absolute', inset: 0, touchAction: tool === 'sign' ? 'none' : 'auto', cursor: tool === 'view' ? 'default' : 'crosshair' }}>
        {marks.map(m => {
          if (m.type === 'signature' && sigSrc && dims.w) {
            const b = signatureBox({ u1: m.u1, u2: m.u2, v: m.v, baseline: sigBaseline ?? 0.7, aspect: sigAspect, displayW: dims.w, displayH: dims.h });
            return (
              <div key={m.id} style={{ position: 'absolute', left: `${b.u * 100}%`, top: `${b.vTop * 100}%`, width: `${b.widthU * 100}%`, height: `${b.heightV * 100}%`, outline: '1px dashed rgba(37,99,235,0.6)' }}>
                <img src={sigSrc} alt="" draggable={false} style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }} />
                <button onClick={(e) => { e.stopPropagation(); onRemoveMark(m.id); }} aria-label="Remove" style={removeStyle}>✕</button>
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
  const [insertAt, setInsertAt] = useState(null);           // where an added document goes; null = the end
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

  const insertRef = useRef(null);
  useEffect(() => { insertRef.current = insertAt; }, [insertAt]);

  // Keep both panes pointing at pages that still exist
  useEffect(() => {
    if (!pages.length) return;
    const has = (k) => pages.some(p => p.key === k);
    setViewKeys(([a, b]) => {
      const na = has(a) ? a : pages[0].key;
      const nb = has(b) ? b : (pages[Math.min(1, pages.length - 1)].key);
      return na === a && nb === b ? [a, b] : [na, nb];
    });
    setInsertAt(v => (v == null ? v : Math.min(v, pages.length)));
  }, [pages]);
  useEffect(() => { if (!canSplit && split) setSplit(false); }, [canSplit, split]);

  const addSource = useCallback(async ({ name, bytes, folderId }) => {
    const id = uid();
    try {
      const pdfjs = await loadPdfjs();
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      setSources(s => ({ ...s, [id]: bytes }));
      setDocs(d => ({ ...d, [id]: doc }));
      setNames(n => ({ ...n, [id]: name }));
      const added = Array.from({ length: doc.numPages }, (_, i) => ({ key: uid(), source: id, index: i }));
      setPages(p => { const at = insertRef.current == null ? p.length : Math.min(Math.max(insertRef.current, 0), p.length); return [...p.slice(0, at), ...added, ...p.slice(at)]; });
      if (insertRef.current != null) { insertRef.current += added.length; setInsertAt(insertRef.current); }
      setViewKeys(v => [v[0] || added[0].key, v[1]]);
      if (!firstId) { setFirstId(id); setSaveFolderId(folderId); }
      setStage('edit'); setAdding(false); setError('');
    } catch (e) { setError(`Could not open that PDF: ${e.message}`); setAdding(false); }
  }, [firstId]);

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
    const at = insertAt == null ? null : insertAt - pages.slice(0, insertAt).filter(x => gone.has(x.key)).length;
    setViewKeys(v => [after(v[0]), after(v[1] || v[0])]);
    setPages(left);
    setMarks(m => m.filter(x => !gone.has(x.pageKey)));
    setSelected(new Set());
    setInsertAt(at);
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

  const save = async () => {
    setBusy(true); setError('');
    try {
      const order = pages.map(p => p.key);
      const bytes = await buildEditedPdf({
        sources, pages: pages.map(p => ({ source: p.source, index: p.index })),
        marks: marks.map(m => ({ ...m, page: order.indexOf(m.pageKey) })).filter(m => m.page >= 0),
        signature: sig.bytes ? { bytes: sig.bytes, baseline: sig.baseline ?? 0.7 } : null,
      });
      const base = (names[firstId] || 'Document.pdf').replace(/\.pdf$/i, '');
      const name = `${base} - ${marks.some(m => m.type === 'signature') ? 'signed' : 'edited'}.pdf`;
      const b64 = bytesToBase64(bytes);
      let saved = false; let note = '';
      if (bytes.length <= MAX_UPLOAD_BYTES && saveFolderId) {
        try {
          const me = await whoAmI();
          await uploadDocument(me.uuid, me.email, saveFolderId, name, b64, 'application/pdf');
          saved = true;
        } catch (e) { note = `Could not save to the project folder (${e.message}).`; }
      } else if (!saveFolderId) note = 'No folder to save into.';
      else note = 'This file is too large to save from here. Download it instead.';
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

  return createPortal((
    <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'var(--bg)', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 'calc(10px + env(safe-area-inset-top, 0px)) 14px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg2)', flexShrink: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>PDF editor</div>
          {firstId && <div style={{ fontSize: 11.5, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{names[firstId]} · saves a copy, original untouched</div>}
        </div>
        {stage === 'edit' && <button onClick={save} disabled={busy} style={btn(true)}>{busy ? 'Saving…' : 'Save copy'}</button>}
        <button onClick={tryClose} aria-label="Close" style={{ ...btn(), padding: '9px 13px' }}>✕</button>
      </div>

      {error && <div style={{ background: '#fef2f2', color: '#b91c1c', padding: '8px 14px', fontSize: 13 }}>{error}</div>}

      {stage === 'pick' && <Picker project={project} title="Open a document" onPick={addSource} onCancel={onClose} />}

      {stage === 'edit' && (
        <>
          <div style={{ display: 'flex', gap: 8, padding: '8px 14px', borderBottom: '1px solid var(--border)', overflowX: 'auto', flexShrink: 0 }}>
            <button onClick={() => chooseTool('sign')} style={{ ...btn(tool === 'sign'), whiteSpace: 'nowrap' }}>✍ Signature</button>
            <button onClick={() => chooseTool('text')} style={{ ...btn(tool === 'text'), whiteSpace: 'nowrap' }}>T Text / date</button>
            <button onClick={() => setAdding(true)} style={{ ...btn(), whiteSpace: 'nowrap' }}>＋ Add document</button>
            {canSplit && <button onClick={() => setSplit(v => !v)} style={{ ...btn(split), whiteSpace: 'nowrap' }}>{split ? '▣ Split on' : '▥ Split'}</button>}
            {sig.src && <button onClick={() => setAskBaseline(true)} style={{ ...btn(), whiteSpace: 'nowrap' }}>Signature line</button>}
          </div>
          {selected.size > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 14px', background: '#fef2f2', borderBottom: '1px solid var(--border)', fontSize: 12.5, flexShrink: 0 }}>
              <span style={{ fontWeight: 600 }}>{selected.size} selected</span>
              <span style={{ color: 'var(--text3)' }}>Shift-click a box to pick a range.</span>
              <div style={{ flex: 1 }} />
              <button onClick={() => setSelected(new Set(pages.map(x => x.key)))} style={miniBtnLight}>All</button>
              <button onClick={() => setSelected(new Set())} style={miniBtnLight}>None</button>
              <button disabled={!selected.size} onClick={() => { if (window.confirm(`Remove ${selected.size} page${selected.size === 1 ? '' : 's'} from this PDF? The original files are not changed.`)) deleteKeys([...selected]); }}
                style={{ ...miniBtn, background: '#b91c1c', opacity: selected.size ? 1 : 0.5 }}>Remove selected</button>
            </div>
          )}
          {tool === 'sign' && <div style={{ padding: '6px 14px', fontSize: 12.5, background: 'var(--blue-bg, #eff6ff)', color: 'var(--blue)' }}>Draw a line with your finger where the signature should sit. Drag along the line; it is placed on it. Tap ✕ on a signature to remove it.</div>}
          {tool === 'text' && <div style={{ padding: '6px 14px', fontSize: 12.5, background: 'var(--blue-bg, #eff6ff)', color: 'var(--blue)' }}>Tap where the text should start.</div>}
          <div style={{ flex: 1, display: 'flex', flexDirection: narrow ? 'column' : 'row', minHeight: 0, background: '#475569' }}>
            <div aria-label="Pages" style={narrow
              ? { display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: 2, overflowX: 'auto', padding: '6px 8px', background: 'var(--bg2)', borderBottom: '1px solid var(--border)', flexShrink: 0 }
              : { width: 118, overflowY: 'auto', padding: '8px 10px 80px', background: 'var(--bg2)', borderRight: '1px solid var(--border)', flexShrink: 0 }}>
              {[...pages, null].map((p, i) => {
                const gapOn = (insertAt == null ? pages.length : insertAt) === i;
                const gap = (
                  <button key={`gap${i}`} onClick={() => setInsertAt(i)} title={gapOn ? 'New documents go here' : 'Put new documents here'}
                    style={narrow
                      ? { flexShrink: 0, width: gapOn ? 14 : 8, alignSelf: 'stretch', minHeight: 56, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, display: 'flex', justifyContent: 'center' }
                      : { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: gapOn ? 20 : 12, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: '#ea580c', fontSize: 10, fontWeight: 700 }}>
                    {narrow
                      ? <span style={{ width: gapOn ? 3 : 1, height: '100%', background: gapOn ? '#ea580c' : 'var(--border)', borderRadius: 2 }} />
                      : <><span style={{ flex: 1, height: gapOn ? 3 : 1, background: gapOn ? '#ea580c' : 'var(--border)', borderRadius: 2 }} />{gapOn && <span>add here</span>}<span style={{ flex: 1, height: gapOn ? 3 : 1, background: gapOn ? '#ea580c' : 'var(--border)', borderRadius: 2 }} /></>}
                  </button>
                );
                if (!p) return gap;
                const inLeft = viewKeys[0] === p.key; const inRight = split && viewKeys[1] === p.key;
                const border = selected.has(p.key) ? '#dc2626' : inRight ? '#16a34a' : inLeft ? '#2563eb' : 'var(--border)';
                const hasMarks = marks.some(m => m.pageKey === p.key);
                return [gap, (
                  <button key={p.key} onClick={() => { setViewKeys(v => (activePane === 1 && split ? [v[0], p.key] : [p.key, v[1]])); }} aria-label={`Show page ${i + 1}`}
                    style={{ display: 'block', position: 'relative', flexShrink: 0, padding: 0, border: `2px solid ${border}`, borderRadius: 4, background: '#fff', cursor: 'pointer', overflow: 'hidden', lineHeight: 0 }}>
                    <Thumb pdfDoc={docs[p.source]} index={p.index} w={narrow ? 52 : 86} />
                    <span style={{ position: 'absolute', left: 0, right: 0, bottom: 0, background: 'rgba(15,23,42,0.78)', color: '#fff', fontSize: 10, lineHeight: '14px', textAlign: 'center' }}>{i + 1}{hasMarks ? ' ✎' : ''}</span>
                    <span role="checkbox" aria-checked={selected.has(p.key)} aria-label={`Select page ${i + 1}`} tabIndex={0}
                      onClick={(e) => { e.stopPropagation(); toggleSelect(p.key, e.shiftKey); }}
                      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); toggleSelect(p.key, e.shiftKey); } }}
                      style={{ position: 'absolute', top: 3, left: 3, width: 20, height: 20, borderRadius: 4, border: '2px solid #fff', background: selected.has(p.key) ? '#dc2626' : 'rgba(15,23,42,0.5)', color: '#fff', fontSize: 13, lineHeight: '16px', textAlign: 'center', cursor: 'pointer', boxShadow: '0 0 0 1px rgba(15,23,42,0.4)' }}>{selected.has(p.key) ? '✓' : ''}</span>
                  </button>
                )];
              })}
            </div>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: 10, padding: narrow ? 6 : 12, minHeight: 0 }}>
              {(split ? [0, 1] : [0]).map(side => {
                const key = viewKeys[side];
                const i = pages.findIndex(x => x.key === key);
                const p = pages[i];
                if (!p) return null;
                return (
                  <div key={side} onPointerDown={() => setActivePane(side)} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0, outline: split && activePane === side ? `2px solid ${side ? '#16a34a' : '#2563eb'}` : 'none', outlineOffset: 2, borderRadius: 2 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#e2e8f0', fontSize: 12, padding: '0 0 6px', flexWrap: 'wrap' }}>
                      <span style={{ flex: 1, minWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Page {i + 1} of {pages.length}{p.source !== firstId ? ` · ${names[p.source]}` : ''}</span>
                      <button onClick={() => setViewKeys(v => { const j = Math.max(0, i - 1); return side ? [v[0], pages[j].key] : [pages[j].key, v[1]]; })} disabled={i === 0} aria-label="Previous page" style={miniBtn}>◀</button>
                      <button onClick={() => setViewKeys(v => { const j = Math.min(pages.length - 1, i + 1); return side ? [v[0], pages[j].key] : [pages[j].key, v[1]]; })} disabled={i === pages.length - 1} aria-label="Next page" style={miniBtn}>▶</button>
                      <button onClick={() => movePage(i, -1)} disabled={i === 0} title="Move this page earlier" style={miniBtn}>▲</button>
                      <button onClick={() => movePage(i, 1)} disabled={i === pages.length - 1} title="Move this page later" style={miniBtn}>▼</button>
                      <button onClick={() => deletePage(i)} style={{ ...miniBtn, background: '#7f1d1d' }}>Remove</button>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#e2e8f0', fontSize: 12, paddingBottom: 6 }}>
                      <button onClick={() => stepZoom(side, -1)} disabled={zooms[side] <= ZSTEPS[0]} aria-label="Zoom out" style={{ ...miniBtn, minWidth: 34, fontSize: 16 }}>−</button>
                      <span style={{ minWidth: 42, textAlign: 'center' }}>{Math.round(zooms[side] * 100)}%</span>
                      <button onClick={() => stepZoom(side, 1)} disabled={zooms[side] >= ZSTEPS[ZSTEPS.length - 1]} aria-label="Zoom in" style={{ ...miniBtn, minWidth: 34, fontSize: 16 }}>+</button>
                      <button onClick={() => setZoom(side, 1)} style={miniBtn}>Fit width</button>
                      <button onClick={() => setZoom(side, 2)} style={miniBtn}>200%</button>
                    </div>
                    <div onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); stepZoom(side, e.deltaY < 0 ? 1 : -1); } }} style={{ flex: 1, overflow: 'auto', paddingBottom: 60, touchAction: 'pan-x pan-y pinch-zoom' }}>
                      <PageView key={`${p.key}-${split ? 's' : 'o'}-${winW < 700 ? 'n' : 'w'}`} zoom={zooms[side]} pdfDoc={docs[p.source]} index={p.index} tool={tool} marks={pageMarks(p.key)} sigSrc={sig.src} sigAspect={sig.aspect} sigBaseline={sig.baseline}
                        onDrawSignature={(line) => drawSignature(p.key, line)} onTapText={(at) => { setTextAt({ pageKey: p.key, ...at }); setTextValue(''); }}
                        onRemoveMark={(id) => setMarks(m => m.filter(x => x.id !== id))} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {stage === 'edit' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px calc(10px + env(safe-area-inset-bottom, 0px))', borderTop: '1px solid var(--border)', background: 'var(--bg2)', flexShrink: 0 }}>
          <span style={{ flex: 1, fontSize: 12.5, color: 'var(--text2)' }}>{pages.length} page{pages.length === 1 ? '' : 's'}{marks.length ? ` · ${marks.length} added` : ''}</span>
          <button onClick={save} disabled={busy} style={btn(true)}>{busy ? 'Saving…' : 'Save copy'}</button>
        </div>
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

      {(stage === 'pick' || adding) && stage !== 'pick' && (
        <div style={{ position: 'absolute', inset: 0, background: 'var(--bg)', zIndex: 15, display: 'flex', flexDirection: 'column' }}>
          <Picker project={project} title="Add a document at the orange mark" onPick={addSource} onCancel={() => setAdding(false)} />
        </div>
      )}
      {askBaseline && sig.src && <BaselineDialog src={sig.src} initial={sig.baseline} onSave={saveBaseline} onCancel={() => setAskBaseline(false)} />}
      {textAt && (
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--bg)', borderRadius: 14, padding: 18, width: '100%', maxWidth: 400 }}>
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
const miniBtnLight = { padding: '5px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 12, cursor: 'pointer' };
const miniBtn = { padding: '5px 10px', borderRadius: 8, border: 'none', background: '#334155', color: '#e2e8f0', fontSize: 12, cursor: 'pointer' };
