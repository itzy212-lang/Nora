// Turns dictated notes (or a later instruction) into a patch for the licence details form, using the same AI call and
// model the agreement generator already used. The AI only returns what the notes state; applyLicencePatch() merges it in.

import { openaiChat, stripFences } from './openai-call.js';
import { CLAUSE_OPTIONS, LICENCE_TITLES, applyLicencePatch, clauseOptionsFor, normaliseLicenceData } from './licence-template.js';

export function buildLicencePrompt({ notes, data, kind, today, mode = 'extract' }) {
  const t = LICENCE_TITLES[kind] || LICENCE_TITLES.scaffold;
  const clauseList = clauseOptionsFor(kind).map(o => `- ${o.key}: ${o.label}`).join('\n');
  const intro = mode === 'refine'
    ? `The surveyor has already got a draft ${t.fileLabel} and wants a change. Return ONLY a JSON object holding what the instruction changes.`
    : `You are filling in the details of a ${t.fileLabel} for a UK party wall surveyor from their dictated notes. Return ONLY a JSON object holding the details the notes state or clearly imply.`;
  return `${intro} Leave out every field the ${mode === 'refine' ? 'instruction' : 'notes'} do not mention. No markdown, no backticks, no preamble. Use British English.

Fields (all optional):
- bo_label, ao_label: how the two parties are named in the document, ONLY if the notes rename them (for example "Party A" and "Party B", or "Developer" and "Neighbour"). The defaults are "Building Owner" and "Adjoining Owner".
- bo_names, ao_names: arrays of the people or companies on each side. bo is the party carrying out the works; ao is the owner of the neighbouring land.
- bo_address, ao_address, site_address, neighbouring_address, site_title, neighbouring_title (title numbers).
- works_description: what the works or the access are for, in a short phrase that follows "for the purpose of".
- hoarding: false only if the notes say there is no hoarding (scaffold licence only).
- licence_date, start_date, end_date: ISO dates, YYYY-MM-DD. Today is ${today}. If a date is given without a year, use the next time that date occurs.
- period_weeks: whole number of weeks.
- extension_rate, insurance_cover, surveyor_fee: amounts, written like "£300".
- working_hours: written to follow "between the hours of", for example "8.00am and 6.00pm on Monday to Friday".
- roof_notice: for example "48 hours".
- clauses: an object whose keys come from the list below; true to include a clause, false to leave it out.
- extra_clauses: an array of complete clauses, in formal licence wording, for anything the notes ask to add that the list below does not cover. Write each as an instruction to the Building Owner starting with a verb, for example "Ensure that…", without a number. Refer to the parties only as "the Building Owner" and "the Adjoining Owner".
- remove_extra_clauses: short phrases identifying added clauses the surveyor wants removed.
- annexes: the full list of annexed documents, only if the notes change it.

Clause keys:
${clauseList}

Rules:
- Never invent names, addresses, title numbers, dates or figures. If the notes do not say, leave the field out.
- Do not change the clause wording of the standard clauses; only switch them on or off.

Current details:
${JSON.stringify(data, null, 2)}

${mode === 'refine' ? 'Instruction' : 'Dictated notes'}:
${notes}`;
}

export async function extractLicencePatch({ notes, data, kind, mode = 'extract', today = new Date().toISOString().slice(0, 10), chat = openaiChat }) {
  const prompt = buildLicencePrompt({ notes, data, kind, today, mode });
  const { text } = await chat('dispute_agreement', {
    system: 'You are an expert Party Wall Surveyor. Return only valid JSON. Use British English.',
    user: prompt,
    json: true,
  });
  let patch;
  try { patch = JSON.parse(stripFences(text)); } catch { patch = {}; }
  return patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
}

export async function fillLicenceDetails({ notes, data, kind, mode, today, chat }) {
  const current = normaliseLicenceData(data, kind);
  const patch = await extractLicencePatch({ notes, data: current, kind: current.licence_kind, mode, today, chat });
  return applyLicencePatch(current, patch, current.licence_kind);
}

export { CLAUSE_OPTIONS };
