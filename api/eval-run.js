// api/eval-run.js
//
// TEMPORARY, PREVIEW-ONLY test route (30 Dec 2026) for the Nora drafting evaluation. It must be deleted before anything
// is merged to main (see docs/nora-v2/EVAL_HARNESS_REMOVAL.md). It does nothing unless EVAL_TOKEN is set, and it only
// answers requests that carry that token. It never returns email text or project content: results are written to the
// eval_runs table and only counts, sizes and costs come back, so the runner page shows progress and nothing confidential.
//
// What it does for one test case (eval_cases): rebuilds the production prompt for the case's project using ONLY
// information that existed before the reference email was sent (no later email, memory or fact), asks the chosen model
// for a draft, and stores the result with token use and an estimated cost. Nothing is ever sent as an email.
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { assembleV2Prompt, splitDraftFromCommentary } from './lib/v2-prompt-assembly.js';
import { resolveEffectiveVoice, buildGoldStandardBlock } from './lib/v2-voice-resolution.js';
import { withUserKnowledge } from './lib/user-knowledge.js';
import { loadStatutoryReference } from './lib/statutory-reference.js';
import { withCachePrefixes, PROMPT_CACHE_OPTIONS } from './lib/prompt-cache.js';
import { tokenParams } from './lib/model-config.js';
import { buildRepresentationLockText, normaliseRepresentationRole } from './ely-smart.js';
import { EVAL_VARIANTS, buildUserMessage } from './lib/eval-variants.js';

export const config = { maxDuration: 300 };

let client;
const sb = () => (client ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY));

// Estimated USD per million tokens. ASSUMED conservative list rates, not invoice figures: used for the budget guard and
// the report. The real tokens are stored on every row so cost can be recomputed against the actual invoice.
const RATES = {
  sol:    { model: 'gpt-6.2-sol',       provider: 'openai',    inp: 2.5, cached: 0.25, out: 10, effort: 'medium' },
  terra:  { model: 'gpt-5.6-terra',     provider: 'openai',    inp: 2.5, cached: 0.25, out: 10, effort: 'medium' },
  claude: { model: 'claude-sonnet-5-5', provider: 'anthropic', inp: 3,   cached: 0.30, out: 15 },
  luna:   { model: 'gpt-5.6-luna',      provider: 'openai',    inp: 0.5, cached: 0.05, out: 2,  effort: 'low' },
};
const BUDGET_USD = 17.0; // about GBP 13.5 of the GBP 15 authorised; a hard stop

const ok = (a, b) => { try { return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch { return false; } };
const costOf = (r, u) => ((Math.max(0, u.in - u.cached) * r.inp) + (u.cached * r.cached) + (u.out * r.out)) / 1e6;

async function spendSoFar() {
  const { data } = await sb().from('eval_runs').select('cost_usd').not('cost_usd', 'is', null);
  return (data || []).reduce((n, r) => n + Number(r.cost_usd || 0), 0);
}

async function callModel(rate, { system, user, cachePrefixes = [], maxTokens = 8000 }) {
  const t0 = Date.now();
  if (rate.provider === 'anthropic') {
    const parts = [];
    let at = 0;
    for (const p of cachePrefixes) {
      if (p && system.startsWith(p) && p.length > at) { parts.push({ type: 'text', text: system.slice(at, p.length), cache_control: { type: 'ephemeral' } }); at = p.length; }
    }
    parts.push({ type: 'text', text: system.slice(at) || ' ' });
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: rate.model, max_tokens: Math.min(maxTokens, 8000), system: parts, messages: [{ role: 'user', content: user }] }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`anthropic ${res.status}: ${data?.error?.message || ''}`.slice(0, 300));
    const u = data.usage || {};
    return { text: (data.content || []).map(c => c.text || '').join(''), in: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, out: u.output_tokens || 0, reasoning: 0, ms: Date.now() - t0 };
  }
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const post = async (msgs, withCache) => fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: rate.model, ...tokenParams(rate.model, { maxTokens, reasoningEffort: rate.effort }), messages: msgs, ...(withCache ? { prompt_cache_options: PROMPT_CACHE_OPTIONS } : {}) }),
  });
  const cached = withCachePrefixes(messages, cachePrefixes);
  let res = await post(cached, cached !== messages);
  if (!res.ok && cached !== messages) res = await post(messages, false);
  const data = await res.json();
  if (!res.ok) throw new Error(`openai ${res.status}: ${data?.error?.message || ''}`.slice(0, 300));
  const u = data.usage || {};
  return { text: data.choices?.[0]?.message?.content || '', in: u.prompt_tokens || 0, cached: u.prompt_tokens_details?.cached_tokens || 0, out: u.completion_tokens || 0, reasoning: u.completion_tokens_details?.reasoning_tokens || 0, ms: Date.now() - t0 };
}

