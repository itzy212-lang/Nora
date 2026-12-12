import { describe, it, expect } from 'vitest';
import { latestMessage, latestMessageText } from '../latestMessage';
describe('latestMessage', () => {
  it('cuts Outlook thread', () => expect(latestMessage('<div>Hi Itzik</div><div id="appendonsend"></div><hr><div id="divRplyFwdMsg">From: x</div><div>old</div>')).toBe('<div>Hi Itzik</div>'));
  it('cuts Gmail quote', () => expect(latestMessage('<div>New</div><div class="gmail_quote">old</div>')).toBe('<div>New</div>'));
  it('keeps body with no marker', () => expect(latestMessage('<p>Just this</p>')).toBe('<p>Just this</p>'));
  it('keeps everything if the whole body is quoted', () => expect(latestMessage('<blockquote>all quoted</blockquote>')).toBe('<blockquote>all quoted</blockquote>'));
});
describe('latestMessageText', () => {
  it('cuts "On … wrote:"', () => expect(latestMessageText('Thanks, agreed.\n\nOn Mon, 5 Dec 2026 at 10:00, Bob <b@x.com> wrote:\n> hi')).toBe('Thanks, agreed.'));
  it('cuts From/Sent header', () => expect(latestMessageText('Yes.\nFrom: Bob\nSent: Monday\nTo: me\nold')).toBe('Yes.'));
  it('cuts original message line', () => expect(latestMessageText('OK\n-----Original Message-----\nold')).toBe('OK'));
  it('plain text unchanged', () => expect(latestMessageText('Hello there')).toBe('Hello there'));
});
