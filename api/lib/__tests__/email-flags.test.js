import { describe, it, expect } from 'vitest';
import { assessEmail, newestMessageText } from '../email-flags.js';

const base = { selfAddresses: ['me@example.com'], thread: {} };

describe('assessEmail', () => {
  it('flags a chaser after months of silence', () => {
    const r = assessEmail({ ...base, subject: 'Section 6 notices', senderEmail: 'a@b.com', body: '<p>I have not heard from you for many months.</p><p>Please can you appraise me of the status.</p>' });
    expect(r.level).toBe('2-day');
  });
  it('flags legal wording as same-day', () => {
    expect(assessEmail({ ...base, subject: 'x', senderEmail: 'a@b.com', body: 'Without prejudice, our client will consider court action.' }).level).toBe('same-day');
  });
  it('ignores wording that appears only in the quoted history', () => {
    const body = 'Thanks, that works for me.\n\nOn Mon 1 Dec 2026, Someone wrote:\n> this is urgent, final demand';
    expect(assessEmail({ ...base, subject: 'Re: x', senderEmail: 'a@b.com', body })).toBeNull();
  });
  it('does not treat a subject line as a chaser', () => {
    expect(assessEmail({ ...base, subject: 'Follow-up on No. 5 Kingsley Road', senderEmail: 'a@b.com', body: 'Attached is the plan.' })).toBeNull();
  });
  it('never flags the user\'s own address or automatic mail', () => {
    expect(assessEmail({ ...base, subject: 'x', senderEmail: 'ME@example.com', body: 'urgent' })).toBeNull();
    expect(assessEmail({ ...base, subject: 'Automatic reply: x', senderEmail: 'a@b.com', body: 'urgent' })).toBeNull();
    expect(assessEmail({ ...base, subject: 'x', senderEmail: 'no-reply@b.com', body: 'urgent' })).toBeNull();
  });
  it('flags an earlier unanswered message, and escalates with more', () => {
    const one = assessEmail({ ...base, subject: 'x', senderEmail: 'a@b.com', body: 'Hello.', thread: { unansweredEarlier: 1 } });
    const two = assessEmail({ ...base, subject: 'x', senderEmail: 'a@b.com', body: 'Hello.', thread: { unansweredEarlier: 2 } });
    expect(one.level).toBe('2-day');
    expect(two.level).toBe('urgent');
  });
  it('keeps the more urgent of wording and situation', () => {
    expect(assessEmail({ ...base, subject: 'x', senderEmail: 'a@b.com', body: 'Without prejudice.', thread: { unansweredEarlier: 1 } }).level).toBe('same-day');
  });
  it('returns nothing for an ordinary email', () => {
    expect(assessEmail({ ...base, subject: 'x', senderEmail: 'a@b.com', body: 'Thanks, see you Thursday at 10.' })).toBeNull();
  });
});

describe('newestMessageText', () => {
  it('drops style blocks and quoted replies', () => {
    const t = newestMessageText('<style>p{}</style><p>Hello</p><p>-----Original Message-----</p><p>old</p>');
    expect(t).toContain('Hello');
    expect(t).not.toContain('old');
    expect(t).not.toContain('p{}');
  });
});
