// api/dictation.js
//
// Live dictation, server side.
//   POST /api/dictation                         -> { token, host, sessionId, terms }   starts a dictation
//   POST /api/dictation?action=finish           { sessionId, seconds }                 the microphone has stopped
//
// Checks who is asking and their plan (the existing 'voice' feature), applies the optional caps (all off unless set, see
// lib/dictation.js), mints a one-minute pass for the speech service and returns the word list. The AssemblyAI key stays here.
// Nothing said is ever sent to or stored by Nora's server: only the length of each dictation is recorded (best-effort), and a
// failure to record never stops dictation. The reply says why in one word, so the app can fall back to the recording method.
import './lib/log-guard.js';
import { createClient } from '@supabase/supabase-js';
import { withAiGate } from './lib/ai-gate.js';
import { authenticate } from './lib/api-auth.js';
import { anyCap, decide, dictationTerms, limitsFromEnv, mintPass, startOfMonthUtc } from './lib/dictation.js';

export const config = { maxDuration: 30 };

let client;
const sb = () => (client ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (res, status, error) => { res.setHeader('Cache-Control', 'no-store'); return res.status(status).json({ error }); };

async function usageFor(userId) {
  // Only read when a cap is set. If the table is missing the cap cannot be applied, so it fails open (nobody is blocked).
  try {
    const since = startOfMonthUtc();
    const minuteAgo = new Date(Date.now() - 60000).toISOString();
    const [mine, all, recent] = await Promise.all([
      sb().from('dictation_sessions').select('seconds').eq('user_id', userId).gte('started_at', since).limit(5000),
      sb().from('dictation_sessions').select('seconds').gte('started_at', since).limit(50000),
      sb().from('dictation_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('started_at', minuteAgo),
    ]);
    if (mine.error || all.error || recent.error) return { userMonthSeconds: 0, globalMonthSeconds: 0, lastMinute: 0 };
    const sum = (rows) => (rows || []).reduce((n, r) => n + (Number(r.seconds) || 0), 0);
    return { userMonthSeconds: sum(mine.data), globalMonthSeconds: sum(all.data), lastMinute: recent.count || 0 };
  } catch { return { userMonthSeconds: 0, globalMonthSeconds: 0, lastMinute: 0 }; }
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return fail(res, 405, 'method');

  const auth = await authenticate(req);
  const userId = auth?.userId || null;
  if (!userId) return fail(res, 401, 'signin');

  if (String(req.query?.action || '') === 'finish') {
    const sessionId = String(req.body?.sessionId || '');
    const seconds = Math.round(Number(req.body?.seconds));
    if (!UUID.test(sessionId) || !Number.isFinite(seconds) || seconds < 0) return fail(res, 400, 'bad_request');
    try {
      // Only the owner's own, not-yet-finished session; the length can be set once.
      await sb().from('dictation_sessions').update({ seconds: Math.min(1800, seconds) }).eq('id', sessionId).eq('user_id', userId).is('seconds', null);
    } catch { /* recording only */ }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true });
  }

  const key = process.env.ASSEMBLYAI_API_KEY;
  const limits = limitsFromEnv();
  if (!key || limits.disabled) return fail(res, 503, 'unavailable');

  if (anyCap(limits)) {
    const verdict = decide(await usageFor(userId), limits);
    if (!verdict.ok) return fail(res, verdict.reason === 'disabled' ? 503 : 429, verdict.reason === 'disabled' ? 'unavailable' : verdict.reason === 'rate' ? 'rate' : 'limit');
  }

  const pass = await mintPass({ key, zone: limits.zone });
  if (!pass.ok) {
    console.error(`[dictation] pass refused: status ${pass.status} (zone ${limits.zone})`); // a status only: never the key or any words
    return fail(res, 502, 'failed');
  }

  let sessionId = null;
  try {
    const { data } = await sb().from('dictation_sessions').insert({ user_id: userId, zone: limits.zone }).select('id').single();
    sessionId = data?.id || null;
  } catch { /* recording only: dictation still works */ }

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ token: pass.token, host: pass.host, sessionId, terms: dictationTerms() });
}

export default withAiGate('voice', handler);
