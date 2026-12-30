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
  rc: { contract: false, rc: true },
};

export function buildUserMessage(variant, notes) {
  const base = String(notes || '').trim();
  return { text: variant.rc ? `${base}\n\n${RC_RULE}` : variant.contract ? `${base}\n\n${CONTRACT}` : base };
}


// ---- Multi-turn (handoff) variants, 30 Dec 2026 ----
// prod  : exactly what production does: earlier turns flattened into the system prompt, current draft as one memory item.
// fix1  : same single call, but the conversation is carried as a short record, a working-position ledger that the model
//         updates in the SAME call, and the current draft placed beside the author's latest words.
export const HANDOFF_VARIANTS = { prod: { state: false }, fix1: { state: true }, rc: { state: false } };

export const TURN_CONTRACT = `THIS TURN
You are working with the author on one piece of correspondence over a conversation. First decide what the author's latest words are:
- Discussion or a question: answer as a professional adviser. Challenge the author where it helps and say what you think. Do not write a draft.
- A request to draft: write the email the author would send.
- A request to amend: change only what was asked and return the complete draft with every other paragraph exactly as it was.
- A request to show or repeat the draft: return the current draft unchanged.
A draft goes between <<<DRAFT>>> and <<<END_DRAFT>>>. Add nothing else to the reply unless something material needs the author's attention; then add one short sentence after the draft.
Drafting: build the email from the working position below. The objective and the principal position lead; supporting points follow in proportion to their importance; each point is made once. Do not present rejected or disputed material as the author's position. Keep the status of every fact (established, estimate, allegation, question). Do not add any argument, reservation, caveat or explanation of your own, and do not explain your reasoning to the recipient. Length follows the purpose of the email.
Working position: end every reply with <<<LEDGER>>>{json}<<<END_LEDGER>>> holding the complete updated position: {"objective":"what the author wants from this email","principal_position":"the strongest argument, in one sentence","agreed_positions":["the author's own stated positions and decisions, most important first"],"supporting":["points that support the principal position"],"established_facts":["facts supported by documents or correspondence"],"disputed":["assertions by others the author has not accepted"],"rejected":["arguments the author has dropped or rejected"],"open_questions":["still unresolved"]}. Keep every earlier entry unless the author has changed or withdrawn it. One short sentence per entry. Record only what the author said or accepted as agreed positions; what was merely discussed or suggested goes under open_questions.`;

export function buildStateMessage({ record, ledger, draft, turn }) {
  const parts = [];
  if (record.length) parts.push('THE CONVERSATION SO FAR (earlier drafts are not repeated; the current draft is below):\n' + record.map(r => `${r.role === 'user' ? 'Author' : 'Nora'}: ${r.text}`).join('\n\n'));
  parts.push('WORKING POSITION (settled so far):\n' + (ledger ? JSON.stringify(ledger) : '(none yet)'));
  parts.push('CURRENT DRAFT:\n' + (draft || '(none yet)'));
  parts.push('THE AUTHOR\'S LATEST WORDS:\n' + turn);
  parts.push(TURN_CONTRACT);
  return parts.join('\n\n---\n\n');
}


// ---- Release candidate 1 (frozen once dev checks pass): one rule appended to the author's message on every turn ----
export const RC_RULE = "(How to handle this message. If I am discussing, asking a question or thinking aloud, answer as an adviser and do not write a draft. If I ask for a draft, write the email I would send from what I have told you: lead with my main point, make each point once, keep supporting points in proportion to it, add no argument, caveat, assurance, commitment or explanation I did not give you, and do not explain my reasoning to the recipient; let the length follow the purpose of the email. If I ask you to change the current draft, change only what I asked for and keep every other paragraph word for word; if I ask for the whole draft to be redone, shortened or tightened, every argument and point already in the current draft stays unless I tell you to drop it. Return a draft between <<<DRAFT>>> and <<<END_DRAFT>>> and nothing else unless something needs my attention, in which case add one short sentence after the draft.)";
