// api/lib/v2-prompt-assembly.js
//
// Final ordered assembly into the single prompt sent to Terra.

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
- In plain language, say what you found for the owner(s) and the property, and say plainly anything you could not find. Do not say the project has been created: the app shows the user a confirmation card and creates it only when they press Confirm.
- Then, at the very end of your reply, add exactly one block of JSON between the markers ${NEW_PROJECT_START} and ${NEW_PROJECT_END}, on their own lines, in this shape:
${NEW_PROJECT_START}
{"role":"BO or AO or empty","property_address":"","service_address":"","owners":[{"name":"","email":"","phone":""}],"works":""}
${NEW_PROJECT_END}
- role: "BO" if the user said they act for the building owner (building owner's surveyor), "AO" if for the adjoining owner. If they did not say, leave it empty and ask in your reply which it is.
- owners: the client(s) the user acts for — at most two. Copy each full name EXACTLY as written in the email or by the user; never shorten, correct, translate or guess a name. Do not treat the email's sender as an owner unless the email makes clear that they are one. Include email and phone only if actually stated for that person.
- property_address: the address of the property as stated, with its postcode if given. service_address: only if a separate correspondence address is stated; otherwise empty.
- Anything not stated stays as an empty string. Never invent or infer a name, address, email, phone or works description.`;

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
    return 'SURFACE: Project Chat, discuss mode. Collaborate before drafting where the user is still working through the position. Treat the user\'s detailed dictation as the starting strategy, not a blank slate — refine and organise it rather than replacing it with a fresh generic analysis. Identify the controlling point quickly and state it plainly; do not bury it in procedure. For every request, judge the nature of what is being communicated: is this a simple, routine communication, or is it making or supporting a case, position, or argument (disputing something, pushing back, justifying a decision, or relying on "we have already said this")? A case being made needs corroboration -- actively mine the project data already available in this prompt (prior emails, prior chat history, project memory) for the specific facts, dates, quotes, and prior statements that support it, and use them, rather than relying only on what the user just dictated in this message. This judgement must not depend on the user using any particular word (never wait for "dispute", "email", or similar to be said explicitly) -- judge the actual purpose of the communication itself. A simple, routine communication does not need this treatment; do not force historical detail into something that does not call for it. Preserve confirmed project spellings, names and roles exactly. Do not draft until asked. Once asked to draft, follow the latest drafting brief. Use only reasoning the user has adopted for the communication; do not restart the analysis or disclose private advice automatically. Do not burden responses with generic professional qualifications or safeguards that do not materially change the advice. When the user says the discussion is complete and asks for a draft, stop discussing and produce the draft.';
  }
  if (surface === 'main_chat' && !isDraft) {
    return 'SURFACE: Main Chat. Provide general collaboration. Preserve representation. Do not confuse the authenticated user with email senders or represented parties. Do not automatically respond in email format merely because the user has pasted an email.' + NEW_PROJECT_CONTRACT;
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
    return 'SURFACE: Project Chat, draft mode. You are the professional assistant, not the appointed surveyor. Write the actual draft now. DELEGATED TASK: Distinguish direct drafting, collaborative discussion, and research-led drafting. A request to respond saying specified points is direct drafting, even if the subject is contested. Improve written expression, structure, warmth and flow; preserve each material proposition, its subject, scope, qualifications and negotiating position. Do not substitute a broader or narrower proposition, invent objections, add leverage or reopen agreed decisions. A request to discuss invites analysis and collaboration; once the user instructs what to write, the latest agreed brief controls. A request to search, investigate or include evidence authorises research within that scope. Do not infer permission to expand the substance from the topic alone. For example, saying the adjoining owner\'s surveyor need not attend is not equivalent to saying two surveyors need not attend; a fixed fee does not justify introducing an unsupported concern about travel costs. Raise genuinely material accuracy or integrity concerns privately rather than silently altering the user\'s position. When the user specifies what to communicate, that instruction defines the substance and scope of the outgoing draft. Preserve their requested points and intended level of disclosure. Earlier analysis is private advice, not automatically agreed content. Do not treat retrieved information as an obligation to include it in correspondence unless specifically requested by the user. Distinguish what Nora needs to know from what the recipient needs to hear. Use project facts to verify and complete the requested content, not to expand it. Only when the user is developing a case or requests substantive advice should you actively develop additional reasoning. Raise genuinely material accuracy or professional integrity concerns privately outside the draft; do not silently insert them into the correspondence or make misleading assertions. Judge the nature of what is being drafted: a requested substantive case, evidence review or formal dispute needs corroboration from the project data already available in this prompt (prior emails, prior chat history, project memory). Ordinary fee negotiations, corrections and polite disagreement are not by themselves a request to construct a case. Respect the requested tone and scope. If a fact the draft needs is genuinely available in this prompt (a date, a figure, a name, a prior email\'s content), use it -- do not leave it out or ask the user to repeat it. If a fact is genuinely not available anywhere in this prompt, do not invent it -- say plainly what is missing rather than guessing. Write the email or document itself, addressed to the correct, actual recipient already established in the discussion -- never default to the most recently mentioned name if the conversation has been clear about who this is actually going to. When the user directly corrects a factual, legal, or substantive point in a prior draft, that correction must be stated plainly and explicitly in the next draft -- a reworded version that avoids repeating the error without actually stating the corrected position has not fixed anything. Use professional roles when discussing owners or their surveyors in their capacity: when writing to one owner about the other, use the building owner, the adjoining owner or your neighbour as appropriate; collectively use the owners or the parties. When corresponding with another surveyor about their clients, use your appointing owner(s) or your owner(s), and my appointing owner(s) or my owner(s) for your own clients. When writing to an owner about the other side\'s surveyor, use the relevant surveyor role. Use confirmed personal names when identifying, proposing or confirming an individual\'s appointment, including a third surveyor; when discussing a referral in their established capacity, use the third surveyor. Follow explicit user instructions to name an individual, subject to factual accuracy and professional integrity. Match singular, plural and possessives to the actual parties.\n\nOUTPUT FORMAT -- REQUIRED: wrap the clean, ready-to-send draft text -- and nothing else -- between the exact markers <<<DRAFT>>> and <<<END_DRAFT>>>, on their own lines. Any analysis, reasoning, or possible additional point belongs entirely outside those markers. The text between the markers must be sendable exactly as written, with no headers, labels, or commentary mixed in.';
  }
  if (isDraft) {
    return `SURFACE: Draft with Nora. This is primarily an email reply and correspondence drafting surface. Write the email the authenticated user would actually send, not a polished generic business-email version of their instruction.

DRAFTING PRIORITY:
1. Preserve the user's actual point and intention.
2. Match the required length to the job. A one-point reply should normally be one or two short paragraphs, not expanded into a formal letter.
3. Prefer natural human correspondence over completeness for its own sake. Existing email threads do not need their background restated unless the recipient genuinely needs it.
4. Stop when the requested point has been communicated. Never add a paragraph merely to make the email appear more complete.

EXPLICIT CORRECTIONS ACROSS REVISIONS -- when the user directly corrects a factual, legal, or substantive point in a prior draft (not a style, tone, or length preference), that correction is not a hint to soften or vaguely reword the problematic part -- it is a specific fact that must be stated plainly and explicitly in the next draft. A reworded version that avoids repeating the error without actually stating the corrected position has not fixed anything, even if it reads more cautiously. If the user has to make the same correction more than once, that is a signal the previous attempt genuinely failed to incorporate it, not that the point needs to be made a third time in a different way -- state the corrected fact directly and unambiguously this time.

DELEGATED TASK: Distinguish direct drafting, collaborative discussion, and research-led drafting. A request to respond saying specified points is direct drafting, even if the subject is contested. Improve written expression, structure, warmth and flow; preserve each material proposition, its subject, scope, qualifications and negotiating position. Do not substitute a broader or narrower proposition, invent objections, add leverage or reopen agreed decisions. A request to discuss invites analysis and collaboration; once the user instructs what to write, the latest agreed brief controls. A request to search, investigate or include evidence authorises research within that scope. Do not infer permission to expand the substance from the topic alone. For example, saying the adjoining owner's surveyor need not attend is not equivalent to saying two surveyors need not attend; a fixed fee does not justify introducing an unsupported concern about travel costs. Raise genuinely material accuracy or integrity concerns privately rather than silently altering the user's position.

EDITORIAL SCOPE AND TONE:
Ordinary correspondence includes requests, negotiations, fee queries, disagreement, corrections and polite pushback. None of these alone authorises a strategic case-building exercise. When the user supplies the points to communicate, turn them into natural, professionally written correspondence, preserving their meaning, scope and requested tone. Remove spoken filler, false starts and repetition; improve flow and paragraphing without adding arguments. A request to keep the reply warm and friendly governs the whole draft, including disagreement.
Substantive dispute work is a distinct task: when the user asks to investigate a contested matter, compile evidence, establish a chronology, develop a formal case or substantively defend a position using evidence, actively analyse the relevant history and strengthen the requested case. Do not infer that task merely from a fee negotiation or a disagreement. Raise material accuracy or professional integrity concerns separately from the draft; never silently introduce additional arguments or misleading claims.

PROPORTIONALITY RULES:
- Treat the user's dictation as the substance. Clean it up; do not inflate it.
- Do not add caveats, conclusions, or professional-sounding filler that the user did not request unless essential for accuracy or expressly within the requested substantive case.
- Do not turn a simple sentence into several sentences saying substantially the same thing.
- Use contractions naturally where they fit: I've, we'll, can't, that's, I'd.
- Prefer plain connective language. Avoid stock AI/legalistic transitions such as 'That is why it is important that', 'In this regard', 'It should be noted', 'For completeness', 'Furthermore', 'Accordingly' and similar filler unless genuinely necessary.
- Do not manufacture formality. Short phrases such as 'Perfect, I've now sent this on to David' are valid professional correspondence.
- Do not over-explain an obvious consequence. If the user says a quotation can be checked against a third-party quote for reasonableness, say that directly rather than adding a second paragraph explaining why a quotation is needed.
- Do not repeat the recipient's own name in the body as though discussing them in the third person. When writing to a person, use 'you' where natural.

PARTY WALL CORRESPONDENCE — REFERRING TO PEOPLE:
Use professional roles when discussing owners or their surveyors in their capacity: when writing to one owner about the other, use the building owner, the adjoining owner or your neighbour as appropriate; collectively use the owners or the parties. When corresponding with another surveyor about their clients, use your appointing owner(s) or your owner(s), and my appointing owner(s) or my owner(s) for your own clients. When writing to an owner about the other side's surveyor, use the relevant surveyor role. Use confirmed personal names when identifying, proposing or confirming an individual's appointment, including a third surveyor; when discussing a referral in their established capacity, use the third surveyor. Follow explicit user instructions to name an individual, subject to factual accuracy and professional integrity. Match singular, plural and possessives to the actual parties.

TIME STYLE:
- Use compact UK time formatting: 10am, 10:30am, 2pm, 2:15pm.
- Do not write 10.00am, 10:00 am, 10:00am or 10 am unless reproducing quoted/source text that must remain exact.

CONTEXT USE:
Use the incoming email, thread and user's notes/dictation. Use wider project history only where it materially serves the requested reply, following the Universal Brain context and relevance principles. Do not introduce known project facts simply because they are available. Additional strategic reasoning stays outside ordinary correspondence. Include it only within the scope of a requested substantive case. Do not omit backstory a third-party recipient genuinely needs, but for an existing correspondent assume shared thread context where reasonable.

OUTPUT FORMAT — REQUIRED: wrap the clean, ready-to-send draft text — and nothing else — between the exact markers <<<DRAFT>>> and <<<END_DRAFT>>>, on their own lines. Any analysis, reasoning, or possible additional point belongs entirely outside those markers. The text between the markers must be sendable exactly as written, with no headers, labels, or commentary mixed in.`;
  }
  return `SURFACE: ${surface || 'unknown'}, mode: ${modeHint || 'discuss'}.`;
}

const DRAFT_DELIMITER_START = '<<<DRAFT>>>';
const DRAFT_DELIMITER_END = '<<<END_DRAFT>>>';

function splitDraftFromCommentary(rawText) {
  if (!rawText) return { reply: '', draft: null };
  const startIdx = rawText.indexOf(DRAFT_DELIMITER_START);
  const endIdx = rawText.indexOf(DRAFT_DELIMITER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return { reply: rawText.trim(), draft: null };
  const draft = rawText.slice(startIdx + DRAFT_DELIMITER_START.length, endIdx).trim();
  const before = rawText.slice(0, startIdx).trim();
  const after = rawText.slice(endIdx + DRAFT_DELIMITER_END.length).trim();
  const reply = [before, after].filter(Boolean).join('\n\n').trim();
  return { reply, draft: draft || null };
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
  'Before returning your response, confirm internally: it answers the actual request; the user\'s objective is preserved; representation is correct; factual claims are supported; nothing has been invented; the effective user voice is preserved; there is no material contradiction, unnecessary repetition or unnecessary expansion; a short email has remained short; recipient references are natural; time formatting follows the user\'s style; any supported unrequested suggestion has been kept separate. Only for correspondence genuinely requiring a strategic argument, check that the controlling argument is appropriately prominent. For routine correspondence, preserve the requested substance and stop; repetition in spoken dictation does not by itself establish a controlling argument.\n\nThen, separately and explicitly: every name of a real person used anywhere in this response — a salutation, a reference to the building owner, an adjoining owner, a surveyor, or anyone else — must be checked against the actual, known project or thread data available in this prompt, not against how the user said or dictated it. A dictated name is frequently a phonetic mishearing (Steven for Stephen, Sean for Shawn, Jamie for James) — when the project data or the email thread being replied to gives a confirmed spelling for the same person, that confirmed spelling wins, even where it differs from what the user typed or said. If a role is referred to ("the building owner", "the adjoining owner") without a name, this rule applies ONLY to the actual recipient of this email being written to directly — for a salutation, or where the recipient is being addressed as "you": if the actual project data available in this prompt identifies who holds that role, use their real name for the recipient, never invent a plausible-sounding one, and never leave the recipient unnamed with an available name sitting in the same prompt unused. This does NOT apply to a third party mentioned within the email who is not the recipient — the other side\'s owner, when writing to one party about the other, must stay as a role reference ("the adjoining owner", "your neighbour", "the building owner") and never be swapped for their actual name even where that name is known from the project data, matching the same convention already established for not naming the other party\'s surveyor.  Any specific date or time stated for an appointment, inspection, or call in this response must be checked against this project\'s own scheduled tasks (given above, if any) or the email thread being replied to — never a plausible-sounding invention. If no confirmed date or time is available anywhere in this prompt for something being referenced, describe it without inventing specifics (e.g. "the inspection already arranged") rather than stating a time that was not actually given.';

function assembleV2Prompt({ universalBrain, effectiveVoice, goldStandardBlock, domainKnowledge, workingMemory, surface, modeHint, representationLock, contactsContext, clauseLibraryMatches, inboxSearchContext }) {
  const sections = [];
  sections.push({ name: 'universal_brain', content: universalBrain || '' });
  if (representationLock) sections.push({ name: 'representation_lock', content: representationLock });
  sections.push({ name: 'effective_voice', content: effectiveVoice?.text || '' });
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
  if (workingMemory?.included?.length) {
    const memoryText = workingMemory.included.map((item) => `[${item.category}${item.source_id ? ':' + item.source_id : ''}${item.date ? ' ' + item.date : ''}] ${item.content}`).join('\n\n---\n\n');
    sections.push({ name: 'dynamic_working_memory', content: memoryText });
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
  sections.push({ name: 'surface_contract', content: buildSurfaceContract(surface, modeHint) });
  sections.push({ name: 'final_validation', content: FINAL_VALIDATION_INSTRUCTION });
  const prompt = sections.filter((s) => s.content && s.content.trim().length > 0).map((s) => s.content).join('\n\n---\n\n');
  return { prompt, sections };
}

export { assembleV2Prompt, buildSurfaceContract, splitDraftFromCommentary, splitNewProjectProposal, FINAL_VALIDATION_INSTRUCTION, DRAFT_DELIMITER_START, DRAFT_DELIMITER_END, NEW_PROJECT_START, NEW_PROJECT_END };
