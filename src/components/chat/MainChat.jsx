import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import NoraTyping from '../shared/NoraTyping';
import { pickableProjects } from '../../utils/finishedProjects';
import { sortProjectsByAddress } from '../../utils/projectSort';
import { useEly } from '../../hooks/useEly';
import { useApp } from '../../state/appStore';
import ChatMessage, { normaliseDraftText } from './ChatMessage';
import ChatInputBar from '../shared/ChatInputBar';
import NewProjectCard from './NewProjectCard';
import NewContactCard from './NewContactCard';
import SaveToProjectBar, { looksLikeLetter } from './SaveToProjectBar';
import { uid } from '../../utils/formatters';
import sb from '../../supabaseClient';

const ACTIVE_SESSION_KEY = 'ely_main_chat_active_session_id';
const ACTIVE_PROJECT_KEY = 'ely_main_chat_selected_project_id';
const ACTIVE_EMAIL_KEY = 'ely_main_chat_selected_email_id';

function first(...values) {
  return values.find(v => v !== undefined && v !== null && String(v).trim() !== '') || '';
}

function getEmailId(email = {}) {
  return first(email.id, email.email_id, email.message_id, email.external_id, email.outlook_id, email.internet_message_id);
}

function getThreadId(email = {}) {
  return first(email.thread_id, email.conversation_id, email.conversationId, email.graph_conversation_id, email.internet_thread_id);
}

