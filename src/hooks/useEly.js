// src/hooks/useEly.js
// Pulls project, email, and chat context from app state on every Ely call.
// v2 adds persistent AI sessions, project-linked chats, session restore, and project chat history helpers.

import { combineReplyAndDraft } from '../components/projects/splitDraftMessage.js';
import { useState, useCallback, useEffect } from 'react';
import { callEly } from '../api/elyRouter';
import { useApp } from '../state/appStore';
import sb from '../supabaseClient';

// Added 2026-08-21, real, confirmed bug: 'Draft with Ely' (and any
// other surface using this hook) fully unmounts and remounts every
// time it's opened, so a brand new instance started its contacts
// fetch from scratch each time — confirmed live via server logs,
// intermittently arriving with 0 contacts (sent before the fetch
// finished) versus 20 (sent after) within the same short session.
// Module-level cache, outside React state, so it survives across
// every hook instance for the lifetime of the page load — once
// fetched successfully anywhere, every future mount uses it
// instantly instead of racing a fresh network round-trip again.
let contactsCache = null;
let contactsCachePromise = null;

// Fixed 2026-08-21, real, confirmed live: contacts still arrived
// empty (count:0 in server logs) even after the earlier fix. The
// remaining gap: send() only awaited contactsCachePromise if it had
// ALREADY been set by the fetch effect — but if send() runs before
// that effect has even fired yet (a genuine race right on a fresh
// mount, not just a slow network), there was nothing yet to await,
// and the check silently did nothing. This function is now the
// single place that starts the fetch, called both by the effect
// (normal case) and directly by send() (guarantees a fetch is
// definitely in flight — or already cached — no matter which runs
// first).
// After a contact is added from the chat, the next message must see it: drop the cache so it is fetched again.
export function resetContactsCache() {
  contactsCache = null;
  contactsCachePromise = null;
}

function ensureContactsFetchStarted() {
  // Added 2026-08-21, diagnostic: still arriving as count:0 live even
  // after a confirmed fresh reload (ruling out caching), across two
  // real attempts at fixing this. Logging every branch so the next
  // real test shows exactly which path this takes and why.
  if (contactsCache) { console.log('[useEly] contacts: already cached, count=', contactsCache.length); return contactsCachePromise; }
  if (contactsCachePromise) { console.log('[useEly] contacts: fetch already in flight, reusing it'); return contactsCachePromise; }
  if (!sb) { console.log('[useEly] contacts: sb client is falsy — cannot fetch at all'); return contactsCachePromise; }
  console.log('[useEly] contacts: starting a fresh fetch now');
  contactsCachePromise = sb.from('contacts').select('name, firm, email, phone, type').then(({ data, error }) => {
    if (error) { console.log('[useEly] contacts: query returned an error:', error.message); throw error; }
    const result = (data && data.length) ? data : [{ __fetch_error: 'query succeeded but returned 0 rows' }];
    console.log('[useEly] contacts: fetch resolved, count=', data?.length);
    contactsCache = result;
    return result;
  }).catch(err => {
    console.log('[useEly] contacts: fetch threw:', err?.message || String(err));
    contactsCachePromise = null; // allow retry on next mount rather than caching a failure forever
    throw err;
  });
  return contactsCachePromise;
}

// Added 2026-08-21, real, confirmed fix: found via the Network tab's
// Initiator column, which pointed at Inbox.jsx, not this file at
// all — the actual 'Draft with Ely' panel the user has been testing
// all day is DraftWithElyOverlay, defined directly inside Inbox.jsx
// with its own completely separate callEly function and direct
// fetch('/api/ely-smart', ...) call, never routing through this
// hook's send() at all. Every fix made here today, while all
// genuinely correct for the surfaces that DO use this hook
// (EmailComposer's DraftWithEly.jsx among them), was irrelevant to
// the actual panel being tested. Exported so Inbox.jsx can reuse
// this exact, already-robust fetch/cache logic directly, rather than
// duplicating it a third time.
export async function getContactsForRequest() {
  if (!contactsCache) {
    try { await ensureContactsFetchStarted(); } catch {}
  }
  return contactsCache || [];
}

