import { describe, it, expect } from 'vitest';
import { withProgress, reportStatus } from '../progress.js';

function fakeRes() {
  const r = { chunks: [], headers: {}, statusCode: 200, ended: false };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (d) => { r.plain = d; r.ended = true; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.flushHeaders = () => {};
  r.write = (c) => { r.chunks.push(c); };
  r.end = () => { r.ended = true; };
  return r;
}

describe('withProgress', () => {
  it('leaves an ordinary request alone', async () => {
    const res = fakeRes();
    await withProgress({ body: {} }, res, async (_q, r) => { reportStatus('ignored'); r.status(200).json({ ok: 1 }); });
    expect(res.plain).toEqual({ ok: 1 });
    expect(res.chunks).toHaveLength(0);
  });
  it('streams status lines then the result', async () => {
    const res = fakeRes();
    await withProgress({ body: { stream_status: true } }, res, async (_q, r) => { reportStatus('Reading'); reportStatus('Writing'); r.status(200).json({ reply: 'hi' }); });
    const lines = res.chunks.map((c) => JSON.parse(c));
    expect(lines.map((l) => l.type)).toEqual(['status', 'status', 'result']);
    expect(lines[2].data.reply).toBe('hi');
    expect(res.headers['Content-Type']).toMatch(/ndjson/);
  });
  it('reports an error after streaming started', async () => {
    const res = fakeRes();
    await withProgress({ body: { stream_status: true } }, res, async (_q, r) => { reportStatus('Reading'); r.status(500).json({ error: 'boom' }); });
    const last = JSON.parse(res.chunks[res.chunks.length - 1]);
    expect(last).toMatchObject({ type: 'error', status: 500, data: { error: 'boom' } });
  });
  it('still answers plainly when it fails before any status', async () => {
    const res = fakeRes();
    await withProgress({ body: { stream_status: true } }, res, async (_q, r) => { r.status(401).json({ error: 'no' }); });
    expect(res.plain).toEqual({ error: 'no' });
  });
});
