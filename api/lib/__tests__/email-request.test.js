import { describe, it, expect } from 'vitest';
import { extractEmailSenderFromPrompt as who, emailRequestPrompt, candidateNamePairs } from '../email-request.js';
import { buildNamePairsFilter } from '../sender-search.js';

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
  it('"put his details into the contact list" is not a person called "his details"', () => {
    expect(who('Try again and put his details into the contact list.')).toBeNull();
    expect(who('add his contact details to my contacts')).toBeNull();
    expect(who('save the details in contacts')).toBeNull();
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
  it('a retry that only says "his details" still searches for the person asked about earlier', () => {
    for (const retry of ['Try again and put his details into the contact list.', 'Now find his details and add them to my contacts', 'try again']) {
      const r = emailRequestPrompt(retry, history);
      expect(r.followUp).toBe(true);
      expect(who(r.prompt)).toBe('Rob French');
    }
  });
  it('a message that is its own request is left alone', () => {
    expect(emailRequestPrompt('find an email from Jane Doe', history)).toEqual({ prompt: 'find an email from Jane Doe', followUp: false });
    expect(emailRequestPrompt('find the email from Jane Doe about the roof', history).followUp).toBe(false);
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

describe('a name anywhere in the message, whatever the wording', () => {
  it('finds the name in the sentence that failed in the app', () => {
    const pairs = candidateNamePairs('Search through my emails and find rob French details, contact details and put them into the contact list.');
    expect(pairs).toEqual([['rob', 'French']]);
  });
  it('finds it in other wordings', () => {
    expect(candidateNamePairs("What is Rob French's phone number?")).toEqual([['Rob', 'French']]);
    expect(candidateNamePairs('get me the details for Sarah Jane Smith')).toEqual([['Sarah', 'Jane'], ['Jane', 'Smith']]);
    expect(candidateNamePairs('did rob french ever reply')).toEqual([['rob', 'french']]);
  });
  it('finds nothing in a message with no name in it', () => {
    expect(candidateNamePairs('search my emails for anything about the party wall')).toEqual([]);
    expect(candidateNamePairs('how much should I charge for a notice')).toEqual([]);
    expect(candidateNamePairs('')).toEqual([]);
  });
  it('builds a filter where both words must be in the sender name, and cannot be altered by what was typed', () => {
    expect(buildNamePairsFilter([['rob', 'French']])).toBe('and(sender_name.ilike.%rob%,sender_name.ilike.%French%)');
    expect(buildNamePairsFilter([['x),y', 'z(']])).toBe('and(sender_name.ilike.%xy%,sender_name.ilike.%z%)');
    expect(buildNamePairsFilter([['Ann', 'Lee'], ['Bo', 'Ng']])).toBe('and(sender_name.ilike.%Ann%,sender_name.ilike.%Lee%),and(sender_name.ilike.%Bo%,sender_name.ilike.%Ng%)');
    expect(buildNamePairsFilter([])).toBeNull();
  });
});