function first(...values) {
  return values.find(v => v !== undefined && v !== null && String(v).trim() !== '') || '';
}

function normaliseAO(ao = {}, index = 0) {
  return {
    id: ao.id || ao.ao_id || null,
    num: ao.num || index + 1,
    name: first(ao.name, ao.ao_name, ao.owner_name, ao.ao_1_name),
    name2: first(ao.name2, ao.ao_name_2, ao.owner_name_2, ao.ao_2_name),
    email: first(ao.email, ao.ao_email, ao.owner_email, ao.ao_1_email),
    email2: first(ao.email2, ao.ao_email_2, ao.owner_email_2, ao.ao_2_email),
    phone: first(ao.phone, ao.ao_phone, ao.owner_phone, ao.ao_1_phone),
    phone2: first(ao.phone2, ao.ao_phone_2, ao.owner_phone_2, ao.ao_2_phone),
    premise: first(ao.premise, ao.reg_addr, ao.address, ao.ao_premise_address),
    service_address: first(ao.service_address, ao.serviceAddress, ao.ao_service_address, ao.reg_addr, ao.premise, ao.address),
    status: ao.status || '',
    agreed_surveyor: !!ao.agreed_surveyor,
    notice_served_date: first(ao.notice_served_date, ao.noticeServedDate, ao.ao_notice_served_date),
    consent_deadline: first(ao.consent_deadline, ao.consentDeadline, ao.ao_consent_deadline),
    s10_deadline: first(ao.s10_deadline, ao.s10Deadline, ao.ao_s10_deadline),
    surveyor: {
      name: first(ao.surv_name, ao.surveyorName, ao.surveyor_name),
      firm: first(ao.surv_firm, ao.surveyorFirm, ao.surveyor_firm),
      email: first(ao.surv_email, ao.surveyorEmail, ao.surveyor_email),
      phone: first(ao.surv_phone, ao.surveyorPhone, ao.surveyor_phone),
    },
    third_surveyor: {
      name: first(ao.third_surveyor_name, ao.ts_name),
      firm: first(ao.third_surveyor_firm, ao.ts_firm),
      email: first(ao.third_surveyor_email, ao.ts_email),
      phone: first(ao.third_surveyor_phone, ao.ts_phone),
    },
  };
}

function normaliseProject(project = {}) {
  const aos = Array.isArray(project.aos) ? project.aos : [];

  return {
    id: project.id || null,
    ref: first(project.ref, project.reference, project.project_ref),
    status: project.status || 'active',
    role: first(project.role, project.surveyor_role, 'BO'),
    address: first(project.address, project.bo_premise_address, project.premise),
    bo_premise_address: first(project.bo_premise_address, project.address, project.premise),
    bo_service_address: first(project.bo_service_address, project.bo_1_service_address, project.bo_address, project.bo_premise_address, project.address),
    building_owner: {
      name: first(project.bo_1_name, project.bo, project.bo_name, project.building_owner),
      name2: first(project.bo_2_name, project.bo2, project.bo_name_2),
      email: first(project.bo_1_email, project.bo_email, project.boEmail),
      email2: first(project.bo_2_email, project.bo2_email),
      phone: first(project.bo_1_phone, project.bo_phone, project.boPhone),
      phone2: first(project.bo_2_phone, project.bo2_phone),
    },
    bo_surveyor: {
      name: first(project.bos_name, project.bo_surveyor_name, project.building_owner_surveyor_name),
      firm: first(project.bos_firm, project.bo_surveyor_firm, project.building_owner_surveyor_firm),
      email: first(project.bos_email, project.bo_surveyor_email, project.building_owner_surveyor_email),
      phone: first(project.bos_phone, project.bo_surveyor_phone, project.bo_surveyor_phone),
    },
    works: first(project.works, project.works_description, project.description),
    fee: project.fee || '',
    aos: aos.map(normaliseAO),
    aoCount: aos.length,
    documents: project.documents || [],
    notices: project.notices || [],
    awards: project.awards || project.awards_list || [],
  };
}

