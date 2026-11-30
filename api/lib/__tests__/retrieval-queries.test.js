import { describe, it, expect } from 'vitest';
import { buildConversationSearchQuery, excludeCurrentSessionChat, extractLiteralTerms, snippetsAroundTerms } from '../retrieval-queries.js';

describe('buildConversationSearchQuery', () => {
  const hist = [
    { role: 'user', content: 'Booked for today with number 16, I have it down for 3pm' },
    { role: 'assistant', content: 'I cannot find it' },
    { role: 'user', content: 'Sorry, number 20' },
  ];
  it('keeps the earlier meaning for a follow-up', () => {
    const q = buildConversationSearchQuery('Can you find their email?', hist);
    expect(q).toContain('3pm');
    expect(q.endsWith('Can you find their email?')).toBe(true);
  });
  it('does not repeat the current prompt and handles no history', () => {
    expect(buildConversationSearchQuery('hello', [{ role: 'user', content: 'hello' }])).toBe('hello');
    expect(buildConversationSearchQuery('hello', undefined)).toBe('hello');
  });
});

describe('excludeCurrentSessionChat', () => {
  it('drops own messages but keeps emails and older chats', () => {
    const results = [
      { content_type: 'chat', content: 'Can you find their email?' },
      { content_type: 'chat', content: 'An older, different chat' },
      { content_type: 'email', content: 'Can you find their email?' },
    ];
    const out = excludeCurrentSessionChat(results, 'Can you find their email?', []);
    expect(out).toHaveLength(2);
    expect(out.some((r) => r.content === 'An older, different chat')).toBe(true);
  });
});

describe('extractLiteralTerms', () => {
  it('finds times and dates in the conversation words', () => {
    const t = extractLiteralTerms('Booked at 3pm, scheduled for 26 November at 3:00pm');
    expect(t).toEqual(expect.arrayContaining(['3pm', '3:00pm', '26 November']));
  });
  it('finds month-first dates and minutes', () => {
    const t = extractLiteralTerms('Thursday 26th November, or November 9 at 2.30pm');
    expect(t).toEqual(expect.arrayContaining(['26 November', '9 November', '2:30pm']));
  });
  it('turns today and tomorrow into real UK dates, dates before times', () => {
    const now = new Date('2026-11-26T09:30:00Z');
    expect(extractLiteralTerms("today's meeting at 3pm", { now })).toEqual(['26 November', '3pm', '3:00pm', '3 pm', '3.00pm']);
    expect(extractLiteralTerms('tomorrow', { now })).toEqual(['27 November']);
  });
  it('returns nothing when there is nothing literal', () => {
    expect(extractLiteralTerms('Sorry, number 20, not number 16')).toEqual([]);
  });
});

describe('snippetsAroundTerms', () => {
  const long = '<p>Thank you.</p>' + '<p>filler text</p>'.repeat(300) + '<p>Hi Sarah, Thursday 26 November at 3pm works for me.</p>';
  const rows = [
    { id: 'a', subject: 'RE: Party Wall', direction: 'incoming', sender_name: 'Sarah Fedak', received_at: '2026-11-17', body: long },
    { id: 'b', subject: 'Other', direction: 'outgoing', received_at: '2026-11-10', body: '<p>Nothing here</p>' },
    { id: 'c', subject: 'RE: Party Wall', direction: 'outgoing', received_at: '2026-11-16', body: long },
  ];
  it('quotes a fact buried deep in a long email, once, with context', () => {
    const out = snippetsAroundTerms(rows, ['3pm']);
    expect(out).toHaveLength(1);
    expect(out[0].content).toContain('Thursday 26 November at 3pm works for me');
    expect(out[0].content).toContain('Sarah Fedak');
  });
  it('returns nothing with no terms', () => expect(snippetsAroundTerms(rows, [])).toEqual([]));
});

import { extractCalendarDays, dayEmailItems } from '../retrieval-queries.js';
describe('extractCalendarDays — "the email I sent on the third" (30 Nov 2026)', () => {
  const now = new Date('2026-11-30T13:30:00Z');
  it('turns "on the third" and "on the 3rd" into 3 November', () => {
    expect(extractCalendarDays('the email that I sent to Sarah on the third with my suggestions', { now })).toEqual(['2026-11-03']);
    expect(extractCalendarDays('my email on the 3rd', { now })).toEqual(['2026-11-03']);
  });
  it('a day later in the month than today means last month', () => {
    expect(extractCalendarDays('the email on the twenty-eighth', { now })).toEqual(['2026-11-28']);
    expect(extractCalendarDays('sent on the 31st', { now })).toEqual(['2026-10-31']);
  });
  it('does not read "the third surveyor" as a day', () => {
    expect(extractCalendarDays('who is the third surveyor, and on the third surveyor nominations', { now })).toEqual([]);
    expect(extractCalendarDays('the third party', { now })).toEqual([]);
  });
  it('reads written dates and yesterday', () => {
    expect(extractCalendarDays('on 3 November and November 9th', { now })).toEqual(['2026-11-03', '2026-11-09']);
    expect(extractCalendarDays('yesterday', { now })).toEqual(['2026-11-29']);
  });
});
describe('dayEmailItems', () => {
  it('keeps only that UK day, oldest first, without the quoted chain', () => {
    const rows = [
      { id: 'b', direction: 'outgoing', sender_name: 'Itzik', sent_at: '2026-11-03T15:48:19Z', subject: 'Re: x', body: '<p>In addition to Alex Frame, I nominate Stephen Cornish and Andrew Schofield.</p><div>From: Sarah<br>old chain</div>' },
      { id: 'a', direction: 'incoming', sender_name: 'Sarah', received_at: '2026-11-03T14:35:00Z', subject: 'Re: x', body: 'Please advise a further 2 nominations' },
      { id: 'c', direction: 'incoming', received_at: '2026-11-04T09:00:00Z', subject: 'other day', body: 'x' },
    ];
    const out = dayEmailItems(rows, ['2026-11-03']);
    expect(out.map(o => o.id)).toEqual(['day_a', 'day_b']);
    expect(out[1].content).toContain('Stephen Cornish');
    expect(out[1].content).not.toContain('old chain');
  });
});
