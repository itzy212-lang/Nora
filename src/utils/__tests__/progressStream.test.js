import { describe, it, expect } from 'vitest';
import { readProgressReply } from '../../api/progressStream';

// One chunk boundary falls in the middle of a line, as it does on a real connection.
const replyOf = (lines) => {
  const text = lines.join('');
  const cut = Math.min(lines[0].length + 7, text.length - 1);
  return { body: new ReadableStream({ start(c) { const e = new TextEncoder(); c.enqueue(e.encode(text.slice(0, cut))); c.enqueue(e.encode(text.slice(cut))); c.close(); } }) };
};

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
