import { aoNoNoticeDays } from '../../utils/aoAttention';
import ProjectNotes from './ProjectNotes';
import { getSocVisits, socFieldsFromVisits, newVisitId, SOC_STATUSES } from '../../utils/socVisits';
import { getAwardHistory, awardFieldsFromHistory, addAward, newAwardId, AWARD_METHODS } from '../../utils/awardHistory';
import AORecordsEditor from './AORecordsEditor';
import { triggerAoResponseEmail } from '../../utils/autoEmail';
import { completionCheck } from '../../utils/projectCompletion.js';
import { useState, useEffect, useRef, useCallback } from 'react';
import NoraTyping from '../shared/NoraTyping';
import { useApp } from '../../state/appStore';
import TaskEditModal from './TaskEditModal';
import LandRegistryUpload from './LandRegistryUpload';
import { useEly } from '../../hooks/useEly';
import AddAdjoiningOwnerCard from '../chat/AddAdjoiningOwnerCard';
import NewContactCard from '../chat/NewContactCard';
import { freshenProjectDocuments, freshenProjectDocumentsWithin } from '../../utils/indexProjectDocuments';
import { usePendingReply, markPendingReply, clearPendingReply } from '../../hooks/usePendingReply';
import { saveAdjoiningOwners } from '../../utils/adjoiningOwners';
import { sortAOsNumerically } from '../../utils/aoUtils';
import ClausePanel from './ClausePanel';
import { useSpeech } from '../../hooks/useSpeech';
import { copyToClipboard } from '../chat/ChatMessage';
import { showToast } from '../../utils/toast';
import useDocumentGenerator from '../../hooks/useDocumentGenerator';
import NoticeServingModal from './NoticeServingModal';
import NoticeReviewModal from './NoticeReviewModal';
import NoticeHistoryModal from './NoticeHistoryModal';
import { buildBOLOAPlaceholders, buildAOLOAPlaceholders, buildLOAFileName, buildBOLOAPdfPlaceholders, buildAOLOAPdfPlaceholders, buildASLOAPdfPlaceholders, buildLOAPdfFileName } from '../../utils/buildLOAPlaceholders';
import { buildNoticePlaceholders } from '../../utils/buildNoticePlaceholders';
import { buildAwardPlaceholders } from '../../utils/buildAwardPlaceholders';
import sb from '../../supabaseClient';
import { getCurrentUserEmail } from '../../utils/getCurrentUserEmail';
import { getFirmIdentity } from '../../utils/firmIdentity';
import { createAOFolder, uploadDocument } from '../../utils/providers';
import PizZip from 'pizzip';
import ChatInputBar from '../shared/ChatInputBar';
import { daysSinceProgress } from '../../utils/aoProgress';
import { splitDraftMessage, combineReplyAndDraft, expandNoteAndDraft } from './splitDraftMessage.js';
import AOTrail from './AOTrail';
import PdfEditor from '../pdf/PdfEditor';
import { logDiag } from '../../utils/draftUtils';
import ReplyActions from '../shared/ReplyActions';
import { latestMessage, latestMessageText } from '../../utils/latestMessage';

function useWindowWidth() {
  const [width, setWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);

  useEffect(() => {
    const handler = () => setWidth(window.innerWidth);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);

  return width;
}

const aoAddress = ao => ao?.premise || ao?.reg_addr || ao?.address || '';
const aoServiceAddress = ao => ao?.service_address || ao?.serviceAddress || ao?.reg_addr || aoAddress(ao);
const aoSurvName = ao => ao?.surv_name || ao?.surveyorName || '';
const aoSurvFirm = ao => ao?.surv_firm || ao?.surveyorFirm || '';
const aoSurvEmail = ao => ao?.surv_email || ao?.surveyorEmail || '';
const aoSurvPhone = ao => ao?.surv_phone || ao?.surveyorPhone || '';
const aoConsent = ao => ao?.consent_deadline || ao?.consentDeadline || '';
const aoNotice = ao => ao?.notice_served_date || ao?.noticeServedDate || '';
const aoS10 = ao => ao?.s10_deadline || ao?.s10Deadline || '';
const aoS10Served = ao => ao?.s10_served_date || ao?.s10ServedDate || '';
const ao104BServed = ao => ao?.s104b_served_date || ao?.s104bServedDate || '';
const aoName2 = ao => ao?.name2 || '';

const STAGES = ['Notice served', 'Consent', 'Appt made', 'Award', 'Complete'];

function fmtDate(d) {
  if (!d) return '';

  try {
    return new Date(d).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function daysUntil(d) {
  if (!d) return null;
  return Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);
}

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function addDaysIsoFromDate(value, days) {
  const [year, month, day] = String(value || todayIso()).split('-').map(Number);
  const d = new Date(year, month - 1, day);
  d.setDate(d.getDate() + Number(days || 0));
  // Fixed 2026-09-19, real, confirmed bug found live: toISOString()
  // converts through UTC. In any timezone ahead of UTC (e.g. UK
  // British Summer Time, UTC+1, in effect this exact month), a date
  // constructed at local midnight lands on the previous UTC day once
  // converted, silently shifting every deadline this function
  // computes back by one day - confirmed directly: 2026-09-19 + 14
  // days produced 2026-10-02 under Europe/London, 2026-10-03 (the
  // correct answer) under UTC. Legal deadlines (Section 10, 10(4)(b))
  // must never depend on which timezone the code happens to run in -
  // building the string from the date object's own local getters
  // avoids the UTC round-trip entirely.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function ordinalSuffix(day) {
  const n = Number(day);
  if ([11, 12, 13].includes(n % 100)) return 'th';
  if (n % 10 === 1) return 'st';
  if (n % 10 === 2) return 'nd';
  if (n % 10 === 3) return 'rd';
  return 'th';
}

function formatLongNoticeDate(value) {
  if (!value) return '';

  const [year, month, day] = String(value).split('-').map(Number);
  if (!year || !month || !day) return '';

  const date = new Date(year, month - 1, day);
  const monthName = date.toLocaleString('en-GB', { month: 'long' });

  return `${day}${ordinalSuffix(day)} ${monthName} ${year}`;
}

function aoSOCDate(ao) {
  return ao?.soc_agreed_date || ao?.soc_date || ao?.schedule_of_condition_date || ao?.scheduleOfConditionDate || '';
}

function aoSOCTime(ao) {
  return ao?.soc_time || ao?.socTime || '';
}

function fmtTime(value) {
  if (!value) return '';

  const [hours, minutes = '00'] = String(value).split(':');
  const h = Number(hours);

  if (!Number.isFinite(h)) return String(value);

  return `${String(h).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatSOCBadgeDate(value) {
  return formatLongNoticeDate(value) || fmtDate(value) || value || '';
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function safeFilePart(value) {
  return String(value || 'Document')
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 80);
}

function safeNoticeFilePart(value) {
  return String(value || 'Document')
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

function addDocxToZip(zip, fileName, b64) {
  if (!zip || !b64) return;
  zip.file(fileName, b64, { base64: true });
}

function downloadB64File(b64, fileName, mimeType) {
  const byteCharacters = atob(b64);
  const byteNumbers = new Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i += 1) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }
  const blob = new Blob([new Uint8Array(byteNumbers)], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

function joinOwnerNames(name1, name2) {
  const a = String(name1 || '').trim();
  const b = String(name2 || '').trim();
  if (a && b) return `${a} & ${b}`;
  return a || b || '';
}

function buildNoticeMergeData({ project, ao, sectionKey, includeCover = false, noticeDate: suppliedNoticeDate, allSections = [], section2Subsections = '', section1Is2 = false, worksItems = [], extraOptions = {} }) {
  const noticeDate = suppliedNoticeDate || todayIso();
  const boPremise = project?.bo_premise_address || project?.address || '';
  const aoPremise = aoAddress(ao);

  const sectionLabels = {
    s1: 'Section 1(5)',
    s2: 'Section 2(2)',
    s3: 'Section 3',
    s6: 'Section 6(1)',
    s10: 'Section 10',
    s10_4b: 'Section 10(4)(b)',
    s10_4b_ao: 'Section 10(4)(b)',
    s10_4b_surv: 'Section 10(4)(b)',
    cover: 'Covering Letter',
  };

  const fileLabels = {
    s1: 'Section 1(5) Notice',
    s2: 'Section 2(2) Notice',
    s3: 'Section 3 Notice',
    s6: 'Section 6(1) Notice',
    s10: 'Section 10 Notice',
    s10_4b: '10(4)(b) Letter',
    s10_4b_ao: '10(4)(b) Letter to AO',
    s10_4b_surv: '10(4)(b) Surveyor Appointment',
    cover: 'Covering Letter',
  };

  const fileAddress = aoPremise || 'Address not recorded';
  const fileBase = `${safeNoticeFilePart(fileLabels[sectionKey] || sectionKey)} - ${safeNoticeFilePart(fileAddress)}`;

  const originalNoticeDate =
    sectionKey === 's10'
      ? (
          ao?.notice_served_date ||
          ao?.noticeServedDate ||
          ao?.notice_date ||
          noticeDate
        )
      : noticeDate;

  const placeholders = buildNoticePlaceholders(project, ao, { ...extraOptions,
    noticeType: sectionKey,
    noticeSection: sectionLabels[sectionKey] || sectionKey,
    noticeDate,
    originalNoticeDate,
    section10NoticeDate: noticeDate,
    notifiableWorks: worksItems?.length
      ? worksItems.map(w => typeof w === 'object' ? (w.text || w.item || '') : String(w)).filter(Boolean).join('\n')
      : (project?.works || ''),
    works_items: (worksItems?.length
      ? worksItems.map(w => ({ item: typeof w === 'object' ? (w.text || w.item || '') : String(w) })).filter(w => w.item)
      : (project?.works ? [{ item: project.works }] : [])),
    includeCover,
    allSections: allSections.length ? allSections : [sectionKey],
    section2Subsections,
    section1Is2,
  });

  return {
    ...placeholders,
    project_id: project?.id || '',
    ao_id: ao?.id || String(ao?.num || ''),
    file_name: `${fileBase}.docx`,
    category: 'notice',
    section_type: sectionKey,
    source_template: sectionKey,
  };
}

function todayISODate() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysISO(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function aoKeyMatches(a, target) {
  if (!a || !target) return false;
  if (a.id && target.id) return a.id === target.id;
  if (a.num && target.num) return a.num === target.num;
  return a.name === target.name && aoAddress(a) === aoAddress(target);
}

function isAOResolved(ao) {
  const st = (ao?.status || '').toLowerCase();
  return ['consent', 'dissent', 's10', 'section_10_served', 'award', 'complete'].includes(st);
}

function hasS10BeenServed(ao) {
  const st = (ao?.status || '').toLowerCase();
  return st === 's10' || st === 'section_10_served' || !!ao?.s10_served_date || !!ao?.s10ServedDate;
}

function consentPeriodExpired(ao) {
  const cd = aoConsent(ao);
  if (!cd || isAOResolved(ao)) return false;
  return new Date(cd).getTime() < Date.now();
}

function getAOStatusMeta(ao, projectRole = 'BO', addedAt = null) {
  const st = (ao?.status || '').toLowerCase();
  const noticed = !!aoNotice(ao);
  const s10Served = hasS10BeenServed(ao);
  const s104bServed = !!ao104BServed(ao);
  const awardServed = !!(ao?.award_served_date || ao?.awardServedDate);
  const awardGenerated = !!(ao?.award_generated_at || ao?.awardGeneratedAt || st === 'award');
  // A surveyor name on an AO whose Section 10 has run out is only the details for the 10(4)(b) appointment papers (the app asks
  // for them to be added to the AO card before serving), so it does not count as appointed until 10(4)(b) has been served.
  const surveyorAppointed = !!(aoSurvName(ao) && (st === 'dissent' || s104bServed));
  const overdue = consentPeriodExpired(ao);
  const s10Deadline = daysUntil(aoS10(ao));

  if (projectRole === 'AO' && ao?.appointed_by_me) {
    return { label: 'Your AO client', colour: '#a855f7', action: null };
  }

  // Award served — final state
  if (awardServed || st === 'complete') {
    return { label: 'Award served', colour: '#22c55e', action: null };
  }

  // Award drafted — 10-day countdown
  if (st === 'award') {
    const awardDeadline = ao?.award_deadline || ao?.awardDeadline;
    if (awardDeadline) {
      const daysLeft = Math.ceil((new Date(awardDeadline).getTime() - Date.now()) / 86400000);
      if (daysLeft <= 0) {
        return { label: `Award draft overdue (${Math.abs(daysLeft)}d)`, colour: '#ef4444', action: 'extend_award_deadline' };
      }
      return { label: `Draft award (${daysLeft}d left)`, colour: '#f59e0b', action: 'serve_award' };
    }
    return { label: 'Draft award', colour: '#f59e0b', action: 'serve_award' };
  }

  // Consent
  if (st === 'consent') {
    return { label: 'Consent received', colour: '#22c55e', action: null };
  }

  // Dissent — agreed surveyor
  if (st === 'dissent' && ao?.agreed_surveyor) {
    return { label: 'Agreed surveyor', colour: '#22c55e', action: null };
  }

  // Dissent — named surveyor appointed
  if (st === 'dissent' && surveyorAppointed) {
    return { label: 'Surveyor appointed', colour: '#22c55e', action: null };
  }

  // Dissent — no surveyor yet
  if (st === 'dissent') {
    return { label: 'Dissent received', colour: '#f59e0b', action: null };
  }

  // 104b served — awaiting surveyor appointment
  if (s104bServed) {
    return { label: surveyorAppointed ? 'Surveyor appointed' : '10(4)(b) served', colour: '#22c55e', action: null };
  }

  // S10 served — countdown to 104b
  if (s10Served) {
    if (s10Deadline !== null && s10Deadline <= 0) {
      // S10 deadline expired — check if surveyor appointed
      if (surveyorAppointed) {
        return { label: 'Surveyor appointed', colour: '#22c55e', action: null };
      }
      return { label: 'Serve 10(4)(b)', colour: '#ef4444', action: 'serve_104b' };
    }
    return {
      label: s10Deadline === null ? 'S.10 served' : s10Deadline === 0 ? 'S.10 expires today' : `S.10 -- ${s10Deadline}d left`,
      colour: s10Deadline !== null && s10Deadline <= 3 ? '#f59e0b' : '#22c55e',
      action: null,
    };
  }

  // Notice served — overdue, serve S10
  if (noticed && overdue) {
    return { label: 'Serve Section 10', colour: '#ef4444', action: 'serve_s10' };
  }

  // Notice served — within deadline
  if (noticed) {
    return { label: 'Notice served', colour: '#22c55e', action: null };
  }

  // 28 Nov 2026, on request: an adjoining owner who has been added but had no notice served within 7 days goes red,
  // so a job cannot be forgotten. The generic Serve notice card below the AO cards is still where it gets served.
  const noNotice = noticed ? null : aoNoNoticeDays(ao, addedAt);
  if (noNotice !== null) return { label: `No notice served (${noNotice}d)`, colour: '#ef4444', action: null };

  // Fixed 2026-09-11, on request: this used to prompt "Serve notice"
  // on the AO card itself for an AO nothing has happened to yet —
  // but the whole point of the generic, always-available Serve
  // notice card (below all AO cards) is that it should be the one
  // and only place notices get served from, for any AO, first or
  // subsequent, not duplicated back onto the individual card too.
  // Nothing to show here at this stage — the AO simply has no
  // status yet, exactly as it should read before its first notice.
  return { label: '', colour: '#3b82f6', action: null };
}

function fmtGBP(v) {
  const n = parseFloat(v) || 0;
  return `£${n.toLocaleString('en-GB', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function getAOColour(ao, projectRole = 'BO', addedAt = null) {
  return getAOStatusMeta(ao, projectRole, addedAt).colour || '#9ca3af';
}

function getProjectColour(project) {
  const role = (project.role || project.appointment_role || 'BO').toUpperCase();
  const aos = project.aos || [];
  const modalAOs = Array.isArray(aos) && aos.length ? aos : (Array.isArray(project?.aos) ? project.aos : []);

  if (role === 'AO') return '#a855f7';
  if (!aos.length) return '#9ca3af';

  const now = Date.now();

  const hasOverdue = aos.some(ao => {
    const cd = aoConsent(ao);
    const sd = aoS10(ao);
    const st = (ao.status || '').toLowerCase();

    return (
      (cd && new Date(cd).getTime() < now && !isAOResolved(ao)) ||
      (sd && new Date(sd).getTime() < now && !['consent', 'dissent', 's10', 'section_10_served', 'award', 'complete'].includes(st))
    );
  });

  if (hasOverdue) return '#ef4444';

  if (aos.some(ao => aoNotice(ao) || aoConsent(ao) || (ao.status || '').toLowerCase() === 'notice_served')) {
    return '#22c55e';
  }

  return '#9ca3af';
}

function getRole(project) {
  return (project.role || project.appointment_role || 'BO').toUpperCase() === 'AO' ? 'AO' : 'BO';
}

function getPrimaryAO(project) {
  return (project.aos || [])[0] || null;
}

function getAppointmentAddress(project) {
  const role = getRole(project);
  const primaryAO = getPrimaryAO(project);

  if (project.appointment_address) return project.appointment_address;
  if (role === 'AO') return aoAddress(primaryAO) || project.address || project.bo_premise_address || '';
  return project.address || project.bo_premise_address || '';
}

function getAppointmentName(project) {
  const role = getRole(project);
  const primaryAO = getPrimaryAO(project);

  if (project.appointment_name) return project.appointment_name;
  if (role === 'AO') return primaryAO?.name || '';
  return project.bo || project.bo_1_name || '';
}

const card = (extra = {}) => ({
  background: 'var(--bg2)',
  border: '1px solid var(--border)',
  borderRadius: 16,
  ...extra,
});

async function updateProjectSafely(projectId, payload) {
  let p = { ...payload };
  let lastError = null;

  for (let i = 0; i < 12; i += 1) {
    const { data, error } = await sb
      .from('projects')
      .update(p)
      .eq('id', projectId)
      .select('*')
      .single();

    if (!error) return data;

    lastError = error;

    const missingColumn = error.message?.match(/Could not find the '([^']+)' column/)?.[1];

    if (missingColumn && Object.prototype.hasOwnProperty.call(p, missingColumn)) {
      const nextPayload = { ...p };
      delete nextPayload[missingColumn];
      p = nextPayload;
      continue;
    }

    throw error;
  }

  throw lastError || new Error('Could not save.');
}

const mInput = {
  width: '100%',
  padding: '8px 12px',
  fontSize: 13.5,
  background: '#fff',
  border: '1px solid #dfe3ea',
  borderRadius: 10,
  color: 'var(--text)',
  outline: 'none',
  boxSizing: 'border-box',
};

const mSection = {
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: 18,
  padding: 16,
};

function ModalShell({ title, children, onClose }) {
  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      zIndex: 800,
      background: 'rgba(15,23,42,0.55)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 18,
    }}>
      <div style={{
        width: 760,
        maxWidth: '96vw',
        maxHeight: '88vh',
        overflowY: 'auto',
        background: '#eef1f5',
        border: '1px solid #d8dde6',
        borderRadius: 22,
        boxShadow: '0 24px 70px rgba(15,23,42,0.35)',
      }}>
        <div style={{
          position: 'sticky',
          top: 0,
          zIndex: 2,
          background: '#eef1f5',
          padding: '18px 22px 12px',
          borderBottom: '1px solid #d8dde6',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)' }}>
            {title}
          </div>

          <button onClick={onClose} style={{
            border: 'none',
            background: 'transparent',
            color: 'var(--text3)',
            cursor: 'pointer',
            fontSize: 24,
            lineHeight: 1,
          }}>
            ×
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <div>
      <div style={{
        fontSize: 11,
        fontWeight: 700,
        color: 'var(--text3)',
        textTransform: 'uppercase',
        letterSpacing: '0.55px',
        marginBottom: 5,
      }}>
        {label}
      </div>

      {hint && (
        <div style={{
          fontSize: 11.5,
          color: 'var(--text3)',
          lineHeight: 1.4,
          marginBottom: 5,
        }}>
          {hint}
        </div>
      )}

      {children}
    </div>
  );
}

function AddressBlock({
  premise,
  service,
  serviceSame,
  onPremise,
  onService,
  onToggle,
  premiseLabel = 'Premise address',
  premiseHint,
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Field label={premiseLabel} hint={premiseHint}>
        <input
          value={premise}
          onChange={e => onPremise(e.target.value)}
          style={mInput}
          placeholder="Full address including postcode"
        />
      </Field>

      <label style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        fontSize: 13,
        color: 'var(--text2)',
        cursor: 'pointer',
        userSelect: 'none',
      }}>
        <input type="checkbox" checked={serviceSame} onChange={e => onToggle(e.target.checked)} />
        Service / correspondence address is the same as premise address
      </label>

      {!serviceSame && (
        <Field
          label="Service / correspondence address"
          hint="Use this if the owner is a company with a different registered office, lives at a different address, or notices and awards should be served somewhere other than the property itself."
        >
          <input
            value={service}
            onChange={e => onService(e.target.value)}
            style={mInput}
            placeholder="Registered or correspondence address"
          />
        </Field>
      )}
    </div>
  );
}