function makeTitleFromPrompt(prompt = '') {
  const clean = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 54 ? `${clean.slice(0, 54)}...` : clean;
}

function mapDbMessagesToChatHistory(messages = []) {
  return (messages || [])
    .filter(m => m?.role === 'user' || m?.role === 'assistant' || m?.role === 'ely')
    .map(m => ({
      role: m.role === 'ely' ? 'assistant' : m.role,
      content: String(m.content || ''),
    }));
}

function mapDbMessagesToUiMessages(messages = []) {
  return (messages || [])
    .filter(m => m?.role === 'user' || m?.role === 'assistant' || m?.role === 'ely')
    .map(m => ({
      id: m.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      role: m.role === 'assistant' ? 'ely' : m.role,
      content: String(m.content || ''),
      created_at: m.created_at || null,
      // Restores draft/brief classification on reload — without this, every
      // draft's action row (Copy/Compose/Attach Quote) silently disappeared
      // whenever a session reloaded, because messageType was never persisted.
      ...(m.message_type ? { messageType: m.message_type } : {}),
      // draft field is what ChatMessage.jsx actually checks for the draft body —
      // restore it from content when messageType is 'draft' so reload behaves
      // identically to a freshly-generated draft message.
      ...(m.message_type === 'draft' ? { draft: String(m.content || '') } : {}),
    }));
}

// Exported 2026-09-02, on request, real fix: Inbox.jsx's own
// 'Draft with Nora' flow (DraftWithElyOverlay/callEly) never saved a
// single message to ai_messages at all, confirmed directly — two
// separate real conversations, including an actually sent email,
// were completely unrecoverable afterward. Exporting these two
// functions so Inbox.jsx can reuse the exact, already-working save
// logic directly, rather than duplicate or rebuild it.
export async function createAiSession({ userId, projectId, surface, mode = 'discuss', title = 'New chat', sessionType = 'chat' }) {
  if (!sb) return null;
  // Fixed 2026-09-17: previously fell back to a hardcoded identity
  // ('the owner's personal Gmail account') if userId was missing — same class of bug
  // as the SOC/OneDrive fixes. Fails closed instead.
  if (!userId) {
    console.warn('[useEly] createAiSession: no userId supplied — refusing to guess an owner');
    return null;
  }

  const { data, error } = await sb
    .from('ai_sessions')
    .insert([{
      user_id: userId,
      project_id: projectId || null,
      title,
      auto_title: title,
      // Fixed 2026-09-03, real, confirmed bug reported live: this
      // collapsed the surface to 'project_chat' whenever a project
      // was linked, regardless of where the conversation actually
      // happened — a Draft with Nora session on a project-linked
      // email became indistinguishable from a genuine Project Chat
      // session, and unfindable by its real surface. project_id
      // already tracks the project link separately; surface should
      // only ever record where the conversation actually took
      // place, so both 'find every Draft with Nora session' and
      // 'find this project's Draft with Nora sessions' work
      // correctly, with no ambiguity and no duplication needed.
      surface,
      mode,
      session_type: sessionType,
      context_scope: projectId ? 'project' : 'global',
      last_message_at: new Date().toISOString(),
      metadata: {
        created_from: surface,
        created_by_hook: 'useEly_v2',
      },
    }])
    .select('*')
    .single();

  if (error) {
    console.warn('[useEly] createAiSession failed:', error.message);
    return null;
  }

  return data || null;
}

