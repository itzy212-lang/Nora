// api/lib/prompt-cache.js
//
// 20 Dec 2026. Prompt caching for the main chat call.
//
// WHY: on GPT-5.6 and later (gpt-6.2-sol included), OpenAI only reuses a cached prefix up to a cache breakpoint, and the
// automatic breakpoint sits at the end of the last system message. Nora's system message ends with request-specific text,
// so it never matched and 84% of what Nora reads was billed at the full input price (OpenAI's own "cache-read ratio" for
// 14-20 Dec was 16%). A cache read costs 0.05x the input price on GPT-6.2 Sol (OpenAI prompt-caching guide), so the part
// of the prompt that is identical on every request is marked with an explicit breakpoint: the Universal Brain, which opens
// every prompt and is about 11,000 tokens.
//
// SAFE BY DESIGN: this only changes HOW the same text is sent (split into two text parts, one marked as a breakpoint). The
// words, their order and the model are untouched. If OpenAI rejects the option on this endpoint, the caller retries once
// without it (a rejected request is not billed) and remembers not to try again until the server restarts.

export const PROMPT_CACHE_OPTIONS = Object.freeze({ mode: 'explicit', ttl: '30m' });

// Below this OpenAI will not cache a prefix at all (1,024 tokens); 4 characters per token is close enough here.
const MIN_PREFIX_CHARS = 4500;

/**
 * Splits the system message at each prefix in `prefixes` (shortest first, each one starting with the one before), marking the
 * end of every piece except the last as a cache breakpoint. The text is unchanged. Returns the messages untouched when the
 * system message is not plain text or no usable prefix applies.
 */
export function withCachePrefixes(messages, prefixes) {
  if (!Array.isArray(messages) || !Array.isArray(prefixes) || !prefixes.length) return messages;
  const first = messages[0];
  if (!first || first.role !== 'system' || typeof first.content !== 'string') return messages;
  const text = first.content;
  const usable = [];
  let prev = '';
  for (const p of prefixes) {
    if (!p || p.length < MIN_PREFIX_CHARS || !text.startsWith(p) || !p.startsWith(prev) || p.length <= prev.length) continue;
    usable.push(p);
    prev = p;
  }
  if (!usable.length) return messages;
  const parts = [];
  let at = 0;
  for (const p of usable) {
    parts.push({ type: 'text', text: text.slice(at, p.length), prompt_cache_breakpoint: { mode: 'explicit' } });
    at = p.length;
  }
  if (at < text.length) parts.push({ type: 'text', text: text.slice(at) });
  return [{ ...first, content: parts }, ...messages.slice(1)];
}

/** One-prefix form of withCachePrefixes. */
export function withCachePrefix(messages, prefix) {
  return withCachePrefixes(messages, prefix ? [prefix] : []);
}

/** True when an OpenAI error means "this endpoint or model does not accept the cache options" (so retry without them). */
export function isCacheOptionError(status, message) {
  if (status !== 400 && status !== 422) return false;
  return /prompt_cache|cache_options|cache_breakpoint|cache[_ ]retention|unrecognized request argument|unknown (parameter|field)|additional properties|invalid (type|value) for .*content/i.test(String(message || ''));
}
