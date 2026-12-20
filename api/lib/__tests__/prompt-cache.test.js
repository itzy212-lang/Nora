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
  it('covers the Universal Brain and the voice, and the representation lock comes after them', () => {
    const r = assembleV2Prompt({ universalBrain: brain, effectiveVoice: { text: 'voice text' }, representationLock: 'LOCK FOR THIS PROJECT', surface: 'project_chat', modeHint: 'discuss' });
    expect(r.cachePrefix).toBe(brain + '\n\n---\n\n' + 'voice text' + '\n\n---\n\n');
    expect(r.prompt.startsWith(r.cachePrefix)).toBe(true);
    expect(r.prompt.indexOf('LOCK FOR THIS PROJECT')).toBeGreaterThan(r.cachePrefix.length - 1);
  });
  it('is the same for two projects with different representation locks', () => {
    const a = assembleV2Prompt({ universalBrain: brain, effectiveVoice: { text: 'v' }, representationLock: 'LOCK A', surface: 'project_chat', modeHint: 'discuss' });
    const b = assembleV2Prompt({ universalBrain: brain, effectiveVoice: { text: 'v' }, representationLock: 'LOCK B', surface: 'project_chat', modeHint: 'draft' });
    expect(a.cachePrefix).toBe(b.cachePrefix);
  });
  it('falls back to the brain alone when there is no voice text', () => {
    const r = assembleV2Prompt({ universalBrain: brain, effectiveVoice: { text: '' }, surface: 'project_chat', modeHint: 'discuss' });
    expect(r.cachePrefix).toBe(brain + '\n\n---\n\n');
  });
});

import { withCachePrefixes } from '../prompt-cache.js';

describe('project standing context and two cache positions', () => {
  const mem = (category, id, content, extra = {}) => ({ category, source_id: id, date: null, author: null, evidential_status: 'supplied_context', content, ...extra });
  const build = (requestItems, lock = 'LOCK') => assembleV2Prompt({
    universalBrain: brain,
    effectiveVoice: { text: 'V'.repeat(1200) },
    representationLock: lock,
    workingMemory: { included: [
      mem('currentInstruction', 'i', 'the instruction'),
      ...requestItems,
      mem('projectFacts', 'f', 'FACTS ' + 'f'.repeat(300)),
      mem('projectMemory', 'm1', 'standing memory one'),
      mem('projectMemory', 's1', 'search supplement', { evidential_status: 'project_memory_semantic_supplement' }),
    ] },
    surface: 'inbox_draft', modeHint: 'draft',
  });

  it('puts facts and the newest stored memory straight after the lock, and the per-request items after them', () => {
    const r = build([mem('selectedEmail', 'e1', 'THE EMAIL')]);
    const names = r.sections.map((s) => s.name);
    expect(names.indexOf('representation_lock')).toBeLessThan(names.indexOf('project_standing_context'));
    expect(names.indexOf('project_standing_context')).toBeLessThan(names.indexOf('dynamic_working_memory'));
    const standing = r.sections.find((s) => s.name === 'project_standing_context').content;
    expect(standing).toContain('FACTS');
    expect(standing).toContain('standing memory one');
    expect(standing).not.toContain('search supplement');
    expect(r.sections.find((s) => s.name === 'dynamic_working_memory').content).toContain('search supplement');
  });

  it('gives two cache positions, the second unchanged by what this request searched for', () => {
    const a = build([mem('selectedEmail', 'e1', 'EMAIL ONE')]);
    const b = build([mem('selectedEmail', 'e2', 'A DIFFERENT EMAIL'), mem('semanticResults', 'x', 'other search hit')]);
    expect(a.cachePrefixes).toHaveLength(2);
    expect(a.cachePrefixes[1].startsWith(a.cachePrefixes[0])).toBe(true);
    expect(a.cachePrefixes).toEqual(b.cachePrefixes);
    expect(a.prompt.startsWith(a.cachePrefixes[1])).toBe(true);
  });

  it('keeps the first position the same across projects, and moves the second', () => {
    const a = build([], 'LOCK A');
    const b = build([], 'LOCK B');
    expect(a.cachePrefixes[0]).toBe(b.cachePrefixes[0]);
    expect(a.cachePrefixes[1]).not.toBe(b.cachePrefixes[1]);
  });

  it('splits the system message at each position without changing the text', () => {
    const r = build([mem('selectedEmail', 'e1', 'THE EMAIL')]);
    const out = withCachePrefixes([{ role: 'system', content: r.prompt }, { role: 'user', content: 'q' }], r.cachePrefixes);
    const parts = out[0].content;
    expect(parts.map((p) => p.text).join('')).toBe(r.prompt);
    expect(parts.filter((p) => p.prompt_cache_breakpoint).length).toBe(2);
    expect(parts[parts.length - 1].prompt_cache_breakpoint).toBeUndefined();
  });
});
