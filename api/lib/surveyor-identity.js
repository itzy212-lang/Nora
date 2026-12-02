// Who "the surveyor" is for a given subscriber: taken from their own firm settings, never a fixed person.
// Used for email sign-offs and for the names inside prompts, so one subscriber's mail never carries another's name.

/** firm = a firm_settings row (or null). fallbackEmail = the account's sign-in email, used only if no firm email is set. */
export function identityFromFirm(firm, fallbackEmail = '') {
  const fullName = String(firm?.surveyor_name || '').trim();
  const email = String(firm?.email || fallbackEmail || '').trim();
  return {
    fullName,
    firstName: fullName.split(/\s+/)[0] || '',
    email,
    firmName: String(firm?.firm_name || firm?.trading_name || '').trim(),
    qualifications: String(firm?.qualifications || '').trim(),
  };
}

/** The sign-off line: "On behalf of <name>". With no name set it falls back to the firm, then to a neutral line. */
export function onBehalfLine(identity) {
  const who = identity?.fullName || identity?.firmName;
  return who ? `On behalf of ${who}` : 'On behalf of the surveyor';
}

/** True when text carries a Nora auto-reply sign-off (any subscriber's), so thread history can label who wrote what. */
export const isNoraSignOff = (text) => /(^|\n)\s*On behalf of [^\n]{2,80}/i.test(String(text || ''));

// The prompt wording was written around the practice's original surveyor. These are the template's own names, kept in
// this one place so they can be swapped for the current subscriber's details wherever a prompt is built.
const TEMPLATE = {
  fullName: 'Itzik Darel',
  firstName: 'Itzik',
  email: 'help@sq1consulting.co.uk',
  firmName: 'Square One Consulting',
  qualifications: 'ACIArb MIPWS',
};

/**
 * Swaps the template surveyor's details in prompt text for this subscriber's own. Returns null-safe text; with no
 * identity it returns the text unchanged, so callers must refuse to run for an owner with no name set (see requireName).
 * Order matters: the longest strings first.
 */
export function personalise(text, identity) {
  if (!identity || !text) return text;
  let out = String(text);
  const swap = (from, to) => { out = out.split(from).join(to); };
  swap(`${TEMPLATE.fullName} ${TEMPLATE.qualifications}`, [identity.fullName, identity.qualifications].filter(Boolean).join(' '));
  swap(TEMPLATE.fullName, identity.fullName);
  swap(TEMPLATE.firstName, identity.firstName);
  swap(TEMPLATE.email, identity.email);
  swap(TEMPLATE.firmName, identity.firmName || 'the firm');
  return out;
}

/** True when the identity is complete enough to write in someone's name. */
export const hasSurveyorName = (identity) => !!identity?.fullName && !!identity?.firstName;
