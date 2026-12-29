import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import ProjectFilePicker from '../email/ProjectFilePicker';
import sb from '../../supabaseClient';
import { getCurrentUserEmail } from '../../utils/getCurrentUserEmail';
import { saveAdjoiningOwners } from '../../utils/adjoiningOwners';
import { noticeFileName } from '../../utils/noticeFileName';
import { uploadDocument } from '../../utils/providers';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { postTrackedLetter } from '../../utils/postTrackedLetter';
import { logDiag } from '../../utils/draftUtils';
import useMyPlan from '../../utils/useMyPlan';
import WalletTopUpModal from '../layout/WalletTopUpModal';
import { MAX_SHEETS, letterPriceBreakdown, formatPounds, splitUkPostcode } from '../../../api/lib/letter-post.js';

// Fixed 2026-09-17, real, confirmed bug reported live with a
// screenshot: the mobile page preview relies on a browser feature,
// not app code — desktop's iframe (unchanged, further down) hands
// off to Chrome/Edge's own built-in PDF viewer via a #page=N
// fragment, which that viewer understands. Mobile browsers don't
// have that same built-in viewer wired up the same way, so the
// iframe just showed the phone's own generic "can't preview this,
// here's an Open button" fallback card instead — exactly what was
// screenshotted. Desktop is untouched; this renders the page as a
// real image via pdf.js instead, which works identically regardless
// of platform since it doesn't depend on any browser's native PDF
// support at all.
//
// Loaded via dynamic import() rather than a static one, and only
// inside this one mobile-only component — pdf.js is a large library
// that every single user would otherwise pay for in the main bundle
// on every page load, including everyone on desktop who never hits
// this code path at all.
let pdfjsLibPromise = null;
function loadPdfjs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist').then(mod => {
      mod.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return mod;
    });
  }
  return pdfjsLibPromise;
}

function MobilePdfPage({ pdfUrl, pageNumber }) {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [error, setError] = useState(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let renderTask = null;
    setRendering(true);
    setError(null);

    (async () => {
      try {
        const pdfjsLib = await loadPdfjs();
        if (cancelled) return;
        const doc = await pdfjsLib.getDocument({ url: pdfUrl }).promise;
        if (cancelled) return;
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;

        const containerWidth = containerRef.current?.clientWidth || 360;
        const baseViewport = page.getViewport({ scale: 1 });
        // Render at device pixel ratio for a sharp result on phone
        // screens, scaled to fill the available width.
        const scale = (containerWidth / baseViewport.width) * (window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale });

        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = '100%';
        canvas.style.height = 'auto';

        renderTask = page.render({ canvasContext: canvas.getContext('2d'), viewport });
        await renderTask.promise;
        if (!cancelled) setRendering(false);
      } catch (err) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          console.warn('[NoticeReviewModal] Mobile PDF page render failed:', err.message);
          setError(err.message || 'Could not render this page.');
          setRendering(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [pdfUrl, pageNumber]);

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', overflow: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 8, boxSizing: 'border-box' }}>
      {rendering && <div style={{ color: '#475569', fontSize: 13, padding: 14 }}>Loading page…</div>}
      {error && <div style={{ color: '#ef4444', fontSize: 13, padding: 14 }}>{error}</div>}
      <canvas ref={canvasRef} style={{ display: rendering || error ? 'none' : 'block', borderRadius: 4, boxShadow: '0 1px 4px rgba(0,0,0,0.2)' }} />
    </div>
  );
}

const INSERT_OPTIONS = [
  { value: 'after_last', label: 'After last page' },
  { value: 'after_current', label: 'After current page' },
  { value: 'after_first', label: 'After first page' },
  { value: 'after_number', label: 'After page…' },
];

// Fixed 2026-09-17, real, confirmed bug reported live: attaching a
// PDF "went through the process" (file picked, Insert tapped) but
// nothing was ever actually added, and the "+ Add page" button then
// stayed permanently disabled afterward. No error alert appeared —
// which rules out anything actually throwing, and points instead at
// a promise that simply never settles either way, same shape as
// several unguarded-hang bugs already found and fixed elsewhere
// tonight (Inbox loading). Three real candidates for that hang here,
// none of which had a timeout: the FileReader read, and the two
// network calls (split-pdf, merge-pdfs-b64) — any one of them
// silently never resolving leaves `generating` stuck true forever,
// which is exactly what a permanently-disabled button (disabled=
// {generating}) looks like from the outside.
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms)),
  ]);
}