function OwnerBlock({ title, optional, form, set }) {
  return (
    <div style={{ background: '#f8fafc', border: '1px solid #eef1f5', borderRadius: 14, padding: 14 }}>
      <div style={{
        fontSize: 11,
        fontWeight: 700,
        color: 'var(--text3)',
        textTransform: 'uppercase',
        letterSpacing: '0.55px',
        marginBottom: 10,
      }}>
        {title}{optional && <span style={{ fontWeight: 400, textTransform: 'none', marginLeft: 6 }}>(optional)</span>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Field label="Full name">
          <input value={form.name} onChange={e => set('name', e.target.value)} style={mInput} />
        </Field>

        <Field label="Email">
          <input value={form.email} onChange={e => set('email', e.target.value)} style={mInput} />
        </Field>

        <Field label="Phone">
          <input value={form.phone} onChange={e => set('phone', e.target.value)} style={mInput} />
        </Field>
      </div>
    </div>
  );
}

function SurveyorBlock({ title, form, set }) {
  const [suggestions, setSuggestions] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef(null);
  const debounceRef = useRef(null);

  const searchContacts = useCallback(async (query) => {
    if (!query || query.length < 2) {
      setSuggestions([]);
      return;
    }

    try {
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return;

      const { data } = await sb
        .from('contacts')
        .select('id, name, firm, email, phone')
        .ilike('name', `%${query}%`)
        .eq('type', 'surveyor')
        .eq('user_id', user.id)
        .limit(8);

      setSuggestions(data || []);
    } catch {
      setSuggestions([]);
    }
  }, []);

  const handleNameChange = (val) => {
    set('name', val);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => searchContacts(val), 250);
    setShowDropdown(true);
  };

  const selectContact = (contact) => {
    set('name', contact.name);
    set('firm', contact.firm || '');
    set('email', contact.email || '');
    set('phone', contact.phone || '');
    setSuggestions([]);
    setShowDropdown(false);
  };

  useEffect(() => {
    const handleClick = (e) => {
      if (!dropdownRef.current?.contains(e.target)) setShowDropdown(false);
    };

    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  return (
    <div style={{ background: '#f8fafc', border: '1px solid #eef1f5', borderRadius: 14, padding: 14 }}>
      <div style={{
        fontSize: 11,
        fontWeight: 700,
        color: 'var(--text3)',
        textTransform: 'uppercase',
        letterSpacing: '0.55px',
        marginBottom: 10,
      }}>
        {title}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div ref={dropdownRef} style={{ position: 'relative' }}>
          <Field label="Surveyor name">
            <input
              value={form.name}
              onChange={e => handleNameChange(e.target.value)}
              onFocus={() => form.name?.length >= 2 && setShowDropdown(true)}
              style={mInput}
              placeholder="Start typing to search contacts…"
              autoComplete="off"
            />
          </Field>

          {showDropdown && suggestions.length > 0 && (
            <div style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              zIndex: 100,
              background: '#fff',
              border: '1px solid #dfe3ea',
              borderRadius: 10,
              boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
              overflow: 'hidden',
            }}>
              {suggestions.map(c => (
                <div
                  key={c.id}
                  onMouseDown={() => selectContact(c)}
                  style={{
                    padding: '9px 14px',
                    cursor: 'pointer',
                    borderBottom: '1px solid #f0f0f0',
                    fontSize: 13,
                  }}
                  onMouseEnter={e => { e.currentTarget.style.background = '#f0f4ff'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = '#fff'; }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--text)' }}>
                    {c.name}
                  </div>
                  {c.firm && (
                    <div style={{ fontSize: 11.5, color: 'var(--text3)' }}>
                      {c.firm}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <Field label="Firm">
          <input value={form.firm} onChange={e => set('firm', e.target.value)} style={mInput} />
        </Field>

        <Field label="Email">
          <input value={form.email} onChange={e => set('email', e.target.value)} style={mInput} />
        </Field>

        <Field label="Phone">
          <input value={form.phone} onChange={e => set('phone', e.target.value)} style={mInput} />
        </Field>
      </div>
    </div>
  );
}

async function maybeSaveSurveyor(surv) {
  if (!surv?.name?.trim()) return;

  try {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;

    // Check by name + firm if no email, otherwise by email
    let existing;
    if (surv.email?.trim()) {
      const { data } = await sb
        .from('contacts')
        .select('id, name, firm, email, phone')
        .ilike('email', surv.email.trim())
        .eq('user_id', user.id)
        .limit(1);
      existing = data;
    } else {
      const { data } = await sb
        .from('contacts')
        .select('id, name, firm, email, phone')
        .ilike('name', surv.name.trim())
        .eq('user_id', user.id)
        .limit(1);
      existing = data;
    }

    if (existing?.length > 0) {
      // Update with any new details
      await sb.from('contacts').update({
        firm: surv.firm?.trim() || existing[0].firm,
        email: surv.email?.trim() || existing[0].email,
        phone: surv.phone?.trim() || existing[0].phone,
      }).eq('id', existing[0].id);
      return;
    }

    await sb.from('contacts').insert([{
      user_id: user.id,
      type: 'surveyor',
      name: surv.name.trim(),
      firm: surv.firm?.trim() || null,
      email: surv.email?.trim() || null,
      phone: surv.phone?.trim() || null,
    }]);
  } catch (err) {
    console.warn('Could not save surveyor to contacts:', err.message);
  }
}

function ProjectEditModal({ project, onSave, onClose, onGenerateLoa }) {
  const ip = project.bo_premise_address || project.address || '';
  const is = project.bo_service_address || project.bo_1_service_address || project.bo_address || ip;

  const [sameAddr, setSameAddr] = useState(false);
  const [form, setForm] = useState({
    role: project.role || project.surveyor_role || project.appointment_role || 'BO',
    premise: ip,
    service: is,
    bo1: {
      name: project.bo_1_name || project.bo || '',
      email: project.bo_1_email || project.bo_email || '',
      phone: project.bo_1_phone || project.bo_phone || '',
    },
    bo2: {
      name: project.bo_2_name || '',
      email: project.bo_2_email || '',
      phone: project.bo_2_phone || '',
    },
    // The building owner's surveyor (recorded when we act for the adjoining owner).
    bos: { name: project.bos_name || '', firm: project.bos_firm || '', email: project.bos_email || '', phone: project.bos_phone || '' },
    ref: project.ref || '',
    status: project.status || 'active',
    works: project.works || '',
    fee: project.fee ?? '',
  });

  const [saving, setSaving] = useState(false);

  const setBos = (k, v) => setForm(f => ({ ...f, bos: { ...f.bos, [k]: v } }));
  const setBo1 = (k, v) => setForm(f => ({ ...f, bo1: { ...f.bo1, [k]: v } }));
  const setBo2 = (k, v) => setForm(f => ({ ...f, bo2: { ...f.bo2, [k]: v } }));

  const handlePremise = v => setForm(f => ({ ...f, premise: v, service: sameAddr ? v : f.service }));
  const handleToggle = c => {
    setSameAddr(c);
    if (c) setForm(f => ({ ...f, service: f.premise }));
  };

  const handleSave = async () => {
    setSaving(true);

    try {
      if (form.role === 'AO') await maybeSaveSurveyor(form.bos);
      await onSave({ ...form, service: sameAddr ? form.premise : form.service });
      onClose();
    } catch (err) {
      alert(err.message || 'Could not save.');
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Edit project" onClose={onClose}>
      <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <div style={{
            fontSize: 11,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.55px',
            marginBottom: 8,
          }}>
            Your role
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {[
              { value: 'BO', title: "Building Owner's Surveyor", sub: 'Acting for the BO' },
              { value: 'AO', title: "Adjoining Owner's Surveyor", sub: 'Acting for the AO' },
            ].map(opt => (
              <button
                key={opt.value}
                onClick={() => setForm(f => ({ ...f, role: opt.value }))}
                style={{
                  textAlign: 'left',
                  padding: '13px 15px',
                  borderRadius: 14,
                  border: form.role === opt.value ? '2px solid var(--blue)' : '1px solid #e5e7eb',
                  background: form.role === opt.value ? 'var(--blue-bg)' : '#fff',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text)' }}>
                  {opt.title}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                  {opt.sub}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Building owner property
          </div>

          <AddressBlock
            premise={form.premise}
            service={form.service}
            serviceSame={sameAddr}
            onPremise={handlePremise}
            onService={v => setForm(f => ({ ...f, service: v }))}
            onToggle={handleToggle}
            premiseHint="The Building Owner's property or the property where the works are taking place."
          />
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Building owner details
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <OwnerBlock title="Owner 1" form={form.bo1} set={setBo1} />
            <OwnerBlock title="Owner 2" optional form={form.bo2} set={setBo2} />
          </div>
        </div>

        {form.role === 'AO' && (
          <div style={mSection}>
            <div style={{
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--text3)',
              textTransform: 'uppercase',
              letterSpacing: '0.6px',
              marginBottom: 12,
            }}>
              Building owner's surveyor
            </div>

            <SurveyorBlock title="BO Surveyor" form={form.bos} set={setBos} />
          </div>
        )}

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Project details
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Reference">
              <input value={form.ref} onChange={e => setForm(f => ({ ...f, ref: e.target.value }))} style={mInput} />
            </Field>

            <Field label="Status">
              <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} style={mInput}>
                <option value="active">Active</option>
                <option value="complete">Complete</option>
                <option value="on_hold">On hold</option>
                <option value="dispute">Dispute</option>
              </select>
            </Field>

            <div style={{ gridColumn: '1/-1' }}>
              <Field label="Works description">
                <textarea
                  rows={1}
                  value={form.works}
                  onChange={e => setForm(f => ({ ...f, works: e.target.value }))}
                  style={{ ...mInput, resize: 'vertical' }}
                />
              </Field>
            </div>

            <Field label="Projected fee (£)">
              <input value={form.fee} onChange={e => setForm(f => ({ ...f, fee: e.target.value }))} style={mInput} />
            </Field>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          {/* Added 2026-09-11, on request: permanent override — the
              main BO card's own Send LoA button disappears once it's
              actually been sent; this stays available here regardless,
              in case it's ever needed again. */}
          {onGenerateLoa ? (
            <button
              type="button"
              onClick={onGenerateLoa}
              className="btn btn-sm btn-ghost"
              style={{ cursor: 'pointer', borderRadius: 99 }}
            >
              🔥 Send LoA
            </button>
          ) : <div />}

          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={onClose} className="btn btn-sm btn-ghost" style={{ cursor: 'pointer', borderRadius: 99 }}>
              Cancel
            </button>

            <button onClick={handleSave} disabled={saving} className="btn btn-sm btn-primary" style={{ cursor: saving ? 'not-allowed' : 'pointer', borderRadius: 99 }}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

function AOEditModal({ projectId, ao, mode, onSave, onClose, onDelete, onSetStatus, onGenerateLoa, onOpenNoticeHistory }) {
  const isNew = mode === 'add' || ao?._mode === 'add' || ao?.isNew === true;
  const ip = aoAddress(ao || {});
  const is = aoServiceAddress(ao || {}) || ip;

  const [sameAddr, setSameAddr] = useState(false);
  const [form, setForm] = useState({
    premise: ip,
    service: is,
    ao1: { name: ao?.name || '', email: ao?.email || '', phone: ao?.phone || '' },
    ao2: { name: ao?.name2 || '', email: ao?.email2 || '', phone: ao?.phone2 || '' },
    surv: { name: aoSurvName(ao || {}), firm: aoSurvFirm(ao || {}), email: aoSurvEmail(ao || {}), phone: aoSurvPhone(ao || {}) },
    third: { name: ao?.third_surveyor_name || '', firm: ao?.third_surveyor_firm || '', email: ao?.third_surveyor_email || '', phone: ao?.third_surveyor_phone || '' },
    // Added 2026-09-03, on request: a direct way to set the SOC date
    // manually — needed for a backdated Schedule of Condition (one
    // completed outside the system, or before it was tracked here),
    // as a genuine alternative to the calendar-linked flow, which
    // only records a date going forward from when the calendar event
    // is created.
    // Every SOC visit is kept (see utils/socVisits.js): the card shows the latest, this lists them all.
    socVisits: getSocVisits(ao || {}),
    awardHistory: getAwardHistory(ao || {}),
    noticeEdits: {},
    noticeDeletes: [],
  });

  const [saving, setSaving] = useState(false);

  const setAo1 = (k, v) => setForm(f => ({ ...f, ao1: { ...f.ao1, [k]: v } }));
  const setAo2 = (k, v) => setForm(f => ({ ...f, ao2: { ...f.ao2, [k]: v } }));
  const setSurv = (k, v) => setForm(f => ({ ...f, surv: { ...f.surv, [k]: v } }));
  const setThird = (k, v) => setForm(f => ({ ...f, third: { ...f.third, [k]: v } }));

  const handlePremise = v => setForm(f => ({ ...f, premise: v, service: sameAddr ? v : f.service }));
  const handleToggle = c => {
    setSameAddr(c);
    if (c) setForm(f => ({ ...f, service: f.premise }));
  };

  // Land Registry upload (add mode only): fills the property and the owners'
  // names once the user has confirmed what was read. Only the first two owners
  // fit the form. The service address is only changed if the user ticked it.
  const applyLandRegistry = (patch) => {
    setForm(f => {
      const service = patch.useService ? patch.aoService : (patch.aoPremise || f.premise);
      return {
        ...f,
        premise: patch.aoPremise || f.premise,
        service,
        ao1: { ...f.ao1, name: patch.ao1Name || f.ao1.name },
        ao2: { ...f.ao2, name: patch.ao2Name || f.ao2.name },
      };
    });
    setSameAddr(!patch.useService);
  };

  const handleSave = async () => {
    setSaving(true);

    try {
      await maybeSaveSurveyor(form.surv);
      await maybeSaveSurveyor(form.third);
      await onSave({ ...form, service: sameAddr ? form.premise : form.service });
      onClose();
    } catch (err) {
      alert(err.message || 'Could not save AO.');
      setSaving(false);
    }
  };

  return (
    <ModalShell title={isNew ? 'Add adjoining owner' : 'Edit adjoining owner'} onClose={onClose}>
      <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Adjoining property
          </div>

          {isNew && (
            <div style={{ marginBottom: 12 }}>
              <LandRegistryUpload target="ao" onApply={applyLandRegistry} />
            </div>
          )}

          <AddressBlock
            premise={form.premise}
            service={form.service}
            serviceSame={sameAddr}
            onPremise={handlePremise}
            onService={v => setForm(f => ({ ...f, service: v }))}
            onToggle={handleToggle}
            premiseHint="The adjoining property relevant to this party wall matter."
          />
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Adjoining owner details
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <OwnerBlock title="Owner 1" form={form.ao1} set={setAo1} />
            <OwnerBlock title="Owner 2" optional form={form.ao2} set={setAo2} />
          </div>
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            AO surveyor
          </div>

          <SurveyorBlock title="AO Surveyor" form={form.surv} set={setSurv} />
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Third surveyor
          </div>

          <SurveyorBlock title="Third Surveyor" form={form.third} set={setThird} />
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Schedule of Condition
          </div>
          {/* Added 2026-09-03, on request: a direct way to set the
              SOC date manually, for a backdated Schedule of
              Condition — one completed outside the system, or before
              it was tracked here. The calendar-linked flow still
              works for a forward-dated SOC; this is the missing
              alternative for one already done. */}
          <label style={{ fontSize: 11, color: 'var(--text3)', display: 'block', marginBottom: 4 }}>
            SOC visits — every one is kept; the card shows the latest that is not cancelled
          </label>
          {form.socVisits.length === 0 && (
            <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic', marginBottom: 8 }}>No Schedule of Condition recorded yet.</div>
          )}
          {form.socVisits.map((v, i) => (
            <div key={v.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
              <input
                id={`soc-visit-date-${v.id}`}
                type="date"
                value={v.date ? String(v.date).slice(0, 10) : ''}
                onChange={e => setForm(f => ({ ...f, socVisits: f.socVisits.map(x => (x.id === v.id ? { ...x, date: e.target.value } : x)) }))}
                style={{ ...mInput, width: 'auto', flex: '1 1 140px' }}
              />
              <select
                id={`soc-visit-status-${v.id}`}
                value={v.status}
                onChange={e => setForm(f => ({ ...f, socVisits: f.socVisits.map(x => (x.id === v.id ? { ...x, status: e.target.value } : x)) }))}
                style={{ ...mInput, width: 'auto' }}
              >
                {SOC_STATUSES.map(st => <option key={st} value={st}>{st.charAt(0).toUpperCase() + st.slice(1)}</option>)}
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm(`Delete this Schedule of Condition${v.date ? ` (${String(v.date).slice(0, 10)})` : ''}?${v.task_id ? ' Its diary entry will be removed too.' : ''} It is only removed once you save.`)) return;
                  setForm(f => ({ ...f, socVisits: f.socVisits.filter(x => x.id !== v.id) }));
                }}
                style={{ background: 'transparent', border: '1px solid var(--red)', color: 'var(--red)', borderRadius: 99, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}
              >
                Delete
              </button>
              {i === form.socVisits.length - 1 && form.socVisits.length > 1 && <span style={{ fontSize: 11, color: 'var(--text3)' }}>latest</span>}
            </div>
          ))}
          <button
            type="button"
            onClick={() => setForm(f => ({ ...f, socVisits: [...f.socVisits, { id: newVisitId(), date: '', time: '', status: 'booked', task_id: '' }] }))}
            style={{ background: 'transparent', border: '1px dashed var(--border)', color: 'var(--blue)', borderRadius: 99, padding: '5px 12px', fontSize: 12, cursor: 'pointer' }}
          >
            + Add another SOC
          </button>
          {!isNew && projectId && <AORecordsEditor projectId={projectId} ao={ao} form={form} setForm={setForm} />}
        </div>

        {/* Added 2026-09-11, on request: permanent overrides — always
            available here regardless of what's already happened on
            the main card, in case the AO later does get in touch to
            consent (or dissent) after all, or a re-sent LoA is ever
            needed. These never disappear from this page, even once
            used, unlike their equivalents on the main AO card. */}
        {!isNew && (onSetStatus || onGenerateLoa) && (
          <div style={{ marginBottom: 16, paddingBottom: 16, borderBottom: '1px solid var(--border)' }}>
            <label style={{ fontSize: 11, color: 'var(--text3)', display: 'block', marginBottom: 6 }}>Manual override (always available)</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {onSetStatus && (
                <>
                  <button
                    type="button"
                    onClick={() => onSetStatus('consent')}
                    className="btn btn-sm"
                    style={{ cursor: 'pointer', borderRadius: 99, border: '1px solid var(--green)', background: (ao.status || '').toLowerCase() === 'consent' ? 'var(--green-bg)' : 'transparent', color: 'var(--green)' }}
                  >
                    Consent
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetStatus('dissent')}
                    className="btn btn-sm"
                    style={{ cursor: 'pointer', borderRadius: 99, border: '1px solid var(--red)', background: (ao.status || '').toLowerCase() === 'dissent' ? 'var(--red-bg)' : 'transparent', color: 'var(--red)' }}
                  >
                    Dissent
                  </button>
                </>
              )}
              {onGenerateLoa && (
                <button
                  type="button"
                  onClick={onGenerateLoa}
                  className="btn btn-sm btn-ghost"
                  style={{ cursor: 'pointer', borderRadius: 99 }}
                >
                  ⇅ Agreed Surveyor LoA
                </button>
              )}
              {/* Added 2026-09-12, on request: "we don't need it there
                  anymore" on the main AO card — moved here as a
                  backup, same pattern as everything else in this
                  section. Browse this AO's previously generated
                  notices, view the real PDF, edit and re-save if
                  needed. */}
              {onOpenNoticeHistory && (
                <button
                  type="button"
                  onClick={() => onOpenNoticeHistory(ao)}
                  className="btn btn-sm btn-ghost"
                  style={{ cursor: 'pointer', borderRadius: 99 }}
                >
                  Notices
                </button>
              )}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          {/* Added 2026-09-10, on request: "a few projects I've done
              where I've added AOs incorrectly that do not need to be
              on there... they could just be deleted." Only shown when
              editing an existing AO — a brand-new, unsaved one has
              nothing to delete yet. */}
          {!isNew && onDelete ? (
            <button
              onClick={() => { if (window.confirm('Delete this adjoining owner? This cannot be undone.')) onDelete(); }}
              className="btn btn-sm"
              style={{ cursor: 'pointer', borderRadius: 99, color: 'var(--red)', border: '1px solid var(--red)', background: 'transparent' }}
            >
              Delete AO
            </button>
          ) : <div />}

          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={onClose} className="btn btn-sm btn-ghost" style={{ cursor: 'pointer', borderRadius: 99 }}>
              Cancel
            </button>

            <button onClick={handleSave} disabled={saving} className="btn btn-sm btn-primary" style={{ cursor: saving ? 'not-allowed' : 'pointer', borderRadius: 99 }}>
              {saving ? 'Saving…' : isNew ? 'Add AO' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}


function getAOWorkflowAction(ao, projectRole = 'BO') {
  const st = (ao.status || '').toLowerCase();
  const noticed = !!aoNotice(ao);
  const consentDeadlineDays = daysUntil(aoConsent(ao));
  const s10DeadlineDays = daysUntil(aoS10(ao));
  const s10Served = !!aoS10Served(ao);
  const s104bServed = !!ao104BServed(ao);

  if (projectRole === 'AO' && ao?.appointed_by_me) {
    return { label: 'Your AO client', action: null, colour: '#a855f7', active: false };
  }

  if (st === 'consent') return { label: 'Consent received', action: null, colour: 'var(--green)', active: false };
  if (st === 'dissent' && ao.agreed_surveyor) return { label: 'Agreed surveyor', action: null, colour: 'var(--green)', active: false };
  if (st === 'dissent') return { label: 'Dissent received', action: null, colour: 'var(--amber)', active: false };

  if (s104bServed || st === 's104b') {
    return { label: '10(4)(b) served', action: null, colour: 'var(--green)', active: false };
  }

  if (s10Served || st === 's10') {
    if (s10DeadlineDays !== null && s10DeadlineDays <= 0) {
      return { label: 'Serve 10(4)(b) papers', action: 'serve104b', colour: 'var(--red)', active: true };
    }
    return {
      label: s10DeadlineDays === null ? 'Section 10 served' : s10DeadlineDays === 0 ? 'S.10 deadline today' : `S.10 deadline -- ${s10DeadlineDays}d`,
      action: null,
      colour: 'var(--green)',
      active: false,
    };
  }

  if (noticed && consentDeadlineDays !== null && consentDeadlineDays <= 0) {
    return { label: 'Serve Section 10', action: 'serveS10', colour: 'var(--red)', active: true };
  }

  if (noticed) return { label: 'Notice served', action: null, colour: 'var(--green)', active: false };

  return { label: 'Serve notice', action: 'serveNotice', colour: 'var(--blue)', active: true };
}

// Compact LOA status for an adjoining owner card: the label sits in the button row
// ("LOA sent" / "LOA signed") and the signers sit on one line underneath, side by side.
// The signer line disappears once everyone has signed. While the live status is still
// loading, the line's space is reserved so the card does not jump when it arrives.
function aoLoaState(request, ao) {
  if (request) return request.status === 'completed' ? 'signed' : 'sent';
  if (ao?.loa_signed_at) return 'signed';
  if (ao?.loa_sent_at) return 'sent';
  return null;
}
function LOASignerLine({ request, prefix = 'AO', reserve = false }) {
  if (!request) return reserve ? <div style={{ minHeight: 22, marginTop: 6 }} /> : null;
  if (request.status === 'completed') return null;
  const signers = [...(request.loa_signers || [])].sort((a, b) => a.position - b.position);
  if (!signers.length) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 18px', marginTop: 6, fontSize: 12, minHeight: 22 }}>
      {signers.map(sg => {
        const done = sg.status === 'verified';
        return (
          <span key={sg.position} style={{ whiteSpace: 'nowrap' }}>
            <span style={{ color: 'var(--text2)' }}>{prefix}{sg.position} · {sg.name}</span>{' '}
            <span style={{ fontWeight: 600, color: done ? 'var(--green)' : 'var(--amber)' }}>{done ? '✓ signed' : 'pending'}</span>
          </span>
        );
      })}
    </div>
  );
}
function matchAOLOA(requests,ao){
 const norm=v=>String(v||'').trim().toLowerCase();
 const email=norm(ao.email||ao.surv_email||ao.surveyorEmail);
 return requests.find(r=>r.appointment_type.startsWith('ao_')&&r.loa_signers?.some(s=>s.position===1&&norm(s.name)===norm(ao.name)&&email&&norm(s.email)===email));
}

function AOCard({
  ao,
  projectRole,
  project,
  onOpenComposer,
  onGenerateAOLOA,
  onDownloadAOLOAPdf,
  onGenerateAward,
  onEditAO,
  onServeNotice,
  onServeS10,
  onServe104b,
  onServeAward,
  onExtendAwardDeadline,
  onSetAOStatus,
  onToggleAgreedSurveyor,
  onNoteIntention,
  onOpenSOCForAO,
  onOpenNoticeHistory,
  loaLoading,
  loaRequest,
  awardLoading,
  emailResponseTasks = [],
}) {
  const isAOAppointment = projectRole === 'AO' && ao.appointed_by_me;
  const colour = getAOColour(ao, projectRole, project?.created_at);
  const address = aoAddress(ao);
  const cd = aoConsent(ao);
  const days = daysUntil(cd);
  const noticed = !!aoNotice(ao);
  const survName = aoSurvName(ao);
  const survFirm = aoSurvFirm(ao);
  const survEmail = aoSurvEmail(ao);
  const survPhone = aoSurvPhone(ao);

  const statusMeta = getAOStatusMeta(ao, projectRole, project?.created_at);

  // Find open email_response task for this AO (matched by surveyor email or any task on this project)
  const aoEmail = ao?.surv_email || ao?.surveyorEmail || ao?.email || '';
  const emailTask = emailResponseTasks.find(t => {
    if (!t.due_date) return false;
    try {
      const meta = typeof t.metadata === 'string' ? JSON.parse(t.metadata) : (t.metadata || {});
      // email_response: match by to_email (we sent to surveyor)
      if (t.task_type === 'email_response') {
        return aoEmail && meta.to_email && meta.to_email.toLowerCase() === aoEmail.toLowerCase();
      }
      // email_action: match by sender_email (surveyor emailed us)
      if (t.task_type === 'email_action') {
        return aoEmail && meta.sender_email && meta.sender_email.toLowerCase() === aoEmail.toLowerCase();
      }
      return false;
    } catch { return false; }
  }) || null;
  const emailTaskDays = emailTask ? daysUntil(emailTask.due_date) : null;

  // Stale inactivity — days since last status change
  const resolvedStatuses = ['consent', 'complete', 'award_served'];
  const st = (ao?.status || '').toLowerCase();
  const isResolved = resolvedStatuses.includes(st) || !!(ao?.award_served_date || ao?.awardServedDate);
  // Real progress (SOC, notices, consent...), not just the last manual status change.
  const daysSinceChange = daysSinceProgress(ao);
  const isStale = !isResolved && noticed && daysSinceChange !== null && daysSinceChange >= 10;
  const statusLabel = statusMeta.label;
  const statusColour = statusMeta.colour || colour;
  const socDate = aoSOCDate(ao);
  const socTime = aoSOCTime(ao);
  const socStatus = String(ao?.soc_status || '').toLowerCase();
  const socLabel = socDate
    ? `SOC booked - ${formatSOCBadgeDate(socDate)}${socTime ? ` - ${fmtTime(socTime)}` : ''}${socStatus === 'complete' ? ' - complete' : ''}`
    : '';

  return (
    <div style={{ ...card({ marginBottom: 12, overflow: 'hidden' }) }}>
      <div style={{ display: 'flex' }}>
        <div style={{ width: 5, background: colour, borderRadius: '16px 0 0 16px', flexShrink: 0 }} />

        <div style={{ flex: 1, padding: '14px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4, gap: 8 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: colour }}>
                AO{ao.num} - {(ao.name || '').toUpperCase()}
              </div>
              {aoName2(ao) && (
                <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 1 }}>
                  {aoName2(ao)}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0, position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {statusLabel && (
                statusMeta.action ? (
                <button
                  onClick={() => {
                    if (statusMeta.action === 'serve_s10') onServeS10?.(ao);
                    else if (statusMeta.action === 'serve_notice') onServeNotice?.(ao);
                    else if (statusMeta.action === 'serve_104b') onServe104b?.(ao);
                    else if (statusMeta.action === 'serve_award') onServeAward?.(ao);
                    else if (statusMeta.action === 'extend_award_deadline') onExtendAwardDeadline?.(ao);
                  }}
                  style={{
                    padding: '4px 12px',
                    borderRadius: 99,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: `1px solid ${statusColour}`,
                    background: statusMeta.action === 'serve_s10' || statusMeta.action === 'serve_104b' ? 'var(--red-bg)'
                      : (statusMeta.action === 'serve_award' || statusMeta.action === 'extend_award_deadline') ? 'var(--amber-bg)' : 'var(--blue-bg)',
                    color: statusColour,
                    marginLeft: 8,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {statusLabel}
                </button>
              ) : (
                <span style={{ fontSize: 12, fontWeight: 700, color: statusColour, paddingLeft: 8, whiteSpace: 'nowrap' }}>
                  {statusLabel}
                </span>
              )
            )}
            </div>
            </div>
          </div>

          {/* Wide screens: the dated progress timeline sits on the right, under the status. */}
          <AOTrail projectId={project?.id} ao={ao} loaRequest={loaRequest} onOpenSOC={onOpenSOCForAO} placement="side" />

          {/* Fixed 2026-09-10, on request: removed — genuinely
              redundant with the dynamic status button above (which
              already shows "Serve notice" at this same stage, then
              naturally progresses to Serve S10/Serve 104b/Serve Award
              as the AO moves through the workflow). Both called the
              exact same action for the exact same AO; only one is
              needed. */}

          {address && (
            // Fixed 2026-09-09, on request: changed from long-press
            // to a plain tap, to match the phone number's own
            // behaviour exactly — same tap-to-act pattern, now for
            // navigation instead of calling. Still the Google Maps
            // web URL rather than an OS-specific scheme, so the OS's
            // own share/open picker handles multiple installed map
            // apps the same way it already does for any other link.
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'block', fontSize: 13, color: 'var(--blue)', marginBottom: 4, lineHeight: 1.4, textDecoration: 'none' }}
              onClick={e => e.stopPropagation()}
            >
              {address}
            </a>
          )}

          {ao.phone && (
            <div style={{ fontSize: 12.5, color: 'var(--text2)', marginBottom: 6 }}>
              {/* Added 2026-09-03, on request: tap to call directly —
                  a plain tel: link, universally supported on both
                  iOS and Android with no detection needed. */}
              📞 <a href={`tel:${ao.phone}`} style={{ color: 'inherit', textDecoration: 'none' }} onClick={e => e.stopPropagation()}>{ao.phone}</a>
            </div>
          )}

          {socLabel && (
            <div style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              margin: '6px 0',
              padding: '4px 12px',
              borderRadius: 99,
              fontSize: 12,
              fontWeight: 700,
              background: socStatus === 'complete' ? 'var(--green-bg)' : 'var(--purple-bg)',
              color: socStatus === 'complete' ? 'var(--green)' : 'var(--purple)',
              border: `1px solid ${socStatus === 'complete' ? 'var(--green)' : 'var(--purple)'}`,
            }}>
              📋 {socLabel}
            </div>
          )}

          {(() => {
            const st2 = (ao.status || '').toLowerCase();
            // 28 Nov 2026: also counts as dealt with once the owner has dissented, a surveyor is appointed or an award has
            // been drafted. The consent deadline is expected to have passed by then, so it must not show as overdue.
            const actionTaken = ['consent','dissent','s10','s104b','award','award_served','surveyor_appointed','complete'].includes(st2)
              || !!aoS10Served(ao) || !!ao104BServed(ao)
              || !!(ao?.award_served_date || ao?.awardServedDate)
              || !!(ao?.award_generated_at || ao?.awardGeneratedAt)
              || !!(ao?.dissent_received_date || ao?.dissentReceivedDate)
              || !!(aoSurvName(ao) || ao?.agreed_surveyor);

            // Consent deadline badge — only show if no action taken yet
            if (!isAOAppointment && noticed && cd && !actionTaken) {
              return (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  margin: '6px 0', padding: '4px 12px', borderRadius: 99,
                  fontSize: 12, fontWeight: 600,
                  background: days !== null && days <= 0 ? 'var(--red-bg)' : days !== null && days <= 7 ? 'var(--amber-bg)' : 'var(--green-bg)',
                  color: days !== null && days <= 0 ? 'var(--red)' : days !== null && days <= 7 ? 'var(--amber)' : 'var(--green)',
                }}>
                  ⏱ {days === null ? fmtDate(cd) : days < 0 ? `Consent deadline -- ${Math.abs(days)}d overdue` : days === 0 ? 'Consent deadline TODAY' : `Consent deadline -- ${days}d`}
                </div>
              );
            }

            // S10 countdown — show while S10 served but 104b not yet served AND no surveyor appointed
            const s10Dd = aoS10(ao);
            const s10Days = daysUntil(s10Dd);
            const hasSurveyor = !!(aoSurvName(ao) || ao?.agreed_surveyor);
            if (!isAOAppointment && !!aoS10Served(ao) && !ao104BServed(ao) && s10Dd && !hasSurveyor) {
              return (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  margin: '6px 0', padding: '4px 12px', borderRadius: 99,
                  fontSize: 12, fontWeight: 600,
                  background: s10Days !== null && s10Days <= 0 ? 'var(--red-bg)' : s10Days !== null && s10Days <= 3 ? 'var(--amber-bg)' : 'var(--green-bg)',
                  color: s10Days !== null && s10Days <= 0 ? 'var(--red)' : s10Days !== null && s10Days <= 3 ? 'var(--amber)' : 'var(--green)',
                }}>
                  ⏱ {s10Days === null ? fmtDate(s10Dd) : s10Days < 0 ? `S.10 expired -- ${Math.abs(s10Days)}d overdue` : s10Days === 0 ? 'S.10 expires TODAY' : `S.10 expires -- ${s10Days}d`}
                </div>
              );
            }

            // Email response tracker badge
            if (!isAOAppointment && emailTask) {
              return (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  margin: '6px 0', padding: '4px 12px', borderRadius: 99,
                  fontSize: 12, fontWeight: 600,
                  background: emailTaskDays !== null && emailTaskDays <= 0 ? 'var(--red-bg)' : emailTaskDays !== null && emailTaskDays <= 3 ? 'var(--amber-bg)' : 'var(--blue-bg)',
                  color: emailTaskDays !== null && emailTaskDays <= 0 ? 'var(--red)' : emailTaskDays !== null && emailTaskDays <= 3 ? 'var(--amber)' : 'var(--blue)',
                }}>
                  {emailTask?.task_type === 'email_action' ? '📩' : '📬'} {emailTask?.task_type === 'email_action'
                    ? (emailTaskDays !== null && emailTaskDays <= 0 ? `Email action overdue -- ${Math.abs(emailTaskDays)}d` : `Action required -- ${emailTaskDays}d`)
                    : (emailTaskDays !== null && emailTaskDays <= 0 ? `Awaiting response -- ${Math.abs(emailTaskDays)}d overdue` : `Awaiting response -- ${emailTaskDays}d`)}
                </div>
              );
            }

            // Stale inactivity badge
            if (!isAOAppointment && isStale) {
              return (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5,
                  margin: '6px 0', padding: '4px 12px', borderRadius: 99,
                  fontSize: 12, fontWeight: 600,
                  background: daysSinceChange >= 14 ? 'var(--red-bg)' : 'var(--amber-bg)',
                  color: daysSinceChange >= 14 ? 'var(--red)' : 'var(--amber)',
                }}>
                  ⏸ No progress — {daysSinceChange}d
                </div>
              );
            }

            return null;
          })()}

          {!isAOAppointment && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0' }}>
              <div
                onClick={() => onToggleAgreedSurveyor?.(ao)}
                role="switch"
                aria-checked={!!ao.agreed_surveyor}
                title="Toggle agreed surveyor appointment"
                style={{
                  width: 32,
                  height: 18,
                  borderRadius: 9,
                  cursor: 'pointer',
                  position: 'relative',
                  flexShrink: 0,
                  background: ao.agreed_surveyor ? 'var(--blue)' : 'var(--border2)',
                }}
              >
                <div style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: '#fff',
                  position: 'absolute',
                  top: 2,
                  left: ao.agreed_surveyor ? 16 : 2,
                  transition: 'left 0.15s',
                }} />
              </div>

              <span style={{ fontSize: 12, color: 'var(--text3)' }}>
                I am the Agreed Surveyor for this AO
              </span>
            </div>
          )}

          {!isAOAppointment && (survName || survFirm) && (
            <div style={{
              clear: 'both', // sits below the progress timeline; name, address and phone stay put beside it
              margin: '8px 0',
              padding: '10px 12px',
                lineHeight: '20px',
              background: 'var(--bg3)',
              borderRadius: 10,
              border: '1px solid var(--border)',
            }}>
              <div style={{
                fontSize: 10,
                fontWeight: 600,
                color: 'var(--text3)',
                textTransform: 'uppercase',
                letterSpacing: '0.5px',
                marginBottom: 5,
              }}>
                AO Surveyor
              </div>

              <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--blue)', lineHeight: 1.5 }}>
                {survName}{survFirm ? ` - ${survFirm}` : ''}
              </div>

              {survEmail && (
                <div style={{ fontSize: 12, color: 'var(--blue)', marginTop: 3 }}>
                  {survEmail}
                </div>
              )}

              {survPhone && (
                <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>
                  📞 <a href={`tel:${survPhone}`} style={{ color: 'inherit', textDecoration: 'none' }} onClick={e => e.stopPropagation()}>{survPhone}</a>
                </div>
              )}
            </div>
          )}

          {/* Fixed 2026-09-11, on request: once a Section 10 notice
              is actually served (not automatically after any
              deadline passes — only on that explicit action), the
              AO is already being treated as having dissented by
              default, so live Consent/Dissent buttons here are
              redundant clutter. Removed from the main card once
              aoS10Served(ao) is true; both remain permanently
              available in Edit AO regardless, as a manual override
              if the AO later does get in touch to actually consent,
              or changes their mind again. Edit/Email AO stay in the
              same flex row unconditionally — only the three status
              buttons above them are gated.

              Fixed 2026-09-11, real, confirmed bug reported live
              with a real screenshot: checking only aoS10Served (a
              date field) missed AOs whose status is genuinely
              already 'dissent' but never had that specific date
              populated — confirmed directly in the database for the
              exact two AOs reported (status: dissent, s10_served_date:
              null). Checking the actual, meaningful status directly
              is more robust than depending on one date field that
              may or may not be present. */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {!aoS10Served(ao) && !['dissent', 'consent', 'award', 'award_served', 'complete'].includes((ao.status || '').toLowerCase()) && (
              <>
            {/* Fixed 2026-09-10, on request: "Consent" is now the
                permanent button from the start, not gated behind a
                served notice — covers the AO who was never Nora's own
                notice to serve (e.g. appointed for a schedule of
                condition only), letting them go straight to consent.
                The same button's meaning shifts naturally once a
                notice actually is served ('they consented to that
                notice'), rather than being a separate button that
                appears later. */}
            {!isAOAppointment && (
              <button
                onClick={() => onSetAOStatus?.(ao, 'consent')}
                style={{
                  padding: '4px 12px',
                  borderRadius: 99,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                  border: '1px solid var(--green)',
                  background: (ao.status || '').toLowerCase() === 'consent' ? 'var(--green-bg)' : 'transparent',
                  color: 'var(--green)',
                }}
              >
                Consent
              </button>
            )}

            {/* Dissent only makes sense once a notice has genuinely
                been served — cannot dissent to a notice that was
                never served. */}
            {!isAOAppointment && noticed && !['dissent','award','award_served','complete'].includes((ao.status || '').toLowerCase()) && (
              <button
                onClick={() => onSetAOStatus?.(ao, 'dissent')}
                style={{
                  padding: '4px 12px',
                  borderRadius: 99,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                  border: '1px solid var(--red)',
                  background: (ao.status || '').toLowerCase() === 'dissent' ? 'var(--red-bg)' : 'transparent',
                  color: 'var(--red)',
                }}
              >
                Dissent
              </button>
            )}

            {!isAOAppointment && noticed && (
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => onNoteIntention?.(ao)}
                style={{
                  cursor: 'pointer',
                  fontSize: 12,
                  borderRadius: 99,
                  color: ao.intention_noted ? 'var(--green)' : undefined,
                }}
              >
                {ao.intention_noted ? 'Intention noted' : 'Note intention'}
              </button>
            )}
              </>
            )}

            <button className="btn btn-sm btn-ghost" onClick={() => onEditAO?.(ao)} style={{ cursor: 'pointer', fontSize: 12, borderRadius: 99 }}>
              Edit
            </button>

            {ao.email ? (
              <button
                className="btn btn-sm btn-ghost"
                style={{ cursor: 'pointer', fontSize: 12, borderRadius: 99 }}
                onClick={() => onOpenComposer?.({ mode: 'compose', to: ao.email, toName: ao.name })}
              >
                📧 Email AO
              </button>
            ) : (
              <button className="btn btn-sm btn-ghost" style={{ cursor: 'pointer', fontSize: 12, borderRadius: 99, opacity: 0.5 }}>
                Add email first
              </button>
            )}

            {/* Fixed 2026-09-11, on request: once the LoA has
                actually been sent, this whole button group disappears
                from the main card — the existing status icon above
                (✅/📤) already shows sent/signed state, with a link to
                the signed PDF once available, making the separate
                buttons redundant clutter at that point. Stays
                permanently available in Edit AO regardless, in case
                it's ever needed again.

                Also, on request: "if they've consented/dissented and
                appointed their own surveyor, then I don't need to
                serve an LOA — there's no LOA button." The Agreed
                Surveyor LoA is only meaningful when the user is
                actually the agreed surveyor for this AO — gated on
                ao.agreed_surveyor (the same toggle shown above)
                alongside the existing "not yet sent" check. Left the
                separate isAOAppointment variant (a different scenario
                entirely) untouched. */}
            {!loaRequest && !ao.loa_sent_at && (isAOAppointment || ao.agreed_surveyor) && (
            <div style={{ display: 'flex', gap: 1 }}>
              <button
                className="btn btn-sm btn-ghost"
                disabled={!!loaLoading}
                onClick={() => onGenerateAOLOA?.(ao)}
                style={{
                  cursor: loaLoading ? 'not-allowed' : 'pointer',
                  fontSize: 12,
                  borderRadius: '99px 0 0 99px',
                  opacity: loaLoading ? 0.65 : 1,
                  color: isAOAppointment ? 'var(--purple)' : 'var(--text2)',
                  paddingRight: 8,
                }}
              >
                {loaLoading ? 'Sending…' : isAOAppointment ? '📄 LoA eSignature' : '⇅ Agreed Surveyor LoA'}
              </button>
              <button
                className="btn btn-sm btn-ghost"
                disabled={!!loaLoading}
                onClick={() => onDownloadAOLOAPdf?.(ao)}
                style={{
                  cursor: loaLoading ? 'not-allowed' : 'pointer',
                  fontSize: 12,
                  borderRadius: '0 99px 99px 0',
                  opacity: loaLoading ? 0.65 : 1,
                  color: isAOAppointment ? 'var(--purple)' : 'var(--text2)',
                  paddingLeft: 8,
                  borderLeft: '1px solid var(--border2)',
                }}
              >
                {loaLoading === `ao-pdf-${ao.id || ao.num || ao.name || 'unknown'}` ? 'Generating...' : '⬇ PDF'}
              </button>
            </div>
            )}

            {aoLoaState(loaRequest, ao) && (
              <span
                title={aoLoaState(loaRequest, ao) === 'signed' ? 'Letter of Appointment signed' : 'Letter of Appointment sent, awaiting signature'}
                style={{ fontSize: 12, fontWeight: 600, padding: '4px 10px', color: aoLoaState(loaRequest, ao) === 'signed' ? 'var(--green)' : 'var(--amber)' }}
              >
                {aoLoaState(loaRequest, ao) === 'signed' ? '✅ LOA signed' : '📄 LOA sent'}
              </span>
            )}

            <button
              className="btn btn-sm btn-ghost"
              disabled={awardLoading}
              onClick={() => onGenerateAward?.(ao)}
              style={{
                cursor: awardLoading ? 'not-allowed' : 'pointer',
                fontSize: 12,
                borderRadius: 99,
                opacity: awardLoading ? 0.65 : 1,
                color: 'var(--blue)',
              }}
            >
              {awardLoading ? 'Generating…' : '📝 Generate Award'}
            </button>

            {!isAOAppointment && (
              <button
                onClick={() => onOpenSOCForAO?.(ao)}
                style={{
                  padding: '4px 12px',
                  borderRadius: 99,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                  border: '1px solid var(--purple)',
                  background: ao.soc_required || ao.status === 'consent_soc' ? 'var(--purple-bg)' : 'transparent',
                  color: 'var(--purple)',
                }}
              >
                Schedule of Condition
              </button>
            )}
          </div>
          {/* Phones only: the list of notices served sits here, under the buttons. On wide screens it sits in the status column above. */}
          <AOTrail projectId={project?.id} ao={ao} loaRequest={loaRequest} onOpenSOC={onOpenSOCForAO} placement="bottom" />
        </div>
      </div>
    </div>
  );
}



function NoticeServeModal({ project, ao, defaultSections = [], onServe, onClose }) {
  const [sections, setSections] = useState({
    s1: defaultSections.includes('s1'),
    s3: defaultSections.includes('s3'),
    s6: defaultSections.includes('s6'),
    s10: defaultSections.includes('s10'),
  });
  const [includeCover, setIncludeCover] = useState(!defaultSections.includes('s10'));
  const [saving, setSaving] = useState(false);

  const selectedSections = Object.keys(sections).filter(k => sections[k]);

  const toggle = key => setSections(prev => ({ ...prev, [key]: !prev[key] }));

  const handleServe = async () => {
    if (selectedSections.length === 0 && !includeCover) {
      alert('Please select at least one notice or covering letter.');
      return;
    }

    setSaving(true);
    try {
      await onServe({ sections: selectedSections, includeCover });
      onClose();
    } catch (err) {
      alert(err.message || 'Could not serve notices.');
      setSaving(false);
    }
  };

  return (
    <ModalShell title={sections.s10 ? 'Serve Section 10 notice' : 'Serve notice pack'} onClose={onClose}>
      <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{
          background: 'var(--blue-bg)',
          border: '1px solid var(--blue)',
          color: 'var(--blue)',
          borderRadius: 14,
          padding: '10px 14px',
          fontSize: 13,
          lineHeight: 1.55,
        }}>
          Serving notices for <strong>{ao?.name || `AO${ao?.num || ''}`}</strong>
          {aoAddress(ao) ? ` at ${aoAddress(ao)}` : ''}.
          If more than one document is generated, Ely will download a ZIP pack.
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Select notices
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {[
              ['s1', 'Section 1 Notice'],
              ['s3', 'Section 3 Notice'],
              ['s6', 'Section 6 Notice'],
              ['s10', 'Section 10 Notice'],
            ].map(([key, label]) => (
              <button
                key={key}
                onClick={() => toggle(key)}
                style={{
                  textAlign: 'left',
                  padding: '12px 14px',
                  borderRadius: 14,
                  border: sections[key] ? '2px solid var(--blue)' : '1px solid #e5e7eb',
                  background: sections[key] ? 'var(--blue-bg)' : '#fff',
                  color: sections[key] ? 'var(--blue)' : 'var(--text)',
                  cursor: 'pointer',
                  fontWeight: sections[key] ? 700 : 500,
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div style={mSection}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', fontSize: 13, color: 'var(--text2)' }}>
            <input type="checkbox" checked={includeCover} onChange={e => setIncludeCover(e.target.checked)} />
            Include notice covering letter
          </label>
        </div>

        <div style={{
          background: '#fff',
          border: '1px solid #e5e7eb',
          borderRadius: 14,
          padding: '10px 14px',
          fontSize: 12.5,
          color: 'var(--text3)',
          lineHeight: 1.55,
        }}>
          Deadline rule: S1/S3/S6 create one 14-day deadline task for this AO. Section 10 creates one 10-day deadline task. Duplicate tasks are skipped automatically.
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button onClick={onClose} className="btn btn-sm btn-ghost" style={{ cursor: 'pointer', borderRadius: 99 }}>
            Cancel
          </button>

          <button onClick={handleServe} disabled={saving} className="btn btn-sm btn-primary" style={{ cursor: saving ? 'not-allowed' : 'pointer', borderRadius: 99 }}>
            {saving ? 'Serving…' : 'Serve notice pack'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}


function S104BSurveyorModal({ ao, onSave, onClose }) {
  const [form, setForm] = useState({
    name: aoSurvName(ao || ''),
    firm: aoSurvFirm(ao || ''),
    email: aoSurvEmail(ao || ''),
    phone: aoSurvPhone(ao || ''),
  });
  const [third, setThird] = useState({
    name: ao?.third_surveyor_name || '',
    firm: ao?.third_surveyor_firm || '',
    email: ao?.third_surveyor_email || '',
    phone: ao?.third_surveyor_phone || '',
  });
  const [saving, setSaving] = useState(false);

  const setSurveyor = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const setThirdSurveyor = (k, v) => setThird(prev => ({ ...prev, [k]: v }));

  const handleSave = async () => {
    if (!form.name?.trim()) {
      alert('Please enter the surveyor name.');
      return;
    }

    setSaving(true);
    try {
      await maybeSaveSurveyor(form);
      await maybeSaveSurveyor(third);
      await onSave({ surveyor: form, third });
      onClose();
    } catch (err) {
      alert(err.message || 'Could not save 10(4)(b) surveyor details.');
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Serve 10(4)(b) papers" onClose={onClose}>
      <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{
          background: 'var(--amber-bg)',
          border: '1px solid var(--amber)',
          color: 'var(--amber)',
          borderRadius: 14,
          padding: '10px 14px',
          fontSize: 13,
          lineHeight: 1.55,
        }}>
          Enter the surveyor details to be used for the Section 10(4)(b) appointment papers.
          Start typing a surveyor name to search existing contacts, or enter the details manually.
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Surveyor details
          </div>

          <SurveyorBlock title="Surveyor appointed under Section 10(4)(b)" form={form} set={setSurveyor} />
        </div>

        <div style={mSection}>
          <div style={{
            fontSize: 12,
            fontWeight: 700,
            color: 'var(--text3)',
            textTransform: 'uppercase',
            letterSpacing: '0.6px',
            marginBottom: 12,
          }}>
            Third surveyor details
          </div>

          <SurveyorBlock title="Third surveyor" form={third} set={setThirdSurveyor} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button onClick={onClose} className="btn btn-sm btn-ghost" style={{ cursor: 'pointer', borderRadius: 99 }}>
            Cancel
          </button>

          <button onClick={handleSave} disabled={saving} className="btn btn-sm btn-primary" style={{ cursor: saving ? 'not-allowed' : 'pointer', borderRadius: 99 }}>
            {saving ? 'Saving…' : 'Save and prepare 10(4)(b) papers'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}


function ProjectChat({ project, onOpenComposer, onAddAdjoiningOwner }) {
  const projectId = String(project?.id || '');
  const projectRef = project?.ref || project?.name || 'this project';
  const windowWidth = useWindowWidth();
  const isMobile = windowWidth < 760;
  // Added 2026-08-31, on request: Project Chat had no way to play a
  // response aloud at all, unlike Main Chat — manual only, matching
  // the same fix applied there (never auto-plays, regardless of any
  // setting).
  const { speak, stop, speaking } = useSpeech();

  const {
    send,
    loading,
    status,
    sessionsLoading,
    projectSessions,
    loadSession,
    refreshProjectSessions,
    startNewSession,
    sessionId,
  } = useEly({ surface: 'project_chat', projectId });

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [landRegistryAO, setLandRegistryAO] = useState(null); // proposed AO from LR doc
  const [draftActionStatus, setDraftActionStatus] = useState('');

  const endRef = useRef(null);
  const fileInputRef = useRef(null);

  // Leaving the chat while Nora writes (to check the Inbox, say) does not lose her reply: it is found again on return.
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const { waiting: replyPending } = usePendingReply({
    storeKey: projectId ? `project_chat.${projectId}` : null,
    loadSession,
    onRestored: setMessages,
    onGaveUp: () => setMessages(prev => [...prev, { id: `${Date.now()}-lost`, role: 'ely', content: "Nora's reply didn't come through while you were away. Please send that message again." }]),
    busyRef: sendingRef,
  });

  const flashDraftAction = useCallback((message) => {
    setDraftActionStatus(message);
    window.clearTimeout(window.__elyDraftActionTimer);
    window.__elyDraftActionTimer = window.setTimeout(() => {
      setDraftActionStatus('');
    }, 1800);
  }, []);


  useEffect(() => {
    refreshProjectSessions?.(projectId);
  }, [projectId, refreshProjectSessions]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    if (!isMobile && sortedSessions.length > 0) {
      setShowHistory(true);
    }
    if (isMobile) {
      setShowHistory(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobile]);

  const resetChat = useCallback(() => {
    startNewSession?.();
    setMessages([]);
    setInput('');
    setAttachedFiles([]);
    setVoiceStopSignal(v => v + 1);
    if (isMobile) setShowHistory(false);
  }, [startNewSession, isMobile]);

  const deleteSession = useCallback(async (targetSessionId) => {
    if (!targetSessionId || !sb) return;
    try {
      await sb.from('ai_messages').delete().eq('session_id', targetSessionId);
      await sb.from('ai_session_uploads').delete().eq('session_id', targetSessionId);
      await sb.from('ai_sessions').delete().eq('id', targetSessionId);
      refreshProjectSessions?.(projectId);
      // If we just deleted the active session, start fresh
      if (String(targetSessionId) === String(sessionId)) {
        resetChat();
      }
    } catch (err) {
      console.error('[deleteSession] failed:', err.message);
    }
  }, [sb, sessionId, projectId, refreshProjectSessions, resetChat]);

  const selectSession = useCallback(async (targetSessionId) => {
    if (!targetSessionId) return;

    try {
      const bundle = await loadSession(targetSessionId);
      setMessages(bundle?.messages || []);
      setAttachedFiles([]);
      setVoiceStopSignal(v => v + 1);
      if (isMobile) setShowHistory(false);
    } catch (err) {
      alert(err.message || 'Could not load this chat.');
    }
  }, [loadSession, isMobile]);

  const insertRecordSafely = useCallback(async (table, payload) => {
    if (!sb || !table || !payload) return null;

    let workingPayload = { ...payload };
    let lastError = null;

    for (let i = 0; i < 12; i += 1) {
      const { data, error } = await sb
        .from(table)
        .insert([workingPayload])
        .select('*')
        .single();

      if (!error) return data || null;

      lastError = error;

      const missingColumn = error.message?.match(/Could not find the '([^']+)' column/)?.[1];

      if (missingColumn && Object.prototype.hasOwnProperty.call(workingPayload, missingColumn)) {
        const nextPayload = { ...workingPayload };
        delete nextPayload[missingColumn];
        workingPayload = nextPayload;
        continue;
      }

      console.warn(`[ProjectChat] Could not insert ${table}:`, error.message);
      return null;
    }

    console.warn(`[ProjectChat] Could not insert ${table}:`, lastError?.message);
    return null;
  }, []);

  const handleFilesSelected = useCallback(async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';

    if (!files.length || !projectId) return;

    setUploading(true);

    const uploaded = [];
    const failed = [];

    for (const file of files) {
      try {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('project_id', projectId);
        if (sessionId) formData.append('session_id', sessionId);

        const res = await fetch('/api/project-chat-upload', {
          method: 'POST',
          body: formData,
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          failed.push({ name: file.name, reason: data?.error || `status ${res.status}` });
        } else if (data) {
          uploaded.push({
            id: data.upload_id || data.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
            file_name: file.name,
            name: file.name,
            mime_type: file.type || 'application/octet-stream',
            size_bytes: file.size || 0,
            storage_path: data.storage_path || null,
            storage_bucket: data.storage_bucket || null,
            upload_status: data.extraction_status || 'stored',
            extracted_text: data.extracted_text || '',
            extraction_status: data.extraction_status || '',
          });
        }
      } catch (err) {
        console.warn('[ProjectChat] Upload failed:', err.message);
        failed.push({ name: file.name, reason: err.message });
      }
    }

    setAttachedFiles(prev => [...prev, ...uploaded]);

    // Say plainly what happened to each file, so a failed upload is never mistaken for an attached one.
    const lines = [];
    if (uploaded.length) {
      lines.push(`Attached ${uploaded.length === 1 ? 'file' : 'files'} to this project chat:\n${uploaded.map(f => {
        const note = f.extraction_status === 'extracted' ? '' : f.extraction_status === 'empty' ? ' (no readable text found, so I can see the file is there but cannot read it)' : f.extraction_status ? ' (stored, but I cannot read this file type yet)' : '';
        return `- ${f.file_name}${note}`;
      }).join('\n')}`);
    }
    if (failed.length) lines.push(`Could not attach:\n${failed.map(f => `- ${f.name}: ${f.reason}`).join('\n')}`);
    setMessages(prev => [
      ...prev,
      { id: `${Date.now()}-upload`, role: 'ely', content: lines.join('\n\n') || 'No file was attached.' },
    ]);

    setUploading(false);
  }, [projectId, sessionId, insertRecordSafely]);


  const handleSend = useCallback(async () => {
    const text = input.trim();

    if ((!text && attachedFiles.length === 0) || loading || uploading) return;

    setVoiceStopSignal(v => v + 1);


    const attachmentContext = attachedFiles.map(file => ({
      id: file.id,
      fileName: file.file_name,
      file_name: file.file_name,
      mimeType: file.mime_type,
      mime_type: file.mime_type,
      sizeBytes: file.size_bytes,
      storageBucket: file.storage_bucket,
      storagePath: file.storage_path,
      uploadStatus: file.upload_status,
      extracted_text: file.extracted_text || '',
    }));

    const displayText = text || 'Please review the attached project file.';
    const promptForEly = attachmentContext.length
      ? `${displayText}\n\nAttached project file metadata:\n${attachmentContext.map(f => `- ${f.fileName} (${f.mimeType || 'unknown'}, ${f.sizeBytes || 0} bytes)`).join('\n')}`
      : displayText;

    setInput('');
    setAttachedFiles([]);
    setVoiceStopSignal(v => v + 1);

    setMessages(prev => [
      ...prev,
      {
        id: `${Date.now()}-user`,
        role: 'user',
        content: displayText,
      },
    ]);

    sendingRef.current = true;
    try {
      // A file saved to the project folder a moment ago is read in first (at most a 20 second wait, and only if the folder was not checked in the last minute).
      await freshenProjectDocumentsWithin(project, 20000);
      const result = await send(promptForEly, {
        projectId,
        onUserSaved: (sid) => markPendingReply(projectId ? `project_chat.${projectId}` : null, sid),
        uploadIds: attachmentContext.map(f => f.id),
        context: {
          activeProjectId: projectId,
          projectUploadContext: attachmentContext,
          uploadedExtractedText: attachmentContext.filter(f => f.extracted_text),
        },
      });

      if (result.land_registry_ao) {
        setLandRegistryAO(result.land_registry_ao);
      }

      setMessages(prev => [
        ...prev,
        {
          id: `${Date.now()}-ely`,
          role: 'ely',
          // Fixed 2026-08-21, real, confirmed bug — traced live with
          // console diagnostics after discovering the file this
          // actually runs in was different from where the
          // investigation started (an unreachable, never-imported
          // duplicate elsewhere had been the focus). This fallback
          // never checked result.draft or result.documentText at
          // all — if the backend put the draft content only in one
          // of those fields (which it does whenever a request is
          // recognised as 'just show the draft', with result.reply
          // correctly left empty), this showed literal 'Done.'
          // instead of the actual content. Explains exactly why a
          // refresh 'fixed' it too — the database save elsewhere in
          // this same file already used the wider fallback below,
          // so the correct content was always there, just not on
          // this first, narrower render.
          // 3 Dec 2026: when there is a draft, keep it WITH the note. The old `reply || draft` dropped the draft whenever
          // Nora also wrote a note outside it.
          content: result.draft ? combineReplyAndDraft(result.reply, result.draft) : (result.reply || result.documentText || result.replyText || 'Done.'),
          // A proposed adjoining owner: shown as a card with an Add adjoining owner button.
          newAoProposal: result.pending_ao || null,
          newContactProposal: result.pending_contact || null,
        },
      ]);

      refreshProjectSessions?.(projectId);
      // Only clear the marker if this chat is still on screen; otherwise the chat reopened elsewhere is still looking.
      if (mountedRef.current) clearPendingReply(`project_chat.${projectId}`);
    } catch (err) {
      if (mountedRef.current) clearPendingReply(`project_chat.${projectId}`);
      setMessages(prev => [
        ...prev,
        {
          id: `${Date.now()}-error`,
          role: 'ely',
          content: `Error: ${err.message}`,
        },
      ]);
    } finally {
      sendingRef.current = false;
    }
  }, [input, attachedFiles, loading, uploading, send, projectId, project, refreshProjectSessions]);

  const sortedSessions = [...(projectSessions || [])].sort((a, b) => {
    const at = new Date(a.last_message_at || a.updated_at || a.created_at || 0).getTime();
    const bt = new Date(b.last_message_at || b.updated_at || b.created_at || 0).getTime();
    return bt - at;
  });

  const renderHistoryPanel = (mobile = false) => (
    <div style={{
      height: '100%',
      border: mobile ? 'none' : '1px solid var(--border)',
      borderRadius: mobile ? 0 : 16,
      background: 'var(--bg2)',
      overflow: 'hidden',
      display: 'flex',
      flexDirection: 'column',
      boxShadow: mobile ? '0 18px 60px rgba(15,23,42,0.25)' : 'none',
    }}>
      <div style={{
        padding: '12px 12px 10px',
        borderBottom: '1px solid var(--border)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
          Chat history
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={resetChat}
            className="btn btn-sm btn-ghost"
            style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12, padding: '4px 8px' }}
          >
            + New
          </button>

          {mobile && (
            <button
              type="button"
              className="ely-draft-action-btn"
              onClick={() => setShowHistory(false)}
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--text3)',
                cursor: 'pointer',
                fontSize: 24,
                lineHeight: 1,
                padding: '0 2px',
              }}
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {sessionsLoading && (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--text3)' }}>
            Loading chats...
          </div>
        )}

        {!sessionsLoading && sortedSessions.length === 0 && (
          <div style={{ padding: 12, fontSize: 12, color: 'var(--text3)', lineHeight: 1.5 }}>
            No saved project chats yet.
          </div>
        )}

        {sortedSessions.map(session => {
          const active = String(session.id) === String(sessionId);
          const title = session.title || session.auto_title || 'Project chat';
          const date = session.last_message_at || session.updated_at || session.created_at;

          return (
            <div key={session.id} style={{ position: 'relative', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'stretch' }}>
              <button
                type="button"
                onClick={() => selectSession(session.id)}
                style={{
                  flex: 1, textAlign: 'left', border: 'none',
                  background: active ? 'var(--blue-bg)' : 'transparent',
                  color: active ? 'var(--blue)' : 'var(--text)',
                  cursor: 'pointer', padding: '10px 12px', lineHeight: '20px',
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: active ? 800 : 650, lineHeight: 1.35, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {title}
                </div>
                {date && (
                  <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>
                    {new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </div>
                )}
              </button>
              <button
                type="button"
                onClick={e => { e.stopPropagation(); if (window.confirm('Delete this chat session? This cannot be undone.')) deleteSession(session.id); }}
                title="Delete session"
                style={{ background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', padding: '0 10px', fontSize: 14, flexShrink: 0, opacity: 0.5 }}
              >🗑</button>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div style={{
      position: 'relative',
      display: isMobile ? 'flex' : 'grid',
      gridTemplateColumns: !isMobile && showHistory ? '230px minmax(0, 1fr)' : 'minmax(0, 1fr)',
      gap: isMobile ? 0 : 14,
      height: isMobile ? 'calc(100dvh - 190px)' : '60vh',
      minHeight: isMobile ? 0 : 430,
      width: '100%',
      maxWidth: '100%',
      overflow: 'hidden',
    }}>
      {!isMobile && showHistory && renderHistoryPanel(false)}

      {isMobile && showHistory && (
        <div style={{
          position: 'fixed',
          inset: 0,
          zIndex: 900,
          background: 'rgba(15,23,42,0.45)',
          display: 'flex',
          alignItems: 'stretch',
          justifyContent: 'flex-start',
        }}>
          <div style={{ width: '82vw', maxWidth: 320, height: '100%' }}>
            {renderHistoryPanel(true)}
          </div>
          <button
            type="button"
            aria-label="Close chat history"
            onClick={() => setShowHistory(false)}
            style={{ flex: 1, border: 'none', background: 'transparent' }}
          />
        </div>
      )}

      <div style={{
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        width: '100%',
        height: '100%',
        maxWidth: '100%',
        overflow: 'hidden',
        background: isMobile ? 'var(--bg)' : 'transparent',
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: isMobile ? '8px 0 10px' : '0 0 10px',
          borderBottom: '1px solid var(--border)',
          marginBottom: 10,
          flexShrink: 0,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <button
              type="button"
              onClick={() => setShowHistory(prev => isMobile ? true : !prev)}
              title="Chat history"
              aria-label="Chat history"
              className="btn btn-sm btn-ghost"
              style={{
                cursor: 'pointer',
                borderRadius: 99,
                minWidth: isMobile ? 38 : 'auto',
                height: isMobile ? 34 : 'auto',
                padding: isMobile ? 0 : '6px 10px',
                fontSize: isMobile ? 20 : 12,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                lineHeight: 1,
                overflow: 'visible',
              }}
            >
              {isMobile ? '☰' : showHistory ? 'Hide history' : 'Show history'}
            </button>

            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: isMobile ? 14 : 13, fontWeight: 800, color: 'var(--text)', lineHeight: 1.2 }}>
                Project Chat
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: isMobile ? '58vw' : 420 }}>
                {projectRef}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={resetChat}
            className="btn btn-sm btn-ghost"
            style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12, flexShrink: 0 }}
          >
            + New
          </button>
        </div>

        <div style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          overscrollBehavior: 'contain',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: isMobile ? '0 0 130px' : '0 0 12px',
        }}>
          {messages.length === 0 && (
            <div style={{ textAlign: 'center', padding: isMobile ? '50px 16px' : '40px 16px', color: 'var(--text3)', fontSize: 13 }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>💬</div>
              Ask Nora anything about {projectRef}
            </div>
          )}

          


{messages.flatMap(expandNoteAndDraft).map(msg => {
  const split = msg.noteOnly
    ? { intro: msg.content, draft: '', outro: '', aoSubjectRef: '' }
    : msg.role !== 'user'
    ? splitDraftMessage(msg.content)
    : { intro: msg.content, draft: '', outro: '' };

  const inferredRecipient = getProjectDraftRecipient({
    project,
    draft: split.draft,
    intro: split.intro,
  });

  const boAddress = project?.bo_premise_address || project?.boPremiseAddress || '';
  const inferredSubject = split.intro?.match(/subject[:\s]+(.+)/i)?.[1]?.trim()
    || (() => {
      if (!boAddress) return '';
      if (split.aoSubjectRef) return 'Re: ' + boAddress + ' / ' + split.aoSubjectRef;
      return 'Re: ' + boAddress;
    })();

  return (
    <div
      key={msg.id}
      style={{
        alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
        maxWidth: isMobile ? '94%' : '82%',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {split.intro && (() => {
        // Added 2026-09-03, on request: this bubble never had
        // long-press-to-copy at all — reported directly as exactly
        // the kind of drift the shared-component work months ago was
        // meant to prevent. Now genuinely calls the same, one shared
        // implementation the other two chat surfaces use, only for
        // the user's own message (matching them).
        return (
          <div style={{
            width: 'fit-content',
            maxWidth: '100%',
            overflowWrap: 'anywhere',
            background: msg.role === 'user' ? 'var(--blue)' : 'var(--bg3)',
            color: msg.role === 'user' ? '#fff' : 'var(--text)',
            padding: '10px 14px',
            borderRadius: 12,
            fontSize: 13,
            lineHeight: 1.6,
            whiteSpace: 'pre-wrap',
            ...(msg.role === 'user' ? { userSelect: 'text', WebkitUserSelect: 'text' } : {}),
          }}
          >
            {split.intro}
          </div>
        );
      })()}

      {split.intro && msg.role === 'user' && (
        <button
          type="button"
          onClick={async () => { showToast((await copyToClipboard(split.intro)) ? 'Copied' : 'Could not copy'); }}
          style={{ alignSelf: 'flex-end', border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', borderRadius: 99, padding: '4px 12px', fontSize: 11.5, cursor: 'pointer', fontWeight: 500 }}
        >
          Copy
        </button>
      )}

      {split.intro && msg.role !== 'user' && <ReplyActions text={split.intro} />}

      {/* Every assistant reply gets Copy + Email, even when no draft was
          detected in it. */}
      {msg.role !== 'user' && !msg.noteOnly && !split.draft && split.intro && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignSelf: 'flex-start' }}>
          <button
            type="button"
            className="ely-draft-action-btn"
            onClick={() => {
              const detail = { body: split.intro, to: inferredRecipient, subject: inferredSubject || '' };
              if (typeof onOpenComposer === 'function') {
                onOpenComposer({ mode: 'compose', ...detail, projectId: project?.id || projectId });
              } else {
                window.dispatchEvent(new CustomEvent('ely-compose-draft', { detail }));
              }
              flashDraftAction('Sent to email composer');
            }}
            style={{ border: '1px solid var(--blue)', background: 'var(--blue-bg)', color: 'var(--blue)', borderRadius: 999, padding: '4px 10px', cursor: 'pointer', fontSize: 11 }}
          >
            Open in email composer
          </button>
          {draftActionStatus && (
            <span style={{ fontSize: 11, color: 'var(--green)', fontWeight: 600, alignSelf: 'center' }}>{draftActionStatus}</span>
          )}
        </div>
      )}

      {msg.newAoProposal && <AddAdjoiningOwnerCard proposal={msg.newAoProposal} onAdd={onAddAdjoiningOwner} />}
      {msg.newContactProposal && <NewContactCard proposal={msg.newContactProposal} />}

      {split.draft && (
        <div style={{
          background: '#fff',
          color: '#111827',
          border: '1px solid var(--border)',
          borderRadius: 14,
          padding: '12px 14px',
          boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
        }}>
          <div style={{
            whiteSpace: 'pre-wrap',
            fontSize: 13,
            lineHeight: 1.55,
          }}>
            {split.draft}
          </div>

          <div style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            marginTop: 10,
            paddingTop: 10,
            borderTop: '1px solid #e5e7eb',
          }}>
            <ReplyActions inline text={split.draft} />

            <button
              type="button"
              className="ely-draft-action-btn"
              onClick={() => {
                if (typeof onOpenComposer === 'function') {
                  onOpenComposer({
                    mode: 'compose',
                    body: split.draft,
                    subject: split.subject || inferredSubject || '',
                    to: inferredRecipient,
                    projectId: project?.id || projectId,
                  });
                } else {
                  window.dispatchEvent(new CustomEvent('ely-compose-draft', {
                    detail: { body: split.draft, to: inferredRecipient, subject: split.subject || inferredSubject || '' }
                  }));
                }
                flashDraftAction('Draft sent to email composer');
              }}
              style={{
                border: '1px solid var(--blue)',
                background: 'var(--blue-bg)',
                color: 'var(--blue)',
                borderRadius: 999,
                padding: '6px 12px',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              Open in email composer
            </button>

            <button
              type="button"
              className="ely-draft-action-btn"
              onClick={() => {
                const win = window.open('', '_blank', 'noopener,noreferrer');
                if (!win) {
                  flashDraftAction('Popup blocked');
                  return;
                }

                const escaped = split.draft
                  .replace(/&/g, '&amp;')
                  .replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;')
                  .replace(/\n/g, '<br />');

                win.document.write(`
                  <!doctype html>
                  <html>
                    <head>
                      <title>Draft PDF</title>
                      <style>
                        body {
                          font-family: Arial, sans-serif;
                          font-size: 12pt;
                          line-height: 1.55;
                          padding: 36px;
                          color: #111827;
                        }
                      </style>
                    </head>
                    <body>${escaped}</body>
                  </html>
                `);
                win.document.close();
                win.focus();
                setTimeout(() => win.print(), 300);
                flashDraftAction('PDF window opened');
              }}
              style={{
                border: '1px solid var(--border)',
                background: 'var(--bg2)',
                borderRadius: 999,
                padding: '6px 12px',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              Generate PDF
            </button>
          </div>

          {draftActionStatus && (
            <div style={{
              marginTop: 8,
              fontSize: 12,
              color: 'var(--green)',
              fontWeight: 600,
            }}>
              {draftActionStatus}
            </div>
          )}
        </div>
      )}

      {split.outro && (
        <div style={{
          width: 'fit-content',
          maxWidth: '100%',
          overflowWrap: 'anywhere',
          background: 'var(--bg3)',
          color: 'var(--text)',
          padding: '10px 14px',
          borderRadius: 12,
          fontSize: 13,
          lineHeight: 1.6,
          whiteSpace: 'pre-wrap',
        }}>
          {split.outro}
        </div>
      )}
    </div>
  );
})}


          {(loading || replyPending) && <NoraTyping status={loading ? status : ''} />}

          <div ref={endRef} />
        </div>

        <div style={isMobile ? {
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 100,
          background: 'var(--bg)',
          padding: '0 12px env(safe-area-inset-bottom, 8px)',
          boxShadow: '0 -1px 0 var(--border)',
        } : { flexShrink: 0 }}>
          {attachedFiles.length > 0 && (
            <div style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              marginBottom: 8,
              maxHeight: 74,
              overflowY: 'auto',
            }}>
              {attachedFiles.map(file => (
                <div
                  key={file.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 9px',
                    borderRadius: 99,
                    border: '1px solid var(--border)',
                    background: 'var(--bg3)',
                    fontSize: 12,
                    color: 'var(--text2)',
                    maxWidth: isMobile ? '100%' : 260,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    📎 {file.file_name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachedFiles(prev => prev.filter(f => f.id !== file.id))}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text3)',
                      cursor: 'pointer',
                      padding: 0,
                      fontSize: 14,
                      lineHeight: 1,
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div style={{ borderTop: '1px solid var(--border)', background: 'var(--bg)', width: '100%', padding: '8px 0 0' }}>
            <input ref={fileInputRef} type="file" multiple
              accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp,image/*,application/pdf"
              onChange={handleFilesSelected} style={{ display: 'none' }} />

            {/* Land Registry AO suggestion banner */}
            {landRegistryAO && (
              <div style={{
                margin: '8px 0', padding: '12px 16px', borderRadius: 10,
                background: 'var(--blue-bg)', border: '1px solid var(--accent)',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>
                    🏠 Add as Adjoining Owner?
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>
                    <strong>{landRegistryAO.name}</strong> — {landRegistryAO.premise}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                  <button
                    onClick={() => {
                      setLandRegistryAO(null);
                      setEditingAO({ ...landRegistryAO, isNew: true, _mode: 'add' });
                    }}
                    style={{
                      padding: '6px 14px', borderRadius: 99, fontSize: 12, fontWeight: 600,
                      cursor: 'pointer', background: 'var(--accent)', color: '#fff', border: 'none',
                    }}
                  >
                    + Add AO
                  </button>
                  <button
                    onClick={() => setLandRegistryAO(null)}
                    style={{
                      padding: '6px 12px', borderRadius: 99, fontSize: 12,
                      cursor: 'pointer', background: 'transparent', color: 'var(--text3)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {/* Input bar — shared ChatInputBar */}
            <ChatInputBar
              value={input}
              onChange={setInput}
              onSend={({ text, file }) => handleSend(text, file)}
              onFilesPicked={(files) => handleFilesSelected({ target: { files, value: '' } })}
              placeholder={`Ask about ${projectRef}...`}
              disabled={loading || uploading}
              loading={loading}
              stopSignal={voiceStopSignal}
              liveDictation
            />
          </div>
        </div>
      </div>
    </div>
  );
}


function firstNonEmpty(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

function getProjectDraftRecipient({ project, draft = '', intro = '' }) {
  // Fixed 2026-09-08, real, severe, confirmed bug reported live —
  // caused a genuine mistake, an email sent to the wrong party. Two
  // separate faults, both traced directly:
  //
  // 1) The AO email lookup checked fields that never exist on a
  //    project object at all (project.ao_email, ao_1_email,
  //    adjoining_owner_email) — adjoining owners live in an array
  //    (project.aos), each with their own email; there is no single
  //    "the AO's email" field. aoEmail was always empty, so the
  //    "mentions AO" branch below could never actually fire — dead
  //    code, every single time.
  //
  // 2) The fallback used whenever nothing confidently matched
  //    defaulted to the building owner first (boEmail || aoEmail).
  //    Combined with fault 1, this meant: unless the dictation
  //    happened to contain the literal words "building owner" or
  //    "BO", every draft defaulted to the building owner's email —
  //    exactly what happened live, sending a reply intended for an
  //    adjoining owner's surveyor to the building owner instead.
  //
  // Rebuilt properly: checks every real adjoining owner (and their
  // surveyor, not considered here at all before) individually by
  // name, and — on direct request — leaves the field empty rather
  // than guess whenever nothing is confidently matched, instead of
  // silently defaulting to any one party.
  const haystack = `${intro || ''}\n${draft || ''}`.toLowerCase();
  const aos = Array.isArray(project?.aos) ? project.aos : [];

  const boEmail = firstNonEmpty(
    project?.bo_1_email,
    project?.bo_email,
  );
  const boName = String(project?.bo_1_name || project?.bo || '').toLowerCase().trim();

  // 4 Dec 2026: the person the draft is written TO is named in its greeting ("Hi Mark,"), which is far more reliable
  // than words further down. A draft to an adjoining owner's surveyor that mentions "the building owner" used to be
  // addressed to the building owner. The greeting is tried first; if it names exactly one person on this project, that
  // person's address is used, and if it is ambiguous or matches nobody, the older search below runs as before.
  const greeting = String(draft || intro || '').trim().split('\n')[0]
    .match(/^(?:hi|hello|dear)\s+((?:(?:mr|mrs|ms|miss|dr)\.?\s+)?[a-z'’-]+(?:\s+[a-z'’-]+)?)\s*[,:]?\s*$/i);
  if (greeting) {
    const spoken = greeting[1].toLowerCase().replace(/^(?:mr|mrs|ms|miss|dr)\.?\s+/, '').split(/\s+/).filter(Boolean);
    const people = [
      { name: boName, email: boEmail },
      ...aos.flatMap(ao => [
        { name: String(ao?.name || '').toLowerCase().trim(), email: firstNonEmpty(ao?.email) },
        { name: String(ao?.surv_name || ao?.surveyorName || ao?.surveyor_name || '').toLowerCase().trim(), email: firstNonEmpty(ao?.surv_email, ao?.surveyorEmail, ao?.surveyor_email) },
      ]),
    ].filter(p => p.name && p.email);
    const matches = people.filter(p => {
      const parts = p.name.split(/\s+/).filter(Boolean);
      // "Hi Mark Jones" must match both words; "Hi Mark" matches a first or last name.
      return spoken.length > 1 ? spoken.every(w => parts.includes(w)) : parts.includes(spoken[0]);
    });
    const emails = [...new Set(matches.map(m => String(m.email).toLowerCase()))];
    if (emails.length === 1) return matches[0].email;
  }

  const mentionsBO =
    !!boName && haystack.includes(boName) ||
    haystack.includes('building owner');

  if (mentionsBO && boEmail) return boEmail;

  // Check each real adjoining owner individually, by their actual
  // name, and their surveyor's name where one is appointed —
  // "adjoining owner" alone is ambiguous with more than one AO, so
  // that generic phrase only resolves it when there is exactly one.
  for (const ao of aos) {
    const aoName = String(ao?.name || '').toLowerCase().trim();
    const survName = String(ao?.surv_name || ao?.surveyorName || ao?.surveyor_name || '').toLowerCase().trim();
    const aoEmail = firstNonEmpty(ao?.email);
    const survEmail = firstNonEmpty(ao?.surv_email, ao?.surveyorEmail, ao?.surveyor_email);

    if (survName && haystack.includes(survName) && survEmail) return survEmail;
    if (aoName && haystack.includes(aoName) && aoEmail) return aoEmail;
  }

  if (haystack.includes('adjoining owner') && aos.length === 1) {
    const only = aos[0];
    const onlyEmail = firstNonEmpty(only?.email);
    if (onlyEmail) return onlyEmail;
  }

  // Nothing confidently matched — leave empty rather than guess.
  return '';
}



export default function ProjectDetail({ project: initialProject, onBack, onOpenComposer, onRaiseInvoice, onOpenSOC, onOpenDisputeAgreement, onActiveTabChange }) {
  // Added 2026-09-10, real, confirmed gap found while investigating a
  // live question about the Dashboard's own red/amber AO status:
  // this component's own project state is a local copy — saving or
  // deleting an AO here never reached the shared app state the
  // Dashboard reads from, which itself only loads once at login and
  // is never automatically refreshed. Without this, the Dashboard
  // would keep showing a deleted (or edited) AO until a full app
  // reload, not just navigating back to it.
  const { dispatch } = useApp();
  const [tab, setTab] = useState('details');
  // Added 2026-09-03, on request: reports the active tab up to
  // App.jsx so the top bar can hide its own 'Ask Nora' button while
  // Project Chat's own tab is open.
  useEffect(() => {
    onActiveTabChange?.(tab);
    return () => onActiveTabChange?.(null);
  }, [tab, onActiveTabChange]);
  const [emails, setEmails] = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const [selectedEmailId, setSelectedEmailId] = useState(null);
  const [oneDriveFiles, setOneDriveFiles] = useState([]);
  const [oneDriveLoading, setOneDriveLoading] = useState(false);
  const [oneDriveError, setOneDriveError] = useState(null);
  const [selectedFolderId, setSelectedFolderId] = useState(null); // null = project root
  const [subFolders, setSubFolders] = useState([]); // AO subfolders discovered in root
  const [oneDriveRefresh, setOneDriveRefresh] = useState(0); // increment to force reload
  const [showCreateDocument, setShowCreateDocument] = useState(false); // chooser: Create PDF or Create agreement
  const [showPdfEditor, setShowPdfEditor] = useState(false); // Create PDF: open a project document, sign / edit a copy
  const [loaLoading, setLoaLoading] = useState(null);
  // Remember the last-known signing status per project so it shows the instant the project opens,
  // then refresh quietly in the background.
  const loaCacheKey='nora_loa_status_'+initialProject.id;
  const [loaRequests,setLoaRequests]=useState(()=>{try{return JSON.parse(localStorage.getItem('nora_loa_status_'+initialProject.id)||'[]')||[];}catch{return [];}});
  const refreshLOAStatus=useCallback(async()=>{
    try{
      const {data:{session}}=await sb.auth.getSession();
      if(!session?.access_token)return;
      const res=await fetch('/api/loa-project-status?project_id='+encodeURIComponent(initialProject.id),{headers:{Authorization:'Bearer '+session.access_token}});
      if(res.ok){const data=await res.json();const reqs=data.requests||[];setLoaRequests(reqs);try{localStorage.setItem(loaCacheKey,JSON.stringify(reqs));}catch{}}
    }catch(e){console.warn('LOA status refresh failed',e);}
  },[initialProject.id,loaCacheKey]);
  useEffect(()=>{
    refreshLOAStatus();
    const timer=setInterval(refreshLOAStatus,10000);
    window.addEventListener('focus',refreshLOAStatus);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refreshLOAStatus);};
  },[refreshLOAStatus]);
  const boLOARequest=loaRequests.find(r=>r.appointment_type.startsWith('bo_'));
  const [awardLoading, setAwardLoading] = useState(null);
  // Missing-date prompt for award generation: { ao, fields:[{label,patch:[keys],value}], other:[labels] }
  const [awardDatePrompt, setAwardDatePrompt] = useState(null);
  const [boAgreedSurveyorMode, setBoAgreedSurveyorMode] = useState(
    () => (initialProject?.aos || []).some(a => a.agreed_surveyor || a.agreedSurveyor)
  );
  const [project, setProject] = useState(initialProject);
  const [showProjectEdit, setShowProjectEdit] = useState(false);
  const [projMenuOpen, setProjMenuOpen] = useState(false);
  const projMenuRef = useRef(null);
  useEffect(() => {
    if (!projMenuOpen) return undefined;
    const close = e => { if (projMenuRef.current && !projMenuRef.current.contains(e.target)) setProjMenuOpen(false); };
    const esc = e => { if (e.key === 'Escape') setProjMenuOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [projMenuOpen]);
  const [editingAO, setEditingAO] = useState(null);
  const [showAddAO, setShowAddAO] = useState(false);
  const [s104bAO, setS104bAO] = useState(null);
  const [noticeModal, setNoticeModal] = useState(null);
  const [recordPosted, setRecordPosted] = useState(null); // { letterId, ao, date, sections, subs, saving, error }
  // Added 2026-08-28, on request: browse an AO's previously generated
  // notices — same pattern as noticeModal, holds the AO whose history
  // is currently being viewed, or null when closed.
  const [noticeHistoryAO, setNoticeHistoryAO] = useState(null);
  const [reviewQueue, setReviewQueue] = useState(null);
  // Clicking a served notice on the AO card: reopen the exact PDF that was served in the editor so a hard copy can
  // be posted (or emailed again). Works for every user: the copy is kept in Nora's own storage, not the user's.
  useEffect(() => {
    const open = async e => {
      const { noticeId, aoKey } = e.detail || {};
      const ao = (project?.aos || []).find(x => String(x.id || x.num || '') === String(aoKey));
      if (!noticeId || !ao) return;
      try {
        const { data: { session } } = await sb.auth.getSession();
        const res = await fetch('/api/notice-served-pdf', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
          body: JSON.stringify({ notice_id: noticeId }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.pdf_b64) { alert(json.error === 'No saved copy of this notice is available' ? 'Nora has no saved copy of this older notice, so it cannot be reopened here.' : (json.error || 'Could not open the notice')); return; }
        setReviewQueue({ aoQueue: [{ ao, sortedDocs: [], aoSections: [], aoWorksItems: [], aoS2Subs: '', existingPdfB64: json.pdf_b64, copyOfNoticeId: noticeId }], project });
      } catch (err) { alert(`Could not open the notice: ${err.message}`); }
    };
    window.addEventListener('ely:open-notice-copy', open);
    return () => window.removeEventListener('ely:open-notice-copy', open);
  }, [project]);

  // A tracked letter was posted but its notice was never recorded: let the user record it against that letter.
  useEffect(() => {
    const open = (e) => {
      const { letterId, aoKey, postedAt } = e.detail || {};
      const ao = (project?.aos || []).find(a => String(a?.id || a?.num || '') === String(aoKey));
      if (!letterId || !ao) return;
      setRecordPosted({ letterId, ao, date: String(postedAt || '').slice(0, 10) || todayIso(), sections: ['s2'], subs: '', saving: false, error: '' });
    };
    window.addEventListener('ely:record-posted-notice', open);
    return () => window.removeEventListener('ely:record-posted-notice', open);
  }, [project]);
  const [generatingNotice, setGeneratingNotice] = useState(false);
  const [emailResponseTasks, setEmailResponseTasks] = useState([]);
  const [projectTasks, setProjectTasks] = useState([]);
  const [taskModal, setTaskModal] = useState(null); // null | 'new' | {task object}
  // Added 2026-09-10, on request: moved Clauses from a top tab to its
  // own button/card below the AO cards, matching SOC Dictation and
  // Dispute Agreement's own placement and style — the top-tab
  // position "looked ugly across the tabs" and "doesn't sit right".
  const [showClauses, setShowClauses] = useState(false);

  // Defensive cleanup: remove legacy floating Notices card only.
  useEffect(() => {
    const killGhostNoticeCard = () => {
      try {
        const allDivs = Array.from(document.querySelectorAll('div'));

        allDivs.forEach(el => {
          const txt = (el.innerText || '').trim();

          const isLegacyNoticeCard =
            txt.includes('Generate and record notices for one or more adjoining owners') &&
            txt.includes('Serve notice');

          const isCorrectNewCard =
            txt.includes('Select AOs') ||
            txt.includes('generate notice pack');

          if (isLegacyNoticeCard && !isCorrectNewCard) {
            const card =
              el.closest('[style*="position"]') ||
              el.closest('div');

            if (card) {
              card.style.display = 'none';
            }
          }
        });
      } catch (err) {
        console.warn('Ghost notice cleanup failed', err);
      }
    };

    const timer = setTimeout(killGhostNoticeCard, 300);

    return () => clearTimeout(timer);
  }, [tab, project?.id, noticeModal]);


  const windowWidth = useWindowWidth();

  // Re-fetch from DB on every project open — prevents stale parent cache overwriting saved notice data
  useEffect(() => {
    if (!initialProject?.id) { setProject(initialProject); return; }
    sb.from('projects').select('*').eq('id', initialProject.id).single()
      .then(({ data, error }) => {
        if (data && !error) setProject(data);
        else setProject(initialProject);
      })
      .catch(() => setProject(initialProject));
  }, [initialProject?.id]);

  const { generateDocument, sendForSignature } = useDocumentGenerator();

  const role = getRole(project);
  const primaryAO = getPrimaryAO(project);
  const appointmentAddress = getAppointmentAddress(project);
  const appointmentName = getAppointmentName(project);
  const boAddress = project.bo_premise_address || '';
  const bo = project.bo || project.bo_1_name || '';
  const boEmail = project.bo_email || project.bo_1_email || '';
  const works = project.works || '';
  const aos = sortAOsNumerically(project.aos || []);
  const modalAOs = Array.isArray(aos) && aos.length ? aos : (Array.isArray(project?.aos) ? project.aos : []);
  const docs = project.documents || [];
  const projColour = getProjectColour(project);
  const roleLabel = role === 'AO' ? "Adjoining Owner's Surveyor" : "Building Owner's Surveyor";
  const titleAddress = appointmentAddress || boAddress || 'Address not recorded';

  const stageIndex = project.status === 'complete' ? 4
    : role === 'AO' ? 2
    : aos.some(ao => ['consent', 'dissent', 's10'].includes((ao.status || '').toLowerCase())) ? 2
    : aos.some(ao => aoNotice(ao) || (ao.status || '').toLowerCase() === 'notice_served') ? 1
    : 0;

  // Load all open tasks for this project
  useEffect(() => {
    if (!sb || !project?.id) return;
    sb.from('tasks')
      .select('*')
      .eq('project_id', project.id)
      .neq('status', 'closed')
      .neq('status', 'complete')
      .order('due_date', { ascending: true })
      .then(({ data }) => setProjectTasks(data || []));
  }, [project?.id]);

  // Load open email_response tasks for this project
  useEffect(() => {
    if (!project?.id || !sb) return;
    sb.from('tasks')
      .select('id, title, due_date, status, metadata, task_type')
      .eq('project_id', project.id)
      .in('task_type', ['email_response', 'email_action'])
      .eq('status', 'open')
      .then(({ data }) => setEmailResponseTasks(data || []));
  }, [project?.id]);

  const upcoming = [];

  if (role !== 'AO') {
    aos.forEach(ao => {
      const cd = aoConsent(ao);
      if (cd) upcoming.push({ label: `Consent deadline -- ${aoAddress(ao) || ao.name}`, date: cd, days: daysUntil(cd) });

      const sd = aoS10(ao);
      if (sd) upcoming.push({ label: `S.10 deadline -- ${ao.name}`, date: sd, days: daysUntil(sd) });
    });
  }

  // Merge DB tasks into upcoming (exclude deadline types already shown as AO date events)
  const HIDDEN_TASK_TYPES = ['notice_consent_deadline', 'notice_section10_deadline', 'section_10_deadline'];
  projectTasks.forEach(t => {
    if (!t.due_date || HIDDEN_TASK_TYPES.includes(t.task_type)) return;
    upcoming.push({
      label: t.title,
      date: t.due_date,
      days: daysUntil(t.due_date),
      task: t,
    });
  });

  upcoming.sort((a, b) => new Date(a.date) - new Date(b.date));

  // Reads the project's new documents (not drawings or structural calculations) into Nora's project memory, quietly,
  // when the project opens. Project Chat also does it just before answering. See api/index-project-documents.js.
  useEffect(() => {
    if (project?.id) freshenProjectDocuments(project, { minAgeMs: 10 * 60 * 1000 });
  }, [project?.id, project?.onedrive_folder_id, project?.google_drive_folder_id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab !== 'emails' || !sb) return;

    let cancelled = false;
    const load = (first) => {
      if (first) setEmailsLoading(true);
      sb.from('emails')
        .select('id,subject,sender_name,sender_email,to_email,direction,received_at,sent_at,is_read,body_preview,body,raw_recipients')
        .eq('project_id', project.id)
        .order('received_at', { ascending: false, nullsFirst: false })
        .limit(100)
        .then(({ data, error }) => {
          if (cancelled) return;
          if (error) console.warn('[project emails] load failed:', error.message);
          else setEmails(data || []);
          setEmailsLoading(false);
        });
    };
    load(true);
    // Reload when an email is linked from the Inbox, or the project is refreshed, so the tab never shows an old list.
    const again = () => load(false);
    window.addEventListener('ely:email-linked', again);
    window.addEventListener('ely:refresh-project-detail', again);
    return () => { cancelled = true; window.removeEventListener('ely:email-linked', again); window.removeEventListener('ely:refresh-project-detail', again); };
  }, [tab, project.id]);

  // Reset folder selection when leaving documents tab
  useEffect(() => {
    if (tab !== 'documents') {
      setSelectedFolderId(null);
      setSubFolders([]);
      setOneDriveFiles([]);
    }
  }, [tab]);

  // Load OneDrive files when Documents tab opens or folder selection changes
  useEffect(() => {
    if (tab !== 'documents') return;
    const rootFolderId = project?.onedrive_folder_id;
    if (!rootFolderId) { setOneDriveFiles([]); setSubFolders([]); return; }
    // Which folder to load — selected subfolder or project root
    const folderId = selectedFolderId || rootFolderId;
    setOneDriveLoading(true);
    setOneDriveError(null);
    getCurrentUserEmail().then(userEmail => {
      if (!userEmail) { setOneDriveError('Could not determine your account — please refresh and try again.'); setOneDriveLoading(false); return; }
      fetch('/api/onedrive-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userEmail,
          action: 'get_folder_contents',
          project_folder_id: folderId,
        }),
      })
        .then(r => r.json())
        .then(data => {
          if (data.success) {
          const items = data.items || [];
          setOneDriveFiles(items);
          // When loading root, extract subfolders for pills
          if (!selectedFolderId) {
            setSubFolders(items.filter(i => !!i.folder));
          }
        } else {
          setOneDriveError(data.error || 'Failed to load files');
        }
      })
      .catch(err => setOneDriveError(err.message))
      .finally(() => setOneDriveLoading(false));
    });
  }, [tab, project?.onedrive_folder_id, selectedFolderId, oneDriveRefresh]);

  const handleGenerateBOLOA = useCallback(async () => {
    if (!boEmail) {
      alert('No email for the Building Owner. Please add one first.');
      return;
    }

    setLoaLoading('bo');

    try {
      const r = await sendForSignature({
        templateKey: 'loa_bo',
        mergeData: buildBOLOAPlaceholders(project),
        fileName: buildLOAFileName('bo', project),
        projectId: project.id,
        appointmentType: 'bo_loa',
        signers: [
          { name: bo, email: boEmail },
          ...(project.bo_2_name && project.bo_2_email ? [{ name: project.bo_2_name, email: project.bo_2_email }] : []),
        ],
      });

      if(r.success)await refreshLOAStatus();
      r.success ? alert(`LoA sent to ${boEmail} for signature.`) : alert(r.error || 'Could not send LoA.');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoaLoading(null);
    }
  }, [sendForSignature, project, bo, boEmail, refreshLOAStatus]);

  const handleDownloadBOLOAPdf = useCallback(async () => {
    setLoaLoading('bo_pdf');
    try {
      const r = await generateDocument({
        templateKey: 'loa_bo_pdf',
        mergeData: buildBOLOAPdfPlaceholders(project),
        fileName: buildLOAPdfFileName('bo', project),
        projectId: project.id,
        outputAs: 'pdf',
      });
      if (!r.success) alert(r.error || 'Could not generate LoA PDF.');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoaLoading(null);
    }
  }, [generateDocument, project]);

  const handleGenerateAOLOA = useCallback(async (ao) => {
    const aoEmail = ao.email || ao.surv_email || ao.surveyorEmail;

    if (!aoEmail) {
      alert('No email for this AO. Please add one first.');
      return;
    }

    const aoKey = `ao-${ao.id || ao.num || ao.name || 'unknown'}`;
    setLoaLoading(aoKey);

    try {
      const r = await sendForSignature({
        templateKey: 'loa_ao',
        mergeData: buildAOLOAPlaceholders(project, ao),
        fileName: buildLOAFileName('ao', project, ao),
        projectId: project.id,
        appointmentType: role === 'AO' ? 'ao_loa' : ao.agreed_surveyor ? 'ao_agreed_surveyor_loa' : 'ao_loa',
        signers: [
          { name: ao.name, email: aoEmail },
          ...(ao.name2 && ao.email2 ? [{ name: ao.name2, email: ao.email2 }] : []),
        ],
      });

      if(r.success)await refreshLOAStatus();
      r.success ? alert(`LoA sent to ${aoEmail} for signature.`) : alert(r.error || 'Could not send LoA.');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoaLoading(null);
    }
  }, [sendForSignature, project, role, refreshLOAStatus]);

  const handleDownloadAOLOAPdf = useCallback(async (ao) => {
    const aoKey = `ao-pdf-${ao.id || ao.num || ao.name || 'unknown'}`;
    setLoaLoading(aoKey);
    const isAgreedSurveyor = !!ao.agreed_surveyor;
    try {
      const r = await generateDocument({
        templateKey: isAgreedSurveyor ? 'loa_as_pdf' : 'loa_ao_pdf',
        mergeData: isAgreedSurveyor ? buildASLOAPdfPlaceholders(project, ao) : buildAOLOAPdfPlaceholders(project, ao),
        fileName: buildLOAPdfFileName(isAgreedSurveyor ? 'as' : 'ao', project, ao),
        projectId: project.id,
        outputAs: 'pdf',
      });
      if (!r.success) alert(r.error || 'Could not generate LoA PDF.');
    } catch (err) {
      alert(err.message);
    } finally {
      setLoaLoading(null);
    }
  }, [generateDocument, project]);

  const handleGenerateAward = useCallback(async (ao) => {
    const aoKey = `ao-${ao.id || ao.num || ao.name || 'unknown'}`;
    setAwardLoading(aoKey);

    try {
      // Load notices served for this project and AO to build the correct section string
      let noticeSection = null;
      let noticeServedDate = null;
      let noticeRows = [];
      try {
        const { data: fetchedRows } = await sb
          .from('notices')
          .select('section_1, section_2, section_3, section_6, section_2_subsections, notice_date, run_number, notifiable_works')
          .eq('project_id', String(project.id))
          .eq('ao_id', String(ao?.id || ao?.num || ''))
          .eq('status', 'served')
          .order('run_number', { ascending: true });

        noticeRows = fetchedRows || [];
        if (noticeRows.length > 0) {
          const hasS1 = noticeRows.some(n => n.section_1);
          const hasS2 = noticeRows.some(n => n.section_2);
          const hasS3 = noticeRows.some(n => n.section_3);
          const hasS6 = noticeRows.some(n => n.section_6);
          const s2Subs = noticeRows
            .filter(n => n.section_2 && n.section_2_subsections)
            .map(n => String(n.section_2_subsections || ''))
            .join(',');
          const s2SubFormatted = s2Subs
            ? s2Subs.split(',').map(s => '(' + String(s).trim() + ')').filter(Boolean).join('')
            : '';

          const parts = [];
          if (hasS6) parts.push('Section 6(1)');
          if (hasS1) parts.push('Section 1(5)');
          if (hasS2) parts.push('Section 2(2)' + s2SubFormatted);
          if (hasS3 && !hasS2) parts.push('Section 3');
          if (parts.length > 0) {
            noticeSection = parts.length === 1
              ? parts[0]
              : parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
          }
          noticeServedDate = noticeRows[0].notice_date;
        }
      } catch (e) {
        console.warn('[Award] Could not load notices:', e.message);
      }

      // Build combined works_items from all runs (deduplicated)
      let worksItems = [];
      if (noticeRows && noticeRows.length > 0) {
        const seen = new Set();
        noticeRows.forEach(row => {
          const items = Array.isArray(row.notifiable_works) ? row.notifiable_works : [];
          items.forEach(w => {
            const wStr = String(w || '');
            const key = wStr.trim().toLowerCase();
            if (key && !seen.has(key)) { seen.add(key); worksItems.push({ item: wStr.trim() }); }
          });
        });
      }

      const award = buildAwardPlaceholders(project, ao, {
        ...(noticeSection ? { noticeSection } : {}),
        ...(noticeServedDate ? { noticeDate: noticeServedDate } : {}),
        // Fixed 2026-08-13: real, confirmed bug — this used
        // boAgreedSurveyorMode, a separate, project-wide leftover state
        // variable, completely disconnected from ao.agreed_surveyor
        // (the actual per-adjoining-owner flag the visible toggle on
        // each AO's card reads and writes via handleToggleAgreedSurveyor).
        // Confirmed live on a real two-AO project where one AO had the
        // flag set and the other didn't: the award generator used
        // whichever value this stale shared variable happened to hold,
        // regardless of which AO was actually being generated for —
        // producing an Agreed Surveyor Award for an AO whose own
        // correctly-set toggle was off. Now reads directly from the ao
        // parameter this function already receives, which is the
        // specific, correct adjoining owner being generated for.
        ...((ao.agreed_surveyor || ao.agreedSurveyor) ? { agreedSurveyor: true } : {}),
        ...(worksItems.length ? { worksItems } : {}),
        noticeRuns: noticeRows || [],
      });

      if (!award?.isValid) {
        // Missing dates can be entered right here; anything else still needs fixing on the record.
        const DATE_FIELDS = {
          'Notice date': ['notice_served_date', 'noticeServedDate'],
          'Section 10 notice date': ['s10_served_date', 's10ServedDate'],
          'Section 10(4)(b) date': ['s104b_served_date', 's104bServedDate'],
          'Schedule of Condition date': ['soc_agreed_date', 'socAgreedDate'],
        };
        const missingList = award?.missing || [];
        const dateFields = missingList.filter(m => DATE_FIELDS[m]).map(m => ({ label: m, keys: DATE_FIELDS[m], value: '' }));
        const other = missingList.filter(m => !DATE_FIELDS[m]);
        if (dateFields.length > 0) {
          setAwardDatePrompt({ ao, awardLabel: award?.awardTypeLabel || 'award', fields: dateFields, other });
        } else {
          alert(`Cannot generate ${award?.awardTypeLabel || 'award'} yet. Missing:\n\n${missingList.map(item => `- ${item}`).join('\n')}`);
        }
        return;
      }

      const result = await generateDocument({
        templateKey: award.templateKey,
        mergeData: award.mergeData,
        fileName: award.fileName,
        projectId: project.id,
      });

      if (!result?.success) {
        throw new Error(result?.error || 'Could not generate award.');
      }

      // Mark AO as award drafted with 10-day deadline
      const awardDeadline = new Date();
      awardDeadline.setDate(awardDeadline.getDate() + 10);
      const awardDeadlineISO = awardDeadline.toISOString().slice(0, 10);

      await updateAORecord(ao, {
        status: 'award',
        award_generated_at: new Date().toISOString(),
        awardGeneratedAt: new Date().toISOString(),
        award_deadline: awardDeadlineISO,
        awardDeadline: awardDeadlineISO,
        // Re-apply any dates just entered in the missing-date prompt, so this
        // save (made from a possibly older copy of the project) cannot lose them.
        ...Object.fromEntries(
          ['notice_served_date', 'noticeServedDate', 's10_served_date', 's10ServedDate', 's104b_served_date', 's104bServedDate', 'soc_agreed_date', 'socAgreedDate']
            .filter(k => ao[k]).map(k => [k, ao[k]])
        ),
      });

      alert(`${award.awardTypeLabel || 'Award'} generated successfully.`);
    } catch (err) {
      alert(err.message || 'Could not generate award.');
    } finally {
      setAwardLoading(null);
    }
  }, [generateDocument, project]);

  const handleSaveProjectEdit = useCallback(async (form) => {
    const fee = String(form.fee ?? '').trim() === '' ? null : Number(form.fee);
    const svc = form.service || form.premise || null;

    const payload = {
      ref: form.ref || null,
      role: form.role,
      appointment_role: form.role,

      bo_premise_address: form.premise || null,
      bo_service_address: svc,

      bo_1_name: form.bo1?.name || null,
      bo: form.bo1?.name || null,
      bo_1_email: form.bo1?.email || null,
      bo_phone: form.bo1?.phone || null,
      bo_2_name: form.bo2?.name || null,
      bo_2_email: form.bo2?.email || null,

      bos_name: form.bos?.name?.trim() || null,
      bos_firm: form.bos?.firm?.trim() || null,
      bos_email: form.bos?.email?.trim() || null,
      bos_phone: form.bos?.phone?.trim() || null,

      works: form.works || null,
      fee: Number.isFinite(fee) ? fee : null,
      status: form.status || 'active',
    };

    const data = await updateProjectSafely(project.id, payload);

    // Fixed 2026-08-21, real gap found while answering a direct
    // question: a lead created with just a name (allowed since
    // earlier today) never gets a OneDrive folder at all — the
    // create-on-creation step only runs if an address was given.
    // This used to only rename an EXISTING folder once the address
    // was later filled in, which does nothing for a project that
    // never had one to begin with. Now creates one if missing,
    // renames if it already exists — covers the full lead lifecycle,
    // not just the partial case.
    const addressChanged = payload.bo_premise_address && payload.bo_premise_address !== project.bo_premise_address;
    if (addressChanged) {
      try {
        const { data: { session } } = await sb.auth.getSession();
        const userEmail = session?.user?.email;
        if (!userEmail) throw new Error('Could not determine your account — please refresh and try again.');
        const authHeader = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
        if (project.onedrive_folder_id) {
          await fetch('/api/onedrive-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeader },
            body: JSON.stringify({
              user_id: userEmail,
              action: 'rename_folder',
              folder_id: project.onedrive_folder_id,
              new_name: payload.bo_premise_address,
            }),
          }).catch(() => {}); // non-fatal — the project itself is already saved regardless
        } else {
          const folderRes = await fetch('/api/onedrive-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeader },
            body: JSON.stringify({
              user_id: userEmail,
              action: 'create_project_folder',
              project_address: payload.bo_premise_address,
            }),
          });
          const folderData = await folderRes.json().catch(() => ({}));
          if (folderData.success && folderData.folder_id) {
            await sb.from('projects').update({
              onedrive_folder_id: folderData.folder_id,
              onedrive_folder_url: folderData.web_url || null,
            }).eq('id', project.id);
            data.onedrive_folder_id = folderData.folder_id;
            data.onedrive_folder_url = folderData.web_url || null;
          }
        }
      } catch {}
    }

    setProject(prev => ({
      ...prev,
      ...payload,
      ...(data || {}),
    }));
  }, [project.id, project.bo_premise_address, project.onedrive_folder_id]);

  const handleSaveAO = useCallback(async (form, existingAO = null) => {
    const currentAOs = project.aos || [];

    // Corrections and deletes made in "Notices and awards" are applied now, in one call; the owner's own notice date then follows the
    // latest notice that is still served.
    let latestNoticeDate;
    if (existingAO) {
      const noticeUpdates = Object.entries(form.noticeEdits || {}).map(([id, v]) => ({ id, ...v }));
      const noticeDeletes = form.noticeDeletes || [];
      if (noticeUpdates.length || noticeDeletes.length) {
        const res = await fetch('/api/ao-records', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'notices_apply', project_id: project.id, ao_id: String(existingAO.id || existingAO.num), updates: noticeUpdates, deletes: noticeDeletes }),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) { window.alert(out.error || 'The notice changes could not be saved.'); return; }
        latestNoticeDate = out.latest_notice_date || '';
      }
    }

    // A SOC visit deleted in the form takes its diary entry with it (only tasks of this project's own SOC type), so nothing is left in the diary for it.
    if (existingAO && Array.isArray(form.socVisits)) {
      const keep = new Set(form.socVisits.map(v => v.id));
      const gone = getSocVisits(existingAO).filter(v => !keep.has(v.id) && v.task_id);
      if (gone.length) {
        try {
          await sb.from('tasks').delete().in('id', gone.map(v => v.task_id)).eq('project_id', project.id).eq('task_type', 'soc');
          window.dispatchEvent(new Event('nora:task-added'));
        } catch (e) { console.warn('[handleSaveAO] could not remove the diary entry for a deleted SOC:', e.message); }
      }
    }

    const newAO = {
      ...(existingAO || {}),
      // Fixed 2026-09-03, same real bug as NewProjectModal.jsx's
      // buildAORecord — the old ao-${Date.now()} format isn't a
      // valid UUID for the adjoining_owners table.
      id: existingAO?.id || crypto.randomUUID(),
      num: existingAO?.num || currentAOs.length + 1,
      added_at: existingAO?.added_at || new Date().toISOString(),

      premise: form.premise || '',
      address: form.premise || '',
      reg_addr: form.service || form.premise || '',
      service_address: form.service || form.premise || '',

      name: form.ao1?.name || '',
      email: form.ao1?.email || '',
      phone: form.ao1?.phone || '',

      name2: form.ao2?.name || '',
      email2: form.ao2?.email || '',
      phone2: form.ao2?.phone || '',

      status: existingAO?.status || (role === 'AO' ? 'appointed_ao' : 'details_added'),
      appointed_by_me: existingAO?.appointed_by_me || role === 'AO',

      notice_served_date: existingAO?.notice_served_date || '',
      noticeServedDate: existingAO?.noticeServedDate || '',
      consent_deadline: existingAO?.consent_deadline || '',
      consentDeadline: existingAO?.consentDeadline || '',
      s10_deadline: existingAO?.s10_deadline || '',
      s10Deadline: existingAO?.s10Deadline || '',

      surv_name: form.surv?.name || '',
      surveyorName: form.surv?.name || '',
      surv_firm: form.surv?.firm || '',
      surveyorFirm: form.surv?.firm || '',
      surv_email: form.surv?.email || '',
      surveyorEmail: form.surv?.email || '',
      surv_phone: form.surv?.phone || '',
      surveyorPhone: form.surv?.phone || '',

      third_surveyor_name: form.third?.name || '',
      third_surveyor_firm: form.third?.firm || '',
      third_surveyor_email: form.third?.email || '',
      third_surveyor_phone: form.third?.phone || '',

      // Added 2026-09-03, on request: the manual SOC date field above.
      // Only touch the SOC visits when the form carried them, so a save from somewhere that doesn't know about them can't wipe the list.
      ...(Array.isArray(form.socVisits) ? socFieldsFromVisits(form.socVisits.filter(v => v.date)) : {}),
      ...(latestNoticeDate !== undefined ? { notice_served_date: latestNoticeDate, noticeServedDate: latestNoticeDate } : {}),
      // Awards: only when the list was actually changed, so saving other details never alters the owner's status.
      ...(Array.isArray(form.awardHistory) && JSON.stringify(getAwardHistory(existingAO || {}).map(a => [a.date, a.method, a.proof.length])) !== JSON.stringify(form.awardHistory.filter(a => a.date).map(a => [a.date, a.method || '', (a.proof || []).length]).sort())
        ? awardFieldsFromHistory(form.awardHistory, existingAO || {}) : {}),
    };

    // Fixed 2026-09-17, real, confirmed bug reported live, diagnosed
    // by reading back the original design session for this status
    // chain (2026-07-01): "Surveyor appointed" was never meant to be
    // a stored status value at all — it's a DERIVED label, computed
    // by getAOStatusMeta purely from (status === 'dissent' AND a
    // surveyor name is present). The design deliberately keeps
    // status as 'dissent' throughout that whole branch so the
    // dissent/consent buttons and "note intention" correctly stay
    // hidden. This code overwrote newAO.status to the literal string
    // 'surveyor_appointed' — a value getAOStatusMeta's status chain
    // has never recognised at any point since that design was built.
    // Once status became that string, every one of the chain's real
    // checks (dissent, s10, s104b, consent) stopped matching, so it
    // fell all the way through to the lowest fallback and displayed
    // "Notice served" instead — which also meant whatever hid the
    // consent/dissent buttons during dissent (keyed off the real
    // status) no longer applied, so they reappeared too. Leaving
    // status untouched here is the actual fix — getAOStatusMeta
    // already derives "Surveyor appointed" correctly from the
    // surveyor name alone, exactly as designed.
    const currentStatus = (newAO.status || '').toLowerCase();
    const hasNewSurveyor = (form.surv?.name || '').trim().length > 0;
    const hadExistingSurveyor = !!(existingAO?.surv_name || existingAO?.surveyorName || existingAO?.surveyor_name);
    if ((currentStatus === 'dissent' || currentStatus === 's10') && hasNewSurveyor && !hadExistingSurveyor) {
      // Clean up S10 deadline task — no longer needed once surveyor appointed
      await deleteDeadlineTask('notice_section10_deadline', newAO);
    }

    const updatedAOs = existingAO
      ? currentAOs.map(a => (a.id && existingAO.id ? a.id === existingAO.id : a.num === existingAO.num) ? newAO : a)
      : [...currentAOs, newAO];

    // Writes to the adjoining_owners table (the real source, per
    // yesterday's migration) and the legacy JSON column together,
    // via the shared function — replaces the old direct write here.
    const { error: saveError } = await saveAdjoiningOwners(project.id, updatedAOs);
    
    if (saveError) {
      console.error('[handleSaveAO] Save failed:', saveError.message);
      alert(`Failed to save AO: ${saveError.message}`);
      return false;
    }

    setProject(prev => ({
      ...prev,
      aos: updatedAOs,
    }));
    // Fixed 2026-09-10, same real gap found and fixed for AO
    // deletion — this local update alone never reached the Dashboard's
    // own copy of this project.
    dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: updatedAOs } });

    // Auto-create a storage subfolder for new AOs and save folder ID back.
    // Fixed 2026-09-17, real, confirmed bug reported live: this always
    // called /api/onedrive-folder directly, unconditionally — correct
    // for an Outlook/OneDrive account, but silently a no-op for a
    // Gmail/Google Drive account, since project.onedrive_folder_id is
    // never set for a project whose folder was created via Google
    // Drive (it's in project.google_drive_folder_id instead). No
    // error, just quietly never created a folder — exactly the gap
    // flagged earlier tonight ("wire up AO folder creation for Google
    // Drive") and now hit directly. Uses the provider-aware
    // createAOFolder() (providers.js) instead, which was already
    // built for exactly this but wasn't wired in here yet — and whose
    // own OneDrive branch was, until just now, itself an unfinished
    // stub that never called the real endpoint either.
    if (!existingAO) {
      const aoAddress = form.premise || '';
      const projectFolderId = project.onedrive_folder_id || project.google_drive_folder_id;
      // Temporary diagnostic logging (2026-09-17) — writes directly to
      // a database table (bypassing the currently-unreliable Vercel
      // log viewer) so the exact failure point is visible after the
      // next test, instead of guessing again. Safe to remove once
      // this is actually resolved.
      try {
        await sb.from('oauth_debug').insert({
          event: 'ao_folder_debug',
          response_data: {
            aoAddress,
            projectOnedriveId: project.onedrive_folder_id,
            projectGoogleDriveId: project.google_drive_folder_id,
            projectFolderId,
            step: 'start',
          },
        });
      } catch (e) {}
      if (aoAddress && projectFolderId) {
        try {
          const { data: { user } } = await sb.auth.getUser();
          const userId = user?.id;
          // Fixed 2026-09-17, real, confirmed bug — found via direct
          // database evidence, not a guess: this used to pass the
          // user's EMAIL (getCurrentUserEmail()) into createAOFolder,
          // but user_integrations.user_id is a UUID-typed column
          // (confirmed: querying it with an email string throws a
          // Postgres type error outright). createAOFolder's internal
          // provider lookup could never match on an email, silently
          // fell through to its default fallback (storage_provider:
          // 'onedrive'), and then failed with "No Outlook account
          // found" — visible directly in the diagnostic log from the
          // live failing attempt. The project-level folder creation
          // (NewProjectModal.jsx) already correctly uses the UUID for
          // this exact same lookup, which is why it always worked;
          // this call just never matched that pattern.
          try {
            await sb.from('oauth_debug').insert({
              event: 'ao_folder_debug',
              response_data: { step: 'got_user_email', userId: userId || null },
            });
          } catch (e) {}
          if (!userId) {
            console.warn('[ProjectDetail] Could not determine current user — skipping AO storage folder creation.');
          } else {
            const folderData = await createAOFolder(userId, projectFolderId, aoAddress);
            try {
              await sb.from('oauth_debug').insert({
                event: 'ao_folder_debug',
                response_data: { step: 'createAOFolder_result', folderData },
              });
            } catch (e) {}
            if (folderData?.success && folderData?.folder_id) {
              // Fixed 2026-09-17, real, confirmed bug reported live —
              // this hardcoded onedrive_folder_id/onedrive_folder_url
              // as the field names to save the result under,
              // regardless of which provider actually created the
              // folder. createAOFolder correctly created the AO's
              // Google Drive subfolder (confirmed: API returned 200
              // success with a real folder_id) but the id then got
              // written to a field name nothing reads for a Drive
              // folder — so from the UI's perspective, no subfolder
              // ever appeared to exist. createAOFolder now reports
              // which provider it actually used; save under the
              // matching field instead of guessing.
              const isDrive = folderData.provider === 'googledrive';
              const withFolder = updatedAOs.map(a =>
                a.id === newAO.id ? {
                  ...a,
                  ...(isDrive
                    ? { google_drive_folder_id: folderData.folder_id, google_drive_folder_url: folderData.web_url || null }
                    : { onedrive_folder_id: folderData.folder_id, onedrive_folder_url: folderData.web_url || null }),
                } : a
              );
              const { error: folderSaveError } = await saveAdjoiningOwners(project.id, withFolder);
              if (folderSaveError) {
                console.warn('[handleSaveAO] Failed to save folder ID:', folderSaveError.message);
              } else {
                setProject(prev => ({ ...prev, aos: withFolder }));
                dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: withFolder } });
              }
            }
          }
        } catch (err) {
          console.warn('[handleSaveAO] AO storage folder creation failed:', err.message);
          try {
            await sb.from('oauth_debug').insert({
              event: 'ao_folder_debug',
              response_data: { step: 'caught_error', message: err.message, stack: err.stack?.slice(0, 500) },
            });
          } catch (e) {}
        }
      }
    }
    return true;
  }, [project, role, dispatch]);

  // Added 2026-09-10, on request: "a few projects I've done where
  // I've added AOs incorrectly that do not need to be on there...
  // they could just be deleted." Removes the AO from both the table
  // and the JSON column via the same shared save function — its own
  // recent fix now correctly deletes the stale table row too, not
  // just updating the JSON.
  const handleDeleteAO = useCallback(async (aoToDelete) => {
    const currentAOs = project.aos || [];
    const remaining = currentAOs.filter(a =>
      (a.id && aoToDelete.id) ? a.id !== aoToDelete.id : a.num !== aoToDelete.num
    );
    await saveAdjoiningOwners(project.id, remaining);
    setProject(prev => ({ ...prev, aos: remaining }));
    dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: remaining } });
    setEditingAO(null);
  }, [project, dispatch]);

  const updateAORecord = useCallback(async (ao, patch) => {
    const currentAOs = project.aos || [];
    const updatedAOs = currentAOs.map(item => aoKeyMatches(item, ao)
      ? { ...item, ...patch, updated_at: new Date().toISOString() }
      : item
    );

    const saveResult = await saveAdjoiningOwners(project.id, updatedAOs);
    if (saveResult?.error) {
      console.error('[updateAORecord] Save failed:', saveResult.error);
      console.warn('[updateAORecord] Local state updated but NOT persisted to database');
    }

    setProject(prev => ({
      ...prev,
      aos: updatedAOs,
    }));
    // Dispatch to Redux state so updates persist when navigating away/back
    dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: updatedAOs } });
  }, [project.id, project.aos, dispatch]);

  const createProjectTask = useCallback(async ({ title, description, due_date, task_type, ao }) => {
    try {
      const aoToken = ao?.id || `AO${ao?.num || ''}`;

      const { data: existing } = await sb
        .from('tasks')
        .select('id')
        .eq('project_id', project.id)
        .eq('task_type', task_type)
        .eq('due_date', due_date)
        .ilike('description', `%AO_REF:${aoToken}%`)
        .limit(1);

      if (existing?.length) return existing[0];

      // Fixed 2026-09-19, real, confirmed bug found live: every
      // deadline task this function creates (notice consent deadline,
      // Section 10 deadline) was silently failing to insert at all.
      // tasks has RLS enabled (unlike most tables in this app, which
      // have it disabled per the platform's general pattern) and this
      // insert never included user_id — confirmed directly: the AO
      // record's own status/consent_deadline updates (a separate,
      // unrelated call) succeeded every time, but zero rows ever
      // appeared in tasks for any served notice. The RLS rejection was
      // caught by this function's own try/catch and only ever logged
      // to the browser console, invisible to the user - the AO card
      // and to-do list both looked correct until a deadline actually
      // arrived with nothing there to show it.
      const { data: { user } } = await sb.auth.getUser();
      const userId = user?.id;

      const { data, error } = await sb.from('tasks').insert([{
        project_id: project.id,
        title,
        description: `${description || ''}\nAO_REF:${aoToken}`,
        due_date,
        task_type,
        status: 'open',
        priority: 'high',
        project_address_snapshot: aoAddress(ao) || project.bo_premise_address || '',
        user_id: userId,
      }]).select('id').single();

      if (error) throw error;
      // Fixed 2026-09-17, real, confirmed bug reported live: serving
      // a notice creates this deadline task directly in the database
      // with nothing telling Calendar to refresh — Calendar only
      // reloads on this specific event (nora:task-added, see its own
      // file) or a genuine full app reload. Inbox.jsx's booking
      // feature already correctly fires this after creating a task;
      // this — the actual notice-serving deadline task, arguably the
      // most important one — never did.
      window.dispatchEvent(new Event('nora:task-added'));
      return data;
    } catch (err) {
      console.warn('Could not create task:', err?.message || err);
      return null;
    }
  }, [project.id, project.bo_premise_address]);

  // Delete deadline tasks when they're no longer needed (e.g., surveyor appointed, consent received)
  const deleteDeadlineTask = useCallback(async (taskType, ao) => {
    try {
      if (!ao) return;
      const aoToken = ao?.id || `AO${ao?.num || ''}`;
      const { error } = await sb
        .from('tasks')
        .delete()
        .eq('project_id', project.id)
        .eq('task_type', taskType)
        .ilike('description', `%AO_REF:${aoToken}%`);
      
      if (error) console.warn(`[deleteDeadlineTask] ${taskType} delete failed:`, error.message);
      else window.dispatchEvent(new Event('nora:task-added')); // same signal Calendar listens for — reused here since it just means "tasks changed, reload"
    } catch (err) {
      console.warn(`[deleteDeadlineTask] ${taskType} delete error:`, err.message);
    }
  }, [project.id, sb]);

  const saveNoticeRecord = useCallback(async ({ editingNoticeId = null, ao, selectedSections, includeCover, noticeDate, section2Subsections = '', worksItems = [], safeguarding = false, tenure = '', deliveryMethod = null, postedLetterId = null }) => {
    // Calculate next run_number for this project/AO — only relevant
    // for a genuinely new notice; an edit keeps its original run_number.
    const aoId = ao?.id || String(ao?.num || '');
    let runNumber = 1;
    if (!editingNoticeId) {
      const { data: existingRuns } = await sb
        .from('notices')
        .select('run_number')
        .eq('project_id', project.id)
        .eq('ao_id', aoId)
        .order('run_number', { ascending: false })
        .limit(1);
      runNumber = existingRuns?.[0]?.run_number ? existingRuns[0].run_number + 1 : 1;
    }

    const record = {
      project_id: project.id,
      ao_id: aoId,
      section_1: selectedSections.includes('s1'),
      section_3: selectedSections.includes('s3'),
      section_6: selectedSections.includes('s6'),
      section_2: selectedSections.includes('s2'),
      section_10: selectedSections.includes('s10'),
      notice_cover_letter: !!includeCover,
      notice_date: noticeDate,
      status: 'served',
      template_type: selectedSections.includes('s10') ? 's10' : 'notice_pack',
      ...(editingNoticeId ? {} : { run_number: runNumber }),
      section_2_subsections: selectedSections.includes('s2') ? section2Subsections : null,
      notifiable_works: (() => { const items = worksItems.map(w => typeof w === 'object' ? w : { text: w, sections: [] }).filter(w => w.text?.trim()); return items.length ? items : null; })(),
      safeguarding: !!safeguarding,
      tenure: tenure || null,
      // How it went out (posted / emailed / saved) and the tracked letter it was posted as. Only set when known,
      // so editing an older notice never wipes what was recorded.
      ...(deliveryMethod ? { delivery_method: deliveryMethod, posted_letter_id: postedLetterId || null } : {}),
    };

    try {
      // Fixed 2026-08-28, on request: an edited notice should update
      // its existing record, not create a duplicate alongside it.
      if (editingNoticeId) {
        const {error}=await sb.from('notices').update(record).eq('id', editingNoticeId);
        if(error)throw error;
      } else {
        const {error}=await sb.from('notices').insert([{ ...record, run_number: runNumber }]);
        if(error)throw error;
      }
    } catch (err) {
      console.error('Could not save notices table record:', err?.message || err);
      throw err;
    }

    try {
      const existing = Array.isArray(project.notices) ? project.notices : [];
      await updateProjectSafely(project.id, {
        notices: [
          ...existing,
          {
            ...record,
            id: `notice-${Date.now()}`,
            created_at: new Date().toISOString(),
            sections: selectedSections,
          },
        ],
      });
    } catch (err) {
      console.warn('Could not update project notices json:', err?.message || err);
    }
  }, [project]);

  // Record a notice against a tracked letter that was already posted (nothing is posted or charged again).
  const confirmRecordPosted = useCallback(async () => {
    const r = recordPosted;
    if (!r || r.saving) return;
    if (!r.sections.length) { setRecordPosted({ ...r, error: 'Tick at least one section that was served.' }); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) { setRecordPosted({ ...r, error: 'Enter the date it was served.' }); return; }
    setRecordPosted({ ...r, saving: true, error: '' });
    try {
      const subs = r.sections.includes('s2') ? r.subs.split(',').map(x => x.trim()).filter(Boolean).join(', ') : '';
      await saveNoticeRecord({ ao: r.ao, selectedSections: r.sections, includeCover: true, noticeDate: r.date, section2Subsections: subs, deliveryMethod: 'posted', postedLetterId: r.letterId });
      const nonS10 = r.sections.filter(s => ['s1', 's2', 's3', 's6'].includes(s));
      if (nonS10.length) {
        const deadline = addDaysIsoFromDate(r.date, 14);
        await updateAORecord(r.ao, { status: 'notice_served', notice_served_date: r.date, noticeServedDate: r.date, consent_deadline: deadline, consentDeadline: deadline });
        await createProjectTask({ title: `Consent deadline -- AO${r.ao.num || ''} ${r.ao.name || ''}`.trim(), description: '14-day notice consent period expired.', due_date: deadline, task_type: 'notice_consent_deadline', ao: r.ao });
      }
      if (r.sections.includes('s10')) {
        const deadline = addDaysIsoFromDate(r.date, 10);
        await updateAORecord(r.ao, { status: 's10', s10_served_date: r.date, s10ServedDate: r.date, s10_deadline: deadline, s10Deadline: deadline, consent_deadline: '', consentDeadline: '' });
        await createProjectTask({ title: `Section 10 deadline -- AO${r.ao.num || ''} ${r.ao.name || ''}`.trim(), description: '10-day Section 10 notice period expired.', due_date: deadline, task_type: 'notice_section10_deadline', ao: r.ao });
      }
      logDiag('notice_recorded_from_letter', { sections: r.sections.length });
      setRecordPosted(null);
      window.dispatchEvent(new CustomEvent('ely:refresh-project-detail'));
    } catch (err) {
      logDiag('notice_record_from_letter_failed', { message: String(err?.message || err).slice(0, 300) });
      setRecordPosted(cur => cur ? { ...cur, saving: false, error: `Could not record it: ${err?.message || err}` } : cur);
    }
  }, [recordPosted, saveNoticeRecord, updateAORecord, createProjectTask]);

  const handleOpenNoticeModal = useCallback((ao, defaultSections = []) => {
    setNoticeModal({ ao, defaultSections });
  }, []);

  const handleServeNotice = useCallback((ao) => {
    handleOpenNoticeModal(ao, []);
  }, [handleOpenNoticeModal]);

  // Batch serve — opens modal with no specific AO so all AOs are selectable
  const handleServeBatch = useCallback(() => {
    // Fixed 2026-09-11, on request: "if there's only one AO, then it
    // should already be preselected" — the picker itself still looks
    // and works exactly the same either way (full multi-select, not
    // the locked single-AO mode); with just one AO on the project
    // there's nothing else to choose, so it starts checked already.
    const aos = project.aos || [];
    setNoticeModal({ ao: null, defaultSections: [], initialSelectedAO: aos.length === 1 ? aos[0] : null });
  }, [project]);

  const handleServe104b = useCallback(async (ao) => {
    // Check surveyor details are on the AO record
    const survName = ao?.surv_name || ao?.surveyorName || '';
    const survFirm = ao?.surv_firm || ao?.surveyorFirm || '';

    if (!survName && !survFirm) {
      alert('Please add the appointing surveyor details to this AO record first (edit the AO card), then serve the 10(4)(b) papers.');
      return;
    }

    if (!window.confirm(`Generate 10(4)(b) papers for ${ao?.premise || ao?.name || 'this AO'}?`)) return;

    const noticeDate = todayIso();
    const warnings = [];
    const generatedDocs = [];

    // Build merge data for both documents
    const s10ServedDate = ao?.s10_served_date || ao?.s10ServedDate || '';
    const noticeRuns = (project?.notice_runs || []).filter(r =>
      r.ao_id === ao.id || r.aoId === ao.id
    );

    // Collect all notice runs from the AO's history
    const allNoticeRuns = [];
    if (ao?.notice_served_date || ao?.noticeServedDate) {
      allNoticeRuns.push({
        date: ao.notice_served_date || ao.noticeServedDate,
        sections: ao.sections_served || ['s2'],
      });
    }
    if (ao?.s10_served_date || ao?.s10ServedDate) {
      allNoticeRuns.push({
        date: ao.s10_served_date || ao.s10ServedDate,
        sections: ['s10'],
      });
    }

    // Build merge data directly — bypasses buildNoticeMergeData to avoid placeholder crash
    const aoPremiseAddr = aoAddress(ao) || ao?.name || '';
    const boAddr = project?.bo_premise_address || project?.address || '';
    // Split AO service address into up to 3 lines
    const aoServiceAddr = ao?.service_address || ao?.reg_addr || aoPremiseAddr;
    const addrParts = aoServiceAddr.split(',').map(s => s.trim()).filter(Boolean);
    let aoLine1 = '', aoLine2 = '', aoLine3 = '';
    if (addrParts.length === 1) { aoLine1 = addrParts[0]; }
    else if (addrParts.length === 2) { aoLine1 = addrParts[0]; aoLine2 = addrParts[1]; }
    else if (addrParts.length === 3) { aoLine1 = addrParts[0]; aoLine2 = addrParts[1]; aoLine3 = addrParts[2]; }
    else if (addrParts.length >= 4) {
      aoLine1 = addrParts[0];
      aoLine2 = addrParts.slice(1, addrParts.length - 2).join(', ');
      aoLine3 = addrParts.slice(addrParts.length - 2).join(', ');
    }
    const mergeData = {
      DATE: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
      NOTICE_DATE: (ao?.notice_served_date || ao?.noticeServedDate) ? new Date((ao.notice_served_date || ao.noticeServedDate).slice(0,10)).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric'}) : '',
      SECTION_10_NOTICE_DATE: s10ServedDate ? new Date(s10ServedDate.slice(0,10)).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric'}) : '',
      BO_NAME: project?.bo_1_name || project?.bo || '',
      BO_NAME_1: project?.bo_1_name || project?.bo || '',
      BO_NAME_2: project?.bo_2_name || project?.bo2 || '',
      BO_NAMES: (() => {
        const n1 = project?.bo_1_name || project?.bo || '';
        const n2 = project?.bo_2_name || project?.bo2 || '';
        if (n1 && n2) return n1 + ' and ' + n2;
        return n1 || n2 || '';
      })(),
      OWNERS_S: (() => {
        const n1 = project?.bo_1_name || project?.bo || '';
        const n2 = project?.bo_2_name || project?.bo2 || '';
        const combined = n1 && n2 ? n1 + ' and ' + n2 : n1 || n2 || 'the Building Owner';
        return combined.endsWith('s') ? combined + "'" : combined + "'s";
      })(),
      BO_PREMISE: boAddr,
      BO_PREMISE_ADDRESS: boAddr,
      BO_SERVICE_ADDRESS: boAddr,
      AO_NAME: ao?.name || '',
      AO_NAME_1: ao?.name || '',
      AO_NAME_2: ao?.name2 || '',
      AO_PREMISE: aoPremiseAddr,
      AO_PREMISE_ADDRESS: aoPremiseAddr,
      AO_SERVICE_ADDRESS: aoServiceAddr,
      AO_SERVICE_LINE_1: aoLine1,
      AO_SERVICE_LINE_2: aoLine2,
      AO_SERVICE_LINE_3: aoLine3,
      ao_service_line_1: aoLine1,
      ao_service_line_2: aoLine2,
      ao_service_line_3: aoLine3,
      AO_SURVEYOR_NAME: survName,
      AO_SURVEYOR_FIRM: survFirm,
      AO_SURVEYOR_EMAIL: ao?.surv_email || ao?.surveyorEmail || '',
      AO_SURVEYOR_PHONE: ao?.surv_phone || ao?.surveyorPhone || '',
      SURVEYOR_NAME: project?.surveyor_name || getFirmIdentity().surveyorName,
      SURVEYOR_FIRM: project?.surveyor_firm || getFirmIdentity().firmName,
      SOC_DATE: (() => {
        const socD = ao?.soc_agreed_date || ao?.soc_date || ao?.socDate || ao?.socAgreedDate || '';
        if (!socD) return '';
        try { return new Date(String(socD).slice(0,10)).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric'}); } catch(e) { return String(socD); }
      })(),
      NOTICE_RUN_1_DATE: (ao?.notice_served_date || ao?.noticeServedDate) ? new Date((ao.notice_served_date || ao.noticeServedDate).slice(0,10)).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric'}) : '',
      NOTICE_RUN_1_SECTIONS: 'Section 2(2)',
      NOTICE_RUN_2_DATE: s10ServedDate ? new Date(s10ServedDate.slice(0,10)).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric'}) : '',
      NOTICE_RUN_2_SECTIONS: 'Section 10',
      // Combined placeholders — single or multiple runs
      // FULL_NOTICE_RUNS/DATES — original notices only, NOT Section 10 (that is separate)
      // Note: both uppercase and lowercase variants added for docxtemplater compatibility
      FULL_NOTICE_RUNS: (() => {
        const runs = [];
        if (ao?.notice_served_date || ao?.noticeServedDate) runs.push('Section 2(2)');
        if (runs.length === 0) return '';
        if (runs.length === 1) return runs[0];
        return runs.slice(0, -1).join(', ') + ' and ' + runs[runs.length - 1];
      })(),
      FULL_NOTICE_DATES: (() => {
        const fmtD = (d) => d ? new Date(String(d).slice(0,10)).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric'}) : '';
        const dates = [];
        if (ao?.notice_served_date || ao?.noticeServedDate) dates.push(fmtD(ao.notice_served_date || ao.noticeServedDate));
        if (dates.length === 0) return '';
        if (dates.length === 1) return dates[0];
        return dates.slice(0, -1).join(', ') + ' and ' + dates[dates.length - 1];
      })(),
    };

    // Ensure lowercase aliases exist (docxtemplater is case-sensitive)
    mergeData.full_notice_runs = mergeData.FULL_NOTICE_RUNS;
    mergeData.full_notice_dates = mergeData.FULL_NOTICE_DATES;
    // Build NOTICE_SECTION_FULL from AO notice history
    mergeData.NOTICE_SECTION_FULL = (() => {
      const runs = [];
      if (ao?.notice_served_date || ao?.noticeServedDate) runs.push('Section 2(2)');
      if (runs.length === 0) return '';
      if (runs.length === 1) return runs[0];
      return runs.slice(0, -1).join(', ') + ' and ' + runs[runs.length - 1];
    })();
    mergeData.notice_section_full = mergeData.NOTICE_SECTION_FULL;
    mergeData.section_10_notice_date = mergeData.SECTION_10_NOTICE_DATE;
    mergeData['{{NOTICE_SECTION_FULL}}'] = mergeData.NOTICE_SECTION_FULL;
    mergeData['{{FULL_NOTICE_RUNS}}'] = mergeData.FULL_NOTICE_RUNS;
    mergeData['{{FULL_NOTICE_DATES}}'] = mergeData.FULL_NOTICE_DATES;
    mergeData['{{SECTION_10_NOTICE_DATE}}'] = mergeData.SECTION_10_NOTICE_DATE;

    // Generate Letter to AO — JSON clone to avoid object reference issues between calls
    const mergeData1 = JSON.parse(JSON.stringify(mergeData));
    const mergeData2 = JSON.parse(JSON.stringify(mergeData));

    try {
      const r1 = await generateDocument({
        templateKey: 's10_4b_letter_ao',
        mergeData: mergeData1,
        fileName: `10(4)(b) Letter to AO - ${aoAddress(ao) || ao.name}.docx`,
        projectId: project.id,
        skipDownload: true,
      });
      if (r1?.success && r1?.docx_b64) {
        generatedDocs.push({ key: 's10_4b_ao', fileName: r1.fileName || `10(4)(b) Letter to AO - ${aoAddress(ao)}.docx`, docx_b64: r1.docx_b64 });
      } else {
        warnings.push(`Letter to AO: ${r1?.error || 'failed'}`);
      }
    } catch (err) {
      warnings.push(`Letter to AO: ${err.message}`);
    }

    // Generate Surveyor Appointment Letter
    try {
      const r2 = await generateDocument({
        templateKey: 's10_4b_surveyor_appointment',
        mergeData: mergeData2,
        fileName: `10(4)(b) Surveyor Appointment - ${aoAddress(ao) || ao.name}.docx`,
        projectId: project.id,
        skipDownload: true,
      });
      if (r2?.success && r2?.docx_b64) {
        generatedDocs.push({ key: 's10_4b_surv', fileName: r2.fileName || `10(4)(b) Surveyor Appointment - ${aoAddress(ao)}.docx`, docx_b64: r2.docx_b64 });
      } else {
        warnings.push(`Surveyor Appointment: ${r2?.error || 'failed'}`);
      }
    } catch (err) {
      warnings.push(`Surveyor Appointment: ${err.message}`);
    }

    if (generatedDocs.length === 0) {
      alert(`Could not generate 10(4)(b) documents.\n${warnings.join('\n')}`);
      return;
    }

    // Fixed 2026-09-22, real confirmed case: this alert previously only
    // fired when EVERY document failed - a partial failure (one document
    // generated, one didn't) produced no visible error at all, only a
    // console.warn nobody would ever see. That's exactly what happened
    // here: the AO letter succeeded, so the Surveyor Appointment
    // failure was completely invisible in the app itself.
    if (warnings.length) {
      alert(`Some documents could not be generated:\n${warnings.join('\n')}\n\nThe rest were generated successfully.`);
    }

    // Open review modal — same flow as notices
    // Workflow state saved only after user confirms in the modal
    setReviewQueue({
      aoQueue: [{
        ao,
        sortedDocs: generatedDocs,
        aoSections: ['s10_4b'],
        aoWorksItems: [],
        aoS2Subs: '',
        onConfirm: async () => {
          // Mark as served after confirmation
          const date = todayIso();
          const updatedAOs = (project.aos || []).map(a =>
            a.id === ao.id ? { ...a, s104b_served_date: date, s104bServedDate: date, status: 's104b' } : a
          );
          await saveAdjoiningOwners(project.id, updatedAOs);
          setProject(p => ({ ...p, aos: updatedAOs }));
          dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: updatedAOs } });
        },
      }],
      project,
      formData: {},
      includeCover: false,
      createDeadlineTask: false,
      safeguarding: false,
      tenureMap: {},
    });
  }, [project, sb, generateDocument, setReviewQueue, setProject, dispatch]);

  const handleServeAward = useCallback(async (ao) => {
    if (!window.confirm('Confirm the award has been served?')) return;
    const date = new Date().toISOString().slice(0, 10);
    // Each award served is kept as its own entry (award_history), so serving another never overwrites the first.
    const updatedAOs = (project.aos || []).map(a =>
      a.id === ao.id ? { ...a, ...addAward(a, { date }) } : a
    );
    await saveAdjoiningOwners(project.id, updatedAOs);
    setProject(p => ({ ...p, aos: updatedAOs }));
    dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: updatedAOs } });

    // Auto-raise final invoice after award served
    const boBillToName = project.bo || project.bo_1_name || project.bo_name || '';
    const boBillToAddress = project.bo_service_address || project.bo_1_service_address || project.bo_address || project.bo_premise_address || '';
    const appointAddr = project.bo_premise_address || project.address || '';
    onRaiseInvoice?.({
      property_address: appointAddr,
      bill_to_name: boBillToName,
      bill_to_address: boBillToAddress,
      role,
      project_id: project.id,
      invoice_note: 'Final invoice — award served',
    });
  }, [project, sb, onRaiseInvoice, role, dispatch]);

  const handleExtendAwardDeadline = useCallback(async (ao) => {
    const newDeadline = new Date();
    newDeadline.setDate(newDeadline.getDate() + 10);
    const newDeadlineISO = newDeadline.toISOString().slice(0, 10);

    await updateAORecord(ao, {
      award_deadline: newDeadlineISO,
      awardDeadline: newDeadlineISO,
    });
  }, [updateAORecord]);

  const handleServeS10 = useCallback((ao) => {
    handleOpenNoticeModal(ao, ['s10']);
  }, [handleOpenNoticeModal]);

  // ── Serve notices: persist workflow first, generate documents second ──

  // Helper: get a stable key for an AO object (used in batch notice flow)
  const aoKey = (item) => String(item?.id || item?.num || item?.ao_id || item?.name || item?.premise || item?.address || '');

  // Batch version: generate docs for ALL AOs, open review modal.
  // Workflow state (status, task) is saved ONLY after user confirms in the modal.
  const handleServeBatchNoticePack = useCallback(async ({
    editingNoticeId = null,
    aos: batchAOs,
    aoSectionMap = {},
    aoWorksMap = {},
    aoS2SubsMap = {},
    section1Is2 = false,
    sections,
    includeCover,
    noticeDate: suppliedNoticeDate,
    createDeadlineTask = true,
    section2Subsections = '',
    worksItems = [],
    safeguarding = false,
    safeguardingMap = {}, // { [aoKey]: boolean } — per-AO safeguarding
    tenureMap = {},
  }) => {
    const noticeDate = suppliedNoticeDate || todayIso();
    const aoQueue = [];
    const allWarnings = [];

    // Store form data so "Back to Edit" can reopen the modal pre-filled
    const formData = { batchAOs, aoSectionMap, aoWorksMap, aoS2SubsMap, section1Is2, sections,
      includeCover, noticeDate, createDeadlineTask, section2Subsections,
      worksItems, safeguarding, tenureMap };

    for (const ao of batchAOs) {
      const ak = aoKey(ao);
      const warnings = [];

      // Debug: log what we're working with for each AO
      console.log('[batch notice] AO:', ak, 'aoSectionMap keys:', Object.keys(aoSectionMap), 'sections:', sections);
      const aoSections = aoSectionMap[ak]?.length ? aoSectionMap[ak] : (sections || []);
      console.log('[batch notice] aoSections for', ak, ':', aoSections);
      const aoWorks = aoWorksMap[ak] || {};
      const aoS2Subs = aoS2SubsMap[ak] || section2Subsections;
      // Build works items from per-AO map; fall back to legacy flat worksItems if empty
      const aoWorksFromMap = Object.entries(aoWorks).flatMap(([sec, items]) =>
        (items || []).filter(w => w.trim()).map(w => ({ text: w.trim(), sections: [sec] }))
      );
      // Per-owner works only: when the modal supplied a per-owner map, an owner
      // with none typed gets none - never the other owners' works. The flat list
      // (every owner's works combined) is only used by callers with no map.
      const hasPerAoMap = Object.keys(aoWorksMap || {}).length > 0;
      const aoWorksItems = (hasPerAoMap || aoWorksFromMap.length > 0) ? aoWorksFromMap : (worksItems || []);
      console.log('[batch notice] aoWorks for', ak, ':', JSON.stringify(aoWorks), '| aoWorksItems:', aoWorksItems.length);

      // Generate documents — do NOT save workflow state yet
      if (!aoSections?.length) {
        console.warn('[batch notice] No sections for AO', ak, '— skipping');
        allWarnings.push(`AO${ao.num || ''}: no sections assigned`);
        continue;
      }
      // Reserve the notice and its response URL before producing the Word/PDF.
      const { data: { session: noticeSession } } = await sb.auth.getSession();
      if(!noticeSession?.access_token)throw Error('Sign in to generate an online-response notice');
      const prepareResponse=await fetch('/api/notice-response-prepare',{
        method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+noticeSession.access_token},
        body:JSON.stringify({projectId:project.id,aoId:String(ao?.id||ao?.num||''),sections:aoSections,noticeDate})
      });
      const prepared=await prepareResponse.json();
      if(!prepareResponse.ok||!prepared?.noticeId||!prepared?.url)
        throw Error(prepared?.error||'Could not create notice response QR link');
      const generatedDocs = [];
      const zip = new PizZip();
      const keysToGenerate = [...aoSections];
      if (includeCover) keysToGenerate.unshift('cover');

      for (const key of keysToGenerate) {
        try {
          const sectionWorks = aoWorksItems
            .filter(w => { if (key === 'cover') return true; const ws = w?.sections || []; return ws.length === 0 || ws.includes(key); })
            .map(w => (w?.text || w || '').trim())
            .filter(Boolean)
            .filter((w, i, arr) => arr.findIndex(x => x.toLowerCase() === w.toLowerCase()) === i);
          const mergeData = buildNoticeMergeData({ project, ao, sectionKey: key, includeCover, noticeDate, section2Subsections: aoS2Subs, section1Is2, allSections: aoSections, worksItems: sectionWorks });
          // Every notice in this pack uses the same permanent AO response link.
          mergeData.NOTICE_RESPONSE_URL=prepared.url;
          mergeData.notice_response_url=prepared.url;
          const result = await generateDocument({
            templateKey: key === 's2' ? 's3' : key,
            mergeData,
            fileName: mergeData.file_name,
            projectId: project.id,
            skipDownload: true,
          });
          if (result?.success && result?.docx_b64) {
            generatedDocs.push({ key, fileName: mergeData.file_name, docx_b64: result.docx_b64 });
            addDocxToZip(zip, mergeData.file_name, result.docx_b64);
          } else {
            if(key===keysToGenerate[0])throw Error(result?.error||'Notice QR document could not be generated');
            warnings.push(`${key}: ${result?.error || 'document not generated'}`);
          }
        } catch (err) {
          if(key===keysToGenerate[0])throw Error('Online-response QR notice generation failed: '+err.message);
          warnings.push(`${key}: ${err.message}`);
        }
      }

      if (generatedDocs.length > 0) {
        const ORDER = ['cover', 's2', 's6', 's1', 's10'];
        const sorted = [...generatedDocs].sort((a, b) => {
          const ai = ORDER.indexOf(a.key); const bi = ORDER.indexOf(b.key);
          return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
        });
        // Store per-AO metadata needed for workflow save on confirm
        aoQueue.push({ ao, sortedDocs: sorted, aoSections, aoWorksItems, aoS2Subs, noticeId:prepared.noticeId, responseToken:prepared.token });
      }

      allWarnings.push(...warnings);
    }

    if (aoQueue.length > 0) {
      setReviewQueue({ aoQueue, project, formData, includeCover, createDeadlineTask, safeguarding, safeguardingMap, tenureMap, editingNoticeId });
    }

    if (allWarnings.length) console.warn('[notice batch] Warnings:', allWarnings);
  }, [project, generateDocument, saveNoticeRecord, updateAORecord, createProjectTask]);

  const handleSetAOStatus = useCallback(async (ao, status) => {
    const patch = { status, last_status_change: new Date().toISOString() };

    if (status === 'consent') {
      patch.consent_received_date = todayISODate();
      patch.consentReceivedDate = todayISODate();
    }

    if (status === 'dissent') {
      patch.dissent_received_date = todayISODate();
      patch.dissentReceivedDate = todayISODate();
    }

    // When dissent received, clear all countdown deadlines — they're no longer relevant
    if (status === 'dissent') {
      patch.s10_deadline = '';
      patch.s10Deadline = '';
      patch.consent_deadline = '';
      patch.consentDeadline = '';
    }

    await updateAORecord(ao, patch);
    if (['consent', 'dissent'].includes(status) && project?.id) triggerAoResponseEmail(project.id, ao, status);

    // Delete deadline tasks when consent or dissent is received — no need to trigger these anymore
    if (['consent', 'dissent'].includes(status) && sb && project?.id) {
      const aoToken = ao?.id || `AO${ao?.num || ''}`;
      try {
        await sb.from('tasks')
          .delete()
          .eq('project_id', project.id)
          .in('task_type', ['notice_consent_deadline', 'notice_section10_deadline'])
          .ilike('description', `%AO_REF:${aoToken}%`);
      } catch (err) {
        console.warn('[handleSetAOStatus] Could not delete deadline tasks:', err?.message || err);
      }
    }
  }, [updateAORecord, project?.id]);

  const handleToggleAgreedSurveyor = useCallback(async (ao) => {
    const next = !ao.agreed_surveyor;
    await updateAORecord(ao, {
      agreed_surveyor: next,
      agreedSurveyor: next,
      status: next ? 'dissent' : (ao.status || 'notice_served'),
      agreed_surveyor_updated_at: todayISODate(),
      last_status_change: new Date().toISOString(),
    });
    if (next && project?.id) triggerAoResponseEmail(project.id, ao, 'dissent_agreed');
  }, [updateAORecord, project?.id]);

  const handleNoteIntention = useCallback(async (ao) => {
    await updateAORecord(ao, {
      intention_noted: true,
      intention_noted_date: todayISODate(),
      status: ao.status || 'notice_served',
    });
  }, [updateAORecord]);

  const handleOpenSOCForAO = useCallback((ao) => {
    onOpenSOC?.({
      ...project,
      selectedAO: ao,
      selected_ao: ao,
      selected_ao_id: ao.id || ao.num,
      soc_target_ao: ao,
    });
  }, [onOpenSOC, project]);

  const handleOpenNoticeHistory = useCallback((ao) => {
    setNoticeHistoryAO(ao);
  }, []);

  // Added 2026-08-28, on request: regenerates the real PDF for a
  // previously saved notices row — there's no stored file to pull
  // back, only the data used to build it (sections served, work
  // items, date), so this reuses the exact same generation building
  // blocks as handleServeBatchNoticePack, just for one stored record
  // instead of a fresh batch. Reuses the existing, working
  // NoticeReviewModal viewer rather than building a new one.


  const handleRaiseInvoice = useCallback(() => {
    // Invoice is always raised against the Building Owner regardless of surveyor role
    const boBillToName = project.bo || project.bo_1_name || project.bo_name || '';
    const boBillToAddress =
      project.bo_service_address ||
      project.bo_1_service_address ||
      project.bo_address ||
      project.bo_premise_address ||
      project.address ||
      '';

    onRaiseInvoice?.({
      property_address: appointmentAddress || boAddress,
      bill_to_name: boBillToName,
      bill_to_address: boBillToAddress,
      role,
      project_id: project.id,
    });
  }, [onRaiseInvoice, project, appointmentAddress, boAddress, role]);


  // Fixed 2026-09-12, on request: the manual re-embed tool this state
  // and function powered has been removed — the automatic embedding
  // pipeline is now confirmed working reliably on its own.

  const handleDeleteProject = useCallback(async () => {
    const confirmed = window.confirm(
      'Delete this project? Emails will be retained but unlinked from the project.'
    );

    if (!confirmed) return;

    try {
      await sb
        .from('emails')
        .update({ project_id: null })
        .eq('project_id', project.id);

      const cleanupTables = [
        'tasks',
        'project_events',
        'ai_sessions',
        'ai_messages',
        'ai_working_context',
        'soc_reports',
        'soc_drafts',
      ];

      for (const table of cleanupTables) {
        try {
          await sb.from(table).delete().eq('project_id', project.id);
        } catch (err) {
          console.warn(`Could not clean ${table}:`, err?.message);
        }
      }

      const { error } = await sb
        .from('projects')
        .delete()
        .eq('id', project.id);

      if (error) throw error;

      onBack?.();
    } catch (err) {
      alert(err.message || 'Could not delete project.');
    }
  }, [sb, project, onBack]);

  // Added 2026-09-15, on request, Option A pause design confirmed
  // directly: "it just means that while it's in pause status, I'm
  // not getting any dashboard interference from that project" — a
  // separate flag only, never touches any AO's real status. Creates
  // a linked 14-day task (shows in both the calendar and the to-do
  // list, since they're the same underlying data) as the reminder to
  // check in — deliberately no separate expiry mechanism needed,
  // since the dashboard's own paused_until > now check naturally
  // stops excluding this project once the 14 days genuinely pass,
  // the same query-based pattern already used for the to-do list's
  // own daily rollover.
  const handlePauseProject = useCallback(async () => {
    if (!window.confirm('Pause this project? Every adjoining owner on it will stop showing on the dashboard until you resume it, or for 14 days.')) return;
    try {
      const pauseUntil = new Date();
      pauseUntil.setDate(pauseUntil.getDate() + 14);
      const pauseUntilISO = pauseUntil.toISOString().slice(0, 10);

      const { error } = await sb
        .from('projects')
        .update({ paused_until: pauseUntilISO })
        .eq('id', project.id);
      if (error) throw error;

      // Fixed 2026-09-15, real bug reported live: chained .catch()
      // directly onto the insert call, an untested pattern not used
      // anywhere else in this file — every other insert here uses
      // plain await or destructured error handling instead. Matched
      // that same, already-working convention.
      // Fixed 2026-09-17, real gap caught while scoping the to-do
      // list to per-user tasks: this task type (correspondence) is
      // exactly what the to-do list now filters by user_id — without
      // setting it here, this reminder would silently never appear
      // in anyone's list at all, contradicting this function's own
      // comment above ("shows in both the calendar and the to-do
      // list").
      const { data: { user: pauseUser } } = await sb.auth.getUser();
      const { error: taskError } = await sb.from('tasks').insert([{
        title: `Project paused: check in — ${project.ref || project.bo_premise_address || ''}`,
        description: 'This project was paused 14 days ago. Resume it if it can be, or pause it again if it genuinely still needs more time.',
        due_date: pauseUntilISO,
        task_type: 'correspondence',
        source: 'manual',
        status: 'open',
        project_id: project.id,
        user_id: pauseUser?.id || null,
      }]);
      if (taskError) console.warn('[handlePauseProject] reminder task insert failed:', taskError.message);
      else window.dispatchEvent(new Event('nora:task-added'));

      setProject(prev => ({ ...prev, paused_until: pauseUntilISO }));
      dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, paused_until: pauseUntilISO } });
    } catch (err) {
      console.error('[ProjectDetail] pause project failed:', err.message);
      alert(err.message || 'Could not pause project.');
    }
  }, [sb, project, dispatch]);

  const handleUnpauseProject = useCallback(async () => {
    try {
      const { error } = await sb
        .from('projects')
        .update({ paused_until: null })
        .eq('id', project.id);
      if (error) throw error;

      setProject(prev => ({ ...prev, paused_until: null }));
      dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, paused_until: null } });
    } catch (err) {
      console.error('[ProjectDetail] unpause project failed:', err.message);
      alert(err.message || 'Could not resume project.');
    }
  }, [sb, project, dispatch]);

  const handleMarkAwardServed = async () => {
    // Fixed 2026-09-10, real, confirmed problem reported live: this
    // marked the entire project as served in a single click,
    // regardless of how many adjoining owners there actually were —
    // moving the whole project out of the active list even if only
    // one of several AOs had genuinely had their award served. Each
    // AO card already has its own, correct "Award Served" action
    // (handleServeAward) that marks just that AO — this top-level
    // action should only be able to close out the whole project once
    // every AO has actually gone through that individually.
    const aos = project.aos || [];
    // 2026-10-26: an owner who CONSENTED has no award coming - nothing further to
    // serve - so they no longer block completing the project. Only owners still
    // needing an award (dissent / no response yet / awaiting award) do.
    // 2026-10-26: when acting as the ADJOINING owner's surveyor the award is
    // prepared and served by the other side (or jointly), so Nora cannot expect an
    // "award served" mark on the owner's card - that surveyor decides when their
    // own job is finished. Only the building-owner side is held to the check.
    const actingForAO = role === 'AO';
    if (!actingForAO) {
      // Rules (3 Dec 2026): outright consent can complete; consent subject to a Schedule of Condition
      // needs the SoC generated; the dissent routes need the award served. See utils/projectCompletion.js.
      let reports = [];
      try {
        const { data: { session } } = await sb.auth.getSession();
        const r = await fetch(`/api/soc-generated?project_id=${encodeURIComponent(project.id)}`, { headers: { Authorization: `Bearer ${session?.access_token}` } });
        if (r.ok) reports = (await r.json()).reports || [];
      } catch { /* treated as none generated */ }
      const check = completionCheck(aos, reports);
      if (!check.ok) {
        window.alert('This project cannot be completed yet:\n\n' + check.blockers.map(x => `• ${x.name} — ${x.reason}`).join('\n'));
        return;
      }
    }
    if (!window.confirm('Mark this project as complete? It will move out of the active project list.')) return;
    try {
      const { error } = await sb
        .from('projects')
        .update({ status: 'award_served' })
        .eq('id', project.id);
      if (error) throw error;
      // Fixed 2026-09-15, real, confirmed bug found while checking
      // the full AO status workflow directly against the code —
      // exactly the same class of bug as the missing dispatch in
      // updateAORecord fixed this morning (a68836ce), just in a
      // different function: this wrote to the database correctly but
      // never told Redux, so the project list/dashboard kept showing
      // the project as active — reading stale state — until a full
      // page reload genuinely re-fetched it.
      dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, status: 'award_served' } });
      onBack?.(); // Return to project list after marking award served
    } catch (err) {
      console.error('[ProjectDetail] mark award served failed:', err.message);
      // Don't alert — update likely succeeded, onBack may have caused the catch
    }
  };

  const handleReactivateProject = async () => {
    if (!window.confirm('Reactivate this project? It will return to the active project list.')) return;
    try {
      const { error } = await sb
        .from('projects')
        .update({ status: 'active' })
        .eq('id', project.id);
      if (error) throw error;
      // Same fix as handleMarkAwardServed above — see that comment.
      dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, status: 'active' } });
      onBack?.(); // Return to list after reactivating
    } catch (err) {
      console.error('[ProjectDetail] reactivate failed:', err.message);
    }
  };


  const TABS = [
    { id: 'details', label: 'Details' },
    { id: 'emails', label: 'Emails' },
    { id: 'documents', label: 'Documents' },
    { id: 'chat', label: '💬 Chat' },
  ];

  return (
    <div style={{ padding: '0 18px 28px' }}>
      {showProjectEdit && (
        <ProjectEditModal
          project={project}
          onSave={handleSaveProjectEdit}
          onClose={() => setShowProjectEdit(false)}
          onGenerateLoa={handleGenerateBOLOA}
        />
      )}

      {showAddAO && (
        <AOEditModal
          mode="add"
          ao={{}}
          onSave={form => handleSaveAO(form, null)}
          onClose={() => setShowAddAO(false)}
        />
      )}



      {recordPosted && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: 'var(--bg, #fff)', color: 'var(--text)', borderRadius: 14, padding: 20, width: 380, maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 10px 40px rgba(0,0,0,0.4)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>Record notice as served</div>
            <div style={{ fontSize: 12.5, color: 'var(--text2)', marginBottom: 14 }}>
              {recordPosted.ao?.premise || recordPosted.ao?.address || recordPosted.ao?.name}. The tracked letter was already posted. This only records the notice against it. Nothing is posted or charged again.
            </div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Date served</label>
            <input type="date" value={recordPosted.date} onChange={e => setRecordPosted({ ...recordPosted, date: e.target.value })} style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', marginBottom: 12, boxSizing: 'border-box', background: 'var(--bg2)', color: 'var(--text)' }} />
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Sections served</div>
            {[['s1', 'Section 1'], ['s2', 'Section 2'], ['s3', 'Section 3'], ['s6', 'Section 6'], ['s10', 'Section 10']].map(([k, label]) => (
              <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 6 }}>
                <input type="checkbox" checked={recordPosted.sections.includes(k)} onChange={e => setRecordPosted({ ...recordPosted, sections: e.target.checked ? [...recordPosted.sections, k] : recordPosted.sections.filter(s => s !== k) })} />
                {label}
              </label>
            ))}
            {recordPosted.sections.includes('s2') && (
              <div style={{ margin: '6px 0 4px' }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Section 2(2) subsections</label>
                <input type="text" value={recordPosted.subs} placeholder="e.g. f, n" onChange={e => setRecordPosted({ ...recordPosted, subs: e.target.value })} style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', boxSizing: 'border-box', background: 'var(--bg2)', color: 'var(--text)' }} />
                <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 3 }}>Comma separated. Brackets are added for you.</div>
              </div>
            )}
            {recordPosted.error && <div style={{ color: '#ef4444', fontSize: 12.5, marginTop: 8 }}>{recordPosted.error}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button className="btn btn-sm" disabled={recordPosted.saving} onClick={() => setRecordPosted(null)}>Cancel</button>
              <button className="btn btn-sm btn-primary" disabled={recordPosted.saving} onClick={confirmRecordPosted}>{recordPosted.saving ? 'Recording…' : 'Record as served'}</button>
            </div>
          </div>
        </div>
      )}

      {reviewQueue && (
        <NoticeReviewModal
          aoQueue={reviewQueue.aoQueue}
          project={reviewQueue.project}
          onComplete={async (packs, action) => {
            setReviewQueue(null);
            const rq = reviewQueue; // capture before null
            const attachments = [];
            try {
            for (const pack of packs) {
              logDiag('notice_pack_start', { hasNoticeId: !!pack.noticeId, hasToken: !!pack.responseToken, delivery: pack.deliveryMethod || null });
              // NOW save workflow state — only after user confirmed
              const ao = pack.ao;
              const noticeDate = rq?.formData?.noticeDate || todayIso();
              const createDeadlineTask = rq?.createDeadlineTask ?? true;
              const includeCover = rq?.includeCover ?? true;
              const safeguarding = rq?.safeguarding ?? false;
              const safeguardingMap = rq?.safeguardingMap || {};
              const tenureMap = rq?.tenureMap || {};
              const aoSections = pack.aoSections || rq?.formData?.sections || [];
              const aoWorksItems = pack.aoWorksItems || [];
              const aoS2Subs = pack.aoS2Subs || '';
              // Fixed 2026-08-28, real, pre-existing bug found while
              // building notice history/edit — ak was referenced below
              // (safeguardingMap[ak], tenureMap[ak]) but never declared
              // anywhere in this loop or the enclosing scope, confirmed
              // directly with a full-file search. Would throw
              // ReferenceError on every single notice confirmation.
              // Not something introduced by this change, but this
              // exact path is what the new View/Edit flows depend on,
              // so it needed fixing regardless.
              const ak = String(ao?.id || ao?.num || ao?.ao_id || ao?.name || ao?.premise || ao?.address || '');

              const aoSafeguarding = safeguardingMap[ak] !== undefined ? !!safeguardingMap[ak] : !!safeguarding;
      if(pack.noticeId&&pack.responseToken){
        const {data:{session:finalSession}}=await sb.auth.getSession();
        if(!finalSession?.access_token)throw Error('Session expired before notice could be archived');
        const activation=await fetch('/api/notice-response-activate',{
          method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+finalSession.access_token},
          body:JSON.stringify({noticeId:pack.noticeId,token:pack.responseToken,pdfB64:pack.pdf_b64})
        });
        const activated=await activation.json();
        if(!activation.ok||!activated?.success)throw Error(activated?.error||'Could not archive original notice PDF');
      }
      logDiag('notice_archive_done');
      await saveNoticeRecord({ editingNoticeId: pack.noticeId||rq?.editingNoticeId, ao, selectedSections: aoSections, includeCover, noticeDate, section2Subsections: aoS2Subs, worksItems: aoWorksItems, safeguarding: aoSafeguarding, tenure: tenureMap[ak] || '', deliveryMethod: pack.deliveryMethod || null, postedLetterId: pack.postedLetterId || null });

              logDiag('notice_record_saved');
              const nonS10 = aoSections.filter(s => ['s1','s2','s3','s6'].includes(s));
              if (nonS10.length > 0) {
                const deadline = addDaysIsoFromDate(noticeDate, 14);
                await updateAORecord(ao, { status: 'notice_served', notice_served_date: noticeDate, noticeServedDate: noticeDate, consent_deadline: deadline, consentDeadline: deadline });
                if (createDeadlineTask) {
                  await createProjectTask({ title: `Consent deadline -- AO${ao.num || ''} ${ao.name || ''}`.trim(), description: '14-day notice consent period expired.', due_date: deadline, task_type: 'notice_consent_deadline', ao });
                }
              }
              if (aoSections.includes('s10')) {
                const deadline = addDaysIsoFromDate(noticeDate, 10);
                await updateAORecord(ao, { status: 's10', s10_served_date: noticeDate, s10ServedDate: noticeDate, s10_deadline: deadline, s10Deadline: deadline, consent_deadline: '', consentDeadline: '' });
                if (createDeadlineTask) {
                  await createProjectTask({ title: `Section 10 deadline -- AO${ao.num || ''} ${ao.name || ''}`.trim(), description: '10-day Section 10 notice period expired.', due_date: deadline, task_type: 'notice_section10_deadline', ao });
                }
              }

              // Fixed 2026-09-17, real, confirmed bug found while
              // starting the document-saving work properly, same
              // class as several others fixed tonight: only checked
              // onedrive_folder_id. For a Google Drive project this
              // was never null-safe-guarded into the "no folder"
              // branch either — it silently fell back to a local
              // download instead of actually saving to that Drive
              // folder, even though a perfectly valid one existed.
              // Now checks both, and goes through the provider-aware
              // uploadDocument() (providers.js) instead of calling
              // OneDrive directly.
              const folderId = pack.saveTarget === 'ao_folder'
                ? (pack.ao?.onedrive_folder_id || pack.ao?.google_drive_folder_id || project?.onedrive_folder_id || project?.google_drive_folder_id)
                : (project?.onedrive_folder_id || project?.google_drive_folder_id);
              if (folderId) {
                const { data: { user: saveUser } } = await sb.auth.getUser();
                const userEmail = await getCurrentUserEmail();
                if (!saveUser?.id || !userEmail) {
                  console.warn('[ProjectDetail] Could not determine current user — falling back to local download instead of storage save.');
                  downloadB64File(pack.pdf_b64, pack.fileName, 'application/pdf');
                } else {
                  try {
                    await uploadDocument(saveUser.id, userEmail, folderId, pack.fileName, pack.pdf_b64, 'application/pdf');
                  } catch (uploadErr) {
                    console.warn('[ProjectDetail] Storage save failed, falling back to local download:', uploadErr.message);
                    downloadB64File(pack.pdf_b64, pack.fileName, 'application/pdf');
                  }
                }
              } else {
                downloadB64File(pack.pdf_b64, pack.fileName, 'application/pdf');
              }
              logDiag('notice_pack_done');
              attachments.push({ fileName: pack.fileName, pdf_b64: pack.pdf_b64, ao: pack.ao });
            }
            } catch (err) { logDiag('notice_complete_failed', { message: String(err?.message || err).slice(0, 300) }); throw err; }
            // Fixed 2026-09-17, real, confirmed bug reported live:
            // "Save & Email" never actually did anything beyond this
            // alert — the attachments were gathered into the array
            // above but nothing ever opened a composer with them, no
            // matter which button was pressed. Matches the working
            // pattern already used for the 10(4)(b) flow: one compose
            // event per pack, addressed to that AO (or their
            // surveyor), with the generated PDF attached.
            if (action === 'save_email') {
              attachments.forEach(att => {
                const ao = att.ao;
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
                    subject: `${project?.bo_premise_address || 'Notice'} — ${ao?.premise || ao?.address || ''}`.trim(),
                    aoAddresses: [ao?.premise || ao?.address || ''].filter(Boolean),
                    attachments: [{ name: att.fileName, type: 'application/pdf', contentType: 'application/pdf', contentBytes: att.pdf_b64, source: 'generated' }],
                  },
                }));
              });
            } else {
              alert(`${packs.length} notice pack(s) saved.`);
            }
          }}
          onBack={() => {
            // Reopen NoticeServingModal with original form data
            const fd = reviewQueue?.formData;
            setReviewQueue(null);
            if (fd) {
              setNoticeModal({ ao: null, defaultSections: fd.sections || [], prefillData: fd });
            }
          }}
          onClose={() => setReviewQueue(null)}
        />
      )}

            {tab === 'details' && noticeModal && (
        <NoticeServingModal
          project={project}
          ao={noticeModal.ao}
          aos={modalAOs}
          initialSelectedAO={noticeModal.initialSelectedAO || null}
          defaultSections={noticeModal.defaultSections || []}
          prefillData={noticeModal.prefillData || null}
          editingNoticeId={noticeModal.editingNoticeId || null}
          generateDocument={generateDocument}
          onServe={({ editingNoticeId, aos: servedAOs, ao: servedAO, sections, section1Is2, includeCover, noticeDate, createDeadlineTask, section2Subsections, worksItems, safeguarding, safeguardingMap, tenureMap, aoSectionMap, aoWorksMap, aoS2SubsMap }) => {
            const aosToServe = servedAOs || (servedAO ? [servedAO] : noticeModal.ao ? [noticeModal.ao] : []);
            return handleServeBatchNoticePack({
              editingNoticeId,
              aos: aosToServe,
              // 2026-10-16: these three were built by the modal per owner but
              // dropped here, so every owner fell back to the flat list of ALL
              // owners' works (duplicated works in each notice).
              aoSectionMap,
              aoWorksMap,
              aoS2SubsMap,
              section1Is2,
              safeguardingMap,
              sections,
              includeCover,
              noticeDate,
              createDeadlineTask,
              section2Subsections,
              worksItems,
              safeguarding,
              tenureMap,
            });
          }}
          onClose={() => setNoticeModal(null)}
        />
      )}

      {s104bAO && (
        <S104BSurveyorModal
          ao={s104bAO}
          onSave={handleSave104BSurveyorDetails}
          onClose={() => setS104bAO(null)}
        />
      )}

      {editingAO && (
        <AOEditModal
          projectId={project.id}
          mode="edit"
          ao={editingAO}
          onSave={form => handleSaveAO(form, editingAO)}
          onClose={() => setEditingAO(null)}
          onDelete={() => handleDeleteAO(editingAO)}
          onSetStatus={status => handleSetAOStatus?.(editingAO, status)}
          onGenerateLoa={() => handleGenerateAOLOA?.(editingAO)}
          onOpenNoticeHistory={handleOpenNoticeHistory}
        />
      )}

      {/* 26 Nov 2026, on request: the Back button is gone (the menu's Projects entry does the
          same job); the tabs moved to the top and are pinned so they stay in view while scrolling.
          Action buttons sit below as one row of three, with Project Complete full width underneath. */}
      <div style={{
        position: 'sticky',
        top: 0,
        zIndex: 20,
        margin: '-18px -38px 10px',
        padding: '8px 38px',
        background: 'var(--bg)',
        borderBottom: '1px solid var(--border)',
        boxShadow: '0 1px 6px rgba(0,0,0,0.05)',
        display: 'flex',
        gap: 6,
        overflowX: 'auto',
      }}>
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => { setTab(t.id); setNoticeModal(null); }}
            style={{
              flex: 1,
              padding: '8px 12px',
              fontSize: 13,
              border: tab === t.id ? '1.5px solid var(--blue)' : '1.5px solid var(--border)',
              cursor: 'pointer',
              background: tab === t.id ? 'var(--blue-bg)' : 'var(--bg)',
              fontWeight: tab === t.id ? 700 : 500,
              color: tab === t.id ? 'var(--blue)' : 'var(--text2)',
              borderRadius: 99,
              whiteSpace: 'nowrap',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'details' && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: windowWidth < 768 ? '1fr' : 'minmax(0, 1fr) 268px',
          gap: 14,
          alignItems: 'start',
        }}>
          <div>
            <div style={{ ...card({ padding: '16px 18px', marginBottom: 14 }) }}>
              {/* Fixed 2026-09-10, on request: Edit moved into this
                  card, matching how each AO card already has its own
                  Edit button within the card, rather than sitting
                  separately up under the tabs. */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
                {/* Fixed 2026-09-09, on request: same tap-to-open-maps
                    behaviour as the AO card's own address, and the
                    phone number — "the AO address or even the BO
                    address" was explicitly named. This is the
                    project's main title address (appointment address,
                    falling back to the building owner's own premise
                    address). Guarded against the 'Address not
                    recorded' fallback text itself becoming a
                    pointless, confusing maps link. */}
                {(appointmentAddress || boAddress) ? (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(titleAddress)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', lineHeight: 1.35, textDecoration: 'none', flex: 1 }}
                  >
                    {titleAddress}
                  </a>
                ) : (
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', lineHeight: 1.35, flex: 1 }}>
                    {titleAddress}
                  </div>
                )}
                <div ref={projMenuRef} style={{ position: 'relative', flexShrink: 0 }}>
                  <button
                    className="btn btn-sm btn-ghost"
                    aria-label="Project actions"
                    aria-haspopup="menu"
                    aria-expanded={projMenuOpen}
                    onClick={() => setProjMenuOpen(o => !o)}
                    style={{ cursor: 'pointer', borderRadius: 99, padding: '2px 10px', fontSize: 20, lineHeight: 1, minHeight: 30, letterSpacing: 1 }}
                  >
                    ⋯
                  </button>
                  {projMenuOpen && (
                    <div role="menu" style={{ position: 'absolute', right: 0, top: 36, zIndex: 30, minWidth: 190, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 12, boxShadow: '0 8px 24px rgba(0,0,0,0.14)', padding: 6, display: 'flex', flexDirection: 'column' }}>
                      {(() => {
                        const item = (label, onClick, extra = {}) => (
                          <button key={label} role="menuitem" onClick={() => { setProjMenuOpen(false); onClick(); }} style={{ cursor: 'pointer', textAlign: 'left', background: 'transparent', border: 'none', borderRadius: 8, padding: '9px 12px', fontSize: 13.5, color: 'var(--text)', ...extra }}>{label}</button>
                        );
                        const paused = (project.paused_until && new Date(project.paused_until) > new Date());
                        const done = (project.status === 'award_served' || project.status === 'complete');
                        return (
                          <>
                            {item('Edit', () => setShowProjectEdit(true))}
                            {!done && (paused ? item('Resume project', handleUnpauseProject) : item('Pause project', handlePauseProject))}
                            {done ? item('Reactivate', handleReactivateProject) : item('Project complete', handleMarkAwardServed, { color: '#16a34a', fontWeight: 600 })}
                            <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />
                            {item('Delete project', handleDeleteProject, { color: 'var(--red)' })}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 20px', marginBottom: 12 }}>
                <div>
                  <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
                    Role
                  </div>
                  <span style={{
                    fontSize: 12.5,
                    padding: '3px 10px',
                    borderRadius: 99,
                    background: role === 'AO' ? 'var(--purple-bg)' : 'var(--blue-bg)',
                    color: role === 'AO' ? 'var(--purple)' : 'var(--blue)',
                    fontWeight: 500,
                  }}>
                    {roleLabel}
                  </span>
                </div>

                <div>
                  <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
                    Status
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: projColour }}>
                    {project.status || 'active'}
                  </span>
                  {project.paused_until && new Date(project.paused_until) > new Date() && (
                    <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99, background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a' }}>
                      Paused until {new Date(project.paused_until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </span>
                  )}
                </div>

                <div>
                  <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
                    Building owner
                  </div>

                  <div style={{ fontSize: 13.5, fontWeight: 600, color: bo ? 'var(--text)' : 'var(--text3)' }}>
                    {bo || 'Not yet recorded'}
                  </div>

                  {boEmail && (
                    <div style={{ fontSize: 12.5, color: 'var(--blue)', marginTop: 2 }}>
                      {boEmail}
                    </div>
                  )}

                  {role === 'AO' && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 3 }}>
                        BO's surveyor
                      </div>
                      {project.bos_name || project.bos_email ? (
                        <>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>
                            {project.bos_name || project.bos_email}
                            {project.bos_firm ? <span style={{ fontWeight: 400, color: 'var(--text3)' }}> · {project.bos_firm}</span> : null}
                          </div>
                          {project.bos_email && project.bos_name && (
                            <div style={{ fontSize: 12.5, color: 'var(--blue)', marginTop: 2 }}>{project.bos_email}</div>
                          )}
                          {project.bos_phone && (
                            <div style={{ fontSize: 12.5, color: 'var(--text3)', marginTop: 2 }}>{project.bos_phone}</div>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowProjectEdit(true)}
                          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: 12.5, color: 'var(--blue)' }}
                        >
                          + Add BO's surveyor
                        </button>
                      )}
                    </div>
                  )}

                  {role === 'AO' && (
                    <div style={{
                      marginTop: 8,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}>
                      <div
                        onClick={async () => {
                          const next = !boAgreedSurveyorMode;
                          setBoAgreedSurveyorMode(next);
                          // Save agreed_surveyor flag into each AO in the aos JSON array
                          const currentAOs = project.aos || [];
                          const updatedAOs = currentAOs.map(a => ({
                            ...a,
                            agreed_surveyor: next,
                            agreedSurveyor: next,
                          }));
                          try {
                            await saveAdjoiningOwners(project.id, updatedAOs);
                            setProject(prev => ({ ...prev, aos: updatedAOs }));
                            dispatch({ type: 'UPDATE_PROJECT', payload: { id: project.id, aos: updatedAOs } });
                          } catch (e) {
                            console.warn('[agreed surveyor toggle] save failed:', e.message);
                          }
                        }}
                        role="switch"
                        aria-checked={boAgreedSurveyorMode}
                        title="Toggle agreed surveyor appointment for the Building Owner"
                        style={{
                          width: 34,
                          height: 19,
                          borderRadius: 10,
                          cursor: 'pointer',
                          position: 'relative',
                          flexShrink: 0,
                          background: boAgreedSurveyorMode ? 'var(--blue)' : 'var(--border2)',
                        }}
                      >
                        <div style={{
                          width: 15,
                          height: 15,
                          borderRadius: '50%',
                          background: '#fff',
                          position: 'absolute',
                          top: 2,
                          left: boAgreedSurveyorMode ? 17 : 2,
                          transition: 'left 0.15s',
                        }} />
                      </div>

                      <span style={{ fontSize: 12, color: 'var(--text3)', lineHeight: 1.35 }}>
                        Building Owner agrees to appoint me as Agreed Surveyor
                      </span>
                    </div>
                  )}

                  {/* Fixed 2026-09-11, on request: once the BO's LoA
                      has actually been sent, this button group
                      disappears from the main card too — the status
                      icon below already shows sent/signed state.
                      Stays permanently available in Edit BO
                      regardless. */}
                  {(role === 'BO' || boAgreedSurveyorMode) && !boLOARequest && !project.bo_loa_sent_at && (
                    <div style={{ position: 'relative', display: 'inline-block' }}>
                      <div style={{ display: 'flex', gap: 1, marginTop: 6 }}>
                        <button
                          className="btn btn-sm btn-ghost"
                          disabled={!!loaLoading}
                          onClick={handleGenerateBOLOA}
                          style={{
                            cursor: loaLoading ? 'not-allowed' : 'pointer',
                            fontSize: 12,
                            borderRadius: '99px 0 0 99px',
                            opacity: loaLoading ? 0.65 : 1,
                            paddingRight: 8,
                          }}
                        >
                          {loaLoading === 'bo' ? 'Sending…' : '📄 LoA eSignature'}
                        </button>
                        <button
                          className="btn btn-sm btn-ghost"
                          disabled={!!loaLoading}
                          onClick={handleDownloadBOLOAPdf}
                          style={{
                            cursor: loaLoading ? 'not-allowed' : 'pointer',
                            fontSize: 12,
                            borderRadius: '0 99px 99px 0',
                            opacity: loaLoading ? 0.65 : 1,
                            paddingLeft: 8,
                            borderLeft: '1px solid var(--border2)',
                          }}
                        >
                          {loaLoading === 'bo_pdf' ? 'Generating…' : '⬇ PDF'}
                        </button>
                      </div>
                    </div>
                  )}
                  {(() => {
                    const boState = boLOARequest
                      ? (boLOARequest.status === 'completed' ? 'signed' : 'sent')
                      : project.bo_loa_signed_at ? 'signed' : project.bo_loa_sent_at ? 'sent' : null;
                    if (!boState) return null;
                    return (
                      <>
                        <div
                          title={boState === 'signed' ? 'Building owner LOA signed' : 'Building owner LOA sent, awaiting signature'}
                          onClick={() => boState === 'signed' && project.bo_loa_signed_pdf_url && window.open(project.bo_loa_signed_pdf_url, '_blank')}
                          style={{ fontSize: 12, fontWeight: 600, marginTop: 6, color: boState === 'signed' ? 'var(--green)' : 'var(--amber)', cursor: boState === 'signed' && project.bo_loa_signed_pdf_url ? 'pointer' : 'default' }}
                        >
                          {boState === 'signed' ? '✅ LOA signed' : '📄 LOA sent'}
                        </div>
                        <LOASignerLine request={boLOARequest} prefix="BO" reserve={!boLOARequest && boState === 'sent'} />
                      </>
                    );
                  })()}
                </div>

                <div>
                  <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
                    BO address
                  </div>
                  <div style={{ fontSize: 13, color: boAddress ? 'var(--text2)' : 'var(--text3)', lineHeight: 1.5 }}>
                    {boAddress || 'Not yet recorded'}
                  </div>
                </div>

                {role === 'AO' && primaryAO && (
                  <div style={{ gridColumn: '1/-1' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
                      Appointment side
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text2)' }}>
                      Acting for {primaryAO.name || 'the Adjoining Owner'} at {aoAddress(primaryAO)}
                    </div>
                  </div>
                )}

                {works && (
                  <div style={{ gridColumn: '1/-1' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>
                      Works
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--text2)' }}>
                      {works}
                    </div>
                  </div>
                )}
              </div>


            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                  Adjoining owners
                </div>

                <button className="btn btn-sm btn-primary" onClick={() => setShowAddAO(true)} style={{ cursor: 'pointer', borderRadius: 99 }}>
                  + Add AO
                </button>
              </div>

              {/* Fixed 2026-09-10, on request: removed — only ever
                  appeared when there was more than one AO with an
                  unserved notice, so it was never a reliable, always-
                  there way to serve an additional or later notice.
                  Replaced with an always-visible card below the AO
                  cards themselves (same style as SOC Dictation/
                  Clauses), which works for any AO at any time,
                  including a second notice to one already served. */}

              {aos.length === 0 ? (
                <div style={{ ...card({ padding: '20px', textAlign: 'center' }) }}>
                  <div style={{ fontSize: 13, color: 'var(--text3)', fontStyle: 'italic' }}>
                    No adjoining owners recorded yet.
                  </div>
                </div>
              ) : (
                aos.map((ao, i) => {
                  const aoKey = `ao-${ao.id || ao.num || ao.name || i}`;

                  return (
                    <AOCard
                      key={ao.id || i}
                      ao={ao}
                      projectRole={role}
                      onOpenComposer={onOpenComposer}
                      project={project}
                      onGenerateAOLOA={handleGenerateAOLOA}
                      onDownloadAOLOAPdf={handleDownloadAOLOAPdf}
                      onGenerateAward={handleGenerateAward}
                      onEditAO={setEditingAO}
                      onServeNotice={handleServeNotice}
                      onServeS10={handleServeS10}
                      onServe104b={handleServe104b}
                      onServeAward={handleServeAward}
                      onExtendAwardDeadline={handleExtendAwardDeadline}
                      onSetAOStatus={handleSetAOStatus}
                      onToggleAgreedSurveyor={handleToggleAgreedSurveyor}
                      onNoteIntention={handleNoteIntention}
                      onOpenSOCForAO={handleOpenSOCForAO}
                      onOpenNoticeHistory={handleOpenNoticeHistory}
                      loaLoading={loaLoading === aoKey}
                      loaRequest={matchAOLOA(loaRequests,ao)}
                      awardLoading={awardLoading === aoKey}
                      emailResponseTasks={emailResponseTasks}
                    />
                  );
                })
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ ...card({ padding: '14px 16px' }) }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                  📅 Upcoming & tasks
                </div>

                <button className="btn btn-sm btn-primary" style={{ cursor: 'pointer', fontSize: 11, borderRadius: 99 }}
                onClick={() => setTaskModal('new')}>
                  + Task
                </button>
              </div>

              {upcoming.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>
                  No upcoming deadlines.
                </div>
              ) : (
                upcoming.map((u, i) => (
                  <div key={i}
                    onClick={() => u.task && setTaskModal(u.task)}
                    style={{ fontSize: 12, padding: '6px 0', borderBottom: i < upcoming.length - 1 ? '1px solid var(--border)' : 'none', cursor: u.task ? 'pointer' : 'default' }}>
                    <div style={{ fontSize: 10.5, color: 'var(--text3)', marginBottom: 2, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                      {fmtDate(u.date)}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                      <div style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        marginTop: 4,
                        flexShrink: 0,
                        background: u.days !== null && u.days <= 3 ? 'var(--red)' : 'var(--blue)',
                      }} />

                      <span style={{ color: 'var(--text2)', lineHeight: 1.4, flex: 1 }}>
                        {u.label}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div
              style={{ ...card({ padding: '12px 14px', cursor: 'pointer' }) }}
              onClick={() => onOpenSOC?.(project)}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--purple)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: 'var(--purple-bg)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  flexShrink: 0,
                }}>
                  🎙️
                </div>

                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                    SOC Dictation
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 1 }}>
                    Dictate conditions · generate PDF
                  </div>
                </div>

                <span style={{ color: 'var(--text3)', fontSize: 16 }}>›</span>
              </div>
            </div>

            <div
              style={{ ...card({ padding: '12px 14px', cursor: 'pointer' }) }}
              onClick={() => setShowCreateDocument(true)}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--orange, #f97316)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: 'var(--orange-bg, #fff7ed)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  flexShrink: 0,
                }}>
                  📄
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                    Create document
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 1 }}>
                    A PDF from a project document, or a party agreement
                  </div>
                </div>
                <span style={{ color: 'var(--text3)', fontSize: 16 }}>›</span>
              </div>
            </div>

            <div
              style={{ ...card({ padding: '12px 14px', cursor: 'pointer' }) }}
              onClick={() => setShowClauses(true)}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--blue)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: 'var(--blue-bg, #eff6ff)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  flexShrink: 0,
                }}>
                  §
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                    Clauses
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 1 }}>
                    Short, ready-to-paste clauses for a notice or award
                  </div>
                </div>
                <span style={{ color: 'var(--text3)', fontSize: 16 }}>›</span>
              </div>
            </div>

            {/* Added 2026-09-10, on request: always-visible way to
                serve a notice to any adjoining owner at any time,
                replacing the old conditional "serve to multiple"
                button that only appeared with 2+ unnoticed AOs.
                Reuses handleServeBatch, which already opens the
                notice modal with every AO selectable rather than one
                pre-chosen — covers a genuinely new notice, a second
                one to an AO already served, or serving several at
                once, all from the one place. */}
            {aos.length > 0 && (
              <div
                style={{ ...card({ padding: '12px 14px', cursor: 'pointer' }) }}
                onClick={handleServeBatch}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--blue)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{
                    width: 38,
                    height: 38,
                    borderRadius: 12,
                    background: 'var(--blue-bg, #eff6ff)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 20,
                    flexShrink: 0,
                  }}>
                    ⚡
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                      Serve notice
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 1 }}>
                      Any adjoining owner, any time — including a second notice
                    </div>
                  </div>
                  <span style={{ color: 'var(--text3)', fontSize: 16 }}>›</span>
                </div>
              </div>
            )}



