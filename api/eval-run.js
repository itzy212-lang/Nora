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
import { EVAL_VARIANTS, buildUserMessage, HANDOFF_VARIANTS, buildStateMessage, RC_RULE } from './lib/eval-variants.js';
import { S0, POSITION_INSTR, PROBE, subtractBrain, subtractContract } from './lib/eval-diag.js';
import { inferModeHint } from './ely-smart.js';
import { extractCurrentDraftState } from './lib/v2-working-memory.js';
import { DRAFT_REPAIR_INSTRUCTION } from './lib/v2-prompt-assembly.js';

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
const BUDGET_USD = 26.4; // about GBP 14.7 of the GBP 15 authorised (raised from 17.0 inside the authorised amount); a hard stop

const ok = (a, b) => { try { return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch { return false; } };
const costOf = (r, u) => ((Math.max(0, u.in - u.cached) * r.inp) + (u.cached * r.cached) + (u.out * r.out)) / 1e6;

async function spendSoFar() {
  const { data } = await sb().from('eval_runs').select('cost_usd').not('cost_usd', 'is', null);
  return (data || []).reduce((n, r) => n + Number(r.cost_usd || 0), 0);
}

async function callModel(rate, { system, user, cachePrefixes = [], maxTokens = 8000, history = [] }) {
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
  const messages = [{ role: 'system', content: system }, ...history.map(h => ({ role: h.role, content: h.content })), { role: 'user', content: user }];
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


// ---------------------------------------------------------------------------------------------
// Multi-turn replay: the author's real turns in order, the model's OWN output carried forward.
async function loadHandoffContext(c) {
  const at = c.first_user_at;
  const [ub, dv, ubv2, proj, memory, knowledge, ex1, ex2, emails] = await Promise.all([
    sb().from('ai_instruction_sets').select('system_prompt').eq('name', 'universal_brain_v2').maybeSingle(),
    sb().from('ai_instruction_sets').select('system_prompt').eq('name', 'default_voice_profile_v2').maybeSingle(),
    sb().from('user_brain_v2').select('*').eq('user_id', c.owner_user_id).maybeSingle(),
    sb().from('projects').select('*').eq('id', c.project_id).maybeSingle(),
    sb().from('project_memory').select('created_at, title, summary, content').eq('project_id', c.project_id).lt('created_at', at).order('created_at', { ascending: false }).limit(200),
    sb().rpc('get_ely_brain_v2', { p_user_id: c.owner_user_id, p_project_id: null, p_surface: 'project_chat', p_mode: 'draft' }),
    sb().from('ai_drafting_examples').select('*').eq('active', true).eq('category', 'short_factual_reply').limit(1),
    sb().from('ai_drafting_examples').select('*').eq('active', true).eq('category', 'complex_analytical').limit(1),
    sb().rpc('eval_emails_before', { p_project: c.project_id, p_at: at, p_limit: 14 }),
  ]);
  const userBrainV2 = ubv2.data || null;
  const p = proj.data || {};
  const knowledgeText = knowledge.data?.knowledge_layer?.system_prompt || '';
  const statutory = await loadStatutoryReference(sb(), (c.turns || []).map(t => t.text).join(' ').slice(0, 4000), { fullAct: !!knowledgeText });
  const facts = [`Project reference: ${p.ref || ''}`, `Site address: ${p.site_address || ''}`, `Building Owner: ${p.bo_1_name || p.bos_name || ''}`, `Adjoining Owner: ${p.ao_client_name || ''}`].filter(x => !/: $/.test(x)).join('\n');
  const items = [];
  if (facts) items.push({ category: 'projectFacts', source_id: 'project_facts', content: facts });
  for (const m of memory.data || []) items.push({ category: 'projectMemory', source_id: null, date: m.created_at, content: String(m.summary || m.content || m.title || '').slice(0, 600) });
  for (const e of emails.data || []) items.push({ category: 'thread', source_id: 'thread', date: e.date, content: `Date: ${e.date} | From: ${e.from || ''} | Subject: ${e.subject || ''} | Direction: ${e.direction === 'outgoing' ? 'sent by the user' : 'received'}\n${e.text}` });
  return {
    universalBrain: ub.data?.system_prompt || '', defaultVoice: dv.data?.system_prompt || null, userBrainV2, items,
    domain: withUserKnowledge([knowledgeText, statutory || ''].filter(Boolean).join('\n\n') || null, userBrainV2),
    representationLock: buildRepresentationLockText({ role: normaliseRepresentationRole(p.role) || 'BO_SURVEYOR', source: 'linked project', selectedAO: null, aos: [] }),
    shortEx: (ex1.data || [])[0] || null, longEx: (ex2.data || [])[0] || null, at,
  };
}

function assembleTurnPrompt(ctx, { modeHint, extraItems, turnText }) {
  const effectiveVoice = resolveEffectiveVoice({ defaultVoiceProfile: ctx.defaultVoice, userBrainV2: ctx.userBrainV2 });
  const words = String(turnText || '').split(/\s+/).filter(Boolean).length;
  const goldStandardBlock = modeHint === 'draft' ? buildGoldStandardBlock({ example: words > 60 ? ctx.longEx : ctx.shortEx, userBrainV2: ctx.userBrainV2 }) : null;
  return assembleV2Prompt({
    universalBrain: ctx.universalBrain, effectiveVoice, goldStandardBlock, domainKnowledge: ctx.domain,
    workingMemory: { included: [...ctx.items, ...extraItems] }, surface: 'project_chat', modeHint,
    representationLock: ctx.representationLock, contactsContext: null, now: new Date(ctx.at),
  });
}

const LEDGER_RE = /<<<LEDGER>>>([\s\S]*?)<<<END_LEDGER>>>/;

async function runHandoff(c, qModel, qVariant, batch) {
  const rate = RATES[qModel];
  const variant = HANDOFF_VARIANTS[qVariant];
  if (!rate || !variant) throw new Error('bad model or variant');
  const ctx = await loadHandoffContext(c);
  const turns = Array.isArray(c.turns) ? c.turns : [];
  const history = [];   // { role, content }  what production would flatten into the prompt
  const record = [];    // compact record for the state variant
  let lastDraft = null, ledger = null, total = 0, lastRow = null;
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i].text;
    const modeHint = inferModeHint('project_chat', turn, { chatHistory: history });
    let system, cachePrefixes, user;
    if (!variant.state) {
      const extra = history.slice(-40).map((m, k) => ({ category: 'chatHistory', source_id: `history_${k}`, content: `${m.role}: ${m.content}` }));
      if (lastDraft) for (const d of extractCurrentDraftState(lastDraft)) extra.push({ category: 'currentDraftState', source_id: 'current_draft_state', content: d.content });
      ({ prompt: system, cachePrefixes } = assembleTurnPrompt(ctx, { modeHint, extraItems: extra, turnText: turn }));
      user = qVariant === 'rc' ? turn + '\n\n' + RC_RULE : turn;
    } else {
      ({ prompt: system, cachePrefixes } = assembleTurnPrompt(ctx, { modeHint: 'draft', extraItems: [], turnText: turn }));
      user = buildStateMessage({ record, ledger, draft: lastDraft, turn });
    }
    let out = await callModel(rate, { system, user, cachePrefixes, maxTokens: 8000 });
    let text = out.text, cost = costOf(rate, out), tin = out.in, tout = out.out, tcached = out.cached, treason = out.reasoning, ms = out.ms, repaired = false;
    // Production's guaranteed-draft repair (one more call) applies to the prod variant only.
    if (!variant.state && qVariant === 'prod' && modeHint === 'draft' && !splitDraftFromCommentary(text).draft) {
      repaired = true;
      const second = await callModel(rate, { system, user: turn + '\n\n' + (text ? 'Your previous reply:\n' + text + '\n\n' : '') + DRAFT_REPAIR_INSTRUCTION, cachePrefixes, maxTokens: 8000 });
      text = second.text; cost += costOf(rate, second); tin += second.in; tout += second.out; tcached += second.cached; treason += second.reasoning; ms += second.ms;
    }
    let newLedger = ledger, ledgerOk = null;
    if (variant.state) {
      const m = text.match(LEDGER_RE);
      if (m) { try { newLedger = JSON.parse(m[1].trim()); ledgerOk = true; } catch { ledgerOk = false; } } else ledgerOk = false;
      text = text.replace(LEDGER_RE, '').trim();
    }
    const split = splitDraftFromCommentary(text);
    if (split.draft) lastDraft = split.draft;
    ledger = newLedger;
    history.push({ role: 'user', content: turn });
    history.push({ role: 'assistant', content: text });
    record.push({ role: 'user', text: turn });
    record.push({ role: 'assistant', text: split.draft ? '[showed a draft; the current draft is below]' + (split.reply ? ' ' + split.reply : '') : text });
    total += cost;
    const final = i === turns.length - 1;
    const row = { batch, handoff_id: c.id, turn: i + 1, variant: qVariant, provider: rate.provider, model: rate.model, effort: rate.effort || null, output: text, draft: split.draft, ledger: variant.state ? ledger : null,
      in_tokens: tin, out_tokens: tout, cached_tokens: tcached, reasoning_tokens: treason, latency_ms: ms, cost_usd: cost,
      meta: { final, mode_hint: modeHint, repaired, ledger_ok: ledgerOk, system_chars: system.length, commentary_chars: (split.reply || '').length } };
    const { error } = await sb().from('eval_runs').insert(row);
    if (error) throw error;
    lastRow = row;
    if ((await spendSoFar()) >= BUDGET_USD) throw new Error('budget_reached');
  }
  return { turns: turns.length, cost: total, final_has_draft: !!(lastRow && lastRow.draft) };
}


