import { aoNoNoticeDays } from '../../utils/aoAttention';
import { getFirmIdentity } from '../../utils/firmIdentity';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useApp } from '../../state/appStore';
import sb from '../../supabaseClient';
import useDocumentGenerator from '../../hooks/useDocumentGenerator';
import { buildNoticePlaceholders } from '../../utils/buildNoticePlaceholders';
import { saveAdjoiningOwners } from '../../utils/adjoiningOwners';
import WalletCard from './WalletCard';

const cardStyle = {
  background: '#ffffff',
  border: '1px solid #e5e7eb',
  borderRadius: 18,
  boxShadow: '0 4px 14px rgba(15, 23, 42, 0.06)',
};

function StatCard({ label, value, colour, isMobile }) {
  const colours = {
    blue:   'var(--blue)',
    amber:  'var(--amber)',
    red:    'var(--red)',
    green:  'var(--green)',
    purple: 'var(--purple)',
    default:'var(--text)',
  };
  const c = colours[colour] || colours.default;
  return (
    <div style={{ ...cardStyle, padding: isMobile ? '16px' : '18px 20px', minWidth: 0 }}>
      <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: 8 }}>
        {label}
      </div>
      <div style={{ fontSize: isMobile ? 22 : 26, fontWeight: 700, color: c, letterSpacing: '-0.5px', lineHeight: 1.1 }}>
        {value}
      </div>
    </div>
  );
}

const ageDays = (dateStr) => {
  if (!dateStr) return 999;
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
};

const ageLabel = (days) => {
  if (days === 0) return 'Today';
  if (days === 1) return '1 day';
  return `${days}d`;
};

const ageColour = (days) => {
  if (days <= 0) return 'var(--green)';
  if (days <= 2) return 'var(--amber)';
  return 'var(--red)';
};

