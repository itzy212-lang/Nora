// api/lib/eval-variants.js
//
// TEMPORARY (30 Dec 2026): the prompt variants the evaluation route compares. Delete with api/eval-run.js before any
// merge to main. Every variant is ONE model call: the variants differ only in the text of the user's turn.
//
//   prod      what the Inbox sends today: the user's notes, nothing else (the brain, voice and surface contract are in
//             the system prompt exactly as production assembles them).
//   contract  the same notes plus a short, general statement of this turn's job. No rule is about any one project,
//             party, figure or example; it states what a drafting turn is for.

const CONTRACT = `THIS TURN'S JOB
Write the email I would send from the notes above, then stop. Return the draft between <<<DRAFT>>> and <<<END_DRAFT>>> and nothing else, unless something in my notes is contradicted by the correspondence, in which case add one short sentence after the draft saying what.
The notes are the content. Do not add arguments, commitments, procedures, dates, assurances or caveats I did not give you, and do not drop a point I did give you. If a note states how sure something is (an estimate, a proposal, an agreed figure, an allegation, a question), keep exactly that status.
Lead with my main point and keep supporting points proportionate to it. Say each thing once, and do not repeat what the reader already knows from their own email. Let the length follow the job: a simple reply stays short.
The sender is the signed-in user. Greet and sign off as the voice profile says.`;

export const EVAL_VARIANTS = {
  prod: { contract: false },
  contract: { contract: true },
};

export function buildUserMessage(variant, notes) {
  const base = String(notes || '').trim();
  return { text: variant.contract ? `${base}\n\n${CONTRACT}` : base };
}
