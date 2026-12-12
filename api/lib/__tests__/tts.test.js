import { describe, it, expect } from 'vitest';
import { chunkText, cleanForSpeech, parseCredentials, ttsConfigFromEnv, endpointFor, synthesize } from '../tts.js';

describe('read-aloud voice helpers', () => {
  it('cleans markup and the sign-off', () => {
    expect(cleanForSpeech('<p>Hello **there**</p>\n\nKind regards,')).toBe('Hello there');
  });
  it('chunks at sentence ends under the byte limit', () => {
    const text = Array.from({ length: 200 }, (_, i) => `This is sentence number ${i}.`).join(' ');
    const parts = chunkText(text, 500);
    expect(parts.length).toBeGreaterThan(5);
    parts.forEach(p => expect(Buffer.byteLength(p)).toBeLessThanOrEqual(500));
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(text);
  });
  it('splits a single huge sentence', () => {
    const parts = chunkText('word '.repeat(2000), 500);
    parts.forEach(p => expect(Buffer.byteLength(p)).toBeLessThanOrEqual(500));
  });
  it('reads service-account JSON or a plain key, never anything else', () => {
    expect(parseCredentials(JSON.stringify({ client_email: 'a@b', private_key: 'k', project_id: 'p' })).kind).toBe('service_account');
    expect(parseCredentials('AIzaxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx').kind).toBe('api_key');
    expect(parseCredentials('{bad')).toBeNull();
    const file = JSON.stringify({ client_email: 'a@b', private_key: 'k', project_id: 'p' });
    expect(parseCredentials(Buffer.from(JSON.stringify({ client_email: 'a@b', private_key: 'k'.repeat(300), project_id: 'p' })).toString('base64')).kind).toBe('service_account');
    expect(parseCredentials('not a key at all!')).toBeNull();
    // a pasted key with real line breaks inside it is not strict JSON, but must still be read
    const loose = '{\n  "type": "service_account",\n  "project_id": "p1",\n  "private_key": "-----BEGIN PRIVATE KEY-----\nABC\nDEF\n-----END PRIVATE KEY-----\n",\n  "client_email": "svc@p1.iam.gserviceaccount.com"\n}';
    const c = parseCredentials(loose);
    expect(c.kind).toBe('service_account');
    expect(c.email).toBe('svc@p1.iam.gserviceaccount.com');
    expect(c.key).toContain('BEGIN PRIVATE KEY');
    expect(c.key).toContain('\nABC\n');
    expect(parseCredentials('')).toBeNull();
  });
  it('defaults to the EU region and has a cost guard; can be switched off', () => {
    const c = ttsConfigFromEnv({});
    expect(c.region).toBe('eu');
    expect(c.maxChars).toBe(9000);
    expect(ttsConfigFromEnv({ TTS_DISABLED: '1' }).disabled).toBe(true);
    expect(endpointFor('eu')).toBe('https://eu-texttospeech.googleapis.com/v1/text:synthesize');
    expect(endpointFor('global')).toBe('https://texttospeech.googleapis.com/v1/text:synthesize');
  });
  it('sends a key-based request and joins the audio; failures carry only a status', async () => {
    const calls = [];
    const ok = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ audioContent: Buffer.from('abc').toString('base64') }) }; };
    const audio = await synthesize('Hello. World.', { ...ttsConfigFromEnv({}), credentials: 'AIzaxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }, ok);
    expect(audio.toString()).toBe('abc');
    expect(calls[0].url).toContain('eu-texttospeech');
    expect(calls[0].body.voice.name).toBe('en-GB-Chirp3-HD-Charon');
    expect(calls[0].body.voice.modelName).toBeUndefined();
    const bad = async () => ({ ok: false, status: 403, json: async () => ({}) });
    await expect(synthesize('Hi.', { ...ttsConfigFromEnv({}), credentials: 'AIzaxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }, bad)).rejects.toMatchObject({ status: 403 });
  });
});
