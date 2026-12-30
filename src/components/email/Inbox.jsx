import React, { useState, useEffect, useCallback, useRef } from 'react';
import PulseDots from '../shared/PulseDots';
import { pickableProjects } from '../../utils/finishedProjects';
import { sortProjectsByAddress } from '../../utils/projectSort';
import sb from '../../supabaseClient';
import { getCurrentUserEmail, getCurrentUserUuid, getUserStorageInfo } from '../../utils/getCurrentUserEmail';
import { toHtml, cleanSignOff, stripEmbeddedImagesFromQuote, logDiag } from '../../utils/draftUtils';
import ChatInputBar from '../shared/ChatInputBar';
import { buildFirmSignatureHTML } from '../../utils/emailSignature';
import { useApp } from '../../state/appStore';
import { findDeletedEmailIds } from '../../utils/findDeletedEmailIds';
import { sendersOf, blockRowsFor } from '../../utils/senderBlock';
import { loadCachedEmails, saveCachedEmails, clearEmailCache, updateCachedEmail, deleteCachedEmails, isCacheReconciledFor, markCacheReconciled } from '../../utils/emailCache';
import { syncEmails, getUserIntegrations } from '../../utils/providers';
import { getContactsForRequest, createAiSession, saveAiMessage } from '../../hooks/useEly';
import { copyToClipboard } from '../chat/ChatMessage';
import { showToast } from '../../utils/toast';
import QuickRefOverlay from '../shared/QuickRefOverlay';
import ReplyActions from '../shared/ReplyActions';
import { latestMessage, latestMessageText } from '../../utils/latestMessage';
import ProjectFilePicker from './ProjectFilePicker';
import { saveTaskFromForm, guessAoId } from '../../utils/diaryTask';
import { TaskModal } from '../calendar/Calendar';
import { edgeErrorMessage } from '../../utils/edgeError';
import NoraTyping from '../shared/NoraTyping';
import { useComposerSpell } from './useComposerSpell';
import { readProgressReply } from '../../api/progressStream';
import { inboxEditorialParts } from '../../utils/editorialDraftState.js';

