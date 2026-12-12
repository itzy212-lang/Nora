import { useState, useRef, useCallback, useEffect } from 'react';
import QAReviewOverlay from '../shared/QAReviewOverlay';
import { useApp } from '../../state/appStore';
import ChatInputBar from '../shared/ChatInputBar';
import ReplyActions from '../shared/ReplyActions';
import SaveToOneDriveOverlay from '../shared/SaveToOneDriveOverlay';
import { sortAOsNumerically } from '../../utils/aoUtils';
import { decodeAndResampleMono, encodeWavChunk } from '../../utils/transcribeAudio';

function uid() { return Math.random().toString(36).slice(2); }

// Added 2026-10-01, tightened the same day on real evidence from 20
// Selborne Road — see the call site in handleUploadRecording below.
// Splits a block of transcribed text into one note PER SENTENCE. This
// only decides where to CUT the text — it makes no judgment about
// room/section identity or meaning; that is left entirely to the live
// semantic processor downstream, exactly as it already is for an
// ordinary dictated note.
//
// This originally grouped several consecutive sentences into each note
// (up to ~400 characters) to cut down on API round trips. Confirmed
// live that this was still wrong: the live processor resolves section
// identity once for the ENTIRE note it's given, so whenever a room-
// transition sentence ("Moving into the lean-to...") landed in the
// middle of a grouped note alongside unrelated sentences either side of
// it, the transition got diluted and the whole note — transition
// included — was kept under whatever section was already active. On 20
// Selborne Road this meant "Moving into the lean-to off the back of the
// outrigger." and two separate "Moving back into the kitchen" sentences
// never triggered a section change at all, even though a plainer
// transition later in the same recording ("Moving to the external rear
// elevation") did. One sentence per note removes the ambiguity: a
// transition sentence is never sharing a note with anything else, so it
// gets an undiluted section-resolution call every time.
//
// Caught before shipping, by actually running this against 20 Selborne
// Road's real transcript rather than trusting the unit tests alone: a
// measurement written as a decimal ("approximately 1.8 meters in before
// fading away") was being torn in half, because a bare period is also a
// sentence terminator to this regex. The sentence containing it was
// silently dropped from the output and a stray fragment ("8 meters in
// before fading away.") appeared on its own — a real observation lost,
// not just mis-sectioned. Measurements are everywhere in a schedule of
// condition (crack widths, gaps, distances), so decimal points are
// protected from the sentence split below before anything else happens.
export function splitTranscriptIntoNotes(text) {
  if (!text) return [];
  const DECIMAL_SENTINEL = '\u0000';
  const protectedText = text.replace(/(\d)\.(\d)/g, `$1${DECIMAL_SENTINEL}$2`);
  const sentences = protectedText.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [protectedText];
  return sentences
    .map(s => s.trim().replace(new RegExp(DECIMAL_SENTINEL, 'g'), '.'))
    .filter(Boolean);
}

