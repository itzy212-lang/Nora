import { describe, it, expect } from 'vitest';
import { extractEmailSenderFromPrompt as who, emailRequestPrompt } from '../email-request.js';

describe('who is the user asking about', () => {
  it('finds the name in the ways the user actually asks', () => {
    expect(who('Can you find an email from Rob French and add his details to the contacts.')).toBe('Rob French');
    expect(who('can you find an email from Rob French? Extract his contact details')).toBe('Rob French');
    expect(who('look for an email from rob french about the party wall')).toBe('rob french');
    expect(who('find an email from Rob French sent yesterday')).toBe('Rob French');
    expect(who('Please open the email from John Kelly I want to reply')).toBe('John Kelly');
  });
  it('a contact request needs no mention of email', () => {
    expect(who('add Rob French to my contacts')).toBe('Rob French');
    expect(who('Save Sarah Jane Smith into the contacts please')).toBe('Sarah Jane Smith');
  });
  it('a pronoun is not a name', () => {
    expect(who('add him to my contacts')).toBeNull();
    expect(who('put them in contacts')).toBeNull();
    expect(who('what is the weather like')).toBeNull();
  });
});

describe('a short follow-up borrows the earlier request', () => {
  const history = [
    { role: 'user', content: 'Can you find an email from Rob French and add his details to the contacts.' },
    { role: 'assistant', content: "I don't have an email from Rob French in this chat." },
  ];
  it('"try it again" searches for the same person', () => {
    const r = emailRequestPrompt("Try it again with rob French's details.", history);
    expect(r.followUp).toBe(true);
    expect(who(r.prompt)).toBe('Rob French');
  });
  it('a message that is its own request is left alone', () => {
    expect(emailRequestPrompt('find an email from Jane Doe', history)).toEqual({ prompt: 'find an email from Jane Doe', followUp: false });
    expect(emailRequestPrompt('what did the email say', history).followUp).toBe(false);
  });
  it('nothing is borrowed when the earlier messages did not ask for an email, or when the message is long', () => {
    expect(emailRequestPrompt('try again', [{ role: 'user', content: 'how much is a notice fee' }]).followUp).toBe(false);
    const long = 'please can you now think carefully about the whole of the situation with the neighbours and tell me what the best way forward is given everything we know so far';
    expect(emailRequestPrompt(long, history).followUp).toBe(false);
    expect(emailRequestPrompt('try again', []).followUp).toBe(false);
    expect(emailRequestPrompt('try again', undefined).followUp).toBe(false);
  });
  it('only the last few user messages count', () => {
    const old = [{ role: 'user', content: 'find an email from Rob French' }, ...Array.from({ length: 5 }, (_, i) => ({ role: 'user', content: `other thing ${i}` }))];
    expect(emailRequestPrompt('try again', old).followUp).toBe(false);
  });
});