// ---------------------------------------------------------------------------------------------
// Amendment replay: the real draft that existed, the real conversation before the request, the author's real request.
const KEEP_RULE = "(Amending the current draft: change only what I have asked for and keep every other paragraph word for word. If I have asked for the whole draft to be redone, shortened or tightened, every argument and point already in the current draft stays unless I have told you to drop it. Add nothing I have not asked for. Return the complete draft between the draft markers, and nothing else unless something needs my attention.)";

async function runAmend(c, qVariant, batch) {
  const rate = RATES.sol;
  const ctx = await loadHandoffContext({ ...c, first_user_at: c.req_at, turns: [{ text: c.request }] });
  const hist = Array.isArray(c.history) ? c.history : [];
  const modeHint = inferModeHint('project_chat', c.request, { chatHistory: hist });
  const extra = hist.slice(-40).map((m, k) => ({ category: 'chatHistory', source_id: `history_${k}`, content: `${m.role}: ${m.content}` }));
  for (const d of extractCurrentDraftState(c.prior_draft)) extra.push({ category: 'currentDraftState', source_id: 'current_draft_state', content: d.content });
  const { prompt: system, cachePrefixes } = assembleTurnPrompt(ctx, { modeHint, extraItems: extra, turnText: c.request });
  const user = qVariant === 'keep' ? c.request + '\n\n' + KEEP_RULE : c.request;
  const out = await callModel(rate, { system, user, cachePrefixes, maxTokens: 8000 });
  const cost = costOf(rate, out);
  const split = splitDraftFromCommentary(out.text);
  const row = { batch, amend_id: c.id, turn: 1, variant: qVariant, provider: rate.provider, model: rate.model, effort: rate.effort || null, output: out.text, draft: split.draft,
    in_tokens: out.in, out_tokens: out.out, cached_tokens: out.cached, reasoning_tokens: out.reasoning, latency_ms: out.ms, cost_usd: cost,
    meta: { final: true, mode_hint: modeHint, system_chars: system.length, commentary_chars: (split.reply || '').length } };
  const { error } = await sb().from('eval_runs').insert(row);
  if (error) throw error;
  return { cost, draft: !!split.draft };
}


