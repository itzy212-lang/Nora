// src/api/elyRouter.js — the ONLY place in the app that calls the AI backend

import sb from '../supabaseClient';
import { readProgressReply } from './progressStream';

const ROUTER_URL = '/api/ely-smart';

export async function callEly({
  prompt,
  surface = 'main_chat',
  sessionId = null,
  projectId = null,
  threadId = null,
  emailId = null,
  emailContext = null,
  userId = null,
  mode = null,
  workflowStage = null,
  chatHistory = [],
  projectsContext = [],
  currentProject = null,
  recentEmails = [],
  context = {},
  onStatus = null,
  ...extra
}) {
  const payload = {
    prompt,
    surface,
    sessionId,
    projectId,
    threadId,
    emailId,
    emailContext,
    userId,
    mode,
    workflowStage,
    chatHistory,
    projectsContext,
    currentProject,
    recentEmails,
    context,
    ...extra,
  };
  // Asks the server to report what it is doing as it goes (shown under the typing dots).
  if (onStatus) payload.stream_status = true;

  const { data: { session } } = sb ? await sb.auth.getSession() : { data: { session: null } };
  if (!session?.access_token) {
    throw new Error('Not authenticated — no Supabase session found');
  }

  // Dispute preparation requires guaranteed structured JSON. Keep it out of the
  // general conversational router so a valid analysis cannot be lost to prose,
  // markdown fences or a truncated JSON response.
  const isDisputeSynopsis = !!context?.dispute_case_id && !!context?.dispute_intake;
  const endpoint = isDisputeSynopsis ? '/api/dispute-synopsis' : ROUTER_URL;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }

  const streamed = onStatus && !isDisputeSynopsis && /ndjson/.test(res.headers.get('content-type') || '');
  const data = streamed ? await readProgressReply(res, onStatus) : await res.json();
  const reply = data.reply || data.replyText || '';
  console.log('[Ely] model used:', data.model || 'unknown');
  return {
    reply,
    response: reply,
    content: reply,
    text: reply,
    draft: data.draft || data.documentText || null,
    sessionId: data.sessionId || null,
    action: data.action || 'general_answer',
    draftType: data.draftType || 'general',
    // The editorial operation is authoritative, including a deliberate no-draft response.
    draftOperation: data.draftOperation || null,
    suggestedActions: data.suggestedActions || [],
    mode: data.mode || mode || null,
    workflowStage: data.workflowStage || workflowStage || null,
    instructionSet: data.instructionSet || null,
    model: data.model || null,
    // New-project proposal from Main Chat. This function only passes on the fields listed here, so without this line
    // the proposal was dropped on arrival and the Create project card never appeared.
    pending_project: data.pending_project || null,
    // Project Chat: a proposed adjoining owner, shown as a card with an Add adjoining owner button.
    pending_ao: data.pending_ao || null,
    pending_contact: data.pending_contact || null,
  };
}