export default function SOC({ onOpenComposer, defaultProjectId, defaultAOIndex, onBack }) {
  const { state } = useApp();
  const projects = state.projects || [];

  const [phase, setPhase] = useState(defaultProjectId ? 'recording' : 'setup');
  const [projectId, setProjectId] = useState(defaultProjectId || '');
  const [messages, setMessages] = useState([]);
  const [showRawNotes, setShowRawNotes] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [textInput, setTextInput] = useState('');
  const [processing, setProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState('');
  const [pdfProcessing, setPdfProcessing] = useState(false);
  const [oneDriveOverlay, setOneDriveOverlay] = useState(null);
  const [selectedAOIndex, setSelectedAOIndex] = useState(defaultAOIndex != null ? String(defaultAOIndex) : '0');
  const [socType, setSocType] = useState('general');
  const [previewHtml, setPreviewHtml] = useState('');
  const [structuredData, setStructuredData] = useState(null);
  const [reportId, setReportId] = useState(null);
  const [partyDrafts, setPartyDrafts] = useState([]);
  const [unresolvedNotes, setUnresolvedNotes] = useState([]);
  const [auditIssues, setAuditIssues] = useState([]);
  const [auditWarnings, setAuditWarnings] = useState([]);
  const [unresolvedOverridden, setUnresolvedOverridden] = useState(false);
  const [editableSections, setEditableSections] = useState([]);
  // Area tools (added 2026-10-13): tick observations -> move to an area, add an
  // area, reorder areas. Selection is keyed "sectionIdx:rowIdx" and is cleared
  // after any change that could shift indices.
  const [selectedRows, setSelectedRows] = useState(() => new Set());
  const [showAddArea, setShowAddArea] = useState(false);
  const [newAreaName, setNewAreaName] = useState('');
  const [showAddNote, setShowAddNote] = useState(false);
  const [noteAreaIdx, setNoteAreaIdx] = useState(0);
  const [noteText, setNoteText] = useState('');
  const [dragSecIdx, setDragSecIdx] = useState(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [editPersistPending, setEditPersistPending] = useState(false);
  const [generationIncomplete, setGenerationIncomplete] = useState(false);
  // QA review is always on (the on/off switch was removed 26 Nov 2026 at the owner's request).
  const dualAIEnabled = true;
  const [dualAIVerifying, setDualAIVerifying] = useState(false);
  const [dualAIReview, setDualAIReview] = useState(null); // { diff, rawNotes, structuredData, recommendations }
  const [dualAISkipped, setDualAISkipped] = useState(null); // reason string when Claude was unavailable
  const [qaReviewRawNotes, setQaReviewRawNotes] = useState('');
  const [generationWarning, setGenerationWarning] = useState(null);

  // ── Sidebar state ────────────────────────────────────────────────────────
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sessionHistory, setSessionHistory] = useState([]); // [{sessionId, aoAddress, aoId, noteCount, lastUpdated}]
  const [loadingSessions, setLoadingSessions] = useState(false);

  const recognitionRef = useRef(null);
  const chatEndRef = useRef(null);
  const chatAreaRef = useRef(null);
  const [noraThinking, setNoraThinking] = useState(false);
  const inputRef = useRef(null);

  // ── Helpers ──────────────────────────────────────────────────────────────
  const selectedProject = projects.find(p => p.id === projectId) || projects[0] || null;
  const projectAddress = selectedProject?.bo_address || selectedProject?.address || '';
  const aos = sortAOsNumerically(selectedProject?.aos || []);
  const selectedAO = aos[Number(selectedAOIndex)] || null;
  const selectedAOAddress = selectedAO?.address || selectedAO?.ao_address || selectedAO?.reg_addr || '';

  function aoName(ao) { return [ao?.name || ao?.ao_name_1, ao?.name2 || ao?.ao_name_2].filter(Boolean).join(' & '); }
  function aoIdValue(ao, index) { return String(ao?.id || ao?.num || index || '0'); }
  function projectOptionLabel(p) { return p.bo_address || p.address || p.id; }
  function isQuestion(text) {
    const t = text.toLowerCase().trim();
    return t.endsWith('?') || /^(have i|did i|what|which|how many|is there|are there|do i)/i.test(t);
  }

  // ── SOC session — one ai_session per project+AO, stored in Supabase ────────
  const [socSessionId, setSocSessionId] = useState(null); // ai_sessions.id (UUID)

  // Tracks whether the session-related background fetches failed, so the UI
  // can surface a real error instead of letting socSessionId silently stay null.
  const [sessionLoadError, setSessionLoadError] = useState(null);

  // ── Auto-load existing session on mount if one exists for this project ───────
  // SOC opens blank — no auto-loading of previous sessions.
  // Session is created automatically when user sends their first note.
  // When AO changes, reset to blank state ready for fresh dictation.
  useEffect(() => {
    if (!projectId) return;
    setMessages([]);
    setSocSessionId(null);
    setPhase('recording');
    setPreviewHtml('');
    setEditableSections([]);
    setStructuredData(null);
    setReportId(null);
    setQaReviewRawNotes('');
    setDualAIReview(null);
    setDualAISkipped(null);
    setSessionLoadError(null);
    // Fetch session list — and auto-load the most recent session's notes if one exists
    // Only fetch session history for sidebar — do NOT auto-load any session
    // User must explicitly choose from history or start new
    fetch('/api/soc-save?project_id=' + projectId)
      .then(r => r.ok ? r.json() : null)
      .then(sessData => {
        if (sessData?.sessions?.length) setSessionHistory(sessData.sessions);
      })
      .catch(() => {});
  }, [projectId, selectedAOIndex]);

  const initSession = useCallback(async (aoId, aoAddr, forceNew = false) => {
    // Find or create SOC session via API (service-role key)
    const initRes = await fetch('/api/soc-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'init_session',
        project_id: projectId,
        ao_id: aoId,
        ao_address: aoAddr,
        force_new: forceNew,
        user_id: state.currentUser?.id || state.currentUser?.email,
      }),
    });
    if (!initRes.ok) {
      console.error('[SOC] init_session HTTP error:', initRes.status);
      throw new Error(`Could not start the SOC session (server returned ${initRes.status}). Please try again.`);
    }
    const initData = await initRes.json();
    if (!initData.session_id) {
      console.error('[SOC] init_session failed:', initData);
      throw new Error(initData.error || 'Could not start the SOC session — please try again.');
    }
    // The session itself now exists and is usable — set this immediately so a
    // failure in the secondary fetches below (notes history, existing report)
    // can never leave the session "not ready" from the user's perspective.
    setSocSessionId(initData.session_id);

    // Load saved report first — if exists, go straight to review/preview
    try {
      const reportRes = await fetch(`/api/soc-save?action=load_report&session_id=${initData.session_id}`);
      if (reportRes.ok) {
        const reportData = await reportRes.json();
        if (reportData.preview_html && reportData.structured_data) {
          setPreviewHtml(reportData.preview_html);
          setStructuredData(reportData.structured_data);
          setReportId(reportData.report_id || null);
          setEditableSections(JSON.parse(JSON.stringify(
            reportData.structured_data.edit_state?.sections || reportData.structured_data.sections || []
          )));
          // Fixed 2026-09-18, real gap found while building the
          // "show original notes" feature: reopening an already-
          // generated report returned early here, before the notes-
          // history fetch below ever ran — so messages stayed empty
          // and the new panel would show nothing for exactly the
          // case it's most needed: coming back to review a report
          // that's already been generated.
          try {
            const notesRes = await fetch('/api/soc-save?session_id=' + initData.session_id);
            if (notesRes.ok) {
              const notesData = await notesRes.json();
              if (notesData.notes?.length) {
                setMessages(notesData.notes.map(m => ({ id: m.id, role: m.role, content: m.content })));
              }
            }
          } catch (err) {
            console.warn('[SOC] notes fetch failed (existing report):', err);
          }
          setPhase('review');
          return initData.session_id;
        }
      }
    } catch (err) {
      console.warn('[SOC] report fetch failed — continuing to recording phase:', err);
    }

    // No saved report — load notes history
    if (!forceNew) {
      try {
        const notesRes = await fetch('/api/soc-save?session_id=' + initData.session_id);
        if (notesRes.ok) {
          const notesData = await notesRes.json();
          if (notesData.notes?.length) {
            setMessages(notesData.notes.map(m => ({ id: m.id, role: m.role, content: m.content })));
          }
        }
      } catch (err) {
        console.warn('[SOC] notes fetch failed:', err);
      }
    }

    return initData.session_id;
  }, [projectId, state.currentUser]);

  // ── Load session history for sidebar ────────────────────────────────────
  const loadSessionHistory = useCallback(async () => {
    if (!projectId) return;
    setLoadingSessions(true);
    try {
      const res = await fetch(`/api/soc-save?project_id=${projectId}`);
      const data = await res.json();
      if (data.sessions) setSessionHistory(data.sessions);
    } catch (e) { console.error(e); }
    setLoadingSessions(false);
  }, [projectId]);

  useEffect(() => {
    if (sidebarOpen) loadSessionHistory();
  }, [sidebarOpen, loadSessionHistory]);

  // ── Sync editable sections when structured data arrives ──────────────────
  useEffect(() => {
    if (structuredData?.sections) {
      // If there's an edit_state (saved manual edits), prefer that over AI draft
      const sectionsToUse = structuredData.edit_state?.sections || structuredData.sections;
      setEditableSections(JSON.parse(JSON.stringify(sectionsToUse)));
    }
    // Track report_id for save persistence
    if (structuredData?.report_id) setReportId(structuredData.report_id);
    // Handle incomplete/emergency generation states
    if (structuredData?.generation_status === 'incomplete') {
      setGenerationIncomplete(true);
      setGenerationWarning(structuredData.warning || 'Generation incomplete — please retry.');
    } else if (structuredData?._emergency_draft) {
      setGenerationIncomplete(true);
      setGenerationWarning(structuredData._generation_note || 'Emergency draft — claim extraction failed. Retry for complete SOC.');
    } else {
      setGenerationIncomplete(false);
      setGenerationWarning(null);
    }
  }, [structuredData]);

  // Open a historical session from the sidebar
  const openSession = useCallback(async (session) => {
    setSocSessionId(session.sessionId);
    setMessages([]);
    setPreviewHtml('');
    setStructuredData(null);
    setEditableSections([]);
    setReportId(null);
    setQaReviewRawNotes('');
    setDualAIReview(null);
    setDualAISkipped(null);
    setSidebarOpen(false);

    // Check for saved generated report first
    try {
      const reportRes = await fetch(`/api/soc-save?action=load_report&session_id=${session.sessionId}`);
      if (reportRes.ok) {
        const reportData = await reportRes.json();
        if (reportData.preview_html && reportData.structured_data) {
          setPreviewHtml(reportData.preview_html);
          setStructuredData(reportData.structured_data);
          setReportId(reportData.report_id || null);
          setEditableSections(JSON.parse(JSON.stringify(
            reportData.structured_data.edit_state?.sections || reportData.structured_data.sections || []
          )));
          setPhase('review');
          return;
        }
      }
    } catch (e) { /* non-fatal — fall through to notes */ }

    // No generated report — load raw notes and go to recording
    try {
      const res = await fetch(`/api/soc-save?session_id=${session.sessionId}`);
      const data = await res.json();
      if (data.notes?.length) {
        setMessages(data.notes.map(m => ({ id: m.id, role: m.role, content: m.content })));
      }
    } catch (e) { /* non-fatal */ }
    setPhase('recording');
  }, []);

  // Start a new session for a different AO
  const startNewSession = useCallback(() => {
    setSidebarOpen(false);
    setPhase('setup');
    setMessages([]);
    setPreviewHtml('');
    setStructuredData(null);
    setQaReviewRawNotes('');
    setDualAIReview(null);
    setDualAISkipped(null);
  }, []);

  // ── Scroll chat to bottom ────────────────────────────────────────────────
  // Scrolls the chat box itself (the page is now exactly screen height, so this is the
  // only thing that scrolls). Runs for new messages, the thinking dots and live dictation.
  useEffect(() => {
    const el = chatAreaRef.current;
    if (!el) return;
    const toEnd = () => { el.scrollTop = el.scrollHeight; };
    toEnd();
    const raf = requestAnimationFrame(toEnd);
    return () => cancelAnimationFrame(raf);
  }, [messages, noraThinking, interimText]);

  // ── Recording ────────────────────────────────────────────────────────────
  const startRecording = useCallback(() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert('Speech recognition not available on this browser.'); return; }
    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-GB';
    let finalised = '';
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalised += e.results[i][0].transcript + ' ';
        else interim += e.results[i][0].transcript;
      }
      setInterimText(interim);
      if (finalised) setTextInput(finalised.trim());
    };
    rec.onend = () => { setIsRecording(false); setInterimText(''); };
    rec.onerror = () => { setIsRecording(false); setInterimText(''); };
    rec.start();
    recognitionRef.current = rec;
    setIsRecording(true);
  }, []);

  const stopRecording = useCallback(() => {
    recognitionRef.current?.stop();
    setIsRecording(false);
    setInterimText('');
  }, []);

  // ── Submit a note — saves directly to ai_messages ───────────────────────
  const [sendingNote, setSendingNote] = useState(false);

  // Extracted 2026-10-01 from what used to be the body of handleSend
  // below, with no behavioural change to that path, so the
  // upload-a-recording flow further down can save several notes in
  // sequence against one session without going through handleSend's own
  // React-state-closure session lookup (which — being a useCallback
  // closure — would still see the *old* socSessionId value, null, on
  // every iteration of a tight loop, since nothing re-renders between
  // awaited calls; that would have silently created a brand-new SOC
  // session, via forceNew, for every single note). Sessions are instead
  // threaded through explicitly here.
  // Notes go into a queue and are sent one at a time, strictly in the order they were
  // dictated (Nora reads each note in the light of the ones before it, so order matters).
  // The note appears as sent straight away and the box is free for the next one while this
  // runs in the background. If a note cannot be saved, it is shown as failed with a Retry,
  // and the notes behind it wait (never sent out of order) until it is retried.
  // Reply: the surveyor chose one of Nora's questions to answer directly
  const [replyTo, setReplyTo] = useState(null); // { clarificationId, text }
  const swipeRef = useRef(null);
  const queueRef = useRef([]);       // waiting items: { msgId, sessionId, content, done }
  const heldRef = useRef([]);        // failed item + the ones that were behind it, in order
  const runningRef = useRef(false);

  const markNote = useCallback((msgId, status) => {
    setMessages(prev => prev.map(m => m.id === msgId ? { ...m, status } : m));
  }, []);

  const sendQueuedNote = useCallback(async (item) => {
    const { msgId, sessionId, content, replyTo } = item;
    markNote(msgId, 'processing');
    setNoraThinking(true);
    let saveRes;
    try {
      saveRes = await fetch('/api/soc-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_note',
          session_id: sessionId,
          content,
          reply_to: replyTo ? { clarification_id: replyTo.clarificationId } : undefined,
          project_id: projectId || null,
          user_id: state.currentUser?.id || state.currentUser?.email,
        }),
      });
    } catch (e) {
      setNoraThinking(false);
      return { ok: false };
    }
    setNoraThinking(false);
    // Phase C: the live semantic processor genuinely decides what (if anything) to show;
    // nothing is guessed client-side.
    if (saveRes.ok) {
      const body = await saveRes.json().catch(() => ({}));
      const processing = body.processing;
      markNote(msgId, processing?.ok === false ? 'unprocessed' : 'saved');
      if (processing?.ok === false) {
        setMessages(prev => [...prev, { id: msgId + '-err', role: 'ely', content: '⚠ Could not process this note. It has been saved and can be retried.' }]);
      } else if (processing?.live_response?.required && processing.live_response.text) {
        setMessages(prev => [...prev, { id: msgId + '-resp', role: 'ely', content: processing.live_response.text, clarificationId: processing.live_response.type === 'clarification' && processing.sequence ? `clar-${processing.sequence}` : undefined }]);
      }
      // required: false (the normal case) — nothing is shown, silently processed.
      return { ok: true };
    }
    const err = await saveRes.json().catch(() => ({}));
    console.error('[SOC] save_note failed:', err);
    return { ok: false };
  }, [projectId, state.currentUser, markNote]);

  const runQueue = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      while (queueRef.current.length) {
        const item = queueRef.current.shift();
        const result = await sendQueuedNote(item);
        if (!result.ok) {
          // Stop here: this note and everything behind it wait, so nothing goes out of order.
          const behind = queueRef.current.splice(0);
          heldRef.current = [item, ...behind];
          markNote(item.msgId, 'failed');
          behind.forEach(b => markNote(b.msgId, 'held'));
          setMessages(prev => [...prev, { id: item.msgId + '-err', role: 'ely', content: '⚠ Note could not be saved. Check your connection, then tap Retry under it. Notes after it will wait and go in order.' }]);
          [item, ...behind].forEach(i => i.done?.());
          break;
        }
        item.done?.();
      }
    } finally {
      runningRef.current = false;
    }
  }, [sendQueuedNote, markNote]);

  const retryNote = useCallback((msgId) => {
    const held = heldRef.current;
    if (!held.length || held[0].msgId !== msgId) return;
    heldRef.current = [];
    setMessages(prev => prev.filter(m => m.id !== msgId + '-err'));
    held.forEach(i => markNote(i.msgId, 'queued'));
    queueRef.current = [...held.map(i => ({ ...i, done: null })), ...queueRef.current];
    runQueue();
  }, [markNote, runQueue]);

  // Shows the note at once and queues it. Resolves when this note has been sent (or has failed),
  // so the upload-a-recording flow can still save its chunks one after another.
  const saveNoteToSession = useCallback((sessionId, content, replyTo = null) => {
    const msgId = uid();
    setMessages(prev => [...prev, { id: msgId, role: 'user', content, status: 'queued', replyToText: replyTo?.text }]);
    return new Promise((resolve) => {
      queueRef.current.push({ msgId, sessionId, content, replyTo, done: resolve });
      runQueue();
    });
  }, [runQueue]);

  const handleSend = useCallback(async (overrideText) => {
    const userContent = (overrideText ?? textInput).trim();
    if (!userContent) return;
    // Auto-create session on first note if none exists
    let newSessionId = null;
    if (!socSessionId) {
      const aoId = aoIdValue(selectedAO, Number(selectedAOIndex));
      const aoAddr = selectedAOAddress || aoName(selectedAO) || 'Adjoining Owner';
      if (!projectId || !aoId) {
        alert('Please select an Adjoining Owner before dictating.');
        return;
      }
      try {
        newSessionId = await initSession(aoId, aoAddr, true); // force new session
      } catch (err) {
        alert('Could not create SOC session. Please try again.');
        return;
      }
      if (!newSessionId) {
        alert('SOC session is not ready yet. Please try again.');
        return;
      }
    }

    setTextInput('');
    // Fixed 2026-09-19, Phase C: this request now genuinely waits for
    // live semantic processing (a real model call) rather than
    // returning near-instantly as it did when process-soc-note.js was
    // fire-and-forget. Without this, the input gave no feedback during
    // a now-multi-second wait — a real, if minor, UX regression the
    // architecture change would otherwise have introduced silently.
    // The note is queued and sent in the background; the box is free for the next one straight away.
    const reply = replyTo;
    setReplyTo(null);
    saveNoteToSession(newSessionId || socSessionId, userContent, reply);
  }, [replyTo, textInput, socSessionId, projectId, selectedAO, selectedAOIndex, state.currentUser, initSession, saveNoteToSession]);

  // Added 2026-09-24 — upload an existing recording (e.g. from a site visit
  // recorded on a separate device/app) and transcribe it via the same
  // Whisper pipeline live dictation already uses, then feed the text
  // through handleSend exactly as if it had been dictated or typed.
  const [transcribingUpload, setTranscribingUpload] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState('');
  const uploadInputRef = useRef(null);
  const handleUploadRecording = useCallback(async (file) => {
    if (!file) return;
    setTranscribingUpload(true);
    try {
      let texts = [];

      // Small files (under Vercel's ~4.5MB body limit) go straight through —
      // no need to decode/re-encode what already fits.
      if (file.size < 4 * 1024 * 1024) {
        setTranscribeProgress('Transcribing…');
        const formData = new FormData();
        formData.append('audio', file, file.name);
        const res = await fetch('/api/transcribe', { method: 'POST', body: formData });
        const data = await res.json().catch(() => null);
        if (!data) throw new Error('Server rejected the upload (file may be too large).');
        if (!res.ok || !data.success) throw new Error(data.error || 'Transcription failed.');
        if (data.text?.trim()) texts.push(data.text.trim());
      } else {
        setTranscribeProgress('Preparing recording…');
        const arrayBuffer = await file.arrayBuffer();
        const SAMPLE_RATE = 16000;
        const CHUNK_SECONDS = 100; // ~3.2MB per WAV chunk at 16kHz mono — safely under the limit
        const samples = await decodeAndResampleMono(arrayBuffer, SAMPLE_RATE);
        const chunkSize = SAMPLE_RATE * CHUNK_SECONDS;
        const totalChunks = Math.max(1, Math.ceil(samples.length / chunkSize));

        for (let i = 0; i < totalChunks; i++) {
          setTranscribeProgress(`Transcribing part ${i + 1} of ${totalChunks}…`);
          const chunkSamples = samples.subarray(i * chunkSize, Math.min((i + 1) * chunkSize, samples.length));
          const wavBlob = encodeWavChunk(chunkSamples, SAMPLE_RATE);
          const formData = new FormData();
          formData.append('audio', wavBlob, `chunk-${i}.wav`);
          const res = await fetch('/api/transcribe', { method: 'POST', body: formData });
          const data = await res.json().catch(() => null);
          if (!data) throw new Error(`Server rejected part ${i + 1} of ${totalChunks}.`);
          if (!res.ok || !data.success) throw new Error(data.error || `Transcription failed on part ${i + 1} of ${totalChunks}.`);
          if (data.text?.trim()) texts.push(data.text.trim());
        }
      }

      const fullText = texts.join(' ').trim();
      if (!fullText) {
        alert('No speech detected in that recording.');
        return;
      }

      // Fixed 2026-10-01, real bug found live on 20 Selborne Road: this
      // used to hand the WHOLE transcript to handleSend as one note. The
      // live semantic processor (process-soc-note.js) resolves which
      // section/room a note belongs to once per note it's given — that's
      // how an ordinary dictation session ends up correctly split by
      // room: the surveyor starts/stops the mic once per observation, so
      // each recording is its own note, and the model tracks the room
      // transitions note-by-note as the session progresses. A single
      // continuous site-visit recording covering several rooms, submitted
      // as one note, only ever gets ONE section decision from the model
      // for everything in it — confirmed live: 32 observations spanning
      // the kitchen, lean-to, rear elevation, landing and bedroom were
      // all filed under "Kitchen", the only section ever resolved.
      //
      // This splits the transcript back into sentence-sized notes before
      // sending — purely a note-boundary mechanism, deciding nothing
      // about what anything MEANS (that stays entirely the model's job,
      // per the live processing contract) — and sends them one at a time,
      // in order, against a single session, so the already-correct
      // per-note section tracking actually gets to run more than once.
      let sessionId;
      try {
        if (socSessionId) {
          sessionId = socSessionId;
        } else {
          const aoId = aoIdValue(selectedAO, Number(selectedAOIndex));
          const aoAddr = selectedAOAddress || aoName(selectedAO) || 'Adjoining Owner';
          if (!projectId || !aoId) throw new Error('Please select an Adjoining Owner before importing a recording.');
          sessionId = await initSession(aoId, aoAddr, true); // force new session
          if (!sessionId) throw new Error('SOC session is not ready yet. Please try again.');
        }
      } catch (err) {
        alert(err.message || 'Could not start the SOC session. Please try again.');
        return;
      }

      const noteChunks = splitTranscriptIntoNotes(fullText);
      for (let i = 0; i < noteChunks.length; i++) {
        setTranscribeProgress(`Processing note ${i + 1} of ${noteChunks.length}…`);
        await saveNoteToSession(sessionId, noteChunks[i]);
      }
    } catch (err) {
      alert('Could not transcribe that recording: ' + (err.message || 'unknown error'));
    } finally {
      setTranscribingUpload(false);
      setTranscribeProgress('');
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  }, [socSessionId, projectId, selectedAO, selectedAOIndex, initSession, saveNoteToSession]);

  const handleMicToggle = useCallback(() => {
    if (isRecording) {
      stopRecording();
      if (textInput.trim()) handleSend();
    } else {
      startRecording();
    }
  }, [isRecording, handleSend, startRecording, stopRecording, textInput]);


  function buildSocQaRecommendations(diff = {}) {
    const corrections = Array.isArray(diff.corrections) ? diff.corrections : [];
    const additions = Array.isArray(diff.additions) ? diff.additions : [];
    return [
      ...corrections.map((correction, index) => ({
        id: `soc-correction-${index}`,
        type: 'correction',
        severity: 'important',
        target: {
          path: `sections[title=${correction.section || ''}].rows[ref=${correction.ref || ''}].observation`,
          label: [correction.section, correction.ref].filter(Boolean).join(' · ') || 'SOC observation',
        },
        original: correction.gpt_version || '',
        recommended: correction.claude_version || '',
        reason: correction.reason || '',
        evidence: correction.reason || '',
        meta: { diffType: 'correction', index },
      })),
      ...additions.map((addition, index) => ({
        id: `soc-addition-${index}`,
        type: 'addition',
        severity: 'important',
        target: {
          path: `sections[title=${addition.section || ''}].rows`,
          label: addition.section || 'SOC section',
        },
        original: 'Not included in the generated SOC',
        recommended: addition.observation || addition.title || '',
        reason: addition.reason || '',
        evidence: addition.reason || '',
        meta: { diffType: 'addition', index },
      })),
    ];
  }

  function normaliseText(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function makeSectionPrefix(title) {
    // Fixed 2026-08-24, real, confirmed issues: single-word titles
    // (e.g. "Kitchen") padded with a meaningless "Q" (K + Q = "KQ"),
    // and multi-word titles took the first two words literally, so
    // "Ground Floor Bathroom" became "GF" instead of "GB" — the
    // filler word "Floor" was picked over the actual room type
    // "Bathroom". Filler words are now skipped when choosing which
    // words' initials to use; a single significant word (e.g.
    // "Kitchen") now uses its own first two letters instead of a
    // generic pad character.
    const FILLER_WORDS = new Set(['floor', 'off', 'the', 'and', 'of', 'to', 'a', 'an', 'in', 'on']);
    const words = String(title || 'QA').match(/[A-Za-z0-9]+/g) || ['QA'];
    const significant = words.filter(w => !FILLER_WORDS.has(w.toLowerCase()));
    const pick = significant.length ? significant : words;
    if (pick.length === 1) return pick[0].slice(0, 2).toUpperCase().padEnd(2, 'X');
    return pick.slice(0, 2).map(w => w[0]).join('').toUpperCase().padEnd(2, 'X');
  }

  // Added 2026-08-24, on request: renaming a section, or moving a row
  // out of one, left the remaining refs stale (still the old prefix,
  // or gapped — e.g. BA-01, BA-03 with BA-02 missing after a move).
  // Renumbers every row in a section sequentially under its current
  // title's prefix, closing any gap left behind.
  function renumberSectionRows(section) {
    const prefix = makeSectionPrefix(section.title);
    section.rows = (section.rows || []).map((row, i) => ({
      ...row,
      ref: `${prefix}-${String(i + 1).padStart(2, '0')}`,
    }));
    return section;
  }

  function nextRowRef(section) {
    const prefix = makeSectionPrefix(section?.title);
    const max = (section?.rows || []).reduce((highest, row) => {
      const match = String(row?.ref || '').match(/(\d+)$/);
      return match ? Math.max(highest, Number(match[1])) : highest;
    }, 0);
    return `${prefix}-${String(max + 1).padStart(2, '0')}`;
  }

  function findSectionIndex(sections, title) {
    const wanted = normaliseText(title);
    if (!wanted) return -1;
    return sections.findIndex(section => normaliseText(section.title) === wanted);
  }

  function findCorrectionTarget(sections, correction) {
    const sectionIdx = findSectionIndex(sections, correction.section);
    const candidateSections = sectionIdx >= 0
      ? [{ section: sections[sectionIdx], sectionIdx }]
      : sections.map((section, idx) => ({ section, sectionIdx: idx }));

    for (const candidate of candidateSections) {
      const rowIdx = (candidate.section.rows || []).findIndex(row => String(row.ref || '') === String(correction.ref || ''));
      if (rowIdx >= 0) return { sectionIdx: candidate.sectionIdx, rowIdx };
    }

    const expected = normaliseText(correction.gpt_version);
    if (expected) {
      for (const candidate of candidateSections) {
        const rowIdx = (candidate.section.rows || []).findIndex(row => normaliseText(row.observation) === expected);
        if (rowIdx >= 0) return { sectionIdx: candidate.sectionIdx, rowIdx };
      }
    }

    return null;
  }

  function withAppliedReviewMetadata(row, recommendation, extra = {}) {
    const existing = Array.isArray(row.qa_review?.accepted_recommendations)
      ? row.qa_review.accepted_recommendations
      : [];
    return {
      ...row,
      qa_review: {
        ...(row.qa_review || {}),
        mode: 'qa_review',
        reviewer: 'claude',
        accepted_recommendations: [
          ...existing,
          {
            id: recommendation.id,
            type: recommendation.type,
            applied_at: new Date().toISOString(),
            reason: recommendation.reason || '',
            ...extra,
          },
        ],
      },
    };
  }

  function applySocQaReviewDecisions(currentData, diff, recommendations, acceptedRecommendationIds) {
    const accepted = new Set(acceptedRecommendationIds || []);
    const sections = JSON.parse(JSON.stringify(currentData.sections || []));
    const warnings = [];

    for (const recommendation of recommendations) {
      if (!accepted.has(recommendation.id)) continue;

      if (recommendation.meta?.diffType === 'correction') {
        const correction = diff.corrections?.[recommendation.meta.index];
        if (!correction?.claude_version) continue;
        const target = findCorrectionTarget(sections, correction);
        if (!target) {
          warnings.push(`Could not find SOC row ${correction.ref || ''} in ${correction.section || 'the report'}; recommendation was not applied.`);
          continue;
        }
        const row = sections[target.sectionIdx].rows[target.rowIdx];
        // Apply correction — no stale-row guard since the overlay fires immediately after
        // generation before any user edits. Claude's gpt_version may be a paraphrase
        // rather than exact text so text comparison is unreliable.
        sections[target.sectionIdx].rows[target.rowIdx] = withAppliedReviewMetadata(
          { ...row, observation: correction.claude_version },
          recommendation,
          { original_observation: row.observation }
        );
      }

      if (recommendation.meta?.diffType === 'addition') {
        const addition = diff.additions?.[recommendation.meta.index];
        const observation = addition?.observation || addition?.title;
        if (!observation) continue;
        let sectionIdx = findSectionIndex(sections, addition.section);
        if (sectionIdx < 0) {
          sections.push({
            title: addition.section || 'QA Review Additions',
            rows: [],
          });
          sectionIdx = sections.length - 1;
        }
        const section = sections[sectionIdx];
        const newRow = withAppliedReviewMetadata({
          ref: nextRowRef(section),
          row_id: uid(),
          observation,
          action: 'Record only',
          source_note_ids: [],
          source_claim_ids: [],
          qa_review_added: true,
        }, recommendation, { addition_reason: addition.reason || '' });
        section.rows = [...(section.rows || []), newRow];
      }
    }

    const updatedData = {
      ...currentData,
      sections,
      edit_state: {
        ...(currentData.edit_state || {}),
        sections,
      },
      qa_review: {
        ...(currentData.qa_review || {}),
        mode: 'qa_review',
        reviewer: 'claude',
        last_applied_at: new Date().toISOString(),
        accepted_recommendation_ids: Array.from(accepted),
      },
    };

    return { updatedData, sections, warnings };
  }

  // ── Generate SOC ─────────────────────────────────────────────────────────
  const handleGenerate = useCallback(async () => {
    const allNotes = messages.filter(m => m.role === 'user').map(m => m.content).join('\n\n');
    const text = [allNotes, textInput.trim()].filter(Boolean).join('\n\n');
    if (!text) return;

    stopRecording();
    setGenerationIncomplete(false);
    setGenerationWarning(null);
    setProcessing(true);
    setProcessingStatus('Extracting notes…');

    try {
      const response = await fetch('/api/generate-soc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          project_id: projectId,
          session_id: socSessionId,
          soc_type: socType,
          ao_id: aoIdValue(selectedAO, Number(selectedAOIndex)),
          ao_name: aoName(selectedAO),
          ao_names: aoName(selectedAO),
          ao_address: selectedAOAddress,
          ao_premise_address: selectedAOAddress,
          ao_service_address: selectedAO?.service_address || selectedAO?.serviceAddress || selectedAO?.reg_addr || selectedAOAddress || '',
          force_reextract: true,
          user_id: state.currentUser?.id || state.currentUser?.email,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || payload.details || payload.message || `Could not generate Schedule of Condition. (${response.status})`);
      
      // GENERATION_INCOMPLETE — show warning and allow retry rather than hard error
      if (!payload.preview_html && payload.generation_status === 'incomplete') {
        setGenerationWarning(payload.warning || 'Generation incomplete — please retry.');
        setGenerationIncomplete(true);
        return;
      }
      
      if (!payload.preview_html) {
        const reason = payload.warning || payload.error || payload.details || 'The SOC API did not return preview_html.';
        throw new Error(reason);
      }

      setPreviewHtml(payload.preview_html);
      setStructuredData(payload.structured_data || null);
      setUnresolvedNotes(payload.structured_data?.unresolved_notes || []);
      setAuditIssues(payload.structured_data?.audit_issues || []);
      setAuditWarnings(payload.structured_data?.audit_warnings || []);
      setReportId(payload.report_id || null);
      setPartyDrafts(payload.partyDrafts || []);
      setUnresolvedOverridden(false);
      setDualAISkipped(null);
      setQaReviewRawNotes(text);
      // ── QA Review Mode — Claude cross-checks GPT's SOC and returns recommendations only ──────────
      // Phase transitions to 'review' AFTER the overlay is resolved (or skipped/no recommendations).
      if (dualAIEnabled && payload.structured_data) {
        setDualAIVerifying(true);
        try {
          const verifyRes = await fetch('/api/verify-soc', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ raw_notes: text, structured_data: payload.structured_data }),
          });
          const verifyJson = await verifyRes.json();
          if (verifyJson.skipped) {
            // Claude was unavailable — go to review and offer retry
            setDualAISkipped(verifyJson.reason || 'Double-check unavailable');
            setPhase('review');
          } else if (verifyJson.diff && (verifyJson.diff.corrections?.length > 0 || verifyJson.diff.additions?.length > 0)) {
            // Show QA overlay BEFORE entering review phase — user decides first
            setDualAIReview({
              diff: verifyJson.diff,
              rawNotes: text,
              structuredData: payload.structured_data,
              recommendations: buildSocQaRecommendations(verifyJson.diff),
            });
            // phase stays at 'recording' — handleQaReviewFinalise will call setPhase('review')
          } else {
            // No recommendations — proceed directly to review
            setPhase('review');
          }
        } catch (err) {
          console.warn('[qa-review-soc] verification failed, proceeding with GPT only:', err.message);
          setDualAISkipped('QA Review unavailable. The Schedule of Condition has still been generated.');
          setPhase('review');
        } finally {
          setDualAIVerifying(false);
        }
      } else {
        setPhase('review');
      }
    } catch (err) {
      alert('Error generating SOC: ' + (err.message || err));
    } finally {
      setProcessing(false);
      setProcessingStatus('');
    }
  }, [messages, projectId, selectedAO, selectedAOAddress, selectedAOIndex, socSessionId, socType, stopRecording, textInput, dualAIEnabled, state.currentUser]);

  const renderSocData = useCallback(async (socData) => {
    const res = await fetch('/api/generate-soc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        final_soc_data: socData,
        project_id: projectId,
        ao_id: aoIdValue(selectedAO, Number(selectedAOIndex)),
        ao_name: aoName(selectedAO),
        ao_address: selectedAOAddress,
        ao_premise_address: selectedAOAddress,
        user_id: state.currentUser?.id || state.currentUser?.email,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.details || 'Could not re-render SOC');
    if (data.preview_html) setPreviewHtml(data.preview_html);
    if (data.structured_data) {
      // normaliseSections in the fast-path strips canonical fields (row_id, source_note_ids,
      // source_claim_ids, qa_review). Re-merge them from the original socData by ref.
      const canonicalByRef = {};
      for (const sec of (socData.sections || [])) {
        for (const row of (sec.rows || [])) {
          if (row.ref) canonicalByRef[row.ref] = row;
        }
      }
      const mergedStructuredData = {
        ...data.structured_data,
        sections: (data.structured_data.sections || []).map(sec => ({
          ...sec,
          rows: (sec.rows || []).map(row => {
            const canonical = canonicalByRef[row.ref];
            if (!canonical) return row;
            return {
              ...row,
              row_id: canonical.row_id || row.row_id,
              source_note_ids: canonical.source_note_ids || row.source_note_ids,
              source_claim_ids: canonical.source_claim_ids || row.source_claim_ids,
              qa_review: canonical.qa_review || row.qa_review,
              flag_reason: canonical.flag_reason || row.flag_reason,
              flagged: canonical.flagged || row.flagged,
              qa_review_added: canonical.qa_review_added || row.qa_review_added,
            };
          }),
        })),
      };
      setStructuredData(mergedStructuredData);
      if (mergedStructuredData.sections) setEditableSections(JSON.parse(JSON.stringify(mergedStructuredData.sections)));
    }
    if (data.report_id) setReportId(data.report_id);
    return data.preview_html;
  }, [projectId, selectedAO, selectedAOIndex, selectedAOAddress, state.currentUser]);

  // ── Get re-rendered HTML from current edited sections ───────────────────
  const getRenderedHtml = useCallback(async () => {
    // Always use the current edited sections — these are the authoritative state
    const editedData = {
      ...(structuredData || {}),
      sections: editableSections,
      edit_state: {
        ...((structuredData || {}).edit_state || {}),
        sections: editableSections,
      },
      report_id: reportId,
      session_id: socSessionId,
    };
    return renderSocData(editedData);
  }, [structuredData, editableSections, reportId, socSessionId, renderSocData]);

  // ── Save draft ────────────────────────────────────────────────────────────
  const handleSaveDraft = useCallback(async () => {
    setSavingDraft(true);
    try {
      await getRenderedHtml();
      setDraftSaved(true);
      setTimeout(() => setDraftSaved(false), 3000);
    } catch (err) {
      alert('Save failed: ' + err.message);
    } finally {
      setSavingDraft(false);
    }
  }, [getRenderedHtml]);

  // ── Print / PDF ──────────────────────────────────────────────────────────
  const printPreview = useCallback(async () => {
    setPdfProcessing(true);
    try {
      const filenameBase = selectedAOAddress || projectAddress || 'Schedule of Condition';
      const safeFilename = `Schedule of Condition - ${filenameBase}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
      const htmlToExport = editableSections.length > 0 ? await getRenderedHtml() : previewHtml;
      if (!htmlToExport) { setPdfProcessing(false); return; }
      const res = await fetch('/api/export-soc-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: htmlToExport, filename: safeFilename }),
      });
      if (!res.ok) throw new Error('PDF export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${safeFilename}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      alert('PDF error: ' + err.message);
    } finally {
      setPdfProcessing(false);
    }
  }, [editableSections, getRenderedHtml, previewHtml, projectAddress, selectedAOAddress]);

  const handleSaveAndEmail = useCallback(async () => {
    setPdfProcessing(true);
    try {
      const filenameBase = selectedAOAddress || projectAddress || 'Schedule of Condition';
      const safeFilename = `Schedule of Condition - ${filenameBase}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
      const htmlToExport = editableSections.length > 0 ? await getRenderedHtml() : previewHtml;
      if (!htmlToExport) { setPdfProcessing(false); return; }
      const res = await fetch('/api/export-soc-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: htmlToExport, filename: safeFilename }),
      });
      if (!res.ok) throw new Error('PDF export failed');
      const blob = await res.blob();
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      setOneDriveOverlay({ base64, filename: `${safeFilename}.pdf`, projectId, previewHtml: htmlToExport });
    } catch (err) {
      alert('Save error: ' + err.message);
    } finally {
      setPdfProcessing(false);
    }
  }, [editableSections, getRenderedHtml, onOpenComposer, previewHtml, projectAddress, projectId, selectedAO, selectedAOAddress]);

  // ── Section list + review-phase helpers ─────────────────────────────────
  const STANDARD_SECTIONS = [
    'Ground Floor Front Elevation Room','Ground Floor Rear Elevation Room',
    'Ground Floor Rear Extension','Ground Floor Rear Outrigger','Ground Floor Rear Outrigger Kitchen',
    'First Floor Rear Bedroom','First Floor Front Elevation Room',
    'External Areas','Site Notes',
    'Front Elevation','Rear Elevation','Side Flank Wall','Entrance Hall','Lounge',
    'Dining Room','Kitchen','Utility Room','Ground Floor WC','Landing and Stairs',
    'Front Bedroom','Rear Bedroom','Bathroom','Loft Space','Rear Garden',
    'Garage','Shared Driveway','Outbuilding',
  ];

  const flaggedNoteIds = new Set((unresolvedNotes || []).map(n => n.note_index));
  const flaggedSectionTitles = new Set(
    (auditIssues || [])
      .filter(i => /^Section "/.test(i))
      .map(i => { const m = i.match(/^Section "([^"]+)"/); return m ? m[1] : null; })
      .filter(Boolean)
  );

  function isRowFlagged(row) {
    // Only flag rows whose source notes were genuinely unresolved/unallocated
    return (row.source_note_ids || []).some(id => flaggedNoteIds.has(id));
  }

  function moveRow(fromSectionIdx, rowIdx, toSectionTitle) {
    setSelectedRows(new Set());
    setEditableSections(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      const [row] = next[fromSectionIdx].rows.splice(rowIdx, 1);
      const toIdx = next.findIndex(s => s.title === toSectionTitle);
      if (toIdx >= 0) next[toIdx].rows.push(row);
      // Added 2026-08-24, on request: moving a row left the source
      // section gapped (e.g. BA-01, BA-03 with BA-02 gone) and the
      // moved row still carrying its old section's ref prefix.
      // Renumbers both sections sequentially under their own prefix.
      next[fromSectionIdx] = renumberSectionRows(next[fromSectionIdx]);
      if (toIdx >= 0) next[toIdx] = renumberSectionRows(next[toIdx]);
      const filtered = next; // empty areas are kept (an empty area prints as a title only)
      schedulePersistEdits(filtered);
      return filtered;
    });
  }

  function deleteRow(sectionIdx, rowIdx) {
    setSelectedRows(new Set());
    setEditableSections(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      const [removed] = next[sectionIdx].rows.splice(rowIdx, 1);
      // Mark source claims as excluded in DB (non-blocking)
      if (removed?.source_claim_ids?.length && reportId) {
        fetch('/api/soc-save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'mark_claims_excluded',
            report_id: reportId,
            session_id: socSessionId,
            claim_ids: removed.source_claim_ids,
            row_ref: removed.ref,
          }),
        }).catch(e => console.warn('[SOC] claim exclusion update failed:', e.message));
      }
      const filtered = next; // empty areas are kept (an empty area prints as a title only)
      schedulePersistEdits(filtered);
      return filtered;
    });
  }

  // ── Area tools ──────────────────────────────────────────────────────────
  function toggleRowSelected(sIdx, rIdx) {
    setSelectedRows(prev => {
      const n = new Set(prev);
      const k = `${sIdx}:${rIdx}`;
      if (n.has(k)) n.delete(k); else n.add(k);
      return n;
    });
  }

  function toggleAreaSelected(sIdx) {
    setSelectedRows(prev => {
      const n = new Set(prev);
      const rows = editableSections[sIdx]?.rows || [];
      const allOn = rows.length > 0 && rows.every((_, r) => n.has(`${sIdx}:${r}`));
      rows.forEach((_, r) => { if (allOn) n.delete(`${sIdx}:${r}`); else n.add(`${sIdx}:${r}`); });
      return n;
    });
  }

  // Area names are titles: "front bedroom" -> "Front Bedroom". Only a lower-case first letter is raised, so "WC" and
  // typed capitals are left alone, and small joining words ("of", "off", "and") stay lower-case inside a title.
  function titleCaseArea(title) {
    const SMALL = new Set(['of', 'and', 'the', 'to', 'in', 'off', 'on', 'at', 'with', 'a', 'an']);
    return String(title || '').replace(/[A-Za-z][A-Za-z']*/g, (word, offset) => {
      if (offset > 0 && SMALL.has(word.toLowerCase())) return word;
      return word[0] === word[0].toLowerCase() ? word[0].toUpperCase() + word.slice(1) : word;
    });
  }

  // A note belongs to one existing area. It is added to the end of that area as a record-only observation and
  // numbered in that area's sequence, like any other row.
  function addNoteToArea(sIdx, text) {
    const observation = String(text || '').trim();
    if (!observation) return;
    setEditableSections(prev => {
      if (!prev[sIdx]) return prev;
      const next = JSON.parse(JSON.stringify(prev));
      const section = next[sIdx];
      section.rows = [...(section.rows || []), {
        ref: nextRowRef(section),
        row_id: uid(),
        observation,
        action: 'Record only',
        source_note_ids: [],
        source_claim_ids: [],
        user_added: true,
      }];
      schedulePersistEdits(next);
      return next;
    });
    setNoteText('');
    setShowAddNote(false);
  }

  // Tidy area names on load and once you leave the name box (not while you are typing in it).
  useEffect(() => {
    if (!editableSections.length) return;
    if (document.activeElement?.title === 'Click to rename section') return;
    if (!editableSections.some(a => titleCaseArea(a.title) !== a.title)) return;
    setEditableSections(prev => {
      const next = prev.map(a => ({ ...a, title: titleCaseArea(a.title) }));
      schedulePersistEdits(next);
      return next;
    });
  }, [editableSections]);

  function addArea(name) {
    const title = titleCaseArea(String(name || '').trim());
    if (!title) return;
    setEditableSections(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      if (next.some(a => normaliseText(a.title) === normaliseText(title))) return prev; // already exists
      // Put the new area straight after the area holding the first ticked
      // observation (so it lands next to what you are about to move into it),
      // otherwise at the end.
      let at = next.length;
      const firstKey = [...selectedRows].sort((a, b) => {
        const [as, ar] = a.split(':').map(Number); const [bs, br] = b.split(':').map(Number);
        return as - bs || ar - br;
      })[0];
      if (firstKey) at = Number(firstKey.split(':')[0]) + 1;
      next.splice(at, 0, { title, rows: [] });
      schedulePersistEdits(next);
      return next;
    });
    setNewAreaName('');
    setShowAddArea(false);
  }

  function moveSelectedRowsTo(targetTitle) {
    if (!targetTitle || selectedRows.size === 0) return;
    setEditableSections(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      const toIdx = next.findIndex(a => a.title === targetTitle);
      if (toIdx < 0) return prev;
      const picks = [...selectedRows].map(k => k.split(':').map(Number))
        .filter(([si, ri]) => next[si] && next[si].rows[ri] && si !== toIdx)
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      if (!picks.length) return prev;
      const moving = picks.map(([si, ri]) => next[si].rows[ri]);
      // Remove from the end so earlier indices stay valid.
      [...picks].reverse().forEach(([si, ri]) => next[si].rows.splice(ri, 1));
      next[toIdx].rows.push(...moving);
      const touched = new Set([toIdx, ...picks.map(([si]) => si)]);
      touched.forEach(i => { next[i] = renumberSectionRows(next[i]); });
      schedulePersistEdits(next);
      return next;
    });
    setSelectedRows(new Set());
  }

  function moveArea(from, to) {
    if (from === to || to < 0) return;
    setEditableSections(prev => {
      if (from < 0 || from >= prev.length || to >= prev.length) return prev;
      const next = JSON.parse(JSON.stringify(prev));
      const [a] = next.splice(from, 1);
      next.splice(to, 0, a);
      schedulePersistEdits(next);
      return next;
    });
    setSelectedRows(new Set());
  }

  function deleteArea(sIdx) {
    const area = editableSections[sIdx];
    if (!area) return;
    const n = (area.rows || []).length;
    if (n > 0) { window.alert('Move or remove this area\'s observations first, then delete the area.'); return; }
    if (!window.confirm(`Delete the area "${area.title}"?`)) return;
    setEditableSections(prev => {
      const next = prev.filter((_, i) => i !== sIdx);
      schedulePersistEdits(next);
      return next;
    });
    setSelectedRows(new Set());
  }

  function updateRowField(sectionIdx, rowIdx, field, value) {
    setEditableSections(prev => {
      const next = JSON.parse(JSON.stringify(prev));
      next[sectionIdx].rows[rowIdx][field] = value;
      schedulePersistEdits(next);
      return next;
    });
  }

  // ── Auto-persist manual edits to Supabase ───────────────────────────────
  const persistEditsRef = useRef(null);
  function schedulePersistEdits(newSections) {
    if (!reportId) return;
    if (persistEditsRef.current) clearTimeout(persistEditsRef.current);
    persistEditsRef.current = setTimeout(async () => {
      setEditPersistPending(true);
      try {
        await fetch('/api/soc-save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_edited_preview',
            report_id: reportId,
            edited_sections: newSections,
            session_id: socSessionId,
          }),
        });
      } catch (e) {
        console.warn('[SOC] auto-save failed:', e.message);
      } finally {
        setEditPersistPending(false);
      }
    }, 1500); // debounce 1.5s
  }


  const handleQaReviewFinalise = useCallback(async ({ action, acceptedRecommendationIds = [] }) => {
    if (action === 'use_original') {
      setDualAIReview(null);
      setPhase('review');
      return;
    }

    const recommendations = dualAIReview?.recommendations || buildSocQaRecommendations(dualAIReview?.diff || {});
    if (!acceptedRecommendationIds.length) {
      setDualAIReview(null);
      setPhase('review');
      return;
    }

    const effectiveData = {
      ...(structuredData || dualAIReview?.structuredData || {}),
      sections: editableSections,
      edit_state: {
        ...((structuredData || dualAIReview?.structuredData || {}).edit_state || {}),
        sections: editableSections,
      },
      report_id: reportId,
      session_id: socSessionId,
    };

    try {
      const { updatedData, sections, warnings } = applySocQaReviewDecisions(
        effectiveData,
        dualAIReview?.diff || {},
        recommendations,
        acceptedRecommendationIds
      );

      setStructuredData(updatedData);
      setEditableSections(sections);
      await renderSocData(updatedData);
      setDualAIReview(null);
      setPhase('review');

      if (warnings.length) {
        alert(`Some QA Review recommendations could not be applied:\n\n${warnings.join('\n')}`);
      }
    } catch (err) {
      alert('Could not apply QA Review recommendations: ' + (err.message || err));
    }
  }, [dualAIReview, structuredData, editableSections, reportId, socSessionId, renderSocData]);

  // ── Styles ───────────────────────────────────────────────────────────────
  const s = {
    page: { display: 'flex', height: '100%', position: 'relative', overflow: 'hidden' },
    // Dictation screen: exactly the visible height under the top bar, so the header and input
    // never scroll away (the app's content box grows with its children otherwise).
    chatPage: { display: 'flex', position: 'relative', overflow: 'hidden', margin: '-18px -20px', height: 'calc(100dvh - 54px)', background: 'var(--bg)' },
    // Sidebar
    sidebarOverlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 550 },
    sidebar: { position: 'fixed', left: 0, top: 0, bottom: 0, width: 280, background: 'var(--bg)', borderRight: '1px solid var(--border)', zIndex: 551, display: 'flex', flexDirection: 'column', boxShadow: '4px 0 20px rgba(0,0,0,0.15)' },
    sidebarHeader: { padding: '16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
    sidebarTitle: { fontSize: 14, fontWeight: 700, color: 'var(--text)' },
    sidebarList: { flex: 1, overflowY: 'auto', padding: '8px 0' },
    sidebarItem: { padding: '12px 16px', cursor: 'pointer', borderBottom: '1px solid var(--border)', transition: 'background 0.15s' },
    sidebarItemActive: { background: 'var(--blue-bg)', borderLeft: '3px solid var(--blue)' },
    sidebarItemAddr: { fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 2 },
    sidebarItemMeta: { fontSize: 11, color: 'var(--text3)' },
    sidebarNewBtn: { margin: '12px', padding: '10px', borderRadius: 8, border: '1px dashed var(--border)', background: 'transparent', color: 'var(--blue)', fontSize: 13, fontWeight: 600, cursor: 'pointer', textAlign: 'center' },
    // Main content
    main: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
    header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--border)', flexShrink: 0, gap: 8, flexWrap: 'wrap', position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg)' },
    chatHeader: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--border)', flexShrink: 0, flexWrap: 'wrap', background: 'var(--bg)', boxShadow: '0 1px 6px rgba(0,0,0,0.05)' },
    headerLeft: { display: 'flex', alignItems: 'center', gap: 10 },
    hamburger: { background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: 'var(--text)', fontSize: 20, lineHeight: 1 },
    titleBlock: { display: 'flex', flexDirection: 'column' },
    titleMain: { fontSize: 15, fontWeight: 700, color: 'var(--text)', lineHeight: 1.2 },
    titleSub: { fontSize: 11, color: 'var(--text3)' },
    generateBtn: { padding: '8px 16px', borderRadius: 99, fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer', background: 'var(--blue)', color: '#fff', whiteSpace: 'nowrap' },
    // Chat area
    chatArea: { flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', padding: '14px 14px 8px', display: 'flex', flexDirection: 'column', gap: 4, background: 'var(--bg2)' },
    userBubble: { background: 'var(--blue)', color: '#fff', borderRadius: '20px 20px 6px 20px', padding: '10px 14px', fontSize: 14.5, maxWidth: '86%', lineHeight: 1.5, wordBreak: 'break-word', boxShadow: '0 1px 2px rgba(0,0,0,0.08)' },
    elyBubble: { background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '20px 20px 20px 6px', padding: '10px 14px', fontSize: 14.5, maxWidth: '86%', lineHeight: 1.5, wordBreak: 'break-word', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' },
    emptyState: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--text3)', fontSize: 13, textAlign: 'center', padding: '0 32px' },
    emptyIcon: { fontSize: 36, marginBottom: 4 },
    // Input
    inputArea: { flexShrink: 0, borderTop: '1px solid var(--border)', background: 'var(--bg)', paddingBottom: 'env(safe-area-inset-bottom)' },
    // AO bar
    aoBar: { padding: '6px 12px', borderBottom: '1px solid var(--border)', flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg)' },
    aoLabel: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px', whiteSpace: 'nowrap' },
    aoSelect: { flex: 1, border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px', fontSize: 13, color: 'var(--text)', background: 'var(--bg)', outline: 'none' },
    // Review page
    reviewPage: { display: 'flex', flexDirection: 'column', overflow: 'hidden', margin: '-18px -20px', height: 'calc(100dvh - 54px)', background: 'var(--bg)' },
    reviewHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid var(--border)', flexShrink: 0, gap: 8, background: 'var(--bg)', boxShadow: '0 1px 6px rgba(0,0,0,0.05)' },
    reviewContent: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 },
    primaryBtn: { padding: '8px 16px', borderRadius: 99, fontSize: 13, fontWeight: 600, border: 'none', cursor: 'pointer', background: 'var(--blue)', color: '#fff' },
    secondaryBtn: { padding: '8px 16px', borderRadius: 99, fontSize: 13, fontWeight: 600, border: '1px solid var(--border)', cursor: 'pointer', background: 'transparent', color: 'var(--text)' },
    card: { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px' },
    row2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 },
    field: { display: 'flex', flexDirection: 'column', gap: 4 },
    label: { fontSize: 11, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.5px' },
    input: { border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', fontSize: 13, color: 'var(--text)', background: 'var(--bg)', outline: 'none', boxSizing: 'border-box' },
  };

  // ── Setup phase ──────────────────────────────────────────────────────────
  if (phase === 'setup') {
    return (
      <div style={{ ...s.page, flexDirection: 'column', padding: '20px 16px', gap: 16 }}>
        <div style={s.header}>
          <div style={s.headerLeft}>
            {onBack && <button onClick={onBack} style={s.secondaryBtn}>← Back to Project</button>}
            <div style={s.titleMain}>SOC Dictation</div>
          </div>
        </div>
        <div style={s.card}>
          <div style={s.field}>
            <label style={s.label}>Select project</label>
            <select style={s.aoSelect} value={projectId} onChange={e => setProjectId(e.target.value)}>
              <option value="">Select project</option>
              {[...projects].sort((a,b)=>{const aA=a.bo_premise_address||a.bo_address||a.bo||'';const bA=b.bo_premise_address||b.bo_address||b.bo||'';const aM=aA.match(/^(\d+)/);const bM=bA.match(/^(\d+)/);const nA=aM?parseInt(aM[1],10):Infinity;const nB=bM?parseInt(bM[1],10):Infinity;return nA!==nB?nA-nB:aA.localeCompare(bA);}).map(p => <option key={p.id} value={p.id}>{projectOptionLabel(p)}</option>)}
            </select>
          </div>
          {projectId && (
            <div style={s.field}>
              <label style={s.label}>Adjoining Owner</label>
              <select style={s.aoSelect} value={selectedAOIndex} onChange={e => setSelectedAOIndex(e.target.value)}>
                {aos.map((ao, i) => (
                  <option key={i} value={String(i)}>{ao.address || ao.ao_address || `AO ${i + 1}`}</option>
                ))}
              </select>
            </div>
          )}
          <div style={s.field}>
            <label style={s.label}>Schedule Type</label>
            <select style={s.aoSelect} value={socType} onChange={e => setSocType(e.target.value)}>
              <option value="general">General SOC</option>
              <option value="dispute">Dispute SOC</option>
            </select>
          </div>
          <button
            disabled={!projectId}
            onClick={async () => {
              const aoId = aoIdValue(selectedAO, Number(selectedAOIndex));
              const aoAddr = selectedAOAddress || aoName(selectedAO) || 'Adjoining Owner';
              try {
                await initSession(aoId, aoAddr);
                setPhase('recording');
              } catch (err) {
                console.error('[SOC] Start SOC failed:', err);
                alert(err.message || 'Could not start the SOC session — please check your connection and try again.');
              }
            }}
            style={{ ...s.generateBtn, opacity: !projectId ? 0.5 : 1, alignSelf: 'flex-start' }}
          >
            Start SOC
          </button>
        </div>
      </div>
    );
  }

  // ── Review phase ─────────────────────────────────────────────────────────
  if (phase === 'review') {
    const allSectionTitles = [
      ...new Set([...editableSections.map(s => s.title), ...STANDARD_SECTIONS]),
    ];
    const flaggedCount = editableSections.reduce(
      (n, sec) => n + sec.rows.filter(r => isRowFlagged(r)).length, 0
    );

    return (
      <div style={s.reviewPage}>
        {/* QA overlay renders over review phase when active */}
        {dualAIReview && (
          <QAReviewOverlay
            title="QA Review Mode"
            subtitle="Nora has double-checked the Schedule of Conditions and returned recommendations only."
            reviewerName="Nora QA"
            primaryAuthorName="GPT"
            notes={dualAIReview.diff?.notes || ''}
            recommendations={dualAIReview.recommendations || buildSocQaRecommendations(dualAIReview.diff)}
            onFinalise={handleQaReviewFinalise}
            onClose={() => { setDualAIReview(null); setPhase('review'); }}
          />
        )}
        {/* Header: one pinned row — Back on the left, Email / Save / Download on the right. */}
        <div style={s.reviewHeader}>
          <button onClick={() => setPhase('recording')} style={{ ...s.secondaryBtn, padding: '7px 12px' }}>← Back</button>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button onClick={handleSaveAndEmail} disabled={pdfProcessing} style={{ ...s.primaryBtn, padding: '7px 12px', background: '#10b981', opacity: pdfProcessing ? 0.65 : 1 }}>
              {pdfProcessing ? '…' : '📧 Email'}
            </button>
            <button
              onClick={handleSaveDraft}
              disabled={savingDraft}
              style={{ ...s.secondaryBtn, padding: '7px 12px', display: 'inline-flex', alignItems: 'center', gap: 5, ...(draftSaved ? { background: '#d1fae5', color: '#065f46', border: '1px solid #6ee7b7' } : {}) }}
            >
              {savingDraft ? 'Saving…' : draftSaved ? '✓ Saved' : (<>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                Save
              </>)}
            </button>
            <button onClick={printPreview} disabled={pdfProcessing} title="Download" aria-label="Download" style={{ ...s.primaryBtn, padding: '7px 11px', display: 'inline-flex', alignItems: 'center', opacity: pdfProcessing ? 0.65 : 1 }}>
              {pdfProcessing ? '…' : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>
              )}
            </button>
          </div>
        </div>

        {/* Double-check unavailable banner — shown in review phase */}
        {dualAISkipped && (
          <div style={{
            background: '#fef3c7', border: '1px solid #f59e0b',
            padding: '10px 16px', display: 'flex',
            alignItems: 'center', justifyContent: 'space-between', fontSize: 13,
          }}>
            <span>⚠️ Double-check unavailable — SOC generated without it. {dualAISkipped}</span>
            <button
              onClick={() => setDualAISkipped(null)}
              style={{ padding: '4px 12px', borderRadius: 99, fontSize: 12,
                background: 'transparent', border: '1px solid #f59e0b', cursor: 'pointer', marginLeft: 12 }}
            >
              Dismiss
            </button>
          </div>
        )}

        <div style={s.reviewContent}>
          {/* Generation incomplete warning */}
          {generationIncomplete && (
            <div style={{ padding: '12px 14px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 10, fontSize: 13, color: '#991b1b', marginBottom: 8 }}>
              ⚠ <strong>Generation incomplete</strong> — {generationWarning || 'Some stages failed. This draft may be missing content.'} This is not a complete Schedule of Conditions.
              <button onClick={() => setPhase('recording')} style={{ marginLeft: 12, fontSize: 12, color: '#991b1b', textDecoration: 'underline', background: 'none', border: 'none', cursor: 'pointer' }}>
                ← Retry generation
              </button>
            </div>
          )}

          {/* Edit persist indicator */}
          {editPersistPending && (
            <div style={{ fontSize: 11, color: 'var(--text3)', textAlign: 'right', marginBottom: 4 }}>Saving edits…</div>
          )}

          {/* Flagged summary */}
          {flaggedCount > 0 && (
            <div style={{ padding: '10px 14px', background: '#fffbe6', border: '1px solid #f59e0b', borderRadius: 10, fontSize: 13, color: '#92400e' }}>
              ⚠ {flaggedCount} item{flaggedCount !== 1 ? 's' : ''} highlighted for review — will remain in the report unless edited, reassigned or removed
            </div>
          )}

          {/* Fixed 2026-09-18, on request: "I don't have the original
              note so I can't see what it's referencing... maybe what
              it should do is give me the original note." Built
              directly — the raw dictated text was already sitting in
              this component's own state (built up live as each note
              is recorded), just never shown anywhere. No backend
              change needed for this session's own generation; this
              reads straight from what's already here. */}
          {messages.some(m => m.role === 'user') && (
            <div style={{ marginBottom: 4 }}>
              <button
                onClick={() => setShowRawNotes(v => !v)}
                style={{
                  fontSize: 12.5, fontWeight: 600, color: 'var(--blue, #2563eb)', background: 'none',
                  border: 'none', cursor: 'pointer', padding: '4px 0', textDecoration: 'underline',
                }}
              >
                {showRawNotes ? '▾ Hide original dictated notes' : '▸ Show original dictated notes'}
              </button>
              {showRawNotes && (
                <div style={{
                  marginTop: 6, padding: '12px 14px', background: 'var(--bg2, #f7f8fa)', border: '1px solid var(--border)',
                  borderRadius: 10, fontSize: 13, lineHeight: 1.7, maxHeight: 320, overflowY: 'auto',
                }}>
                  {messages.filter(m => m.role === 'user').map((m, i) => (
                    <div key={m.id || i} style={{ marginBottom: 10, paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                      {m.content}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Area tools */}
          <div style={{ position: 'sticky', top: 0, zIndex: 5, background: 'var(--bg)', padding: '6px 0', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            {!showAddArea ? (
              <button onClick={() => setShowAddArea(true)}
                style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 99, border: '1px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer' }}>
                ＋ Add area
              </button>
            ) : (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input autoFocus value={newAreaName} placeholder="Area name, e.g. Lounge"
                  onChange={e => setNewAreaName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') addArea(newAreaName); if (e.key === 'Escape') { setShowAddArea(false); setNewAreaName(''); } }}
                  style={{ ...s.input, fontSize: 13, padding: '5px 8px', width: 190 }} />
                <button onClick={() => addArea(newAreaName)} disabled={!newAreaName.trim()}
                  style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 99, border: 'none', background: 'var(--blue, #2563eb)', color: '#fff', cursor: 'pointer', opacity: newAreaName.trim() ? 1 : 0.5 }}>Add</button>
                <button onClick={() => { setShowAddArea(false); setNewAreaName(''); }}
                  style={{ fontSize: 12, padding: '5px 10px', borderRadius: 99, border: '1px solid var(--border)', background: 'none', color: 'var(--text2)', cursor: 'pointer' }}>Cancel</button>
              </span>
            )}
            {!showAddNote ? (
              <button onClick={() => { setShowAddNote(true); setNoteAreaIdx(i => Math.min(i, Math.max(editableSections.length - 1, 0))); }}
                disabled={!editableSections.length}
                style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 99, border: '1px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', cursor: 'pointer', opacity: editableSections.length ? 1 : 0.5 }}>
                ＋ Add note
              </button>
            ) : (
              <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'flex-start', width: '100%' }}>
                <select value={noteAreaIdx} onChange={e => setNoteAreaIdx(Number(e.target.value))}
                  style={{ ...s.aoSelect, fontSize: 12, padding: '5px 8px', maxWidth: 220 }}>
                  {editableSections.map((a, i) => <option key={i} value={i}>{a.title}</option>)}
                </select>
                <textarea autoFocus value={noteText} rows={2} placeholder="Note for this area"
                  onChange={e => setNoteText(e.target.value)}
                  style={{ ...s.input, fontSize: 13, padding: '5px 8px', flex: 1, minWidth: 200, resize: 'vertical' }} />
                <button onClick={() => addNoteToArea(noteAreaIdx, noteText)} disabled={!noteText.trim()}
                  style={{ fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 99, border: 'none', background: 'var(--blue, #2563eb)', color: '#fff', cursor: 'pointer', opacity: noteText.trim() ? 1 : 0.5 }}>Add</button>
                <button onClick={() => { setShowAddNote(false); setNoteText(''); }}
                  style={{ fontSize: 12, padding: '5px 10px', borderRadius: 99, border: '1px solid var(--border)', background: 'none', color: 'var(--text2)', cursor: 'pointer' }}>Cancel</button>
              </span>
            )}
            {selectedRows.size > 0 && (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
                <strong style={{ fontSize: 12 }}>{selectedRows.size} selected</strong>
                <select value="" onChange={e => moveSelectedRowsTo(e.target.value)}
                  style={{ ...s.aoSelect, fontSize: 12, padding: '4px 8px', maxWidth: 200 }}>
                  <option value="">Move to…</option>
                  {editableSections.map((a, i) => <option key={i} value={a.title}>{a.title}</option>)}
                </select>
                <button onClick={() => setSelectedRows(new Set())}
                  style={{ fontSize: 12, padding: '4px 10px', borderRadius: 99, border: '1px solid var(--border)', background: 'none', color: 'var(--text2)', cursor: 'pointer' }}>Clear</button>
              </span>
            )}
          </div>

          {/* Editable sections */}
          {editableSections.map((section, sIdx) => (
            <div key={sIdx} style={{ marginBottom: 4 }}
              onDragOver={e => { if (dragSecIdx !== null) e.preventDefault(); }}
              onDrop={e => { if (dragSecIdx !== null) { e.preventDefault(); moveArea(dragSecIdx, sIdx); setDragSecIdx(null); } }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', padding: '10px 2px 6px', borderBottom: '2px solid var(--border)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6, opacity: dragSecIdx === sIdx ? 0.5 : 1 }}>
                <span draggable onDragStart={() => setDragSecIdx(sIdx)} onDragEnd={() => setDragSecIdx(null)}
                  title="Drag to move this area" style={{ cursor: 'grab', color: 'var(--text3)', fontSize: 14, userSelect: 'none', padding: '0 2px' }}>⋮⋮</span>
                <input type="checkbox" title="Tick all observations in this area"
                  checked={(section.rows || []).length > 0 && (section.rows || []).every((_, r) => selectedRows.has(`${sIdx}:${r}`))}
                  disabled={(section.rows || []).length === 0}
                  onChange={() => toggleAreaSelected(sIdx)} />
                <input
                  value={section.title}
                  onChange={e => {
                    const next = JSON.parse(JSON.stringify(editableSections));
                    next[sIdx].title = e.target.value;
                    setEditableSections(next);
                  }}
                  onBlur={() => {
                    // Added 2026-08-24, on request: renaming a section
                    // (e.g. "Bathroom off the Kitchen" → "Ground Floor
                    // Bathroom") should update every row's ref to
                    // match the new prefix (BA-01 → GB-01), not just
                    // the displayed title. Fires on blur, not every
                    // keystroke, so it doesn't renumber mid-typing.
                    setEditableSections(prev => {
                      const next = JSON.parse(JSON.stringify(prev));
                      next[sIdx] = renumberSectionRows(next[sIdx]);
                      schedulePersistEdits(next);
                      return next;
                    });
                  }}
                  style={{ border: 'none', background: 'transparent', fontWeight: 700, fontSize: 'inherit', color: 'inherit', width: '100%', outline: 'none', cursor: 'text' }}
                  title="Click to rename section"
                />
                {flaggedSectionTitles.has(section.title) && (
                  <span style={{ fontSize: 11, fontWeight: 500, color: '#b45309', background: '#fef9c3', border: '1px solid #fde68a', borderRadius: 4, padding: '2px 7px', marginLeft: 10 }}>
                    ⚠ check no-defects wording
                  </span>
                )}
                <span style={{ display: 'inline-flex', gap: 2, flexShrink: 0 }}>
                  <button onClick={() => moveArea(sIdx, sIdx - 1)} disabled={sIdx === 0} title="Move area up"
                    style={{ background: 'none', border: 'none', cursor: sIdx === 0 ? 'default' : 'pointer', color: 'var(--text3)', opacity: sIdx === 0 ? 0.3 : 1, fontSize: 13, padding: '2px 4px' }}>▲</button>
                  <button onClick={() => moveArea(sIdx, sIdx + 1)} disabled={sIdx === editableSections.length - 1} title="Move area down"
                    style={{ background: 'none', border: 'none', cursor: sIdx === editableSections.length - 1 ? 'default' : 'pointer', color: 'var(--text3)', opacity: sIdx === editableSections.length - 1 ? 0.3 : 1, fontSize: 13, padding: '2px 4px' }}>▼</button>
                  {(section.rows || []).length === 0 && (
                    <button onClick={() => deleteArea(sIdx)} title="Delete this empty area"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: 12, padding: '2px 4px' }}>✕</button>
                  )}
                </span>
              </div>
              {(section.rows || []).length === 0 && (
                <div style={{ fontSize: 11.5, color: 'var(--text3)', fontStyle: 'italic', padding: '0 2px 8px' }}>
                  No observations — this area will print as a title only.
                </div>
              )}
              {(section.rows || []).map((row, rIdx) => {
                const flagged = isRowFlagged(row);
                return (
                  <div key={rIdx} style={{
                    background: flagged ? '#fffbeb' : 'var(--bg2)',
                    border: `1px solid ${flagged ? '#fcd34d' : 'var(--border)'}`,
                    borderRadius: 8,
                    padding: '10px 12px',
                    marginBottom: 6,
                  }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                      <input type="checkbox" title="Tick to move with others"
                        checked={selectedRows.has(`${sIdx}:${rIdx}`)}
                        onChange={() => toggleRowSelected(sIdx, rIdx)} />
                      <input
                        value={row.ref || ''}
                        onChange={e => updateRowField(sIdx, rIdx, 'ref', e.target.value)}
                        style={{ ...s.input, width: 64, fontWeight: 700, fontSize: 12, padding: '4px 6px', textAlign: 'center' }}
                      />
                      <select
                        value={section.title}
                        onChange={e => { if (e.target.value !== section.title) moveRow(sIdx, rIdx, e.target.value); }}
                        style={{ ...s.aoSelect, flex: 1, fontSize: 12, padding: '4px 8px' }}
                      >
                        {/* Fixed 2026-08-24, on request: this used to
                            offer allSectionTitles (this report's real
                            sections merged with a generic standard
                            list), so moving a misplaced row showed
                            rooms that don't exist in this schedule at
                            all. Only this report's actual sections
                            now. */}
                        {editableSections.map(s => s.title).map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </div>
                    <textarea
                      value={row.observation || ''}
                      onChange={e => updateRowField(sIdx, rIdx, 'observation', e.target.value)}
                      rows={3}
                      style={{ ...s.input, width: '100%', resize: 'vertical', fontSize: 13, lineHeight: 1.5, boxSizing: 'border-box', display: 'block' }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <div style={{ fontSize: 11, color: 'var(--text3)' }}>{row.action || 'Record only'}</div>
                        {flagged && row.flag_reason && (
                          <div style={{ fontSize: 11, color: '#b45309', fontStyle: 'italic' }}>{row.flag_reason}</div>
                        )}
                      </div>
                      <button
                        onClick={() => { if (window.confirm('Remove this row? Source claims will be marked excluded.')) deleteRow(sIdx, rIdx); }}
                        style={{ fontSize: 11, color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 6px' }}
                        title="Remove row and mark source claims as excluded"
                      >✕ Remove</button>
                    </div>
                  </div>
                );
              })}
              <button onClick={() => { setNoteAreaIdx(sIdx); setNoteText(''); setShowAddNote(true); }}
                style={{ fontSize: 11.5, color: 'var(--text2)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 4px 8px' }}>
                ＋ Add note to {section.title}
              </button>
            </div>
          ))}

          {/* Editable site notes */}
          {(() => {
            const siteNotes = structuredData?.site_notes || structuredData?.award_notes || [];
            if (!siteNotes.length) return (
              <div style={{ marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', padding: '10px 2px 6px', borderBottom: '2px solid var(--border)', marginBottom: 6 }}>
                  Site Notes
                </div>
                <button
                  onClick={() => setStructuredData(prev => ({ ...prev, site_notes: [{ description: '' }] }))}
                  style={{ fontSize: 12, color: 'var(--accent)', background: 'none', border: '1px solid var(--accent)', borderRadius: 6, padding: '4px 12px', cursor: 'pointer' }}
                >+ Add site note</button>
              </div>
            );
            return (
              <div style={{ marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', padding: '10px 2px 6px', borderBottom: '2px solid var(--border)', marginBottom: 6 }}>
                  Site Notes
                </div>
                {siteNotes.map((note, nIdx) => {
                  const text = typeof note === 'string' ? note : (note.description || note.topic || '');
                  return (
                    <div key={nIdx} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px', marginBottom: 6, display: 'flex', gap: 8 }}>
                      <textarea
                        defaultValue={text}
                        rows={2}
                        style={{ ...s.input, flex: 1, resize: 'vertical', fontSize: 13, lineHeight: 1.5, boxSizing: 'border-box', display: 'block' }}
                        onChange={e => {
                          const updated = [...siteNotes];
                          updated[nIdx] = { description: e.target.value };
                          setStructuredData(prev => ({ ...prev, site_notes: updated }));
                        }}
                      />
                      <button
                        onClick={() => {
                          const updated = siteNotes.filter((_, i) => i !== nIdx);
                          setStructuredData(prev => ({ ...prev, site_notes: updated }));
                        }}
                        style={{ fontSize: 11, color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer', alignSelf: 'flex-start', padding: '4px' }}
                      >✕</button>
                    </div>
                  );
                })}
                <button
                  onClick={() => {
                    const updated = [...siteNotes, { description: '' }];
                    setStructuredData(prev => ({ ...prev, site_notes: updated }));
                  }}
                  style={{ fontSize: 12, color: 'var(--accent)', background: 'none', border: '1px solid var(--accent)', borderRadius: 6, padding: '4px 12px', cursor: 'pointer', marginTop: 4 }}
                >+ Add site note</button>
              </div>
            );
          })()}
        </div>

        {oneDriveOverlay && (
          <SaveToOneDriveOverlay {...oneDriveOverlay} onClose={() => setOneDriveOverlay(null)} onOpenComposer={onOpenComposer} />
        )}
      </div>
    );
  }

  // ── Recording phase ───────────────────────────────────────────────────────
  const hasContent = messages.some(m => m.role === 'user');

  return (
    <>
      {/* QA Review overlay — renders over recording phase when recommendations arrive before phase transitions */}
      {dualAIReview && (
        <QAReviewOverlay
          title="QA Review Mode"
          subtitle="Nora has double-checked the Schedule of Conditions and returned recommendations only."
          reviewerName="Nora QA"
          primaryAuthorName="GPT"
          notes={dualAIReview.diff?.notes || ''}
          recommendations={dualAIReview.recommendations || buildSocQaRecommendations(dualAIReview.diff)}
          onFinalise={handleQaReviewFinalise}
          onClose={() => { setDualAIReview(null); setPhase('review'); }}
        />
      )}
      <div style={s.chatPage}>
      {/* Sidebar overlay */}
      {sidebarOpen && (
        <>
          <div style={s.sidebarOverlay} onClick={() => setSidebarOpen(false)} />
          <div style={s.sidebar}>
            <div style={s.sidebarHeader}>
              <span style={s.sidebarTitle}>SOC History</span>
              <button onClick={() => setSidebarOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 18, color: 'var(--text2)' }}>✕</button>
            </div>
            <div style={s.sidebarList}>
              {loadingSessions ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text3)', fontSize: 13 }}>Loading…</div>
              ) : sessionHistory.length === 0 ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text3)', fontSize: 13 }}>No saved sessions yet</div>
              ) : sessionHistory.map((s2, i) => {
                const isActive = s2.sessionId === socSessionId;
                return (
                  <div key={i} onClick={() => openSession(s2)}
                    style={{ ...s.sidebarItem, ...(isActive ? s.sidebarItemActive : {}), background: isActive ? 'var(--blue-bg)' : 'transparent' }}>
                    <div style={s.sidebarItemAddr}>{s2.aoAddress || `AO ${i + 1}`}</div>
                    <div style={s.sidebarItemMeta}>{s2.noteCount} note{s2.noteCount !== 1 ? 's' : ''} · {s2.lastUpdated ? new Date(s2.lastUpdated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</div>
                  </div>
                );
              })}
            </div>
            <button onClick={startNewSession} style={s.sidebarNewBtn}>+ New SOC session</button>
          </div>
        </>
      )}

      {/* Main content */}
      <div style={s.main}>
        {/* Header: always pinned. Back, menu, Generate and the QA switch, nothing else. */}
        <div style={s.chatHeader}>
          {onBack && <button onClick={onBack} style={{ ...s.secondaryBtn, padding: '7px 12px' }}>← Project</button>}
          <button style={s.hamburger} onClick={() => setSidebarOpen(true)} aria-label="SOC sessions">☰</button>
          <button
            onClick={handleGenerate}
            disabled={!hasContent || processing}
            style={{ ...s.generateBtn, flex: 1, opacity: (!hasContent || processing) ? 0.5 : 1 }}
          >
            {processing ? (processingStatus || 'Generating…') : dualAIVerifying ? 'Reviewing…' : 'Generate SOC'}
          </button>
          {/* Added 2026-10-13: the "generation incomplete" warning used to be drawn only
              on the review screen, so when generation was blocked (e.g. a note that failed
              to save) nothing at all appeared here and the button looked dead. */}
          {generationIncomplete && !processing && (
            <div style={{ flexBasis: '100%', maxHeight: '30vh', overflowY: 'auto', padding: '10px 12px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 10, fontSize: 12.5, color: '#991b1b', lineHeight: 1.45 }}>
              ⚠ <strong>Could not generate the Schedule of Condition.</strong> {String(generationWarning || 'Generation incomplete — please retry.').replace(/^GENERATION_INCOMPLETE:\s*/, '')}
            </div>
          )}
          {processing && processingStatus && (
            <div style={{ flexBasis: '100%', fontSize: 11, color: '#6b7280', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ display: 'inline-block', width: 10, height: 10, border: '2px solid #9ca3af', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
              {processingStatus}
            </div>
          )}
          <style>{'@keyframes spin { to { transform: rotate(360deg); } } @keyframes soc-dot { 0%, 80%, 100% { opacity: 0.25; transform: scale(0.8); } 40% { opacity: 1; transform: scale(1.15); } }'}</style>
        </div>

        {/* AO selector bar */}
        {aos.length > 1 && (
          <div style={s.aoBar}>
            <span style={s.aoLabel}>AO</span>
            <select style={s.aoSelect} value={selectedAOIndex} onChange={e => setSelectedAOIndex(e.target.value)}>
              {aos.map((ao, i) => (
                <option key={i} value={String(i)}>{ao.address || ao.ao_address || `AO ${i + 1}`}</option>
              ))}
            </select>
          </div>
        )}

        {/* Chat area */}
        <div style={s.chatArea} ref={chatAreaRef}>
          {!hasContent && !isRecording && (
            <div style={s.emptyState}>
              <div style={s.emptyIcon}>🎙</div>
              <div>Tap the mic and start dictating your inspection notes.</div>
              <div style={{ fontSize: 12, color: 'var(--text3)' }}>Each observation is saved as you go.</div>
            </div>
          )}

          {messages.map(msg => (
            <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', alignItems: msg.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: 6 }}>
              {msg.role !== 'user' && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--blue)', margin: '0 0 2px 6px' }}>Nora</span>}
              <div
                style={msg.role === 'user' ? s.userBubble : s.elyBubble}
                onTouchStart={msg.clarificationId ? (e) => { swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; } : undefined}
                onTouchEnd={msg.clarificationId ? (e) => {
                  const st = swipeRef.current; swipeRef.current = null;
                  if (!st) return;
                  const dx = e.changedTouches[0].clientX - st.x; const dy = Math.abs(e.changedTouches[0].clientY - st.y);
                  if (dx > 60 && dy < 40) { setReplyTo({ clarificationId: msg.clarificationId, text: msg.content }); inputRef.current?.focus?.(); }
                } : undefined}
              >
                {msg.replyToText && (
                  <div style={{ fontSize: 12, opacity: 0.8, borderLeft: '3px solid currentColor', paddingLeft: 8, marginBottom: 6, whiteSpace: 'pre-wrap' }}>
                    ↩ {msg.replyToText.length > 140 ? msg.replyToText.slice(0, 140) + '…' : msg.replyToText}
                  </div>
                )}
                {msg.content}
              </div>
              {msg.role !== 'user' && !String(msg.id).endsWith('-err') && <ReplyActions text={msg.content} />}
              {msg.clarificationId && (
                <button type="button" onClick={() => setReplyTo({ clarificationId: msg.clarificationId, text: msg.content })}
                  style={{ border: 'none', background: 'none', color: 'var(--blue)', fontWeight: 700, fontSize: 12, cursor: 'pointer', margin: '2px 0 0 6px', padding: 0 }}>↩ Reply</button>
              )}
              {msg.role === 'user' && msg.status && (
                <span style={{ fontSize: 11, margin: '2px 6px 0 0', color: msg.status === 'failed' ? '#dc2626' : (msg.status === 'saved' || msg.status === 'unprocessed') ? 'var(--green, #16a34a)' : 'var(--text3)' }}>
                  {msg.status === 'saved' ? '✓ Saved'
                    : msg.status === 'failed' ? '⚠ Not saved'
                    : msg.status === 'unprocessed' ? '✓ Saved, not yet processed'
                    : msg.status === 'held' ? 'Waiting for the earlier note'
                    : msg.status === 'processing' ? 'Nora is processing…'
                    : 'Sent'}
                  {msg.status === 'failed' && (
                    <button type="button" onClick={() => retryNote(msg.id)} style={{ marginLeft: 8, border: 'none', background: 'none', color: 'var(--blue)', fontWeight: 700, fontSize: 11, cursor: 'pointer', padding: 0 }}>Retry</button>
                  )}
                </span>
              )}
            </div>
          ))}

          {noraThinking && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', marginBottom: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--blue)', margin: '0 0 2px 6px' }}>Nora</span>
              <div style={{ ...s.elyBubble, display: 'flex', gap: 5, padding: '13px 16px' }} aria-label="Nora is thinking">
                {[0, 1, 2].map(i => (
                  <span key={i} style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--blue)', animation: 'soc-dot 1.2s ease-in-out infinite', animationDelay: (i * 0.2) + 's' }} />
                ))}
              </div>
            </div>
          )}

          {interimText && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <div style={{ ...s.userBubble, opacity: 0.55, fontStyle: 'italic' }}>{interimText}</div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input */}
        <div style={s.inputArea}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '6px 8px' }}>
          <input
            ref={uploadInputRef}
            type="file"
            accept="audio/*,video/*"
            style={{ display: 'none' }}
            onChange={(e) => handleUploadRecording(e.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            disabled={processing || sendingNote || transcribingUpload}
            title="Upload an existing recording to transcribe"
            style={{
              flexShrink: 0, width: 36, height: 36, borderRadius: '50%',
              border: '1px solid var(--border, #ddd)', background: 'var(--bg2, #fff)',
              color: 'var(--text2, #555)', fontSize: 16, cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: 6,
              opacity: transcribingUpload ? 0.6 : 1,
            }}
          >
            {transcribingUpload ? '…' : '📎'}
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
          {replyTo && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 6px', padding: '6px 10px', borderLeft: '3px solid var(--blue)', background: 'var(--bg2, #f1f5f9)', borderRadius: 8, fontSize: 12 }}>
              <div style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <strong style={{ color: 'var(--blue)' }}>Replying to Nora</strong>{' · '}{replyTo.text}
              </div>
              <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" style={{ border: 'none', background: 'none', fontSize: 16, cursor: 'pointer', color: 'var(--text3)' }}>✕</button>
            </div>
          )}
          <ChatInputBar
            value={textInput}
            onChange={setTextInput}
            onSend={() => handleSend()}
            onMicToggle={handleMicToggle}
            isRecording={isRecording}
            disabled={processing}
            liveDictation
            placeholder={transcribingUpload ? (transcribeProgress || 'Transcribing recording…') : 'Dictate or type an observation…'}
            inputRef={inputRef}
          />
          </div>
          </div>
        </div>
      </div>

      {oneDriveOverlay && (
        <SaveToOneDriveOverlay {...oneDriveOverlay} onClose={() => setOneDriveOverlay(null)} onOpenComposer={onOpenComposer} />
      )}
    </div>
    </>
  );
}
