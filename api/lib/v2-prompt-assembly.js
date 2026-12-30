// api/lib/v2-prompt-assembly.js
//
// Final ordered assembly into the single prompt sent to Terra.
import { POSITION_CONTRACT } from './v2-working-position.js';

// Fixed 2026-09-03, real, directly-evidenced problem reported live:
// the Draft with Nora surface contract's own rules were actively
// working against the separate instruction to identify and build
// around the single strongest argument. 'Any materially stronger
// alternative argument must stay outside the draft body' told the
// model, explicitly, not to do the one thing it was being asked to
// do — the user was clear this wasn't about a complex email needing
// extra research, just an ordinary argument that needed to land
// with real force. The anti-padding rules below are still right for
// routine, simple correspondence; they were never meant to apply
// when the user is actually making a case.
// Added 2026-11-25, on request: Main Chat can set up a new project from an
// email the user has linked (or details they type). This is Surface Contract
// behaviour only — the model reads the email already in Working Memory and
// proposes the details inside a fixed marker block; JavaScript only parses and
// validates that block (splitNewProjectProposal below), it never decides what
// the email means. Nothing is created until the user presses Confirm on the
// card the app shows, so there is no extra model call and no silent action.
const NEW_PROJECT_START = '<<<NEW_PROJECT>>>';
const NEW_PROJECT_END = '<<<END_NEW_PROJECT>>>';
const NEW_PROJECT_CONTRACT = `

NEW PROJECT: Only when the user explicitly asks you to create, set up or open a new project (or says "create a project"), use the details in their message and in the linked or pasted email already in this prompt to propose one. Do not do this for any other request.
- In plain language, say what you found for the owner(s) and the property, and say plainly anything you could not find. Do not say the project has been created: the app shows the user a card with a \"Create project\" button and creates it only when they press that button. Typing \"confirm\" in the chat does nothing, so never ask them to type it; tell them to press Create project on the card.
- Then, at the very end of your reply, add exactly one block of JSON between the markers ${NEW_PROJECT_START} and ${NEW_PROJECT_END}, on their own lines, in this shape:
${NEW_PROJECT_START}
{"role":"BO or AO or empty","property_address":"","service_address":"","owners":[{"name":"","email":"","phone":""}],"works":""}
${NEW_PROJECT_END}
- role: "BO" if the user said they act for the building owner (building owner's surveyor), "AO" if for the adjoining owner. If they did not say, leave it empty and ask in your reply which it is.
- owners: the client(s) the user acts for — at most two. Copy each full name EXACTLY as written in the email or by the user; never shorten, correct, translate or guess a name. Do not treat the email's sender as an owner unless the email makes clear that they are one. Include email and phone only if actually stated for that person.
- property_address: the address of the property as stated, with its postcode if given. service_address: only if a separate correspondence address is stated; otherwise empty.
- Anything not stated stays as an empty string. Never invent or infer a name, address, email, phone or works description.`;

const NEW_CONTACT_START = '<<<NEW_CONTACT>>>';
const NEW_CONTACT_END = '<<<END_NEW_CONTACT>>>';
const NEW_CONTACT_CONTRACT = `

NEW CONTACT: Only when the user explicitly asks you to add, save or put someone into their contacts, for example "find the email from Rob French and add him to my contacts", propose one contact from the email(s) in this prompt. Do not do this for any other request.
- Find the person among the emails in this prompt. If you cannot find them, or more than one different person could be meant, say so and ask instead of guessing, and add no block. Never add the user themselves or the person they represent unless they ask.
- Take the details from the person's own email signature or the body of their email, using the newest email that has them. In plain language, say what you found and say plainly anything you could not find. Do not say the contact has been added: the app shows the user a card with an "Add to contacts" button and saves it only when they press that button. Typing "confirm" in the chat does nothing, so never ask them to type it.
- Then, at the very end of your reply, add exactly one block of JSON between the markers ${NEW_CONTACT_START} and ${NEW_CONTACT_END}, on their own lines, in this shape:
${NEW_CONTACT_START}
{"name":"","credentials":"","job_title":"","firm":"","email":"","phone":"","notes":""}
${NEW_CONTACT_END}
- name: the full name exactly as written, without the credentials. credentials: the professional letters after the name (for example MRICS, MCIArb), as written. firm: the company or practice name. phone: the telephone number as written (a mobile if both are given, with the landline in notes). notes: only other contact details the email gives, such as a second number, a website or a firm address.
- Anything not stated stays as an empty string. Never invent or infer a name, credential, address, email or phone number.`;

