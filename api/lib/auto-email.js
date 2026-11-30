// api/lib/auto-email.js
//
// 30 Nov 2026. Wording for the automatic emails (no AI: fixed templates filled from the project). Pure functions, the same
// for every user. The first event is "an adjoining owner has responded": the building owner is told which adjoining
// property it was, what the response was, and that the surveyor will be in touch.

const COMPANY = /\b(ltd|limited|llp|plc|lp|inc|trust|association|management|freehold|holdings|properties|estates|council|company|co)\b/i;
const MULTI = /(\band\b|&|\/|,|\+)/i;

/** A single name field split for greetings. Companies and joint owners are not split, they get a plain "Hello,". */
export function splitName(full) {
  const name = String(full || '').replace(/\s+/g, ' ').trim();
  if (!name) return { first: '', last: '', full: '', greeting: 'Hello,' };
  if (COMPANY.test(name) || MULTI.test(name)) return { first: '', last: '', full: name, greeting: 'Hello,' };
  const parts = name.replace(/^(mr|mrs|ms|miss|dr|prof)\.?\s+/i, '').split(' ');
  const first = parts[0];
  const last = parts.length > 1 ? parts.slice(1).join(' ') : '';
  return { first, last, full: name, greeting: `Hi ${first},` };
}

const outcomeText = {
  consent: 'has consented to the works',
  consent_soc: 'has consented to the works, subject to a Schedule of Condition',
  dissent: 'has dissented',
  dissent_agreed: 'has dissented and agreed to appoint an agreed surveyor',
  dissent_own: 'has dissented and appointed their own surveyor',
};

export const AUTO_EMAIL_EVENTS = {
  ao_responded: { label: 'An adjoining owner responds to a notice', description: 'Emails the building owner when an adjoining owner consents or dissents, with what happens next.' },
};

export const outcomeKnown = o => Object.prototype.hasOwnProperty.call(outcomeText, o);

/**
 * The building owner's email for an adjoining owner's response.
 * `bo` = { name }, `aoAddress` = the adjoining property, `surveyorName` = who signs off.
 */
export function buildAoResponseEmail({ bo, aoAddress, boAddress, outcome, surveyorName }) {
  const g = splitName(bo?.name);
  const sentence = outcomeText[outcome];
  if (!sentence) return null;
  const who = surveyorName || 'your surveyor';
  const next = outcome.startsWith('dissent')
    ? (outcome === 'dissent_agreed'
      ? `${who} will be in touch about the next steps, including the agreed surveyor appointment.`
      : `${who} will be in touch about the next steps. A dispute is now in place, and surveyors will be appointed to settle it.`)
    : `${who} will be in touch about the next steps.`;
  const text = [
    g.greeting,
    '',
    `Just to let you know, the adjoining owner of ${aoAddress || 'the adjoining property'} ${sentence}.`,
    '',
    next,
    '',
    'Kind regards,',
    surveyorName || '',
  ].join('\n').trim();
  return { subject: `Party wall: adjoining owner response${boAddress ? ' - ' + boAddress : ''}`, text };
}
