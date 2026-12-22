// src/components/projects/AOTrail.jsx
//
// The dated timeline on an adjoining owner's card: Letter of Authority, every notice served (with how it was
// delivered, and any hard copy posted later), Section 10, 10(4)(b), the Schedule of Condition, the draft award
// and the served award. It reads what Nora already stores, so it works the same for every user, whichever mail
// or storage provider they use. Wide screens: a panel on the right under the status. Phones: at the bottom.
import { useCallback, useEffect, useState } from 'react';
import { prepareProofFile } from '../../utils/proofFiles';
import sb from '../../supabaseClient';
import { noticeSectionsLabel, noticeDeliveryInfo } from '../../../api/lib/notice-activity.js';
import { letterStatusLabel } from '../../../api/lib/letter-post.js';

const GREEN = '#22c55e', AMBER = '#f59e0b', BLUE = '#3b82f6', RED = '#ef4444', GREY = '#94a3b8';

const fmtDate = v => {
  if (!v) return '';
  const d = new Date(String(v).length <= 10 ? `${String(v).slice(0, 10)}T00:00:00` : v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB');
};
const tsOf = v => { const t = new Date(v || 0).getTime(); return Number.isFinite(t) ? t : 0; };
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Last result per AO, so reopening a card shows the trail at once while fresh data loads behind it.
const trailCache = new Map();

// SOC reports are read through the server (the table is not readable from the browser); share one request per project.
const socCache = new Map();
function loadSocReports(projectId, force = false) {
  const hit = socCache.get(projectId);
  if (!force && hit && Date.now() - hit.at < 20000) return hit.promise;
  const promise = (async () => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      const res = await fetch(`/api/soc-generated?project_id=${encodeURIComponent(projectId)}`, { headers: { Authorization: `Bearer ${session?.access_token}` } });
      return res.ok ? (await res.json()).reports || [] : [];
    } catch { return []; }
  })();
  socCache.set(projectId, { at: Date.now(), promise });
  return promise;
}

function socForAO(reports, ao, aoKey) {
  const addrs = [ao?.premise, ao?.address, ao?.reg_addr, ao?.service_address].map(norm).filter(a => a.length > 6);
  return reports.find(r => {
    if (r.ao_id) return String(r.ao_id) === aoKey;
    const ra = norm(r.ao_address);
    return ra.length > 6 && addrs.some(a => a === ra || a.includes(ra) || ra.includes(a));
  }) || null;
}

// "Add photo of proof of postage" under a notice that was saved (or posted by the user). On a phone this opens the camera;
// the photo is saved into the project's folder in the user's storage and linked to this notice (api/ao-records.js).
function ProofAdd({ projectId, aoKey, noticeId, hasProof, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (file) => {
    setBusy(true); setErr('');
    try {
      const prepared = await prepareProofFile(file);
      const res = await fetch('/api/ao-records', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'proof_upload', project_id: String(projectId), ao_id: String(aoKey), kind: 'notice', record_id: noticeId, set_method: 'self_posted', ...prepared }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'The photo could not be saved');
      onDone?.();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div style={{ marginTop: 2 }}>
      <label style={{ color: 'var(--blue)', fontSize: 11, fontWeight: 600, cursor: busy ? 'default' : 'pointer' }}>
        {busy ? 'Saving photo…' : hasProof ? '+ Add another photo' : '📷 Add photo of proof of postage'}
        <input type="file" accept="image/*" capture="environment" disabled={busy} style={{ display: 'none' }}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f); }} />
      </label>
      {err ? <div style={{ color: 'var(--red)', fontSize: 11 }}>{err}</div> : null}
    </div>
  );
}

function Link({ children, onClick, href }) {
  const style = { color: 'var(--blue)', fontWeight: 600, textDecoration: 'none', cursor: 'pointer' };
  if (href) return <a href={href} target="_blank" rel="noreferrer" style={style}>{children}</a>;
  return <span role="button" tabIndex={0} onClick={onClick} onKeyDown={e => { if (e.key === 'Enter') onClick?.(); }} style={style}>{children}</span>;
}