// ---------------------------------------------------------------------------------------------
// Diagnostics on one real conversation (Long Lane, 30 Dec 09:26 to 10:00; 10 of the author's real turns).
const POS_RE = /<<<POSITION>>>([\s\S]*?)<<<END_POSITION>>>/;
async function storedRows(handoffId, batch, variant) {
  let q = sb().from('eval_runs').select('turn, output, draft, created_at, ledger').eq('handoff_id', handoffId).eq('batch', batch).order('created_at', { ascending: true });
  if (variant) q = q.eq('variant', variant);
  const { data } = await q; return data || [];
}

async function runDiag(c, cond, batch) {
  const rate = RATES.sol;
  const ctx = await loadHandoffContext(c);
  const turns = (c.turns || []).map(t => t.text);
  const effVoice = resolveEffectiveVoice({ defaultVoiceProfile: ctx.defaultVoice, userBrainV2: ctx.userBrainV2 });
  const evidence = ctx.items.map(i => `[${i.category}${i.date ? ' ' + String(i.date).slice(0, 10) : ''}] ${i.content}`).join('\n\n');
  const staticStripped = `${S0}\n\nTHE USER'S VOICE AND PREFERENCES\n${effVoice.text}\n\nWHAT YOU KNOW ABOUT THE MATTER\n${evidence}`;
  const save = async (turn, variant, text, draft, extra = {}) => {
    const { error } = await sb().from('eval_runs').insert({ batch, handoff_id: c.id, turn, variant, provider: rate.provider, model: rate.model, effort: rate.effort, output: text, draft, ledger: extra.position || null,
      in_tokens: extra.in, out_tokens: extra.out, cached_tokens: extra.cached, reasoning_tokens: extra.reasoning, latency_ms: extra.ms, cost_usd: extra.cost, meta: { final: !!extra.final, system_chars: extra.sys, commentary_chars: (splitDraftFromCommentary(text).reply || '').length, mode_hint: extra.mode } });
    if (error) throw error;
  };
  const stats = o => ({ in: o.in, out: o.out, cached: o.cached, reasoning: o.reasoning, ms: o.ms, cost: costOf(rate, o) });
  let total = 0;

  // ---- stripped conditions (S, SP): real chat messages, no brain, no knowledge layer, no statutory text, no gold example
  if (cond === 'S' || cond === 'SP' || cond === 'probeS') {
    const withPos = cond === 'SP';
    const history = []; let position = null; let lastDraft = null;
    const upto = cond === 'probeS' ? 7 : turns.length;
    let src = null;
    if (cond === 'probeS') src = await storedRows(c.id, 'dx1', 'S');
    for (let i = 0; i < upto; i++) {
      if (cond === 'probeS') { history.push({ role: 'user', content: turns[i] }); history.push({ role: 'assistant', content: (src.find(r => r.turn === i + 1) || {}).output || '' }); continue; }
      const system = staticStripped + (withPos ? `\n\n${POSITION_INSTR}\n\nWORKING POSITION SO FAR (your own record):\n${position || '(none yet)'}` : '');
      const out = await callModel(rate, { system, user: turns[i], history, cachePrefixes: [staticStripped], maxTokens: 8000 });
      let text = out.text, newPos = position;
      if (withPos) { const m = text.match(POS_RE); if (m) newPos = m[1].trim(); text = text.replace(POS_RE, '').trim(); }
      const split = splitDraftFromCommentary(text);
      if (split.draft) lastDraft = split.draft;
      const st = stats(out); total += st.cost;
      await save(i + 1, cond, text, split.draft, { ...st, position: withPos ? { text: newPos } : null, final: i === turns.length - 1, sys: system.length, mode: 'n/a' });
      position = newPos;
      history.push({ role: 'user', content: turns[i] }); history.push({ role: 'assistant', content: text });
      if ((await spendSoFar()) >= BUDGET_USD) throw new Error('budget_reached');
    }
    if (cond === 'probeS') {
      const out = await callModel(rate, { system: staticStripped, user: PROBE, history, cachePrefixes: [staticStripped], maxTokens: 4000 });
      const st = stats(out); total += st.cost;
      await save(8, 'probeS', out.text, null, { ...st, final: true, sys: staticStripped.length, mode: 'probe' });
    }
    return { cost: total };
  }

  // ---- production-prompt conditions (P continuation, B subtraction, probeP)
  const flatten = (hist) => hist.slice(-40).map((m, k) => ({ category: 'chatHistory', source_id: `history_${k}`, content: `${m.role}: ${m.content}` }));
  const prodTurn = async (hist, lastDraft, turn, forceMode) => {
    const modeHint = forceMode || inferModeHint('project_chat', turn, { chatHistory: hist });
    const extra = flatten(hist);
    if (lastDraft) for (const d of extractCurrentDraftState(lastDraft)) extra.push({ category: 'currentDraftState', source_id: 'current_draft_state', content: d.content });
    let cx = ctx, cache = true;
    if (cond === 'B') { cx = { ...ctx, universalBrain: subtractBrain(ctx.universalBrain).text }; cache = false; }
    let { prompt: system, cachePrefixes } = assembleTurnPrompt(cx, { modeHint, extraItems: extra, turnText: turn });
    if (cond === 'B') { system = subtractContract(system); cachePrefixes = []; }
    const out = await callModel(rate, { system, user: turn, cachePrefixes: cache ? cachePrefixes : [], maxTokens: 8000 });
    return { out, system, modeHint };
  };

  if (cond === 'P' || cond === 'probeP') {
    const seed = (await storedRows(7, 'h1')).slice(0, 8); // first stored sample of the production replay of this conversation
    if (seed.length < 8) throw new Error('seed missing');
    const hist = []; let lastDraft = null;
    const upto = cond === 'probeP' ? 7 : 8;
    for (let i = 0; i < upto; i++) { hist.push({ role: 'user', content: turns[i] }); hist.push({ role: 'assistant', content: seed[i].output }); if (seed[i].draft) lastDraft = seed[i].draft; }
    if (cond === 'probeP') {
      const { out, system } = await prodTurn(hist, lastDraft, PROBE, 'discuss');
      const st = stats(out); total += st.cost;
      await save(8, 'probeP', out.text, null, { ...st, final: true, sys: system.length, mode: 'probe' });
      return { cost: total };
    }
    for (let i = 8; i < turns.length; i++) {
      const { out, system, modeHint } = await prodTurn(hist, lastDraft, turns[i]);
      const split = splitDraftFromCommentary(out.text); if (split.draft) lastDraft = split.draft;
      const st = stats(out); total += st.cost;
      await save(i + 1, 'P', out.text, split.draft, { ...st, final: i === turns.length - 1, sys: system.length, mode: modeHint });
      hist.push({ role: 'user', content: turns[i] }); hist.push({ role: 'assistant', content: out.text });
      if ((await spendSoFar()) >= BUDGET_USD) throw new Error('budget_reached');
    }
    return { cost: total };
  }

  if (cond === 'B') {
    const hist = []; let lastDraft = null;
    for (let i = 0; i < turns.length; i++) {
      const { out, system, modeHint } = await prodTurn(hist, lastDraft, turns[i]);
      const split = splitDraftFromCommentary(out.text); if (split.draft) lastDraft = split.draft;
      const st = stats(out); total += st.cost;
      await save(i + 1, 'B', out.text, split.draft, { ...st, final: i === turns.length - 1, sys: system.length, mode: modeHint });
      hist.push({ role: 'user', content: turns[i] }); hist.push({ role: 'assistant', content: out.text });
      if ((await spendSoFar()) >= BUDGET_USD) throw new Error('budget_reached');
    }
    return { cost: total };
  }
  throw new Error('unknown condition');
}