function btn(variant, disabled = false) {
  const base = {
    padding: '8px 18px',
    borderRadius: 8,
    fontSize: 13,
    fontWeight: 500,
    cursor: disabled ? 'not-allowed' : 'pointer',
    border: 'none',
    transition: 'all 0.15s',
  };
  if (variant === 'ghost') return { ...base, background: 'transparent', color: '#94a3b8', border: '1px solid #2a2d3a' };
  if (variant === 'primary') return { ...base, background: disabled ? '#1e2130' : '#3b82f6', color: disabled ? '#475569' : '#fff' };
  if (variant === 'success') return { ...base, background: disabled ? '#1e2930' : '#16a34a', color: disabled ? '#64748b' : '#fff' };
  if (variant === 'danger') return { ...base, background: disabled ? '#21171c' : '#7f1d1d', color: disabled ? '#6b4a55' : '#fecaca', border: '1px solid #7f1d1d' };
  return base;
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  // Chunked to avoid call-stack limits from spreading a very large
  // typed array into String.fromCharCode at once (a real risk for
  // the multi-MB files this is built for).
  let binary = '';
  const chunkSize = 32768;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToObjectUrl(b64) {
  return URL.createObjectURL(new Blob([base64ToBytes(b64)], { type: 'application/pdf' }));
}

// Fixed 2026-09-17, real, confirmed bug found via direct evidence:
// a 7.5MB attached PDF failed with "Request Entity Too Large" from
// Vercel's own infrastructure — a fixed ~4.5MB request body limit on
// serverless functions, entirely separate from and not overridable
// by this project's own api.bodyParser.sizeLimit config. No client
// timeout or server maxDuration value fixes this; the payload simply
// can't cross the network as one request once it's over that size.
// Splitting and merging PDFs client-side instead, using pdf-lib
// (already a project dependency, isomorphic — works the same in the
// browser as it already does server-side in split-pdf.js/
// merge-pdfs-b64.js) avoids sending the file over the network for
// this step at all, which is the only fix that actually removes the
// limit rather than working around it.
async function splitPdfClientSide(base64) {
  const { PDFDocument } = await import('pdf-lib');
  const srcDoc = await PDFDocument.load(base64ToBytes(base64), { ignoreEncryption: true });
  const pageCount = srcDoc.getPageCount();
  const pages = [];
  for (let i = 0; i < pageCount; i += 1) {
    const singleDoc = await PDFDocument.create();
    const [copiedPage] = await singleDoc.copyPages(srcDoc, [i]);
    singleDoc.addPage(copiedPage);
    const bytes = await singleDoc.save();
    pages.push({ b64: bytesToBase64(bytes), page_num: i + 1 });
  }
  return pages;
}

async function mergePdfsClientSide(pageList) {
  const { PDFDocument } = await import('pdf-lib');
  const mergedDoc = await PDFDocument.create();
  for (const page of pageList) {
    const srcDoc = await PDFDocument.load(base64ToBytes(page.b64), { ignoreEncryption: true });
    const copiedPages = await mergedDoc.copyPages(srcDoc, srcDoc.getPageIndices());
    copiedPages.forEach(p => mergedDoc.addPage(p));
  }
  const bytes = await mergedDoc.save();
  return bytesToBase64(bytes);
}

function safeFileName(value) {
  return String(value || 'Notice_Pack.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
}

function aoMatches(item, target) {
  if (item?.id && target?.id) return item.id === target.id;
  if (item?.num && target?.num) return item.num === target.num;
  return item?.name === target?.name && (item?.premise || item?.address) === (target?.premise || target?.address);
}

function aoKeyValue(ao) {
  return String(ao?.id || ao?.num || ao?.ao_id || ao?.name || ao?.premise || ao?.address || '');
}

function prepareLegacyNoticeCompletion(packs) {
  // ProjectDetail's existing completion callback expects these legacy names.
  // Supply stable global bindings so every pack retains the correct AO key.
  const keySequence = packs.flatMap(pack => {
    const key = aoKeyValue(pack.ao);
    return [key, key]; // safeguarding lookup, then tenure lookup
  });
  let index = 0;

  globalThis.safeguardingMap = globalThis.safeguardingMap || {};
  globalThis.ak = {
    [Symbol.toPrimitive]() {
      const value = keySequence[Math.min(index, Math.max(0, keySequence.length - 1))] || '';
      index += 1;
      return value;
    },
  };
}

function openNoticeComposer(project, packs) {
  const emails = [...new Set(
    packs
      .map(pack => pack?.ao?.email || pack?.ao?.ao_email || '')
      .filter(Boolean)
      .map(email => String(email).trim())
  )];
  const aoAddresses = packs
    .map(pack => pack?.ao?.premise || pack?.ao?.address || '')
    .filter(Boolean);

  window.dispatchEvent(new CustomEvent('ely:open-project-composer', {
    detail: {
      mode: 'compose',
      projectId: project?.id,
      // Never expose separate adjoining owners to each other in a combined batch.
      to: emails.length === 1 ? emails[0] : '',
      subject: `Party Wall notices — ${project?.bo_premise_address || project?.address || ''}`,
      aoAddresses,
      attachments: packs.map(pack => ({
        name: pack.fileName,
        type: 'application/pdf',
        contentType: 'application/pdf',
        contentBytes: pack.pdf_b64,
        source: 'generated',
      })),
    },
  }));
}

function AttachModal({ currentPageIdx, totalPages, projectId, onConfirm, onClose }) {
  const [file, setFile] = useState(null);
  const [showProjectFiles, setShowProjectFiles] = useState(false);
  const [pickError, setPickError] = useState('');
  const [insertMode, setInsertMode] = useState('after_last');
  const [pageNum, setPageNum] = useState('');
  const fileRef = useRef();

  const handleConfirm = () => {
    if (!file) return;
    let position;
    if (insertMode === 'after_current') position = currentPageIdx;
    else if (insertMode === 'after_first') position = 0;
    else if (insertMode === 'after_number') {
      const parsed = Number.parseInt(pageNum, 10);
      position = Number.isFinite(parsed) ? Math.max(0, Math.min(totalPages - 1, parsed - 1)) : totalPages - 1;
    } else position = totalPages - 1;
    onConfirm({ file, position: Math.max(-1, position) });
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}>
      <div style={{ background: '#161820', border: '1px solid #2a2d3a', borderRadius: 12, padding: 24, width: 380, maxWidth: '92vw' }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: '#f1f5f9', marginBottom: 16 }}>Attach PDF</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <div onClick={() => fileRef.current?.click()} style={{ border: '1.5px dashed #334155', borderRadius: 8, padding: 20, textAlign: 'center', cursor: 'pointer', marginBottom: 16, color: file ? '#e2e8f0' : '#64748b', fontSize: 13 , flex: 1, marginBottom: 0 }}>
            From this computer
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" style={{ display: 'none' }} onChange={e => { setPickError(''); setFile(e.target.files?.[0] || null); }} />
          </div>
          <div onClick={() => setShowProjectFiles(true)} style={{ border: '1.5px dashed #334155', borderRadius: 8, padding: 20, textAlign: 'center', cursor: 'pointer', marginBottom: 16, color: file ? '#e2e8f0' : '#64748b', fontSize: 13 , flex: 1, marginBottom: 0 }}>
            From project files
          </div>
        </div>
        {file && <div style={{ fontSize: 12.5, color: '#e2e8f0', marginBottom: 12, wordBreak: 'break-word' }}>✓ {file.name}</div>}
        {pickError && <div style={{ fontSize: 12, color: '#f87171', marginBottom: 8 }}>{pickError}</div>}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>Insert position</div>
          {INSERT_OPTIONS.map(opt => (
            <label key={opt.value} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#94a3b8', marginBottom: 8, cursor: 'pointer' }}>
              <input type="radio" name="insertMode" value={opt.value} checked={insertMode === opt.value} onChange={() => setInsertMode(opt.value)} style={{ accentColor: '#3b82f6' }} />
              {opt.label}
            </label>
          ))}
          {insertMode === 'after_number' && (
            <input type="number" min={1} max={Math.max(1, totalPages)} value={pageNum} onChange={e => setPageNum(e.target.value)} placeholder={`1–${Math.max(1, totalPages)}`} style={{ marginLeft: 24, width: 80, padding: '4px 8px', background: '#1e2130', border: '1px solid #334155', borderRadius: 4, color: '#e2e8f0', fontSize: 13 }} />
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={btn('ghost')}>Cancel</button>
          <button onClick={handleConfirm} disabled={!file} style={btn('primary', !file)}>Insert</button>
        </div>
      </div>
      {showProjectFiles && (
        <ProjectFilePicker
          projectId={projectId}
          onClose={() => setShowProjectFiles(false)}
          onAttach={(files) => {
            // Notices are built from PDFs, so only a PDF can go in. If several were ticked the first PDF is used.
            const pdf = (files || []).find(f => /pdf/i.test(f.type) || /\.pdf$/i.test(f.name));
            if (!pdf) { setPickError('That file is not a PDF. Pick a PDF from the project.'); return; }
            const bytes = Uint8Array.from(atob(pdf.base64), c => c.charCodeAt(0));
            setPickError('');
            setFile(new File([bytes], pdf.name, { type: 'application/pdf' }));
          }}
        />
      )}
    </div>
  );
}

function SaveModal({ project, ao, saving, pageCount, copyMode = false, onConfirm, onClose }) {
  const [saveTarget, setSaveTarget] = useState('ao_folder');
  // Anyone can post a tracked letter if their wallet covers it (the server checks too, api/send-tracked-letter.js).
  // The owner is never held back. Until the plan has loaded nothing is blocked here; the server decides.
  const myPlan = useMyPlan();
  const canUsePost = true;
  // Posting a tracked letter: address starts from the AO's service address; the price is shown on the button.
  const initialAddress = useMemo(() => splitUkPostcode(ao?.service_address || ao?.serviceAddress || ao?.reg_addr || ao?.premise || ao?.address || ''), [ao]);
  // Joint owners go on one envelope ("A Smith & B Smith"). A single stored word (e.g. just a first name) is not
  // enough for a postal address, so the editor opens and asks for the full name.
  const [postName, setPostName] = useState([ao?.name, ao?.name2].map(n => String(n || '').trim()).filter(Boolean).join(' & '));
  const nameIsShort = postName.trim().split(/\s+/).filter(Boolean).length < 2;
  const [postLine, setPostLine] = useState(initialAddress.line);
  const [postcode, setPostcode] = useState(initialAddress.postcode);
  const [editAddress, setEditAddress] = useState(!initialAddress.postcode || postName.trim().split(/\s+/).filter(Boolean).length < 2);
  const tooManyPages = pageCount > MAX_SHEETS;
  const price = !tooManyPages && pageCount >= 1 ? letterPriceBreakdown(pageCount) : null;
  const grossPence = price ? price.net + price.vat : 0;
  const walletShort = !!price && !!myPlan && !myPlan.is_admin && (myPlan.wallet_pence ?? 0) < grossPence;
  const canPost = !!price && !nameIsShort && postLine.trim() && postcode.trim();
  const [topUpOpen, setTopUpOpen] = useState(false);
  const options = [
    { value: 'ao_folder', label: `AO folder — ${ao?.premise || ao?.address || ao?.name || 'Adjoining Owner'}` },
    { value: 'project_folder', label: `Project folder — ${project?.bo_premise_address || project?.ref || 'Project'}` },
  ];

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}>
      <div style={{ background: '#161820', border: '1px solid #2a2d3a', borderRadius: 12, padding: 24, width: 430, maxWidth: '92vw' }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: '#f1f5f9', marginBottom: 6 }}>Finalise document</div>
        <div style={{ fontSize: 13, color: '#64748b', marginBottom: 20 }}>{copyMode ? 'This notice has already been served. A hard copy is sent as a separate letter; the served date does not change.' : 'Choose where the final PDF should be saved.'}</div>
        {!copyMode && options.map(opt => (
          <label key={opt.value} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: 12, background: saveTarget === opt.value ? '#1a2340' : '#1e2130', border: `1.5px solid ${saveTarget === opt.value ? '#3b82f6' : '#2a2d3a'}`, borderRadius: 8, marginBottom: 8, cursor: 'pointer' }}>
            <input type="radio" name="saveTarget" value={opt.value} checked={saveTarget === opt.value} onChange={() => setSaveTarget(opt.value)} style={{ accentColor: '#3b82f6', marginTop: 2 }} />
            <div style={{ fontSize: 13, color: '#e2e8f0', fontWeight: 500 }}>{opt.label}</div>
          </label>
        ))}
        {!copyMode && <div style={{ fontSize: 12, color: '#64748b', margin: '12px 0 18px', lineHeight: 1.5 }}>
          Save records the completed document and updates the AO card. Save &amp; Email also opens the project email composer with the final PDF attached.{canUsePost ? ' Save & Post also sends it as a tracked letter.' : ''}
        </div>}
        {canUsePost && <div style={{ padding: 10, background: '#1e2130', border: '1px solid #2a2d3a', borderRadius: 8, marginBottom: 14, fontSize: 12, color: '#cbd5e1' }}>
          {editAddress ? (
            <>
              <div style={{ marginBottom: 6, color: '#94a3b8' }}>Post to:</div>
              <input value={postName} onChange={e => setPostName(e.target.value)} placeholder="Full name (as it should appear on the envelope)" style={{ width: '100%', boxSizing: 'border-box', marginBottom: 6, padding: '6px 8px', background: '#0f1117', border: '1px solid #334155', borderRadius: 6, color: '#e2e8f0', fontSize: 13 }} />
              {nameIsShort && <div style={{ color: '#fbbf24', marginBottom: 6 }}>Please enter the full name for the envelope.</div>}
              <input value={postLine} onChange={e => setPostLine(e.target.value)} placeholder="Number, street, town" style={{ width: '100%', boxSizing: 'border-box', marginBottom: 6, padding: '6px 8px', background: '#0f1117', border: '1px solid #334155', borderRadius: 6, color: '#e2e8f0', fontSize: 13 }} />
              <input value={postcode} onChange={e => setPostcode(e.target.value)} placeholder="Postcode" style={{ width: '100%', boxSizing: 'border-box', padding: '6px 8px', background: '#0f1117', border: '1px solid #334155', borderRadius: 6, color: '#e2e8f0', fontSize: 13 }} />
            </>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>Post to: {postName ? `${postName}, ` : ''}{postLine}, {postcode}</span>
              <button type="button" onClick={() => setEditAddress(true)} style={{ background: 'none', border: 0, color: '#93c5fd', cursor: 'pointer', fontSize: 12 }}>Change</button>
            </div>
          )}
          <div style={{ color: '#94a3b8', marginTop: 6 }}>Posted the same working day if ordered before 3pm Monday to Friday, otherwise the next working day. Royal Mail Tracked 48 then usually delivers within 2 working days.</div>
          {walletShort && <div style={{ color: '#fbbf24', marginTop: 6 }}>This letter costs {formatPounds(grossPence)} including VAT and your wallet has {formatPounds(myPlan.wallet_pence ?? 0)}. Tap Post to add to your wallet.</div>}
          {tooManyPages && <div style={{ color: '#fca5a5', marginTop: 6 }}>This pack has {pageCount} pages; a letter can have at most {MAX_SHEETS}.</div>}
        </div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button onClick={onClose} disabled={saving} style={btn('ghost', saving)}>Cancel</button>
          {!copyMode && <button onClick={() => onConfirm(saveTarget, 'save')} disabled={saving} style={btn('ghost', saving)}>{saving ? 'Saving…' : 'Save'}</button>}
          <button onClick={() => onConfirm(saveTarget, 'save_email')} disabled={saving} style={btn('success', saving)}>{saving ? 'Saving…' : copyMode ? 'Email again' : 'Save & Email'}</button>
          {canUsePost && <button
            onClick={() => { if (walletShort) { setTopUpOpen(true); return; } onConfirm(saveTarget, 'save_post', { name: postName, line: postLine, postcode, expectedPricePence: price?.net }); }}
            disabled={saving || !canPost}
            style={btn('primary', saving || !canPost)}
          >{saving ? 'Saving…' : price ? `${copyMode ? 'Post tracked' : 'Save & Post tracked'} · ${formatPounds(price.net)} + VAT` : (copyMode ? 'Post tracked' : 'Save & Post tracked')}</button>}
        </div>
      </div>
      {topUpOpen && <WalletTopUpModal balance={myPlan?.wallet_pence ?? 0} message={`This letter costs ${formatPounds(grossPence)} including VAT. Add to your wallet to post it.`} onClose={() => setTopUpOpen(false)} />}
    </div>
  );
}

