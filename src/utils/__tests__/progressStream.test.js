import { describe, it, expect } from 'vitest';
import { readProgressReply } from '../../api/progressStream';

const replyOf = (lines) => ({ body: new ReadableStream({ start(c) { const e = new TextEncoder(); lines.forEach((l, i) => c.enqueue(e.encode(i === 1 ? l.slice(0, 7) : l))); if (lines[1]) c.enqueue(e.encode(lines[1].slice(7))); c.close(); } }) });

describe('readProgressReply', () => {
  it('passes status lines on and returns the result', async () => {
    const seen = [];
    const res = replyOf(['{"type":"status","text":"Reading"}\n', '{"type":"status","text":"Writing"}\n', '{"type":"result","status":200,"data":{"reply":"hi"}}\n']);
    const data = await readProgressReply(res, (t) => seen.push(t));
    expect(seen).toEqual(['Reading', 'Writing']);
    expect(data.reply).toBe('hi');
  });
  it('throws the server error', async () => {
    const res = replyOf(['{"type":"error","status":500,"data":{"error":"boom"}}\n']);
    await expect(readProgressReply(res)).rejects.toThrow('boom');
  });
});
