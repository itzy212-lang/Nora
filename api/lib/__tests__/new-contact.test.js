import { describe, it, expect } from 'vitest';
import { splitNewContactProposal, buildSurfaceContract, NEW_CONTACT_START, NEW_CONTACT_END } from '../v2-prompt-assembly.js';
import { buildSenderFilter, senderSearchWords, buildOwnerFilter } from '../sender-search.js';

const block = (o) => `${NEW_CONTACT_START}\n${JSON.stringify(o)}\n${NEW_CONTACT_END}`;

describe('contact proposal split', () => {
  it('takes the block out of the reply and tidies the fields', () => {
    const raw = `I found Rob French's details.\n\n${block({ name: ' Rob  French ', credentials: 'MRICS, MCIArb', job_title: 'Director', firm: 'French Surveyors Ltd', email: 'rob@frenchsurveyors.co.uk', phone: '07700 900123', notes: '' })}\n\nHe has no landline.`;
    const { reply, proposal } = splitNewContactProposal(raw);
    expect(reply).toBe("I found Rob French's details.\n\nHe has no landline.");
    expect(proposal).toEqual({ name: 'Rob French', credentials: 'MRICS, MCIArb', job_title: 'Director', firm: 'French Surveyors Ltd', email: 'rob@frenchsurveyors.co.uk', phone: '07700 900123', notes: '' });
  });
  it('no block, a broken block, or no name gives no card', () => {
    expect(splitNewContactProposal('Just chatting.').proposal).toBeNull();
    expect(splitNewContactProposal(`x\n${NEW_CONTACT_START}\n{bad json\n${NEW_CONTACT_END}`).proposal).toBeNull();
    expect(splitNewContactProposal(`x\n${block({ name: '', email: 'a@b.co' })}`).proposal).toBeNull();
    expect(splitNewContactProposal(`x\n${NEW_CONTACT_START}\n{"name":"A"}`).proposal).toBeNull();
  });
  it('only Main Chat and Project Chat (not drafting) are told to propose contacts', () => {
    expect(buildSurfaceContract('main_chat', 'discuss')).toContain(NEW_CONTACT_START);
    expect(buildSurfaceContract('project_chat', 'discuss')).toContain(NEW_CONTACT_START);
    expect(buildSurfaceContract('inbox_draft', 'draft')).not.toContain(NEW_CONTACT_START);
    expect(buildSurfaceContract('project_chat', 'draft')).not.toContain(NEW_CONTACT_START);
  });
  it('the instruction forbids inventing details and saving without the button', () => {
    const c = buildSurfaceContract('main_chat', 'discuss');
    expect(c).toContain('Never invent or infer a name, credential, address, email or phone number');
    expect(c).toContain('saves it only when they press that button');
  });
});

describe('sender search filter', () => {
  it('a full name needs every word in the sender name', () => {
    expect(buildSenderFilter('Rob French')).toBe('and(sender_name.ilike.%Rob%,sender_name.ilike.%French%),sender_email.ilike.%RobFrench%');
    expect(buildSenderFilter('Rob')).toBe('sender_name.ilike.%Rob%,sender_email.ilike.%Rob%');
  });
  it('what the user types cannot change the filter itself', () => {
    const f = buildSenderFilter('x),user_id.neq.0,(sender_name.ilike.%');
    expect(f).not.toMatch(/[()]/);
    expect(f.split(',')).toHaveLength(2); // one name condition and one address condition, whatever was typed
    expect(senderSearchWords("O'Neil-Smith")).toEqual(["O'Neil-Smith"]);
    expect(buildSenderFilter('   ')).toBeNull();
    expect(buildSenderFilter('%%,,()')).toBeNull();
  });
});

describe('whose emails the chat may search', () => {
  it('matches the user id or the mailbox address, since the table records the owner either way', () => {
    expect(buildOwnerFilter('3bd1f331-e8ce-477a-8a5d-c5dcdd901434', 'Help@SQ1Consulting.co.uk'))
      .toBe('user_id.eq.3bd1f331-e8ce-477a-8a5d-c5dcdd901434,user_id.ilike.help@sq1consulting.co.uk');
  });
  it('works with just an id, and with nothing it matches nothing', () => {
    expect(buildOwnerFilter('abc-123', null)).toBe('user_id.eq.abc-123');
    expect(buildOwnerFilter('', '')).toBeNull();
    expect(buildOwnerFilter(null, 'not-an-address')).toBeNull();
  });
  it('typed or odd values cannot widen the match', () => {
    const f = buildOwnerFilter('abc),user_id.neq.0', 'a%b_c@x.co,user_id.neq.0');
    expect(f.replace(/user_id\.(eq|ilike)\./g, '')).not.toMatch(/[%_()]/);
    expect(f.split(',')).toHaveLength(2);
  });
});