const header = e => `Date: ${e.date || ''} | Subject: ${e.subject || ''} | Direction: ${e.direction === 'outgoing' ? 'sent by the user' : 'received'}\n`;

// Rebuilds the production prompt for a case from information that existed before the reference email was sent.
async function buildCasePrompt(c) {
  const [ub, dv, ubv2, proj, memory, knowledge, example] = await Promise.all([
    sb().from('ai_instruction_sets').select('system_prompt').eq('name', 'universal_brain_v2').maybeSingle(),
    sb().from('ai_instruction_sets').select('system_prompt').eq('name', 'default_voice_profile_v2').maybeSingle(),
    sb().from('user_brain_v2').select('*').eq('user_id', c.owner_user_id).maybeSingle(),
    sb().from('projects').select('*').eq('id', c.project_id).maybeSingle(),
    sb().from('project_memory').select('created_at, title, summary, content').eq('project_id', c.project_id).lt('created_at', c.sent_at).order('created_at', { ascending: false }).limit(150),
    sb().rpc('get_ely_brain_v2', { p_user_id: c.owner_user_id, p_project_id: null, p_surface: 'inbox_draft', p_mode: 'draft' }),
    sb().from('ai_drafting_examples').select('*').eq('active', true).eq('category', c.band === 'short' ? 'short_factual_reply' : 'complex_analytical').limit(1),
  ]);
  const userBrainV2 = ubv2.data || null;
  const effectiveVoice = resolveEffectiveVoice({ defaultVoiceProfile: dv.data?.system_prompt || null, userBrainV2 });
  const goldStandardBlock = buildGoldStandardBlock({ example: (example.data || [])[0] || null, userBrainV2 });
  const p = proj.data || {};
  const role = normaliseRepresentationRole(p.role) || 'BO_SURVEYOR';
  const representationLock = buildRepresentationLockText({ role, source: 'linked project', selectedAO: null, aos: [] });
  const knowledgeText = knowledge.data?.knowledge_layer?.system_prompt || '';
  const statutory = await loadStatutoryReference(sb(), c.incoming_clean || '', { fullAct: !!knowledgeText });
  const facts = [`Project reference: ${p.ref || ''}`, `Site address: ${p.site_address || ''}`, `Building Owner: ${p.bo_1_name || p.bos_name || ''}`, `Adjoining Owner: ${p.ao_client_name || ''}`].filter(x => !/: $/.test(x)).join('\n');
  const included = [];
  if (facts) included.push({ category: 'projectFacts', source_id: 'project_facts', content: facts });
  for (const m of memory.data || []) included.push({ category: 'projectMemory', source_id: null, date: m.created_at, content: String(m.summary || m.content || m.title || '').slice(0, 600) });
  const thread = Array.isArray(c.thread_clean) ? c.thread_clean : [];
  for (const e of thread) included.push({ category: 'thread', source_id: 'thread', date: e.date, content: header(e) + e.text });
  included.push({ category: 'selectedEmail', source_id: 'email_being_replied_to', date: c.sent_at, content: 'EMAIL BEING REPLIED TO (received):\n' + (c.incoming_clean || '') });
  const { prompt, cachePrefixes } = assembleV2Prompt({
    universalBrain: ub.data?.system_prompt || '', effectiveVoice, goldStandardBlock,
    domainKnowledge: withUserKnowledge([knowledgeText, statutory || ''].filter(Boolean).join('\n\n') || null, userBrainV2),
    workingMemory: { included }, surface: 'inbox_draft', modeHint: 'draft', representationLock, contactsContext: null,
    now: new Date(c.sent_at),
  });
  return { system: prompt, cachePrefixes, userBrainV2 };
}

