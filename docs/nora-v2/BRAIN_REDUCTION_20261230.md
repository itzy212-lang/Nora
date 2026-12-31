# Universal Brain reduction, 30 Dec 2026

Candidate row: `ai_instruction_sets.name = 'universal_brain_v2_candidate_20261230'` (inactive). Built from `universal_brain_v2` (45,713 characters) by deletion and conflict wording only. The candidate is 43,574 characters. The live row was not changed. Authority: the owner, 30 Dec 2026, to remove genuinely redundant and contradictory instructions on the development branch, preserving unique professional knowledge and behaviour.

Test used for each rule: is it **duplicated** (said elsewhere, same effect), does it **conflict** (another rule or the user's evidence says the opposite), or is it **unique** professional knowledge or behaviour (kept).

| # | Section | Change | Class | Reason |
|---|---|---|---|---|
| 1 | Transforming dictation | Deleted "After every draft, outside the draft markers, add two or three plain lines…" (through "…any possible additional point.") | Conflict | Told the model to add notes after every draft; the same brain says "do not explain the amendments or provide drafting commentary". Removing it alone removed the unsolicited notes in a controlled replay. |
| 2 | How you add value | Deleted "If you think something would make the argument stronger… say so in one line in the separate note after the draft…" | Conflict | Second standing invitation to add commentary after a draft. |
| 3 | Transforming dictation | Deleted "If the user made three points, the draft makes three points, and it should be about as long as the user's own message would be." | Conflict | Ties length to the volume of dictation; the proportionality section says length follows purpose and a short message stays short. |
| 4 | Working draft continuity | Deleted "— as originally identified per CONCISE PROFESSIONAL REASONING STANDARD when the Working Draft was first constructed, not re-derived now" | Conflict | Pins the controlling argument to the first draft. The user changes which argument leads (09:47 to 09:56 on 30 Dec); the identification was also silent and never recorded. The working position now records it. |
| 5 | Working draft continuity | "becomes the authoritative baseline" changed to "becomes the baseline… (the user's words and the working position, not the draft, remain the authority for what the correspondence says)" | Conflict | A draft must never outrank the discussion that produced it. |
| 6 | Working draft continuity | Deleted the paragraph "When revising an accepted Working Draft, preserve… the agreed strategic architecture…" | Duplicate | Restates the preceding paragraph (strategic narrative) and the preserve list (prominence, framing). |
| 7 | Working draft continuity | Deleted "Do not regenerate an entirely new draft simply because the user requests a local amendment…" | Duplicate | Repeats the section's opening principle ("preserve first, amend second") and the per-turn amendment rule. |
| 8 | Working draft continuity | Deleted the nine-question "silently check" paragraph | Duplicate | Each question restates the preserve list or the amendment instruction, or REPRESENTATION AND LIABILITY DISCIPLINE (admissions). |
| 9 | Delegated correspondence authority | Added "raise each flag once, and do not repeat it on later drafts in the conversation unless something has changed" | Conflict | The flag for an unanswered point in the incoming email appeared on every draft, including after the user said not to explain. Item 1 had carried the only "say it once". |
| 10 | Correspondence judgement | Deleted the second "Do not treat retrieved information as an obligation to include it… unless specifically requested to do so by the user." | Duplicate | Same sentence is in CONTEXT AND RECIPIENT RELEVANCE. |
| 11 | Strategic draft construction | Deleted the index paragraph "WORKING DRAFT CONTINUITY, REPRESENTATION AND LIABILITY DISCIPLINE and STRATEGIC DRAFT CONSTRUCTION, together with…" | Duplicate | Cross-reference only; adds no behaviour. |
| 12 | Concise professional reasoning standard | "must be preserved, not re-derived" changed to "are preserved unless the user changes them"; removed "that is exactly the behaviour WORKING DRAFT CONTINUITY exists to prevent" | Conflict | Treated the first draft's argument as fixed even when the user re-ranks. |
| 13 | Collaborative briefing model | "original briefing" changed to "current objective: the position they have most recently told you, which replaces an earlier briefing wherever they have changed their mind"; drift check now applies to Nora's own contributions | Conflict | Instructed Nora to re-anchor to the original briefing, which pulls against a user who changes their mind. |
| 14 | New section | AUTHORITY OF WHAT YOU ARE GIVEN (before Working draft continuity): the user's latest words control; a sent email shows a past position; a received email shows an assertion; a draft is output, not a source of positions | New (required) | The brain's authority order covered facts only. Sent emails outranked live instructions in the 30 Dec morning chat. Labels in the evidence carry the same ranking. |

Also changed in code (not in the stored row): the draft surface contract no longer says "Any analysis, reasoning, or possible additional point belongs entirely outside those markers" (a third commentary invitation); the final validation instruction no longer says "any supported unrequested suggestion has been kept separate".

## Reviewed and kept (unique professional knowledge or behaviour)

Identity and expertise; discuss versus draft; transforming dictation (all craft rules); universal anti-invention; factual accuracy; representation and liability discipline; the conflict-handling rule (write what the user instructed, flag the conflict after); context and recipient relevance; referring to people; correspondence judgement and proportionality; strategic draft construction; the concise professional reasoning standard (its method); the Olivia worked example; professional expertise; the rest of the collaborative briefing model; controlling-point reasoning; project-fact materiality; source communication analysis; dictation and factual consistency (including section-reference reading); dispute authority.

## Not decided here, for review

- The Olivia worked example (about 1,000 characters) is an illustration of an earlier matter. It is labelled "not a universal rule". It was kept because it carries a distinction (controlling fact versus supporting reinforcement) that has no other statement in the brain.
- The conflict-handling rule and the "flag once" rule still permit one flag after a draft. If notes still appear, the remedy is to remove the flag clauses, not add a new instruction.
- The effect of this reduction on drafting has not been measured with the model. Only the commentary deletions (1, 2, and the contract sentence) have been tested, in one conversation.

## Promotion at merge

1. Save `universal_brain_v2` to `universal_brain_v2_backup_<date>` (inactive).
2. Copy the candidate's `system_prompt` into `universal_brain_v2`.
3. Done 31 Dec 2026: `loadV2Sources` is a single lookup again and `withoutCommentaryRules` is deleted.
4. Rollback: restore the backup row.

If `universal_brain_v2` is edited before the merge, repeat the build from the new text.

## Promotion record (31 Dec 2026)

Restore point: `universal_brain_v2_backup_20261231` (inactive, 45,713 chars, identical to the previous live `universal_brain_v2`, md5 75bf5818…). The live row now holds the candidate text (43,574 chars, md5 e0cb27e5…). The candidate row is kept.

Roll back the brain: `update ai_instruction_sets set system_prompt = (select system_prompt from ai_instruction_sets where name='universal_brain_v2_backup_20261231') where name='universal_brain_v2' and active;` The code before the merge is main commit `2682fd61`; reverting the merge commit restores it.