export async function saveAiMessage({ sessionId, userId, projectId, surface, role, content, model, messageType }) {
  if (!sb || !sessionId || !content) return null;
  // Same fix as createAiSession above — fail closed rather than
  // guessing an owner.
  if (!userId) {
    console.warn('[useEly] saveAiMessage: no userId supplied — refusing to guess an owner');
    return null;
  }

  const dbRole = role === 'ely' ? 'assistant' : role;

  const { data, error } = await sb
    .from('ai_messages')
    .insert([{
      session_id: sessionId,
      role: dbRole,
      content: String(content || ''),
      user_id: userId,
      project_id: projectId || null,
      // Fixed 2026-09-03, same real bug as createAiSession above —
      // surface must always reflect where the conversation actually
      // happened, not be collapsed based on project linkage.
      surface,
      source_type: 'chat',
      ...(model ? { model } : {}),
      ...(messageType ? { message_type: messageType } : {}),
    }])
    .select('id, role, content, created_at, message_type')
    .single();

  if (error) {
    console.warn('[useEly] saveAiMessage failed:', error.message);
    return null;
  }

  await sb
    .from('ai_sessions')
    .update({
      updated_at: new Date().toISOString(),
      last_message_at: new Date().toISOString(),
    })
    .eq('id', sessionId);

  return data || null;
}

