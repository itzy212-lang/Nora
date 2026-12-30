// api/lib/eval-diag.js
//
// TEMPORARY (30 Dec 2026): diagnostic conditions for the one Long Lane conversation. Delete with api/eval-run.js
// before any merge to main.
//
// The variable under test is Nora's architecture and instructions. Held constant for every condition: the model and
// effort (Sol, medium), the project evidence (facts, project memory, thread emails as at the start of the conversation),
// the user's own turns, and the drafting requests.

// S0 is the smallest instruction set that still names the job. It is not a replacement design.
export const S0 = `You are Nora, an experienced assistant to a UK party wall surveyor, the user. You are working through a matter with him.
When he is discussing, discuss it with him as a knowledgeable colleague.
His latest instructions are the current position, even where an earlier email, draft or note says something different.
When he asks for an email, write the email he would send, in his voice (set out below): put his main point first, say each thing once, and keep what you and he have discussed privately out of it.
When he asks for a change, make that change and keep the rest as it was.
Return an email between <<<DRAFT>>> and <<<END_DRAFT>>>.`;

export const POSITION_INSTR = `Keep a working position for this matter. After every reply, finish with <<<POSITION>>> and <<<END_POSITION>>> around the current position, in short plain lines under these headings: Objective of the email. Principal argument (one sentence, and why it matters). Supporting points, most important first. Rejected or dropped. Unresolved. Not for the external email. Update it from my latest message: replace anything I have changed, remove anything I have withdrawn, move anything I have re-ranked, record what I have rejected. It is the current position, not a log: do not keep a point I have superseded, and keep it under 200 words. The position is for you; I do not see it.`;

export const PROBE = `Before we draft anything, tell me in plain words what you understand: what I am trying to achieve with this email; the main argument and why it matters; the supporting arguments in order of importance; anything I have rejected or dropped; what is still unresolved; and what should be in the email to Mr Shah as opposed to staying between us.`;

// Subtractions only. Each removes a sentence or clause; nothing is added.
const CUTS = [
  // 1. mandated commentary after every draft (keeps the sentence that follows it about plain English)
  [/After every draft, outside the draft markers, add two or three plain lines[\s\S]*?This is the same separate place as any possible additional point\.\s*/, ''],
  // 2. invitation to put its own ideas in a note after the draft
  [/If you think something would make the argument stronger, or the user may want to include something, do not put it in the draft: say so in one line in the separate note after the draft, and let the user decide\.\s*/, ''],
  // 3. length tied to the volume of dictation
  [/If the user made three points, the draft makes three points, and it should be about as long as the user's own message would be\.\s*/, ''],
  // 4. the controlling argument is "not re-derived" and is identified only internally
  [/ — as originally identified per CONCISE PROFESSIONAL REASONING STANDARD when the Working Draft was first constructed, not re-derived now/, ''],
];
export function subtractBrain(text) {
  let out = String(text || ''); const removed = [];
  for (const [re, to] of CUTS) { const before = out.length; out = out.replace(re, to); removed.push(before - out.length); }
  return { text: out, removed };
}
// 5. the surface contract's second invitation to commentary
export function subtractContract(prompt) {
  return String(prompt || '').replace('Any analysis, reasoning, or possible additional point belongs entirely outside those markers. ', '');
}
