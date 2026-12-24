// api/lib/notify-context.js
//
// 30 Nov 2026. Wording for notifications. They always lead with the ADDRESS (the building owner's site address,
// then which adjoining owner's property), never just a person's name, because the surveyor recognises jobs by address.
// Pure functions, same for every user.

const aoAddressOf = ao => ao?.premise || ao?.premise_address || ao?.property_address || ao?.address || ao?.site_address || '';

/** The adjoining owner on a project that a given id / number refers to. */
export function findAoById(project, aoId) {
  const list = Array.isArray(project?.aos) ? project.aos : [];
  return list.find(a => String(a.id) === String(aoId) || String(a.num) === String(aoId)) || null;
}

/** An LOA request has no AO id, so find the adjoining owner whose details contain one of the signers' emails. */
export function findAoBySigners(project, signers = []) {
  const list = Array.isArray(project?.aos) ? project.aos : [];
  const emails = signers.map(s => String(s.email || '').trim().toLowerCase()).filter(Boolean);
  if (!emails.length) return null;
  return list.find(a => { const blob = JSON.stringify(a || {}).toLowerCase(); return emails.some(e => blob.includes(e)); }) || null;
}

export const boAddressOf = project => project?.bo_premise_address || project?.address || project?.ref || 'Project';

/** Where the notification refers to: "7 Village Close" or "7 Village Close, adjoining owner at 6 Village Close". */
export function placeLine(project, ao) {
  const bo = boAddressOf(project);
  const aoAddr = aoAddressOf(ao);
  return aoAddr ? `${bo} · adjoining owner at ${aoAddr}` : bo;
}

/** LOA notifications. appointmentType is e.g. bo_loa / ao_loa. */
export function loaNotification({ project, ao, appointmentType, signed = [], waitingFor = null }) {
  const isBo = String(appointmentType || '').startsWith('bo_');
  const kind = isBo ? 'Building Owner LOA' : 'Adjoining Owner LOA';
  const place = isBo ? boAddressOf(project) : placeLine(project, ao);
  const names = signed.filter(Boolean).join(' and ');
  if (waitingFor) {
    return { title: `${place}: ${kind}`, body: `Signed by ${names}. Waiting for signature from ${waitingFor}.` };
  }
  return { title: `${place}: ${kind} signed`, body: names ? `Signed by ${names}.` : 'All signatures received.' };
}

/** Someone opened their signing link for the first time. */
export function loaOpenedNotification({ project, ao, appointmentType, name }) {
  const isBo = String(appointmentType || '').startsWith('bo_');
  const kind = isBo ? 'Building Owner LOA' : 'Adjoining Owner LOA';
  const place = isBo ? boAddressOf(project) : placeLine(project, ao);
  return { title: `${place}: ${kind} opened`, body: `${name || 'The signatory'} has opened the letter of appointment. It has not been signed yet.` };
}

export const noticeResponseNotification = ({ project, ao, outcome }) => ({
  title: `${boAddressOf(project)}: notice response received`,
  body: `Adjoining owner at ${aoAddressOf(ao) || 'the adjoining property'}: ${outcome}`,
});

export const trackingNotification = ({ project, ao, letter }) => ({
  title: `${boAddressOf(project)}: tracking number added`,
  body: `Letter to ${aoAddressOf(ao) || letter?.recipient_address || 'the adjoining owner'}. Tracking ${letter?.tracking_number}.`,
});