<div style={{ ...card({ padding: '14px 16px' }) }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                  Financials
                </div>

                <button onClick={handleRaiseInvoice} style={{
                  padding: '4px 12px',
                  borderRadius: 99,
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: 'var(--amber-bg)',
                  color: 'var(--amber)',
                  border: '1px solid var(--amber)',
                }}>
                  💰 Raise invoice
                </button>
              </div>

              {[
                { label: 'Projected', val: fmtGBP(project.fee), colour: 'var(--text)' },
                { label: 'Invoiced', val: fmtGBP(project.fee_invoiced), colour: parseFloat(project.fee_invoiced) > 0 ? 'var(--blue)' : 'var(--red)' },
                { label: 'Paid', val: fmtGBP(project.fee_paid), colour: parseFloat(project.fee_paid) > 0 ? 'var(--green)' : 'var(--text3)' },
                { label: 'Outstanding invoices', val: fmtGBP((parseFloat(project.fee_invoiced) || 0) - (parseFloat(project.fee_paid) || 0)), colour: 'var(--amber)' },
                (() => {
                  const left = (parseFloat(project.fee) || 0) - (parseFloat(project.fee_invoiced) || 0);
                  return left < 0
                    ? { label: 'Invoiced over projected', val: fmtGBP(-left), colour: 'var(--red)' }
                    : { label: 'Left to invoice', val: fmtGBP(left), colour: left > 0 ? 'var(--text)' : 'var(--green)' };
                })(),
              ].map(({ label, val, colour }) => (
                <div key={label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border)', fontSize: 12.5 }}>
                  <span style={{ color: 'var(--text2)' }}>{label}</span>
                  <span style={{ fontWeight: 600, color: colour }}>{val}</span>
                </div>
              ))}
            </div>

            <ProjectNotes project={project} card={card} ModalShell={ModalShell} />
          </div>
        </div>
      )}

      {tab === 'emails' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
            <button className="btn btn-sm btn-primary" style={{ cursor: 'pointer', borderRadius: 99 }} onClick={() => onOpenComposer?.({ mode: 'compose', projectId: project.id })}>
              + Compose
            </button>
          </div>

          <div style={{ ...card() }}>
            {emailsLoading ? (
              <div style={{ padding: 24, color: 'var(--text3)', fontSize: 13 }}>
                Loading emails…
              </div>
            ) : emails.length === 0 ? (
              <div style={{ padding: 24, color: 'var(--text3)', fontSize: 13, fontStyle: 'italic' }}>
                No emails linked to this project.
              </div>
            ) : (
              emails.map((e, i) => {
                const isOpen = selectedEmailId === e.id;
                const isOutgoing = e.direction === 'outgoing';
                const replyTo = isOutgoing ? e.to_email : (e.sender_email || e.raw_recipients?.from?.email || '');
                const replyName = isOutgoing
                  ? (e.to_email || 'Recipient')
                  : (e.sender_name || e.raw_recipients?.from?.name || e.sender_email || '');
                const displayName = isOutgoing
                  ? `-> ${e.to_email || 'Sent'}`
                  : (e.sender_name || e.raw_recipients?.from?.name || e.sender_email);
                const emailDate = e.sent_at || e.received_at;
                const bodyContent = e.body || e.body_preview || '';
                return (
                  <div key={e.id} style={{
                    borderBottom: i < emails.length - 1 ? '1px solid var(--border)' : 'none',
                    background: isOpen ? 'var(--bg2)' : !e.is_read && !isOutgoing ? 'var(--blue-bg)' : 'transparent',
                  }}>
                    {/* Row header — always visible, click to expand */}
                    <div
                      onClick={() => setSelectedEmailId(isOpen ? null : e.id)}
                      style={{ padding: '12px 16px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 2 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 13, fontWeight: !e.is_read && !isOutgoing ? 600 : 400, color: isOutgoing ? 'var(--text3)' : 'var(--text)' }}>
                          {displayName}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 11, color: 'var(--text3)' }}>
                            {emailDate ? new Date(emailDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}
                          </span>
                          <span style={{ fontSize: 11, color: 'var(--text3)' }}>{isOpen ? '▲' : '▼'}</span>
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5, fontWeight: e.is_read ? 400 : 600, color: 'var(--text2)' }}>
                        {e.subject}
                      </div>
                      {!isOpen && (
                        <div style={{ fontSize: 12, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {e.body_preview || (e.body ? e.body.replace(/<[^>]+>/g, ' ').slice(0, 120) : '')}
                        </div>
                      )}
                    </div>

                    {/* Expanded body */}
                    {isOpen && (
                      <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--border)' }}>
                        <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 10, paddingTop: 10 }}>
                          {isOutgoing ? (
                            <><strong>Sent</strong> to: {e.to_email}</>
                          ) : (
                            <>From: <strong>{replyName}</strong>{replyTo && replyTo !== replyName ? ` <${replyTo}>` : ''}</>
                          )}
                          {emailDate && <span style={{ marginLeft: 12 }}>{new Date(emailDate).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>}
                        </div>
                        <div
                          style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.6, maxHeight: 400, overflowY: 'auto', background: 'var(--bg)', borderRadius: 6, padding: '12px 14px', border: '1px solid var(--border)' }}
                          dangerouslySetInnerHTML={{ __html: bodyContent || '<p style="color:var(--text3);font-style:italic">No content available.</p>' }}
                        />
                        <ReplyActions
                          text={latestMessageText(latestMessage(String(bodyContent || '').slice(0, 40000)).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 9000)}
                          speakText={`Email ${isOutgoing ? 'sent to' : 'from'} ${isOutgoing ? (e.to_email || 'someone') : (replyName || 'someone')}. Subject: ${e.subject || 'no subject'}. ${latestMessageText(latestMessage(String(bodyContent || '').slice(0, 40000)).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 9000)}`}
                        />
                        <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                          {replyTo && (
                            <button
                              className="btn btn-sm btn-primary"
                              style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12 }}
                              onClick={() => onOpenComposer?.({
                                mode: 'reply',
                                projectId: project.id,
                                to: replyTo,
                                subject: e.subject?.startsWith('Re:') ? e.subject : `Re: ${e.subject || ''}`,
                                replyToEmailId: e.id,
                                threadId: e.thread_id,
                                originalEmail: { from: replyName, subject: e.subject, sender_email: replyTo },
                              })}
                            >
                              ↩ Reply
                            </button>
                          )}
                          <button
                            className="btn btn-sm btn-ghost"
                            style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12 }}
                            onClick={() => onOpenComposer?.({
                              mode: 'compose',
                              projectId: project.id,
                              to: replyTo,
                              subject: `Re: ${e.subject || ''}`,
                            })}
                          >
                            Forward / New
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {showCreateDocument && (
        <ModalShell title="Create document" onClose={() => setShowCreateDocument(false)}>
          {/* Same look as the cards on the project page: icon tile, title, one line of help, chevron. */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '2px 0 6px' }}>
            {[
              { key: 'pdf', icon: '✍', bg: 'var(--blue-bg, #eff6ff)', title: 'Create PDF', help: 'Open a project document, then sign or edit a copy',
                go: () => { setShowCreateDocument(false); setShowPdfEditor(true); } },
              { key: 'agreement', icon: '🤝', bg: 'var(--orange-bg, #fff7ed)', title: 'Create agreement', help: 'Dictate and generate a party agreement (.docx)',
                go: () => { setShowCreateDocument(false); onOpenDisputeAgreement?.(project); } },
            ].map(o => (
              <div key={o.key} role="button" tabIndex={0}
                style={{ ...card({ padding: '12px 14px', cursor: 'pointer' }) }}
                onClick={o.go}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); o.go(); } }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--blue)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ width: 38, height: 38, borderRadius: 12, background: o.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>{o.icon}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{o.title}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 1 }}>{o.help}</div>
                  </div>
                  <span style={{ color: 'var(--text3)', fontSize: 16 }}>›</span>
                </div>
              </div>
            ))}
          </div>
        </ModalShell>
      )}
      {showPdfEditor && <PdfEditor project={project} onClose={() => setShowPdfEditor(false)} onOpenComposer={onOpenComposer} />}
      {tab === 'documents' && (
        <div>
          <div style={{ ...card(), padding: 0 }}>
            {/* Header row */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--border)' }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Project Files</span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {project?.onedrive_folder_url && (
                  <button
                    className="btn btn-sm btn-ghost"
                    style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12 }}
                    onClick={() => window.open(project.onedrive_folder_url, '_blank')}
                  >
                    OneDrive ↗
                  </button>
                )}
                <button
                  className="btn btn-sm btn-ghost"
                  style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12 }}
                  onClick={() => { setOneDriveFiles([]); setSubFolders([]); setOneDriveError(null); setOneDriveRefresh(n => n + 1); }}
                >
                  ↻ Refresh
                </button>
              </div>
            </div>

            {/* Folder pills — project root + AO subfolders */}
            {project?.onedrive_folder_id && (subFolders.length > 0 || selectedFolderId) && (
              <div style={{ display: 'flex', gap: 6, padding: '10px 16px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
                <button
                  onClick={() => setSelectedFolderId(null)}
                  style={{
                    padding: '4px 12px', borderRadius: 99, fontSize: 12, cursor: 'pointer', border: '1px solid var(--border)',
                    background: !selectedFolderId ? 'var(--accent)' : 'transparent',
                    color: !selectedFolderId ? '#fff' : 'var(--text2)',
                    fontWeight: !selectedFolderId ? 600 : 400,
                  }}
                >
                  📁 Project
                </button>
                {subFolders.map(folder => (
                  <button
                    key={folder.id}
                    onClick={() => setSelectedFolderId(folder.id)}
                    style={{
                      padding: '4px 12px', borderRadius: 99, fontSize: 12, cursor: 'pointer', border: '1px solid var(--border)',
                      background: selectedFolderId === folder.id ? 'var(--accent)' : 'transparent',
                      color: selectedFolderId === folder.id ? '#fff' : 'var(--text2)',
                      fontWeight: selectedFolderId === folder.id ? 600 : 400,
                      maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}
                  >
                    📁 {folder.name}
                  </button>
                ))}
              </div>
            )}

            {/* No OneDrive folder linked */}
            {!project?.onedrive_folder_id && (
              <div style={{ padding: 24, color: 'var(--text3)', fontSize: 13, fontStyle: 'italic' }}>
                No OneDrive folder linked to this project yet. One will be created automatically when the first document is generated.
              </div>
            )}

            {/* Loading */}
            {project?.onedrive_folder_id && oneDriveLoading && (
              <div style={{ padding: 24, color: 'var(--text3)', fontSize: 13 }}>Loading files from OneDrive…</div>
            )}

            {/* Error */}
            {oneDriveError && (
              <div style={{ padding: 16, color: 'var(--error, #c0392b)', fontSize: 13 }}>
                Could not load files: {oneDriveError}
              </div>
            )}

            {/* File list */}
            {!oneDriveLoading && !oneDriveError && project?.onedrive_folder_id && oneDriveFiles.length === 0 && (
              <div style={{ padding: 24, color: 'var(--text3)', fontSize: 13, fontStyle: 'italic' }}>
                No files in this project folder yet. Files you generate or upload to OneDrive will appear here.
              </div>
            )}

            {oneDriveFiles.filter(f => selectedFolderId || !f.folder).map((f, i) => {
              // In root view, subfolders are shown as pills above — hide them from the file list
              // In a subfolder view, show everything including any nested folders
              const isFolder = !!f.folder;
              const ext = (f.name || '').split('.').pop().toLowerCase();
              const icon = isFolder ? '📁' : { pdf: '📄', docx: '📝', doc: '📝', xlsx: '📊', xls: '📊', jpg: '🖼️', jpeg: '🖼️', png: '🖼️' }[ext] || '📄';
              const sizeKb = f.size ? Math.round(f.size / 1024) : null;
              const modified = f.lastModifiedDateTime ? new Date(f.lastModifiedDateTime).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

              return (
                <div key={f.id} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '11px 16px',
                  borderBottom: '1px solid var(--border)',
                }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {icon} {f.name}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text3)', marginTop: 2 }}>
                      {modified}{sizeKb ? ` . ${sizeKb}kb` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      className="btn btn-sm btn-ghost"
                      style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12 }}
                      onClick={() => window.open(f.webUrl, '_blank')}
                    >
                      Open
                    </button>
                    {!isFolder && f.webUrl && (
                      <button
                        className="btn btn-sm btn-ghost"
                        style={{ cursor: 'pointer', borderRadius: 99, fontSize: 12 }}
                        onClick={async (e) => {
                          const btn = e.currentTarget;
                          btn.disabled = true;
                          btn.textContent = '…';
                          try {
                            const userEmail = await getCurrentUserEmail();
                            if (!userEmail) throw new Error('Could not determine your account — please refresh and try again.');
                            const res = await fetch(`/api/onedrive-download?item_id=${encodeURIComponent(f.id)}&user_id=${encodeURIComponent(userEmail)}`);
                            const data = await res.json();
                            if (!res.ok || !data.base64) throw new Error(data.error || 'Download failed');
                            onOpenComposer?.({
                              mode: 'compose',
                              projectId: project.id,
                              subject: f.name?.replace(/\.[^.]+$/, '') || 'Document',
                              oneDriveAttachment: {
                                name: data.name || f.name,
                                contentType: data.mimeType,
                                contentBytes: data.base64,
                                item_id: f.id,
                                url: f.webUrl,
                              },
                            });
                          } catch (err) {
                            console.error('[email-doc] fetch failed:', err.message);
                            alert(`Could not load attachment: ${err.message}`);
                          } finally {
                            btn.disabled = false;
                            btn.textContent = 'Email';
                          }
                        }}
                      >
                        Email
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'chat' && <ProjectChat project={project} onOpenComposer={onOpenComposer} onAddAdjoiningOwner={form => handleSaveAO(form, null)} />}

      {/* Task create/edit modal */}
      {taskModal && (
        <TaskEditModal
          task={taskModal === 'new' ? null : taskModal}
          project={project}
          onClose={() => setTaskModal(null)}
          onSaved={(saved) => {
            setProjectTasks(prev =>
              taskModal === 'new'
                ? [...prev, saved]
                : prev.map(t => t.id === saved.id ? saved : t)
            );
            setTaskModal(null);
          }}
          onDeleted={(id) => {
            setProjectTasks(prev => prev.filter(t => t.id !== id));
            setTaskModal(null);
          }}
        />
      )}

      {/* Missing-date prompt for award generation */}
      {awardDatePrompt && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 950, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={() => setAwardDatePrompt(null)}
        >
          <div
            style={{ background: 'var(--bg)', borderRadius: 14, width: '100%', maxWidth: 420, padding: 18 }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', marginBottom: 6 }}>Missing dates for the {awardDatePrompt.awardLabel}</div>
            <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12 }}>
              Enter the date{awardDatePrompt.fields.length > 1 ? 's' : ''} below and the award will be generated. They will also be saved on the adjoining owner's record.
            </div>
            {awardDatePrompt.fields.map((f, i) => (
              <div key={f.label} style={{ marginBottom: 10 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>{f.label}</label>
                <input
                  type="date"
                  value={f.value}
                  onChange={e => {
                    const v = e.target.value;
                    setAwardDatePrompt(prev => ({ ...prev, fields: prev.fields.map((x, j) => j === i ? { ...x, value: v } : x) }));
                  }}
                  style={{ width: '100%', padding: 8, fontSize: 14, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)' }}
                />
              </div>
            ))}
            {awardDatePrompt.other.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 10 }}>
                Also still missing (fix on the record): {awardDatePrompt.other.join(', ')}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setAwardDatePrompt(null)} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'none', color: 'var(--text)', cursor: 'pointer' }}>Cancel</button>
              <button
                disabled={awardDatePrompt.fields.some(f => !f.value) || awardDatePrompt.other.length > 0}
                onClick={async () => {
                  const { ao, fields } = awardDatePrompt;
                  const patch = {};
                  fields.forEach(f => f.keys.forEach(k => { patch[k] = f.value; }));
                  setAwardDatePrompt(null);
                  try { await updateAORecord(ao, patch); } catch (e) { console.warn('[Award] Could not save dates:', e?.message); }
                  handleGenerateAward({ ...ao, ...patch });
                }}
                style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--accent, #2563eb)', color: '#fff', cursor: 'pointer', opacity: (awardDatePrompt.fields.some(f => !f.value) || awardDatePrompt.other.length > 0) ? 0.5 : 1 }}
              >Save &amp; generate</button>
            </div>
          </div>
        </div>
      )}

      {/* Clauses modal — moved off the top tabs, on request */}
      {showClauses && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 900, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => setShowClauses(false)}
        >
          <div
            style={{ background: 'var(--bg)', borderRadius: '16px 16px 0 0', width: '100%', maxWidth: 640, maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ padding: 16, borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>§ Clauses</div>
              <button onClick={() => setShowClauses(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: 'var(--text2)' }}>✕</button>
            </div>
            <div style={{ padding: 16, overflowY: 'auto' }}>
              <ClausePanel project={project} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}






