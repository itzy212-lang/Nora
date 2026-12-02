// api/lib/openai-call.js
//
// 2 Dec 2026. The one place that calls OpenAI Chat Completions for the functions that used to call Anthropic
// (verify-soc, cdm-extract, extract-doc, verify-extraction, generate-dispute-agreement, summarise-project-brain,
// case-review and the PDF reading in ely-smart). Model, effort, token limit and fallback all come from
// api/lib/model-config.js (modelFor), so nothing here names a model.
//
//   const { text } = await openaiChat('doc_extract', { system, content: [textPart('...'), pdfPart('a.pdf', b64)], json: true });
//
// ROLLBACK: these callers used Anthropic until commit "Anthropic removal" (2 Dec 2026). Reverting that commit restores
// them; the Anthropic key is deliberately NOT removed from Vercel until the owner has confirmed the new behaviour.
import './ai-usage-install.js'; // AI token tracking (api/lib/ai-usage.js) watches calls to api.openai.com
import { modelFor, instructionRole, tokenParams } from './model-config.js';

export const textPart = text => ({ type: 'text', text: String(text ?? '') });
/** An image the model should look at (PNG/JPEG/GIF/WebP). */
export const imagePart = (mediaType, base64) => ({ type: 'image_url', image_url: { url: `data:${mediaType};base64,${base64}` } });
/** A PDF the model should read (text and page images). */
export const pdfPart = (filename, base64) => ({ type: 'file', file: { filename: filename || 'document.pdf', file_data: `data:application/pdf;base64,${base64}` } });

/** Strip a ```json fence if the model added one. */
export const stripFences = s => String(s || '').replace(/```json|```/gi, '').trim();

/**
 * One chat completion. `content` (array of parts) or `user` (string) is the user turn. Returns { text, model, usage }.
 * Throws an Error with .status when OpenAI refuses and the fallback model refuses too.
 */
export async function openaiChat(fn, { system, user, content, messages, json = false, maxTokens, apiKey = process.env.OPENAI_API_KEY, fetchImpl = fetch, env = process.env } = {}) {
  if (!apiKey) throw Object.assign(new Error('OPENAI_API_KEY is not configured on this server'), { status: 500 });
  const spec = modelFor(fn, env);
  const turn = messages || [{ role: 'user', content: content || String(user ?? '') }];

  async function call(model) {
    const body = {
      model,
      messages: [...(system ? [{ role: instructionRole(model), content: system }] : []), ...turn],
      ...tokenParams(model, { maxTokens: maxTokens || spec.maxCompletionTokens, reasoningEffort: spec.reasoningEffort, jsonMode: json }),
    };
    if (json) body.response_format = { type: 'json_object' };
    const r = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw Object.assign(new Error(err?.error?.message || `OpenAI error ${r.status}`), { status: r.status });
    }
    const data = await r.json();
    return { text: data?.choices?.[0]?.message?.content || '', model, usage: data?.usage || null, finish: data?.choices?.[0]?.finish_reason || null };
  }

  try {
    return await call(spec.model);
  } catch (e) {
    // Bad key / rate limit are not fixed by another model; anything else gets one try on the fallback.
    if ([401, 403, 429].includes(e.status) || !spec.fallbackModel || spec.fallbackModel === spec.model) throw e;
    console.warn(`[openai-call] ${fn}: ${spec.model} failed (${e.status || e.message}); retrying on ${spec.fallbackModel}`);
    return call(spec.fallbackModel);
  }
}