export default function AOTrail({ projectId, ao, loaRequest = null, onOpenSOC, placement = 'side' }) {
  const aoKey = String(ao?.id || ao?.num || '');
  const [notices, setNotices] = useState([]);
  const [soc, setSoc] = useState(null);
  const [unrecorded, setUnrecorded] = useState([]);
  const [wide, setWide] = useState(() => { try { return window.matchMedia('(min-width: 720px)').matches; } catch { return false; } });
  useEffect(() => {
    let mq; try { mq = window.matchMedia('(min-width: 720px)'); } catch { return undefined; }
    const on = () => setWide(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  // The card renders one instance for each placement; only the one that fits the screen shows and loads.
  const show = placement === 'bottom' ? !wide : wide;

  // Show the trail the moment the card opens: what was loaded last time is used straight away, the database
  // answers replace it as soon as they arrive, and the slow checks (live postal status, SOC reports) fill in after.
  const cacheKey = `${projectId}|${aoKey}`;
  useEffect(() => {
    const hit = trailCache.get(cacheKey);
    if (hit) { setNotices(hit.notices); setSoc(hit.soc); }
  }, [cacheKey]);

  const load = useCallback(async (force = false) => {
    if (!show || !projectId || !aoKey) return;
    const socPromise = loadSocReports(String(projectId), force).then(r => socForAO(r, ao, aoKey));
    const { data: rows } = await sb.from('notices')
      .select('id, run_number, notice_date, created_at, section_1, section_2, section_3, section_6, section_10, section_2_subsections, delivery_method, proof_of_postage, posted_letter_id, status')
      .eq('project_id', String(projectId)).eq('ao_id', aoKey).eq('status', 'served')
      .order('notice_date', { ascending: true }).order('run_number', { ascending: true });
    const list = rows || [];
    // Tracked letters ordered for this owner whose notice never got recorded (for example if the saving stopped part-way).
    // They are shown so the notice can be recorded against the letter instead of being lost.
    try {
      const { data: orphans } = await sb.from('posted_letters')
        .select('id, created_at, status, tracking_number, testmode, notice_id')
        .eq('project_id', String(projectId)).eq('ao_id', aoKey).is('notice_id', null).order('created_at', { ascending: true });
      const oids = (orphans || []).map(l => l.id);
      let linked = new Set();
      if (oids.length) {
        const { data: used } = await sb.from('notices').select('posted_letter_id').in('posted_letter_id', oids);
        linked = new Set((used || []).map(n => n.posted_letter_id));
      }
      setUnrecorded((orphans || []).filter(l => !linked.has(l.id)));
    } catch { setUnrecorded([]); }
    const ids = list.map(n => n.posted_letter_id).filter(Boolean);
    const [lettersRes, copiesRes] = await Promise.all([
      ids.length ? sb.from('posted_letters').select('id, tracking_number, status, testmode, shipped_at, returned_reason').in('id', ids) : Promise.resolve({ data: [] }),
      list.length ? sb.from('posted_letters')
        .select('id, notice_id, created_at, tracking_number, status, testmode, shipped_at, returned_reason')
        .in('notice_id', list.map(n => n.id)).order('created_at', { ascending: true }) : Promise.resolve({ data: [] }),
    ]);
    const build = (letterRows, copyRows) => {
      const letters = {}; for (const l of letterRows) letters[l.id] = l;
      const copies = {}; for (const l of copyRows) (copies[l.notice_id] = copies[l.notice_id] || []).push(l);
      return list.map(n => ({ notice: n, letter: n.posted_letter_id ? letters[n.posted_letter_id] || null : null, copies: copies[n.id] || [] }));
    };
    const letterRows = lettersRes.data || [];
    const copyRows = copiesRes.data || [];
    const first = build(letterRows, copyRows);
    setNotices(first);
    const prev = trailCache.get(cacheKey);
    trailCache.set(cacheKey, { notices: first, soc: prev?.soc ?? null });

    // Live postal status (a call to the carrier) is slow, so it updates the trail afterwards.
    const { data: { session } } = await sb.auth.getSession();
    const refresh = async l => {
      if (letterStatusLabel(l.status).final) return l;
      try {
        const res = await fetch(`/api/letter-status?id=${encodeURIComponent(l.id)}`, { headers: { Authorization: `Bearer ${session?.access_token}` } });
        return res.ok ? { ...l, ...(await res.json()) } : l;
      } catch { return l; }
    };
    const needsRefresh = [...letterRows, ...copyRows].some(l => !letterStatusLabel(l.status).final);
    const socNow = await socPromise;
    setSoc(socNow);
    trailCache.set(cacheKey, { notices: first, soc: socNow });
    if (needsRefresh) {
      const [lr, cr] = await Promise.all([Promise.all(letterRows.map(refresh)), Promise.all(copyRows.map(refresh))]);
      const fresh = build(lr, cr);
      setNotices(fresh);
      trailCache.set(cacheKey, { notices: fresh, soc: socNow });
    }
  }, [projectId, aoKey, show, ao, cacheKey]);

  useEffect(() => {
    load();
    const again = () => load(true);
    window.addEventListener('ely:refresh-project-detail', again);
    return () => window.removeEventListener('ely:refresh-project-detail', again);
  }, [load]);

  if (!show) return null;

  // ── Build the rows ───────────────────────────────────────────────────────────────────────────
  const rows = [];

  // Letter of Authority. Signed: just "LOA signed". Otherwise the sent date and who has signed.
  const signers = [...(loaRequest?.loa_signers || [])].sort((a, b) => a.position - b.position);
  const loaSigned = loaRequest ? loaRequest.status === 'completed' : !!ao?.loa_signed_at;
  const loaSent = ao?.loa_sent_at || loaRequest?.created_at || null;
  if (loaSigned) {
    rows.push({ key: 'loa', ts: tsOf(loaSent) || 1, dot: GREEN, label: 'LOA signed',
      onClick: ao?.loa_signed_pdf_url ? () => window.open(ao.loa_signed_pdf_url, '_blank') : null });
  } else if (loaSent || loaRequest) {
    rows.push({ key: 'loa', ts: tsOf(loaSent) || 1, dot: AMBER, label: 'LOA sent', date: fmtDate(loaSent),
      sub: signers.length ? signers.map(sg => ({ text: `AO${sg.position}`, ok: sg.status === 'verified' })) : null });
  }

  // Notices served, each with its delivery and any hard copy posted afterwards.
  let s10Row = false;
  for (const { notice, letter, copies } of notices) {
    const info = noticeDeliveryInfo(notice, letter);
    if (notice.section_10) s10Row = true;
    const branches = copies.map(c => {
      const ci = noticeDeliveryInfo({ delivery_method: 'posted' }, c);
      return { key: c.id, label: 'Hard copy posted', date: fmtDate(c.created_at), text: ci.text, tracking: c.testmode ? null : ci };
    });
    rows.push({
      key: `n-${notice.id}`, ts: tsOf(notice.notice_date) || tsOf(notice.created_at), dot: GREEN,
      proof: notice.proof_of_postage || [],
      proofNoticeId: ['', 'saved', 'self_posted'].includes(notice.delivery_method || '') ? notice.id : null,
      label: `${noticeSectionsLabel(notice)} served`, date: fmtDate(notice.notice_date),
      text: info.text, tracking: notice.delivery_method === 'posted' && !letter?.testmode ? info : null,
      onClick: () => window.dispatchEvent(new CustomEvent('ely:open-notice-copy', { detail: { noticeId: notice.id, aoKey } })),
      title: 'Open this notice to post a hard copy', branches,
    });
  }

  for (const l of unrecorded) {
    rows.push({
      key: `u-${l.id}`, ts: tsOf(l.created_at), dot: AMBER, label: 'Letter posted — notice not recorded', date: fmtDate(l.created_at),
      text: 'Tap to record it as served', onClick: () => window.dispatchEvent(new CustomEvent('ely:record-posted-notice', { detail: { letterId: l.id, aoKey, postedAt: l.created_at } })),
      title: 'Record this notice as served',
    });
  }

  // Dates held on the owner itself.
  const s10 = ao?.s10_served_date || ao?.s10ServedDate;
  if (s10 && !s10Row) rows.push({ key: 's10', ts: tsOf(s10), dot: GREEN, label: 'Section 10 notice served', date: fmtDate(s10) });
  const s104b = ao?.s104b_served_date || ao?.s104bServedDate;
  if (s104b) rows.push({ key: 's104b', ts: tsOf(s104b), dot: GREEN, label: 'Section 10(4)(b) served', date: fmtDate(s104b) });
  if (soc) rows.push({ key: 'soc', ts: tsOf(soc.created_at), dot: BLUE, label: 'SOC generated', date: fmtDate(soc.created_at), onClick: () => onOpenSOC?.(ao), title: 'Open the Schedule of Condition editor' });
  const drafted = ao?.award_generated_at || ao?.awardGeneratedAt;
  if (drafted) rows.push({ key: 'draft', ts: tsOf(drafted), dot: BLUE, label: 'Draft award created', date: fmtDate(drafted) });
  const awardServed = ao?.award_served_date || ao?.awardServedDate;
  const awardList = Array.isArray(ao?.award_history) ? ao.award_history.filter(a => a.date) : [];
  if (awardList.length) {
    for (const a of awardList) rows.push({ key: `award-${a.id}`, ts: tsOf(a.date), dot: GREEN, label: 'Award served', date: fmtDate(a.date),
      text: a.method === 'self_posted' ? 'Posted by me' : '', proof: a.proof || [] });
  } else if (awardServed) rows.push({ key: 'award', ts: tsOf(awardServed), dot: GREEN, label: 'Award served', date: fmtDate(awardServed) });
  const dissent = ao?.dissent_received_date || ao?.dissentReceivedDate;
  if (dissent) rows.push({ key: 'dissent', ts: tsOf(dissent), dot: AMBER, label: 'Dissent received', date: fmtDate(dissent) });

  if (!rows.length) return null;
  rows.sort((a, b) => a.ts - b.ts);

  // Second line under a row: how it was delivered, and the tracking link for a posted letter.
  const metaLine = (text, t) => {
    if (!text && !t) return null;
    return (
      <div style={{ color: 'var(--text2)', fontSize: 12 }}>
        {text}
        {t && (t.trackingUrl
          ? <>{text ? ' · ' : ''}Tracking: <Link href={t.trackingUrl}>{t.trackingNumber}</Link></>
          : <span style={{ color: 'var(--text3)' }}>{text ? ' · ' : ''}tracking to follow</span>)}
      </div>
    );
  };

  const isSide = placement === 'side';
  return (
    <div style={{
      ...(isSide ? { float: 'right', width: 'min(340px, 100%)', margin: '0 0 12px 16px' } : { margin: '12px 0 0' }),
      background: 'var(--bg2, #f6f7f9)', border: '1px solid var(--border, #e5e7eb)', borderRadius: 12, padding: '10px 12px 8px',
      fontSize: 12.5, lineHeight: 1.45, textAlign: 'left', boxSizing: 'border-box',
    }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.7px', textTransform: 'uppercase', color: 'var(--text3)', marginBottom: 6 }}>Progress</div>
      <div style={{ position: 'relative' }}>
        <div style={{ position: 'absolute', left: 4.5, top: 9, bottom: 9, width: 2, background: 'var(--border, #e2e5ea)', borderRadius: 2 }} />
        {rows.map(r => (
          <div key={r.key} style={{ position: 'relative', padding: '3px 0' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <span style={{ width: 11, height: 11, borderRadius: '50%', background: r.dot, border: '2px solid var(--bg2, #f6f7f9)', boxSizing: 'content-box', marginTop: 3, flexShrink: 0, zIndex: 1 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {r.onClick ? <Link onClick={r.onClick}>{r.label}</Link> : <span style={{ fontWeight: 600, color: 'var(--text)' }}>{r.label}</span>}
                  </span>
                  {r.date ? <span style={{ color: 'var(--text3)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.date}</span> : null}
                </div>
                {metaLine(r.text, r.tracking)}
                {(r.proof || []).filter(f => f.web_url).map(f => (
                  <div key={f.id} style={{ marginTop: 2 }}>
                    <a href={f.web_url} target="_blank" rel="noreferrer" style={{ color: 'var(--blue)', fontSize: 11, fontWeight: 600 }}>Proof of postage ↗</a>
                  </div>
                ))}
                {r.proofNoticeId ? <ProofAdd projectId={projectId} aoKey={aoKey} noticeId={r.proofNoticeId} hasProof={(r.proof || []).length > 0} onDone={() => load(true)} /> : null}
                {r.sub ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                    {r.sub.map(s => (
                      <span key={s.text} style={{ fontSize: 11, fontWeight: 600, padding: '1px 8px', borderRadius: 99,
                        background: s.ok ? 'rgba(34,197,94,0.12)' : 'rgba(245,158,11,0.14)', color: s.ok ? '#15803d' : '#b45309' }}>
                        {s.text} {s.ok ? '✓ signed' : 'pending'}
                      </span>
                    ))}
                  </div>
                ) : null}
                {(r.branches || []).map(b => (
                  <div key={b.key} style={{ marginTop: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: 'var(--text)' }}>
                      <span style={{ fontWeight: 600 }}><span style={{ color: 'var(--text3)', fontWeight: 400 }}>↳ </span>{b.label}</span>
                      <span style={{ color: 'var(--text3)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{b.date}</span>
                    </div>
                    <div style={{ paddingLeft: 14 }}>{metaLine(b.text, b.tracking)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