// Added 2026-09-17, same defense-in-depth reasoning as the email
// query timeout above (and the IndexedDB connection fix before that):
// this app has multiple separate call sites that invoke sync_outlook
// and simply `await` it with no timeout at all. Any one of them
// hanging — a stalled Supabase Edge Function, a stuck network
// request, the same class of "auth/session gets stuck with no
// thrown error" issue already found once tonight — reproduces the
// exact same "stuck on Loading forever, zero console errors"
// symptom, just from a different call site. One shared, timeout-
// guarded wrapper instead of four separate unguarded calls, so this
// can't recur from a spot that wasn't fixed individually.
async function invokeSyncOutlookWithTimeout(timeoutMs = 15000) {
  return Promise.race([
    sb.functions.invoke('sync_outlook', { body: {} }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Outlook sync timed out')), timeoutMs)),
  ]);
}

function useWindowWidth() {
  const [width, setWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1200);
  useEffect(() => {
    const h = () => setWidth(window.innerWidth);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);
  return width;
}

const isMobileWidth = (w) => w < 768;

// 'Others' (27 Nov 2026): mail Outlook files under "Other" (or Gmail's Promotions/Social/Forums tabs).
// It is saved only so it can be read here; Nora does nothing else with it (see api/lib/email-filters.js).
// Everything except the search embedding and search index, which the list never uses and which made up a quarter of the data.
const EMAIL_LIST_COLUMNS = 'id,created_at,user_id,provider,external_id,thread_id,subject,sender_name,body_preview,body,received_at,is_read,project_id,ai_summary,ai_category,sent_at,is_draft,folder,sender_email,to_emails,is_sent,is_replied,replied_at,reply_message_id,direction,is_reply,to_email,linked_by,link_confidence,link_reason,linked_at,cc_emails,bcc_emails,reply_to_emails,raw_recipients,link_status,project_match_confidence,project_match_source,manually_linked,flagged,flag_reason,ai_auto_responded,ai_auto_responded_at,nora_no_reply,junk_at,is_other';
const FOLDERS = ['Inbox', 'Others', 'Unread', 'Flagged', 'Drafts', 'Sent', 'Junk'];

// ── Helpers ───────────────────────────────────────────────────────────────────
function stripHtml(html) {
  if (!html) return '';
  return html.replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
// 2026-10-17: previews used to run stripHtml over the WHOLE body (some bodies are
// 1.7 MB) for the main email and every thread email, on every re-render of the
// composer. Only the first part is ever shown, so only that part is processed.
function previewText(html, max) {
  return stripHtml(String(html || '').slice(0, 20000)).slice(0, max);
}
function isHtmlEmail(body) {
  return body && (body.trim().startsWith('<') || body.includes('<html') || body.includes('<div') || body.includes('<p>'));
}

// Fix 1: Smart date — shows time if today, date+time if older
function fmtDate(d) {
  if (!d) return '';
  const date = new Date(d);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const isThisYear = date.getFullYear() === now.getFullYear();
  if (isToday) {
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  if (isThisYear) {
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Short date for email row card (just date or time)
function fmtShort(d) {
  if (!d) return '';
  const date = new Date(d);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();
  if (isToday) return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (isYesterday) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// ── Email body renderer ───────────────────────────────────────────────────────
function EmailBody({ email }) {
  const body = email.body || '';
  const [resolvedHtml, setResolvedHtml] = React.useState(null);

  React.useEffect(() => {
    if (!body || !isHtmlEmail(body)) { setResolvedHtml(null); return; }

    // Check if body has cid: references
    if (!body.includes('cid:')) { setResolvedHtml(body); return; }

    // Fetch inline attachments and resolve cid: references
    (async () => {
      try {
        const { data: inlineAttachments } = await sb
          .from('email_attachments')
          .select('content_id, provider_download_url, content_type, storage_path')
          .eq('email_id', email.id)
          .eq('is_inline', true);

        if (!inlineAttachments?.length) { setResolvedHtml(body); return; }

        let html = body;
        await Promise.all(inlineAttachments.map(async (att) => {
          if (!att.content_id) return;
          const cid = att.content_id.replace(/[<>]/g, '');
          if (!html.includes(cid)) return;

          try {
            // Try provider_download_url first, then storage
            const url = att.provider_download_url || (att.storage_path
              ? sb.storage.from('email_attachments').getPublicUrl(att.storage_path).data?.publicUrl
              : null);
            if (!url) return;

            const res = await fetch(url);
            if (!res.ok) return;
            const blob = await res.blob();
            const reader = new FileReader();
            const dataUrl = await new Promise(resolve => {
              reader.onload = () => resolve(reader.result);
              reader.readAsDataURL(blob);
            });
            html = html.replace(new RegExp(`cid:${cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g'), dataUrl);
          } catch { /* skip this image */ }
        }));

        setResolvedHtml(html);
      } catch { setResolvedHtml(body); }
    })();
  }, [email.id, body]);

  if (!body) return <div style={{ fontSize: 13.5, color: 'var(--text2)', lineHeight: 1.8 }}>{email.body_preview || 'No content.'}</div>;

  const htmlToRender = resolvedHtml !== null ? resolvedHtml : body;

  if (isHtmlEmail(body)) {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:14px;line-height:1.7;color:#222;margin:16px;padding:0;background:#fff}a{color:#4f7fff}img{max-width:100%;height:auto}*{box-sizing:border-box}</style></head><body>${htmlToRender}</body></html>`;
    return <iframe srcDoc={html} sandbox="allow-same-origin allow-popups" style={{ width: '100%', height: '100%', border: 'none', flex: 1 }} title="email-body" />;
  }
  return <div style={{ fontSize: 13.5, color: 'var(--text)', lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>{body}</div>;
}

// ── Extract draft from Ely response ─────────────────────────────────────────
function extractDraft(text) {
  if (!text) return null;
  // Look for content between --- markers
  const betweenDashes = text.match(/---+\s*\n([\s\S]+?)\n\s*---+/);
  if (betweenDashes) return betweenDashes[1].trim();
  // Look for after "Here's a draft:" or "Suggested draft:" etc
  const afterDraft = text.match(/(?:draft|reply)[:\s]+\n+([\s\S]{30,})/i);
  if (afterDraft) return afterDraft[1].trim();
  // Look for common email greetings
  const greetings = /((?:Dear|Hi|Hello|Good morning|Good afternoon|Thank you for|Further to|Following|I refer|I write|I am writing|With reference|As discussed|As agreed)[\s\S]{30,})/;
  const fromGreeting = text.match(greetings);
  if (fromGreeting) return fromGreeting[1].trim();
  // If text contains a sign-off (Kind regards, Yours, Best) it's likely a draft
  if (/kind regards|yours sincerely|yours faithfully|many thanks|best regards/i.test(text) && text.length > 80) {
    return text.trim();
  }
  return null;
}

// ── Draft with Nora — full screen overlay ─────────────────────────────────────
// Left: original email in full | Right: Ely collaboration with voice

// Draft with Nora keeps your conversation for each email, so closing it by mistake (or going to look at
// something and coming back) never loses what you had said. It starts blank again once the draft has been
// used, or when you choose Start over. Kept in memory for as long as the app stays open.
const draftSnapshots = new Map();

function DraftWithElyOverlay({ email, threadEmails, onSendWithDraft, onUseDraft, onClose }) {
  const windowWidth = useWindowWidth();
  const isMobile = isMobileWidth(windowWidth);
  const savedDraft = email?.id ? draftSnapshots.get(email.id) : null;
  const [messages, setMessages]       = useState(() => savedDraft?.messages || []);
  const [input, setInput]             = useState(() => savedDraft?.input || '');
  const [workingDraft, setWorkingDraft] = useState(() => savedDraft?.workingDraft || '');
  const workingDraftRef = useRef(savedDraft?.workingDraft || ''); // ref always has latest — survives re-renders
  const [loading, setLoading]         = useState(false);
  const [status, setStatus]           = useState('');
  const [firmSettings, setFirmSettings] = useState(null);
  const [pendingCaseReview, setPendingCaseReview] = useState(false);
  // Added 2026-09-02, on request, real fix: this overlay never saved
  // a single message to ai_messages at all — confirmed directly, two
  // separate real conversations, including an actually sent email,
  // were completely unrecoverable afterward. This ref holds one
  // session id for the lifetime of this overlay instance, so every
  // turn in one draft conversation saves under the same session
  // rather than creating a new one each time.
  const aiSessionIdRef = useRef(savedDraft?.aiSessionId || null);
  // Added 2026-08-27, on request: the quick-reference overlay (the
  // top-bar 'open another page on top of this one' button) was
  // completely inaccessible while drafting — this overlay covers the
  // whole screen, including the top bar it lives in. Reused directly,
  // self-contained (only needs onClose), rendered on top of this
  // overlay when open.
  const [showQuickRef, setShowQuickRef] = useState(false);
  const endRef        = useRef(null);
  const hasAutoRun    = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, loading]);

  // Keep the conversation (see draftSnapshots above).
  useEffect(() => {
    if (!email?.id) return;
    if (!messages.length && !input.trim() && !workingDraft) { draftSnapshots.delete(email.id); return; }
    draftSnapshots.set(email.id, { messages, input, workingDraft, aiSessionId: aiSessionIdRef.current });
  }, [email?.id, messages, input, workingDraft]);
  const forgetDraft = useCallback(() => { if (email?.id) draftSnapshots.delete(email.id); }, [email?.id]);

  // Heartbeat — logs memory every 5s while this overlay is open, so a
  // mid-dictation crash (reported live, no other action involved)
  // leaves a trend leading up to it, not just a single before/after
  // snapshot. Cheap: one small beacon, no processing, no DB write.
  useEffect(() => {
    const interval = setInterval(() => {
      logDiag('heartbeat', { messageCount: messages.length, workingDraftLen: (workingDraft || '').length });
    }, 5000);
    return () => clearInterval(interval);
  }, [messages.length, workingDraft]);

  useEffect(() => {
    sb.from('firm_settings').select('surveyor_name,qualifications,firm_name,trading_name,email,tel,address_line1,address_line2,city,postcode,website,signature_b64,logo_base64,accreditation_b64').limit(1)
      .then(({ data }) => { if (data?.[0]) setFirmSettings(data[0]); });
  }, []);

  // Auto-summary on open disabled — opens blank, user drafts on their own terms

  // 20 Dec 2026: the silent thread read that used to run here (a full Nora call on every Draft open, which had not produced a
  // flag since July) was removed. Emails that need attention are now flagged on arrival by api/cron-flag-emails.js, with no AI.

  const callEly = async (text, threadTextOverride, isAuto = false) => {
    if (loading) return;
    setLoading(true);
    setStatus('Reading the email thread');

    if (!isAuto) {
      setMessages(prev => [...prev, { id: Date.now(), role: 'user', content: text }]);
    } else {
      setMessages([{ id: 0, role: 'system', content: '- Reading ' + ((threadEmails || []).length > 1 ? 'thread (' + (threadEmails || []).length + ' emails)' : 'email') + ' and drafting...' }]);
    }

    // Added 2026-09-02, on request, real fix: this overlay never
    // saved a single message to ai_messages — confirmed directly,
    // two separate real conversations, including an actually sent
    // email, were completely unrecoverable afterward. One session is
    // created on the first real turn and reused for the rest of this
    // overlay's lifetime via aiSessionIdRef. Not awaited inline —
    // fire-and-forget, so a save failure never blocks or delays the
    // actual draft the user is waiting for; errors are only logged.
    if (!isAuto) {
      (async () => {
        try {
          if (!aiSessionIdRef.current) {
            const session = await createAiSession({
              projectId: email?.project_id || null,
              surface: 'inbox_draft',
              mode: 'draft_with_ely',
              title: email?.subject || 'Draft with Nora',
            });
            aiSessionIdRef.current = session?.id || null;
          }
          if (aiSessionIdRef.current) {
            // Fixed 2026-09-02, on direct clarification: earlier
            // today this embedded every intermediate chat turn for
            // semantic search — corrected on request. Only the
            // final, actually-sent email should be reachable by
            // semantic search here, not the drafting back-and-forth
            // that produced it. Saving still happens (real record of
            // what was said), but embedding of these chat messages
            // does not. The sent email itself is embedded separately,
            // already correctly, where it's actually inserted below.
            await saveAiMessage({
              sessionId: aiSessionIdRef.current,
              projectId: email?.project_id || null,
              surface: 'inbox_draft',
              role: 'user',
              content: text,
            });
          }
        } catch (err) {
          console.warn('[DraftWithElyOverlay] user message save failed:', err?.message);
        }
      })();
    }

    try {
      const fullThread = threadTextOverride || ((threadEmails || []).length > 1
        ? [...(threadEmails || [])]
            .sort((a, b) => new Date(a.received_at) - new Date(b.received_at))
            .map(e => `--- ${fmtDate(e.received_at)} | From: ${e.sender_name || e.sender_email} ---\n${stripHtml(e.body || e.body_preview || '')}`)
            .join('\n\n')
        : stripHtml((email || {}).body || (email || {}).body_preview || ''));
      const history = messages
        .filter(m => m.role === 'user' || m.role === 'ely')
        .map(m => ({
          role: m.role === 'ely' ? 'assistant' : 'user',
          content: m.draft
            ? [m.explanation && m.explanation !== m.draft ? m.explanation : '', `<<<DRAFT>>>\n${m.draft}\n<<<END_DRAFT>>>`].filter(Boolean).join('\n\n')
            : (m.content || m.explanation || ''),
        }));

      // Only inject workingDraft if it is a genuine draft body, not a summary/brief
      const safeWorkingDraft = !isAuto && typeof workingDraft === 'string' && workingDraft.trim() ? workingDraft : null;

      const { data: { session: _inboxSession } } = await (sb?.auth.getSession() || Promise.resolve({ data: { session: null } }));
      const contactsForRequest = await getContactsForRequest();
      logDiag('generate_start', {
        fullThreadLen: fullThread.length,
        historyLen: JSON.stringify(history).length,
        promptLen: text.length,
      });
      const res = await fetch('/api/ely-smart', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(_inboxSession?.access_token ? { 'Authorization': `Bearer ${_inboxSession.access_token}` } : {}),
        },
        body: JSON.stringify({
          prompt: text,
          context: { previousDraft: safeWorkingDraft },
          surface: 'inbox_draft',
          mode: 'draft_with_ely',
          workflowStage: 'draft_with_ely',
          projectId: email?.project_id || null,
          project_id: email?.project_id || null,
          chatHistory: isAuto ? [] : history,
          contacts: contactsForRequest,
          emailContext: {
            from: email.sender_name || email.sender_email,
            subject: email.subject,
            threadText: fullThread,
            body: fullThread,
          },
          threadContext: fullThread,
          ...(pendingCaseReview ? {
            case_review_confirmed: true,
            case_review_topic: text,
          } : {}),
          stream_status: true,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const errMsg = errData.error || `HTTP ${res.status}`;
        setMessages(prev => [...prev, { id: Date.now() + 1, role: 'ely', explanation: `Error: ${errMsg}`, draft: null }]);
        return;
      }

      // The server reports what it is doing as it goes; the last line is the reply itself.
      let data;
      try {
        data = /ndjson/.test(res.headers.get('content-type') || '') ? await readProgressReply(res, setStatus) : await res.json();
      } catch (streamErr) {
        setMessages(prev => [...prev, { id: Date.now() + 1, role: 'ely', explanation: `Error: ${streamErr.message}`, draft: null }]);
        return;
      }
      logDiag('generate_response_received', { responseJsonLen: JSON.stringify(data).length });

      // Case review prompt — store pending state, show the question as plain message
      if (data.case_review_prompt) {
        setPendingCaseReview(true);
        setMessages(prev => [...prev, { id: Date.now(), role: 'ely', explanation: data.reply || '', draft: null }]);
        return;
      }

      // Clear case review pending state after confirmed
      if (pendingCaseReview) setPendingCaseReview(false);

      // Fixed 2026-08-07: same root cause as the earlier 'Done.' bugs in
      // ProjectChat.jsx and MainChat.jsx, found in a third file that had
      // never been checked for it. V2 already returns a clean, pre-split
      // draft directly in data.draft — when a request produces a pure
      // draft with no separate commentary, data.reply is correctly empty,
      // but empty string is falsy in JS, so the old `data.reply ||
      // data.replyText || 'Could not generate a draft.'` fallback fired
      // even though a complete, correct draft was sitting in data.draft
      // the whole time. Confirmed live: every failed attempt completed
      // cleanly on the backend (fallback_occurred: false, mode: draft,
      // architecture_version: v2) — this was never a generation failure.
      let reply, draft, explanation;
      const editorialParts = inboxEditorialParts(data);
      if (editorialParts) {
        ({ reply, draft, explanation } = editorialParts);
      } else if (data.draft) {
        draft = data.draft;
        reply = data.reply || '';
        explanation = reply || draft;
      } else {
        reply = data.reply || data.replyText || 'Could not generate a draft.';
        draft = data.documentText || extractDraft(reply);
        explanation = draft
          ? (data.replyText && data.replyText !== reply
            ? data.replyText
            : reply
                .replace(/---[\s\S]*?---/, '')
                .replace(/(?:^|\n)\s*(?:DRAFT REPLY|SUGGESTED DRAFT|SUGGESTED REPLY|DRAFT)\s*:?\s*[\s\S]*$/i, '')
                .trim())
          : reply;
      }

      // Extract missing points from structured response
      const missingPoints = Array.isArray(data.missing_points) && data.missing_points.length > 0
        ? data.missing_points
        : null;

      // Added 2026-09-02, on request — saves the assistant's actual
      // response too, using the same session. Fire-and-forget so it
      // never delays the draft appearing on screen. Deliberately not
      // embedded (corrected on direct clarification): only the
      // final, actually-sent email should be reachable by semantic
      // search, not every intermediate draft iteration that led to it.
      if (aiSessionIdRef.current) {
        // Fixed 2026-09-03, real, confirmed bug found by reviewing
        // this exact session live: explanation falls back to the
        // same value as draft when there's no genuinely separate
        // intro text (explanation = reply || draft, a few lines
        // above) — so whenever a response was just a clean draft
        // with nothing separate to say about it, this concatenated
        // the same content into itself, duplicating the entire
        // draft in what was saved every single time. Now only
        // includes explanation when it's genuinely different text.
        const draftText = typeof draft === 'string' ? draft : (draft?.body || '');
        const hasDistinctExplanation = explanation && draftText && explanation.trim() !== draftText.trim();
        const savedContent = draftText
          ? (hasDistinctExplanation ? `${explanation}\n\n---\n${draftText}\n---` : draftText)
          : (explanation || reply || '');
        saveAiMessage({
          sessionId: aiSessionIdRef.current,
          projectId: email?.project_id || null,
          surface: 'inbox_draft',
          role: 'ely',
          content: savedContent,
        }).catch(err => console.warn('[DraftWithElyOverlay] assistant message save failed:', err?.message));
      }

      const msgId = Date.now() + 1;
      const newMsg = { id: msgId, role: 'ely', explanation: explanation?.trim(), draft, missingPoints, draftOperation: data.draftOperation || null };

      if (isAuto) {
        setMessages([newMsg]);
      } else {
        setMessages(prev => [...prev, newMsg]);
      }

      // Only store as workingDraft if it is an actual email draft body, not a brief/summary
      if (draft && (editorialParts || !isBriefContent(draft))) {
        setWorkingDraft(draft);
        workingDraftRef.current = draft;
        logDiag('draft_ready', { draftLen: (typeof draft === 'string' ? draft : (draft?.body || '')).length });
      }
    } catch (err) {
      console.error('[DraftWithEly] callEly error:', err);
      setMessages(prev => [...prev, {
        id: Date.now() + 1, role: 'ely',
        explanation: 'Could not connect to Nora. Please try again.', draft: null,
      }]);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = ({ text, file } = {}) => {
    const t = (text || input).trim();
    if (!t || loading) return;
    setInput('');
    callEly(t);
  };



  const isHtml = isHtmlEmail(email?.body || '');
  const emailHtml = isHtml ? `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:14px;line-height:1.7;color:#222;margin:16px;padding:0;background:#fff}a{color:#4f7fff}img{max-width:100%}</style></head><body>${email?.body}</body></html>` : null;

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 600,
      background: 'var(--bg2)', display: 'flex', flexDirection: 'column',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '12px 20px', borderBottom: '1px solid var(--border)',
        background: 'var(--bg2)', flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ width: 28, height: 28, borderRadius: '50%', background: 'var(--blue)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13 }}>✨</div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>Draft with Nora</div>
            <div style={{ fontSize: 11, color: 'var(--text3)' }}>{email?.subject}</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            onClick={() => setShowQuickRef(true)}
            title="Open another page on top of this one"
            style={{ width: 32, height: 32, borderRadius: '50%', border: '1px solid var(--border)', background: 'var(--bg)', cursor: 'pointer', fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            🔍
          </button>
          {(workingDraft || messages.some(m => m.role === 'ely' && m.draft)) && (
            <button
              onClick={() => {
                // Use ref first (most reliable), then state, then latest message draft
                const body = workingDraftRef.current
                  || workingDraft
                  || [...messages].reverse().find(m => m.role === 'ely' && m.draft)?.draft
                  || '';
                // Strip Subject line from body before transferring to composer
                const cleanedBody = body.replace(/^Subject\s*:[^\n]+\n*/im, '').trim();
                if (!cleanedBody) { alert('Ask Nora to produce a draft first.'); return; }
                logDiag('use_draft_tapped', { draftLen: cleanedBody.length, source: 'header_button' });
                forgetDraft();
                if (onSendWithDraft) {
                  onSendWithDraft({
                    to: email?.sender_email || '',
                    subject: `Re: ${email?.subject || ''}`,
                    body: cleanedBody,
                  });
                } else if (onUseDraft) {
                  onUseDraft(cleanedBody);
                }
              }}
              style={{
                padding: '7px 18px', borderRadius: 99, border: 'none',
                background: 'var(--blue)', color: '#fff', fontSize: 13,
                fontWeight: 600, cursor: 'pointer',
              }}
            >
              ↩ Send this email
            </button>
          )}
          {messages.length > 0 && !showQuickRef && (
            <button
              onClick={() => {
                if (!window.confirm('Start over? This clears the conversation with Nora for this email.')) return;
                forgetDraft(); setMessages([]); setInput(''); setWorkingDraft(''); workingDraftRef.current = ''; aiSessionIdRef.current = null;
              }}
              style={{ background: 'none', border: 'none', color: 'var(--text3)', fontSize: 12, cursor: 'pointer' }}
            >Start over</button>
          )}
          {/* While another page is open on top, this close is taken away so it can never be pressed by mistake. */}
          {!showQuickRef && (
            <button onClick={onClose} title="Close Draft with Nora (your conversation is kept)" style={{ background: 'none', border: 'none', color: 'var(--text3)', fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>×</button>
          )}
        </div>
      </div>

      {/* Body — split screen on desktop, full screen chat on mobile */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

        {/* LEFT — original email — not rendered at all on mobile, not just hidden.
            Fixed 2026-10-02, on request - real, confirmed cause of "Aw, Snap!"
            crashes on mobile Chrome in this overlay: this pane was only ever
            CSS-hidden (display:none/width:0) on mobile, but the iframe inside
            it was still unconditionally mounted - browsers still fully load
            and parse a hidden iframe's srcDoc, including any images it
            references. Confirmed against real data: some email bodies on
            this account run past 1.7MB of raw HTML. Loading that into an
            invisible iframe for no visual benefit at all on a phone is pure
            waste, and mobile Chrome's per-tab memory budget is far smaller
            than desktop's - exactly why this never showed up there. Now the
            whole pane, iframe included, simply isn't rendered on mobile. */}
        {!isMobile && (
          <div style={{
            width: '50%',
            display: 'flex',
            flexDirection: 'column',
            borderRight: '1px solid var(--border)',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '12px 18px', borderBottom: '1px solid var(--border)',
              background: 'var(--bg3)', flexShrink: 0,
            }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{email?.subject}</div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                {email?.sender_name || email?.sender_email}
                {email?.received_at && ` · ${fmtDate(email.received_at)}`}
              </div>
            </div>
            <div style={{ flex: 1, overflow: 'hidden', background: isHtml ? '#fff' : 'transparent' }}>
              {isHtml
                ? <iframe srcDoc={emailHtml} sandbox="allow-same-origin allow-popups" style={{ width: '100%', height: '100%', border: 'none' }} title="email-content" />
                : <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', fontSize: 13.5, color: 'var(--text)', lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>
                    {stripHtml(email?.body || email?.body_preview || '')}
                  </div>
              }
            </div>
          </div>
        )}

        {/* RIGHT — Ely collaboration — full width on mobile */}
        <div style={{ width: isMobile ? '100%' : '50%', display: 'flex', flexDirection: 'column', background: 'var(--bg3)', overflow: 'hidden' }}>

          {/* Messages */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {messages.map(msg => (
              <div key={msg.id}>
                {msg.role === 'user' && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                    <div style={{ maxWidth: '88%', background: 'var(--blue)', color: '#fff', padding: '9px 13px', borderRadius: '12px 12px 4px 12px', fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', userSelect: 'text', WebkitUserSelect: 'text' }}>
                      {msg.content}
                    </div>
                    <button type="button" onClick={async () => { showToast((await copyToClipboard(msg.content || '')) ? 'Copied' : 'Could not copy'); }}
                      style={{ border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', borderRadius: 99, padding: '4px 12px', fontSize: 11.5, cursor: 'pointer', fontWeight: 500, marginTop: 7 }}>
                      Copy
                    </button>
                  </div>
                )}
                {msg.role === 'system' && (
                  <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', padding: '9px 13px', borderRadius: 10, fontSize: 12, color: 'var(--text3)' }}>
                    {msg.content}
                  </div>
                )}
                {msg.role === 'ely' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {msg.explanation && msg.explanation.length > 5 && !msg.draft && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
                        <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', padding: '10px 13px', borderRadius: 10, fontSize: 13, color: 'var(--text2)', lineHeight: 1.65 }}>
                          {msg.explanation}
                        </div>
                        {/* Added 2026-08-31, on request: this surface
                            already had a Play button for a generated
                            draft, but not for a plain explanatory
                            response — exactly the gap reported. */}
                        <ReplyActions text={msg.explanation} />
                      </div>
                    )}
                    {msg.draft && (
                      <div style={{ background: 'var(--blue-bg)', border: '1px solid var(--blue)', borderRadius: 10, overflow: 'hidden' }}>
                        <div style={{ padding: '6px 12px', borderBottom: '1px solid var(--blue)', background: 'rgba(79,127,255,0.1)' }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--blue)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Draft reply</span>
                        </div>
                        <div style={{ padding: '10px 13px', fontSize: 13, color: 'var(--text)', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{msg.draft}</div>
                        <div style={{ padding: '8px 12px', borderTop: '1px solid var(--blue)', background: 'rgba(79,127,255,0.05)', display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                          <ReplyActions inline text={msg.draft} onCopy={() => { logDiag('copy_draft_tapped', { draftLen: (msg.draft || '').length }); return navigator.clipboard.writeText(msg.draft); }} />
                          <button onClick={() => {
                            logDiag('use_draft_tapped', { draftLen: (msg.draft || '').length, source: 'inline_button' });
                            workingDraftRef.current = msg.draft;
                            setWorkingDraft(msg.draft);
                            const htmlDraft = msg.draft && !msg.draft.trim().startsWith('<')
                              ? toHtml(msg.draft, { gap: null })
                              : msg.draft || '';
                            forgetDraft();
                            if (onSendWithDraft) {
                            onSendWithDraft({ to: email?.sender_email || '', subject: `Re: ${email?.subject || ''}`, body: htmlDraft });
                          } else if (onUseDraft) {
                            onUseDraft(htmlDraft);
                          }
                          }}
                            style={{ padding: '4px 12px', borderRadius: 99, fontSize: 12, border: 'none', background: 'var(--blue)', color: '#fff', cursor: 'pointer', fontWeight: 600 }}>
                            ↩ Send this
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Nora's note about the draft (what is missing, points to check) goes in its own bubble after the draft.
                        Until 22 Dec 2026 it was hidden whenever a draft existed, so "tell me if anything is missing" was never shown. */}
                    {msg.draft && msg.explanation && msg.explanation.trim().length > 5 && msg.explanation.trim() !== String(msg.draft).trim() && (
                      <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', padding: '10px 13px', borderRadius: 10, fontSize: 13, color: 'var(--text)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Nora's note</div>
                        {msg.explanation}
                      </div>
                    )}

                    {/* Still to address — missing points from incoming email */}
                    {msg.missingPoints && msg.missingPoints.length > 0 && (
                      <div style={{ marginTop: 8, padding: '10px 13px', background: 'var(--bg3)', borderRadius: 10, border: '1px solid var(--border)' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
                          Still to address
                        </div>
                        {msg.missingPoints.map((point, i) => (
                          <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 5, fontSize: 13, color: 'var(--text)', lineHeight: 1.5 }}>
                            <span style={{ flexShrink: 0, color: 'var(--text3)' }}>•</span>
                            <span>{point}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            {loading && <NoraTyping status={status} />}
            <div ref={endRef} />
          </div>

          {/* Quick suggestions — only before first exchange */}
          {messages.length <= 1 && !loading && (
            <div style={{ padding: '8px 14px', display: 'flex', flexWrap: 'wrap', gap: 6, borderTop: '1px solid var(--border)' }}>
              {['Make it firmer', 'Make it shorter', 'Add more context', 'Produce a final amendment list', 'Ignore the last point'].map(s => (
                <button key={s} onClick={() => { setInput(s); }}
                  style={{ padding: '4px 11px', borderRadius: 99, fontSize: 11.5, cursor: 'pointer', border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)' }}>
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Input row — unified ChatInputBar */}
          <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', background: 'var(--bg2)' }}>
            <ChatInputBar
              value={input}
              onChange={setInput}
              onSend={handleSend}
              placeholder="Ask Nora to adjust, change tone, add a point…"
              disabled={loading}
              loading={loading}
              liveDictation
            />
          </div>

          {/* CSS for voice button and pulse */}
          <style>{`
            .voice-btn { transition: color 0.15s; }
            .voice-btn.listening, .voice-btn.recording { color: #ef4444 !important; }
            .voice-btn:hover { color: #6b7280 !important; }
            .voice-btn.listening:hover { color: #dc2626 !important; }
          `}</style>
        </div>
      </div>
      {showQuickRef && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 700 }}>
          <QuickRefOverlay onClose={() => setShowQuickRef(false)} />
        </div>
      )}
    </div>
  );
}

// ── Reply Overlay ─────────────────────────────────────────────────────────────
function ReplyOverlay({ email, mode, threadEmails, onSend, onClose, prefillBody, prefillTo, prefillSubject }) {
  const { state } = useApp();
  const isForward = mode === 'forward';
  const [to, setTo]           = useState(isForward ? (prefillTo || '') : (prefillTo || email?.sender_email || ''));
  const [cc, setCc]           = useState(mode === 'replyAll'
    ? (() => {
        // Build CC list from all recipients — exclude sender and own email only
        // Fixed 2026-09-17: previously a hardcoded list of three
        // addresses (help@sq1consulting.co.uk, itzik@sq1consulting.co.uk,
        // the owner's personal Gmail account) — same class of bug as the
        // SOC/OneDrive/useEly fixes. For any other user, none of
        // their own addresses were ever excluded from reply-all CC,
        // so they'd end up CC'ing themselves. Now uses the actual
        // logged-in user.
        const ownEmails = [state.currentUser?.email].filter(Boolean).map(e => e.toLowerCase());
        const senderEmail = (email?.sender_email || email?.from_email || '').toLowerCase();
        // Parse recipients — cc_emails can be string, array, or null
        const parseCCField = (field) => {
          if (!field) return [];
          if (Array.isArray(field)) return field.map(r => r.email || r).filter(Boolean);
          if (typeof field === 'string') return field.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
          return [];
        };
        const allRecipients = [
          ...(Array.isArray(email?.to_emails) ? email.to_emails.map(r => r.email || r) : [email?.to_email].filter(Boolean)),
          ...parseCCField(email?.cc_emails),
        ];
        return allRecipients
          .filter(e => {
            const lower = (e || '').toLowerCase();
            return lower
              && lower !== senderEmail
              && !ownEmails.includes(lower);
          })
          .filter((e, i, arr) => arr.indexOf(e) === i) // dedupe
          .join(', ');
      })()
    : '');
  const [subject, setSubject] = useState(prefillSubject || `${isForward ? 'Fwd' : 'Re'}: ${(email?.subject || '').replace(/^(Re|Fwd):\s*/i, '').trim()}`);
  // Added 2026-09-03, on request, real, confirmed gap: To/CC here
  // rendered through a completely generic input with no search or
  // suggestions at all — this functionality never existed on this
  // screen, unlike the separate compose-new-email screen. Reused
  // the same, already-correct pattern from there (search only the
  // in-progress fragment after the last comma; clicking a
  // suggestion replaces only that fragment, keeping what's already
  // typed).
  const [toSuggestions, setToSuggestions] = useState([]);
  const [ccSuggestions, setCcSuggestions] = useState([]);
  const handleRecipientInput = async (val, setField, setSuggestions) => {
    setField(val);
    const q = val.trim();
    if (!q) { setSuggestions([]); return; }
    const lastPart = q.split(/[,;]/).pop().trim();
    if (lastPart.length < 2) { setSuggestions([]); return; }
    const { data } = await sb.rpc('search_email_contacts', {
      search_query: lastPart,
      p_project_id: null,
      p_user_id: null,
    });
    setSuggestions((data || []).slice(0, 8).map(r => ({ name: r.name, email: r.email })));
  };
  const addRecipientSuggestion = (email, currentVal, setField, setSuggestions) => {
    // Fixed 2026-09-08, same real bug as EmailComposer.jsx's own
    // addToSuggestion/addCcSuggestion.
    const parts = currentVal.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) parts.push(email);
    else parts[parts.length - 1] = email;
    setField(parts.join(', '));
    setSuggestions([]);
  };
  const forwardQuote = isForward ? (
    '<br><br>---------- Forwarded message ----------<br>' +
    'From: ' + (email?.sender_name || email?.sender_email || '') + '<br>' +
    'Date: ' + (email?.received_at ? new Date(email.received_at).toLocaleDateString('en-GB', {weekday:'long',day:'numeric',month:'long',year:'numeric'}) : '') + '<br>' +
    'Subject: ' + (email?.subject || '') + '<br><br>' +
    stripEmbeddedImagesFromQuote(email?.body || email?.body_preview || '')
  ) : '';
  const [body, setBody]       = useState(toHtml(prefillBody) || forwardQuote);
  const [showEly, setShowEly] = useState(false);
  const [sending, setSending] = useState(false);
  const [includeSignature, setIncludeSignature] = useState(true);
  const [createTask, setCreateTask]             = useState(false);
  const [firmSettings, setFirmSettings]         = useState(null);
  const [attachments, setAttachments]           = useState([]);
  // Forward: the original email's attachments are loaded in automatically
  // (added 2026-10-16 - they used to be silently dropped). Each one is
  // 'loading', loaded (moves into `attachments`), or 'failed' with a reason.
  const [forwardLoad, setForwardLoad]             = useState([]);
  const [showFilePicker, setShowFilePicker]       = useState(false);
  const [threadOpen, setThreadOpen]               = useState(false);
  const replyPreview = React.useMemo(() => {
    const raw = email?.body || email?.body_preview || '';
    return { text: previewText(raw, 400), more: raw.length > 400 };
  }, [email?.id]);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isForward || !email?.id || !sb) return;
    let cancelled = false;
    (async () => {
      const { data: rows } = await sb.from('email_attachments')
        .select('id, filename')
        .eq('email_id', email.id)
        .or('is_inline.is.null,is_inline.eq.false')
        .not('attachment_external_id', 'is', null);
      if (cancelled || !rows?.length) return;
      setForwardLoad(rows.map(r => ({ id: r.id, name: r.filename, status: 'loading' })));
      for (const row of rows) {
        let result;
        try {
          const resp = await fetch('/api/forward-attachment', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: state.currentUser?.email || state.currentUser?.id, user_uuid: state.currentUser?.id || null, attachment_id: row.id }),
          });
          const d = await resp.json().catch(() => ({}));
          result = resp.ok ? { ok: true, file: d } : { ok: false, error: d.error || `Failed (${resp.status})` };
        } catch (e) { result = { ok: false, error: e.message || 'Network error' }; }
        if (cancelled) return;
        if (result.ok) setAttachments(prev => [...prev, result.file]);
        setForwardLoad(prev => prev.map(f => f.id === row.id ? { ...f, status: result.ok ? 'done' : 'failed', error: result.error } : f));
      }
    })();
    return () => { cancelled = true; };
  }, [isForward, email?.id]);

  useEffect(() => {
    sb.from('firm_settings').select('surveyor_name,qualifications,firm_name,trading_name,email,tel,address_line1,address_line2,city,postcode,website,signature_b64,logo_base64,accreditation_b64').limit(1)
      .then(({ data }) => { if (data?.[0]) setFirmSettings(data[0]); });
  }, []);

  useEffect(() => {
    if (prefillTo) setTo(prefillTo);
    if (prefillSubject) setSubject(prefillSubject);
    if (typeof prefillBody === 'string' && prefillBody.trim()) setBody(toHtml(prefillBody));
  }, [prefillBody, prefillTo, prefillSubject]);

  const signatureHtml = firmSettings ? buildFirmSignatureHTML(firmSettings) : '';

  const handleSend = async () => {
    const htmlBody = bodyEditorRef.current?.innerHTML || body;
    if (!to.trim() || !htmlBody.trim()) return;
    logDiag('send_tapped', {
      htmlBodyLen: htmlBody.length,
      attachmentCount: attachments.length,
      attachmentsTotalLen: attachments.reduce((sum, a) => sum + (a.base64?.length || 0), 0),
    });
    setSending(true);
    try {
      // Build the quoted thread/forward content
      const quoteOne = (m) => {
        const dateStr = m.received_at
          ? new Date(m.received_at).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
          : '';
        const fromStr = m.sender_name
          ? `${m.sender_name}${m.sender_email ? ` <${m.sender_email}>` : ''}`
          : (m.sender_email || 'Unknown sender');
        return `<div style="border-left: 2px solid #ccc; padding-left: 12px; margin-top: 16px; color: #555;">`
          + `On ${dateStr}, ${fromStr} wrote:<br>`
          + stripEmbeddedImagesFromQuote(m.body || m.body_preview || '')
          + `</div>`;
      };
      // The email being answered is quoted in full. Earlier emails in the same thread follow it, unless the
      // email being answered already carries them in its own quoted text, so nothing is lost and nothing repeats.
      const plain = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      const quotedThread = (!isForward && email) ? (() => {
        const base = plain(email.body || email.body_preview || '');
        const cutoff = new Date(email.received_at || 0).getTime();
        const earlier = (threadEmails || [])
          .filter(m => m.id !== email.id && new Date(m.received_at || 0).getTime() < cutoff)
          .sort((a, b) => new Date(b.received_at || 0) - new Date(a.received_at || 0))
          .filter(m => {
            const probe = plain(m.body || m.body_preview || '').slice(0, 80);
            return probe.length < 20 || !base.includes(probe);
          });
        return '<br><br>' + [email, ...earlier].map(quoteOne).join('');
      })() : '';

      // Signature goes ABOVE quoted content (after user's reply text, before the original email)
      const signatureBlock = includeSignature && signatureHtml ? `<br><br>${signatureHtml}` : '';
      const outgoingBody = htmlBody + signatureBlock + quotedThread;
      logDiag('send_body_assembled', { outgoingBodyLen: outgoingBody.length, quotedThreadLen: quotedThread.length });

      await onSend({ to, cc, subject, body: outgoingBody, replyToId: email?.id, includeSignature, createTask, attachments });
      logDiag('send_done', {});
      setSending(false);
      onClose();
    } catch (err) {
      setSending(false);
      alert(err.message || 'Could not send email. Please try again.');
    }
  };

  const handleElyDraft = (draft, close = false) => {
    logDiag('handleElyDraft_start', { draftType: typeof draft, rawLen: (typeof draft === 'string' ? draft : draft?.body || '').length });
    // Strip Subject line, clean sign-off, convert to HTML with paragraph spacing
    let raw = typeof draft === 'string' ? draft : draft?.body || '';
    // Strip Subject: line if present
    raw = raw.replace(/^Subject\s*:[^\n]+\n*/im, '').trim();
    // Strip name after Kind regards
    raw = raw.replace(/(Kind regards,?\s*)\n[\s\S]{0,50}$/i, 'Kind regards,');
    raw = raw.replace(/\n(Best regards|Best|Regards|Cheers|Warm regards),?[\s\S]{0,80}$/i, '\n\nKind regards,');
    const html = raw && !raw.trim().startsWith('<')
      ? toHtml(raw)
      : raw || '';
    setBody(html);
    if (bodyEditorRef.current) {
      bodyEditorRef.current.innerHTML = html;
    }
    logDiag('handleElyDraft_done', { htmlLen: html.length });
    if (close) setShowEly(false);
  };

  const handleAttachFile = (e) => {
    const files = Array.from(e.target.files || []);
    const readers = files.map(file => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, base64: reader.result.split(',')[1] });
      reader.readAsDataURL(file);
    }));
    Promise.all(readers).then(fileData => {
      setAttachments(prev => [...prev, ...fileData]);
    });
    e.target.value = ''; // reset so same file can be re-added
  };

  const removeAttachment = (idx) => setAttachments(prev => prev.filter((_, i) => i !== idx));

  const [showFormatBar, setShowFormatBar] = useState(false);
  const bodyEditorRef = useRef(null);
  // UK spelling underlines and auto-capitals in the reply box (see useComposerSpell.jsx).
  const spellMenu = useComposerSpell(bodyEditorRef);
  const inp = { width: '100%', padding: '8px 12px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', outline: 'none', boxSizing: 'border-box' };

  useEffect(() => {
    if (bodyEditorRef.current && prefillBody) {
      logDiag('replyoverlay_prefill_sync_start', { prefillBodyLen: (prefillBody || '').length });
      const html = toHtml(prefillBody);
      bodyEditorRef.current.innerHTML = html;
      setBody(html);
      logDiag('replyoverlay_prefill_sync_done', { htmlLen: html.length });
    }
  }, [prefillBody]);

  // Heartbeat while the composer itself is open and settled — covers
  // the gap between a draft arriving and the Send tap, which showed up
  // as a real gap with no events at all in a live reproduction: last
  // signal was draft_ready, nothing at all afterward, not even the
  // Send button's own first line. This should catch whatever happens
  // in that window on the next occurrence.
  useEffect(() => {
    const interval = setInterval(() => {
      logDiag('composer_heartbeat', { bodyLen: (body || '').length, attachmentCount: attachments.length });
    }, 5000);
    return () => clearInterval(interval);
  }, [body, attachments.length]);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 600, display: 'flex', alignItems: 'stretch', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 1300, margin: '10px 16px', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 20, display: 'flex', overflow: 'hidden', boxShadow: '0 24px 80px rgba(0,0,0,0.35)' }}>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{mode === 'forward' ? '→ Forward' : mode === 'replyAll' ? '↩↩ Reply All' : '↩ Reply'}</div>
              {/* Format button */}
              <button
                onClick={() => setShowFormatBar(f => !f)}
                title="Text formatting"
                style={{
                  width: 26, height: 26, borderRadius: '50%',
                  background: showFormatBar ? 'var(--blue)' : 'var(--bg3)',
                  color: showFormatBar ? '#fff' : 'var(--text2)',
                  border: '1px solid var(--border)',
                  fontSize: 12, fontWeight: 700, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >A</button>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              
              <button onClick={onClose} style={{ background: 'none', border: 'none', color: 'var(--text3)', fontSize: 20, cursor: 'pointer' }}>✕</button>
            </div>
          </div>

          {/* Formatting toolbar — shown when A is tapped */}
          {showFormatBar && (
            <div style={{
              display: 'flex', flexWrap: 'wrap', gap: 4, padding: '6px 16px',
              borderBottom: '1px solid var(--border)', background: 'var(--bg3)',
            }}>
              {[['bold','B','700'],['italic','I','400'],['underline','U','400']].map(([cmd,label,fw]) => (
                <button key={cmd} type="button"
                  onMouseDown={e => { e.preventDefault(); document.execCommand(cmd); bodyEditorRef.current?.focus(); }}
                  style={{ padding: '3px 8px', border: '1px solid var(--border)', borderRadius: 4, background: 'var(--bg)', cursor: 'pointer', fontWeight: fw, fontStyle: cmd==='italic'?'italic':'normal', textDecoration: cmd==='underline'?'underline':'none', fontSize: 13, minWidth: 28 }}
                >{label}</button>
              ))}
              <div style={{ width: 1, background: 'var(--border)', margin: '2px 2px' }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                <span style={{ fontSize: 11, color: 'var(--text3)' }}>A</span>
                <input type="color" defaultValue="#1d4ed8"
                  onInput={e => { document.execCommand('foreColor', false, e.target.value); bodyEditorRef.current?.focus(); }}
                  style={{ width: 24, height: 22, padding: 0, border: '1px solid var(--border)', borderRadius: 3, cursor: 'pointer' }}
                  title="Text colour"
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                <span style={{ fontSize: 11, color: 'var(--text3)' }}>H</span>
                <input type="color" defaultValue="#fef08a"
                  onInput={e => { document.execCommand('hiliteColor', false, e.target.value); bodyEditorRef.current?.focus(); }}
                  style={{ width: 24, height: 22, padding: 0, border: '1px solid var(--border)', borderRadius: 3, cursor: 'pointer' }}
                  title="Highlight"
                />
              </div>
              <div style={{ width: 1, background: 'var(--border)', margin: '2px 2px' }} />
              <select defaultValue="3"
                onChange={e => { document.execCommand('fontSize', false, e.target.value); bodyEditorRef.current?.focus(); }}
                style={{ padding: '2px 4px', border: '1px solid var(--border)', borderRadius: 4, background: 'var(--bg)', fontSize: 12, cursor: 'pointer' }}
              >
                <option value="1">Small</option>
                <option value="3">Normal</option>
                <option value="4">Large</option>
                <option value="5">Larger</option>
              </select>
              <div style={{ width: 1, background: 'var(--border)', margin: '2px 2px' }} />
              <button type="button" onMouseDown={e => { e.preventDefault(); document.execCommand('removeFormat'); bodyEditorRef.current?.focus(); }}
                style={{ padding: '3px 7px', border: '1px solid var(--border)', borderRadius: 4, background: 'var(--bg)', cursor: 'pointer', fontSize: 11, color: 'var(--text3)' }}>✕ fmt</button>
            </div>
          )}
          <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ padding: '10px 14px', background: 'var(--bg3)', borderRadius: 10, border: '1px solid var(--border)', marginBottom: 4 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>Replying to</div>
              <div style={{ fontSize: 12.5, color: 'var(--text2)' }}>
                <span style={{ fontWeight: 600, color: 'var(--text)' }}>{email?.sender_name || email?.sender_email}</span>
                {' · '}{fmtDate(email?.received_at)}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>{email?.subject}</div>
            </div>
            {[{ label: 'To', val: to, set: setTo, suggestions: toSuggestions, setSuggestions: setToSuggestions }, { label: 'CC', val: cc, set: setCc, suggestions: ccSuggestions, setSuggestions: setCcSuggestions }, { label: 'Subject', val: subject, set: setSubject, suggestions: null }].map(({ label, val, set, suggestions, setSuggestions }) => (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 10, position: 'relative' }}>
                <div style={{ width: 52, fontSize: 12, fontWeight: 600, color: 'var(--text3)', flexShrink: 0, textAlign: 'right' }}>{label}</div>
                {setSuggestions ? (
                  <input
                    value={val}
                    onChange={e => handleRecipientInput(e.target.value, set, setSuggestions)}
                    onBlur={() => setTimeout(() => setSuggestions([]), 200)}
                    placeholder="Name or email address — separate multiple with a comma"
                    autoComplete="off"
                    style={{ ...inp }}
                  />
                ) : (
                  <input value={val} onChange={e => set(e.target.value)} style={{ ...inp }} />
                )}
                {suggestions?.length > 0 && (
                  <div style={{ position: 'absolute', top: '100%', left: 62, right: 0, zIndex: 200, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 'var(--r)', maxHeight: 180, overflowY: 'auto', boxShadow: 'var(--shadow)' }}>
                    {suggestions.map((c, i) => (
                      <div
                        key={i}
                        style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 12.5, borderBottom: '1px solid var(--border)' }}
                        onMouseEnter={e => e.currentTarget.style.background = 'var(--bg4)'}
                        onMouseLeave={e => e.currentTarget.style.background = ''}
                        onMouseDown={(e) => { e.preventDefault(); addRecipientSuggestion(c.email, val, set, setSuggestions); }}
                      >
                        <strong>{c.name || c.email}</strong>
                        {c.name && <div style={{ fontSize: 10.5, color: 'var(--text3)' }}>{c.email}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flex: 1 }}>
              <div style={{ width: 52, fontSize: 12, fontWeight: 600, color: 'var(--text3)', flexShrink: 0, textAlign: 'right', paddingTop: 8 }}>Body</div>
              <div
                ref={bodyEditorRef}
                contentEditable
                spellCheck={false}
                suppressContentEditableWarning
                onInput={e => setBody(e.currentTarget.innerHTML)}
                data-placeholder="Type your reply here, or use ✨ Draft with Nora…"
                style={{
                  flex: 1, minHeight: 320, padding: '8px 12px',
                  fontSize: 13, background: '#fff',
                  border: '1px solid var(--border)', borderRadius: 8,
                  color: '#000', outline: 'none',
                  lineHeight: 1.7, overflowY: 'auto',
                  fontFamily: 'inherit',
                }}
              />
              {spellMenu}
            </div>

            {/* Quoted email preview (what you're replying to or forwarding) */}
            {email && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 12 }}>
                <div style={{ width: 52, fontSize: 12, fontWeight: 600, color: 'var(--text3)', flexShrink: 0, textAlign: 'right', paddingTop: 8 }}>
                  {isForward ? 'Forward' : 'Reply to'}
                </div>
                <div style={{ flex: 1, background: 'var(--bg3)', borderRadius: 8, border: '1px solid var(--border)', padding: '12px', fontSize: 12, color: 'var(--text)', lineHeight: 1.6, maxHeight: 240, overflowY: 'auto' }}>
                  <div style={{ marginBottom: 8, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 600, marginBottom: 2 }}>
                      {email.sender_name || email.sender_email}
                    </div>
                    {email.sender_email && email.sender_name && (
                      <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 4 }}>
                        &lt;{email.sender_email}&gt;
                      </div>
                    )}
                    {email.received_at && (
                      <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 4 }}>
                        {new Date(email.received_at).toLocaleString('en-GB', { 
                          day: 'numeric', month: 'long', year: 'numeric', 
                          hour: '2-digit', minute: '2-digit' 
                        })}
                      </div>
                    )}
                    {(email.to_emails || email.to_email || email.cc_emails) && (
                      <div style={{ fontSize: 11, color: 'var(--text3)' }}>
                        <span style={{ fontWeight: 500 }}>To: </span>
                        {[
                          ...(Array.isArray(email.to_emails) ? email.to_emails.map(r => typeof r === 'string' ? r : r.email) : [email.to_email].filter(Boolean)),
                          ...(email.cc_emails ? (Array.isArray(email.cc_emails) ? email.cc_emails.map(r => typeof r === 'string' ? r : r.email) : email.cc_emails.split(',').map(e => e.trim())) : [])
                        ].filter(Boolean).join(', ')}
                      </div>
                    )}
                  </div>
                  <div style={{ fontWeight: 600, marginBottom: 6 }}>{email.subject}</div>
                  <div style={{ whiteSpace: 'pre-wrap', color: 'var(--text3)' }}>
                    {replyPreview.text}
                    {replyPreview.more && '…'}
                  </div>
                </div>
              </div>
            )}
            {firmSettings && includeSignature && signatureHtml && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <div style={{ width: 52, flexShrink: 0 }} />
                <div
                  style={{ flex: 1, padding: '8px 12px', background: '#fff', borderRadius: 8, border: '1px solid var(--border)', fontSize: 11, color: 'var(--text3)', lineHeight: 1.5, maxHeight: 60, overflow: 'hidden', opacity: 0.7 }}
                  dangerouslySetInnerHTML={{ __html: signatureHtml }}
                />
              </div>
            )}
            {threadEmails.length > 1 && (
              <details style={{ marginTop: 4 }} onToggle={e => setThreadOpen(e.currentTarget.open)}>
                <summary style={{ fontSize: 12, color: 'var(--text3)', cursor: 'pointer', userSelect: 'none' }}>Show thread ({threadEmails.length} emails)</summary>
                <div style={{ marginTop: 8, padding: '10px 14px', background: 'var(--bg3)', borderRadius: 10, border: '1px solid var(--border)' }}>
                  {threadOpen && [...threadEmails].sort((a, b) => new Date(b.received_at) - new Date(a.received_at)).map((e, i) => (
                    <div key={e.id} style={{ paddingBottom: 10, marginBottom: 10, borderBottom: i < threadEmails.length - 1 ? '1px solid var(--border)' : 'none' }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text2)', marginBottom: 2 }}>{e.sender_name || e.sender_email} · {fmtDate(e.received_at)}</div>
                      <div style={{ fontSize: 12, color: 'var(--text3)', lineHeight: 1.5 }}>{previewText(e.body || e.body_preview || '', 200)}…</div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
          {/* Signature + checkboxes + attach */}
          <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', flexShrink: 0 }}>

            {/* Checkboxes */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', userSelect: 'none' }}>
                <input type="checkbox" checked={includeSignature} onChange={e => setIncludeSignature(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--blue)' }} />
                Include signature
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer', userSelect: 'none' }}>
                <input type="checkbox" checked={createTask} onChange={e => setCreateTask(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--blue)' }} />
                Create follow-up task
                <span style={{ fontSize: 11.5, color: 'var(--text3)' }}>Default due date: 10 days</span>
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 99, background: email?.project_id ? 'var(--blue-bg)' : 'var(--bg3)', color: email?.project_id ? 'var(--blue)' : 'var(--text3)', border: email?.project_id ? 'none' : '1px solid var(--border)' }}>
                  {email?.project_id ? 'Project linked' : 'No project'}
                </span>
              </label>
            </div>

            {/* Attachments list */}
            {attachments.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                {attachments.map((att, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 10px', background: 'var(--bg3)', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12 }}>
                    <span>📎 {att.name}</span>
                    <span style={{ color: 'var(--text3)', fontSize: 11 }}>({Math.round(att.size/1024)}kb)</span>
                    <button onClick={() => removeAttachment(i)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)', fontSize: 15, padding: '0 2px', lineHeight: 1 }}>×</button>
                  </div>
                ))}
              </div>
            )}

            {isForward && forwardLoad.some(f => f.status !== 'done') && (
              <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 3 }}>
                {forwardLoad.filter(f => f.status !== 'done').map(f => (
                  <div key={f.id} style={{ color: f.status === 'failed' ? '#c0392b' : 'var(--text3)' }}>
                    {f.status === 'loading' ? `⏳ Adding ${f.name}…` : `⚠️ ${f.name} was not attached: ${f.error}`}
                  </div>
                ))}
              </div>
            )}
            {showFilePicker && <ProjectFilePicker projectId={email?.project_id || null} onAttach={(files) => setAttachments(prev => [...prev, ...files])} onClose={() => setShowFilePicker(false)} />}
            {/* Footer buttons — two rows on mobile */}
            <input ref={fileInputRef} type="file" multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.xlsx,.xls" style={{ display: 'none' }} onChange={handleAttachFile} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {/* Row 1: Attach + Draft with Nora */}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => fileInputRef.current?.click()} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg3)', fontSize: 13, cursor: 'pointer', color: 'var(--text2)' }}>
                  📎 Attach
                </button>
                <button onClick={() => setShowFilePicker(true)} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '8px 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg3)', fontSize: 13, cursor: 'pointer', color: 'var(--text2)' }}>
                  📁 Project files
                </button>
                {!showEly && (
                  <button onClick={() => setShowEly(true)} style={{ flex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '8px 12px', borderRadius: 10, background: '#7c5cf0', color: '#fff', border: 'none', fontSize: 13, cursor: 'pointer', fontWeight: 600 }}>
                    <PulseDots /> Draft with Nora
                  </button>
                )}
              </div>
              {/* Row 2: Cancel + Send */}
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={onClose} style={{ flex: 1, padding: '10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg3)', fontSize: 13, cursor: 'pointer', color: 'var(--text2)', fontWeight: 500 }}>
                  Cancel
                </button>
                <button onClick={handleSend} disabled={sending || !body.trim() || !to.trim() || forwardLoad.some(f => f.status === 'loading')} style={{ flex: 2, padding: '10px', borderRadius: 10, background: sending || !body.trim() || !to.trim() ? 'var(--bg3)' : 'var(--blue)', color: sending || !body.trim() || !to.trim() ? 'var(--text3)' : '#fff', border: 'none', fontSize: 13, cursor: 'pointer', fontWeight: 600 }}>
                  {sending ? 'Sending…' : '↩ Send reply'}
                </button>
              </div>
            </div>
          </div>
        </div>
        {showEly && (
          <DraftWithElyOverlay
            email={email}
            threadEmails={threadEmails}
            onUseDraft={(draft) => handleElyDraft(draft, true)}
            onClose={() => setShowEly(false)}
          />
        )}
      </div>
    </div>
  );
}

// ── Email row card ────────────────────────────────────────────────────────────
function EmailRow({ email, selected, checked, onSelect, onCheck, onDelete, onToggleNoReply, hasDraft }) {
  const unread  = !email.is_read;
  const replied = email.is_replied;
  const flagged = email.flagged;
  const autoResponded = email.ai_auto_responded;
  const hasAtt  = !!email.has_attachments;
  const cat     = email.ai_category;
  const catColour = { damage_claim: '#ef4444', urgent: '#ef4444', consent: '#22c55e', dissent: '#ef4444', legal: '#f59e0b' }[cat?.toLowerCase()] || null;

  return (
    <div style={{ margin: '5px 10px', position: 'relative' }}>
      <div onClick={() => onSelect(email)} style={{
        background: selected ? 'var(--blue-bg)' : unread ? 'var(--mail-unread-bg, var(--bg2))' : 'var(--bg3)',
        border: `1px solid ${selected ? 'var(--blue)' : 'var(--border)'}`,
        borderRadius: 14, padding: '10px 12px 10px 36px',
        cursor: 'pointer', transition: 'border-color 0.12s',
        boxShadow: unread ? '0 1px 5px rgba(0,0,0,0.07)' : 'none',
      }}
        onMouseEnter={e => { if (!selected) e.currentTarget.style.borderColor = 'var(--border2)'; }}
        onMouseLeave={e => { if (!selected) e.currentTarget.style.borderColor = 'var(--border)'; }}
      >
        <div onClick={e => { e.stopPropagation(); onCheck(email.id); }} style={{
          position: 'absolute', left: 10, top: 13, width: 16, height: 16, borderRadius: 4, cursor: 'pointer',
          border: `1.5px solid ${checked ? 'var(--blue)' : 'var(--border2)'}`,
          background: checked ? 'var(--blue)' : 'transparent',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          {checked && <span style={{ color: '#fff', fontSize: 10 }}>✓</span>}
        </div>
        <div
          role="button"
          onClick={e => { e.stopPropagation(); onToggleNoReply?.(email.id); }}
          title={email.nora_no_reply ? 'Nora will NOT reply to this email (click to allow)' : 'Click to stop Nora replying to this email'}
          style={{ position: 'absolute', left: 8, top: 34, width: 20, height: 20, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke={email.nora_no_reply ? '#dc2626' : '#d1d5db'} strokeWidth={email.nora_no_reply ? 2 : 1.5} strokeLinecap="round">
            <circle cx="8" cy="8" r="6.5" />
            <line x1="3.4" y1="12.6" x2="12.6" y2="3.4" />
          </svg>
        </div>
        <button onClick={e => { e.stopPropagation(); onDelete(email.id); }} style={{
          position: 'absolute', right: 7, top: 8, background: 'none', border: 'none',
          color: 'var(--text3)', fontSize: 13, cursor: 'pointer', padding: '2px 4px', borderRadius: 4, opacity: 0.4,
        }}
          onMouseEnter={e => { e.currentTarget.style.opacity = '1'; e.currentTarget.style.color = 'var(--red)'; }}
          onMouseLeave={e => { e.currentTarget.style.opacity = '0.4'; e.currentTarget.style.color = 'var(--text3)'; }}>✕</button>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3, paddingRight: 16 }}>
          <span style={{ fontSize: 13, fontWeight: unread ? 700 : 500, color: unread ? 'var(--text)' : 'var(--text2)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: 8 }}>
            {(email?.is_sent || (email?.folder || '').toLowerCase() === 'sent')
            ? (email?.to_name || email?.to_email || email?.sender_name || email?.sender_email || 'Unknown recipient')
            : (email?.sender_name || email?.sender_email)
          }
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            {/* Fix 1: Smart date — time if today, date if older */}
            <span style={{ fontSize: 10.5, color: 'var(--text3)' }}>{fmtShort(email.received_at)}</span>
            {unread && <div style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--blue)' }} />}
          </div>
        </div>
        <div style={{ fontSize: 12.5, fontWeight: unread ? 600 : 400, color: unread ? 'var(--text)' : 'var(--text2)', marginBottom: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: 16 }}>
          {email.subject}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span style={{ fontSize: 11.5, color: 'var(--text3)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {stripHtml(email.body_preview || '')}
          </span>
          {/* Chips (vary in number/width) come first; the two icons sit in fixed-width
              slots at the far right so the paperclip and reply arrow are always in the
              same place, whatever the subject or preview says. */}
          <div style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
            {flagged && <span style={{ fontSize: 11, color: 'var(--red)' }}>🚩</span>}
            {hasDraft && <span title="Nora has drafted a response" style={{ fontSize: 10, padding: '1px 6px', borderRadius: 99, background: '#f0fdf4', color: '#16a34a', fontWeight: 700, border: '1px solid #bbf7d0' }}>✨ Draft ready</span>}
            {/* Added 2026-09-19, on request: distinct from the generic
                "replied" arrow (any reply, manual or otherwise) -
                this specifically means Nora auto-generated AND sent
                this response, at a glance, without opening the email.
                Deliberately never implies the email has been read -
                unread styling (the bold text/blue dot elsewhere in
                this row) is completely independent of this badge. */}
            {autoResponded && <span title="Nora automatically responded to this email" style={{ fontSize: 10, padding: '1px 6px', borderRadius: 99, background: '#dcfce7', color: '#15803d', fontWeight: 700, border: '1px solid #86efac' }}>✅ Nora responded</span>}
            {catColour && <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 99, background: `${catColour}22`, color: catColour, fontWeight: 600 }}>{cat.replace(/_/g,' ')}</span>}
            {email.project_id && <span title="Linked to project" style={{ fontSize: 10, padding: '1px 6px', borderRadius: 99, background: 'var(--blue-bg)', color: 'var(--blue)', fontWeight: 700 }}>Project</span>}
            <span title={hasAtt ? 'Has attachment' : undefined} style={{ width: 18, textAlign: 'center', fontSize: 12, flexShrink: 0 }}>{hasAtt ? '📎' : ''}</span>
            <span title={replied ? 'You replied to this email' : undefined} style={{ width: 18, textAlign: 'center', fontSize: 15, fontWeight: 800, lineHeight: 1, color: '#15803d', flexShrink: 0 }}>{replied ? '↩' : ''}</span>
          </div>
        </div>
      </div>
    </div>
  );
}



// ── Project communication memory helpers ─────────────────────────────────────
function makeEmailMemoryPayload(email, projectId, source = 'manual_inbox_link') {
  const cleanBody = stripHtml(email?.body || email?.body_preview || '');
  return {
    project_id: projectId,
    source_type: 'email',
    source_id: String(email?.id || ''),
    title: email?.subject || 'Email',
    summary: `${email?.sender_name || email?.sender_email || 'Unknown sender'} — ${email?.subject || 'No subject'}`,
    content: cleanBody.slice(0, 6000),
    metadata: {
      source,
      email_id: email?.id || null,
      thread_id: email?.thread_id || null,
      sender_name: email?.sender_name || null,
      sender_email: email?.sender_email || null,
      received_at: email?.received_at || null,
      folder: email?.folder || null,
      has_attachments: !!email?.has_attachments,
    },
    importance_score: email?.has_attachments ? 0.7 : 0.45,
  };
}

async function insertProjectMemoryForEmail(email, projectId, source = 'manual_inbox_link') {
  if (!sb || !email || !projectId) return;
  try {
    await sb.from('project_memory').insert([makeEmailMemoryPayload(email, projectId, source)]);
  } catch (err) {
    console.warn('project_memory insert warning:', err?.message || err);
  }
}

export async function linkEmailToProject(email, projectId, source = 'manual_inbox_link') {
  if (!sb || !email || !projectId) return;

  const updatePayload = {
    project_id: projectId,
    link_status: 'manually_linked',
    manually_linked: true,
    project_match_confidence: 100,
    project_match_source: source,
  };

  // The save is checked: the database can answer "no error" yet change nothing (for example when the email belongs to a
  // different sign-in). Asking for the changed row back shows whether it really saved.
  const { data: saved, error: linkError } = await sb.from('emails').update(updatePayload).eq('id', email.id).select('id');
  if (linkError) throw linkError;
  if (!saved || saved.length === 0) throw new Error('The link did not save (no matching email for your sign-in).');

  if (email.thread_id) {
    const { error: threadError } = await sb.from('emails').update({
      project_id: projectId,
      link_status: 'auto_linked',
      project_match_confidence: 90,
      project_match_source: 'thread_inherited',
    }).eq('thread_id', email.thread_id).neq('id', email.id);
    if (threadError) console.warn('Linking the rest of the thread failed:', threadError.message);
  }
  window.dispatchEvent(new CustomEvent('ely:email-linked', { detail: { projectId } }));

  await insertProjectMemoryForEmail(email, projectId, source);
}

// ── Project link banner ──────────────────────────────────────────────────────
function ProjectLinkBanner({ email, onLinked }) {
  const [projects, setProjects]   = useState([]);
  const [selected, setSelected]   = useState('');
  const [saving, setSaving]       = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!email || dismissed) return;
    // Only show for unlinked emails
    if (email.link_status === 'auto_linked' || email.link_status === 'manually_linked') return;
    // Load active projects for the dropdown
    sb.from('projects').select('id,ref,bo_premise_address,bo,status')
      .neq('status', 'closed').order('created_at', { ascending: false }).limit(1000)
      .then(({ data }) => setProjects(data || []));
  }, [email, dismissed]);

  if (!email || dismissed) return null;
  if (email.link_status === 'auto_linked' || email.link_status === 'manually_linked') return null;
  if (projects.length === 0) return null;

  const handleLink = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await linkEmailToProject(email, selected, 'manual_preview_banner');
      onLinked?.(selected);
      setDismissed(true);
    } catch (err) {
      console.warn('Project link failed:', err?.message || err);
      alert(`Could not link this email to the project: ${err?.message || 'please try again.'}`);
    }
    setSaving(false);
  };

  return (
    <div style={{
      padding: '8px 14px', background: 'var(--blue-bg)', borderBottom: '1px solid var(--blue)',
      display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, flexWrap: 'wrap',
    }}>
      <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--blue)', flexShrink: 0 }}>
        🔗 Link to project?
      </span>
      <select value={selected} onChange={e => setSelected(e.target.value)}
        style={{ flex: 1, minWidth: 160, padding: '4px 8px', fontSize: 12.5, borderRadius: 8, border: '1px solid var(--blue)', background: '#fff', color: 'var(--text)', cursor: 'pointer' }}>
        <option value="">Select project…</option>
        {sortProjectsByAddress(pickableProjects(projects, selected)).map(p => (
          <option key={p.id} value={p.id}>
            {p.bo_premise_address || p.bo || 'Unknown'}
          </option>
        ))}
      </select>
      <button onClick={handleLink} disabled={!selected || saving}
        style={{ padding: '4px 12px', borderRadius: 99, fontSize: 12, fontWeight: 600, cursor: selected ? 'pointer' : 'not-allowed', background: 'var(--blue)', color: '#fff', border: 'none', opacity: selected ? 1 : 0.5 }}>
        {saving ? 'Linking…' : 'Link'}
      </button>
      <button onClick={() => setDismissed(true)}
        style={{ padding: '4px 10px', borderRadius: 99, fontSize: 12, cursor: 'pointer', background: 'transparent', color: 'var(--text3)', border: '1px solid var(--border)' }}>
        Skip
      </button>
    </div>
  );
}

// ── Folder picker for saving attachments (2026-10-15) ───────────────────────
// Browses the project's OneDrive folder one level at a time; the person picks
// where the attachments go. Only folders are listed.
function FolderPicker({ rootFolderId, rootLabel = 'Project folder', busy, onCancel, onChoose }) {
  const [trail, setTrail] = useState([{ id: rootFolderId, name: rootLabel }]);
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const current = trail[trail.length - 1];

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setErr('');
    (async () => {
      try {
        const userEmail = await getCurrentUserEmail();
        if (!userEmail) throw new Error('Could not determine your account - please refresh and try again.');
        const res = await fetch('/api/storage-list', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: userEmail, user_uuid: await getCurrentUserUuid(), folder_id: current.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || 'Could not open this folder');
        if (!cancelled) setFolders((data.items || []).filter(i => !!i.folder).sort((a, b) => String(a.name).localeCompare(String(b.name))));
      } catch (e) {
        if (!cancelled) { setErr(e.message); setFolders([]); }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [current.id]);

  const label = trail.map(t => t.name).join(' / ');

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, marginBottom: 10, background: 'var(--bg)' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>Save to which folder?</div>
      <div style={{ fontSize: 11.5, color: 'var(--text3)', marginBottom: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
        {trail.map((t, i) => (
          <span key={t.id}>
            <button onClick={() => setTrail(trail.slice(0, i + 1))} disabled={i === trail.length - 1}
              style={{ background: 'none', border: 'none', padding: 0, cursor: i === trail.length - 1 ? 'default' : 'pointer', color: i === trail.length - 1 ? 'var(--text)' : 'var(--blue)', fontSize: 11.5, fontWeight: i === trail.length - 1 ? 700 : 500 }}>
              {t.name}
            </button>
            {i < trail.length - 1 && ' / '}
          </span>
        ))}
      </div>
      <div style={{ maxHeight: 150, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 }}>
        {loading && <div style={{ padding: 10, fontSize: 12, color: 'var(--text3)' }}>Loading folders…</div>}
        {!loading && err && <div style={{ padding: 10, fontSize: 12, color: 'var(--red, #ef4444)' }}>{err}</div>}
        {!loading && !err && folders.length === 0 && <div style={{ padding: 10, fontSize: 12, color: 'var(--text3)' }}>No sub-folders here - you can save in this folder.</div>}
        {!loading && folders.map(f => (
          <div key={f.id} onClick={() => setTrail([...trail, { id: f.id, name: f.name }])}
            style={{ padding: '7px 10px', fontSize: 12.5, cursor: 'pointer', borderBottom: '1px solid var(--border)', color: 'var(--text)', display: 'flex', gap: 6 }}>
            <span>📁</span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button onClick={() => onChoose(current.id, label)} disabled={busy || loading}
          style={{ flex: 2, padding: '7px 0', borderRadius: 8, border: 'none', background: 'var(--blue)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', opacity: (busy || loading) ? 0.6 : 1 }}>
          {busy ? 'Saving…' : 'Save here'}
        </button>
        <button onClick={onCancel} disabled={busy}
          style={{ flex: 1, padding: '7px 0', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', fontSize: 12, cursor: 'pointer', color: 'var(--text3)' }}>
          Back
        </button>
      </div>
    </div>
  );
}

// ── Save / summarize attachment popup ───────────────────────────────────────
// Rebuilt 2026-08-08: the previous version's only real action was
// project-linking, despite being titled "Save attachment?" — confirmed
// directly against the code and a real screenshot. This version actually
// does what the title says: save selected attachments to the project's
// OneDrive folder, summarize them into project memory, or both.
function SaveAttachmentPopup({ email, attachments, onDismiss }) {
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [confirmedIds, setConfirmedIds] = useState(() => new Set()); // green-tick "summarized" markers
  const [error, setError] = useState('');
  const [projectFolderId, setProjectFolderId] = useState(null);
  const [picker, setPicker] = useState(null);        // null | 'save' | 'both'
  const [savedMessage, setSavedMessage] = useState('');
  const [folderLabel, setFolderLabel] = useState('');
  const [storageName, setStorageName] = useState('OneDrive');

  const realAttachments = (attachments || []).filter(a => a.attachment_external_id);

  useEffect(() => {
    if (!email?.project_id) { setProjectFolderId(null); return; }
    // The project's folder is in whichever storage this account uses.
    getUserStorageInfo().then(({ storage, folderColumn }) => {
      setStorageName(storage === 'googledrive' ? 'Google Drive' : 'OneDrive');
      sb.from('projects').select(folderColumn)
        .eq('id', email.project_id).maybeSingle()
        .then(({ data }) => setProjectFolderId(data?.[folderColumn] || null));
    });
  }, [email?.project_id]);

  // Everything ticked by default, so the common case is one click on Save.
  useEffect(() => {
    setSelected(new Set((attachments || []).filter(a => a.attachment_external_id).map(a => a.id)));
  }, [attachments]);

  if (!realAttachments.length) return null;

  const toggle = (id) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // Rebuilt 2026-10-15, on request: Save asks WHERE (a folder inside the
  // project's OneDrive folder), then the server copies the files across.
  const saveSelected = async (folderId) => {
    if (!folderId) { setError('Choose a folder first.'); return false; }
    setError('');
    const userEmail = await getCurrentUserEmail();
    if (!userEmail) { setError('Could not determine your account - please refresh and try again.'); return false; }
    const res = await fetch('/api/save-attachments-to-storage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userEmail, user_uuid: await getCurrentUserUuid(), folder_id: folderId, attachment_ids: [...selected] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      const failed = (data.results || []).filter(r => !r.ok).map(r => `${r.name || 'file'}: ${r.error}`).join('; ');
      throw new Error(failed || data.error || 'Could not save the attachments');
    }
    if (data.failed) {
      const failed = (data.results || []).filter(r => !r.ok).map(r => `${r.name || 'file'}: ${r.error}`).join('; ');
      throw new Error(`Saved ${data.saved}, but ${data.failed} failed - ${failed}`);
    }
    setSavedMessage(`Saved ${data.saved} file${data.saved === 1 ? '' : 's'} to ${folderLabel || 'the project folder'}`);
    return true;
  };

  const summarizeSelected = async () => {
    if (!email?.project_id) { setError('Link this email to a project first.'); return; }
    setError('');
    const newlyConfirmed = new Set();
    const userEmail = await getCurrentUserEmail();
    for (const id of selected) {
      const res = await fetch('/api/summarize-attachment', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attachment_id: id, project_id: email.project_id, user_id: userEmail, user_uuid: await getCurrentUserUuid() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Summarisation failed');
      newlyConfirmed.add(id);
    }
    setConfirmedIds(prev => new Set([...prev, ...newlyConfirmed]));
  };

  const openPicker = (mode) => {
    if (!selected.size) return;
    // 2026-10-16: leads and projects without a OneDrive folder used to be refused
    // outright. The picker now starts at the top of OneDrive instead.
    setError('');
    setPicker(mode);
  };

  const handleSave = () => openPicker('save');
  const handleSaveAndSummarize = () => openPicker('both');

  const handleSummarize = async () => {
    if (!selected.size) return;
    setBusy(true);
    try {
      await summarizeSelected();
      // Summarize alone stays open, per spec - lets the user reselect
      // and save afterward if they choose to.
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  const handleFolderChosen = async (folderId, label) => {
    setFolderLabel(label);
    setBusy(true);
    setError('');
    try {
      if (picker === 'both') await summarizeSelected();
      const ok = await saveSelected(folderId);
      if (ok) {
        setPicker(null);
        setTimeout(() => onDismiss?.(), 1800);
      }
    } catch (err) {
      setError(err.message);
      setPicker(null);
    }
    setBusy(false);
  };

  return (
    <div style={{
      position: 'absolute', right: 16, top: 60, zIndex: 200,
      background: 'var(--bg2)', border: '1px solid var(--border)',
      borderRadius: 14, padding: '16px 18px', width: 320,
      boxShadow: '0 8px 32px rgba(0,0,0,0.2)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{ fontSize: 16 }}>📎</span>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)' }}>Save or summarise attachments</span>
      </div>

      {!email?.project_id && (
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 10, lineHeight: 1.5 }}>
          Link this email to a project to enable summarising.
        </div>
      )}

      {savedMessage && (
        <div style={{ fontSize: 12.5, color: '#15803d', background: '#dcfce7', border: '1px solid #86efac', borderRadius: 8, padding: '8px 10px', marginBottom: 10, fontWeight: 600 }}>
          ✓ {savedMessage}
        </div>
      )}

      {picker && (
        <FolderPicker
          rootFolderId={projectFolderId || 'root'}
          rootLabel={projectFolderId ? 'Project folder' : storageName}
          busy={busy}
          onCancel={() => setPicker(null)}
          onChoose={handleFolderChosen}
        />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12, maxHeight: 180, overflowY: 'auto' }}>
        {realAttachments.map(att => (
          <label key={att.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
            <input type="checkbox" checked={selected.has(att.id)} onChange={() => toggle(att.id)} />
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text)' }}>
              {att.filename}
            </span>
            {confirmedIds.has(att.id) && (
              <span title="Summarised" style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                width: 16, height: 16, borderRadius: '50%', background: '#22c55e',
                color: '#fff', fontSize: 10, fontWeight: 700, flexShrink: 0,
              }}>✓</span>
            )}
          </label>
        ))}
      </div>

      {error && <div style={{ fontSize: 11.5, color: 'var(--red, #ef4444)', marginBottom: 10 }}>{error}</div>}

      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <button onClick={handleSave} disabled={!selected.size || busy || !email?.project_id}
          style={{ flex: 1, padding: '7px 0', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg3)', fontSize: 12, fontWeight: 600, cursor: 'pointer', color: 'var(--text)', opacity: (!selected.size || !email?.project_id) ? 0.5 : 1 }}>
          Save
        </button>
        <button onClick={handleSummarize} disabled={!selected.size || busy || !email?.project_id}
          style={{ flex: 1, padding: '7px 0', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg3)', fontSize: 12, fontWeight: 600, cursor: 'pointer', color: 'var(--text)', opacity: (!selected.size || !email?.project_id) ? 0.5 : 1 }}>
          Summarise
        </button>
        <button onClick={handleSaveAndSummarize} disabled={!selected.size || busy || !email?.project_id}
          style={{ flex: 1, padding: '7px 0', borderRadius: 8, border: 'none', background: 'var(--blue)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', opacity: (!selected.size || !email?.project_id) ? 0.5 : 1 }}>
          {busy ? '…' : 'Both'}
        </button>
      </div>
      <button onClick={() => onDismiss?.()}
        style={{ width: '100%', padding: '6px 0', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', fontSize: 12, cursor: 'pointer', color: 'var(--text3)' }}>
        Dismiss
      </button>
    </div>
  );
}

// ── Email preview panel ───────────────────────────────────────────────────────
function AttachmentChip({ att }) {
  const ext = (att.filename || '').split('.').pop().toLowerCase();
  const icon = ['pdf'].includes(ext) ? '📄' : ['doc','docx'].includes(ext) ? '📝' : ['jpg','jpeg','png','gif','webp'].includes(ext) ? '🖼️' : ['xls','xlsx'].includes(ext) ? '📊' : '📎';
  const sizeLabel = att.size_bytes ? (att.size_bytes > 1048576 ? `${(att.size_bytes/1048576).toFixed(1)}MB` : `${Math.round(att.size_bytes/1024)}KB`) : '';
  const shortName = (att.filename || 'File').length > 20 ? (att.filename || 'File').slice(0, 20) + '…' : (att.filename || 'File');
  const canOpen = !!(att.email_external_id && att.attachment_external_id);

  const handleOpen = async (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (!canOpen) return;
    // The file is fetched with the signed-in user's token (a plain link cannot carry it), then shown in the new tab.
    const win = window.open('', '_blank');
    const userEmail = await getCurrentUserEmail();
    if (!userEmail) { win?.close(); alert('Could not determine your account — please refresh and try again.'); return; }
    const params = new URLSearchParams({
      email_id: att.email_external_id,
      att_id: att.attachment_external_id,
      filename: att.filename || 'attachment',
      content_type: att.content_type || '',
      user_id: userEmail,
    });
    try {
      const r = await fetch(`/api/attachment-url?${params}`);
      if (!r.ok) throw new Error(await r.text().catch(() => '') || `Could not open the attachment (${r.status})`);
      const blobUrl = URL.createObjectURL(await r.blob());
      if (win) win.location.href = blobUrl; else window.open(blobUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
    } catch (err) {
      win?.close();
      alert(err.message || 'Could not open the attachment');
    }
  };

  return (
    <div
      onClick={handleOpen}
      title={att.filename}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '4px 10px', borderRadius: 6,
        border: '1px solid var(--border)', background: 'var(--bg)',
        fontSize: 11.5, color: canOpen ? 'var(--text)' : 'var(--text3)',
        cursor: canOpen ? 'pointer' : 'default',
        whiteSpace: 'nowrap', flexShrink: 0, userSelect: 'none',
        boxShadow: '0 1px 2px rgba(0,0,0,0.06)',
      }}
    >
      <span style={{ fontSize: 13 }}>{icon}</span>
      <span style={{ fontWeight: 500 }}>{shortName}</span>
      {sizeLabel && <span style={{ fontSize: 10, color: 'var(--text3)' }}>{sizeLabel}</span>}
    </div>
  );
}

function EmailPreview({ email, onOpenReply, onDraftWithEly, onEmailLinked, onBackToInbox, onOpenProject }) {
  // Fixed URGENTLY 2026-09-22, real confirmed regression from the
  // recipients-popup fix: this component referenced state.currentUser
  // without ever getting state from useApp() in this scope - state
  // only existed in OTHER components in this file (ReplyOverlay, the
  // main Inbox component), not here. That's a ReferenceError the
  // instant an email preview renders, which is exactly what "select
  // an email, blank screen" looks like - a component throwing during
  // render leaves nothing on screen.
  const { state } = useApp();
  const [attachments, setAttachments] = useState([]);
  const [showRecipientsPopup, setShowRecipientsPopup] = useState(false);
  useEffect(() => {
    if (!email?.id || !sb) { setAttachments([]); return; }
    sb.from('email_attachments')
      .select('id, email_id, email_external_id, attachment_external_id, filename, content_type, size_bytes, is_inline')
      .eq('email_id', email.id)
      .or('is_inline.is.null,is_inline.eq.false')
      .not('attachment_external_id', 'is', null)
      .then(({ data }) => setAttachments(data || []))
      .catch(() => setAttachments([]));
  }, [email?.id]);
  const [replyDropOpen, setReplyDropOpen]   = useState(false);
  const [showSavePopup, setShowSavePopup]   = useState(false);
  const dropRef = useRef(null);

  // Fixed 2026-08-08: previously only shown for unlinked emails, since
  // its only real action was project-linking. Now shows for any email
  // with attachments regardless of link status, since save/summarize
  // are now real actions that make sense whether or not the email is
  // already linked (linking is still offered inline if it isn't).
  // 2026-10-17: no longer pops up by itself when an email opens - the
  // '💾 Save…' button in the attachment strip opens it on request.
  useEffect(() => {
    setShowSavePopup(false);
  }, [email?.id]);

  useEffect(() => {
    const h = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setReplyDropOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  if (!email) return <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text3)', fontSize: 13 }}>Select an email to read</div>;

  const isHtml = isHtmlEmail(email.body || '');

  // Parse recipients from email — to_emails can be string, array, or null.
  // Fixed 2026-09-22, on request: split on both comma AND semicolon -
  // confirmed directly from real data that to_email/cc_emails actually
  // use "; " as the separator (e.g. "a@x.com; b@y.com"), so splitting
  // on comma alone left multi-address fields as one unbroken string,
  // which is very likely why they never displayed in full on screen.
  const parseRecipients = (field) => {
    if (!field) return [];
    if (Array.isArray(field)) return field.map(r => typeof r === 'string' ? r : r.email || r);
    if (typeof field === 'string') return field.split(/[,;]/).map(e => e.trim()).filter(Boolean);
    return [];
  };

  // Fixed 2026-09-22, on request: the user's own address was showing up
  // in "To" every time (since the user is almost always literally on
  // the To: line of their own inbox) - pointless to see your own
  // address, and it pushed out the addresses actually needed here,
  // which are the other parties on the email. Own address filtered out
  // of To specifically; a From section (the actual sender) is now shown
  // separately above it, which never existed here before at all.
  const ownEmailLower = (state.currentUser?.email || '').toLowerCase();
  const toRecipients = parseRecipients(email.to_emails || email.to_email).filter(r => r.toLowerCase() !== ownEmailLower);
  const ccRecipients = parseRecipients(email.cc_emails);
  const bccRecipients = parseRecipients(email.bcc_emails);
  const fromSender = email.sender_email ? (email.sender_name ? `${email.sender_name} <${email.sender_email}>` : email.sender_email) : null;
  const hasRecipients = !!fromSender || toRecipients.length > 0 || ccRecipients.length > 0 || bccRecipients.length > 0;

  // One address in the recipients popup, with a Copy button (so an address never has to be fetched from Outlook/Gmail).
  const bareAddress = (text) => { const m = String(text).match(/<([^>]+)>/); return (m ? m[1] : String(text)).trim(); };
  const AddressRow = ({ text }) => {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
      const addr = bareAddress(text);
      try { await navigator.clipboard.writeText(addr); }
      catch {
        try { const t = document.createElement('textarea'); t.value = addr; document.body.appendChild(t); t.select(); document.execCommand('copy'); document.body.removeChild(t); } catch {}
      }
      setCopied(true); setTimeout(() => setCopied(false), 1500);
    };
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
        <span style={{ minWidth: 0, wordBreak: 'break-word' }}>{text}</span>
        <button type="button" onClick={copy} style={{ flexShrink: 0, fontSize: 11, padding: '2px 8px', borderRadius: 99, border: '1px solid var(--border)', background: 'var(--bg3)', color: copied ? 'var(--green, #16a34a)' : 'var(--blue)', cursor: 'pointer' }}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
    );
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0, position: 'relative' }}>
      {showSavePopup && <SaveAttachmentPopup email={email} attachments={attachments} onDismiss={() => setShowSavePopup(false)} />}
      <div style={{display:'flex',alignItems:'center',gap:8,padding:'9px 14px',borderBottom:'1px solid var(--border)',flexShrink:0,background:'var(--bg2)'}}>
        <button onClick={onBackToInbox} style={{border:'1px solid var(--border)',borderRadius:99,background:'var(--bg3)',padding:'7px 12px',color:'var(--text)',fontWeight:600,cursor:'pointer'}}>← Back to inbox</button>
        {email.project_id && onOpenProject && <button onClick={() => onOpenProject(email.project_id)} style={{border:'1px solid var(--blue)',borderRadius:99,background:'var(--blue-bg)',padding:'7px 12px',color:'var(--blue)',fontWeight:600,cursor:'pointer'}}>📁 Open project</button>}
      </div>
      <ProjectLinkBanner email={email} onLinked={(projectId) => onEmailLinked?.(email, projectId)} />
      <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', marginBottom: 6, lineHeight: 1.3 }}>{email.subject}</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ fontSize: 12, color: 'var(--text3)', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            {/* Small button to see all recipients — FIRST on left */}
            {hasRecipients && (
              <button 
                onClick={() => setShowRecipientsPopup(true)}
                title="Show all recipients"
                style={{ 
                  background: 'none', border: 'none', color: 'var(--blue)', cursor: 'pointer', 
                  fontSize: 16, padding: '0 4px', fontWeight: 500, flexShrink: 0, lineHeight: 1
                }}
              >
                👥
              </button>
            )}
            <span style={{ fontWeight: 500, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{email.sender_name || email.sender_email}</span>
            {email.sender_email && email.sender_name && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}> &lt;{email.sender_email}&gt;</span>}
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0, alignItems: 'center' }}>
            {/* Fix 1: Full date in preview header */}
            {email.received_at && <span style={{ fontSize: 12, color: 'var(--text3)', whiteSpace: 'nowrap', flexShrink: 0 }}>{fmtDate(email.received_at)}</span>}
            <div style={{ position: 'relative' }} ref={dropRef}>
              <button onClick={() => setReplyDropOpen(v => !v)} style={{ padding: '6px 14px', border: '1px solid var(--border)', borderRadius: 99, background: 'var(--bg3)', color: 'var(--text2)', fontSize: 12.5, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                ↩ Reply <span style={{ fontSize: 10, color: 'var(--text3)' }}>▾</span>
              </button>
              {replyDropOpen && (
                <div style={{ position: 'absolute', top: '110%', right: 0, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden', zIndex: 100, minWidth: 150, boxShadow: '0 4px 20px rgba(0,0,0,0.2)' }}>
                  {[{ label: '↩ Reply', mode: 'reply' }, { label: '↩↩ Reply All', mode: 'replyAll' }, { label: '→ Forward', mode: 'forward' }].map(({ label, mode }, i) => (
                    <div key={mode} onClick={() => { setReplyDropOpen(false); onOpenReply(mode); }}
                      style={{ padding: '10px 16px', fontSize: 13, cursor: 'pointer', color: 'var(--text)', borderTop: i > 0 ? '1px solid var(--border)' : 'none' }}
                      onMouseEnter={e => e.currentTarget.style.background = 'var(--bg3)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                      {label}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Recipients popup modal */}
        {showRecipientsPopup && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.3)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setShowRecipientsPopup(false)}>
            <div 
              style={{ background: 'var(--bg)', borderRadius: 12, padding: 16, maxWidth: 320, boxShadow: '0 8px 32px rgba(0,0,0,0.2)', border: '1px solid var(--border)' }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12, color: 'var(--text)' }}>Email Recipients</div>

              {fromSender && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>From</div>
                  <div style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.6, wordBreak: 'break-word' }}><AddressRow text={fromSender} /></div>
                </div>
              )}

              {toRecipients.length > 0 && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>To</div>
                  <div style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.6, wordBreak: 'break-word' }}>
                    {toRecipients.map((r, i) => <AddressRow key={i} text={r} />)}
                  </div>
                </div>
              )}
              
              {ccRecipients.length > 0 && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>CC</div>
                  <div style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.6, wordBreak: 'break-word' }}>
                    {ccRecipients.map((r, i) => <AddressRow key={i} text={r} />)}
                  </div>
                </div>
              )}
              
              {bccRecipients.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.5px' }}>BCC</div>
                  <div style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.6, wordBreak: 'break-word' }}>
                    {bccRecipients.map((r, i) => <AddressRow key={i} text={r} />)}
                  </div>
                </div>
              )}

              <button 
                onClick={() => setShowRecipientsPopup(false)}
                style={{ marginTop: 12, width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg3)', color: 'var(--text2)', fontSize: 12, cursor: 'pointer', fontWeight: 500 }}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
      {(() => {
        // Copy, Play and Share for the email you are reading (same buttons as under Nora's replies)
        const bodyText = latestMessageText(previewText(latestMessage(email.body || email.body_preview || ''), 20000)).slice(0, 9000); // just this message, not the thread under it
        if (!bodyText) return null;
        const who = email.sender_name || email.sender_email || 'someone';
        return (
          <div style={{ padding: '0 14px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
            <ReplyActions text={bodyText} speakText={`Email from ${who}. Subject: ${email.subject || 'no subject'}. ${bodyText}`} />
          </div>
        );
      })()}
      {attachments.length > 0 && (
        <div style={{
          display: 'flex', gap: 6, padding: '7px 16px',
          borderBottom: '1px solid var(--border)',
          overflowX: 'auto', flexShrink: 0,
          background: 'var(--bg2)',
          scrollbarWidth: 'thin',
        }}>
          {attachments.map(att => (
            <AttachmentChip key={att.id} att={att} />
          ))}
          <button
            onClick={() => setShowSavePopup(true)}
            title="Save these attachments to a folder in the project"
            style={{ marginLeft: 'auto', flexShrink: 0, padding: '4px 12px', borderRadius: 6, border: 'none', background: 'var(--blue)', color: '#fff', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            💾 Save…
          </button>
        </div>
      )}
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', background: isHtml ? '#fff' : 'transparent' }}>
        {isHtml
          ? <EmailBody email={email} />
          : <div style={{ flex: 1, overflowY: 'auto', padding: '18px 24px' }}><EmailBody email={email} /></div>
        }
      </div>
    </div>
  );
}

// ── Main Inbox ────────────────────────────────────────────────────────────────
function isBriefContent(text = '') {
  // Returns true if the text is a summary/brief rather than an actual draft body.
  // Brief content must never be stored as workingDraft.
  if (!text || typeof text !== 'string') return true;
  const t = text.trim();

  // Summaries have structured headers typical of email_summary mode
  if (/^From:/im.test(t)) return true;
  if (/^(Latest email is asking for|Asking for|Context from thread|What stands out|Suggested approach|Suggested reply):/im.test(t)) return true;

  // Contains coaching/compliance language that would contaminate a draft
  const briefPhrases = [
    /Acknowledge the confirmation/i,
    /Ensure all necessary/i,
    /Review for compliance/i,
    /Consider whether/i,
    /Suggested approach/i,
    /It would be helpful to/i,
    /documentation for compliance/i,
    /for compliance and safety/i,
    /structural details are documented/i,
  ];
  if (briefPhrases.some(rx => rx.test(t))) return true;

  // A real draft body starts with a greeting or Subject line
  const hasGreeting = /^(Subject\s*:|Dear\s+\S|Hi\s+\S|Hello\s+\S|Good morning|Good afternoon|Thank you for your email|Further to|Following our|I refer to|I write)/im.test(t);
  // A real draft has a sign-off
  const hasSignOff = /Kind regards|Yours sincerely|Yours faithfully|Best regards/i.test(t);

  // If it has neither greeting nor sign-off, it's probably a brief
  if (!hasGreeting && !hasSignOff) return true;

  return false;
}


// Real, persistent local storage for the email inbox — survives a
// full app close, unlike the in-memory-only React state that existed
// before this.
// projectId: when set (the Emails tab inside a project) this is the same Inbox, showing only that project's emails.
export default function Inbox({ onOpenComposer, onNavigate, resetKey, onLoadMore, loadingMore, hasMore, onOverlayChange, onOpenProject, projectId = null }) {
  const { state, dispatch } = useApp();
  // A project's emails can be older than what the main Inbox has loaded, so they are fetched on their own and merged
  // with the shared list (the shared copy wins, so reading, replying and moving mail show up straight away).
  const [projectEmails, setProjectEmails] = useState([]);
  // In a project the Inbox fills the rest of the screen, edge to edge, like the main one: step out of the page's own
  // padding and take whatever height is left below the project's tabs.
  const fillRef = useRef(null);
  const [fill, setFill] = useState(null);
  useEffect(() => {
    if (!projectId) return;
    const measure = () => {
      const el = fillRef.current;
      if (!el) return;
      const parent = el.parentElement ? getComputedStyle(el.parentElement) : null;
      const top = el.getBoundingClientRect().top;
      setFill({
        left: parent ? parseFloat(parent.paddingLeft) || 0 : 0,
        right: parent ? parseFloat(parent.paddingRight) || 0 : 0,
        bottom: parent ? parseFloat(parent.paddingBottom) || 0 : 0,
        height: Math.max(420, window.innerHeight - Math.max(0, top)),
      });
    };
    measure();
    window.addEventListener('resize', measure);
    const t = setTimeout(measure, 300); // the tabs above can finish laying out just after the first paint
    return () => { window.removeEventListener('resize', measure); clearTimeout(t); };
  }, [projectId]);
  useEffect(() => {
    if (!projectId || !sb) { setProjectEmails([]); return; }
    let cancelled = false;
    sb.from('emails').select(EMAIL_LIST_COLUMNS).eq('project_id', projectId)
      .order('received_at', { ascending: false, nullsFirst: false }).limit(500)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.warn('[project inbox] load failed:', error.message);
        else setProjectEmails(data || []);
      });
    return () => { cancelled = true; };
  }, [projectId, state.emailsLoadedAt]);
  const [loading, setLoading]            = useState(false);
  // Added 2026-09-17, alongside the loading-hang fixes above: a real
  // failure here previously only ever logged to the console — anyone
  // not looking at DevTools just saw an empty inbox with no
  // explanation why. Now shown directly in the UI.
  const [inboxLoadError, setInboxLoadError] = useState('');
  const [selectedEmail, setSelectedEmail]= useState(null);
  const inboxListRef = useRef(null);
  const inboxScrollPositionRef = useRef(0);
  const restoreInboxPosition = () => {
    setMobileShowEmail(false);
    setSelectedEmail(null);
    requestAnimationFrame(() => { if (inboxListRef.current) inboxListRef.current.scrollTop = inboxScrollPositionRef.current; });
  };
  // Fixed 2026-09-12, real, confirmed bug: App.jsx's email
  // notification deep-link already dispatched SET_SELECTED_EMAIL_ID,
  // but nothing here ever read it — the app opened to the inbox
  // generically instead of the actual email a notification pointed
  // at. Fixed once already by matching against state.emails, but
  // reported still not working — that relied on the specific email
  // already being present in the locally-loaded, folder-filtered
  // list, which is exactly the kind of thing that can silently miss
  // a brand-new email depending on timing or which folder happens to
  // be selected. Fetches the specific email directly from the
  // database by its own id instead — genuinely independent of
  // whatever's currently loaded or which folder is showing.
  useEffect(() => {
    if (!state.deepLinkEmailId || !sb) return;
    const targetId = state.deepLinkEmailId;
    sb.from('emails').select('*').eq('id', targetId).maybeSingle().then(({ data, error }) => {
      if (error) { console.warn('[deep link email] fetch failed:', error.message); return; }
      if (data) {
        setSelectedEmail(data);
        dispatch({ type: 'SET_SELECTED_EMAIL_ID', payload: null });
      }
    });
  }, [state.deepLinkEmailId, dispatch]);
  const [threadEmails, setThreadEmails]  = useState([]);
  const [folder, setFolder]              = useState('Inbox');
  const [folderOpen, setFolderOpen]      = useState(false);
  const [search, setSearch]              = useState('');
  const [searchResults, setSearchResults] = useState(null); // null = not searching, [] = no results
  const [searchError, setSearchError]    = useState(null);
  const [isSearching, setIsSearching]    = useState(false);
  const searchRequestIdRef = useRef(0);

  // Fixed 2026-08-14, on confirmed live failure: the PostgREST .or()
  // filter-string approach (even after removing the JSONB casts that
  // caused the previous failure) is the wrong tool for this — filtering
  // JSONB recipient fields properly needs real SQL, not the URL-based
  // filter DSL. Moved to a real Postgres function (search_emails),
  // tested directly against live data before wiring in: confirmed it
  // correctly finds matches in subject/body/sender AND in recipients
  // buried inside the JSONB fields (verified against a real email where
  // the only match was a name inside to_emails, not the sender).
  //
  // Added 2026-08-14: real, visible error surfacing. Two fixes in a
  // row failed to actually resolve this live, and a silent
  // console.error gives no way to diagnose further from outside the
  // browser. If this RPC call fails for any reason, the real error
  // message now shows directly in the UI instead of just the console.
  //
  // Fixed 2026-08-14: real, confirmed race condition — reported live
  // as results 'rearranging' and being inconsistent while typing.
  // Typing a word letter by letter fires a new search on each pause;
  // the debounce timer correctly prevents a NEW request from starting
  // too eagerly, but does nothing to stop an EARLIER, already-in-
  // flight request (e.g. for a partial word typed a moment ago) from
  // resolving after a later one and overwriting its correct results
  // with stale, incomplete-term matches — exactly what was seen: two
  // different, inconsistent result sets landing out of order. Each
  // request now carries its own id; a result is only applied if it's
  // still the most recent request issued, and any older, now-stale
  // response is silently discarded.
  useEffect(() => {
    if (!search || !search.trim()) {
      searchRequestIdRef.current += 1;
      setSearchResults(null);
      setSearchError(null);
      setIsSearching(false);
      return;
    }
    // Added 2026-08-14, on request: distinguishes 'a search is actively
    // in flight' from 'this search genuinely found nothing' — the empty
    // state was previously showing 'No emails in Inbox' during the
    // debounce/request window too, which reads as though the inbox is
    // empty rather than that a search just hasn't resolved yet.
    setIsSearching(true);
    const term = search.trim();
    const timer = setTimeout(async () => {
      const requestId = ++searchRequestIdRef.current;
      try {
        const { data, error } = await sb.rpc('search_emails', { search_term: term, result_limit: 300 });
        if (requestId !== searchRequestIdRef.current) return; // a newer search has since started — discard
        if (error) throw error;
        // 26 Nov 2026: search_emails returns plain email rows, which carry no
        // has_attachments flag (the normal inbox list works that out separately
        // from email_attachments), so the paperclip never showed on search
        // results. Work it out here the same way, in chunks to keep the request small.
        let found = data || [];
        try {
          const ids = found.map(e => e.id).filter(Boolean);
          const attached = new Set();
          for (let i = 0; i < ids.length; i += 100) {
            const { data: rows } = await sb.from('email_attachments').select('email_id').in('email_id', ids.slice(i, i + 100));
            (rows || []).forEach(r => attached.add(r.email_id));
          }
          found = found.map(e => ({ ...e, has_attachments: attached.has(e.id) }));
        } catch {}
        if (requestId !== searchRequestIdRef.current) return; // a newer search started while checking attachments
        setSearchResults(found);
        setSearchError(null);
        setIsSearching(false);
      } catch (err) {
        if (requestId !== searchRequestIdRef.current) return;
        console.error('[Inbox search]', err);
        setSearchResults([]);
        setSearchError(err?.message || err?.details || err?.hint || JSON.stringify(err) || 'Unknown search error');
        setIsSearching(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  const [syncing, setSyncing]            = useState(false);
  const [checkingForUpdates, setCheckingForUpdates] = useState(false);
  const [checkedIds, setCheckedIds]      = useState(new Set());
  const [bulkProjects, setBulkProjects]  = useState([]);
  const [bulkProjectId, setBulkProjectId]= useState('');
  const [bulkLinking, setBulkLinking]    = useState(false);
  const [replyOverlay, setReplyOverlay]  = useState(null);
  const [draftWithEly, setDraftWithEly]  = useState(false);
  const [mobileShowEmail, setMobileShowEmail] = useState(false);
  const windowWidth = useWindowWidth();
  const isMobile = isMobileWidth(windowWidth);
  const folderRef = useRef(null);

  // Added 2026-08-28, real, confirmed fix for a genuine mistake:
  // this component's own reply/draft overlays (ReplyOverlay,
  // DraftWithElyOverlay) are entirely local state App.jsx has no
  // visibility into — an earlier fix for 'stuck with no way to
  // close' only ever covered App.jsx's own separate composerOpts,
  // which turned out to have nothing to do with this actual, live
  // reply flow. Reports this component's own overlay state up to
  // App.jsx, via a plain callback, so the guaranteed top-bar close
  // button can actually see and close whichever of these is open.
  // The callback is kept in a ref so a new function from the parent on each render does not re-report; the report
  // fires only when a window opens or closes, and clears itself if this screen goes away with one still open.
  const overlayChangeRef = useRef(onOverlayChange);
  overlayChangeRef.current = onOverlayChange;
  const hasOverlayChange = !!onOverlayChange;
  const overlayOpen = !!replyOverlay || !!draftWithEly;
  useEffect(() => {
    if (!hasOverlayChange) return undefined;
    overlayChangeRef.current?.(overlayOpen, () => { setReplyOverlay(null); setDraftWithEly(false); });
    return () => { if (overlayOpen) overlayChangeRef.current?.(false, null); };
  }, [overlayOpen, hasOverlayChange]);

  // Added 2026-09-24, real, confirmed live "Aw, Snap!" tab crash on
  // mobile only, reported during exactly this window: Reply/Draft
  // with Ely open, mid-dictation, mid-generation, or mid-send. The
  // 3-minute auto-sync effect below fires a full cron-auto-draft
  // request from this same tab in the background whenever new mail
  // has synced - and that endpoint got substantially heavier this
  // week (query embeddings + semantic search over project_memory +
  // a larger brain prompt). Two memory-hungry things landing on one
  // mobile tab at once - the user's own active dictation/generation
  // and this background trigger - is a plausible crash mechanism.
  // Tracked via ref (not the state directly) so the interval's
  // closure, set up once per loadEmails identity, can still read the
  // current overlay-open status at fire time without needing to be
  // torn down and rebuilt every time an overlay opens or closes.
  const overlayOpenRef = useRef(false);
  useEffect(() => {
    overlayOpenRef.current = !!replyOverlay || !!draftWithEly;
  }, [replyOverlay, draftWithEly]);

  // Re-navigating to Inbox while already here (e.g. tapping "Inbox" in the
  // sidebar from inside an open email) bumps resetKey — clear the open-email
  // view so the user lands back on the list, without reloading the inbox.
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) { isFirstRender.current = false; return; }
    setSelectedEmail(null);
    setMobileShowEmail(false);
    // Fixed 2026-08-28, real, confirmed gap alongside the composer
    // fix: this only ever reset the open-email view, not an open
    // reply or 'Draft with Nora' — both stayed open through
    // navigation the same way the composer did, for the same reason
    // (their own local state, untouched by handleNavigate/this reset
    // key). Closes both here too, so the burger menu genuinely works
    // as the fallback way out of any of these, not just an open email.
    setReplyOverlay(null);
    setDraftWithEly(false);
  }, [resetKey]);

  useEffect(() => {
    const h = e => { if (folderRef.current && !folderRef.current.contains(e.target)) setFolderOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  useEffect(() => {
    if (!sb) return;
    sb.from('projects').select('id,ref,bo_premise_address,bo,status')
      .neq('status', 'closed')
      .order('created_at', { ascending: false })
      .limit(1000)
      .then(({ data }) => setBulkProjects(data || []));
  }, []);

  const syncingRef = useRef(false);

  // Fixed 2026-09-17, real, confirmed bug — this was the actual cause
  // of the Inbox reloading everything on every single visit, not just
  // on a genuine user change: this effect's dependency was
  // state.currentUser (an object), and Inbox unmounts/remounts every
  // time you navigate away and back (e.g. to Invoicing and back) —
  // useEffect always fires on mount regardless of whether the
  // dependency's value actually changed, so this cleared the cache
  // on every single visit to Inbox, for the same person, every time.
  // Fixed 2026-09-17, real, confirmed bug — persisted in localStorage
  // (via isCacheReconciledFor/markCacheReconciled, emailCache.js) so
  // this correctly survives a genuine page reload, not only Inbox
  // remounting from in-app navigation — see that file's comment for
  // the full story of why a plain in-memory tracker wasn't enough.
  useEffect(() => {
    if (!state.currentUser) return;
    const userKey = state.currentUser.email || state.currentUser.id;
    if (!isCacheReconciledFor(userKey)) {
      markCacheReconciled(userKey);
      clearEmailCache().catch(() => {});
    }

    // Trigger email sync in background (don't block UI)
    syncEmails(state.currentUser.id).catch(err => {
      console.warn('Email sync failed (non-blocking):', err.message);
    });
  }, [state.currentUser]);

  const loadEmails = useCallback(async ({ force = false, incremental = false, existingOverride = null } = {}) => {
    if (!sb) return;
    // Fixed 2026-08-14, real confirmed bug: existingOverride lets a
    // caller pass a just-loaded list directly (e.g. from the local
    // cache) instead of relying on state.emails — React state isn't
    // updated synchronously, so a dispatch immediately followed by
    // calling this function in the same effect would otherwise read
    // the OLD, stale (often empty) state.emails, silently turning an
    // intended incremental check into a full reload, and — since it
    // then correctly wasn't running as incremental — never showing the
    // 'checking for updates' spinner either. Same root cause, both
    // symptoms reported together.
    const existing = existingOverride || state.emails || [];
    const lastLoaded = state.emailsLoadedAt || 0;
    const staleAfterMs = 5 * 60 * 1000; // 5 minutes
    const isStale = Date.now() - lastLoaded > staleAfterMs;

    // Skip reload if data is fresh (loaded within 5 mins) and not forced
    if (!force && !incremental && existing.length > 0 && !isStale) return;

    // Incremental: only fetch emails newer than the most recent one we have
    const doIncremental = incremental && existing.length > 0 && !force;
    const newestDate = doIncremental
      ? existing.reduce((latest, e) => {
          const d = e.received_at || e.created_at || '';
          return d > latest ? d : latest;
        }, '')
      : null;

    if (!doIncremental) setLoading(true);
    setInboxLoadError('');
    // Added 2026-08-14, on request: a visible signal specifically for
    // an incremental 'check for what's new since last time' pass —
    // covers every path that calls loadEmails({ incremental: true }),
    // not just the manual refresh button: the check that runs
    // automatically right after reopening the app, and the 3-minute
    // background auto-sync, both light this up the same way.
    if (doIncremental) setCheckingForUpdates(true);
    try {
      // 28 Nov 2026: every folder is loaded together (each with its own limit) and the list on screen picks the
      // folder locally. It used to load only the folder being viewed and reuse that list for all of them, so Sent and
      // Others showed "No emails" until refresh, and refresh only fetched mail newer than the newest inbox email.
      const ownEmail = state.currentUser?.email;
      const incrementalFrom = doIncremental && newestDate ? new Date(new Date(newestDate).getTime() - 10 * 60 * 1000).toISOString() : null;
      const buildQuery = (folder, limit) => {
      let q = sb.from('emails').select(EMAIL_LIST_COLUMNS).order('received_at', { ascending: false, nullsFirst: false }).limit(limit);
      if (folder === 'Unread')  q = q.eq('is_read', false);
      if (folder === 'Flagged') q = q.eq('flagged', true);
      if (folder === 'Drafts')  q = q.eq('is_draft', true);
      if (folder === 'Sent')    q = q.eq('is_sent', true);
      // Added 2026-10-30: emails the user marked as junk live only in the Junk
      // folder (and are deleted automatically after 30 days by the database).
      q = folder === 'Junk' ? q.not('junk_at', 'is', null) : q.is('junk_at', null);
      // 27 Nov 2026: Others holds only mail the provider filed outside the main inbox; every other folder hides it.
      if (folder === 'Others') q = q.eq('is_other', true);
      else if (folder !== 'Junk') q = q.eq('is_other', false);
      // Fixed 2026-09-08, real, confirmed root cause of the refresh
      // button reporting success (spinner ran, sync genuinely
      // succeeded, new emails genuinely existed in the database) but
      // never actually showing new inbox emails: this chained four
      // separate .or() calls on the same query builder. Confirmed
      // directly — multiple, independent reports document this exact
      // pattern (repeated .or() on one PostgrestFilterBuilder) as
      // unreliable in this client library; later calls can silently
      // override or interact unpredictably with earlier ones rather
      // than combining as separate AND'd conditions the way chaining
      // every other filter method does. Three of the four conditions
      // never actually needed OR logic at all — 'is_draft is null or
      // is_draft = false' is just 'is_draft is not true', which
      // PostgREST's own .not()/.neq() express directly and
      // unambiguously (.neq() here uses PostgREST's IS DISTINCT FROM
      // semantics, which already correctly includes NULL rows without
      // a separate null check). Only the actual folder condition
      // needs OR, so only one .or() call now exists on this query at all.
      if (folder === 'Inbox') {
        q = q.or('folder.eq.inbox,folder.is.null')
             .not('is_draft', 'is', true)
             .not('is_sent', 'is', true);
        // Exclude the logged-in user's own address, generically — not
        // hardcoded to one firm's email. This is what actually makes
        // "hide my own sent mail from Inbox" correct across every user
        // rather than just the one account this was originally written
        // for; a fixed string here silently misfires for anyone else.
        if (ownEmail) q = q.neq('sender_email', ownEmail);
      }
      if (incrementalFrom) q = q.gt('received_at', incrementalFrom).limit(50);
      return q;
      };
      const FOLDER_LIMITS = [['Inbox', 500], ['Sent', 100], ['Others', 50], ['Drafts', 50], ['Junk', 50], ['Flagged', 50]];
      const q = Promise.all(FOLDER_LIMITS.map(([f, limit]) => buildQuery(f, limit))).then(results => {
        // The inbox itself must load; a side folder failing just leaves that folder as it was.
        if (results[0].error) return { data: null, error: results[0].error };
        results.slice(1).forEach(r => { if (r.error) console.warn('[loadEmails] a folder did not load:', r.error.message); });
        const byId = new Map();
        for (const r of results) if (!r.error) for (const e of r.data || []) byId.set(e.id, e);
        const merged = [...byId.values()].sort((x, y) => String(y.received_at || '').localeCompare(String(x.received_at || '')));
        return { data: merged, error: null };
      });
      // Fixed 2026-09-17, defense-in-depth alongside the IndexedDB
      // fix above: this is the actual live Supabase query, and it had
      // no timeout at all — if the client's internal auth/session
      // state ever gets stuck (a known class of issue: a stalled
      // token refresh can silently block every subsequent request
      // with no error thrown at all), this would hang exactly like
      // the cache read did, with the same 'stuck on Loading forever,
      // zero console errors' signature. Capped at 15s; past that it
      // throws a clear, visible error instead of hanging silently —
      // caught below same as any other failure.
      const { data, error } = await Promise.race([
        q,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Email query timed out after 15s — your session may need refreshing (try logging out and back in)')), 15000)),
      ]);
      if (error) throw error;

      let newEmails = data || [];

      // Mark attachments
      if (newEmails.length > 0) {
        try {
          const emailIds = newEmails.map(e => e.id).filter(Boolean);
          const { data: hasAttach } = await sb
            .from('email_attachments')
            .select('email_id')
            .in('email_id', emailIds);
          // Fixed 2026-08-21, real gap found while investigating the
          // missing-paperclip bug: this used to only run the .map()
          // if hasAttach had at least one row — meaning has_attachments
          // was left undefined (rather than explicitly false) on any
          // batch where nothing in it had an attachment yet. Always
          // runs now, regardless.
          const attachedSet = new Set((hasAttach || []).map(a => a.email_id));
          newEmails = newEmails.map(e => ({ ...e, has_attachments: attachedSet.has(e.id) }));
        } catch {}
      }

      if (doIncremental) {
        // Fixed 2026-08-18, real, confirmed bug — the exact cause of
        // 'inbox shows correctly, then goes blank a moment later'.
        // The old condition was `doIncremental && newEmails.length >
        // 0` with an else branch that replaced state with newEmails.
        // That else branch fires in two completely different
        // situations that got treated identically: a genuine full
        // reload (where replacing is correct), and — far more
        // commonly — an incremental check that simply found nothing
        // new, which is the normal, expected outcome most of the
        // time. In that second case, newEmails is a real, empty
        // array, and the old code replaced the entire correctly-
        // displayed inbox with it. Now: incremental with something
        // new prepends it; incremental with nothing new does
        // nothing at all, leaving whatever's already shown alone.
        if (newEmails.length > 0) {
          const existingIds = new Set(existing.map(e => e.id));
          const truly_new = newEmails.filter(e => !existingIds.has(e.id));
          if (truly_new.length > 0) {
            dispatch({ type: 'SET_EMAILS', payload: [...truly_new, ...existing] });
            saveCachedEmails(truly_new);
          }
        }
      } else {
        dispatch({ type: 'SET_EMAILS', payload: newEmails });
        saveCachedEmails(newEmails); // persist the full load — added 2026-08-14
        try { localStorage.setItem('nora_email_cache_scope', 'all-v1'); } catch {}
      }
      dispatch({ type: 'SET_EMAILS_LOADED_AT', payload: Date.now() });
    } catch (err) {
      console.error('loadEmails:', err);
      // Shown for a genuine full load's failure, not a background
      // incremental check — a routine "check for anything new" pass
      // failing shouldn't nag the user with an error banner over
      // what's already showing correctly.
      if (!doIncremental) setInboxLoadError(err?.message || 'Could not load your inbox.');
    }
    if (!doIncremental) setLoading(false);
    if (doIncremental) setCheckingForUpdates(false);
  }, [folder, state.currentUser, state.emails, state.emailsLoadedAt]);

  // Fixed 2026-08-14, on request: this is the actual end-goal piece —
  // a full app close wipes state.emails entirely (it's just React
  // state, nothing persisted), so this effect previously always saw
  // existing.length === 0 on a fresh app start and did a full,
  // 500-email reload every single time, no matter how recently the
  // app had last been used. Now checks the real, persistent IndexedDB
  // cache first: if it has data, show it instantly (no wait at all),
  // then do an incremental fetch for anything new since the newest
  // cached email — not a full reload. Only a genuinely first-ever
  // load (empty cache) does the full fetch.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const existing = state.emails || [];
      if (existing.length > 0) {
        // Already have in-memory state this session — just check for
        // anything new, same as before, no need to touch the cache.
        const lastLoaded = state.emailsLoadedAt || 0;
        const isStale = Date.now() - lastLoaded > 5 * 60 * 1000;
        if (isStale) {
          // Fixed 2026-08-19, real, confirmed bug: this only ever
          // checked the LOCAL database for anything newer than the
          // cache — it never actually asked Outlook for new mail. The
          // only two things that did were the 3-minute auto-sync
          // interval and the manual refresh button — which is exactly
          // why opening the app showed nothing new immediately, but
          // hitting refresh (or waiting ~3 minutes) did. Now genuinely
          // syncs with Outlook first, same as those two paths, before
          // checking the database.
          try {
            if (!syncingRef.current) {
              syncingRef.current = true;
              await invokeSyncOutlookWithTimeout();
              syncingRef.current = false;
            }
          } catch (err) {
            console.warn('[initial-load sync] error:', err);
            syncingRef.current = false;
          }
          loadEmails({ incremental: true });
        }
        return;
      }
      // Fixed 2026-08-18, on request: while this effect was reading
      // the on-device cache (a real, if brief, async gap), nothing
      // set the loading state — the UI could show 'No emails in
      // Inbox' for a moment even though data genuinely hadn't loaded
      // yet, not because the inbox was actually empty. Now shows a
      // real loading state for this window specifically.
      setLoading(true);
      // Fixed 2026-09-17, real, confirmed bug — reported live as
      // Inbox stuck permanently on "Loading..." with zero console
      // errors: a hung IndexedDB promise (root cause: connections
      // never being closed, fixed in emailCache.js) left this await
      // never settling either way, so setLoading(false) below never
      // ran. This is the safety net on top of that real fix: cap how
      // long the cache read gets to block the UI at all — if it
      // hasn't resolved in 4s, proceed as if the cache were empty
      // (falls through to a genuine fetch below) rather than leaving
      // the person staring at a spinner forever, regardless of cause.
      let cached = await Promise.race([
        loadCachedEmails(),
        new Promise(resolve => setTimeout(() => resolve([]), 4000)),
      ]);
      // A cache saved before every folder was loaded together only holds the inbox, so start again from the server once.
      try { if (localStorage.getItem('nora_email_cache_scope') !== 'all-v1') cached = []; } catch { /* no storage: use as is */ }
      if (cancelled) return;
      setLoading(false);
      if (cached.length > 0) {
        dispatch({ type: 'SET_EMAILS', payload: cached });
        // Added 2026-08-21, real, confirmed bug — reported live as a
        // recent regression: the paperclip attachment indicator
        // missing on emails that genuinely have one. Traced to the
        // caching system itself (built a few days ago, matching
        // 'recent development'): the has_attachments flag is only
        // ever set on a genuine database query — never re-checked on
        // a cache read. If an email got synced and cached slightly
        // before its attachment finished linking in the database (a
        // real, plausible timing gap between the two), it was cached
        // with the flag wrong, permanently — nothing ever re-verified
        // it afterwards. Re-checks the most recent 50 cached emails
        // against the database directly here and corrects both state
        // and the cache for any mismatch found.
        (async () => {
          try {
            const recent = [...cached].sort((a, b) => new Date(b.received_at || 0) - new Date(a.received_at || 0)).slice(0, 50);
            const ids = recent.map(e => e.id).filter(Boolean);
            if (!ids.length) return;
            const { data: hasAttach } = await sb.from('email_attachments').select('email_id').in('email_id', ids);
            const attachedSet = new Set((hasAttach || []).map(a => a.email_id));
            const mismatches = recent.filter(e => !!e.has_attachments !== attachedSet.has(e.id));
            if (!mismatches.length) return;
            mismatches.forEach(e => updateCachedEmail(e.id, { has_attachments: attachedSet.has(e.id) }));
            dispatch({
              type: 'SET_EMAILS',
              payload: cached.map(e => attachedSet.has(e.id) !== !!e.has_attachments
                ? { ...e, has_attachments: attachedSet.has(e.id) }
                : e),
            });
          } catch (err) {
            console.warn('[attachment recheck] error:', err);
          }
        })();
        // Links can change elsewhere (another device, the project screen, the automatic linker), and the saved copy
        // never learns of it because only newer emails are fetched. Re-read the link fields for the recent emails.
        (async () => {
          try {
            const recent = [...cached].sort((a, b) => new Date(b.received_at || 0) - new Date(a.received_at || 0)).slice(0, 400);
            const fresh = new Map();
            for (let i = 0; i < recent.length; i += 100) {
              const ids = recent.slice(i, i + 100).map(e => e.id).filter(Boolean);
              if (!ids.length) continue;
              const { data } = await sb.from('emails').select('id,project_id,link_status,manually_linked').in('id', ids);
              (data || []).forEach(r => fresh.set(r.id, r));
            }
            const changed = recent.filter(e => { const r = fresh.get(e.id); return r && ((r.project_id || null) !== (e.project_id || null) || (r.link_status || null) !== (e.link_status || null)); });
            if (!changed.length || cancelled) return;
            changed.forEach(e => { const r = fresh.get(e.id); updateCachedEmail(e.id, { project_id: r.project_id, link_status: r.link_status, manually_linked: r.manually_linked }); });
            const byId = new Map(changed.map(e => [e.id, fresh.get(e.id)]));
            dispatch({ type: 'SET_EMAILS', payload: (emailsRef.current?.length ? emailsRef.current : cached).map(e => byId.has(e.id) ? { ...e, project_id: byId.get(e.id).project_id, link_status: byId.get(e.id).link_status, manually_linked: byId.get(e.id).manually_linked } : e) });
          } catch (err) {
            console.warn('[link recheck] error:', err);
          }
        })();
        // Same fix as above — genuinely sync with Outlook first, not
        // just check the local database.
        try {
          if (!syncingRef.current) {
            syncingRef.current = true;
            await invokeSyncOutlookWithTimeout();
            syncingRef.current = false;
          }
        } catch (err) {
          console.warn('[initial-load sync] error:', err);
          syncingRef.current = false;
        }
        loadEmails({ incremental: true, existingOverride: cached }); // check for anything new since the cache was last saved
      } else {
        loadEmails({ force: true }); // genuinely first-ever load — nothing cached yet
      }
    })();
    return () => { cancelled = true; };
  }, [folder, state.currentUser]);

  // Auto-sync every 3 minutes — only if not already syncing
  useEffect(() => {
    const interval = setInterval(async () => {
      if (syncingRef.current) return; // prevent overlap
      syncingRef.current = true;
      try {
        const { data, error } = await invokeSyncOutlookWithTimeout();
        if (!error && data?.newEmails > 0) {
          await loadEmails({ incremental: true });
          // Chain auto-draft immediately after sync — eliminates up to 15 min delay.
          // Skipped while Reply/Draft with Ely is open (see overlayOpenRef comment
          // above) — the actual scheduled cron still covers it within 15 min either way.
          if (!overlayOpenRef.current) {
            fetch('/api/cron-auto-draft', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-nora-manual': 'true' }, body: '{}' }).catch(() => {});
          }
        }
      } catch (err) {
        console.warn('[auto-sync] error:', err);
      } finally {
        syncingRef.current = false;
      }
    }, 3 * 60 * 1000); // 3 minutes

    return () => clearInterval(interval);
  }, [loadEmails]);

  // Added 2026-10-30, on request: deleting an email on one device (e.g. the
  // phone) removed it from the database but the other device (desktop) kept
  // showing it, because the background checks only ever look for NEWER mail
  // and never notice that something has gone. This asks the database which of
  // the latest emails still exist and drops any local copy that doesn't.
  // Emails are shared per account, so it behaves the same for every user and
  // either mail provider. Runs every 3 minutes and whenever the app comes back
  // to the foreground.
  const emailsRef = useRef([]);
  useEffect(() => { emailsRef.current = state.emails || []; }, [state.emails]);
  const activeFolderRef = useRef('Inbox');
  useEffect(() => { activeFolderRef.current = folder; }, [folder]);
  const reconcileDeletedEmails = useCallback(async () => {
    if (!sb) return;
    const local = emailsRef.current;
    if (!local.length) return;
    try {
      const LIMIT = 500;
      const { data, error } = await sb.from('emails')
        .select('id, received_at, junk_at, is_other')
        .order('received_at', { ascending: false, nullsFirst: false })
        .limit(LIMIT);
      if (error || !Array.isArray(data)) return; // never remove anything on a failed check
      const activeFolder = activeFolderRef.current;
      const belongs = r => (activeFolder === 'Junk' ? !!r.junk_at
        : activeFolder === 'Others' ? (!!r.is_other && !r.junk_at)
        : (!r.junk_at && !r.is_other));
      const gone = findDeletedEmailIds(local, data, LIMIT, belongs);
      if (!gone.length) return;
      const goneSet = new Set(gone);
      dispatch({ type: 'SET_EMAILS', payload: (emailsRef.current || []).filter(e => !goneSet.has(e.id)) });
      deleteCachedEmails(gone);
      setSelectedEmail(prev => (prev && goneSet.has(prev.id) ? null : prev));
      setCheckedIds(prev => { const n = new Set([...prev].filter(id => !goneSet.has(id))); return n.size === prev.size ? prev : n; });
    } catch (err) {
      console.warn('[Inbox] deleted-email check failed:', err?.message || err);
    }
  }, [dispatch]);
  useEffect(() => {
    const interval = setInterval(reconcileDeletedEmails, 3 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') reconcileDeletedEmails(); };
    document.addEventListener('visibilitychange', onVisible);
    const first = setTimeout(reconcileDeletedEmails, 5000);
    return () => { clearInterval(interval); clearTimeout(first); document.removeEventListener('visibilitychange', onVisible); };
  }, [reconcileDeletedEmails]);

  // Load draft IDs for inbox badge — reload periodically
  const [draftEmailIds, setDraftEmailIds] = useState(new Set());
  const loadDraftIds = useCallback(() => {
    if (!sb) return;
    sb.from('email_auto_drafts')
      .select('email_id')
      .eq('status', 'pending')
      .then(({ data, error }) => {
        if (error) { console.warn('[AutoDraft] query error:', error.message); return; }
        const ids = new Set((data || []).map(d => String(d.email_id)));
        console.log('[AutoDraft] loaded', ids.size, 'draft IDs');
        setDraftEmailIds(ids);
      })
      .catch(e => console.warn('[AutoDraft] failed:', e));
  }, []);

  useEffect(() => {
    loadDraftIds();
    // Reload every 2 minutes to pick up new auto-drafts
    const interval = setInterval(loadDraftIds, 2 * 60 * 1000);
    return () => clearInterval(interval);
  }, [loadDraftIds]);

  const loadThread = useCallback(async (email) => {
    if (!sb || !email.thread_id) { setThreadEmails([email]); return; }
    try {
      const { data } = await sb.from('emails').select('*').eq('thread_id', email.thread_id).order('received_at', { ascending: true });
      setThreadEmails(data && data.length > 0 ? data : [email]);
    } catch { setThreadEmails([email]); }
  }, []);

  const [appointmentPrompt, setAppointmentPrompt] = useState(null);
  const [bookingOverlay, setBookingOverlay] = useState(null); // pre-filled booking form

  const [autoDraft, setAutoDraft] = useState(null);

  const handleSelect = async (email) => {
    if (inboxListRef.current) inboxScrollPositionRef.current = inboxListRef.current.scrollTop;
    setSelectedEmail(email);
    setAppointmentPrompt(null);
    setAutoDraft(null);
    loadThread(email);
    // Load auto-draft if one exists for this email
    if (sb && email.id) {
      sb.from('email_auto_drafts')
        .select('*')
        .eq('email_id', email.id)
        .eq('status', 'pending')
        .maybeSingle()
        .then(({ data }) => { if (data) setAutoDraft(data); })
        .catch(() => {});
    }
    if (isMobile) setMobileShowEmail(true);
    if (!email.is_read && sb) {
      await sb.from('emails').update({ is_read: true }).eq('id', email.id);
      dispatch({ type: 'UPDATE_EMAIL', payload: { id: email.id, is_read: true } });
      // Fixed 2026-08-19, real confirmed bug: this updated the
      // database and in-memory state, but never the local cache — a
      // real refresh reads the cache first, so it showed the old,
      // stale unread status, undoing what was just done.
      updateCachedEmail(email.id, { is_read: true });
    }

    // ── Silent appointment detection ──────────────────────────────────────
    // Run in background — check if email contains a proposed date/time
    setTimeout(async () => {
      try {
        const res = await fetch('/api/detect-appointment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email_id: email.id,
            subject: email.subject || '',
            body: stripHtml(email.body || email.body_text || '').slice(0, 3000),
            from: email.from || email.sender_name || email.from_email || '',
            thread_id: email.thread_id || null,
          }),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.appointment_detected) {
          setAppointmentPrompt(data);
        }
      } catch { /* silent — never interrupt the user */ }
    }, 800); // slight delay so email renders first
  };

  // Fix 2: Refresh calls Supabase sync_outlook edge function, not /api/sync-emails
  const handleSync = async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const { data: result, error: syncErr } = await invokeSyncOutlookWithTimeout();
if (syncErr) throw syncErr;
      await new Promise(r => setTimeout(r, 1000));
      try { await sb.rpc('match_emails_to_projects') } catch(_) {}
      // Chain auto-draft immediately after sync — eliminates up to 15 min delay
      fetch('/api/cron-auto-draft', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-nora-manual': 'true' }, body: '{}' }).catch(() => {});
      // Fixed 2026-08-14, on request: this previously called loadEmails()
      // with no arguments — once data was more than 5 minutes stale,
      // that silently fell through to a full reload of up to 500
      // emails, replacing the whole list, contradicting the actual goal
      // ('refresh should just check for what's new'). The incremental
      // path already existed and was already proven working elsewhere
      // (the 3-minute auto-sync interval) — the manual button just
      // wasn't using it.
      if (!result?.data || result?.data?.newEmails > 0) {
        await loadEmails({ incremental: true });
      }
    } catch (err) {
      console.warn('Sync error:', err);
      await loadEmails({ incremental: true });
    } finally {
      setSyncing(false);
      syncingRef.current = false;
    }
  };

  const handleSendReply = async ({ to, cc, subject, body: emailBody, replyToId, attachments = [], createTask = false }) => {
    if (!sb) return;

    // Fixed 2026-09-17, on request: this always called
    // send_email_via_microsoft (Outlook) unconditionally — no
    // Gmail-send capability existed at all before tonight, only
    // Gmail sync. Same fix as useEmails.js's sendEmail: detect the
    // account's actual provider and route accordingly.
    const resolvedUserId = state.currentUser?.id || null;
    const integrations = resolvedUserId ? await getUserIntegrations(resolvedUserId) : { email_provider: 'outlook' };
    const isGmail = integrations.email_provider === 'gmail';

    const funcPayload = {
      // Fixed 2026-09-12, real, confirmed bug: this edge function
      // previously had no way to know which Nora user was sending —
      // it just grabbed whichever Outlook account happened to be
      // first in the whole table, meaning every user's sent email
      // would have gone out through the same, single account
      // regardless of who actually connected what. Now identifies
      // the correct account explicitly. The Gmail function expects
      // the real UUID (matches user_integrations.user_id); the
      // Outlook one expects the email (matches email_accounts.user_id's
      // existing convention) — kept as two separate values rather
      // than assuming one format works for both.
      user_id: isGmail ? resolvedUserId : (state.currentUser?.email || state.currentUser?.id || null),
      to_email: to,
      cc_email: cc || null,
      subject: subject,
      body: emailBody,
      reply_to_message_id: replyToId || null,
      attachments,
    };

    const { data, error } = await sb.functions.invoke(isGmail ? 'send_email_via_gmail' : 'send_email_via_microsoft', {
      body: funcPayload,
    });

    if (error || data?.error) {
      const msg = await edgeErrorMessage(error, data);
      if (msg.toLowerCase().includes('token') || msg.toLowerCase().includes('expired') || msg.toLowerCase().includes('reconnect')) {
        throw new Error(isGmail
          ? 'Your Gmail account connection has expired. Go to Settings → Email → Reconnect, then try again.'
          : 'Your Microsoft account connection has expired. Go to Settings → Email → Reconnect, then try again.');
      }
      throw new Error('Could not send email: ' + msg);
    }

    // Save as sent in DB — select() returns the row ID so we can embed it
    let sentEmailId = null;
    try {
      const { data: sentRows, error: insertError } = await sb.from('emails').insert([{
        subject,
        body: emailBody,
        is_sent: true,
        is_read: true,
        // Fixed 2026-09-17: previously hardcoded sender_email to
        // 'help@sq1consulting.co.uk' unconditionally — every sent
        // email, from any user, was recorded in the database as sent
        // by that one account. Same class of bug as the
        // SOC/OneDrive/useEly fixes. Now uses the actual logged-in
        // user, matching the identity already used a few lines above
        // for the real Microsoft send call.
        sender_email: state.currentUser?.email || state.currentUser?.id || null,
        to_email: to,
        thread_id: replyToId || null,
        // Fixed 2026-09-03, real, severe, confirmed bug found while
        // directly answering a question live: this insert never
        // included project_id at all. The sent email was embedded
        // correctly, but a project-scoped semantic search filters
        // by project_id — so it could never actually be found by
        // one, despite the embedding existing. Inherits from the
        // original email being replied to, the same source every
        // other field on this send path already reads from.
        project_id: email?.project_id || null,
        received_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      }]).select('id');
      if (insertError) console.warn('Sent email DB insert warning:', insertError.message);
      sentEmailId = sentRows?.[0]?.id || null;
      // Embed the sent email now we have the ID (fire and forget)
      if (sentEmailId) {
        fetch('/api/embed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'embed_record', record_id: sentEmailId, table: 'emails' }),
        }).catch(() => {});
      }
    } catch (insertErr) {
      console.warn('Sent email DB insert warning:', insertErr?.message || insertErr);
    }

    if (replyToId) {
      await sb.from('emails').update({ is_replied: true }).eq('id', replyToId);
      dispatch({ type: 'UPDATE_EMAIL', payload: { id: replyToId, is_replied: true } });
      updateCachedEmail(replyToId, { is_replied: true }); // same fix as mark-as-read above

      // Added 2026-09-19, on request: distinct from drafting - this
      // only fires once a reply that actually originated from Nora's
      // auto-draft has genuinely been SENT. Detected by checking for
      // a 'used' email_auto_drafts row for this email (set the moment
      // "Use this draft" is clicked, before the send itself happens) -
      // this is what distinguishes "this send followed Nora's draft"
      // from an ordinary manual reply, without needing to thread that
      // fact through the whole reply-composer state. Deliberately
      // does NOT touch is_read anywhere in this block, on explicit
      // request - the user wants to be able to tell "have I personally
      // looked at this" independently of anything Nora did.
      try {
        const { data: usedDrafts } = await sb
          .from('email_auto_drafts')
          .select('id')
          .eq('email_id', replyToId)
          .eq('status', 'used')
          .limit(1);

        if (usedDrafts?.length) {
          const respondedAt = new Date().toISOString();
          await sb.from('emails').update({ ai_auto_responded: true, ai_auto_responded_at: respondedAt }).eq('id', replyToId);
          dispatch({ type: 'UPDATE_EMAIL', payload: { id: replyToId, ai_auto_responded: true, ai_auto_responded_at: respondedAt } });
          updateCachedEmail(replyToId, { ai_auto_responded: true, ai_auto_responded_at: respondedAt });

          await sb.from('email_auto_drafts').update({ status: 'sent' }).eq('id', usedDrafts[0].id);

          // Every auto-response sent creates a real to-do task, not
          // only the ones Nora's own draft flagged as uncertain - the
          // explicit goal is that nothing sent on the user's behalf
          // can silently be forgotten about.
          const resolvedUid = state.currentUser?.id || null;
          if (resolvedUid) {
            await sb.from('tasks').insert({
              title: 'Nora sent an auto-response: ' + (subject || 'no subject'),
              description: 'Review what was sent and confirm nothing further is needed from you.',
              due_date: new Date().toISOString().slice(0, 10),
              task_type: 'email',
              source: 'assistant',
              status: 'open',
              project_id: selectedEmail?.project_id || null,
              linked_email_message_id: replyToId,
              user_id: resolvedUid,
            });
            window.dispatchEvent(new Event('nora:task-added'));
          }
        }
      } catch (autoRespondErr) {
        console.warn('[handleSendReply] auto-response flagging/task creation failed:', autoRespondErr?.message);
      }
    }

    // Embed the sent email (fire and forget) — enables semantic search
    // We don't have the DB row ID at this point, so embed after insert via the replyToId thread
    // Extract key facts into project memory in background (fire and forget)
    // Look up project_id from the email being replied to in state
    const replyEmail = replyToId ? state.emails?.find(e => e.id === replyToId) : null;
    const linkedProjectId = replyEmail?.project_id || selectedEmail?.project_id || state.selectedProjectId;
    if (linkedProjectId && emailBody) {
      const { data: { session: authSession1 } } = await sb.auth.getSession();
      fetch('/api/extract-email-memory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authSession1?.access_token ? { 'Authorization': `Bearer ${authSession1.access_token}` } : {}),
        },
        body: JSON.stringify({
          project_id: linkedProjectId,
          subject,
          body: emailBody,
          direction: 'sent',
          to_address: to,
          received_at: new Date().toISOString(),
        }),
      }).catch(() => {});
    }
    // Create follow-up task if checkbox was ticked
    if (createTask && linkedProjectId) {
      try {
        const due = new Date();
        due.setDate(due.getDate() + 10);
        const dueIso = due.toISOString().slice(0, 10);
        await sb.from('tasks').insert([{
          project_id: linkedProjectId,
          title: `Awaiting response — ${to}`,
          description: `Follow-up on email sent to ${to}: ${subject}`,
          status: 'open',
          due_date: dueIso,
          priority: 'normal',
          // Fixed 2026-09-13, on request: task_type now uses the
          // real to-do list categorisation ('email', not
          // 'email_response'), source: 'manual' marks it as
          // user-created for the blue/purple-text distinction
          // (versus green for assistant-generated ones), and this is
          // now linked to the actual email so the to-do list can open
          // straight to it.
          task_type: 'email',
          source: 'manual',
          linked_email_message_id: sentEmailId || null,
          metadata: JSON.stringify({ to_email: to, subject, sent_at: new Date().toISOString() }),
        }]);
      } catch (taskErr) {
        console.warn('[Inbox] Follow-up task creation failed:', taskErr?.message);
      }
    }
  };


  const handleEmailLinked = async (email, projectId) => {
    // The list reloads from a saved copy on this device; without this the old (unlinked) copy came back after a refresh.
    try {
      state.emails.forEach(e => {
        const sameEmail = e.id === email.id;
        const sameThread = email.thread_id && e.thread_id === email.thread_id;
        if (sameEmail || sameThread) updateCachedEmail(e.id, { project_id: projectId, link_status: sameEmail ? 'manually_linked' : 'auto_linked', manually_linked: sameEmail ? true : e.manually_linked });
      });
    } catch { /* cache is best-effort */ }
    dispatch({ type: 'SET_EMAILS', payload: state.emails.map(e => {
      const sameEmail = e.id === email.id;
      const sameThread = email.thread_id && e.thread_id === email.thread_id;
      if (!sameEmail && !sameThread) return e;
      return {
        ...e,
        project_id: projectId,
        link_status: sameEmail ? 'manually_linked' : 'auto_linked',
        manually_linked: sameEmail ? true : e.manually_linked,
        project_match_confidence: sameEmail ? 100 : 90,
        project_match_source: sameEmail ? 'manual_preview_banner' : 'thread_inherited',
      };
    })});

    setSelectedEmail(prev => prev && (prev.id === email.id || (email.thread_id && prev.thread_id === email.thread_id))
      ? {
          ...prev,
          project_id: projectId,
          link_status: prev.id === email.id ? 'manually_linked' : 'auto_linked',
          manually_linked: prev.id === email.id ? true : prev.manually_linked,
          project_match_confidence: prev.id === email.id ? 100 : 90,
          project_match_source: prev.id === email.id ? 'manual_preview_banner' : 'thread_inherited',
        }
      : prev);

    // Embed the linked email (fire and forget) — enables semantic search
    fetch('/api/embed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'embed_record', record_id: email.id, table: 'emails' }),
    }).catch(() => {});

    // Fire GPT-4o extraction for the linked email (fire and forget)
    const emailBody = email.body || email.body_preview || '';
    if (projectId && emailBody) {
      const { data: { session: authSession2 } } = await sb.auth.getSession();
      fetch('/api/extract-email-memory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authSession2?.access_token ? { 'Authorization': `Bearer ${authSession2.access_token}` } : {}),
        },
        body: JSON.stringify({
          project_id: projectId,
          email_id: email.id,
          subject: email.subject || '(No subject)',
          body: emailBody,
          // Fixed 2026-09-17: previously compared against a hardcoded
          // 'help@sq1consulting.co.uk' to guess direction — same
          // class of bug as the SOC/OneDrive/useEly fixes, and the
          // same fix already applied to the Inbox own-sender filter
          // earlier tonight (commit 61f42170). Uses the actual
          // logged-in user now.
          direction: email.direction || (email.sender_email === state.currentUser?.email ? 'sent' : 'received'),
          from_address: email.sender_email || email.sender_name || '',
          to_address: email.to_email || '',
          received_at: email.received_at || email.created_at,
        }),
      }).catch(() => {});
    }
  };

  const handleBulkLinkToProject = async () => {
    if (!sb || checkedIds.size === 0 || !bulkProjectId) return;
    setBulkLinking(true);
    const ids = [...checkedIds];
    const selectedEmails = state.emails.filter(e => checkedIds.has(e.id));

    try {
      await sb.from('emails').update({
        project_id: bulkProjectId,
        link_status: 'manually_linked',
        manually_linked: true,
        project_match_confidence: 100,
        project_match_source: 'manual_bulk_inbox',
      }).in('id', ids);

      await Promise.all(selectedEmails.map(email => insertProjectMemoryForEmail(email, bulkProjectId, 'manual_bulk_inbox')));
      try { ids.forEach(id => updateCachedEmail(id, { project_id: bulkProjectId, link_status: 'manually_linked', manually_linked: true })); } catch { /* cache is best-effort */ }

      dispatch({ type: 'SET_EMAILS', payload: state.emails.map(e => checkedIds.has(e.id)
        ? {
            ...e,
            project_id: bulkProjectId,
            link_status: 'manually_linked',
            manually_linked: true,
            project_match_confidence: 100,
            project_match_source: 'manual_bulk_inbox',
          }
        : e) });

      setSelectedEmail(prev => prev && checkedIds.has(prev.id)
        ? {
            ...prev,
            project_id: bulkProjectId,
            link_status: 'manually_linked',
            manually_linked: true,
            project_match_confidence: 100,
            project_match_source: 'manual_bulk_inbox',
          }
        : prev);

      setCheckedIds(new Set());
      setBulkProjectId('');
    } catch (err) {
      console.warn('Bulk project link failed:', err?.message || err);
      alert('Could not link the selected emails. Please try again.');
    }

    setBulkLinking(false);
  };

  const handleDelete = async (id) => {
    if (!sb || !window.confirm('Delete this email?')) return;
    await sb.from('emails').delete().eq('id', id);
    dispatch({ type: 'SET_EMAILS', payload: state.emails.filter(e => e.id !== id) });
    deleteCachedEmails([id]); // same fix as mark-as-read/replied above — otherwise reappears on refresh
    if (selectedEmail?.id === id) setSelectedEmail(null);
    setCheckedIds(prev => { const n = new Set(prev); n.delete(id); return n; });
  };

  // Added 2026-10-12, on request: one-click per-email switch (the no-entry
  // sign under each email's tick box) that stops/restores Nora's auto-reply
  // for that single email. Updates the list immediately.
  const handleToggleNoReply = async (emailId) => {
    if (!sb) return;
    const target = state.emails.find(e => e.id === emailId);
    if (!target) return;
    const next = !target.nora_no_reply;
    // Show the change straight away, undo it if saving fails.
    const apply = (value) => {
      dispatch({ type: 'SET_EMAILS', payload: state.emails.map(e => e.id === emailId ? { ...e, nora_no_reply: value } : e) });
      setSelectedEmail(prev => prev && prev.id === emailId ? { ...prev, nora_no_reply: value } : prev);
      try { updateCachedEmail(emailId, { nora_no_reply: value }); } catch { /* cache is best-effort */ }
    };
    apply(next);
    const { error } = await sb.from('emails').update({ nora_no_reply: next }).eq('id', emailId);
    if (error) {
      apply(!next);
      alert('Could not change this setting: ' + error.message);
    }
  };

  // Added 2026-10-30, on request: select emails and mark them as junk. They move
  // to the Junk folder and the database deletes them 30 days later (purge_junk_emails).
  // "Not junk" in the Junk folder puts them back. Works the same for every user and
  // either mail provider because it only changes Nora's own copy.
  //
  // 27 Nov 2026: marking as junk can also remember the sender (or the whole domain) in blocked_senders.
  // The mail sync checks that table before saving anything, so later mail from them never arrives
  // (no AI involved). "Not junk" removes the rule again. mode: 'none' | 'sender' | 'domain'.
  const [junkDialog, setJunkDialog] = useState(null); // { kind: 'junk' | 'others', senders: [...] } while choosing
  const sendersForChecked = () => {
    const idSet = new Set(checkedIds);
    return sendersOf([...(state.emails || []), ...(searchResults || [])].filter(e => idSet.has(e.id)));
  };
  const askMarkJunk = () => {
    const senders = sendersForChecked();
    if (!senders.length) { handleMarkJunk(true, 'none'); return; }
    setJunkDialog({ kind: 'junk', senders });
  };
  const askMoveToOthers = () => {
    const senders = sendersForChecked();
    if (!senders.length) { handleMoveToOthers('none'); return; }
    setJunkDialog({ kind: 'others', senders });
  };
  // Move the selected emails to Others, and (optionally) file future mail from the same sender/domain there too.
  const handleMoveToOthers = async (mode = 'none') => {
    if (!sb || checkedIds.size === 0) return;
    const ids = [...checkedIds];
    const senders = sendersForChecked();
    const { error } = await sb.from('emails').update({ is_other: true }).in('id', ids);
    if (error) { alert('Could not move these emails: ' + error.message); return; }
    try {
      if (mode !== 'none') {
        const rows = blockRowsFor(senders, mode, 'others');
        if (rows.length) {
          const { error: ruleErr } = await sb.from('blocked_senders').upsert(rows, { onConflict: 'user_id,kind,value' });
          if (ruleErr) alert('Moved to Others, but could not remember the sender: ' + ruleErr.message);
        }
      }
    } catch (err) { console.warn('[Inbox] sender rule save failed:', err?.message || err); }
    setJunkDialog(null);
    const idSet = new Set(ids);
    dispatch({ type: 'SET_EMAILS', payload: state.emails.filter(e => !idSet.has(e.id)) });
    deleteCachedEmails(ids);
    if (idSet.has(selectedEmail?.id)) setSelectedEmail(null);
    setCheckedIds(new Set());
  };
  const handleMarkNotOther = async () => {
    if (!sb || checkedIds.size === 0) return;
    const ids = [...checkedIds];
    const senders = sendersForChecked();
    const { error } = await sb.from('emails').update({ is_other: false }).in('id', ids);
    if (error) { alert('Could not move these emails: ' + error.message); return; }
    try { // stop filing this sender (and its domain) under Others
      for (const s of senders) {
        if (!s.userId) continue;
        await sb.from('blocked_senders').delete().eq('user_id', s.userId).eq('action', 'others').eq('kind', 'email').eq('value', s.address);
        await sb.from('blocked_senders').delete().eq('user_id', s.userId).eq('action', 'others').eq('kind', 'domain').eq('value', s.domain);
      }
    } catch (err) { console.warn('[Inbox] sender rule removal failed:', err?.message || err); }
    const idSet = new Set(ids);
    dispatch({ type: 'SET_EMAILS', payload: state.emails.filter(e => !idSet.has(e.id)) });
    deleteCachedEmails(ids);
    if (idSet.has(selectedEmail?.id)) setSelectedEmail(null);
    setCheckedIds(new Set());
  };
  const handleMarkJunk = async (junk, mode = 'none') => {
    if (!sb || checkedIds.size === 0) return;
    const ids = [...checkedIds];
    const senders = sendersForChecked();
    const { error } = await sb.from('emails').update({ junk_at: junk ? new Date().toISOString() : null }).in('id', ids);
    if (error) { alert('Could not update these emails: ' + error.message); return; }
    try {
      if (junk && mode !== 'none') {
        const rows = blockRowsFor(senders, mode);
        if (rows.length) {
          const { error: blockErr } = await sb.from('blocked_senders').upsert(rows, { onConflict: 'user_id,kind,value' });
          if (blockErr) alert('Moved to Junk, but could not remember the sender: ' + blockErr.message);
        }
      } else if (!junk) {
        // Not junk: remove any rule for these senders (and their domains) so their mail arrives again.
        for (const s of senders) {
          if (!s.userId) continue;
          await sb.from('blocked_senders').delete().eq('user_id', s.userId).eq('action', 'block').eq('kind', 'email').eq('value', s.address);
          await sb.from('blocked_senders').delete().eq('user_id', s.userId).eq('action', 'block').eq('kind', 'domain').eq('value', s.domain);
        }
      }
    } catch (err) { console.warn('[Inbox] blocked_senders update failed:', err?.message || err); }
    setJunkDialog(null);
    const idSet = new Set(ids);
    dispatch({ type: 'SET_EMAILS', payload: state.emails.filter(e => !idSet.has(e.id)) });
    deleteCachedEmails(ids); // they leave the current folder either way; the next load fetches the right copy
    if (idSet.has(selectedEmail?.id)) setSelectedEmail(null);
    setCheckedIds(new Set());
  };

  const handleMassDelete = async () => {
    if (!sb || checkedIds.size === 0 || !window.confirm(`Delete ${checkedIds.size} emails?`)) return;
    await sb.from('emails').delete().in('id', [...checkedIds]);
    dispatch({ type: 'SET_EMAILS', payload: state.emails.filter(e => !checkedIds.has(e.id)) });
    deleteCachedEmails([...checkedIds]);
    if (checkedIds.has(selectedEmail?.id)) setSelectedEmail(null);
    setCheckedIds(new Set());
  };

  const toggleCheck = (id) => setCheckedIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // When server search is active (3+ chars), use Supabase results directly
  // Fixed 2026-08-13: any non-empty search now always uses real
  // database results (searchResults), never falls back to filtering
  // only whatever emails happen to be loaded locally — matching the
  // requirement that search must always query the full database.
  const sharedEmails = state?.emails || [];
  const projectScoped = projectId
    ? (() => {
        const mine = sharedEmails.filter(e => String(e.project_id) === String(projectId));
        const have = new Set(mine.map(e => e.id));
        return [...mine, ...projectEmails.filter(e => !have.has(e.id))];
      })()
    : sharedEmails;
  const emailsToFilter = search && search.trim()
    ? (projectId ? (searchResults || []).filter(e => String(e.project_id) === String(projectId)) : (searchResults || []))
    : projectScoped;
  const filtered = emailsToFilter.filter(e => {
    // Junk is shown only in the Junk folder, and nothing else is shown there
    if (folder === 'Junk') return !!e.junk_at;
    if (e.junk_at) return false;
    if (folder === 'Others') return !!e.is_other;
    if (e.is_other) return false;
    // Filter by active folder first
    if (folder === 'Inbox') {
      const f = (e.folder || '').toLowerCase();
      const isSent = e.is_sent || f === 'sent' || f === 'sent items';
      const isDraft = e.is_draft;
      if (isSent || isDraft) return false;
    } else if (folder === 'Sent') {
      const f = (e.folder || '').toLowerCase();
      const isSent = e.is_sent || f === 'sent' || f === 'sent items';
      if (!isSent) return false;
    } else if (folder === 'Drafts') {
      if (!e.is_draft) return false;
    } else if (folder === 'Unread') {
      if (e.is_read) return false;
    } else if (folder === 'Flagged') {
      if (!e.flagged) return false;
    }
    // Fixed 2026-08-13: the search-term matching below was redundant
    // and stale — emailsToFilter (above) already selects the correct
    // source (real database search results, or the locally loaded list
    // when not searching) before this function ever runs. This now only
    // needs to apply folder filtering on top of that already-correct set.
    return true;
  });
  // Fixed 2026-08-18, real, confirmed root cause of repeated reports
  // of the inbox showing stale/out-of-order content (emails from
  // today mixed with mid-July ones): the displayed list was NEVER
  // explicitly sorted by date anywhere in this pipeline — it simply
  // trusted whatever order the underlying source happened to provide.
  // A fresh database fetch happens to come back sorted, since
  // Supabase sorts server-side, which is why this was never obvious.
  // But the on-device cache (IndexedDB) does NOT guarantee date order
  // on a plain read, and nothing ever re-sorted after loading from
  // it — so the actual displayed order was just whatever order the
  // cache happened to return rows in, genuinely mixing old and new.
  // This sorts unconditionally, every time, regardless of source, so
  // display order can never again depend on an assumption about how
  // the data arrived.
  filtered.sort((a, b) => new Date(b.received_at || b.created_at || 0) - new Date(a.received_at || a.created_at || 0));

  const unreadCount = projectScoped.filter(e => !e.is_read && !e.junk_at && !e.is_other).length;
  const allChecked  = filtered.length > 0 && checkedIds.size === filtered.length;

  return (
    <>
    {junkDialog && (() => {
      const senders = junkDialog.senders;
      const domains = [...new Set(senders.filter(s => s.canDomain).map(s => s.domain))];
      const btn = { padding: '9px 12px', borderRadius: 10, fontSize: 13, cursor: 'pointer', textAlign: 'left', border: '1px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', fontWeight: 600 };
      return (
        <div onClick={() => setJunkDialog(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, maxWidth: 380, width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{junkDialog.kind === 'others' ? 'Move to Others' : 'Move to Junk'}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text2)', lineHeight: 1.45 }}>
              {junkDialog.kind === 'others'
                ? <>Should future emails from {senders.length === 1 ? 'this sender' : 'these senders'} go to Others too? They are still saved so you can read them, but Nora does nothing else with them.</>
                : <>Should future emails from {senders.length === 1 ? 'this sender' : 'these senders'} be blocked too? Blocked mail never reaches Nora at all.</>}
              <div style={{ marginTop: 6, color: 'var(--text3)', wordBreak: 'break-all' }}>{senders.slice(0, 4).map(s => s.address).join(', ')}{senders.length > 4 ? ` and ${senders.length - 4} more` : ''}</div>
            </div>
            <button style={btn} onClick={() => (junkDialog.kind === 'others' ? handleMoveToOthers('sender') : handleMarkJunk(true, 'sender'))}>{junkDialog.kind === 'others' ? 'Send' : 'Block'} {senders.length === 1 ? 'this sender' : 'these senders'}{junkDialog.kind === 'others' ? ' to Others' : ''}</button>
            {domains.length > 0 && (
              <button style={btn} onClick={() => (junkDialog.kind === 'others' ? handleMoveToOthers('domain') : handleMarkJunk(true, 'domain'))}>{junkDialog.kind === 'others' ? 'Send everything from' : 'Block everything from'} {domains.slice(0, 3).join(', ')}{domains.length > 3 ? '…' : ''}{junkDialog.kind === 'others' ? ' to Others' : ''}</button>
            )}
            {/* Others always remembers the sender (a one-off move would just let the next email back into the inbox); Junk keeps a one-off option because junked mail is deleted after 30 days anyway. */}
            {junkDialog.kind === 'junk' && <button style={btn} onClick={() => handleMarkJunk(true, 'none')}>Just move these emails</button>}
            <button style={{ ...btn, background: 'transparent', fontWeight: 500, color: 'var(--text3)' }} onClick={() => setJunkDialog(null)}>Cancel</button>
          </div>
        </div>
      );
    })()}
    <div ref={fillRef} style={{ display: 'flex', height: projectId ? (fill ? fill.height : 'calc(100vh - 190px)') : 'calc(100vh - 57px)', overflow: 'hidden', background: 'var(--bg)', ...(projectId && fill ? { marginLeft: -fill.left, marginRight: -fill.right, marginBottom: -fill.bottom } : {}) }}>
      {replyOverlay && selectedEmail && (
        <ReplyOverlay
          email={selectedEmail}
          mode={replyOverlay.mode}
          threadEmails={threadEmails}
          prefillBody={replyOverlay.prefillBody}
          prefillTo={replyOverlay.prefillTo}
          prefillSubject={replyOverlay.prefillSubject}
          initialOpenEly={replyOverlay.openEly}
          onSend={handleSendReply}
          onClose={() => setReplyOverlay(null)}
        />
      )}

      {/* Left panel — hidden on mobile when email is open */}
      <div style={{
        width: isMobile ? '100%' : 360,
        minWidth: isMobile ? 'unset' : 300,
        display: isMobile && mobileShowEmail ? 'none' : 'flex',
        flexDirection: 'column',
        borderRight: isMobile ? 'none' : '1px solid var(--border)',
        flexShrink: 0,
        background: 'var(--bg)',
      }}>
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 7, alignItems: 'center', flexShrink: 0, background: 'var(--bg2)' }}>
          {/* Fixed 2026-08-14, on request: removed — the top-level
              hamburger menu already provides navigation back to the
              dashboard, and this button was crowding the folder
              dropdown next to it, causing it to squash. */}
          <button onClick={() => onOpenComposer?.({ mode: 'compose', ...(projectId ? { projectId } : {}) })} className="btn btn-primary btn-sm" style={{ cursor: 'pointer', borderRadius: 99 }}>✎ Compose</button>
          <div style={{ position: 'relative', flex: 1 }} ref={folderRef}>
            <button onClick={() => setFolderOpen(v => !v)} style={{ width: '100%', padding: '5px 10px', border: '1px solid var(--border)', borderRadius: 99, background: 'var(--bg3)', color: 'var(--text2)', fontSize: 12.5, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>☰ {folder}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                {folder === 'Inbox' && unreadCount > 0 && <span style={{ background: 'var(--red)', color: '#fff', borderRadius: 99, fontSize: 10, padding: '1px 5px', fontWeight: 700 }}>{unreadCount}</span>}
                <span style={{ fontSize: 10, color: 'var(--text3)' }}>▾</span>
              </div>
            </button>
            {folderOpen && (
              <div style={{ position: 'absolute', top: '110%', left: 0, right: 0, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden', zIndex: 100, boxShadow: '0 4px 20px rgba(0,0,0,0.2)' }}>
                {FOLDERS.map(f => (
                  <div key={f} onClick={() => { setFolder(f); setFolderOpen(false); }} style={{ padding: '9px 14px', fontSize: 13, cursor: 'pointer', background: folder === f ? 'var(--blue-bg)' : 'transparent', color: folder === f ? 'var(--blue)' : 'var(--text)', fontWeight: folder === f ? 600 : 400, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    {f}
                    {f === 'Inbox' && unreadCount > 0 && <span style={{ background: 'var(--red)', color: '#fff', borderRadius: 99, fontSize: 10, padding: '1px 5px', fontWeight: 700 }}>{unreadCount}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* Fix 2: Refresh now calls sync_outlook edge function */}
          {/* Fixed 2026-08-14, on request: real visible feedback — a
              spinning, blue icon whenever a 'check for what's new'
              pass is genuinely happening, whether that's this manual
              button, the automatic check right after reopening the
              app, or the background 3-minute auto-sync. Previously
              gave no visual signal at all during those, so there was
              no way to tell it was actually working. */}
          <style>{`@keyframes nora-refresh-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
          <button
            onClick={handleSync}
            disabled={syncing}
            title={checkingForUpdates || syncing ? 'Checking for new emails…' : 'Check for new emails'}
            style={{
              padding: '5px 10px', border: '1px solid var(--border)', borderRadius: 99,
              background: 'none', fontSize: 14, flexShrink: 0,
              color: (checkingForUpdates || syncing) ? 'var(--blue)' : 'var(--text2)',
              cursor: syncing ? 'not-allowed' : 'pointer',
            }}
          >
            <span style={{
              display: 'inline-block',
              animation: (checkingForUpdates || syncing) ? 'nora-refresh-spin 0.8s linear infinite' : 'none',
            }}>↻</span>
          </button>
          {/* Fixed 26 Nov 2026, on request: the "Fix inbox" button (clears the
              on-device email cache and reloads from the database) moved to
              Settings > Email so this row is less crowded. */}
        </div>

        <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', flexShrink: 0, background: 'var(--bg2)' }}>
          <div style={{ position: 'relative' }}>
            <span style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 13, color: 'var(--text3)' }}>🔍</span>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search mail…"
              style={{ width: '100%', padding: '7px 32px 7px 30px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 99, color: 'var(--text)', outline: 'none', boxSizing: 'border-box' }} />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="Clear search" title="Clear search"
                style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', width: 22, height: 22, borderRadius: '50%', border: 'none', background: 'var(--border)', color: 'var(--text2)', fontSize: 12, lineHeight: '22px', padding: 0, cursor: 'pointer' }}>✕</button>
            )}
          </div>
          {searchError && (
            <div style={{ marginTop: 6, padding: '6px 10px', borderRadius: 8, background: 'var(--red-bg, #fef2f2)', border: '1px solid var(--red, #ef4444)', color: 'var(--red, #ef4444)', fontSize: 11.5, wordBreak: 'break-word' }}>
              Search error: {searchError}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 8, marginTop: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div onClick={() => setCheckedIds(allChecked ? new Set() : new Set(filtered.map(e => e.id)))} style={{ width: 16, height: 16, borderRadius: 4, cursor: 'pointer', border: `1.5px solid ${allChecked ? 'var(--blue)' : 'var(--border2)'}`, background: allChecked ? 'var(--blue)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {allChecked && <span style={{ color: '#fff', fontSize: 10 }}>✓</span>}
              </div>
              <span style={{ fontSize: 11, color: 'var(--text3)' }}>{unreadCount} unread · {filtered.length} shown</span>
              {searchResults !== null && searchResults.length >= 300 && (
                <span style={{ fontSize: 11, color: 'var(--orange, #f97316)', marginLeft: 8 }} title="This search hit its result limit — there may be older matches not shown. Narrow your search terms to find them.">
                  ⚠ showing the 300 most recent matches — refine your search for older results
                </span>
              )}
            </div>
            {checkedIds.size > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
                {/* Row 1: link the selected emails to a project */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select value={bulkProjectId} onChange={e => setBulkProjectId(e.target.value)}
                    style={{ flex: 1, minWidth: 0, padding: '4px 8px', borderRadius: 99, fontSize: 11.5, border: '1px solid var(--border)', background: 'var(--bg3)', color: 'var(--text2)' }}>
                    <option value="">Link to project…</option>
                    {sortProjectsByAddress(pickableProjects(bulkProjects)).map(p => (
                      <option key={p.id} value={p.id}>{p.bo_premise_address || p.address || p.bo || 'Unknown'}</option>
                    ))}
                  </select>
                  <button onClick={handleBulkLinkToProject} disabled={!bulkProjectId || bulkLinking}
                    style={{ padding: '4px 12px', borderRadius: 99, fontSize: 11.5, whiteSpace: 'nowrap', cursor: bulkProjectId ? 'pointer' : 'not-allowed', background: 'var(--blue)', color: '#fff', border: '1px solid var(--blue)', fontWeight: 600, opacity: bulkProjectId ? 1 : 0.5 }}>
                    {bulkLinking ? 'Linking…' : `🔗 Link ${checkedIds.size}`}
                  </button>
                </div>
                {/* Row 2: Others / Junk / Delete always share one line */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap' }}>
                  {(() => {
                    const pill = { flex: 1, minWidth: 0, padding: '4px 6px', borderRadius: 99, fontSize: 11.5, whiteSpace: 'nowrap', textAlign: 'center', cursor: 'pointer', background: 'var(--bg3)', color: 'var(--text2)', border: '1px solid var(--border)', fontWeight: 600 };
                    return (
                      <>
                        {folder !== 'Others' && folder !== 'Junk' && (
                          <button onClick={askMoveToOthers} title="File under Others — Nora keeps it for reading but does nothing else with it" style={pill}>
                            📥 To Others {checkedIds.size}
                          </button>
                        )}
                        {folder === 'Others' && (
                          <button onClick={handleMarkNotOther} title="Move back to the main Inbox" style={pill}>
                            ↩ To Inbox {checkedIds.size}
                          </button>
                        )}
                        <button onClick={() => (folder === 'Junk' ? handleMarkJunk(false) : askMarkJunk())} title={folder === 'Junk' ? 'Move back out of Junk (and stop blocking the sender)' : 'Move to Junk — deleted automatically after 30 days'} style={pill}>
                          {folder === 'Junk' ? `↩ Not junk ${checkedIds.size}` : `🚫 Junk ${checkedIds.size}`}
                        </button>
                        <button onClick={handleMassDelete} style={{ ...pill, background: 'var(--red-bg)', color: 'var(--red)', border: '1px solid var(--red)' }}>
                          🗑 Delete {checkedIds.size}
                        </button>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>

        <div
          ref={inboxListRef}
          style={{ flex: 1, overflowY: 'auto', paddingTop: 4, paddingBottom: 8 }}
          onScroll={(e) => {
            // Added 2026-08-13, on request: real infinite scroll. Only
            // triggers during ordinary browsing, never during an active
            // search — search results are a fixed, real database query
            // result, not something to paginate further.
            inboxScrollPositionRef.current = e.target.scrollTop;
            if (search && search.trim()) return;
            if (!onLoadMore || loadingMore || hasMore === false) return;
            const el = e.target;
            const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 400;
            if (nearBottom) onLoadMore();
          }}
        >
          {loading
            ? <div style={{ padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 13 }}>Loading…</div>
            : inboxLoadError
            ? <div style={{ padding: 24, textAlign: 'center', color: 'var(--red, #c0392b)', fontSize: 13 }}>
                Could not load your inbox: {inboxLoadError}
                <div style={{ marginTop: 10 }}>
                  <button onClick={() => loadEmails({ force: true })} style={{ padding: '5px 14px', borderRadius: 99, fontSize: 12.5, cursor: 'pointer', border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', fontWeight: 500 }}>
                    Try again
                  </button>
                </div>
              </div>
            : isSearching
            ? <div style={{ padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 13, fontStyle: 'italic' }}>Searching…</div>
            : filtered.length === 0
            ? <div style={{ padding: 24, textAlign: 'center', color: 'var(--text3)', fontSize: 13, fontStyle: 'italic' }}>{search && search.trim() ? 'No matching emails' : `No emails in ${folder}`}</div>
            : filtered.map(email => (
              <EmailRow key={email.id} onToggleNoReply={handleToggleNoReply} email={email} selected={selectedEmail?.id === email.id} checked={checkedIds.has(email.id)} onSelect={handleSelect} onCheck={toggleCheck} onDelete={handleDelete} hasDraft={draftEmailIds.has(String(email.id))} />
            ))
          }
          {!search && loadingMore && (
            <div style={{ padding: 16, textAlign: 'center', color: 'var(--text3)', fontSize: 12 }}>Loading more…</div>
          )}
          {!search && !loading && filtered.length > 0 && hasMore === false && (
            <div style={{ padding: 16, textAlign: 'center', color: 'var(--text3)', fontSize: 11.5, fontStyle: 'italic' }}>That's everything</div>
          )}
        </div>
      </div>

      {/* Right panel — full screen on mobile when email selected */}
      {(!isMobile || mobileShowEmail) && (
        <div style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--bg2)',
          position: isMobile ? 'fixed' : 'relative',
          top: isMobile ? 0 : 'unset',
          left: isMobile ? 0 : 'unset',
          right: isMobile ? 0 : 'unset',
          bottom: isMobile ? 0 : 'unset',
          zIndex: isMobile ? 49 : 'unset',
        }}>
          {/* Mobile back button */}
          {isMobile && mobileShowEmail && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '10px 14px', borderBottom: '1px solid var(--border)',
              background: 'var(--bg2)', flexShrink: 0,
            }}>
              <button
                onClick={restoreInboxPosition}
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 99, border: '1px solid var(--border)', background: 'var(--bg3)', fontSize: 13, cursor: 'pointer', color: 'var(--text2)' }}
              >
                ← Inbox
              </button>
              {selectedEmail?.project_id && !projectId && <button onClick={() => onOpenProject?.(selectedEmail.project_id)} style={{padding:'6px 12px',borderRadius:99,border:'1px solid var(--blue)',background:'var(--blue-bg)',color:'var(--blue)',fontSize:13,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>📁 Project</button>}
              <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                {selectedEmail?.subject}
              </span>
            </div>
          )}
          {/* 2026-10-17: on a phone the open email (iframe + every inline image
              converted to a data URL) sat fully loaded UNDER the composer, doubling
              memory exactly while drafting - the only place "Aw, Snap!" happens.
              While a composer is open on mobile it is not mounted; it returns on close. */}
          {(isMobile && (replyOverlay || draftWithEly))
            ? <div style={{ flex: 1 }} />
            : <EmailPreview email={selectedEmail} onOpenReply={mode => setReplyOverlay({ mode, email: selectedEmail })} onDraftWithEly={() => setDraftWithEly(true)} onEmailLinked={handleEmailLinked} onBackToInbox={restoreInboxPosition} onOpenProject={projectId ? undefined : onOpenProject} />}

          {/* Auto-draft panel */}
          {autoDraft && (
            <div style={{ margin: '0 16px 12px', padding: '12px 14px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 10, flexShrink: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#15803d' }}>✨ Nora has drafted a response</span>
                <button onClick={() => { sb.from('email_auto_drafts').update({ status: 'dismissed' }).eq('id', autoDraft.id); setAutoDraft(null); setDraftEmailIds(prev => { const n = new Set(prev); n.delete(selectedEmail?.id); return n; }); }} style={{ background: 'none', border: 'none', color: '#6b7280', fontSize: 12, cursor: 'pointer' }}>Dismiss</button>
              </div>
              <div
                style={{ fontSize: 12.5, color: '#1f2937', lineHeight: 1.5, marginBottom: 10, maxHeight: 160, overflowY: 'auto', background: '#fff', padding: '8px 10px', borderRadius: 6, border: '1px solid #d1fae5' }}
                dangerouslySetInnerHTML={{ __html: toHtml(autoDraft.body) }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => {
                  setReplyOverlay({ mode: 'reply', prefillBody: autoDraft.body });
                  sb.from('email_auto_drafts').update({ status: 'used' }).eq('id', autoDraft.id);
                  setAutoDraft(null);
                  setDraftEmailIds(prev => { const n = new Set(prev); n.delete(selectedEmail?.id); return n; });
                }} style={{ flex: 1, padding: '7px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: 7, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                  Use this draft
                </button>
                <button onClick={() => {
                  setReplyOverlay({ mode: 'reply', prefillBody: autoDraft.body });
                }} style={{ flex: 1, padding: '7px 12px', background: '#fff', color: '#15803d', border: '1px solid #86efac', borderRadius: 7, fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                  Edit before sending
                </button>
              </div>
            </div>
          )}

          {/* Appointment detection prompt */}
          {appointmentPrompt && (
            <div style={{ position: 'absolute', bottom: 80, left: 16, right: 16, padding: '10px 14px', background: appointmentPrompt.has_clash ? '#fef2f2' : '#eff6ff', border: `1px solid ${appointmentPrompt.has_clash ? '#ef4444' : '#3b82f6'}`, borderRadius: 8, fontSize: 12.5, zIndex: 10, boxShadow: '0 4px 16px rgba(0,0,0,0.12)' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{appointmentPrompt.has_clash ? '⚠️ Appointment detected — possible clash' : '📅 Appointment detected'}</div>
              <div style={{ color: 'var(--text2)', marginBottom: 6 }}>{appointmentPrompt.summary}</div>
              {appointmentPrompt.clash_detail && <div style={{ color: '#ef4444', fontSize: 12, marginBottom: 6 }}>{appointmentPrompt.clash_detail}</div>}
              <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                {!appointmentPrompt.has_clash && (
                  <button onClick={() => { setAppointmentPrompt(null); setReplyOverlay({ mode: 'reply', prefillBody: appointmentPrompt.confirm_reply }); }}
                    style={{ padding: '6px 12px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                    ✅ Reply confirming & book in
                  </button>
                )}
                <button onClick={() => {
                  setAppointmentPrompt(null);
                  const linkedProject = (state.projects || []).find(p => String(p.id) === String(selectedEmail?.project_id)) || null;
                  const detectedType = ['soc', 'site_visit', 'meeting', 'call'].includes(appointmentPrompt.type) ? appointmentPrompt.type : 'meeting';
                  setBookingOverlay({
                    title: (appointmentPrompt.type === 'soc' ? 'SOC' : appointmentPrompt.title || 'Appointment') + (appointmentPrompt.address ? ' — ' + appointmentPrompt.address : ''),
                    due_date: (() => {
                      const d = appointmentPrompt.iso_date || '';
                      if (!d) return '';
                      // Correct wrong year — if year is in the past, use current year
                      const currentYear = new Date().getFullYear();
                      const parts = d.split('-');
                      if (parts.length === 3 && parseInt(parts[0]) < currentYear) parts[0] = String(currentYear);
                      return parts.join('-');
                    })(),
                    time: appointmentPrompt.time || '',
                    project_id: selectedEmail?.project_id || '',
                    ao_id: linkedProject ? guessAoId(linkedProject, appointmentPrompt.address, appointmentPrompt.project_address) : '',
                    task_type: detectedType,
                    description: `From email: ${selectedEmail?.subject || ''}`,
                  });
                }}
                  style={{ padding: '6px 12px', background: '#10b981', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                  📅 Add to diary only
                </button>
                <button onClick={() => setAppointmentPrompt(null)}
                  style={{ padding: '6px 12px', background: 'transparent', color: 'var(--text3)', border: '1px solid var(--border)', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>
                  Dismiss
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>

      {/* ── Booking confirmation overlay ───────────────────────────────── */}
      {bookingOverlay && (
        // The very same "Add task / appointment" form the Calendar uses, so an
        // entry made from an email is identical to one made in the calendar.
        <div style={{ position: 'relative', zIndex: 1000 }}>
          <TaskModal
            task={bookingOverlay}
            defaultDate={bookingOverlay.due_date}
            projects={state.projects || []}
            onSave={async (form, existing) => {
              // Throws on failure, so the form stays open and shows the real error
              const project = (state.projects || []).find(p => String(p.id) === String(form.project_id)) || null;
              await saveTaskFromForm(form, existing, project);
              setBookingOverlay(null);
              window.dispatchEvent(new Event('nora:task-added'));
              alert('✅ Added to diary — check your calendar.');
            }}
            onDelete={() => {}}
            onComplete={() => {}}
            onClose={() => setBookingOverlay(null)}
          />
        </div>
      )}

    </>
  );
}

