export function useEly({ surface = 'main_chat', projectId = null } = {}) {
  const { state } = useApp();

  const [sessionId, setSessionId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [projectSessions, setProjectSessions] = useState([]);
  const [globalSessions, setGlobalSessions] = useState([]);
  const [error, setError] = useState(null);
  const [chatHistory, setChatHistory] = useState([]);
  // Added 2026-08-17, on request: contacts existed as real, populated
  // data (name/firm/email/phone) but were never wired into chat/
  // drafting at all — the AI genuinely had no way to look someone up
  // by name and pull their real details. Fetched once per hook
  // instance (only 20 total, cheap) and included on every request
  // below, regardless of surface — this is exactly as useful in
  // project chat as in general chat.
  const [contacts, setContacts] = useState(() => contactsCache || []);
  useEffect(() => {
    if (contactsCache) { setContacts(contactsCache); return; } // already fetched this session — instant, no race
    if (!sb) { setContacts([{ __fetch_error: 'sb client not available' }]); return; }
    ensureContactsFetchStarted().then(setContacts).catch(err => {
      setContacts([{ __fetch_error: 'fetch threw: ' + (err?.message || String(err)) }]);
    });
  }, [state.currentUser?.id, state.currentUser?.email]);

  // Fixed 2026-09-17, real, confirmed bug — same class as the SOC and
  // OneDrive identity bugs fixed earlier: this fell back to a
  // hardcoded 'the owner's personal Gmail account' whenever state.currentUser was
  // missing, and that value then flowed, as a normal non-falsy
  // userId, into every read/write below (session queries, RPC calls,
  // createAiSession/saveAiMessage) — bypassing those functions' own
  // `userId || 'the owner's personal Gmail account'` fallback entirely, since they
  // only trigger on a falsy value and this always produced a
  // seemingly-valid one. In real usage state.currentUser is reliably
  // populated (this hook only ever renders once someone is logged
  // in), so this was always a dormant risk rather than something
  // observed firing — same shape as the others, fixed the same way:
  // fail closed instead of guessing an identity.
  const userId =
    state.currentUser?.id ||
    state.currentUser?.email ||
    null;

  const resolveCurrentProject = useCallback((explicitProjectId = null) => {
    const projects = state.projects || [];
    const currentProject = state.currentProject || state.selectedProject || null;
    const targetId = explicitProjectId || projectId || currentProject?.id || null;

    if (targetId) {
      const fromList = projects.find(p => String(p.id) === String(targetId));
      if (fromList) return fromList;
      if (String(currentProject?.id) === String(targetId)) return currentProject;
    }

    if (currentProject?.id) return currentProject;
    return null;
  }, [state.projects, state.currentProject, state.selectedProject, projectId]);

  const buildProjectsContext = useCallback(() => {
    const projects = state.projects || [];

    // Fixed 2026-08-17, on request: this used to exclude every
    // complete/archived project, so cross-practice questions (e.g.
    // 'which third surveyors do I recommend') had no access to
    // exactly the data that answers them — a genuine recommendation
    // almost always comes from a finished case, not one still open.
    // Only 37 total projects exist, so there's no real payload-size
    // reason to exclude anything.
    return projects
      .slice(0, 50)
      .map(p => {
        const np = normaliseProject(p);
        return {
          id: np.id,
          ref: np.ref,
          address: np.address,
          bo_premise_address: np.bo_premise_address || np.address,
          status: np.status,
          role: np.role,
          boName: np.building_owner.name,
          boName2: np.building_owner.name2,
          boEmail: np.building_owner.email,
          boEmail2: np.building_owner.email2,
          works: np.works,
          aoCount: np.aoCount,
          aos: np.aos.map(ao => ({
            name: ao.name,
            name2: ao.name2,
            premise: ao.premise,
            status: ao.status,
            surveyor: ao.surveyor,
            thirdSurveyor: ao.third_surveyor,
          })),
        };
      });
  }, [state.projects]);

  const buildCurrentProject = useCallback((explicitProjectId = null) => {
    const project = resolveCurrentProject(explicitProjectId);
    if (!project) return null;
    return normaliseProject(project);
  }, [resolveCurrentProject]);

  const buildRecentEmails = useCallback(() => {
    const emails = state.emails || [];

    return emails
      .slice(0, 8)
      .map(e => ({
        id: e.id || e.external_id || '',
        project_id: e.project_id || '',
        from: first(e.from_email, e.sender_email, e.from),
        from_name: first(e.from, e.sender_name),
        subject: e.subject || '',
        date: e.received_at ? new Date(e.received_at).toLocaleDateString('en-GB') : '',
        preview: first(e.body_preview, e.preview),
      }));
  }, [state.emails]);

  const refreshProjectSessions = useCallback(async (explicitProjectId = null) => {
    const targetProjectId =
      explicitProjectId ||
      projectId ||
      state.currentProject?.id ||
      state.selectedProject?.id ||
      null;

    if (!sb || !targetProjectId || !userId) {
      setProjectSessions([]);
      return [];
    }

    setSessionsLoading(true);

    try {
      const { data, error: rpcError } = await sb.rpc('get_project_ai_sessions', {
        p_project_id: String(targetProjectId),
        p_user_id: userId,
        p_limit: 50,
      });

      if (rpcError) throw rpcError;

      const sessions = Array.isArray(data) ? data : [];
      setProjectSessions(sessions);
      return sessions;
    } catch (err) {
      console.warn('[useEly] refreshProjectSessions failed:', err.message);
      setProjectSessions([]);
      return [];
    } finally {
      setSessionsLoading(false);
    }
  }, [projectId, state.currentProject?.id, state.selectedProject?.id, userId]);

  const refreshGlobalSessions = useCallback(async () => {
    if (!sb || !userId) {
      setGlobalSessions([]);
      return [];
    }

    setSessionsLoading(true);

    try {
      const { data, error: queryError } = await sb
        .from('ai_sessions')
        .select('id,title,auto_title,surface,mode,session_type,summary,is_pinned,is_archived,last_message_at,created_at,updated_at,project_id')
        .is('project_id', null)
        .eq('is_archived', false)
        .eq('user_id', userId)
        .order('is_pinned', { ascending: false })
        .order('last_message_at', { ascending: false })
        .limit(50);

      if (queryError) throw queryError;

      const sessions = data || [];
      setGlobalSessions(sessions);
      return sessions;
    } catch (err) {
      console.warn('[useEly] refreshGlobalSessions failed:', err.message);
      setGlobalSessions([]);
      return [];
    } finally {
      setSessionsLoading(false);
    }
  }, [userId]);

  const loadSession = useCallback(async (targetSessionId) => {
    if (!sb || !targetSessionId) return null;

    setLoading(true);
    setError(null);

    try {
      const { data, error: rpcError } = await sb.rpc('get_ai_session_bundle', {
        p_session_id: targetSessionId,
      });

      if (rpcError) throw rpcError;

      const messages = data?.messages || [];

      setSessionId(targetSessionId);
      setChatHistory(mapDbMessagesToChatHistory(messages));

      return {
        session: data?.session || {},
        messages: mapDbMessagesToUiMessages(messages),
        uploads: data?.uploads || [],
        projectMemory: data?.project_memory || [],
      };
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  const linkSessionToProject = useCallback(async ({
    targetSessionId = null,
    targetProjectId = null,
    title = null,
  } = {}) => {
    if (!sb) return null;

    const actualSessionId = targetSessionId || sessionId;
    const actualProjectId =
      targetProjectId ||
      projectId ||
      state.currentProject?.id ||
      state.selectedProject?.id ||
      null;

    if (!actualSessionId || !actualProjectId || !userId) {
      throw new Error('Missing chat session, project, or user to link.');
    }

    const { data, error: rpcError } = await sb.rpc('link_ai_session_to_project', {
      p_session_id: actualSessionId,
      p_project_id: String(actualProjectId),
      p_user_id: userId,
      p_title: title,
    });

    if (rpcError) throw rpcError;

    await refreshProjectSessions(actualProjectId);
    await refreshGlobalSessions();

    return data;
  }, [
    sessionId,
    projectId,
    state.currentProject?.id,
    state.selectedProject?.id,
    userId,
    refreshProjectSessions,
    refreshGlobalSessions,
  ]);

  const ensureSession = useCallback(async ({
    prompt,
    effectiveProjectId = null,
    mode = 'discuss',
    sessionType = 'chat',
  } = {}) => {
    if (sessionId) return sessionId;

    const title = makeTitleFromPrompt(prompt);
    const created = await createAiSession({
      userId,
      projectId: effectiveProjectId || null,
      surface,
      mode,
      title,
      sessionType,
    });

    if (created?.id) {
      setSessionId(created.id);
      return created.id;
    }

    return null;
  }, [sessionId, userId, surface]);

  const send = useCallback(async (prompt, extraOpts = {}) => {
    setLoading(true);
    setStatus('Saving your message');
    setError(null);

    // Fixed 2026-08-21, real, confirmed live via server logs (count:0
    // still arriving): this used to only await an ALREADY in-flight
    // fetch — if send() ran before the fetch effect had even fired
    // yet (a genuine race right on a fresh mount, not just a slow
    // network), there was nothing yet to await and this silently did
    // nothing. Now calls ensureContactsFetchStarted() directly, which
    // starts the fetch itself if nothing has, so there's always
    // something real to wait for regardless of which runs first.
    if (!contactsCache) {
      try { await ensureContactsFetchStarted(); } catch (err) { console.log('[useEly] send(): contacts wait threw:', err?.message); }
    }
    const effectiveContacts = contactsCache || contacts;
    console.log('[useEly] send(): effectiveContacts count=', effectiveContacts.length, 'contactsCache set?', !!contactsCache, 'sb defined?', !!sb);

    const effectiveProjectId =
      extraOpts.projectId ||
      projectId ||
      state.currentProject?.id ||
      state.selectedProject?.id ||
      null;

    // Do not hardcode 'discuss' as the default mode.
    // Let ely-smart's inferModeHint classify from the prompt and surface.
    // Only pass an explicit mode when it is genuinely known.
    // Do NOT force 'draft' from projectChatWorkflow — the classifier handles draft
    // detection correctly. Forcing it here overrides discussion intent on project chat.
    const modeHint = extraOpts.mode || 'discuss';

    try {
      const actualSessionId = await ensureSession({
        prompt,
        effectiveProjectId,
        mode: modeHint,
        sessionType: extraOpts.sessionType || 'chat',
      });

      const userMsg = { role: 'user', content: prompt };
      const currentHistory = [...chatHistory, userMsg];
      const currentProject = buildCurrentProject(effectiveProjectId);
      const projectsContext = buildProjectsContext();
      const recentEmails = buildRecentEmails();
      if (actualSessionId) {
        const savedUserMsg = await saveAiMessage({
          sessionId: actualSessionId,
          userId,
          projectId: effectiveProjectId,
          surface,
          role: 'user',
          content: prompt,
        });
        // Lets the chat remember which session is waiting for a reply (see usePendingReply).
        try { extraOpts.onUserSaved?.(actualSessionId); } catch { /* never affects the send */ }
        // Embed user message for semantic search (project chat only, fire and forget)
        if (effectiveProjectId && savedUserMsg?.id) {
          fetch('/api/embed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'embed_record', record_id: savedUserMsg.id, table: 'ai_messages' }),
          }).catch(() => {});
        }
      }

      setStatus('Sending to Nora');
      const result = await callEly({
        onStatus: setStatus,
        prompt,
        message: prompt,
        surface,
        sessionId: actualSessionId,
        projectId: effectiveProjectId,
        userId,
        emailContext: extraOpts.emailContext || null,
        emailId: extraOpts.emailId || null,
        threadId: extraOpts.threadId || null,
        uploadIds: extraOpts.uploadIds || [],
        documentContext: extraOpts.documentContext || null,
        awardContext: extraOpts.awardContext || null,

        context: {
          currentProject,
          projectsContext,
          contacts: effectiveContacts,
          recentEmails: surface === 'main_chat' ? recentEmails : [],
          currentView: state.currentView || null,
          activeProjectId: effectiveProjectId,
          sessionId: actualSessionId,
          mainChatWorkflow: extraOpts.mainChatWorkflow || null,
          ...(extraOpts.context || {}),
        },

        chatHistory: (() => {
          // For project chat use more history — notes pasted earlier must stay in context
          const isProjectChat = extraOpts.surface === 'project_chat' || surface === 'project_chat';
          const limit = isProjectChat ? 40 : 16;
          const history = currentHistory.slice(-limit);

          // Always include long user notes regardless of position — these are pasted project notes
          const longUserNotes = currentHistory.filter(m =>
            m.role === 'user' && m.content && m.content.length > 500 &&
            !history.includes(m)
          ).slice(-5); // up to 5 earlier long notes

          // Fixed 2026-08-08: this previously used the same flawed
          // length-based inference already found and fixed once today in
          // extractCurrentDraftState (v2-working-memory.js) — any
          // assistant message over 300 characters was treated as "a
          // draft" and, if not the single most recent one, silently
          // replaced with '[earlier draft — superseded]'. That corrupted
          // genuine long discussion replies (not drafts at all) in the
          // chat history sent to the backend, and was redundant besides:
          // context.previousDraft (sent separately, see below) is now
          // the single, confirmed source of truth for the accepted
          // Working Draft, populated only from a real backend draft
          // field — never inferred from length. No stripping needed.
          return [...longUserNotes, ...history];
        })(),
        projectsContext,
        currentProject,
        recentEmails: surface === 'main_chat' ? recentEmails : [],

        ...extraOpts,
      });

      // Surface memory save proposal if returned
      if (result.memory_save_proposal) {
        dispatch({ type: 'SET_MEMORY_SAVE_PROPOSAL', payload: result.memory_save_proposal });
      }

      // Project Chat keeps its note and its draft in one saved message (see combineReplyAndDraft), so a reloaded chat
      // still shows the draft and the model sees its own working draft in the history.
      const assistantText =
        (['project_chat', 'inbox_draft'].includes(surface) && result.draft)
          ? combineReplyAndDraft(result.reply || result.replyText, result.draft)
          : (result.reply ||
        result.replyText ||
        result.documentText ||
        result.draft ||
        '');

      if (actualSessionId && assistantText) {
        const savedAssistantMsg = await saveAiMessage({
          sessionId: actualSessionId,
          userId,
          projectId: effectiveProjectId,
          surface,
          role: 'assistant',
          content: assistantText,
          model: result.model || null,
        });
        // Embed assistant reply for semantic search (project chat only) —
        // deliberately no longer also auto-extracts into project_memory,
        // see the comment below.
        if (effectiveProjectId && savedAssistantMsg?.id) {
          fetch('/api/embed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'embed_record', record_id: savedAssistantMsg.id, table: 'ai_messages' }),
          }).catch(() => {});
          // Fixed 2026-08-08, on request: this used to fire chat-derived
          // extraction automatically on any assistant reply over 200
          // characters — a blanket, length-based trigger with no regard
          // for whether the content was actually worth remembering.
          // Explicitly turned off — the user wants extraction to happen
          // only when deliberately requested (via the existing
          // onSaveToMemory action, and the future intent-based "note
          // this for the record" detection), not automatically on every
          // substantial reply. Confirmed isolated before removing: this
          // was the only thing this block did — the /api/embed call
          // just above (semantic search indexing) is untouched.
        }
      }

      if (actualSessionId && !sessionId) {
        setSessionId(actualSessionId);
      }

      setChatHistory(prev => [
        ...prev,
        userMsg,
        { role: 'assistant', content: (['project_chat', 'inbox_draft'].includes(surface) && result.draft) ? assistantText : (result.reply || result.replyText || assistantText || '') },
      ].slice(-30));

      if (effectiveProjectId) {
        refreshProjectSessions(effectiveProjectId);
      } else {
        refreshGlobalSessions();
      }

      return {
        ...result,
        sessionId: actualSessionId || result.sessionId || null,
        reply: result.reply || result.replyText || '',
        draft: result.draft || result.documentText || null,
        draftType: result.draftType || result.action || null,
        memory_save_proposal: result.memory_save_proposal || null,
        recipient: result.recipient || null,
        selectedAO: result.selectedAO || null,
        recipientSuggestions: result.recipientSuggestions || [],
        projectId: effectiveProjectId,
        currentProject,
      };
    } catch (err) {
      setError(err.message);
      throw err;
    } finally {
      setLoading(false);
      setStatus('');
    }
  }, [
    surface,
    sessionId,
    projectId,
    state.currentUser,
    state.currentProject,
    state.selectedProject,
    state.currentView,
    chatHistory,
    userId,
    contacts,
    buildProjectsContext,
    buildCurrentProject,
    buildRecentEmails,
    ensureSession,
    refreshProjectSessions,
    refreshGlobalSessions,
  ]);

  const resetSession = useCallback(() => {
    setSessionId(null);
    setChatHistory([]);
  }, []);

  const startNewSession = useCallback(() => {
    setSessionId(null);
    setChatHistory([]);
  }, []);

  useEffect(() => {
    if (projectId || state.currentProject?.id || state.selectedProject?.id) {
      refreshProjectSessions(projectId || state.currentProject?.id || state.selectedProject?.id);
    } else {
      refreshGlobalSessions();
    }
  }, [
    projectId,
    state.currentProject?.id,
    state.selectedProject?.id,
    refreshProjectSessions,
    refreshGlobalSessions,
  ]);

  // Exposed so callers (e.g. MainChat) that split one AI reply into multiple
  // UI messages (brief / draft / after) client-side can persist each one with
  // its correct messageType — the auto-save inside send() happens before that
  // split occurs and can't know the classification yet.
  // Accepts an optional sessionId override -- the hook's own `sessionId` state
  // can lag behind the actual session ID returned by send() due to React's
  // async state updates, which intermittently caused this to silently return
  // null right after a fresh send and lose the message's draft classification.
  // Callers that just received a send() result should pass result.sessionId
  // directly rather than relying on this hook's state.
  const saveMessage = useCallback(({ role, content, messageType, model, sessionId: sessionIdOverride } = {}) => {
    const actualSessionId = sessionIdOverride || sessionId;
    if (!actualSessionId) return null;
    return saveAiMessage({
      sessionId: actualSessionId,
      userId,
      projectId: projectId || state.currentProject?.id || state.selectedProject?.id || null,
      surface,
      role,
      content,
      messageType,
      model,
    });
  }, [sessionId, userId, projectId, state.currentProject?.id, state.selectedProject?.id, surface]);

  return {
    send,
    loading,
    status,
    sessionsLoading,
    error,
    sessionId,
    resetSession,
    startNewSession,
    loadSession,
    linkSessionToProject,
    refreshProjectSessions,
    refreshGlobalSessions,
    projectSessions,
    globalSessions,
    chatHistory,
    saveMessage,
  };
}



