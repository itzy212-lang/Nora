// api/soc-save.js
// Single self-contained endpoint for all SOC save operations.
// No imports from other api/ files.
// POST { action: 'init_session', project_id, ao_id, ao_address } -> { session_id }
// POST { action: 'save_note', session_id, content, project_id } -> { ok }
// GET  ?project_id=xxx -> { sessions: [...] }
// GET  ?session_id=xxx -> { notes: [...] }

import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withUser } from './lib/api-auth.js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function handler(req, res) {

  // ── GET — load session list or notes ────────────────────────────────────
  if (req.method === 'GET') {
    const { project_id, session_id, action } = req.query;

    // Load existing SOC report for a session
    if (action === 'load_report' && session_id) {
      const { data, error } = await supabase
        .from('soc_reports')
        .select('id, preview_html, structured_data')
        .eq('session_id', session_id)
        .order('created_at', { ascending: false })
        .limit(1);
      if (error) return res.status(500).json({ error: error.message });
      if (!data?.length) return res.status(404).json({ error: 'No report found' });
      return res.status(200).json({
        report_id: data[0].id,
        preview_html: data[0].preview_html,
        structured_data: data[0].structured_data,
      });
    }

    // Load notes for a session
    if (session_id) {
      const { data, error } = await supabase
        .from('ai_messages')
        .select('id, role, content, created_at')
        .eq('session_id', session_id)
        .eq('surface', 'soc')
        .order('created_at', { ascending: true });
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ notes: data || [] });
    }

    // Load all SOC sessions for a project
    if (project_id) {
      const { data: sessions, error } = await supabase
        .from('ai_sessions')
        .select('id, title, ao_id, created_at, last_message_at')
        .eq('project_id', project_id)
        .eq('session_type', 'soc')
        .order('last_message_at', { ascending: false, nullsFirst: false });
      if (error) return res.status(500).json({ error: error.message });

      // Get note counts
      const enriched = await Promise.all((sessions || []).map(async s => {
        const { count } = await supabase
          .from('ai_messages')
          .select('id', { count: 'exact', head: true })
          .eq('session_id', s.id)
          .eq('surface', 'soc')
          .eq('role', 'user');
        return {
          sessionId: s.id,
          aoId: s.ao_id,
          aoAddress: s.title || 'Adjoining Owner',
          noteCount: count || 0,
          lastUpdated: s.last_message_at || s.created_at,
        };
      }));
      return res.status(200).json({ sessions: enriched });
    }

    return res.status(400).json({ error: 'Provide project_id or session_id' });
  }

  // ── POST ─────────────────────────────────────────────────────────────────
  if (req.method === 'POST') {
    const { action, project_id, ao_id, ao_address, session_id, content, force_new, user_id } = req.body;

    // Init or find session for this project+AO
    if (action === 'init_session') {
      if (!project_id || !ao_id) return res.status(400).json({ error: 'project_id and ao_id required' });
      // Real, confirmed bug: this previously hardcoded
      // 'the owner's personal Gmail account' unconditionally for every SOC session
      // created here, regardless of who was actually using the app —
      // every user's SOC session was attributed to one account. Now
      // uses the real caller's id (added to the SOC.jsx request
      // body); fails with a clear 400 rather than guessing an owner
      // if it's ever missing.
      if (!user_id) return res.status(400).json({ error: 'user_id required' });

      // Find existing — unless force_new is set, in which case always create fresh
      if (!force_new) {
        const { data: existing } = await supabase
          .from('ai_sessions')
          .select('id')
          .eq('project_id', project_id)
          .eq('session_type', 'soc')
          .eq('ao_id', String(ao_id))
          .order('created_at', { ascending: false })
          .limit(1);

        if (existing?.[0]?.id) {
          return res.status(200).json({ session_id: existing[0].id, created: false });
        }
      }

      // Create new
      const { data: created, error } = await supabase
        .from('ai_sessions')
        .insert({
          user_id: user_id,
          project_id,
          ao_id: String(ao_id),
          session_type: 'soc',
          surface: 'soc',
          title: ao_address || 'Adjoining Owner',
          auto_title: ao_address || 'Adjoining Owner',
        })
        .select('id')
        .single();

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ session_id: created.id, created: true });
    }

    // Save a note
    if (action === 'save_note') {
      if (!session_id || !content) return res.status(400).json({ error: 'session_id and content required' });

      const { error } = await supabase.from('ai_messages').insert({
        session_id,
        role: 'user',
        content,
        project_id: project_id || null,
        surface: 'soc',
        user_id: user_id || null,
      });

      // Update last_message_at on session
      await supabase.from('ai_sessions')
        .update({ last_message_at: new Date().toISOString() })
        .eq('id', session_id);

      if (error) return res.status(500).json({ error: error.message });

      // Fixed 2026-09-19, Phase C: this call was previously fire-and-forget
      // — the note was reported saved before live processing had even
      // started, and the frontend never saw the real outcome. Now awaited,
      // so the caller gets the actual structured response (live_response,
      // processing_status) in the same round trip. This is not the
      // Generation Barrier (Phase D, guards /api/generate-soc itself) —
      // it only makes this one note-save call genuinely synchronous.
      //
      // Fixed 2026-09-19: this used process.env.VERCEL_URL, which
      // resolves to THIS deployment's own per-deployment preview-style
      // URL (e.g. nora-d9wy-<hash>-<team>.vercel.app) — confirmed
      // directly, live, that this project's Vercel Authentication (SSO
      // Protection) blocks that URL even for internal server-to-server
      // calls, redirecting to vercel.com/sso-api instead of reaching
      // the handler. fetch() follows that redirect, the response body
      // is an HTML login page rather than JSON, procRes.json() below
      // throws, and the catch block below silently reported failure —
      // meaning process-soc-note was never actually invoked, ever, in
      // production. Confirmed the custom production domain is NOT
      // behind that protection (plain 200, correct JSON, no redirect),
      // so internal calls now target it directly instead.
      const baseUrl = process.env.VERCEL
        ? 'https://nora-d9wy.vercel.app'
        : 'http://localhost:3000';
      let processingResult = { ok: false, processing_status: 'failed', live_response: { required: false, type: null, text: null } };
      try {
        const procRes = await fetch(baseUrl + '/api/process-soc-note', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(req.headers?.authorization ? { Authorization: req.headers.authorization } : {}) },
          body: JSON.stringify({
            session_id,
            project_id: project_id || null,
            ao_id: req.body.ao_id || null,
            content,
            reply_to: req.body.reply_to || null,
            openai_key: process.env.OPENAI_API_KEY,
          }),
        });
        processingResult = await procRes.json();
      } catch (e) {
        console.warn('[soc-save] process-soc-note call failed:', e.message);
        processingResult.error = e.message;
      }

      return res.status(200).json({ ok: true, processing: processingResult });
    }

    // Save manually edited preview state
    if (action === 'save_edited_preview') {
      const { report_id, edited_sections, session_id: editSessionId } = req.body;
      if (!report_id || !edited_sections) {
        return res.status(400).json({ error: 'report_id and edited_sections required' });
      }

      const { error } = await supabase
        .from('soc_reports')
        .update({
          edit_state: { sections: edited_sections, saved_at: new Date().toISOString() },
          edit_state_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', report_id);

      if (error) return res.status(500).json({ error: error.message });

      // Also update soc_drafts content_json
      if (editSessionId) {
        await supabase
          .from('soc_drafts')
          .update({ content_json: { sections: edited_sections, saved_at: new Date().toISOString() } })
          .eq('session_id', editSessionId)
          .order('created_at', { ascending: false });
      }

      return res.status(200).json({ ok: true, saved_at: new Date().toISOString() });
    }

    // Load saved edited preview state
    if (action === 'load_edited_preview') {
      const { report_id } = req.body;
      if (!report_id) return res.status(400).json({ error: 'report_id required' });

      const { data, error } = await supabase
        .from('soc_reports')
        .select('edit_state, edit_state_at, structured_data, preview_html')
        .eq('id', report_id)
        .single();

      if (error) return res.status(500).json({ error: error.message });

      // Return edit_state if it exists, otherwise structured_data
      return res.status(200).json({
        edit_state: data?.edit_state || null,
        edit_state_at: data?.edit_state_at || null,
        structured_data: data?.structured_data || null,
        preview_html: data?.preview_html || null,
      });
    }

    // Mark claims as excluded when a row is deleted from the editable preview
    if (action === 'mark_claims_excluded') {
      const { session_id: claimSession, claim_ids, row_ref } = req.body;
      if (!claim_ids?.length) return res.status(400).json({ error: 'claim_ids required' });

      const supabase2 = supabase; // same client
      const { error } = await supabase2
        .from('soc_claims')
        .update({ status: 'excluded', destination_type: 'excluded', destination_id: row_ref || 'deleted' })
        .in('claim_id', claim_ids)
        .eq('session_id', claimSession || '');

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ ok: true, excluded: claim_ids.length });
    }

    return res.status(400).json({ error: 'Unknown action' });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

import { withAiGate } from './lib/ai-gate.js'; // plan check (api/lib/entitlements.js); record-only until ENTITLEMENTS_ENFORCE=1
// Signed-in subscribers only, acting on their own project / session / report (ids from the browser are verified, not trusted).
const guarded = withUser(handler, {
  allowInternal: true,
  project: req => req.query?.project_id || req.body?.project_id || undefined,
  newSession: req => req.query?.session_id || req.body?.session_id || req.body?.claim_session || undefined,
  report: req => req.body?.report_id || undefined,
});
export default withAiGate('soc_ai', guarded);