function getEmailDateValue(email = {}) {
  const value = first(email.received_at, email.sent_at, email.date, email.created_at, email.updated_at);
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

function getEmailDateLabel(email = {}) {
  const value = first(email.received_at, email.sent_at, email.date, email.created_at, email.updated_at);
  if (!value) return '';
  try {
    return new Date(value).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getEmailFromLabel(email = {}) {
  return first(email.from_name, email.sender_name, email.from, email.from_email, email.sender_email, email.email_from);
}

function getEmailSubject(email = {}) {
  return first(email.subject, email.title, '(no subject)');
}

function getEmailPreview(email = {}) {
  return first(email.body_preview, email.preview, email.snippet, email.body_text, email.text_body, email.body);
}

function buildEmailContext(email = null) {
  if (!email) return null;

  return {
    id: getEmailId(email),
    emailId: getEmailId(email),
    threadId: getThreadId(email),
    conversationId: getThreadId(email),
    projectId: first(email.project_id, email.projectId),
    subject: getEmailSubject(email),
    from: first(email.from_email, email.sender_email, email.email_from, email.from),
    fromName: first(email.from_name, email.sender_name, email.from),
    to: email.to || email.to_email || email.recipients || [],
    cc: email.cc || email.cc_email || email.cc_recipients || [],
    date: first(email.received_at, email.sent_at, email.date, email.created_at),
    preview: getEmailPreview(email),
    body: first(email.body_text, email.text_body, email.body, email.html_body, email.body_html, email.content),
    hasAttachment: !!(email.has_attachment || email.hasAttachments || email.attachments?.length),
    attachments: email.attachments || email.email_attachments || [],
    raw: email,
  };
}

function isDraftRequest(text = '', hasPreviousDraft = false) {
  const s = text.toLowerCase();

  const draftWords = ['draft', 'write', 'email', 'letter', 'compose', 'covering', 'respond', 'reply', 'wording', 'whatsapp', 'text message'];
  const editWords = ['change', 'amend', 'revise', 'rewrite', 'update', 'make it', 'add', 'remove', 'replace', 'shorter', 'firmer', 'softer', 'more formal', 'less formal'];
  const recipientChangeWords = ['address it to', 'address this to', "let's address it to", "let's address this to", 'change the recipient to', 'rewrite it for', 'send it to', 'send this to', 'send the letter to', 'send the email to'];

  if (draftWords.some(word => s.includes(word))) return true;
  if (hasPreviousDraft && editWords.some(word => s.includes(word))) return true;
  if (hasPreviousDraft && recipientChangeWords.some(phrase => s.includes(phrase))) return true;

  return false;
}

function findDraftStart(text = '') {
  const markers = [
    /\bSubject\s*:/i,
    /\bDear\s+[A-Z0-9]/i,
    /\bDear\s+(Sir|Madam|Sirs)/i,
    /\bHi\s+[A-Z0-9]/i,
    /\bHi\s*,/i,
    /\bHello\s+[A-Z0-9]/i,
    /\bHello\s*,/i,
    /\bGood\s+(morning|afternoon|evening)\s*,?\s*[A-Z]?/i,
    /\bTo\s+whom\s+it\s+may\s+concern/i,
  ];

  const positions = markers
    .map(rx => {
      const match = text.match(rx);
      return match ? match.index : -1;
    })
    .filter(index => index >= 0);

  if (!positions.length) return -1;
  return Math.min(...positions);
}

function cleanBrief(raw = '') {
  let text = String(raw || '').trim();

  text = text
    .replace(/^Thanks for the direction\.?\s*/i, '')
    .replace(/^Sure,?\s*/i, '')
    .replace(/Here(?:'s| is)\s+the\s+draft(?:\s+for\s+.+?)?:?\s*$/i, '')
    .replace(/Here(?:'s| is)\s+my\s+draft(?:\s+for\s+.+?)?:?\s*$/i, '')
    .replace(/^\s*-{3,}\s*/g, '')
    .replace(/\s*-{3,}\s*$/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (/^(thanks|thank you)$/i.test(text)) return '';
  if (/^thanks for the direction/i.test(text)) return '';
  if (/^here(?:'s| is) the draft/i.test(text)) return '';

  return text
    .replace(/FACTUAL POSITION\s*:/gi, '\n• Factual position: ')
    .replace(/LEGAL POSITION\s*:/gi, '\n• Legal position: ')
    .replace(/STRATEGIC OBJECTIVE\s*:/gi, '\n• Strategic objective: ')
    .replace(/UNDERSTANDING\s*:/gi, '\n• Understanding: ')
    .replace(/NEXT STEP\s*:/gi, '\n• Next step: ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitAssistantResponse(raw = '') {
  const text = String(raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();

  if (!text) return { brief: '', draft: '', after: '' };

  const draftStart = findDraftStart(text);

  if (draftStart === -1) {
    return { brief: cleanBrief(text), draft: '', after: '' };
  }

  const before = text.slice(0, draftStart).trim();
  let draftAndAfter = text.slice(draftStart).trim();
  let after = '';

  const afterPatterns = [
    /\n-{3,}\s*\n\s*(I included[\s\S]*)$/i,
    /\n-{3,}\s*\n\s*(I've included[\s\S]*)$/i,
    /\n-{3,}\s*\n\s*(This draft[\s\S]*)$/i,
    /\n-{3,}\s*\n\s*(Let me know[\s\S]*)$/i,
    /\n\s*(I included the[\s\S]*)$/i,
    /\n\s*(I've included the[\s\S]*)$/i,
    /\n\s*(Let me know if this tone[\s\S]*)$/i,
    /\n\s*(Let me know if this suits[\s\S]*)$/i,
  ];

  for (const rx of afterPatterns) {
    const match = draftAndAfter.match(rx);
    if (match?.[1]) {
      after = cleanBrief(match[1]);
      draftAndAfter = draftAndAfter.replace(rx, '').trim();
      break;
    }
  }

  return {
    brief: cleanBrief(before),
    draft: normaliseDraftText(draftAndAfter),
    after,
  };
}

function sessionTitle(session = {}) {
  return session.title || session.auto_title || session.summary || 'Untitled chat';
}

function sessionDate(session = {}) {
  const value = session.last_message_at || session.updated_at || session.created_at;
  if (!value) return '';
  try {
    return new Date(value).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function sessionTimeValue(session = {}) {
  const value = session.last_message_at || session.updated_at || session.created_at;
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

function sortSessionsNewestFirst(sessions = []) {
  return [...(sessions || [])].sort((a, b) => sessionTimeValue(b) - sessionTimeValue(a));
}


function isMobileVoiceBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

function projectLabel(project = {}) {
  return first(
    project.appointment_address,
    project.address,
    project.bo_premise_address,
    project.premise,
    project.works_address
  ) || project.id || 'Unnamed project';
}

function cleanVoiceWord(value = '') {
  return String(value || '')
    .toLowerCase()
    .replace(/[.,!?;:()[\]{}"“”‘’]/g, '')
    .trim();
}

function cleanVoiceTranscript(value = '') {
  let words = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  words = words.filter((word, index) => {
    if (index === 0) return true;
    return cleanVoiceWord(word) !== cleanVoiceWord(words[index - 1]);
  });

  let changed = true;

  while (changed) {
    changed = false;

    for (let size = Math.min(10, Math.floor(words.length / 2)); size >= 2; size -= 1) {
      const output = [];

      for (let i = 0; i < words.length; i += 1) {
        const previous = output.slice(-size).map(cleanVoiceWord).join(' ');
        const current = words.slice(i, i + size).map(cleanVoiceWord).join(' ');

        if (previous && current && previous === current) {
          i += size - 1;
          changed = true;
          continue;
        }

        output.push(words[i]);
      }

      words = output;
    }
  }

  return words.join(' ').trim();
}

function mergeVoiceWithBase(base = '', transcript = '') {
  const cleanBase = cleanVoiceTranscript(base);
  const cleanTranscript = cleanVoiceTranscript(transcript);

  if (!cleanBase) return cleanTranscript;
  if (!cleanTranscript) return cleanBase;

  const baseLower = cleanBase.toLowerCase();
  const transcriptLower = cleanTranscript.toLowerCase();

  if (transcriptLower.startsWith(baseLower)) return cleanTranscript;
  if (baseLower.endsWith(transcriptLower)) return cleanBase;

  return cleanVoiceTranscript(`${cleanBase} ${cleanTranscript}`);
}

function emailLabel(email = {}) {
  const from = getEmailFromLabel(email);
  const subject = getEmailSubject(email);
  const date = getEmailDateLabel(email);

  return [from, subject, date].filter(Boolean).join(' | ');
}

export default function MainChat({ onOpenComposer, onClose }) {
  const { state } = useApp();

  const [messages, setMessages] = useState([]);
  const [memorySaveProposal, setMemorySaveProposal] = useState(null);
  const [memorySaved, setMemorySaved] = useState(null);
  const [input, setInput] = useState('');
  const [pendingBooking, setPendingBooking] = useState(null);
  const [pendingCaseReview, setPendingCaseReview] = useState(null); // { project_id }
  const [activeChatId, setActiveChatId] = useState(null);
  const [selectedProjectId, setSelectedProjectId] = useState(() => {
    try {
      return localStorage.getItem(ACTIVE_PROJECT_KEY) || '';
    } catch {
      return '';
    }
  });
  const [selectedEmailId, setSelectedEmailId] = useState(() => {
    try {
      return localStorage.getItem(ACTIVE_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [lastDraft, setLastDraft] = useState('');
  // Fixed 2026-08-17: restoreAttempted was only used by the removed
  // session-restoration effect above — no longer needed.
  const [linkingProject, setLinkingProject] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [feeQuotePreview, setFeeQuotePreview] = useState(null); // { data, recipient, subject, body }
  const [leadPrompt, setLeadPrompt] = useState(null); // { client_name, property_address, works }
  const fileInputRef = useRef(null);
  const [localEmails, setLocalEmails] = useState([]);
  const [emailsLoading, setEmailsLoading] = useState(false);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  const {
    send,
    loading,
    sessionsLoading,
    sessionId,
    resetSession,
    startNewSession,
    loadSession,
    linkSessionToProject,
    refreshProjectSessions,
    refreshGlobalSessions,
    projectSessions,
    globalSessions,
    saveMessage,
    status,
  } = useEly({
    surface: 'main_chat',
    projectId: selectedProjectId || null,
  });

  const loadMainChatEmails = useCallback(async () => {
    if (!sb) return [];

    setEmailsLoading(true);

    try {
      const { data, error } = await sb
        .from('emails')
        .select('*')
        .or('is_draft.is.null,is_draft.eq.false')
        .order('received_at', { ascending: false, nullsFirst: false })
        .limit(500);

      if (error) throw error;

      const rows = Array.isArray(data) ? data : [];
      setLocalEmails(rows);
      return rows;
    } catch (err) {
      console.warn('[MainChat] loadMainChatEmails failed:', err?.message || err);
      setLocalEmails([]);
      return [];
    } finally {
      setEmailsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMainChatEmails();
  }, [loadMainChatEmails]);

  const allEmails = useMemo(() => {
    const direct = Array.isArray(state.emails) ? state.emails : [];
    const inbox = Array.isArray(state.inboxEmails) ? state.inboxEmails : [];
    const sent = Array.isArray(state.sentEmails) ? state.sentEmails : [];
    const projectEmails = Array.isArray(state.projectEmails) ? state.projectEmails : [];
    const fetched = Array.isArray(localEmails) ? localEmails : [];

    const byId = new Map();

    [...fetched, ...direct, ...inbox, ...projectEmails].forEach(email => { // sent emails excluded from dropdown
      const id = getEmailId(email);
      if (!id) return;
      byId.set(String(id), email);
    });

    return Array.from(byId.values()).sort((a, b) => getEmailDateValue(b) - getEmailDateValue(a));
  }, [localEmails, state.emails, state.inboxEmails, state.sentEmails, state.projectEmails]);

  const filteredEmails = useMemo(() => {
    if (!selectedProjectId) return allEmails.slice(0, 100);

    const projectMatches = allEmails.filter(email => {
      const emailProjectId = first(email.project_id, email.projectId);
      return String(emailProjectId) === String(selectedProjectId);
    });

    return (projectMatches.length ? projectMatches : allEmails).slice(0, 100);
  }, [allEmails, selectedProjectId]);

  const selectedEmail = useMemo(() => {
    if (!selectedEmailId) return null;
    return allEmails.find(email => String(getEmailId(email)) === String(selectedEmailId)) || null;
  }, [allEmails, selectedEmailId]);

  const selectedEmailContext = useMemo(() => buildEmailContext(selectedEmail), [selectedEmail]);

  const sortedSessions = useMemo(() => {
    const source = selectedProjectId ? projectSessions : globalSessions;
    return sortSessionsNewestFirst(source);
  }, [selectedProjectId, projectSessions, globalSessions]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  useEffect(() => {
    try {
      if (selectedProjectId) {
        localStorage.setItem(ACTIVE_PROJECT_KEY, selectedProjectId);
      } else {
        localStorage.removeItem(ACTIVE_PROJECT_KEY);
      }
    } catch {}
  }, [selectedProjectId]);

  useEffect(() => {
    try {
      if (selectedEmailId) {
        localStorage.setItem(ACTIVE_EMAIL_KEY, selectedEmailId);
      } else {
        localStorage.removeItem(ACTIVE_EMAIL_KEY);
      }
    } catch {}
  }, [selectedEmailId]);

  useEffect(() => {
    try {
      if (sessionId) {
        localStorage.setItem(ACTIVE_SESSION_KEY, sessionId);
        setActiveChatId(sessionId);
      }
    } catch {}
  }, [sessionId]);

  useEffect(() => {
    if (selectedProjectId) {
      refreshProjectSessions(selectedProjectId);
    } else {
      refreshGlobalSessions();
    }
  }, [selectedProjectId, refreshProjectSessions, refreshGlobalSessions]);

  useEffect(() => {
    if (!selectedEmailId) return;
    const stillExists = allEmails.some(email => String(getEmailId(email)) === String(selectedEmailId));
    if (!stillExists) setSelectedEmailId('');
  }, [allEmails, selectedEmailId]);

  // Fixed 2026-08-17, on request: this used to restore whichever chat
  // was last active, so opening Ask Nora always continued the
  // previous conversation instead of starting fresh. That was
  // deliberate, working-as-designed behavior — not a bug — the user
  // now wants a genuinely new chat every time instead. Restoration
  // logic removed entirely; messages/activeChatId simply stay at
  // their default new-chat state on every mount. Manually switching to
  // a past chat from the history list elsewhere is untouched — this
  // only removes the automatic restore-on-open.

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;

    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    el.style.overflowY = el.scrollHeight > 140 ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    resizeTextarea();
  }, [input, resizeTextarea]);


  const closeToDashboard = useCallback(() => {
    if (typeof onClose === 'function') {
      onClose();
      return;
    }

    window.location.assign('/');
  }, [onClose]);

  const startNewChat = useCallback(() => {
    setVoiceStopSignal(v => v + 1);
    setMessages([]);
    setInput('');
    setAttachments([]);
    setUploadError('');
    setLastDraft('');
    setActiveChatId(null);
    resetSession();
    startNewSession?.();

    try {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
    } catch {}
  }, [resetSession, startNewSession]);

  const loadChat = useCallback(async (chat) => {
    if (!chat?.id) return;

    setVoiceStopSignal(v => v + 1);

    try {
      const bundle = await loadSession(chat.id);
      setMessages(bundle?.messages || []);
      setActiveChatId(chat.id);
      setLastDraft('');
      setSidebarOpen(false);

      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, chat.id);
      } catch {}
    } catch (err) {
      setMessages(prev => [...prev, {
        id: uid(),
        role: 'ely',
        content: `Sorry, I couldn't load that chat. ${err.message}`,
      }]);
    }
  }, [loadSession]);

  const handleProjectChange = useCallback(async (event) => {
    const nextProjectId = event.target.value || '';

    setSelectedProjectId(nextProjectId);
    setRestoreAttempted(false);

    if (!nextProjectId) {
      await refreshGlobalSessions();
      return;
    }

    await refreshProjectSessions(nextProjectId);

    if (!sessionId || !messages.length) return;

    setLinkingProject(true);

    try {
      const currentProject = (state.projects || []).find(p => String(p.id) === String(nextProjectId));
      await linkSessionToProject({
        targetSessionId: sessionId,
        targetProjectId: nextProjectId,
        title: currentProject?.ref
          ? `${currentProject.ref} - ${messages[0]?.content?.slice(0, 42) || 'Project chat'}`
          : null,
      });

      await refreshProjectSessions(nextProjectId);
    } catch (err) {
      setMessages(prev => [...prev, {
        id: uid(),
        role: 'ely',
        content: `I could not link this chat to the selected project. ${err.message}`,
      }]);
    } finally {
      setLinkingProject(false);
    }
  }, [
    sessionId,
    messages,
    state.projects,
    linkSessionToProject,
    refreshProjectSessions,
    refreshGlobalSessions,
  ]);

  const handleEmailChange = useCallback((event) => {
    const nextEmailId = event.target.value || '';
    setSelectedEmailId(nextEmailId);
  }, []);

  const handleOpenInComposer = useCallback((draftOrOptions) => {
    if (typeof draftOrOptions === 'string') {
      onOpenComposer?.({
        mode: selectedEmailContext ? 'reply' : 'compose',
        body: draftOrOptions,
        emailContext: selectedEmailContext,
        emailId: selectedEmailContext?.emailId || null,
        threadId: selectedEmailContext?.threadId || null,
      });
      return;
    }

    onOpenComposer?.({
      mode: selectedEmailContext ? 'reply' : 'compose',
      emailContext: selectedEmailContext,
      emailId: selectedEmailContext?.emailId || null,
      threadId: selectedEmailContext?.threadId || null,
      ...(draftOrOptions || {}),
    });
  }, [onOpenComposer, selectedEmailContext]);

  const appendAssistantMessagesFromResult = useCallback((result, wantsDraft) => {
    console.log('[MainChat] appendAssistantMessagesFromResult memory_save_proposal:', result.memory_save_proposal);
    // A new-project proposal only ever comes back from a non-draft reply, but the words "email" / "write" in
    // "set this email up as a new project" make the page think a draft was asked for, and the draft branch below
    // never attaches the project card (18 Dec 2026: Nora said "press Confirm" and there was no card). If the
    // server returned a proposal, show it through the plain branch, which attaches the card.
    if (!wantsDraft || (result.pending_project && !result.draft)) {
      if (result.draft) {
        setMessages(prev => [...prev, {
          id: uid(),
          role: 'ely',
          content: result.draft,
          draft: result.draft,
          draftType: result.draftType || (selectedEmailContext ? 'reply' : 'email'),
          messageType: 'draft',
          suggestedActions: [],
          recipient: result.recipient,
          selectedAO: result.selectedAO,
          projectId: result.projectId || result.project_id || result.currentProject?.id || state.currentProject?.id || '',
          emailContext: selectedEmailContext,
        }]);
        setLastDraft(result.draft);
        return;
      }
      setMessages(prev => [...prev, {
        id: uid(),
        role: 'ely',
        content: result.reply || 'Done.',
        suggestedActions: result.suggestedActions,
        memorySaveProposal: result.memory_save_proposal || null,
        // Set when the reply proposes a new project from a linked email — shown
        // as a confirm card; nothing is created until the user presses Create.
        newProjectProposal: result.pending_project || null,
        // A contact proposed from an email: a confirm card; nothing is saved until the user presses Add to contacts.
        newContactProposal: result.pending_contact || null,
        // The email open in the chat when the project was proposed, so the new project can take it.
        newProjectEmail: result.pending_project
          ? (selectedEmailContext?.raw || (selectedEmailContext?.emailId ? { id: selectedEmailContext.emailId, thread_id: selectedEmailContext.threadId || null } : null))
          : null,
      }]);
      return;
    }

    // Fixed 2026-08-22, real, confirmed bug — traced to an exact,
    // reproducible moment: asked to open the draft with a specific
    // sentence before the greeting, the response arrived split across
    // three separate messages instead of one, because this
    // unconditionally re-split result.draft with a fragile heuristic
    // (findDraftStart, looking for 'Hi'/'Dear' as the draft's start)
    // even when the backend had already reliably separated draft from
    // commentary using explicit <<<DRAFT>>> markers. Any legitimate
    // sentence the user wanted before the greeting — like this
    // confidentiality opener — got wrongly chopped off as separate
    // 'brief' commentary. The !wantsDraft branch above already got
    // this right (uses result.draft directly, no re-split); this
    // branch didn't. Now matches it: use result.draft as-is when the
    // backend already provided it, and only fall back to the
    // heuristic split when it didn't (older/mixed response shapes).
    let brief, draft, after;
    if (result.draft) {
      brief = result.reply || '';
      draft = result.draft;
      after = '';
    } else {
      const raw = result.documentText || result.reply || result.replyText || '';
      ({ brief, draft, after } = splitAssistantResponse(raw));
    }
    const newMessages = [];

    if (brief) {
      newMessages.push({
        id: uid(),
        role: 'ely',
        content: brief,
        messageType: 'brief',
        suggestedActions: [],
        recipient: result.recipient,
        selectedAO: result.selectedAO,
        projectId: result.projectId || result.project_id || result.currentProject?.id || state.currentProject?.id || '',
        emailContext: selectedEmailContext,
      });
    }

    if (draft) {
      newMessages.push({
        id: uid(),
        role: 'ely',
        content: draft,
        draft,
        draftType: result.draftType || (selectedEmailContext ? 'reply' : 'email'),
        messageType: 'draft',
        suggestedActions: [],
        recipient: result.recipient,
        selectedAO: result.selectedAO,
        projectId: result.projectId || result.project_id || result.currentProject?.id || state.currentProject?.id || '',
        emailContext: selectedEmailContext,
      });
      setLastDraft(draft);
    }

    if (after) {
      newMessages.push({
        id: uid(),
        role: 'ely',
        content: after,
        messageType: 'brief',
        suggestedActions: [],
      });
    }

    if (!newMessages.length && result.draft) {
      newMessages.push({
        id: uid(),
        role: 'ely',
        content: result.draft,
        draft: result.draft,
        draftType: result.draftType || (selectedEmailContext ? 'reply' : 'email'),
        messageType: 'draft',
        suggestedActions: [],
        recipient: result.recipient,
        selectedAO: result.selectedAO,
        projectId: result.projectId || result.project_id || result.currentProject?.id || state.currentProject?.id || '',
        emailContext: selectedEmailContext,
      });
      setLastDraft(result.draft);
    }

    if (!newMessages.length) {
      newMessages.push({
        id: uid(),
        role: 'ely',
        content: result.reply || 'Done.',
        suggestedActions: result.suggestedActions,
      });
    }

    // Persist each split message (brief/draft/after) with its real messageType —
    // the hook's internal auto-save happens before this client-side split occurs
    // and has no way to know which part is the draft, so without this explicit
    // save the classification (and the action row it drives) is lost on reload.
    newMessages.forEach(m => {
      if (m.role === 'ely' && m.content) {
        // saveMessage can return null synchronously (e.g. no sessionId yet) —
        // `?.` on .catch only guards against saveMessage itself being undefined,
        // NOT against the call resolving to null, so `null.catch` still threw
        // "Cannot read properties of null (reading 'catch')" and broke the chat.
        // Passing the OUTER send() result's sessionId explicitly (not the
        // hook's possibly-stale React state) fixes the intermittent silent
        // failure where message_type never reached the database.
        // BUG FIXED: this used to declare `const result = ...sessionId: result?.sessionId`
        // -- the new `result` shadowed the outer one within its own declaration,
        // referencing itself before assignment ("Cannot access before
        // initialization"), which broke main chat entirely.
        const saveResult = saveMessage?.({ role: 'assistant', content: m.content, messageType: m.messageType, sessionId: result?.sessionId });
        if (saveResult && typeof saveResult.catch === 'function') {
          saveResult.catch(() => {});
        }
      }
    });

    setMessages(prev => [...prev, ...newMessages]);
  }, [state.currentProject?.id, selectedEmailContext]);

  // Fee quote is now exported as a genuine PDF rather than .docx — there is no
  // PDF-writing library in this project (only docx, which can't export PDF),
  // so this reuses the EXACT pipeline already proven for Schedule of Conditions
  // exports: build the quote as HTML, send it to export-soc-pdf.js, which uses
  // the API2PDF service (a headless-Chrome HTML→PDF renderer already configured
  // and paid for in this project) to return a real PDF.
  const generateFeeQuote = useCallback(async (vars = {}) => {
    try {
      const htmlRes = await fetch('/api/generate-fee-quote-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vars),
      });
      const htmlData = await htmlRes.json();
      if (!htmlRes.ok) throw new Error(htmlData.error || 'Fee quote HTML generation failed');

      const safeFilename = `Party Wall Fee Quote - ${htmlData.quote_ref}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();

      const pdfRes = await fetch('/api/export-soc-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: htmlData.html, filename: `${safeFilename}.pdf` }),
      });
      if (!pdfRes.ok) {
        const errPayload = await pdfRes.json().catch(() => ({}));
        throw new Error(errPayload.error || 'Fee quote PDF export failed');
      }

      const pdfBlob = await pdfRes.blob();
      const arrayBuffer = await pdfBlob.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(arrayBuffer);
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const base64 = btoa(binary);

      return {
        base64,
        file_name: `${safeFilename}.pdf`,
        content_type: 'application/pdf',
        quote_ref: htmlData.quote_ref,
      };
    } catch (err) {
      console.error('[generateFeeQuote]', err);
      return null;
    }
  }, []);

  // Generates the quote and opens it as a real document in a new tab so the
  // user can actually see it (formatting, figures, wording) before deciding
  // to attach it to anything. Previously the only way to "see" a generated
  // quote was to attach it blind and hope it was right.
  const handlePreviewQuote = useCallback(async (fees = null) => {
    const allText = messages.map(m => m.content || '').join(' ');
    const numAOs = (() => {
      // Search messages MOST-RECENT-FIRST and stop at the first match — using
      // a forward, non-global match on the whole concatenated history meant
      // an early mention of "1 adjoining owner" permanently won over a later
      // correction to "two adjoining owners", even after the user explicitly
      // corrected it and Ely confirmed the change.
      const reversedMessages = [...messages].reverse();
      for (const m of reversedMessages) {
        const text = m.content || '';
        const digitMatch = text.match(/(\d+)\s+adjoining owners?/i);
        if (digitMatch) return digitMatch[1];
        const wordMap = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6' };
        const wordMatch = text.match(/\b(one|two|three|four|five|six)\s+adjoining owners?/i);
        if (wordMatch) return wordMap[wordMatch[1].toLowerCase()];
      }
      return '1';
    })();

    const quoteData = await generateFeeQuote({
      client_name: selectedEmailContext?.fromName || selectedEmailContext?.senderName || '',
      property_address: '',
      works_description: '',
      num_aos: numAOs,
      fee_notice: fees?.fee_notice || 107,
      fee_soc: fees?.fee_soc || 500,
      fee_agreed: fees?.fee_agreed || 950,
      fee_separate: fees?.fee_separate || 950,
    });

    if (!quoteData) {
      alert('Could not generate fee quote — please try again.');
      return;
    }

    // Build a blob from the base64 .docx and open it — on most phones this
    // either opens directly in a viewer or prompts a save/open action, which
    // is the most reliable cross-device way to actually view a Word document
    // without building a separate in-app renderer.
    const byteChars = atob(quoteData.base64);
    const byteNumbers = new Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) byteNumbers[i] = byteChars.charCodeAt(i);
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: quoteData.content_type });
    const blobUrl = URL.createObjectURL(blob);

    const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!win) {
      // Popup blocked — fall back to direct navigation
      window.location.href = blobUrl;
    }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
  }, [generateFeeQuote, messages, selectedEmailContext]);

  const handleAttachQuote = useCallback(async (fees = null) => {
    const allText = messages.map(m => m.content || '').join(' ');
    const numAOs = (() => {
      // Search messages MOST-RECENT-FIRST and stop at the first match — using
      // a forward, non-global match on the whole concatenated history meant
      // an early mention of "1 adjoining owner" permanently won over a later
      // correction to "two adjoining owners", even after the user explicitly
      // corrected it and Ely confirmed the change.
      const reversedMessages = [...messages].reverse();
      for (const m of reversedMessages) {
        const text = m.content || '';
        const digitMatch = text.match(/(\d+)\s+adjoining owners?/i);
        if (digitMatch) return digitMatch[1];
        const wordMap = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6' };
        const wordMatch = text.match(/\b(one|two|three|four|five|six)\s+adjoining owners?/i);
        if (wordMatch) return wordMap[wordMatch[1].toLowerCase()];
      }
      return '1';
    })();
    const recipient = selectedEmailContext?.from || selectedEmailContext?.senderEmail || '';
    const subject = selectedEmailContext?.subject || '';

    // Use agreed fees from FEE_AGREED tag, or fall back to defaults
    const quoteData = await generateFeeQuote({
      client_name: selectedEmailContext?.fromName || selectedEmailContext?.senderName || '',
      property_address: '',
      works_description: '',
      num_aos: numAOs,
      fee_notice: fees?.fee_notice || 100,
      fee_soc: fees?.fee_soc || 300,
      fee_agreed: fees?.fee_agreed || 450,
      fee_separate: fees?.fee_separate || 600,
    });

    if (!quoteData) {
      alert('Could not generate fee quote — please try again.');
      return;
    }

    // Open composer as a genuine reply against the original email (when one
    // is linked to this chat) so the quote lands in the SAME thread, instead
    // of a disconnected new email. Falls back to plain compose only if there's
    // no original email to reply to.
    const hasOriginalEmail = !!selectedEmailContext?.id;

    onOpenComposer?.({
      mode: hasOriginalEmail ? 'reply' : 'compose',
      to: recipient,
      subject: subject ? `Re: ${subject}` : 'Party Wall Fee Quotation',
      body: 'Please find attached our fee proposal in connection with the above property. Do not hesitate to get in touch if you have any questions.\n\nKind regards,',
      replyToEmailId: hasOriginalEmail ? selectedEmailContext.id : undefined,
      originalEmail: hasOriginalEmail ? selectedEmailContext : undefined,
      prefillGreeting: false, // body is empty here; don't add a "Hi X," the user didn't ask for
      // EmailComposer.jsx's send logic reads attachment fields as
      // { name, type, data } — this was sending { name, contentType,
      // contentBytes } instead, so the attachment chip showed in the UI but
      // type/data were undefined and nothing actually reached the sent email.
      attachments: [{
        name: quoteData.file_name,
        type: quoteData.content_type,
        data: quoteData.base64,
      }],
    });
  }, [generateFeeQuote, messages, onOpenComposer, selectedEmailContext]);

  const handleFilesSelected = useCallback(async (event) => {
    const files = Array.from(event.target.files || []);
    if (!files.length || uploading) return;
    setUploading(true);
    setUploadError('');
    const pending = files.map(file => ({
      id: Math.random().toString(36).slice(2),
      file_name: file.name,
      mime_type: file.type || 'application/octet-stream',
      file_size: file.size,
      upload_status: 'uploading',
    }));
    setAttachments(prev => [...prev, ...pending]);
    const completed = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const localId = pending[i].id;
      try {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('project_id', selectedProjectId || '');
        formData.append('session_id', activeChatId || '');
        const res = await fetch('/api/project-chat-upload', { method: 'POST', body: formData });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error || 'Upload failed');
        const done = { ...pending[i], ...payload, upload_status: payload.upload_status || 'uploaded' };
        completed.push(done);
        setAttachments(prev => prev.map(a => a.id === localId ? done : a));
      } catch (err) {
        setAttachments(prev => prev.map(a => a.id === localId ? { ...a, upload_status: 'failed', error: err.message } : a));
        setUploadError(err.message || 'Upload failed');
      }
    }
    setUploading(false);
  }, [activeChatId, selectedProjectId, uploading]);

  const handleSend = useCallback(async (overrideText) => {
    const text = (typeof overrideText === 'string' ? overrideText : input).trim();
    if (!text || loading) return;

    setVoiceStopSignal(v => v + 1);
    setInput('');

    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    const userMsg = {
      id: uid(),
      role: 'user',
      content: text,
      projectId: selectedProjectId || null,
      emailContext: selectedEmailContext,
    };

    setMessages(prev => [...prev, userMsg]);

    try {
      const wantsDraft = isDraftRequest(text, !!lastDraft);

      // ── Voice booking confirmation ───────────────────────────────────────
      const isConfirm = /^(yes|yeah|yep|confirm|book it|go ahead|do it|correct|that's right|confirmed|sure|ok|okay)\b/i.test(text.trim());
      const isCancel = /^(no|nope|cancel|don't|stop|actually no)\b/i.test(text.trim());

      // Case review confirmation — user replied with a topic after case_review_prompt
      if (pendingCaseReview) {
        if (isCancel) {
          setPendingCaseReview(null);
          setMessages(prev => [...prev, { id: uid(), role: 'user', content: text, createdAt: new Date().toISOString() }]);
          setInput('');
          setMessages(prev => [...prev, { id: uid(), role: 'ely', content: 'No problem — let me know what you need.' }]);
          return;
        }
        setPendingCaseReview(null);
        setMessages(prev => [...prev, { id: uid(), role: 'user', content: text, createdAt: new Date().toISOString() }]);
        setInput('');
        const result = await send(text, {
          case_review_confirmed: true,
          case_review_topic: text,
          projectId: pendingCaseReview.project_id || selectedProjectId,
        });
        appendAssistantMessagesFromResult(result, false);
        return;
      }

      if (pendingBooking && isConfirm) {
        setPendingBooking(null);
        setMessages(prev => [...prev, { id: uid(), role: 'user', content: text, createdAt: new Date().toISOString() }]);
        setInput('');
        const result = await send('Yes, confirm booking', {
          pending_booking_confirm: true,
          pending_booking: pendingBooking,
        });
        appendAssistantMessagesFromResult(result, false);
        return;
      }

      if (pendingBooking && isCancel) {
        setPendingBooking(null);
        setMessages(prev => [
          ...prev,
          { id: uid(), role: 'user', content: text, createdAt: new Date().toISOString() },
          { id: uid(), role: 'ely', content: 'No problem — booking cancelled. Let me know if you want to change any details.', createdAt: new Date().toISOString() },
        ]);
        setInput('');
        return;
      }

      const readyAttachments = attachments.filter(a => a.upload_status === 'uploaded');

      const result = await send(text, {
        projectId: selectedProjectId || null,
        emailContext: selectedEmailContext,
        emailId: selectedEmailContext?.emailId || null,
        threadId: selectedEmailContext?.threadId || null,
        mainChatWorkflow: wantsDraft ? 'draft_clean_bubble_only' : 'general',
        uploadedFiles: readyAttachments,
        uploadedExtractedText: readyAttachments
          .filter(a => a.extracted_text)
          .map(a => ({ file_name: a.file_name, mime_type: a.mime_type, extracted_text: a.extracted_text })),
        context: {
          previousDraft: lastDraft || null,
          selectedEmailContext,
          selectedEmailId: selectedEmailContext?.emailId || null,
          selectedThreadId: selectedEmailContext?.threadId || null,
          hasAttachments: readyAttachments.length > 0,
          attachedFileNames: readyAttachments.map(a => a.file_name),
          uploadedExtractedText: readyAttachments
            .filter(a => a.extracted_text)
            .map(a => ({ file_name: a.file_name, mime_type: a.mime_type, extracted_text: a.extracted_text })),
          mainChatInstruction: wantsDraft
            ? 'Return the draft as clean final text only. Do not add commentary inside or after the draft. If you include an explanation, it must be separate from the draft.'
            : readyAttachments.length > 0
              ? 'The user has attached documents or drawings. Read them carefully and analyse fully. If they appear to be architectural drawings or a planning pack: (1) identify what works are proposed, (2) identify which walls or boundaries are party walls or within notifiable distances, (3) estimate how many adjoining owners are likely affected, (4) state which sections of the Party Wall Act apply and what notices are required, (5) flag any uncertainties or questions that need clarification before a notice can be served. If images are included check for a symbol legend and use it to interpret electrical, structural or architectural symbols. Present your analysis clearly and offer to draft a fee quote response email.'
              : null,
        },
      });

      if (result.sessionId) {
        setActiveChatId(result.sessionId);
        try {
          localStorage.setItem(ACTIVE_SESSION_KEY, result.sessionId);
        } catch {}
      }

      // Fixed 2026-08-07: same correction as ProjectChat.jsx — trust the
      // backend's actual result.mode over the frontend's own separate,
      // independently-computed wantsDraft guess. See ProjectChat.jsx for
      // the full explanation; this is the same underlying bug in the
      // same shared rendering pattern.
      const actualWantsDraft = typeof result?.mode === 'string' ? result.mode === 'draft' : wantsDraft;
      appendAssistantMessagesFromResult(result, actualWantsDraft);

      // ── Booking confirmation flow ────────────────────────────────────────
      if (result.awaiting_booking_confirm && result.pending_booking) {
        setPendingBooking(result.pending_booking);
      } else if (result.booking_created) {
        setPendingBooking(null);
      }

      // ── Case review prompt flow ──────────────────────────────────────────
      if (result.case_review_prompt) {
        setPendingCaseReview({ project_id: result.project_id || selectedProjectId });
      }

      // ── Memory save proposal ─────────────────────────────────────────────
      if (result.memory_save_proposal) {
        setMemorySaveProposal(result.memory_save_proposal);
      }

      if (selectedProjectId) {
        refreshProjectSessions(selectedProjectId);
      } else {
        refreshGlobalSessions();
      }
    } catch (err) {
      setMessages(prev => [...prev, {
        id: uid(),
        role: 'ely',
        content: `Sorry, I couldn't process that. ${err.message}`,
      }]);
    }
  }, [
    input,
    loading,
    send,
    lastDraft,
    selectedProjectId,
    selectedEmailContext,
    appendAssistantMessagesFromResult,
    refreshProjectSessions,
    refreshGlobalSessions,
  ]);

  const handleSaveToMemory = async (proposal, msgId) => {
    try {
      const userId = state.currentUser?.id || state.currentUser?.email;
      // Fixed 2026-09-17: previously fell back to a hardcoded
      // identity if currentUser was missing — same class of bug as
      // the SOC/OneDrive/useEly fixes. Fails closed instead.
      if (!userId) {
        console.warn('[MainChat] save to memory skipped — no logged-in user id');
        return;
      }
      const res = await fetch('/api/save-user-brain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId,
          note: proposal.note,
        }),
      });
      if (res.ok) {
        // Remove the proposal from the message and show saved confirmation
        setMessages(prev => prev.map(m => m.id === msgId ? {...m, memorySaveProposal: null} : m));
        setMemorySaved(msgId);
        setTimeout(() => setMemorySaved(null), 3000);
      }
    } catch (err) {
      console.error('[MainChat] save to memory failed:', err);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (input?.trim()) handleSend();
      // If empty, do nothing — no clearing
    }
  };


  const handleTextChange = (event) => {
    setInput(event.target.value);
  };

  const selectedProject = useMemo(() => {
    if (!selectedProjectId) return null;
    return (state.projects || []).find(project => String(project.id) === String(selectedProjectId)) || null;
  }, [state.projects, selectedProjectId]);

  return (
    <div id="main-chat-overlay" className="ai-full-screen">
      <div className="ai-full-top">
        {/* Burger — opens chat history sidebar */}
        <button
          className="btn btn-ghost btn-sm"
          style={{ padding: '6px 10px', fontSize: 12.5, fontWeight: 600, lineHeight: 1, flexShrink: 0 }}
          onClick={() => setSidebarOpen(v => !v)}
          title="Chat history"
        >
          History
        </button>

        <div style={{
          width: 28, height: 28, borderRadius: '50%', background: 'var(--blue)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', fontSize: 13, flexShrink: 0,
        }}>
          ✨
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Nora</div>
          <div style={{ fontSize: 10, color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selectedProject
              ? projectLabel(selectedProject)
              : linkingProject ? 'Linking project...' : 'Practice Assistant'}
          </div>
        </div>

        <button className="btn btn-sm" onClick={startNewChat} style={{ flexShrink: 0, fontSize: 12, padding: '4px 10px' }}>
          + New
        </button>

        <button className="main-chat-close-btn" onClick={closeToDashboard} title="Close chat and go to the dashboard" aria-label="Close chat" type="button" style={{ flexShrink: 0 }}>
          ✕ Close
        </button>
      </div>

      {/* Context bar — project + email selectors, hidden on mobile unless expanded */}
      <div className="main-chat-context-selectors">
        {/* Project linking removed from the visible UI per user request — main
           chat is for general/email-tied work; project-specific discussion
           belongs in project chat instead. State/logic kept intact (29 other
           references depend on selectedProjectId) so nothing downstream breaks
           — this just stops it competing for space with the email selector. */}
        <select
          value={selectedProjectId}
          onChange={handleProjectChange}
          disabled={loading || linkingProject}
          title="Link this chat to a project"
          className="main-chat-select"
          style={{ display: 'none' }}
        >
          <option value="">No project linked</option>
          {sortProjectsByAddress(pickableProjects(state.projects || [], selectedProjectId)).map(project => (
            <option key={project.id} value={project.id}>
              {projectLabel(project)}
            </option>
          ))}
        </select>

        <select
          value={selectedEmailId}
          onChange={handleEmailChange}
          disabled={loading || emailsLoading || !filteredEmails.length}
          title="Attach an email or thread to this chat"
          className="main-chat-select main-chat-email-select"
        >
          <option value="">
            {emailsLoading ? 'Loading emails...' : filteredEmails.length ? 'No email linked' : 'No emails'}
          </option>
          {filteredEmails.map(email => {
            const id = getEmailId(email);
            return (
              <option key={id} value={id}>
                {emailLabel(email)}
              </option>
            );
          })}
        </select>

        <button
          className="main-chat-email-refresh-btn"
          type="button"
          onClick={loadMainChatEmails}
          disabled={emailsLoading || loading}
          title="Refresh email list"
        >
          {emailsLoading ? '…' : '↻'}
        </button>
      </div>

      {(selectedProject || selectedEmailContext) && (
        <div className="main-chat-context-bar">
          {selectedProject && (
            <span>
              Linked: <strong>{projectLabel(selectedProject)}</strong>
            </span>
          )}
          {selectedEmailContext && (
            <span>
              Thread: <strong>{selectedEmailContext.subject}</strong>
              {selectedEmailContext.fromName || selectedEmailContext.from ? ` from ${selectedEmailContext.fromName || selectedEmailContext.from}` : ''}
            </span>
          )}
        </div>
      )}

      <div className="ai-full-body">
        {sidebarOpen && (
          <div className="ai-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />
        )}
        <div className={`ai-full-sidebar${sidebarOpen ? ' mob-open' : ''}`}>
          <div className="ai-full-sidebar-hdr">
            <span>{selectedProjectId ? 'Project chats' : 'History'}</span>
            <button className="btn btn-xs btn-ghost" onClick={startNewChat}>+ New</button>
          </div>

          {sessionsLoading ? (
            <div style={{ padding: '20px 14px', fontSize: 12, color: 'var(--text3)', textAlign: 'center' }}>
              Loading chats...
            </div>
          ) : sortedSessions.length === 0 ? (
            <div style={{ padding: '20px 14px', fontSize: 12, color: 'var(--text3)', textAlign: 'center' }}>
              No previous chats
            </div>
          ) : (
            sortedSessions.map(chat => (
              <div
                key={chat.id}
                className={`ai-sess-item${activeChatId === chat.id || sessionId === chat.id ? ' active' : ''}`}
                onClick={() => loadChat(chat)}
              >
                <div className="ai-sess-name">{sessionTitle(chat)}</div>
                <div className="ai-sess-date">{sessionDate(chat)}</div>
              </div>
            ))
          )}
        </div>

        <div className="ai-full-main">
          <div className="ai-full-msgs">
            {messages.length === 0 ? (
              <WelcomeScreen
                onSend={(text) => {
                  setInput(text);
                  requestAnimationFrame(resizeTextarea);
                }}
                userName={state.currentUser?.email?.split('@')[0] || state.settings?.name}
              />
            ) : (
              messages.map(msg => (
                <div key={msg.id}>
                  <ChatMessage
                    msg={msg}
                    onUseDraft={(draft) => {
                      setInput(draft);
                      requestAnimationFrame(resizeTextarea);
                    }}
                    onOpenInComposer={handleOpenInComposer}
                    onAttachQuote={handleAttachQuote}
                    onPreviewQuote={handlePreviewQuote}
                  />
                  {looksLikeLetter(msg) && <SaveToProjectBar text={msg.draft || msg.content} projects={state.projects || []} defaultProjectId={selectedProjectId || ''} />}
                  {msg.newProjectProposal && <NewProjectCard proposal={msg.newProjectProposal} email={msg.newProjectEmail || null} />}
                  {msg.newContactProposal && <NewContactCard proposal={msg.newContactProposal} />}
                  {msg.memorySaveProposal && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 16px 12px', padding: '10px 14px', background: 'var(--bg2)', borderRadius: 12, border: '1px solid var(--border)' }}>
                      <span style={{ fontSize: 13, color: 'var(--text2)', flex: 1 }}>💾 {msg.memorySaveProposal.suggestion}</span>
                      <button
                        onClick={() => handleSaveToMemory(msg.memorySaveProposal, msg.id)}
                        style={{ fontSize: 12, padding: '5px 12px', borderRadius: 6, border: 'none', background: 'var(--blue, #3b82f6)', color: '#fff', cursor: 'pointer', fontWeight: 500 }}
                      >Remember this</button>
                      <button
                        onClick={() => setMessages(prev => prev.map(m => m.id === msg.id ? {...m, memorySaveProposal: null} : m))}
                        style={{ fontSize: 12, padding: '5px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', color: 'var(--text3)' }}
                      >No</button>
                    </div>
                  )}
                  {memorySaved === msg.id && (
                    <div style={{ margin: '0 16px 8px', fontSize: 12, color: 'var(--green, #22c55e)' }}>✓ Saved to your preferences</div>
                  )}
                </div>
              ))
            )}

            {loading && <TypingIndicator status={status} />}
            <div ref={messagesEndRef} />
          </div>



          {/* Fee quote preview card */}
          {feeQuotePreview && (
            <div style={{ margin: '8px 16px', padding: '16px', background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#166534' }}>📄 Fee Quote Ready</div>
                  <div style={{ fontSize: 11, color: '#16a34a', marginTop: 2 }}>{feeQuotePreview.data.file_name}</div>
                </div>
                <button onClick={() => setFeeQuotePreview(null)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280', fontSize: 16, padding: 0 }}>×</button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <a
                  href={`data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${feeQuotePreview.data.base64}`}
                  download={feeQuotePreview.data.file_name}
                  style={{ flex: 1, padding: '8px 14px', borderRadius: 99, background: '#fff', border: '1.5px solid #86efac', color: '#166534', fontSize: 12, fontWeight: 600, textDecoration: 'none', textAlign: 'center', cursor: 'pointer' }}>
                  ⬇️ Download to review
                </a>
                <button
                  onClick={() => {
                    onOpenComposer?.({
                      to: feeQuotePreview.recipient,
                      subject: feeQuotePreview.subject ? `Re: ${feeQuotePreview.subject}` : 'Party Wall Fee Quotation',
                      body: feeQuotePreview.body,
                      attachments: [{
                        name: feeQuotePreview.data.file_name,
                        contentType: feeQuotePreview.data.content_type,
                        contentBytes: feeQuotePreview.data.base64,
                      }],
                    });
                    setFeeQuotePreview(null);
                  }}
                  style={{ flex: 1, padding: '8px 14px', borderRadius: 99, background: '#1e3a5f', color: '#fff', border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                  📧 Send in composer
                </button>
              </div>
            </div>
          )}

          {/* Lead prompt — shown after sending a fee quote email */}
          {leadPrompt && (
            <div style={{ margin: '8px 16px', padding: '14px 16px', background: 'var(--bg2)', border: '1.5px solid var(--border)', borderRadius: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>💼 Create a lead from this enquiry?</div>
              <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 12 }}>
                {leadPrompt.client_name && <span><strong>Client:</strong> {leadPrompt.client_name} · </span>}
                {leadPrompt.property_address && <span><strong>Property:</strong> {leadPrompt.property_address}</span>}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={async () => {
                    try {
                      await sb.from('leads').insert({
                        client_name: leadPrompt.client_name || '',
                        property_address: leadPrompt.property_address || '',
                        works_description: leadPrompt.works || '',
                        source: 'ely_chat',
                        status: 'new',
                        created_at: new Date().toISOString(),
                      });
                      setLeadPrompt(null);
                      setMessages(prev => [...prev, { id: uid(), role: 'ely', content: '✅ Lead created — you can find it in your leads pipeline.' }]);
                    } catch (err) {
                      alert('Could not save lead: ' + err.message);
                    }
                  }}
                  style={{ padding: '7px 14px', borderRadius: 99, background: 'var(--blue)', color: '#fff', border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                >
                  ✓ Yes, create lead
                </button>
                <button
                  onClick={() => setLeadPrompt(null)}
                  style={{ padding: '7px 14px', borderRadius: 99, background: 'var(--bg3)', color: 'var(--text2)', border: '1px solid var(--border)', fontSize: 12, cursor: 'pointer' }}
                >
                  Not now
                </button>
              </div>
            </div>
          )}

          <div className="ai-full-input">

            {/* Hidden file input */}
            <input ref={fileInputRef} type="file" multiple
              accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.heic,.webp,image/*"
              onChange={handleFilesSelected} style={{ display: 'none' }} />

            {/* Attachment previews */}
            {(attachments.length > 0 || uploadError) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '6px 0' }}>
                {attachments.map(file => (
                  <div key={file.id} style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '4px 10px', borderRadius: 20, fontSize: 11,
                    background: file.upload_status === 'failed' ? 'rgba(255,0,0,0.08)' : 'var(--bg3)',
                    border: '1px solid var(--border)', color: 'var(--text2)'
                  }}>
                    <span>📎 {file.file_name}</span>
                    <span style={{ color: 'var(--text3)' }}>
                      {file.upload_status === 'uploading' ? 'uploading...' : file.upload_status === 'failed' ? '✗ failed' : '✓'}
                    </span>
                    <button onClick={() => setAttachments(prev => prev.filter(a => a.id !== file.id))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)', padding: 0, fontSize: 13 }}>×</button>
                  </div>
                ))}
                {uploadError && <div style={{ fontSize: 11, color: '#dc2626', padding: '4px 8px' }}>{uploadError}</div>}
              </div>
            )}

            {memorySaveProposal && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 16px', padding: '10px 14px', background: 'var(--bg2)', borderRadius: 12, border: '1px solid var(--border)' }}>
          <span style={{ fontSize: 13, color: 'var(--text2)', flex: 1 }}>💾 {memorySaveProposal.suggestion}</span>
          <button onClick={() => handleSaveToMemory(memorySaveProposal)} style={{ fontSize: 12, padding: '5px 12px', borderRadius: 6, border: 'none', background: 'var(--blue, #3b82f6)', color: '#fff', cursor: 'pointer', fontWeight: 500 }}>Remember this</button>
          <button onClick={() => setMemorySaveProposal(null)} style={{ fontSize: 12, padding: '5px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', color: 'var(--text3)' }}>No</button>
        </div>
      )}
      {memorySaved && (
        <div style={{ margin: '4px 16px', fontSize: 12, color: 'var(--green, #22c55e)' }}>✓ Saved to your preferences</div>
      )}
      <ChatInputBar
              value={input}
              onChange={setInput}
              onSend={({ text, file }) => handleSend(text, file)}
              placeholder={
                selectedEmailContext
                  ? 'Ask Nora about the selected email thread, or draft a reply...'
                  : selectedProjectId
                    ? 'Ask Nora about this linked project...'
                    : attachments.length > 0
                      ? 'Files attached — ask Nora to read them, analyse party wall implications, draft a quote...'
                      : 'Ask Nora anything — or attach drawings/documents with the + button'
              }
              disabled={loading}
              loading={loading}
              stopSignal={voiceStopSignal}
              liveDictation
            />

            {/* Booking confirmation buttons */}
            {pendingBooking && (
              <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
                <button
                  onClick={async () => {
                    setPendingBooking(null);
                    const result = await send('Yes, confirm booking', {
                      pending_booking_confirm: true,
                      pending_booking: pendingBooking,
                    });
                    appendAssistantMessagesFromResult(result, false);
                  }}
                  style={{ flex: 1, padding: '10px 16px', background: 'var(--green, #22c55e)', color: '#fff', border: 'none', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
                >
                  ✅ Yes, book it in
                </button>
                <button
                  onClick={() => {
                    setPendingBooking(null);
                    setMessages(prev => [...prev, { id: uid(), role: 'ely', content: 'No problem — booking cancelled. Let me know if you want to change any details.', createdAt: new Date().toISOString() }]);
                  }}
                  style={{ flex: 1, padding: '10px 16px', background: 'var(--bg2)', color: 'var(--text1)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
                >
                  ✕ Cancel
                </button>
              </div>
            )}

            <div style={{ fontSize: 10, color: 'var(--text3)', textAlign: 'center', marginTop: 6 }}>
              {selectedEmailContext
                ? 'This message will include the selected email thread context.'
                : selectedProjectId
                  ? 'This chat is linked to the selected project.'
                  : 'AI can make mistakes. Always verify professional advice.'}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        /* The chat sits under the app's top bar (menu, Ask Nora, bell, notes), which stays on screen. */
        #main-chat-overlay { top: 57px; z-index: 60; }

        .main-chat-close-btn {
          height: 34px;
          border-radius: 99px;
          border: 1.5px solid var(--border);
          background: var(--bg);
          color: var(--text);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 13px;
          font-weight: 700;
          line-height: 1;
          cursor: pointer;
          margin-left: 2px;
          padding: 0 14px;
          white-space: nowrap;
        }

        .main-chat-close-btn:hover {
          background: var(--bg3);
        }

        .main-chat-selectors {
          margin-left: auto;
          display: flex;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }

        .main-chat-select {
          min-width: 210px;
          max-width: 320px;
          height: 32px;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--bg2);
          color: var(--text);
          font-size: 12px;
          padding: 0 10px;
        }

        .main-chat-email-select {
          min-width: 240px;
          max-width: 380px;
        }

        .main-chat-email-refresh-btn {
          height: 32px;
          width: 34px;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--bg2);
          color: var(--text2);
          font-size: 14px;
          cursor: pointer;
          flex-shrink: 0;
        }

        .main-chat-email-refresh-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .main-chat-upload-placeholder {
          height: 32px;
          border-radius: 10px;
          border: 1px dashed var(--border);
          background: var(--bg2);
          color: var(--text3);
          font-size: 12px;
          padding: 0 10px;
          cursor: not-allowed;
          opacity: 0.65;
        }

        .main-chat-context-bar {
          display: flex;
          flex-wrap: wrap;
          gap: 8px 14px;
          align-items: center;
          padding: 8px 16px;
          border-bottom: 1px solid var(--border);
          background: var(--bg2);
          color: var(--text2);
          font-size: 11.5px;
        }

        .main-chat-context-bar span {
          display: inline-flex;
          min-width: 0;
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .main-chat-context-bar strong {
          color: var(--text);
          font-weight: 600;
          margin-left: 4px;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .main-chat-send-btn {
          width: 42px;
          height: 42px;
          border-radius: 50%;
          border: 0;
          background: var(--blue);
          color: #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
          padding: 0;
          box-shadow: 0 4px 12px rgba(37, 99, 235, 0.24);
        }

        .main-chat-send-btn:disabled {
          opacity: 0.45;
          cursor: not-allowed;
          box-shadow: none;
        }

        .main-chat-input-row .voice-btn {
          width: 38px !important;
          height: 38px !important;
          background: transparent !important;
          border: 0 !important;
          box-shadow: none !important;
          color: #9ca3af !important;
        }

        .main-chat-input-row .voice-btn.listening,
        .main-chat-input-row .voice-btn.recording {
          color: #ef4444 !important;
        }

        .main-chat-input-row .voice-btn svg,
        .main-chat-input-row .voice-btn svg * {
          stroke-width: 1.65 !important;
        }

        .main-chat-input-row .voice-btn:hover {
          color: #6b7280 !important;
        }

        .main-chat-input-row .voice-btn.listening:hover,
        .main-chat-input-row .voice-btn.recording:hover {
          color: #dc2626 !important;
        }

        .chat-msg.ely.draft-only {
          background: #ffffff;
          border: 1px solid var(--border);
        }

        .ely-md ul {
          margin: 8px 0 8px 18px;
        }

        .ely-md li {
          margin: 4px 0;
        }

        @media (max-width: 1100px) {
          .main-chat-selectors {
            flex: 1;
          }

          .main-chat-select {
            min-width: 160px;
            max-width: 240px;
          }

          .main-chat-email-select {
            min-width: 170px;
            max-width: 260px;
          }
        }

        @media (max-width: 820px) {
          .ai-full-top {
            gap: 8px;
          }

          .main-chat-selectors {
            order: 10;
            width: 100%;
            flex-basis: 100%;
            margin-left: 0;
          }

          .main-chat-select {
            min-width: 0 !important;
            max-width: none !important;
            flex: 1;
          }

          .main-chat-email-select {
            min-width: 0 !important;
            max-width: none !important;
          }

          .main-chat-upload-placeholder {
            display: none;
          }

          .main-chat-email-refresh-btn {
            width: 32px;
          }
        }
      `}</style>
    </div>
  );
}

function TypingIndicator({ status }) {
  return <NoraTyping status={status} />;
}

function WelcomeScreen({ onSend, userName }) {
  const suggestions = [
    'What are my active party wall cases?',
    'Draft a section 10 consent letter',
    'What are the current statutory timescales?',
    'Help me draft an award',
    'Find the latest email from my client',
    'What is the Act?',
  ];

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 40, textAlign: 'center' }}>
      <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--blue)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24, marginBottom: 16 }}>✨</div>

      <h2 style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>
        Hello{userName ? `, ${userName}` : ''}!
      </h2>

      <p style={{ color: 'var(--text2)', fontSize: 13.5, marginBottom: 28, maxWidth: 400, lineHeight: 1.6 }}>
        I'm Nora, your virtual assistant. I can help with legal questions, drafting documents, searching your emails, and managing your cases.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', maxWidth: 540 }}>
        {suggestions.map((suggestion, i) => (
          <button key={i} className="btn btn-sm" onClick={() => onSend(suggestion)} style={{ borderRadius: 99 }}>
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );
}








