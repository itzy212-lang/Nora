import { describe, it, expect, afterEach } from 'vitest';
import handler from '../../eval-run.js';

const fakeRes = () => {
  const r = { statusCode: 0, body: null };
  r.status = (n) => { r.statusCode = n; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};

describe('eval-run route protection', () => {
  const saved = process.env.EVAL_TOKEN;
  afterEach(() => { if (saved === undefined) delete process.env.EVAL_TOKEN; else process.env.EVAL_TOKEN = saved; });

  it('answers 404 when EVAL_TOKEN is not set', async () => {
    delete process.env.EVAL_TOKEN;
    const res = fakeRes();
    await handler({ query: { token: 'anything', action: 'spend' }, headers: {} }, res);
    expect(res.statusCode).toBe(404);
  });

  it('answers 404 when the token is wrong', async () => {
    process.env.EVAL_TOKEN = 'correct-token-value';
    const res = fakeRes();
    await handler({ query: { token: 'wrong', action: 'spend' }, headers: {} }, res);
    expect(res.statusCode).toBe(404);
  });
});