async function briefFor(c) {
  const r = RATES.luna;
  const sys = 'You turn a professional email that someone already sent into the terse notes they would have typed or dictated to get that email drafted. Write 2 to 6 short first-person fragments in rough shorthand covering the points the email actually makes, in the order of importance to the author. Keep names, figures, dates and technical terms exactly. Do not copy sentences or phrasing from the email, do not write a greeting or sign-off, do not add anything the email does not say. Output only the notes.';
  const out = await callModel(r, { system: sys, user: `EMAIL THE AUTHOR WAS REPLYING TO:\n${(c.incoming_clean || '').slice(0, 3000)}\n\nEMAIL THE AUTHOR SENT:\n${c.reference_clean}`, maxTokens: 1500 });
  await sb().from('eval_cases').update({ brief: out.text.trim() }).eq('id', c.id);
  return out;
}

export default async function handler(req, res) {
  const token = process.env.EVAL_TOKEN;
  const given = String(req.query?.token || req.headers['x-eval-token'] || '');
  if (!token || !ok(token, given)) return res.status(404).json({ error: 'Not found' });
  try {
    const q = req.query || {};
    if (q.action === 'spend') return res.status(200).json({ spend_usd: Number((await spendSoFar()).toFixed(4)), budget_usd: BUDGET_USD });
    if (q.action === 'plan') {
      const { data } = await sb().from('eval_cases').select('id, split, band, brief').order('id');
      const split = q.split || 'dev';
      const cases = (data || []).filter(c => c.split === split);
      const variants = String(q.variants || 'prod').split(',');
      const models = String(q.models || 'sol').split(',');
      const jobs = [];
      for (const c of cases) {
        if (!c.brief) jobs.push({ action: 'brief', case: c.id });
      }
      if (q.variants !== 'none') for (const c of cases) for (const m of models) for (const v of variants) jobs.push({ action: 'draft', case: c.id, model: m, variant: v, batch: q.batch || 'b1' });
      if (q.judge) for (const c of cases) jobs.push({ action: 'judge', case: c.id, batches: q.judge, label: q.label || 'judge1' });
      return res.status(200).json({ jobs: jobs.sort((a, b) => (a.action === 'brief' ? -1 : 0) - (b.action === 'brief' ? -1 : 0)) });
    }
    if ((await spendSoFar()) >= BUDGET_USD) return res.status(402).json({ error: 'budget_reached' });
    const { data: c } = await sb().from('eval_cases').select('*').eq('id', Number(q.case)).maybeSingle();
    if (!c) return res.status(404).json({ error: 'no such case' });
    if (q.action === 'brief') {
      const out = await briefFor(c);
      const cost = costOf(RATES.luna, out);
      await sb().from('eval_runs').insert({ batch: 'brief', case_id: c.id, variant: 'brief', provider: 'openai', model: RATES.luna.model, in_tokens: out.in, out_tokens: out.out, cached_tokens: out.cached, latency_ms: out.ms, cost_usd: cost });
      return res.status(200).json({ ok: true, action: 'brief', case: c.id, cost });
    }
    if (q.action === 'draft') {
      const rate = RATES[q.model];
      const variant = EVAL_VARIANTS[q.variant];
      if (!rate || !variant) return res.status(400).json({ error: 'bad model or variant' });
      if (!c.brief) return res.status(409).json({ error: 'case has no brief yet' });
      const { system, cachePrefixes, userBrainV2 } = await buildCasePrompt(c);
      const user = buildUserMessage(variant, c.brief, { signOff: userBrainV2?.sign_off });
      let row = { batch: q.batch || 'b1', case_id: c.id, variant: q.variant, provider: rate.provider, model: rate.model, effort: rate.effort || null };
      try {
        const out = await callModel(rate, { system, user: user.text, cachePrefixes, maxTokens: 8000 });
        const split = splitDraftFromCommentary(out.text);
        row = { ...row, output: out.text, draft: split.draft, in_tokens: out.in, out_tokens: out.out, cached_tokens: out.cached, reasoning_tokens: out.reasoning, latency_ms: out.ms, cost_usd: costOf(rate, out), meta: { system_chars: system.length, commentary_chars: (split.reply || '').length } };
      } catch (err) { row = { ...row, error: String(err.message || err).slice(0, 400) }; }
      const { error } = await sb().from('eval_runs').insert(row);
      if (error) throw error;
      return res.status(200).json({ ok: !row.error, action: 'draft', case: c.id, model: q.model, variant: q.variant, in: row.in_tokens, out: row.out_tokens, cached: row.cached_tokens, cost: row.cost_usd, error: row.error || null });
    }
    if (q.action === 'judge') {
      const batches = String(q.batches || '').split(',').filter(Boolean);
      const { data: runs } = await sb().from('eval_runs').select('variant, model, batch, draft').eq('case_id', c.id).in('batch', batches).not('draft', 'is', null);
      const cands = (runs || []).map(r => ({ key: `${r.batch}|${r.model}|${r.variant}`, draft: r.draft }));
      if (!cands.length) return res.status(200).json({ ok: true, action: 'judge', case: c.id, cost: 0, skipped: true });
      // Deterministic shuffle so the judge cannot learn which model or variant a letter is.
      let seed = c.id * 7919; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const shuffled = cands.map(x => ({ x, r: rnd() })).sort((a, b) => a.r - b.r).map(o => o.x);
      const letters = shuffled.map((x, i) => ({ letter: String.fromCharCode(65 + i), ...x }));
      const system = 'You are a strict, experienced editor of professional correspondence written by a UK party wall surveyor. You compare candidate drafts of one email. You never reward length: a shorter draft that makes the same points is better. Judge each draft on a 1 to 10 scale for each criterion: fidelity (every point in the notes is present and nothing material is added, invented or committed that the notes did not give; the status of estimates, proposals and agreements is kept), emphasis (the main point leads and supporting points are proportionate), economy (no repetition, no explaining what the reader already knows, no needless caveats), voice (natural, human, direct British English in a practising surveyor\'s voice, no AI phrasing or long dashes), usable (could be sent with no edits). The email actually sent by the author is given as a benchmark for tone and substance only; it is not perfect and need not be matched word for word. Return only JSON: {"scores":{"A":{"fidelity":n,"emphasis":n,"economy":n,"voice":n,"usable":n,"note":"one short sentence"}, ...}}.';
      const user = `EMAIL BEING REPLIED TO:\n${(c.incoming_clean || '').slice(0, 2500)}\n\nTHE AUTHOR'S NOTES:\n${c.brief}\n\nBENCHMARK (what the author actually sent):\n${c.reference_clean}\n\nCANDIDATE DRAFTS:\n${letters.map(l => `--- ${l.letter} ---\n${l.draft}`).join('\n\n')}`;
      const out = await callModel(RATES.claude, { system, user, maxTokens: 4000 });
      let parsed = null; try { parsed = JSON.parse(out.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { /* stored raw below */ }
      const cost = costOf(RATES.claude, out);
      await sb().from('eval_runs').insert({ batch: q.label || 'judge1', case_id: c.id, variant: 'judge', provider: 'anthropic', model: RATES.claude.model, output: out.text, in_tokens: out.in, out_tokens: out.out, latency_ms: out.ms, cost_usd: cost, meta: { map: Object.fromEntries(letters.map(l => [l.letter, l.key])), scores: parsed?.scores || null, batches } });
      return res.status(200).json({ ok: !!parsed, action: 'judge', case: c.id, cost, error: parsed ? null : 'judge output not JSON' });
    }
    return res.status(400).json({ error: 'unknown action' });
  } catch (err) {
    return res.status(500).json({ error: String(err.message || err).slice(0, 300) });
  }
}
