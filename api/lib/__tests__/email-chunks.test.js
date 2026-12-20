import { describe, it, expect } from 'vitest';
import { plainEmailText, chunkText, extractEmailFacts } from '../email-chunks.js';

describe('plainEmailText', () => {
  it('drops style blocks and tags but keeps the words', () => {
    const html = '<html><head><style>p.MsoNormal{margin:0}</style></head><body><p>Hello Itzik</p><p>Please confirm &amp; reply</p></body></html>';
    const t = plainEmailText(html);
    expect(t).toContain('Hello Itzik');
    expect(t).toContain('Please confirm & reply');
    expect(t).not.toContain('MsoNormal');
  });
});

describe('chunkText', () => {
  it('returns short text whole and loses nothing in long text', () => {
    expect(chunkText('short')).toEqual(['short']);
    const para = (n) => `Paragraph ${n}: ` + 'word '.repeat(200);
    const text = Array.from({ length: 60 }, (_, i) => para(i)).join('\n\n');
    const parts = chunkText(text, 6000);
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p) => expect(p.length).toBeLessThanOrEqual(6000));
    const words = (s) => s.split(/\s+/).filter(Boolean).length;
    expect(parts.reduce((n, p) => n + words(p), 0)).toBe(words(text));
    expect(parts[parts.length - 1]).toContain('Paragraph 59');
  });
  it('keeps going when there are no break points', () => {
    const parts = chunkText('x'.repeat(14000), 6000);
    expect(parts.join('').length).toBe(14000);
  });
});

describe('extractEmailFacts', () => {
  it('reads every part, including the end, and removes repeats', async () => {
    const text = Array.from({ length: 40 }, (_, i) => `Item ${i}: ` + 'detail '.repeat(150)).join('\n\n');
    const seen = [];
    const { facts, parts } = await extractEmailFacts({
      text,
      buildPrompt: (part, n, total) => `${n}/${total}\n${part}`,
      callModel: async (prompt) => { seen.push(prompt); return JSON.stringify(['Same fact', `Part ${prompt.split('/')[0]} fact`]); },
    });
    expect(parts).toBeGreaterThan(1);
    expect(seen.length).toBe(parts);
    expect(seen[seen.length - 1]).toContain('Item 39');
    expect(facts.filter((f) => f === 'Same fact')).toHaveLength(1);
    expect(facts.length).toBe(parts + 1);
  });
  it('fails the whole job if one part fails', async () => {
    await expect(extractEmailFacts({ text: 'a'.repeat(13000), buildPrompt: (p) => p, callModel: async () => 'not json' })).rejects.toThrow();
  });
});