export default function NoticeReviewModal({ aoQueue = [], project, onComplete, onBack, onClose }) {
  const [queueIndex, setQueueIndex] = useState(0);
  const [generating, setGenerating] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pdfB64, setPdfB64] = useState(null);
  const [pdfUrl, setPdfUrl] = useState(null);
  const [pages, setPages] = useState([]);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [selectedPageIds, setSelectedPageIds] = useState(() => new Set());
  const [showAttach, setShowAttach] = useState(false);
  // Attachments (e.g. drawings) of the notice just confirmed, offered again on the next notice so identical packs need no re-uploading.
  const [reusableAttachments, setReusableAttachments] = useState([]);
  const [showSave, setShowSave] = useState(false);
  // Added 2026-09-11, on request, after reviewing a mockup together:
  // the desktop side-by-side layout (thumbnail rail + preview pane)
  // doesn't fit a phone screen at all. Below this breakpoint, the
  // list and preview become two separate full-width views, toggled
  // by tapping a page (open) or Back (return to the list) — the
  // desktop layout itself is completely untouched above this width.
  const [windowWidth, setWindowWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1024);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const isMobile = windowWidth < 768;
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const completedPacks = useRef([]);
  const currentEntry = aoQueue[queueIndex];
  const isLastAO = queueIndex === aoQueue.length - 1;

  const replacePreview = useCallback((b64) => {
    setPdfB64(b64);
    setPdfUrl(previous => {
      if (previous) URL.revokeObjectURL(previous);
      return base64ToObjectUrl(b64);
    });
  }, []);

  const mergePageList = useCallback(async (pageList) => {
    if (!pageList.length) throw new Error('The pack must contain at least one page');
    const mergedB64 = await mergePdfsClientSide(pageList);
    replacePreview(mergedB64);
  }, [replacePreview]);

  useEffect(() => {
    if (!currentEntry) return undefined;
    let cancelled = false;
    setPdfB64(null);
    setPdfUrl(null);
    setPages([]);
    setCurrentPageIdx(0);
    setSelectedPageIds(new Set());
    setGenerating(true);

    (async () => {
      try {
        // Posting a hard copy of an already-served notice: start from the exact PDF that was served.
        let merged;
        if (currentEntry.existingPdfB64) {
          merged = { pdf_b64: currentEntry.existingPdfB64 };
        } else {
          const mergeRes = await fetch('/api/merge-notice-pdfs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ documents: currentEntry.sortedDocs, outputFileName: safeFileName(`${currentEntry.ao?.premise || 'Notice'}_Pack.pdf`) }),
          });
          merged = await mergeRes.json();
          if (!mergeRes.ok || !merged?.pdf_b64) throw new Error(merged?.error || 'PDF generation failed');
        }

        const splitRes = await fetch('/api/split-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pdf_b64: merged.pdf_b64, filename: 'notice_pack.pdf' }),
        });
        const split = await splitRes.json();
        if (!splitRes.ok || !split?.pages?.length) throw new Error(split?.error || 'Could not prepare PDF pages');
        if (cancelled) return;

        setPages(split.pages.map((page, index) => ({
          id: `notice-${queueIndex}-${index}-${Date.now()}`,
          label: `Notice pack page ${page.page_num}`,
          source: 'notice',
          b64: page.b64,
          originalPageNumber: page.page_num,
        })));
        replacePreview(merged.pdf_b64);
      } catch (err) {
        if (!cancelled) alert(`PDF generation failed: ${err.message}`);
      } finally {
        if (!cancelled) setGenerating(false);
      }
    })();

    return () => { cancelled = true; };
  }, [queueIndex, currentEntry, replacePreview]);

  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  const selectedCount = selectedPageIds.size;
  const allSelected = pages.length > 0 && selectedCount === pages.length;
  const viewerUrl = useMemo(() => pdfUrl ? `${pdfUrl}#page=${currentPageIdx + 1}&zoom=page-width&toolbar=0&navpanes=0` : null, [pdfUrl, currentPageIdx]);

  const toggleSelected = useCallback(id => setSelectedPageIds(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  }), []);

  const handleSelectAll = useCallback(() => {
    setSelectedPageIds(allSelected ? new Set() : new Set(pages.map(page => page.id)));
  }, [allSelected, pages]);

  const handleDeleteSelected = useCallback(async () => {
    if (!selectedCount) return;
    if (selectedCount === pages.length) {
      alert('At least one page must remain in the pack.');
      return;
    }
    if (!window.confirm(`Delete ${selectedCount} selected page${selectedCount === 1 ? '' : 's'} from the PDF?`)) return;

    const remaining = pages.filter(page => !selectedPageIds.has(page.id));
    setGenerating(true);
    try {
      await mergePageList(remaining);
      setPages(remaining);
      setSelectedPageIds(new Set());
      setCurrentPageIdx(index => Math.min(index, remaining.length - 1));
    } catch (err) {
      alert(`Could not delete pages: ${err.message}`);
    } finally {
      setGenerating(false);
    }
  }, [mergePageList, pages, selectedCount, selectedPageIds]);

  const handleAttachConfirm = useCallback(async ({ file, position }) => {
    setShowAttach(false);
    setGenerating(true);
    try {
      const attachB64 = await withTimeout(new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('Could not read the selected file'));
        reader.readAsDataURL(file);
      }), 30000, 'Reading the selected file');

      const splitPages = await splitPdfClientSide(attachB64);
      if (!splitPages.length) throw new Error('Could not split the attached PDF');

      const stamp = Date.now();
      const attachedPages = splitPages.map((page, index) => ({
        id: `attachment-${stamp}-${index}`,
        label: splitPages.length === 1 ? file.name : `${file.name} — page ${page.page_num}`,
        source: 'attachment',
        fileName: file.name,
        b64: page.b64,
        originalPageNumber: page.page_num,
      }));
      const next = [...pages];
      next.splice(Math.min(next.length, position + 1), 0, ...attachedPages);
      await mergePageList(next);
      setPages(next);
      setCurrentPageIdx(Math.min(next.length - 1, position + 1));
      setSelectedPageIds(new Set());
    } catch (err) {
      alert(`Attach failed: ${err.message}`);
    } finally {
      setGenerating(false);
    }
  }, [mergePageList, pages]);

  const handleReuseAttachments = useCallback(async () => {
    if (!reusableAttachments.length) return;
    setGenerating(true);
    try {
      const stamp = Date.now();
      const copies = reusableAttachments.map((page, index) => ({ ...page, id: `attachment-${stamp}-${index}` }));
      const next = [...pages, ...copies];
      await mergePageList(next);
      setPages(next);
      setCurrentPageIdx(Math.min(next.length - 1, pages.length));
      setSelectedPageIds(new Set());
    } catch (err) {
      alert(`Could not add the same attachments: ${err.message}`);
    } finally {
      setGenerating(false);
    }
  }, [mergePageList, pages, reusableAttachments]);

  const finalise104b = useCallback(async ({ pack, action }) => {
    const ao = pack.ao;
    // Fixed 2026-09-17, real, confirmed bug found while starting the
    // document-saving work properly, same class as several others
    // fixed tonight: this only ever checked onedrive_folder_id, and
    // called /api/onedrive-upload directly — silently a hard failure
    // ("No OneDrive folder is recorded") for any Google Drive
    // account, since the folder id it needed lives in
    // google_drive_folder_id instead. Google Drive had no file-upload
    // capability at all until now (only folder creation existed) —
    // built alongside this fix. Now goes through the provider-aware
    // uploadDocument() (providers.js), matching the same pattern
    // already established for folder creation.
    const folderId = pack.saveTarget === 'ao_folder'
      ? (ao?.onedrive_folder_id || ao?.google_drive_folder_id || project?.onedrive_folder_id || project?.google_drive_folder_id)
      : (project?.onedrive_folder_id || project?.google_drive_folder_id);
    if (!folderId) throw new Error('No storage folder is recorded for this adjoining owner or project.');

    const { data: { user } } = await sb.auth.getUser();
    const userId = user?.id;
    const userEmail = await getCurrentUserEmail();
    if (!userId || !userEmail) throw new Error('Could not determine your account — please refresh and try again.');

    const uploadData = await uploadDocument(userId, userEmail, folderId, pack.fileName, pack.pdf_b64, 'application/pdf');
    if (!uploadData?.success) throw new Error(uploadData?.error || 'Could not save the PDF to storage.');

    if (typeof currentEntry?.onConfirm === 'function') {
      await currentEntry.onConfirm();
    } else if (sb && project?.id) {
      const date = new Date().toISOString().slice(0, 10);
      const updatedAOs = (project?.aos || []).map(item => aoMatches(item, ao)
        ? { ...item, s104b_served_date: date, s104bServedDate: date, status: 's104b', updated_at: new Date().toISOString() }
        : item);
      const { error } = await saveAdjoiningOwners(project.id, updatedAOs);
      if (error) throw error;
    }

    window.dispatchEvent(new CustomEvent('ely:refresh-project-detail'));

    if (action === 'save_email') {
      const surveyorEmail = ao?.surv_email || ao?.surveyorEmail || '';
      const aoEmail = ao?.email || ao?.ao_email || '';
      const to = surveyorEmail || aoEmail;
      const cc = surveyorEmail && aoEmail && surveyorEmail.toLowerCase() !== aoEmail.toLowerCase() ? aoEmail : '';
      window.dispatchEvent(new CustomEvent('ely:open-project-composer', {
        detail: {
          mode: 'compose',
          projectId: project?.id,
          to,
          cc,
          subject: `Section 10(4)(b) appointment — ${ao?.premise || ao?.address || project?.bo_premise_address || ''}`,
          aoAddresses: [ao?.premise || ao?.address || ''].filter(Boolean),
          attachments: [{ name: pack.fileName, type: 'application/pdf', contentType: 'application/pdf', contentBytes: pack.pdf_b64, source: 'generated' }],
        },
      }));
    }
  }, [currentEntry, project]);

  const handleSaveConfirm = useCallback(async (saveTarget, requestedAction, postDetails) => {
    if (!pdfB64 || saving) return;
    setSaving(true);
    logDiag('notice_save_start', { action: requestedAction, isLastAO, queueSize: aoQueue.length });
    let action = requestedAction;
    let postedLetterId = null;

    // Hard copy of a notice that was already served: post (or email) it, record it against that notice, and stop.
    // Nothing is saved to storage and the notice's own record and served date are left exactly as they were.
    if (currentEntry?.copyOfNoticeId) {
      try {
        if (requestedAction === 'save_post') {
          const posted = await postTrackedLetter({
            pdfB64, project, ao: currentEntry.ao, name: postDetails?.name, line: postDetails?.line,
            postcode: postDetails?.postcode, expectedPricePence: postDetails?.expectedPricePence,
            fileName: `${currentEntry.ao?.premise || 'Notice'}_Pack.pdf`, noticeId: currentEntry.copyOfNoticeId,
          });
          window.alert(posted.testmode
            ? `Test letter created (${posted.sheets} pages). Nothing was printed, posted or charged.`
            : `Tracked letter ordered: ${posted.sheets} pages. It now shows under the notice on the AO card.`);
        } else {
          openNoticeComposer(project, [{ ao: currentEntry.ao, fileName: safeFileName(`${currentEntry.ao?.premise || 'Notice'}_Pack.pdf`), pdf_b64: pdfB64 }]);
        }
        window.dispatchEvent(new CustomEvent('ely:refresh-project-detail'));
        setShowSave(false);
        onClose?.();
      } catch (err) {
        window.alert(`The letter was not sent: ${err.message}`);
      } finally {
        setSaving(false);
      }
      return;
    }

    // Save & Post: order the tracked letter first. If that fails nothing is saved, so the user can fix it
    // and try again. If it works, the rest is an ordinary Save.
    if (requestedAction === 'save_post') {
      try {
        const posted = await postTrackedLetter({
          pdfB64, project, ao: currentEntry.ao, name: postDetails?.name, line: postDetails?.line,
          postcode: postDetails?.postcode, expectedPricePence: postDetails?.expectedPricePence,
          fileName: `${currentEntry.ao?.premise || 'Notice'}_Pack.pdf`,
          // Refreshing here reloads the whole project page and drops the review screen before the next owner's pack.
          refresh: isLastAO,
        });
        window.alert(posted.testmode
          ? `Test letter created (${posted.sheets} pages). Nothing was printed, posted or charged.`
          : `Tracked letter ordered: ${posted.sheets} pages. The tracking link will appear on the AO card.`);
        postedLetterId = posted.id || null;
        logDiag('notice_letter_ordered', { hasLetterId: !!postedLetterId });
        action = 'save';
      } catch (err) {
        window.alert(`The letter was not sent and nothing was saved: ${err.message}`);
        setSaving(false);
        return;
      }
    }

    setReusableAttachments(pages.filter(page => page.source === 'attachment'));
    const is104b = (currentEntry?.aoSections || []).includes('s10_4b');
    const fileName = safeFileName(noticeFileName(project?.bo_premise_address, currentEntry.ao?.premise, currentEntry.ao?.name, is104b ? '10_4b_Appointment' : 'Notice_Pack'));
    const pack = {
      ao: currentEntry.ao,
      aoSections: currentEntry.aoSections,
      aoWorksItems: currentEntry.aoWorksItems,
      aoS2Subs: currentEntry.aoS2Subs,
      noticeId: currentEntry.noticeId,
      responseToken: currentEntry.responseToken,
      pdf_b64: pdfB64,
      fileName,
      saveTarget,
      completionAction: action,
      // How this notice went out, recorded against it so the AO card can list it.
      deliveryMethod: requestedAction === 'save_post' ? 'posted' : requestedAction === 'save_email' ? 'emailed' : 'saved',
      postedLetterId,
    };

    try {
      if (is104b) {
        await finalise104b({ pack, action });
        setShowSave(false);
        onClose?.();
        return;
      }

      completedPacks.current.push(pack);
      if (isLastAO) {
        const packs = [...completedPacks.current];
        prepareLegacyNoticeCompletion(packs);
        logDiag('notice_complete_start', { packs: packs.length, action });
        await onComplete?.(packs, action);
        logDiag('notice_complete_done', { packs: packs.length });
        window.dispatchEvent(new CustomEvent('ely:refresh-project-detail'));
        // Only the notices the user chose to EMAIL go into the email. Notices that were posted or just saved must
        // never ride along as attachments to another owner's email.
        if (action === 'save_email') openNoticeComposer(project, packs.filter(p => p.completionAction === 'save_email'));
      } else {
        setShowSave(false);
        setQueueIndex(index => index + 1);
      }
    } catch (err) {
      logDiag('notice_finalise_failed', { message: String(err?.message || err).slice(0, 300) });
      alert(`Could not finalise the document: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }, [currentEntry, finalise104b, isLastAO, onClose, onComplete, pages, pdfB64, project, saving]);

  if (!currentEntry) return null;
  const aoLabel = currentEntry.ao?.premise || currentEntry.ao?.address || currentEntry.ao?.name || 'Adjoining Owner';

  return (
    <div style={{ position: 'fixed', inset: '54px 0 0 0', background: '#0f1117', zIndex: 500, display: 'flex', flexDirection: 'column', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '0 20px', minHeight: 52, background: '#161820', borderBottom: '1px solid #2a2d3a', flexShrink: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, overflow: 'hidden' }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{project?.bo_premise_address || 'Notice Pack'}</span>
          <span style={{ fontSize: 12, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{aoLabel}</span>
          {aoQueue.length > 1 && <span style={{ fontSize: 11, padding: '2px 8px', background: '#1a2340', border: '1px solid #1d4ed8', borderRadius: 4, color: '#93c5fd', flexShrink: 0 }}>AO {queueIndex + 1} of {aoQueue.length}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
          {!currentEntry.copyOfNoticeId && <button onClick={onBack} disabled={saving} style={btn('ghost', saving)}>← Back to Edit</button>}
          <button onClick={onClose} disabled={saving} style={btn('ghost', saving)}>Close</button>
        </div>
      </div>

      {isMobile ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {!mobilePreviewOpen ? (
            <>
              <div style={{ padding: 10, borderBottom: '1px solid #2a2d3a' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{pages.length} pages</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {reusableAttachments.length > 0 && !pages.some(page => page.source === 'attachment') && (
                      <button onClick={handleReuseAttachments} disabled={generating} style={{ ...btn('ghost', generating), padding: '5px 10px', fontSize: 12 }}>Use same attachments as previous notice</button>
                    )}
                    <button onClick={() => setShowAttach(true)} disabled={generating} style={{ ...btn('ghost', generating), padding: '5px 10px', fontSize: 12 }}>+ Add page</button>
                  </div>
                </div>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', padding: 10, WebkitOverflowScrolling: 'touch' }}>
                {generating && !pages.length ? (
                  <div style={{ color: '#64748b', fontSize: 13, textAlign: 'center', marginTop: 24 }}>Preparing pages…</div>
                ) : pages.map((page, index) => {
                  const selected = selectedPageIds.has(page.id);
                  return (
                    <div
                      key={page.id}
                      onClick={() => { setCurrentPageIdx(index); setMobilePreviewOpen(true); }}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, marginBottom: 8, background: selected ? '#1a2340' : '#191c26', border: `1px solid ${selected ? '#3b82f6' : '#2a2d3a'}`, borderRadius: 10, cursor: 'pointer' }}
                    >
                      <input type="checkbox" checked={selected} onClick={event => event.stopPropagation()} onChange={() => toggleSelected(page.id)} style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#3b82f6', cursor: 'pointer' }} />
                      <div style={{ width: 40, height: 54, background: '#fff', borderRadius: 3, flexShrink: 0, position: 'relative', overflow: 'hidden' }}>
                        <div style={{ padding: '8px 5px', display: 'flex', flexDirection: 'column', gap: 2 }}>{[88, 64, 78, 54, 82, 70].map((width, row) => <div key={row} style={{ height: row === 0 ? 2.5 : 2, width: `${width}%`, background: row === 0 ? '#9ca3af' : '#d1d5db', borderRadius: 1 }} />)}</div>
                      </div>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 13, color: '#e2e8f0', fontWeight: 500 }}>Page {index + 1}</div>
                        <div title={page.label} style={{ marginTop: 3, fontSize: 11, color: '#64748b', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{page.label}</div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedCount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: '#21171c', borderTop: '1px solid #2a2d3a', flexShrink: 0 }}>
                  <span style={{ fontSize: 13, color: '#fecaca' }}>{selectedCount} selected</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => setSelectedPageIds(new Set())} style={btn('ghost')}>Cancel</button>
                    <button onClick={handleDeleteSelected} disabled={generating} style={btn('danger', generating)}>Delete</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #2a2d3a', flexShrink: 0 }}>
                <button onClick={() => setMobilePreviewOpen(false)} style={btn('ghost')}>← Back</button>
                <span style={{ fontSize: 13, color: '#e2e8f0' }}>Page {currentPageIdx + 1} of {pages.length}</span>
              </div>
              <div style={{ flex: 1, background: '#d1d5db', overflow: 'hidden', position: 'relative' }}>
                {generating && <div style={{ position: 'absolute', inset: 0, background: 'rgba(209,213,219,0.8)', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ fontSize: 13, color: '#475569' }}>Updating PDF…</div></div>}
                {pdfUrl ? <MobilePdfPage key={`${pdfUrl}-${currentPageIdx}`} pdfUrl={pdfUrl} pageNumber={currentPageIdx + 1} /> : !generating && <div style={{ color: '#ef4444', fontSize: 13, padding: 14 }}>PDF could not be loaded.</div>}
              </div>
            </>
          )}
        </div>
      ) : (
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <aside style={{ width: 230, background: '#13151e', borderRight: '1px solid #2a2d3a', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
          <div style={{ padding: 10, borderBottom: '1px solid #2a2d3a' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{pages.length} pages</span>
              <button onClick={handleSelectAll} disabled={generating || !pages.length} style={{ background: 'transparent', border: 0, color: '#93c5fd', fontSize: 11, cursor: 'pointer' }}>{allSelected ? 'Clear all' : 'Select all'}</button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {reusableAttachments.length > 0 && !pages.some(page => page.source === 'attachment') && (
                <button onClick={handleReuseAttachments} disabled={generating} style={{ ...btn('ghost', generating), padding: '6px 8px', flex: 1, fontSize: 11 }}>Same attachments as previous</button>
              )}
              <button onClick={() => setShowAttach(true)} disabled={generating} style={{ ...btn('ghost', generating), padding: '6px 8px', flex: 1, fontSize: 11 }}>+ Attach PDF</button>
              <button onClick={handleDeleteSelected} disabled={generating || !selectedCount} style={{ ...btn('danger', generating || !selectedCount), padding: '6px 8px', flex: 1, fontSize: 11 }}>Delete {selectedCount || ''}</button>
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>
            {generating && !pages.length ? (
              <div style={{ color: '#64748b', fontSize: 12, textAlign: 'center', marginTop: 24 }}>Preparing pages…</div>
            ) : pages.map((page, index) => {
              const selected = selectedPageIds.has(page.id);
              const current = currentPageIdx === index;
              return (
                <div key={page.id} onClick={() => setCurrentPageIdx(index)} style={{ position: 'relative', display: 'flex', gap: 9, padding: 8, marginBottom: 8, background: current ? '#1a2340' : '#191c26', border: `1px solid ${current ? '#3b82f6' : selected ? '#64748b' : '#2a2d3a'}`, borderRadius: 7, cursor: 'pointer' }}>
                  <input type="checkbox" checked={selected} onClick={event => event.stopPropagation()} onChange={() => toggleSelected(page.id)} style={{ marginTop: 3, accentColor: '#3b82f6', cursor: 'pointer' }} />
                  <div style={{ width: 48, height: 66, background: '#fff', borderRadius: 2, flexShrink: 0, position: 'relative', overflow: 'hidden' }}>
                    <div style={{ padding: '10px 6px', display: 'flex', flexDirection: 'column', gap: 3 }}>{[88, 64, 78, 54, 82, 70, 45].map((width, row) => <div key={row} style={{ height: row === 0 ? 3 : 2, width: `${width}%`, background: row === 0 ? '#9ca3af' : '#d1d5db', borderRadius: 1 }} />)}</div>
                    <span style={{ position: 'absolute', right: 3, bottom: 2, fontSize: 8, color: '#6b7280' }}>{index + 1}</span>
                  </div>
                  <div style={{ minWidth: 0, paddingTop: 2 }}>
                    <div style={{ fontSize: 12, color: '#e2e8f0', fontWeight: current ? 600 : 500 }}>Page {index + 1}</div>
                    <div title={page.label} style={{ marginTop: 5, fontSize: 10, color: '#64748b', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis' }}>{page.label}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        <main style={{ flex: 1, background: '#d1d5db', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }}>
          {generating && <div style={{ position: 'absolute', inset: 0, background: 'rgba(209,213,219,0.8)', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ fontSize: 13, color: '#475569' }}>Updating PDF…</div></div>}
          {viewerUrl ? <iframe key={viewerUrl} src={viewerUrl} style={{ width: '100%', height: '100%', border: 'none' }} title="Notice preview" /> : !generating && <div style={{ color: '#ef4444', fontSize: 13 }}>PDF could not be loaded.</div>}
        </main>
      </div>
      )}

      {/* Fixed 2026-09-11, real bug caught while checking whether
          Save/Email still worked on the new mobile layout: this
          fixed, bottom-right button would sit on top of the new
          delete bar (also bottom-positioned) whenever pages were
          selected in the mobile list view. On mobile, only show it
          while viewing the preview — where finalising naturally
          belongs anyway, having just reviewed the pages — not
          competing with the list view's own bottom actions. */}
      {!generating && pdfUrl && (!isMobile || mobilePreviewOpen) && (
        <button
          onClick={() => setShowSave(true)}
          disabled={saving}
          style={{
            ...btn('primary', saving),
            position: 'fixed',
            right: 24,
            bottom: 24,
            zIndex: 750,
            padding: '11px 22px',
            boxShadow: '0 10px 30px rgba(15,23,42,0.35)',
          }}
        >
          {isLastAO ? 'Finalise →' : `Confirm AO ${queueIndex + 1} & Continue →`}
        </button>
      )}

      {showAttach && <AttachModal currentPageIdx={currentPageIdx} totalPages={pages.length} projectId={project?.id} onConfirm={handleAttachConfirm} onClose={() => setShowAttach(false)} />}
      {showSave && <SaveModal project={project} ao={currentEntry.ao} saving={saving} pageCount={pages.length} copyMode={!!currentEntry.copyOfNoticeId} onConfirm={handleSaveConfirm} onClose={() => setShowSave(false)} />}
    </div>
  );
}