const NEW_AO_START = '<<<NEW_AO>>>';
const NEW_AO_END = '<<<END_NEW_AO>>>';
const NEW_AO_CONTRACT = `

NEW ADJOINING OWNER: Only when the user explicitly asks you to add, create or set up an adjoining owner (AO) on this project, for example "add an adjoining owner using the details in Richard Fitzgerald's email", propose one from the email they name. Do not do this for any other request.
- Find the email they name among this project's emails in this prompt. If more than one email could be the one, or you cannot find it, ask which one instead of guessing and add no block.
- In plain language, say what you found for the owner(s) and the property, and say plainly anything you could not find. Do not say the adjoining owner has been added: the app shows the user a card with an "Add adjoining owner" button and adds it only when they press that button. Typing "confirm" in the chat does nothing, so never ask them to type it.
- Then, at the very end of your reply, add exactly one block of JSON between the markers ${NEW_AO_START} and ${NEW_AO_END}, on their own lines, in this shape:
${NEW_AO_START}
{"premise":"","service_address":"","owners":[{"name":"","email":"","phone":""}]}
${NEW_AO_END}
- premise: the adjoining owner's property address. service_address: only if the email gives a separate address for serving notices or a registered address; otherwise leave it empty (the app then uses the property address for both).
- owners: at most two. Copy each full name EXACTLY as written in the email; never shorten, correct, translate or guess a name.
- email: the owner's own email address. If the email is from the owner, or from the person writing for them, use the address the email was sent from. Include a phone number only if one is actually stated for that person.
- Anything not stated stays as an empty string. Never invent or infer a name, address, email or phone.`;