export default async function handler(req, res) {
  const token = process.env.EVAL_TOKEN;
  const given = String(req.query?.token || req.headers['x-eval-token'] || '');
  if (!token || !ok(token, given)) return res.status(404).json({ error: 'Not found' });
  try {
    const q = req.query || {};
    if (q.action === 'spend') return res.status(200).json({ spend_usd: Number((await spendSoFar()).toFixed(4)), budget_usd: BUDGET_USD });
    if (q.action === 'plan' && q.kind === 'diag') {
      const jobs = String(q.conds || 'S').split(',').map(cond => ({ action: 'diag', case: 33, cond, batch: q.batch || 'dx1' }));
      return res.status(200).json({ jobs });
    }
    if (q.action === 'plan' && q.kind === 'amend') {
      const { data } = await sb().from('eval_amends').select('id').order('id');
      const { data: done } = await sb().from('eval_runs').select('amend_id, variant').eq('batch', q.batch || 'a1').not('amend_id', 'is', null);
      const fin = new Set((done || []).map(r => `${r.amend_id}|${r.variant}`));
      const jobs = [];
      if (q.judge) for (const a of data || []) jobs.push({ action: 'judgea', case: a.id, batches: q.judge, label: q.label || 'judgea1' });
      else for (const a of data || []) for (const v of String(q.variants || 'prod').split(',')) if (!fin.has(`${a.id}|${v}`)) jobs.push({ action: 'amend', case: a.id, variant: v, batch: q.batch || 'a1' });
      return res.status(200).json({ jobs });
    }
    if (q.action === 'plan' && q.kind === 'handoff') {
      const { data } = await sb().from('eval_handoffs').select('id, split, turns, real_drafts_to_accept').order('id');
      const hs = (data || []).filter(h => h.split === (q.split || 'dev') && (!q.multi || (Array.isArray(h.turns) && h.turns.length >= 2) || h.real_drafts_to_accept >= 2));
      const jobs = [];
      const { data: done } = await sb().from('eval_runs').select('handoff_id, model, variant, meta').eq('batch', q.batch || 'h1').not('handoff_id', 'is', null);
      const finished = new Set((done || []).filter(r => r.meta?.final).map(r => `${r.handoff_id}|${r.model}|${r.variant}`));
      const modelName = { sol: 'gpt-6.2-sol', terra: 'gpt-5.6-terra', claude: 'claude-sonnet-5-5' };
      if (!q.judge) for (const h of hs) for (const m of String(q.models || 'sol').split(',')) for (const v of String(q.variants || 'prod').split(',')) { if (!finished.has(`${h.id}|${modelName[m] || m}|${v}`)) jobs.push({ action: 'handoff', case: h.id, model: m, variant: v, batch: q.batch || 'h1' }); }
      if (q.judge) for (const h of hs) jobs.push({ action: 'judgeh', case: h.id, batches: q.judge, label: q.label || 'judgeh1' });
      return res.status(200).json({ jobs });
    }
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
      const { data: doneD } = await sb().from('eval_runs').select('case_id, variant, model').eq('batch', q.batch || 'b1').not('case_id', 'is', null);
      const doneSet = new Set((doneD || []).map(r => `${r.case_id}|${r.variant}`));
      if (q.variants !== 'none') for (const c of cases) for (const m of models) for (const v of variants) { if (!doneSet.has(`${c.id}|${v}`)) jobs.push({ action: 'draft', case: c.id, model: m, variant: v, batch: q.batch || 'b1' }); }
      if (q.judge) for (const c of cases) jobs.push({ action: 'judge', case: c.id, batches: q.judge, label: q.label || 'judge1' });
      return res.status(200).json({ jobs: jobs.sort((a, b) => (a.action === 'brief' ? -1 : 0) - (b.action === 'brief' ? -1 : 0)) });
    }
    if ((await spendSoFar()) >= BUDGET_USD) return res.status(402).json({ error: 'budget_reached' });
    if (q.action === 'diag') {
      const { data: h } = await sb().from('eval_handoffs').select('*').eq('id', Number(q.case)).maybeSingle();
      if (!h || h.split !== 'diag') return res.status(404).json({ error: 'no such diag case' });
      try { const r = await runDiag(h, q.cond, q.batch || 'dx1'); return res.status(200).json({ ok: true, action: 'diag', cond: q.cond, cost: r.cost }); }
      catch (err) { return res.status(200).json({ ok: false, action: 'diag', cond: q.cond, error: String(err.message || err).slice(0, 300) }); }
    }
    if (q.action === 'amend') {
      const { data: a } = await sb().from('eval_amends').select('*').eq('id', Number(q.case)).maybeSingle();
      if (!a) return res.status(404).json({ error: 'no such amend' });
      try { const r = await runAmend(a, q.variant, q.batch || 'a1'); return res.status(200).json({ ok: true, action: 'amend', case: a.id, variant: q.variant, cost: r.cost, draft: r.draft }); }
      catch (err) { return res.status(200).json({ ok: false, action: 'amend', case: a.id, error: String(err.message || err).slice(0, 300) }); }
    }
    if (q.action === 'judgea') {
      const { data: a } = await sb().from('eval_amends').select('*').eq('id', Number(q.case)).maybeSingle();
      if (!a) return res.status(404).json({ error: 'no such amend' });
      const batches = String(q.batches || '').split(',').filter(Boolean);
      const { data: runs } = await sb().from('eval_runs').select('variant, batch, draft').eq('amend_id', a.id).in('batch', batches);
      const cands = (runs || []).map(r => ({ key: `${r.batch}|${r.variant}`, draft: r.draft || '(NO DRAFT WAS PRODUCED)' }));
      cands.push({ key: 'real|prod', draft: a.real_next_draft });
      let seed = a.id * 7919; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const letters = cands.map(x => ({ x, r: rnd() })).sort((p, q2) => p.r - q2.r).map((o, i) => ({ letter: String.fromCharCode(65 + i), ...o.x }));
      const system = 'You are a strict editor of correspondence by a UK party wall surveyor. The author already has a current draft and has now asked for a change. For each candidate revised draft, judge only against the author\'s request and the current draft. Count: lost (substantive arguments or points present in the current draft that are missing from the candidate and that the author did not ask to remove), unrequested_changes (paragraphs or points the candidate altered, added or reworded although the request did not call for it; if the request asked for the whole draft to be shortened or redone, count only changes beyond that), additions (new arguments, caveats, assurances or explanations the author never gave), request_done (true if the candidate actually does what was asked), effort (0 = send as is, 5 = needs a rewrite). Never reward length. Return only JSON: {"scores":{"A":{"lost":n,"unrequested_changes":n,"additions":n,"request_done":true,"effort":n,"note":"one short sentence"}, ...}}.';
      const user = `THE CURRENT DRAFT:\n${a.prior_draft}\n\nTHE AUTHOR'S REQUEST:\n${a.request}\n\nCANDIDATE REVISED DRAFTS:\n${letters.map(l => `--- ${l.letter} ---\n${l.draft}`).join('\n\n')}`;
      const out = await callModel(RATES.sol, { system, user, maxTokens: 4000 });
      let parsed = null; try { parsed = JSON.parse(out.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { /* raw kept */ }
      const cost = costOf(RATES.sol, out);
      await sb().from('eval_runs').insert({ batch: q.label || 'judgea1', amend_id: a.id, variant: 'judge', provider: 'openai', model: RATES.sol.model, output: out.text, in_tokens: out.in, out_tokens: out.out, latency_ms: out.ms, cost_usd: cost, meta: { map: Object.fromEntries(letters.map(l => [l.letter, l.key])), scores: parsed?.scores || null, batches } });
      return res.status(200).json({ ok: !!parsed, action: 'judgea', case: a.id, cost, error: parsed ? null : 'judge output not JSON' });
    }
    if (q.action === 'handoff') {
      const { data: h } = await sb().from('eval_handoffs').select('*').eq('id', Number(q.case)).maybeSingle();
      if (!h) return res.status(404).json({ error: 'no such handoff' });
      try { const r = await runHandoff(h, q.model, q.variant, q.batch || 'h1'); return res.status(200).json({ ok: true, action: 'handoff', case: h.id, model: q.model, variant: q.variant, cost: r.cost, turns: r.turns, draft: r.final_has_draft }); }
      catch (err) { return res.status(200).json({ ok: false, action: 'handoff', case: h.id, error: String(err.message || err).slice(0, 300) }); }
    }
    if (q.action === 'judgeh') {
      const { data: h } = await sb().from('eval_handoffs').select('*').eq('id', Number(q.case)).maybeSingle();
      if (!h) return res.status(404).json({ error: 'no such handoff' });
      const batches = String(q.batches || '').split(',').filter(Boolean);
      const { data: runs } = await sb().from('eval_runs').select('variant, model, batch, draft, meta').eq('handoff_id', h.id).in('batch', batches);
      const finals = (runs || []).filter(r => r.meta?.final && !/claude/i.test(r.model || ''));
      if (!finals.length) return res.status(200).json({ ok: true, action: 'judgeh', case: h.id, cost: 0, skipped: true });
      const cands = finals.map(r => ({ key: `${r.batch}|${r.model}|${r.variant}`, draft: r.draft || '(NO DRAFT WAS PRODUCED)', commentary: r.meta?.commentary_chars || 0 }));
      let seed = h.id * 104729; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
      const letters = cands.map(x => ({ x, r: rnd() })).sort((a, b) => a.r - b.r).map((o, i) => ({ letter: String.fromCharCode(65 + i), ...o.x }));
      const system = 'You are a strict, experienced editor of correspondence by a UK party wall surveyor. The author discussed a matter with an assistant and then asked for a draft. You are given the author\'s own words (the instructions), the email the author finally approved and sent (the target), and candidate drafts. For each candidate, work out what the author would have to change to turn it into the approved email, and count: missing (substantive points in the approved email that the candidate lacks), additions (statements, arguments, caveats or reservations in the candidate that the author did not ask for and the approved email lacks), repeats (the same point made more than once), wording (phrases that sound unlike the author, AI-like, over-formal, defensive or explanatory). Then rate effort from 0 (could be sent as it is) to 5 (needs a rewrite), say whether the strongest argument leads (true or false), and give one short sentence. Never reward length. Return only JSON: {"scores":{"A":{"missing":n,"additions":n,"repeats":n,"wording":n,"effort":n,"leads":true,"note":"..."}, ...}}.';
      const user = `THE AUTHOR'S INSTRUCTIONS IN ORDER:\n${(h.turns || []).map((t, i) => `${i + 1}. ${t.text.slice(0, 1800)}`).join('\n')}\n\nAPPROVED EMAIL (the target):\n${h.accepted_email}\n\nCANDIDATES:\n${letters.map(l => `--- ${l.letter} ---\n${l.draft}`).join('\n\n')}`;
      const out = await callModel(RATES.sol, { system, user, maxTokens: 4000 });
      let parsed = null; try { parsed = JSON.parse(out.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { /* raw kept */ }
      const cost = costOf(RATES.sol, out);
      await sb().from('eval_runs').insert({ batch: q.label || 'judgeh1', handoff_id: h.id, variant: 'judge', provider: 'openai', model: RATES.sol.model, output: out.text, in_tokens: out.in, out_tokens: out.out, latency_ms: out.ms, cost_usd: cost, meta: { map: Object.fromEntries(letters.map(l => [l.letter, l.key])), scores: parsed?.scores || null, batches } });
      return res.status(200).json({ ok: !!parsed, action: 'judgeh', case: h.id, cost, error: parsed ? null : 'judge output not JSON' });
    }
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
      const out = await callModel(RATES.sol, { system, user, maxTokens: 4000 });
      let parsed = null; try { parsed = JSON.parse(out.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { /* stored raw below */ }
      const cost = costOf(RATES.sol, out);
      await sb().from('eval_runs').insert({ batch: q.label || 'judge1', case_id: c.id, variant: 'judge', provider: 'openai', model: RATES.sol.model, output: out.text, in_tokens: out.in, out_tokens: out.out, latency_ms: out.ms, cost_usd: cost, meta: { map: Object.fromEntries(letters.map(l => [l.letter, l.key])), scores: parsed?.scores || null, batches } });
      return res.status(200).json({ ok: !!parsed, action: 'judge', case: c.id, cost, error: parsed ? null : 'judge output not JSON' });
    }
    return res.status(400).json({ error: 'unknown action' });
  } catch (err) {
    return res.status(500).json({ error: String(err.message || err).slice(0, 300) });
  }
}
