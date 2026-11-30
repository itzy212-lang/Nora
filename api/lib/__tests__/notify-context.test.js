import { describe, it, expect } from 'vitest';
import { loaNotification, noticeResponseNotification, trackingNotification, findAoBySigners } from '../notify-context.js';

const project = { bo_premise_address: '7 Village Close, London NW3 5AH', aos: [{ id: 'a1', num: 2, name: 'Richard Eades', email: 'richard@example.com', premise: '6 Village Close, London NW3 5AH' }] };

describe('notification wording', () => {
  it('BO LOA waiting for the second signer leads with the address', () => {
    expect(loaNotification({ project, appointmentType: 'bo_loa', signed: ['Varun Bahri'], waitingFor: 'Anna Bahri' })).toEqual({
      title: '7 Village Close, London NW3 5AH: Building Owner LOA', body: 'Signed by Varun Bahri. Waiting for signature from Anna Bahri.' });
  });
  it('fully signed AO LOA names both addresses', () => {
    const ao = findAoBySigners(project, [{ email: 'Richard@Example.com' }]);
    const n = loaNotification({ project, ao, appointmentType: 'ao_loa', signed: ['Richard Eades'] });
    expect(n.title).toBe('7 Village Close, London NW3 5AH · adjoining owner at 6 Village Close, London NW3 5AH: Adjoining Owner LOA signed');
  });
  it('notice response and tracking show site address then AO address', () => {
    const ao = project.aos[0];
    expect(noticeResponseNotification({ project, ao, outcome: 'Consent' }).body).toBe('Adjoining owner at 6 Village Close, London NW3 5AH: Consent');
    expect(trackingNotification({ project, ao, letter: { tracking_number: 'AB123' } }).body).toContain('Tracking AB123');
  });
});
