import { describe, it, expect } from 'vitest';
import { PARTY_WALL_TERMS, MAX_TERMS, dictationTerms, limitsFromEnv, anyCap, decide, zoneHosts, mintPass } from '../dictation.js';

describe('word list', () => {
  it('has the words that were being misheard, first', () => {
    const t = dictationTerms();
    expect(t.slice(0, 3)).toEqual(['hairline crack', 'hairline', 'hairline cracks']);
    for (const w of ['AO', 'BO', 'parties', 'adjoining owner', 'building owner', 'schedule of condition']) expect(t).toContain(w);
  });
  it('is unique, at most 100, each at most 50 characters', () => {
    const t = dictationTerms();
    expect(t.length).toBeLessThanOrEqual(MAX_TERMS);
    expect(new Set(t.map(x => x.toLowerCase())).size).toBe(t.length);
    for (const x of t) expect(x.length).toBeLessThanOrEqual(50);
    expect(PARTY_WALL_TERMS.length).toBeLessThanOrEqual(MAX_TERMS); // nothing in the base list is being cut off
  });
  it('names no one: nothing about a particular user or account', () => {
    expect(dictationTerms().join(' ').toLowerCase()).not.toMatch(/itzik|darel|square one|sq1/);
  });
  it('ignores junk and over-long extras, and stops at 100', () => {
    const extra = ['', '   ', 5, 'x'.repeat(51), 'Hairline  crack', ...Array.from({ length: 200 }, (_, i) => `extra term ${i}`)];
    const t = dictationTerms(extra);
    expect(t.length).toBe(MAX_TERMS);
    expect(t.filter(x => x.toLowerCase() === 'hairline crack')).toHaveLength(1);
  });
});

describe('limits', () => {
  it('nothing is capped unless a number is set', () => {
    const l = limitsFromEnv({});
    expect(anyCap(l)).toBe(false);
    expect(decide({ userMonthSeconds: 1e9, globalMonthSeconds: 1e9, lastMinute: 999 }, l)).toEqual({ ok: true });
  });
  it('zero, blanks and nonsense mean no cap', () => {
    expect(anyCap(limitsFromEnv({ DICTATION_MONTHLY_MINUTES_PER_USER: '0', DICTATION_MONTHLY_MINUTES_GLOBAL: '', DICTATION_STARTS_PER_MINUTE: 'abc' }))).toBe(false);
  });
  it('applies each cap once set', () => {
    const l = limitsFromEnv({ DICTATION_MONTHLY_MINUTES_PER_USER: '120', DICTATION_MONTHLY_MINUTES_GLOBAL: '1200', DICTATION_STARTS_PER_MINUTE: '10' });
    expect(l.perUserMonthSeconds).toBe(7200);
    expect(decide({ userMonthSeconds: 7200, globalMonthSeconds: 0, lastMinute: 0 }, l)).toEqual({ ok: false, reason: 'user_limit' });
    expect(decide({ userMonthSeconds: 0, globalMonthSeconds: 72000, lastMinute: 0 }, l)).toEqual({ ok: false, reason: 'global_limit' });
    expect(decide({ userMonthSeconds: 0, globalMonthSeconds: 0, lastMinute: 10 }, l)).toEqual({ ok: false, reason: 'rate' });
    expect(decide({ userMonthSeconds: 7199, globalMonthSeconds: 71999, lastMinute: 9 }, l)).toEqual({ ok: true });
  });
  it('the off switch works whatever the caps', () => {
    expect(decide({ userMonthSeconds: 0, globalMonthSeconds: 0, lastMinute: 0 }, limitsFromEnv({ DICTATION_DISABLED: '1' }))).toEqual({ ok: false, reason: 'disabled' });
  });
  it('defaults to the EU zone; the US zone only when asked for', () => {
    expect(limitsFromEnv({}).zone).toBe('eu');
    expect(limitsFromEnv({ DICTATION_ZONE: 'EU' }).zone).toBe('eu');
    expect(limitsFromEnv({ DICTATION_ZONE: 'us' }).zone).toBe('us');
    expect(limitsFromEnv({ DICTATION_ZONE: 'anything' }).zone).toBe('eu');
  });
});

describe('minting a pass', () => {
  it('asks the EU token host, with the key in the header, and returns the EU streaming host', async () => {
    let seen;
    const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ token: 'tok', expires_in_seconds: 60 }) }; };
    const r = await mintPass({ key: 'SECRET', zone: 'eu', fetchImpl });
    expect(r).toEqual({ ok: true, token: 'tok', host: 'streaming.eu.assemblyai.com' });
    expect(seen.url).toBe('https://token.eu.assemblyai.com/v1/token');
    expect(seen.init.method).toBe('POST');
    expect(seen.init.headers.Authorization).toBe('SECRET'); // no "Bearer"
    expect(JSON.parse(seen.init.body)).toEqual({ product: 'streaming', expires_in_seconds: 60, max_session_duration_seconds: 600 });
  });
  it('never falls back to another zone when the EU one refuses', async () => {
    const urls = [];
    const fetchImpl = async (url) => { urls.push(url); return { ok: false, status: 403, json: async () => ({ error: 'no' }) }; };
    expect(await mintPass({ key: 'K', zone: 'eu', fetchImpl })).toEqual({ ok: false, status: 403 });
    expect(urls).toEqual(['https://token.eu.assemblyai.com/v1/token']);
  });
  it('reports a network failure as status 0, and never includes the key in what it returns', async () => {
    const r = await mintPass({ key: 'SECRETKEY', zone: 'eu', fetchImpl: async () => { throw new Error('boom'); } });
    expect(r).toEqual({ ok: false, status: 0 });
    expect(JSON.stringify(r)).not.toContain('SECRETKEY');
  });
  it('knows both zones', () => {
    expect(zoneHosts('us')).toEqual({ tokenUrl: 'https://token.us.assemblyai.com/v1/token', streamHost: 'streaming.us.assemblyai.com' });
    expect(zoneHosts('whatever').streamHost).toBe('streaming.eu.assemblyai.com');
  });
});