export default function Dashboard({ onNavigate, onOpenProject }) {
  const { state } = useApp();
  const { projects = [], leads = [], currentUser } = state;

  const isMobile = window.innerWidth < 768;

  const [briefing, setBriefing] = useState('');
  const [briefingLoading, setBriefingLoading] = useState(false);
  const briefingLoaded = useRef(false);

  const [invoices, setInvoices] = useState([]);
  const [freshLeads, setFreshLeads] = useState(leads);
  const [inboxEmails, setInboxEmails] = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const [actioningAOs, setActioningAOs] = useState({}); // key: `${projectId}:${aoId}` → 'loading' | 'done'
  const { generateDocument } = useDocumentGenerator();

  // Fixed 2026-08-21, on request: leads are now real project records
  // (stage='lead'), not the separate leads table — reading from
  // projects directly, matching the same architecture Leads.jsx uses.
  // Re-fetch when user changes to prevent data leak.
  useEffect(() => {
    if (!sb || !currentUser) return;
    sb.from('projects').select('*').eq('stage', 'lead').order('created_at', { ascending: false }).then(({ data }) => {
      if (data) setFreshLeads(data);
    });
  }, [currentUser]);

  // Load invoices — re-fetch when user changes to avoid data leak
  useEffect(() => {
    if (!sb || !currentUser) return;
    sb.from('invoices').select('*').then(({ data }) => {
      if (data) setInvoices(data);
    });
  }, [currentUser]);

  // Load inbox emails (inbound, not sent, not draft, last 60 days)
  // Re-creates when currentUser changes so it re-fetches for new user
  const loadInboxEmails = useCallback(async () => {
    if (!sb || !currentUser) return;
    setEmailsLoading(true);
    try {
      const since = new Date(Date.now() - 60 * 86400000).toISOString();
      const { data } = await sb
        .from('emails')
        .select('id, sender_name, sender_email, subject, received_at, is_read, is_replied, flagged, project_id, body_preview, folder')
        .not('folder', 'eq', 'sent')
        .is('junk_at', null)
        .eq('is_other', false) // 27 Nov 2026: Others-folder mail stays out of the dashboard inbox
        .or('is_sent.is.null,is_sent.eq.false')
        .or('is_draft.is.null,is_draft.eq.false')
        .gte('received_at', since)
        .order('received_at', { ascending: false })
        .limit(60);
      if (data) setInboxEmails(data);
    } catch (err) {
      console.warn('[Dashboard] inbox emails load failed:', err.message);
    } finally {
      setEmailsLoading(false);
    }
  }, [currentUser]);

  useEffect(() => { loadInboxEmails(); }, [loadInboxEmails]);

  // Helper — is a project closed (award served on all AOs, or manually closed)
  const isProjectClosed = (p) => {
    if (p.status === 'complete' || p.status === 'closed' || p.status === 'award_served') return true;
    const aos = p.aos || [];
    if (aos.length === 0) return false;
    // Closed if ALL AOs have award served
    return aos.every(ao => !!(ao.award_served_date || ao.awardServedDate || (ao.status || '') === 'complete'));
  };

  // Added 2026-09-15, on request, Option A pause design confirmed
  // directly: "while it's in pause status, I'm not getting any
  // dashboard interference from that project" — a separate flag,
  // never touches any AO's real status. Naturally expires by date
  // comparison here rather than needing a cron to clear it — once
  // paused_until has genuinely passed, this simply stops excluding
  // the project, the same query-based pattern already used for the
  // to-do list's own rollover.
  const isProjectPaused = (p) => !!(p.paused_until && new Date(p.paused_until) > new Date());

  // Helper — does an AO show as RED on the project list (i.e. needs urgent attention)
  const aoIsRed = (ao, projectCreatedAt) => {
    const st = (ao?.status || '').toLowerCase();
    const now = Date.now();
    if (aoNoNoticeDays(ao, projectCreatedAt, now) !== null) return true;
    if (ao?.award_served_date || ao?.awardServedDate || st === 'complete') return false;
    if (ao?.s104b_served_date || ao?.s104bServedDate) return false;
    const hasSurveyor = !!(ao?.surv_name || ao?.surveyorName || ao?.ao_surveyor_name || ao?.aoSurveyorName || ao?.agreed_surveyor || ao?.agreedSurveyor);
    if (st === 'dissent' && hasSurveyor) return false;
    // Fixed 2026-09-15, on request, following a walkthrough of the full
    // intended workflow: this went red the instant status was dissent
    // with no surveyor — day one, not after a real grace period. The
    // user wants this as an internal 7-day reminder to chase, not an
    // immediate alert, so it now checks dissent_received_date and only
    // flags once 7 full days have genuinely passed with no surveyor.
    if (st === 'dissent' && !hasSurveyor) {
      const dissentDate = ao?.dissent_received_date || ao?.dissentReceivedDate || '';
      if (!dissentDate) return false; // no date on record — can't calculate the 7 days, don't flag
      const daysSinceDissent = Math.floor((now - new Date(dissentDate).getTime()) / 86400000);
      return daysSinceDissent >= 7;
    }
    const cd = ao?.consent_deadline || ao?.consentDeadline || '';
    if (cd && new Date(cd).getTime() < now && !['consent','dissent'].includes(st)) return true;
    const sd = ao?.s10_deadline || ao?.s10Deadline || '';
    if (sd && new Date(sd).getTime() < now && st !== 'dissent') return true;
    return false;
  };

  // Stats
  const activeProjects = projects.filter(p => !isProjectClosed(p)).length;

  const needsAttention = projects.filter(p => !isProjectClosed(p) && !isProjectPaused(p)).reduce((sum, p) =>
    sum + (p.aos || []).filter(ao => aoIsRed(ao, p.created_at)).length, 0);

  // 2026-10-26: leads are stored as projects (stage 'lead') but have their
  // own Lead pipeline - they must not also count in the fee pipeline.
  const feePipeline = projects
    .filter(p => p.stage !== 'lead' && !isProjectClosed(p))
    .reduce((s, p) => s + Math.max(0, parseFloat(p.fee || 0) - parseFloat(p.fee_invoiced || 0)), 0);

  // Fixed 2026-08-21, on direct correction: pipeline value comes from
  // the 'Projected fee' entered on the lead form itself (project.fee),
  // matching Leads.jsx — not computed from the fee-breakdown screen.
  // Notice/SOC/award aren't cumulative per owner, they're different
  // possible outcomes, so summing them was never a correct total.
  const leadPipeline = freshLeads.reduce((s, l) => {
    if (l.project_type === 'construction' || l.project_type === 'pm') return s + (l.contract_value || 0);
    return s + (l.fee || 0);
  }, 0);

  const now = Date.now();
  const monthStart = new Date();
  monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);

  const unpaidInvoices = invoices.filter(i => i.status === 'unpaid').reduce((s, i) => s + parseFloat(i.total || 0), 0);
  const paidThisMonth  = invoices.filter(i => i.status === 'paid' && i.paid_date && new Date(i.paid_date) >= monthStart).reduce((s, i) => s + parseFloat(i.total || 0), 0);
  const overdue        = invoices.filter(i => i.status === 'unpaid' && i.due_date && new Date(i.due_date) < new Date()).reduce((s, i) => s + parseFloat(i.total || 0), 0);

  // Fixed 2026-08-21: the granular new/contacted/quoted/follow_up
  // stages belonged to the old leads table and no longer exist —
  // every project with stage='lead' is simply an active lead now.
  const activeLeads = [...freshLeads]
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
    .slice(0, 5);

  // Upcoming deadlines
  const in14 = now + 14 * 86400000;
  const upcoming = [];
  projects.forEach(p => {
    (p.aos || []).forEach(ao => {
      if (ao.consentDeadline) {
        const d = new Date(ao.consentDeadline).getTime();
        if (d >= now && d <= in14) upcoming.push({ label: `Consent deadline - ${ao.label || 'AO'} - ${p.address}`, date: d, projectId: p.id });
      }
      if (ao.s10Deadline) {
        const d = new Date(ao.s10Deadline).getTime();
        if (d >= now && d <= in14) upcoming.push({ label: `S10 deadline - ${ao.label || 'AO'} - ${p.address}`, date: d, projectId: p.id });
      }
    });
    (p.reminders || []).forEach(r => {
      const d = new Date(r.date).getTime();
      if (d >= now && d <= in14) upcoming.push({ label: `${r.text} - ${p.address}`, date: d, projectId: p.id });
    });
  });
  upcoming.sort((a, b) => a.date - b.date);

  const dayGroups = [];
  upcoming.forEach(item => {
    const d = new Date(item.date);
    const label = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();
    const last = dayGroups[dayGroups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else dayGroups.push({ label, items: [item] });
  });

  // Email attention: flagged first, then unread, sorted oldest-first within each group
  // Only show emails that genuinely need a reply — unreplied, not sent by us
  const attentionEmails = inboxEmails
    .filter(e => !e.is_replied)
    .sort((a, b) => new Date(a.received_at) - new Date(b.received_at))
    .slice(0, 5);

  const unreadCount = inboxEmails.filter(e => !e.is_read).length;
  const flaggedCount = inboxEmails.filter(e => e.flagged).length;

  // Toggle flag on email
  const toggleFlag = useCallback(async (emailId, currentFlagged, e) => {
    e.stopPropagation();
    if (!sb) return;
    setInboxEmails(prev => prev.map(em => em.id === emailId ? { ...em, flagged: !currentFlagged } : em));
    await sb.from('emails').update({ flagged: !currentFlagged }).eq('id', emailId);
  }, []);

  // Time-based greeting
  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  })();

  // Morning briefing
  const refreshBriefing = useCallback(async () => {
    setBriefingLoading(true);
    setBriefing('');

    const projSummary = projects
      .filter(p => p.status !== 'complete')
      .slice(0, 10)
      .map(p => `${p.address || p.ref} (${p.status || 'active'})`)
      .join('; ');

    const deadlineSummary = upcoming
      .slice(0, 5)
      .map(u => `${u.label} on ${new Date(u.date).toLocaleDateString('en-GB')}`)
      .join('; ');

    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    const emailSummary = `${unreadCount} unread, ${flaggedCount} flagged, ${attentionEmails.length} needing attention`;

    const firstName = getFirmIdentity().surveyorName.split(/\s+/)[0] || 'there';
    const prompt = `Briefing for ${firstName} - ${today}.

Active projects (${activeProjects}): ${projSummary || 'none'}.
Needs attention: ${needsAttention} project AOs with urgent status.
Upcoming deadlines (14 days): ${deadlineSummary || 'none'}.
Email inbox: ${emailSummary}.
Unpaid invoices: £${unpaidInvoices.toLocaleString('en-GB', { maximumFractionDigits: 0 })}.
Active leads: ${activeLeads.length}.

Give ${firstName} a concise briefing in 2-3 sentences. Start with "${greeting}, ${firstName}." UK English. No bullet points. No AI phrases. Focus on what needs attention. Be direct and practical like a trusted colleague.`;

    try {
      const { data: { session: _dashSession } } = await (sb?.auth.getSession() || Promise.resolve({ data: { session: null } }));
      const res = await fetch('/api/ely-smart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(_dashSession?.access_token ? { 'Authorization': `Bearer ${ _dashSession.access_token }` } : {}),
        },
        body: JSON.stringify({ surface: 'morning_briefing', prompt: prompt.replace('${greeting}', greeting) }),
      });
      const data = await res.json();
      const text = data.reply || data.message || '';
      setBriefing(text || 'No briefing available.');

      // Cache for today
      try {
        const todayKey = new Date().toISOString().slice(0, 10);
        sessionStorage.setItem('ely_briefing_date', todayKey);
        sessionStorage.setItem('ely_briefing_text', text);
      } catch {}
    } catch {
      setBriefing('Could not load briefing.');
    }

    setBriefingLoading(false);
  }, [projects, upcoming, activeProjects, needsAttention, unreadCount, flaggedCount, attentionEmails.length, unpaidInvoices, activeLeads.length]);

  // Generate notice directly from dashboard AO card
  const handleGenerateNotice = useCallback(async ({ project, ao, action }) => {
    const key = `${project.id}:${ao?.id || ao?.num}`;
    setActioningAOs(prev => ({ ...prev, [key]: 'loading' }));

    try {
      const today = new Date().toISOString().slice(0, 10);

      if (action === 's104b') {
        // s.10(4)(b) — no document to generate, just confirm served and date-stamp
        const updatedAOs = (project.aos || []).map(a =>
          (a.id === ao.id || a.num === ao.num)
            ? { ...a, s104b_served_date: today, s104bServedDate: today, status: 's104b' }
            : a
        );
        await saveAdjoiningOwners(project.id, updatedAOs);
        setActioningAOs(prev => ({ ...prev, [key]: 'done' }));
        return;
      }

      if (action === 's10') {
        // Section 10 notice — generate document, download, then update AO status
        const placeholders = buildNoticePlaceholders(project, ao, {
          noticeType: 's10',
          noticeSection: 'Section 10',
          noticeDate: today,
          originalNoticeDate: ao?.notice_served_date || ao?.noticeServedDate || today,
          section10NoticeDate: today,
          notifiableWorks: project?.works || '',
          works_items: project?.works ? [{ item: project.works }] : [],
          includeCover: false,
          allSections: ['s10'],
          section2Subsections: '',
        });

        const aoAddr = ao?.premise || ao?.address || ao?.ao_address || '';
        const fileName = `Section 10 Notice - ${aoAddr || ao?.name || 'AO'}.docx`;

        const result = await generateDocument({
          templateKey: 's10',
          mergeData: { ...placeholders, project_id: project.id, ao_id: ao?.id || String(ao?.num || ''), file_name: fileName, category: 'notice', section_type: 's10' },
          fileName,
          projectId: project.id,
        });

        if (!result?.success) throw new Error(result?.error || 'Generation failed');

        // Update AO status in Supabase
        const updatedAOs = (project.aos || []).map(a =>
          (a.id === ao.id || a.num === ao.num)
            ? { ...a, s10_served_date: today, s10ServedDate: today, status: 's10' }
            : a
        );
        await saveAdjoiningOwners(project.id, updatedAOs);
        setActioningAOs(prev => ({ ...prev, [key]: 'done' }));
        return;
      }

    } catch (err) {
      console.error('[handleGenerateNotice]', err);
      alert(`Could not generate notice: ${err.message}`);
      setActioningAOs(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }, [generateDocument, sb]);

  // Auto-load briefing once per session (cached per calendar day)
  useEffect(() => {
    if (briefingLoaded.current) return;
    briefingLoaded.current = true;

    try {
      const todayKey = new Date().toISOString().slice(0, 10);
      const cachedDate = sessionStorage.getItem('ely_briefing_date');
      const cachedText = sessionStorage.getItem('ely_briefing_text');
      if (cachedDate === todayKey && cachedText) {
        setBriefing(cachedText);
        return;
      }
    } catch {}

    // Small delay so project/email data loads first
    const timer = setTimeout(refreshBriefing, 1200);
    return () => clearTimeout(timer);
  }, [refreshBriefing]);

  const fmt = v => v === 0 ? '£0' : `£${v.toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;

  return (
    <div style={{ padding: isMobile ? '16px' : '24px 28px', display: 'flex', flexDirection: 'column', gap: isMobile ? 14 : 16, background: '#f1f3f6', minHeight: '100%' }}>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(6, 1fr)', gap: 14 }}>
        <StatCard label="Active projects" value={activeProjects} colour="blue" isMobile={isMobile} />
        <StatCard label="Unpaid invoices" value={fmt(unpaidInvoices)} colour="amber" isMobile={isMobile} />
        <StatCard label="Needs attention" value={needsAttention} colour="red" isMobile={isMobile} />
        <StatCard label="Fee pipeline" value={fmt(feePipeline)} colour="green" isMobile={isMobile} />
        <StatCard label="Lead pipeline" value={fmt(leadPipeline)} colour="purple" isMobile={isMobile} />
        <WalletCard cardStyle={cardStyle} isMobile={isMobile} />
      </div>


{/* Next 14 Days */}
        <div style={{ ...cardStyle, padding: isMobile ? '18px' : '16px 20px', overflowY: 'auto', maxHeight: isMobile ? 'unset' : 340 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>📅 Next 14 Days</div>
            <span onClick={() => onNavigate('calendar')} style={{ fontSize: 11.5, color: 'var(--blue)', cursor: 'pointer', fontWeight: 500 }}>CALENDAR →</span>
          </div>
          {dayGroups.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text3)', fontStyle: 'italic' }}>No upcoming deadlines.</div>
          ) : dayGroups.map(({ label, items }) => (
            <div key={label} style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text3)', letterSpacing: '0.5px', marginBottom: 5 }}>{label}</div>
              {items.map((item, i) => (
                <div key={i} onClick={() => item.projectId && onOpenProject?.(projects.find(p => p.id === item.projectId))} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: isMobile ? '12px' : '7px 10px', fontSize: isMobile ? 14 : 12.5, color: 'var(--text2)', cursor: item.projectId ? 'pointer' : 'default', border: '1px solid #edf0f4', background: '#fafafa', borderRadius: 10, marginBottom: 5 }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--blue)', flexShrink: 0 }} />
                  <span style={{ flex: 1 }}>{item.label}</span>
                  {item.projectId && <span style={{ fontSize: 10.5, color: 'var(--blue)', cursor: 'pointer', flexShrink: 0 }}>open</span>}
                </div>
              ))}
            </div>
          ))}
        </div>

            {/* Briefing + Cashflow */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '3fr 1fr', gap: 14 }}>
        <div
          onClick={() => onNavigate('briefing')}
          style={{ ...cardStyle, padding: isMobile ? '18px' : '20px', cursor: 'pointer', background: 'linear-gradient(135deg, #eff6ff 0%, #f5f3ff 100%)', border: '1px solid #dce8ff', display: 'flex', alignItems: 'center', gap: 16 }}
        >
          <div style={{ width: 44, height: 44, borderRadius: '50%', background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>
            ✨
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#1e3a8a', marginBottom: 3 }}>Open Briefing</div>
            <div style={{ fontSize: 12, color: '#3b82f6', lineHeight: 1.5 }}>
              Nora reviews all projects, deadlines and emails — and walks you through what needs doing today.
            </div>
          </div>
          <div style={{ fontSize: 20, color: '#93c5fd', flexShrink: 0 }}>›</div>
        </div>

        <div style={{ ...cardStyle, padding: isMobile ? '18px' : '16px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>💰 Cash Flow</div>
            <span onClick={() => onNavigate('accounting')} style={{ fontSize: 11, color: 'var(--blue)', cursor: 'pointer', fontWeight: 500 }}>VIEW →</span>
          </div>
          {[
            { label: 'Paid this month', val: fmt(paidThisMonth), colour: 'var(--green)' },
            { label: 'Unpaid invoices', val: fmt(unpaidInvoices), colour: 'var(--amber)' },
            { label: 'Overdue', val: fmt(overdue), colour: 'var(--red)' },
          ].map(({ label, val, colour }) => (
            <div key={label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid #edf0f4', fontSize: isMobile ? 15 : 12.5 }}>
              <span style={{ color: 'var(--text2)' }}>{label}</span>
              <span style={{ fontWeight: 600, color: colour }}>{val}</span>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0 0', fontSize: isMobile ? 16 : 13 }}>
            <span style={{ fontWeight: 600, color: 'var(--text)' }}>Remaining to invoice</span>
            <span style={{ fontWeight: 700, color: 'var(--blue)', fontSize: isMobile ? 22 : 15 }}>{fmt(feePipeline)}</span>
          </div>
        </div>
      </div>



      {/* AO Attention Cards */}
      {(() => {
        const redAOs = [];
        const amberAOs = [];
        projects.filter(p => !isProjectClosed(p) && !isProjectPaused(p)).forEach(p => {
          (p.aos || []).forEach(ao => {
            const st = (ao?.status || '').toLowerCase();
            const done = ['consent','complete','award_served','surveyor_appointed'].includes(st) || !!(ao?.award_served_date || ao?.awardServedDate);
            if (done) return;
            const now = Date.now();
            const cd = ao?.consentDeadline || ao?.consent_deadline;
            const sd = ao?.s10Deadline || ao?.s10_deadline;
            const ad = ao?.awardDeadline || ao?.award_deadline;
            const cdDays = cd ? Math.ceil((new Date(cd).getTime() - now) / 86400000) : null;
            const sdDays = sd ? Math.ceil((new Date(sd).getTime() - now) / 86400000) : null;
            const adDays = ad ? Math.ceil((new Date(ad).getTime() - now) / 86400000) : null;
            const hasSurv = !!(ao?.surv_name || ao?.surveyorName || ao?.agreed_surveyor);
            const s10Served = !!(ao?.s10_served_date || ao?.s10ServedDate);
            const s104bServed = !!(ao?.s104b_served_date || ao?.s104bServedDate);
            // Fixed 2026-09-15, on request — see aoIsRed above for the
            // full reasoning: a real 7-day grace period, not immediate.
            const dissentDate = ao?.dissent_received_date || ao?.dissentReceivedDate || '';
            const daysSinceDissent = dissentDate ? Math.floor((now - new Date(dissentDate).getTime()) / 86400000) : null;

            let level = null, reason = null, action = null;

            const noNoticeDays = aoNoNoticeDays(ao, p.created_at, now);
            if (noNoticeDays !== null) {
              level = 'red'; reason = `No notice served yet (${noNoticeDays}d since added)`; action = 'serve_notice';
            } else if (st === 'award' && adDays !== null && adDays < 0) {
              level = 'red'; reason = `Award draft overdue (${Math.abs(adDays)}d)`; action = 'extend_award';
            } else if (st === 'award' && adDays !== null && adDays >= 0 && adDays <= 2) {
              level = 'amber'; reason = `Award draft due in ${adDays}d`; action = 'serve_award';
            } else if (sdDays !== null && sdDays < 0 && !s104bServed && !hasSurv) {
              level = 'red'; reason = `Section 10 expired ${Math.abs(sdDays)}d ago`; action = 's104b';
            } else if (cdDays !== null && cdDays < 0 && st !== 'dissent' && st !== 'consent' && !s10Served && !hasSurv) {
              // Fixed 2026-10-01, on request, real confirmed case: 8
              // Biggin Avenue's AOs had progressed to status 'award'
              // (surveyor appointed, SOC done) but were still flagged
              // red here, since this check excluded only the literal
              // strings 'dissent'/'consent' - 'award' wasn't
              // recognised as already past that stage, even though a
              // surveyor being appointed (hasSurv, already used for
              // the S10-expired check just above) means the long-
              // expired consent deadline is expected, not stalled.
              level = 'red'; reason = `Consent deadline expired ${Math.abs(cdDays)}d ago`; action = 's10';
            } else if (st === 'dissent' && !hasSurv && daysSinceDissent !== null && daysSinceDissent >= 7) {
              level = 'red'; reason = `Dissent — no surveyor appointed (${daysSinceDissent}d)`; action = 'add_surveyor';
            } else if (sdDays !== null && sdDays >= 0 && sdDays <= 5) {
              level = 'amber'; reason = `Section 10 expires in ${sdDays}d`; action = 's104b';
            } else if (cdDays !== null && cdDays >= 0 && cdDays <= 3 && st !== 'dissent' && st !== 'consent') {
              level = 'amber'; reason = `Consent deadline in ${cdDays}d`; action = 's10';
            }

            if (!level) return;

            const entry = { project: p, ao, level, reason, action, cdDays, sdDays };
            if (level === 'red') redAOs.push(entry); else amberAOs.push(entry);
          });
        });

        const allAOs = [...redAOs, ...amberAOs];
        if (allAOs.length === 0) return null;

        return (
          <div style={{ ...cardStyle, padding: isMobile ? '16px' : '16px 20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px', whiteSpace: 'nowrap' }}>⚠️ Action Needed</div>
                {redAOs.length > 0 && <span style={{ fontSize: 10.5, fontWeight: 600, background: 'rgba(239,68,68,0.1)', color: 'var(--red)', padding: '2px 8px', borderRadius: 99, whiteSpace: 'nowrap', flexShrink: 0 }}>{redAOs.length} urgent</span>}
                {amberAOs.length > 0 && <span style={{ fontSize: 10.5, fontWeight: 600, background: 'rgba(245,158,11,0.1)', color: 'var(--amber)', padding: '2px 8px', borderRadius: 99, whiteSpace: 'nowrap', flexShrink: 0 }}>{amberAOs.length} soon</span>}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {allAOs.map(({ project: p, ao, level, reason, action }, idx) => {
                const aoName = ao?.name || ao?.ao_name || 'Adjoining Owner';
                const aoAddr = ao?.premise || ao?.address || ao?.ao_address || '';
                const projAddr = p.bo_premise_address || p.address || p.ref || '';
                const borderCol = level === 'red' ? '#fca5a5' : '#fde68a';
                const bgCol = level === 'red' ? '#fff5f5' : '#fffbeb';
                const dotCol = level === 'red' ? '#ef4444' : '#f59e0b';
                const badgeCol = level === 'red' ? { bg: 'rgba(239,68,68,0.1)', text: 'var(--red)' } : { bg: 'rgba(245,158,11,0.1)', text: 'var(--amber)' };
                return (
                  <div key={idx} style={{ border: `1px solid ${borderCol}`, borderRadius: 12, overflow: 'hidden', background: '#fff', opacity: actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'done' ? 0.5 : 1, transition: 'opacity 0.4s' }}>
                    {/* Strip */}
                    <div style={{ background: bgCol, padding: '8px 13px', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div style={{ width: 8, height: 8, borderRadius: '50%', background: actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'done' ? '#10b981' : dotCol, flexShrink: 0 }} />
                      <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px', color: actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'done' ? '#10b981' : dotCol }}>
                        {actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'done' ? 'Done ✓' : level === 'red' ? 'Action required' : 'Deadline approaching'}
                      </span>
                      <span style={{ marginLeft: 'auto', fontSize: 10.5, fontWeight: 600, background: badgeCol.bg, color: badgeCol.text, padding: '2px 7px', borderRadius: 99 }}>{reason}</span>
                    </div>
                    {/* Body */}
                    <div style={{ padding: '10px 13px', display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text)', marginBottom: 2 }}>{aoName}</div>
                        <div style={{ fontSize: 11, color: 'var(--text3)' }}>{aoAddr || projAddr}</div>
                        <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 1 }}>{p.ref || ''}</div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        {actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'done' ? (
                          <span style={{ fontSize: 11.5, fontWeight: 600, padding: '6px 12px', borderRadius: 8, background: 'rgba(16,185,129,0.1)', color: '#10b981' }}>✓ Done</span>
                        ) : (
                          <>
                            {action !== 'serve_notice' && <button
                              disabled={actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'loading'}
                              onClick={() => handleGenerateNotice({ project: p, ao, action })}
                              style={{ fontSize: 11.5, fontWeight: 600, padding: '6px 12px', borderRadius: 8, border: 'none', cursor: 'pointer', background: level === 'red' ? '#ef4444' : '#f59e0b', color: '#fff', whiteSpace: 'nowrap', opacity: actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'loading' ? 0.6 : 1 }}
                            >
                              {actioningAOs[`${p.id}:${ao?.id || ao?.num}`] === 'loading' ? '…' : action === 's104b' ? '⚡ Confirm s.10(4)(b)' : action === 's10' ? '📋 Generate Section 10' : '👤 Add Surveyor'}
                            </button>}
                            <button
                              onClick={() => onOpenProject?.(p)}
                              style={{ fontSize: 11.5, fontWeight: 500, padding: '6px 10px', borderRadius: 8, border: '1px solid #e8eaed', cursor: 'pointer', background: '#fff', color: 'var(--text3)' }}
                            >
                              Open →
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}


      {/* Emails needing attention */}
      <div style={{ ...cardStyle, padding: isMobile ? '18px' : '16px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
              📧 Needs Reply
            </div>
            {attentionEmails.length > 0 && (
              <span style={{ fontSize: 10.5, fontWeight: 600, background: 'rgba(239,68,68,0.1)', color: 'var(--red)', padding: '2px 7px', borderRadius: 99 }}>
                {attentionEmails.length} unreplied
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <button onClick={loadInboxEmails} disabled={emailsLoading} style={{ background: 'none', border: 'none', color: 'var(--blue)', fontSize: 12, cursor: 'pointer', fontWeight: 500, padding: 0 }}>
              {emailsLoading ? '…' : '↻'}
            </button>
            <span onClick={() => onNavigate('inbox')} style={{ fontSize: 11.5, color: 'var(--blue)', cursor: 'pointer', fontWeight: 500 }}>ALL →</span>
          </div>
        </div>

        {emailsLoading ? (
          <div style={{ fontSize: 12.5, color: 'var(--text3)', fontStyle: 'italic' }}>Loading emails…</div>
        ) : attentionEmails.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--text3)', fontStyle: 'italic' }}>No emails needing attention.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {attentionEmails.map(email => {
              const days = ageDays(email.received_at);
              const isFlagged = email.flagged;
              return (
                <div
                  key={email.id}
                  onClick={() => onNavigate('inbox')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: isMobile ? '12px' : '8px 10px',
                    borderRadius: 10,
                    border: `1px solid ${isFlagged ? 'rgba(245,158,11,0.3)' : '#edf0f4'}`,
                    background: isFlagged ? 'rgba(245,158,11,0.04)' : email.is_read ? '#fafafa' : '#f0f4ff',
                    cursor: 'pointer',
                  }}
                >
                  {/* Flag button */}
                  <button
                    onClick={(e) => toggleFlag(email.id, isFlagged, e)}
                    title={isFlagged ? 'Remove flag' : 'Flag this email'}
                    style={{
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 14,
                      padding: 0,
                      flexShrink: 0,
                      opacity: isFlagged ? 1 : 0.3,
                      color: isFlagged ? 'var(--amber)' : 'var(--text3)',
                    }}
                  >
                    🚩
                  </button>

                  {/* Unread dot */}
                  {!email.is_read && (
                    <div style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--blue)', flexShrink: 0 }} />
                  )}

                  {/* Content */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ fontSize: isMobile ? 13.5 : 12.5, fontWeight: email.is_read ? 400 : 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 }}>
                        {email.sender_name || email.sender_email || 'Unknown'}
                      </span>
                      <span style={{ fontSize: isMobile ? 13 : 12, color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                        {email.subject || '(no subject)'}
                      </span>
                    </div>
                    {email.body_preview && (
                      <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {email.body_preview.slice(0, 120)}
                      </div>
                    )}
                  </div>

                  {/* Age */}
                  <span style={{ fontSize: 11, fontWeight: 600, color: ageColour(days), background: `${ageColour(days)}22`, padding: '2px 7px', borderRadius: 99, flexShrink: 0 }}>
                    {ageLabel(days)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>


        {/* Leads */}
        <div style={{ ...cardStyle, padding: isMobile ? '18px' : '16px 20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>🎯 Leads</div>
            <span onClick={() => onNavigate('leads')} style={{ fontSize: 11.5, color: 'var(--blue)', cursor: 'pointer', fontWeight: 500 }}>ALL →</span>
          </div>
          {activeLeads.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text3)', fontStyle: 'italic' }}>No active leads.</div>
          ) : activeLeads.map(lead => {
            const days = lead.created_at ? Math.floor((Date.now() - new Date(lead.created_at).getTime()) / 86400000) : 0;
            return (
              <div key={lead.id} onClick={() => onNavigate('leads')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: isMobile ? '12px' : '9px 10px', borderRadius: 12, marginBottom: 6, border: '1px solid #e7eaf0', cursor: 'pointer', background: '#fafafa' }}>
                <div>
                  <div style={{ fontSize: isMobile ? 14 : 13, fontWeight: 500, color: 'var(--text)' }}>{lead.bo_1_name || lead.bo || 'Unnamed lead'}</div>
                  {lead.bo_premise_address && (
                    <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 1 }}>{lead.bo_premise_address}</div>
                  )}
                </div>
                <span style={{ fontSize: 11, fontWeight: 600, color: ageColour(days), background: `${ageColour(days)}22`, padding: '2px 7px', borderRadius: 99 }}>
                  {days}d
                </span>
              </div>
            );
          })}
        </div>


    </div>
  );
}