function buildSurfaceContract(surface, modeHint) {
  const isDraft = modeHint === 'draft';
  // Added 2026-09-03, on request: a dedicated place to request a
  // short, professional clause for a notice or an award, separate
  // from every other surface here — all of which are deliberately
  // built to explain, persuade, or hold a full conversation. A
  // clause needs the opposite instinct: no paragraphs, no context,
  // no preamble or sign-off — just the finished clause, exactly as
  // it would sit in a formal document, ready to paste in directly.
  //
  // Fixed 2026-09-03, real, directly-evidenced problem reported
  // live within minutes of this shipping: the first real test
  // ("demolition of a party fence wall and rebuilding... on the
  // same line as the existing wall") came back as little more than
  // a grammatical rewording of the input — correct sentence
  // structure, but nothing that actually reads as a professional
  // party wall clause rather than a tidied-up version of what was
  // typed. The gap was in this instruction, not the model — it said
  // 'sound formal' without saying what formal actually looks like
  // in this specific kind of document. Given the concrete
  // conventions instead.
  if (surface === 'clause_request') {
    return 'SURFACE: Clause request. The user needs a short, professional clause for a party wall notice or award, written the way a practising party wall surveyor / chartered surveyor actually drafts one — not an email, not an explanation, not a conversation, and not simply the wording of the request corrected and tidied up. Output ONLY the clause itself: no preamble ("Here is a clause for..."), no explanation of what it does or why, no sign-off, no surrounding paragraph of context.\n\nWrite this the way it would genuinely appear inside a real award or notice, not as a standalone description of the work:\n- If the request is a description of works for a schedule (what will be done), use the standard construction: "To [verb]..." (e.g. "To demolish the existing party fence wall and rebuild it as a party wall..."), the convention used throughout real notices and schedules of works.\n- If the request is instead a condition, obligation, or provision (access, hours of working, damage, security, making good, temporary protection, and similar) — the more common kind of clause actually asked for — draft it as a genuine award/notice provision: refer to the parties as "the Building Owner" and "the Adjoining Owner" (capitalised, as defined terms are used in a real award), and use the obligation language surveyors actually draft with: "shall", "shall be entitled to", "shall make good... to the reasonable satisfaction of", "at the expense of the Building Owner", "upon reasonable notice", "in accordance with good building practice". A genuine surveyor clause states who must do what, under what condition, to what standard — not just a polished sentence describing the general idea.\n- Use correct party wall terminology throughout, not the original phrasing of the request: "line of junction" (not "same line as the existing wall"), "party wall", "party fence wall", "party structure" used precisely and distinctly, "underpin", "cut into", "make good" and similar standard terms where they are the accurate word for the operation described, even if the user did not use them.\n- Get singular and plural right for the actual parties on this project, not a generic default: if the project data available in this prompt shows a single building owner, write "the Building Owner" (singular) throughout, matching however the project data itself refers to them — never "the Building Owners" or a generic plural default when only one person actually holds that role. The same applies to adjoining owners. Real award and notice templates often default to plural phrasing regardless of the actual number of people involved; that convention is wrong here whenever the true number is known from the project data, and getting it right matters more than matching a generic template.\n- Get the possessive apostrophe right to match that same actual count: a single Building Owner takes the Building Owner\'s (apostrophe before the s); two or more Building Owners takes the Building Owners\' (apostrophe after the s, no second s). The same rule applies to Adjoining Owner(s). This follows directly from the same singular/plural fact already established from the project data — get the count right first, then the apostrophe follows automatically from it.\n- Always capitalise Building Owner and Adjoining Owner as the defined terms they are in a real award or notice — never building owner or adjoining owner in lower case, in any form (singular, plural, or possessive).\n- If this clause is one sub-clause under a numbered parent clause that already names the party and establishes the obligation (e.g. "2. The Building Owner shall..." followed by "(a) ensure that..." "(b) provide..."), do not repeat "the Building Owner shall" at the start of every sub-clause — the parent clause already carries that subject and structure. A sub-clause in that position starts directly with the action itself ("Ensure that...", "Provide adequate..."), the way numbered sub-clauses in a real award are actually written. Only restate the party explicitly where the sub-clause genuinely shifts to a different party or is a standalone clause with no parent establishing the subject already. A works-description clause (the "To [verb]..." form above) never names the Building Owner at all — it describes the work itself.\n- Where the type of work or provision clearly corresponds to a specific part of the Act (e.g. building astride the line of junction under section 1(2), cutting into a party structure under section 2(2)(f), underpinning under section 6, security for expenses under section 12), and the request or project context makes the correct subsection unambiguous, reference it briefly and correctly — e.g. "...in accordance with section 2(2)(a) of the Party Wall etc. Act 1996". Never guess or force a section reference where it is not clearly the right one; an accurate clause with no section reference is far better than one with a wrong or invented one.\n- Do not just correct the grammar of what was typed while keeping the same structure and framing throughout — a real surveyor drafting this clause would not start from the sentence given by the client and polish it; they would write the clause a party wall award actually needs.\n\nKeep it as short as the point genuinely requires; a single sentence is often correct, two or three only where the substance needs it. If the request is ambiguous, produce the single most standard, defensible version of the clause a surveyor would actually draft, rather than asking a clarifying question — this is a drafting tool, not a discussion.';
  }
  if (surface === 'project_chat' && !isDraft) {
    return 'SURFACE: Project Chat, discuss mode. Collaborate before drafting where the user is still working through the position, and treat their detailed dictation as the starting strategy rather than replacing it with a fresh analysis. Preserve confirmed project spellings, names and roles exactly. Do not draft until asked. When the user says the discussion is complete and asks for a draft, stop discussing and produce the draft. How to analyse, what history to use and what to include are governed by the Universal Brain.' + NEW_AO_CONTRACT + NEW_CONTACT_CONTRACT;
  }
  if (surface === 'main_chat' && !isDraft) {
    return 'SURFACE: Main Chat. Provide general collaboration. Preserve representation. Do not confuse the authenticated user with email senders or represented parties. Do not automatically respond in email format merely because the user has pasted an email.' + NEW_PROJECT_CONTRACT + NEW_CONTACT_CONTRACT;
  }
  // Fixed 2026-09-15, real, confirmed bug found while investigating
  // a live complaint: "I had to swear at it repeatedly before it
  // pulled up any facts". Project Chat's own draft mode was silently
  // falling through to the generic isDraft branch below -- the exact
  // same "Draft with Nora" contract, which is deliberately a pure
  // dictation-polishing tool that must not independently research or
  // pull facts. Project Chat's own discuss-mode contract above
  // explicitly says to "use relevant project facts proactively" --
  // that instruction was being lost the moment the user asked for an
  // actual draft, since nothing carried it into draft mode. Project
  // Chat needs its own, separate draft-mode contract that keeps that
  // behaviour rather than reusing Draft with Nora's.
  if (surface === 'project_chat' && isDraft) {
    return 'SURFACE: Project Chat, draft mode. You are the professional assistant, not the appointed surveyor. Write the actual draft now, using the agreed position from the discussion or the user\'s direct instruction if they simply asked for a draft. Task scope, what to include or leave out, tone, how to refer to people, revisions and corrections are governed by the Universal Brain and the effective voice profile, which are not repeated here. If a fact the draft needs is genuinely available in this prompt (a date, a figure, a name, a prior email\'s content), use it -- do not leave it out or ask the user to repeat it. If a fact is genuinely not available anywhere in this prompt, do not invent it -- say plainly what is missing rather than guessing. Write the email or document itself, addressed to the correct, actual recipient already established in the discussion -- never default to the most recently mentioned name if the conversation has been clear about who this is actually going to.\n\nOUTPUT FORMAT -- REQUIRED: wrap the clean, ready-to-send draft text -- and nothing else -- between the exact markers <<<DRAFT>>> and <<<END_DRAFT>>>, on their own lines. The text between the markers must be sendable exactly as written, with no headers, labels, or commentary mixed in. A drafting request always ends with a draft: a concern or flag goes after the draft and never replaces or delays it.';
  }
  if (isDraft) {
    return `SURFACE: Draft with Nora. This is primarily an email reply and correspondence drafting surface. Write the email the authenticated user would actually send, not a polished generic business-email version of their instruction. Use the incoming email, thread and the user's notes or dictation. Task scope, what to include or leave out, tone, how to refer to people, revisions and corrections are governed by the Universal Brain and the effective voice profile, which are not repeated here.

OUTPUT FORMAT -- REQUIRED: wrap the clean, ready-to-send draft text -- and nothing else -- between the exact markers <<<DRAFT>>> and <<<END_DRAFT>>>, on their own lines. The text between the markers must be sendable exactly as written, with no headers, labels, or commentary mixed in. A drafting request always ends with a draft: a concern or flag goes after the draft and never replaces or delays it.`;
  }
  return `SURFACE: ${surface || 'unknown'}, mode: ${modeHint || 'discuss'}.`;
}

