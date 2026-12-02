import { describe, it, expect, vi } from 'vitest';
import { openaiChat, textPart, imagePart, pdfPart, stripFences } from '../openai-call.js';

const ok = text => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { total_tokens: 5 } }) });
const bad = status => ({ ok: false, status, json: async () => ({ error: { message: 'nope ' + status } }) });
const env = { OPENAI_API_KEY: 'k' };

describe('openaiChat', () => {
  it('takes the model, effort and token limit from model-config, not from the caller', async () => {
    const f = vi.fn(async () => ok('{"a":1}'));
    const r = await openaiChat('cdm_extract', { system: 'sys', user: 'hi', json: true, fetchImpl: f, apiKey: 'k', env: { NORA_CORE_MODEL: 'gpt-6.2-sol' } });
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body.model).toBe('gpt-6.2-sol');
    expect(body.max_completion_tokens).toBe(12000);
    expect(body.messages[0]).toEqual({ role: 'developer', content: 'sys' });
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(r.text).toBe('{"a":1}');
  });
  it('a model change is one environment variable', async () => {
    const f = vi.fn(async () => ok('x'));
    await openaiChat('cdm_extract', { user: 'hi', fetchImpl: f, apiKey: 'k', env: { NORA_MODEL_CDM_EXTRACT: 'gpt-4o' } });
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body.model).toBe('gpt-4o'); expect(body.max_tokens).toBe(12000); expect(body.messages[0].role === 'user').toBe(true);
  });
  it('sends PDFs as file parts and images as image_url parts', async () => {
    const f = vi.fn(async () => ok('x'));
    await openaiChat('doc_extract', { content: [textPart('t'), pdfPart('a.pdf', 'QQ=='), imagePart('image/png', 'WlA=')], fetchImpl: f, apiKey: 'k', env });
    const parts = JSON.parse(f.mock.calls[0][1].body).messages[0].content;
    expect(parts[1]).toEqual({ type: 'file', file: { filename: 'a.pdf', file_data: 'data:application/pdf;base64,QQ==' } });
    expect(parts[2]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,WlA=' } });
  });
  it('retries once on the fallback model, but not for a bad key or rate limit', async () => {
    const f = vi.fn().mockResolvedValueOnce(bad(500)).mockResolvedValueOnce(ok('fine'));
    expect((await openaiChat('case_review', { user: 'x', fetchImpl: f, apiKey: 'k', env })).text).toBe('fine');
    expect(JSON.parse(f.mock.calls[1][1].body).model).toBe('gpt-4o');
    const g = vi.fn(async () => bad(401));
    await expect(openaiChat('case_review', { user: 'x', fetchImpl: g, apiKey: 'k', env })).rejects.toThrow();
    expect(g).toHaveBeenCalledTimes(1);
  });
  it('fails clearly with no key; strips code fences', async () => {
    await expect(openaiChat('case_review', { user: 'x', apiKey: '' })).rejects.toThrow(/OPENAI_API_KEY/);
    expect(stripFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });
});
