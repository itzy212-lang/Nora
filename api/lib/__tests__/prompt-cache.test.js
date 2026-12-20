import { describe, it, expect } from 'vitest';
import { withCachePrefix, isCacheOptionError, PROMPT_CACHE_OPTIONS } from '../prompt-cache.js';
import { assembleV2Prompt } from '../v2-prompt-assembly.js';

const brain = 'B'.repeat(6000);

describe('withCachePrefix', () => {
  it('splits the system message into a marked prefix and the rest, without changing the text', () => {
    const system = brain + '\n\n---\n\n' + 'request specific text';
    const out = withCachePrefix([{ role: 'system', content: system }, { role: 'user', content: 'hi' }], brain + '\n\n---\n\n');
    expect(out[0].content).toHaveLength(2);
    expect(out[0].content[0].prompt_cache_breakpoint).toEqual({ mode: 'explicit' });
    expect(out[0].content.map((p) => p.text).join('')).toBe(system);
    expect(out[1]).toEqual({ role: 'user', content: 'hi' });
  });
  it('leaves the messages alone when the prefix is short, missing or not at the start', () => {
    const m = [{ role: 'system', content: brain + 'x' }];
    expect(withCachePrefix(m, '')).toBe(m);
    expect(withCachePrefix(m, 'short')).toBe(m);
    expect(withCachePrefix(m, 'C'.repeat(6000))).toBe(m);
    const plain = [{ role: 'user', content: brain }];
    expect(withCachePrefix(plain, brain)).toBe(plain);
  });
});

describe('isCacheOptionError', () => {
  it('recognises a rejected cache option and nothing else', () => {
    expect(isCacheOptionError(400, "Unrecognized request argument supplied: prompt_cache_options")).toBe(true);
    expect(isCacheOptionError(400, 'Invalid value for prompt_cache_breakpoint')).toBe(true);
    expect(isCacheOptionError(400, 'context length exceeded')).toBe(false);
    expect(isCacheOptionError(429, 'prompt_cache_options')).toBe(false);
  });
  it('asks for a 30 minute cache', () => { expect(PROMPT_CACHE_OPTIONS.ttl).toBe('30m'); });
});

describe('assembleV2Prompt cachePrefix', () => {
  it('is the Universal Brain plus the separator, and the prompt starts with it', () => {
    const r = assembleV2Prompt({ universalBrain: brain, effectiveVoice: { text: 'voice' }, surface: 'project_chat', modeHint: 'discuss' });
    expect(r.cachePrefix).toBe(brain + '\n\n---\n\n');
    expect(r.prompt.startsWith(r.cachePrefix)).toBe(true);
  });
});