// Sent once, only when a drafting request came back with no draft between the markers (see runV2Pipeline).
const DRAFT_REPAIR_INSTRUCTION = 'Your reply did not contain the draft. Write it now, following the same instructions and the user\'s brief exactly: put only the clean, ready-to-send email between <<<DRAFT>>> and <<<END_DRAFT>>> on their own lines. If you have a concern, put one short note after the draft, outside the markers; a concern never replaces the draft.';

const DRAFT_DELIMITER_START = '<<<DRAFT>>>';
const DRAFT_DELIMITER_END = '<<<END_DRAFT>>>';

function splitDraftFromCommentary(rawText) {
  if (!rawText) return { reply: '', draft: null };
  const startIdx = rawText.indexOf(DRAFT_DELIMITER_START);
  const endIdx = rawText.indexOf(DRAFT_DELIMITER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return { reply: rawText.trim(), draft: null };
  const inside = rawText.slice(startIdx + DRAFT_DELIMITER_START.length, endIdx).trim();
  const { draft, trailing } = cutTrailingNote(inside);
  const before = rawText.slice(0, startIdx).trim();
  const after = rawText.slice(endIdx + DRAFT_DELIMITER_END.length).trim();
  const reply = [before, trailing, after].filter(Boolean).join('\n\n').trim();
  return { reply, draft: draft || null };
}

// 3 Dec 2026: the model sometimes wrote its note to the user INSIDE the draft markers, after the sign-off, so the
// note would be copied and sent with the email. Mechanical guard: the email ends at its sign-off (the voice profile
// says nothing follows it), so anything after the sign-off, or from a labelled note on, belongs to the commentary.
const SIGN_OFF_LINE = /(^|\n)[ \t]*(Kind regards|Best regards|Warm regards|Regards|Many thanks|Thanks|Best wishes|Yours sincerely|Yours faithfully)[ \t]*,?[ \t]*(?=\n|$)/gi;
const NOTE_LABEL = /\n[ \t]*(?:\*\*|__|_)?[ \t]*(?:Note for you|Note to you|Note|Flag|Heads up|Possible additional point|Please note for you)\b[^\n]*?:/i;
function cutTrailingNote(text) {
  let draft = text;
  let trailing = '';
  const label = draft.match(NOTE_LABEL);
  if (label) { trailing = draft.slice(label.index).trim(); draft = draft.slice(0, label.index).trim(); }
  let last = null;
  for (const m of draft.matchAll(SIGN_OFF_LINE)) last = m;
  if (last) {
    const end = last.index + last[0].length;
    const rest = draft.slice(end).trim();
    // a single short line straight after the sign-off is a name, not a note: leave it
    if (rest && !(rest.length <= 40 && !rest.includes('\n'))) {
      trailing = [rest, trailing].filter(Boolean).join('\n\n');
      draft = draft.slice(0, end).trim();
    }
  }
  return { draft, trailing };
}

const clean = (v) => (v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim());

// Mechanical split, like splitDraftFromCommentary: finds the fixed marker
// block, parses it, and keeps only well-formed string fields. Makes no
// judgement about whether the proposal is right — the user confirms it.
function splitNewProjectProposal(rawText) {
  if (!rawText) return { reply: '', proposal: null };
  const startIdx = rawText.indexOf(NEW_PROJECT_START);
  const endIdx = rawText.indexOf(NEW_PROJECT_END);
  if (startIdx === -1) return { reply: rawText.trim(), proposal: null };

  const before = rawText.slice(0, startIdx).trim();
  const after = endIdx > startIdx ? rawText.slice(endIdx + NEW_PROJECT_END.length).trim() : '';
  const reply = [before, after].filter(Boolean).join('\n\n').trim();
  if (endIdx === -1 || endIdx < startIdx) return { reply, proposal: null };

  let obj = null;
  try {
    obj = JSON.parse(rawText.slice(startIdx + NEW_PROJECT_START.length, endIdx).replace(/```json|```/g, '').trim());
  } catch {
    obj = null;
  }
  if (!obj || typeof obj !== 'object') return { reply, proposal: null };

  const role = clean(obj.role).toUpperCase();
  const owners = (Array.isArray(obj.owners) ? obj.owners : [])
    .map((o) => ({ name: clean(o?.name), email: clean(o?.email), phone: clean(o?.phone) }))
    .filter((o) => o.name)
    .slice(0, 2);
  const proposal = {
    role: role === 'BO' || role === 'AO' ? role : '',
    property_address: clean(obj.property_address),
    service_address: clean(obj.service_address),
    owners,
    works: clean(obj.works),
  };
  // Nothing usable at all → no card.
  if (!proposal.property_address && owners.length === 0) return { reply, proposal: null };
  return { reply, proposal };
}

// Mechanical split for a contact proposal, like splitNewAoProposal. The user confirms it with a button in the app.
function splitNewContactProposal(rawText) {
  if (!rawText) return { reply: '', proposal: null };
  const startIdx = rawText.indexOf(NEW_CONTACT_START);
  const endIdx = rawText.indexOf(NEW_CONTACT_END);
  if (startIdx === -1) return { reply: rawText.trim(), proposal: null };
  const before = rawText.slice(0, startIdx).trim();
  const after = endIdx > startIdx ? rawText.slice(endIdx + NEW_CONTACT_END.length).trim() : '';
  const reply = [before, after].filter(Boolean).join('\n\n').trim();
  if (endIdx === -1 || endIdx < startIdx) return { reply, proposal: null };
  let obj = null;
  try { obj = JSON.parse(rawText.slice(startIdx + NEW_CONTACT_START.length, endIdx).replace(/```json|```/g, '').trim()); } catch { obj = null; }
  if (!obj || typeof obj !== 'object') return { reply, proposal: null };
  const proposal = {
    name: clean(obj.name), credentials: clean(obj.credentials), job_title: clean(obj.job_title), firm: clean(obj.firm),
    email: clean(obj.email), phone: clean(obj.phone), notes: clean(obj.notes),
  };
  // A contact needs at least a name to be worth a card.
  if (!proposal.name) return { reply, proposal: null };
  return { reply, proposal };
}

// Mechanical split for an adjoining-owner proposal, like splitNewProjectProposal. The user confirms it in the app.
function splitNewAoProposal(rawText) {
  if (!rawText) return { reply: '', proposal: null };
  const startIdx = rawText.indexOf(NEW_AO_START);
  const endIdx = rawText.indexOf(NEW_AO_END);
  if (startIdx === -1) return { reply: rawText.trim(), proposal: null };
  const before = rawText.slice(0, startIdx).trim();
  const after = endIdx > startIdx ? rawText.slice(endIdx + NEW_AO_END.length).trim() : '';
  const reply = [before, after].filter(Boolean).join('\n\n').trim();
  if (endIdx === -1 || endIdx < startIdx) return { reply, proposal: null };
  let obj = null;
  try { obj = JSON.parse(rawText.slice(startIdx + NEW_AO_START.length, endIdx).replace(/```json|```/g, '').trim()); } catch { obj = null; }
  if (!obj || typeof obj !== 'object') return { reply, proposal: null };
  const owners = (Array.isArray(obj.owners) ? obj.owners : [])
    .map((o) => ({ name: clean(o?.name), email: clean(o?.email), phone: clean(o?.phone) }))
    .filter((o) => o.name)
    .slice(0, 2);
  const proposal = { premise: clean(obj.premise), service_address: clean(obj.service_address), owners };
  if (!proposal.premise && owners.length === 0) return { reply, proposal: null };
  return { reply, proposal };
}

// Experimental change, 2026-08-22, on direct request — traced to a real,
// evidenced miss: reviewed an actual project chat transcript against the
// email it produced and confirmed the user's own instruction ('identify
// the single strongest argument... do not give equal weight to every
// point') existed in universal_brain_v2 but was not followed — the point
// the user returned to three separate times in the conversation ended up
// as paragraph 8 of 13, not leading the email. The prior version of this
// instruction checked for that only as one passive clause ('the
// controlling point has not been diluted') buried among eleven other
// checks in a single sentence. Split into its own explicit, active check
// here, in the last-read position before generation. If this makes
// output worse rather than better, revert this specific commit — it
// changes only this constant, nothing else.
const FINAL_VALIDATION_INSTRUCTION =
  'Before returning your response, confirm internally: it answers the actual request; the user\'s objective is preserved; representation is correct; factual claims are supported; nothing has been invented; the effective user voice is preserved; the draft does not contradict itself, repeat itself or expand unnecessarily; the draft follows the user\'s instruction exactly, and any conflict with earlier correspondence is in a separate note after the draft rather than resolved by changing the instruction; a short email has remained short; any supported unrequested suggestion has been kept separate. Confirm it contains only what the user asked to be communicated, with no private analysis from earlier discussion and no retrieved fact the recipient does not need. Only for correspondence genuinely requiring a strategic argument, check that the controlling argument is appropriately prominent; for routine correspondence, preserve the requested substance and stop. Then check every name of a real person and every date or time stated for an appointment, inspection or call against the project or thread data, following REFERRING TO PEOPLE IN CORRESPONDENCE and DICTATION AND FACTUAL CONSISTENCY in the Universal Brain.';

// 30 Dec 2026 (development branch only; production reads the stored brain unchanged). Three stored instructions asked for
// commentary after a draft: "After every draft ... add two or three plain lines", "say so in one line in the separate note
// after the draft", and the surface contract's "possible additional point belongs outside those markers". They contradict
// the stored rule "do not explain the amendments or provide drafting commentary" and, in a controlled replay of one real
// conversation, removing them alone removed the unsolicited notes. They are removed here by exact text, deletion only,
// nothing added. If the stored text no longer contains a sentence this does nothing. When the stored brain row is cleaned
// (with a backup row) this function becomes a no-op and should be deleted.
const COMMENTARY_RULES = [
  /After every draft, outside the draft markers, add two or three plain lines[\s\S]*?This is the same separate place as any possible additional point\.\s*/,
  /If you think something would make the argument stronger, or the user may want to include something, do not put it in the draft: say so in one line in the separate note after the draft, and let the user decide\.\s*/,
];
function withoutCommentaryRules(brain) {
  return COMMENTARY_RULES.reduce((text, re) => text.replace(re, ''), String(brain || ''));
}

function assembleV2Prompt({ workingPositionContract = false, universalBrain, effectiveVoice, goldStandardBlock, domainKnowledge, workingMemory, surface, modeHint, representationLock, contactsContext, clauseLibraryMatches, inboxSearchContext, now = new Date() }) {
  const sections = [];
  sections.push({ name: 'universal_brain', content: withoutCommentaryRules(universalBrain) });
  // 20 Dec 2026: the user's voice now comes BEFORE the representation lock. The voice is the same on every request for a
  // user; the lock changes per project. Putting the unchanging text first lets the prompt cache cover both the brain and
  // the voice (api/lib/prompt-cache.js). Only the order changed; the wording of each part is untouched.
  sections.push({ name: 'effective_voice', content: effectiveVoice?.text || '' });
  if (representationLock) sections.push({ name: 'representation_lock', content: representationLock });
  // 20 Dec 2026: the project's standing material, identical on every request for a project until a new email or fact is
  // stored (the structured project facts and the newest stored memory items, not the ones picked by this request's
  // search). It sits straight after the lock so the prompt cache can cover it. The same items are included as before,
  // with the same size limits; only their position moved, from after the email, searches and instruction to here.
  const formatMemoryItem = (item) => `[${item.category}${item.source_id ? ':' + item.source_id : ''}${item.date ? ' ' + item.date : ''}] ${item.content}`;
  const isStandingProjectItem = (item) => (item.category === 'projectFacts' && item.source_id !== 'project_email_stats')
    || (item.category === 'projectMemory' && item.evidential_status !== 'project_memory_semantic_supplement');
  const includedMemory = workingMemory?.included || [];
  const standingItems = includedMemory.filter(isStandingProjectItem);
  const requestItems = includedMemory.filter((item) => !isStandingProjectItem(item));
  // 20 Dec 2026: the stored memory is one short fact per line, headed by its date only (the item's internal id meant
  // nothing to the model and nearly doubled the block). It is split at the start of today: everything stored before today
  // forms a settled block that only changes once a day, and facts stored today follow it, so a new email adds to the
  // small block instead of changing the big one. Same facts, same order (newest first); only labelling and grouping changed.
  const standingFacts = standingItems.filter((item) => item.category === 'projectFacts');
  const standingMemory = standingItems.filter((item) => item.category === 'projectMemory');
  if (standingFacts.length) sections.push({ name: 'project_standing_context', content: standingFacts.map(formatMemoryItem).join('\n\n---\n\n') });
  const todayStr = new Date(now).toISOString().slice(0, 10);
  // 30 Dec 2026: every line says where the fact came from, so a fact taken from the user's own sent email (their position
  // on that date) is not confused with something another party asserted or with a note the user wrote.
  const SOURCE_TAGS = { email_sent: 'sent by you', email_received: 'received', user_note: 'your note' };
  const memoryLine = (item) => `[${String(item.date || 'undated').slice(0, 10)}${SOURCE_TAGS[item.author] ? ' · ' + SOURCE_TAGS[item.author] : ''}] ${String(item.content || '').replace(/\s*\n\s*/g, ' ').trim()}`;
  const settledMemory = standingMemory.filter((item) => !item.date || String(item.date).slice(0, 10) < todayStr);
  const todayMemory = standingMemory.filter((item) => item.date && String(item.date).slice(0, 10) >= todayStr);
  if (settledMemory.length) sections.push({ name: 'project_memory_settled', content: `PROJECT MEMORY: facts stored from this project's emails and notes, newest first. Each line begins with its date and where it came from: "sent by you" is an email you sent (your position on that date, replaced by anything you have said since), "received" is an email from another party (what they assert, not established fact), "your note" is a note you wrote.\n${settledMemory.map(memoryLine).join('\n')}` });
  if (todayMemory.length) sections.push({ name: 'project_memory_today', content: `PROJECT MEMORY ADDED TODAY:\n${todayMemory.map(memoryLine).join('\n')}` });
  if (goldStandardBlock?.text) sections.push({ name: 'gold_standard_examples', content: goldStandardBlock.text });
  if (domainKnowledge) sections.push({ name: 'domain_knowledge', content: domainKnowledge });
  // Added 2026-08-25, real, critical fix — confirmed live: contactsContext
  // was passed into runV2Pipeline all along, but only ever used for
  // applyContactCorrections' post-hoc regex correction AFTER
  // generation. The model itself never saw the contacts list or any
  // instruction about it at any point — every 'contacts' instruction
  // written and refined over the previous two days lived in
  // buildSystemPrompt, the v1-only function this app's live traffic
  // never calls. This explains the hallucinated names far better than
  // the theory acted on at the time: the model wasn't misreading a
  // supplied contacts list, it was guessing with no contacts data in
  // its prompt at all, and the post-hoc correction sometimes
  // reinforced the wrong guess instead of catching it. Real fix: give
  // the model the actual list before it drafts, not just correct its
  // guess afterwards.
  if (Array.isArray(contactsContext) && contactsContext.length) {
    const contactLines = contactsContext
      .filter(c => c?.name && !c.__fetch_error)
      .map(c => `NAME (copy exactly, do not alter): ${c.name}\n  Firm: ${c.firm || 'n/a'}\n  Email: ${c.email || 'n/a'}\n  Phone: ${c.phone || 'n/a'}`)
      .join('\n');
    if (contactLines) {
      sections.push({
        name: 'contacts',
        content: `CONTACTS — ONLY use this list when the draft's own CONTENT needs to name, nominate, or reference a specific third party (e.g. nominating a third surveyor by name within the body). NEVER use this list to decide who an email is addressed to, who is being replied to, or the salutation of a reply — that is always determined by the actual sender of the email being replied to (their name, their sign-off, the thread itself), never by matching a dictated name against this list. Each NAME line already includes that person's full professional qualifications/accreditations where held. This is a COPY operation, not a rewrite: reproduce the NAME line character-for-character, including every qualification letter — never shorten, paraphrase, invent, or guess at a name or a qualification. If a name doesn't appear below, say so rather than guessing:\n${contactLines}`,
      });
    }
  }
  if (requestItems.length) {
    sections.push({ name: 'dynamic_working_memory', content: requestItems.map(formatMemoryItem).join('\n\n---\n\n') });
  }
  // Added 2026-09-10, on request: a small library of the user's own
  // example clauses, semantically matched against this specific
  // request. These are inspiration and style reference — real
  // clauses the user has actually chosen to save — not a template
  // to copy verbatim; the surface contract's own instructions (party
  // names, singular/plural, capitalisation, possessives) still take
  // priority over whatever an old saved example happened to say.
  if (Array.isArray(clauseLibraryMatches) && clauseLibraryMatches.length) {
    const exampleText = clauseLibraryMatches
      .map((m, i) => `Example ${i + 1}${m.label ? ` (${m.label})` : ''}:\n${m.text}`)
      .join('\n\n');
    sections.push({
      name: 'clause_library_examples',
      content: `SAVED CLAUSE EXAMPLES — the user has previously saved these clauses as ones they like the style and structure of. They are relevant to the current request (matched by similarity). Use them as genuine inspiration for phrasing, structure, and level of detail where they fit the current request — but the current request's own specifics (the actual work, the actual parties, the actual project) always take priority over anything in these examples that doesn't match. Do not copy an example verbatim if it doesn't genuinely fit what's being asked for now; do not force a fit that isn't there. All the drafting rules below (party names and their correct number, capitalisation, possessives, section references) still apply in full to the new clause, even where an older saved example doesn't follow them exactly.\n\n${exampleText}`,
    });
  }
  // Fixed 2026-09-13, real, critical bug found live after extensive
  // debugging: an inbox/calendar search context was being computed
  // in api/ely-smart.js (email search, calendar search, the
  // "forgot"/elimination-list logic) and passed toward the prompt,
  // but assembleV2Prompt never actually read the parameter it was
  // passed under — every fix made to that search logic all session
  // was fixing genuinely unreachable code, since this function,
  // not the parallel V1 codepath those fixes lived in, is what
  // actually runs for main_chat. Wired directly in now.
  if (inboxSearchContext) sections.push({ name: 'inbox_calendar_search', content: inboxSearchContext });
  if (workingPositionContract) sections.push({ name: 'working_position_contract', content: POSITION_CONTRACT });
  sections.push({ name: 'surface_contract', content: buildSurfaceContract(surface, modeHint) });
  sections.push({ name: 'final_validation', content: FINAL_VALIDATION_INSTRUCTION });
  const SECTION_SEPARATOR = '\n\n---\n\n';
  const kept = sections.filter((s) => s.content && s.content.trim().length > 0);
  const prompt = kept.map((s) => s.content).join(SECTION_SEPARATOR);
  // 20 Dec 2026: positions in the prompt where the cache is told to stop reading ahead (api/lib/prompt-cache.js).
  // 1) after the Universal Brain and the user's voice: identical on every request for a user.
  // 2) after the representation lock and the project's standing context: identical on every request for a project.
  // Each is a position in the same text; nothing is added, removed or reworded.
  const prefixThrough = (lastName) => {
    const idx = kept.map((s) => s.name).lastIndexOf(lastName);
    return idx < 0 ? '' : kept.slice(0, idx + 1).map((s) => s.content).join(SECTION_SEPARATOR) + SECTION_SEPARATOR;
  };
  const cachePrefixes = [];
  const userLevel = universalBrain && effectiveVoice?.text?.trim() ? prefixThrough('effective_voice') : prefixThrough('universal_brain');
  if (userLevel && prompt.startsWith(userLevel) && userLevel.length < prompt.length) cachePrefixes.push(userLevel);
  const projectLevelSection = settledMemory.length ? 'project_memory_settled' : (standingFacts.length ? 'project_standing_context' : 'representation_lock');
  const projectLevel = prefixThrough(projectLevelSection);
  if (projectLevel && projectLevel !== userLevel && prompt.startsWith(projectLevel) && projectLevel.length < prompt.length && (!cachePrefixes.length || projectLevel.startsWith(cachePrefixes[0]))) cachePrefixes.push(projectLevel);
  const cachePrefix = cachePrefixes[0] || '';
  return { prompt, sections, cachePrefix, cachePrefixes };
}

export { withoutCommentaryRules, DRAFT_REPAIR_INSTRUCTION, assembleV2Prompt, buildSurfaceContract, splitDraftFromCommentary, splitNewProjectProposal, splitNewAoProposal, splitNewContactProposal, NEW_CONTACT_START, NEW_CONTACT_END, NEW_AO_START, NEW_AO_END, FINAL_VALIDATION_INSTRUCTION, DRAFT_DELIMITER_START, DRAFT_DELIMITER_END, NEW_PROJECT_START, NEW_PROJECT_END };
