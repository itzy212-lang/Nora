# NORA V2 — OPERATING SYSTEM

Status: constitutional document. This is the authoritative record of how Nora V2 is structured and why. Read this before making any behavioural, prompt, retrieval, memory, reasoning, or assembly change to Nora — code implements this document; this document is not merely a description of the code.

---

## 1. Runtime architecture

1. Operating System — resolves task, surface, representation, context requirements.
2. Universal Brain — loaded unconditionally.
3. Default Voice Profile — loaded unconditionally, as the voice floor.
4. Authenticated User Brain — overrides or extends the Default Voice Profile where a user-specific record exists.
5. Dynamic Working Memory — assembled fresh per request, before generation.
6. Current request and conversation.
7. One GPT-5.6 Terra call.
8. Concise final validation.

Execution flow: request → Operating System resolves task/surface/representation/context requirements → Universal Brain loaded → Default Voice Profile loaded → User Brain overrides/extends where configured → Dynamic Working Memory assembled → Terra reasons and responds once → concise validation → response returned.

## 2. Component ownership — one owner per responsibility

| Component | Owns |
|---|---|
| Operating System | orchestration, ownership, authority, retrieval, prompt assembly, versioning, diagnostics, governance |
| Universal Brain | Nora's identity, universal professional behaviour, collaboration, drafting boundaries, anti-invention, concise reasoning, revision principles, professional capability |
| Default Voice Profile | the platform's default style |
| User Brain | authenticated user identity, user-specific voice, terminology, preferences, banned phrases, Gold Standards, user-specific professional knowledge |
| Dynamic Working Memory | current matter evidence and context |
| Surface Contract | current task and output behaviour |

No instruction may exist in more than one owner unless one occurrence is an explicit reference, not repeated behavioural content.

## 3. Authority hierarchy (voice precedence)

1. Universal factual, representation, and anti-invention safeguards.
2. Current express user instruction for this request.
3. Authenticated User Voice Profile.
4. Platform Default Voice Profile.

The authenticated user's profile may override tone, style, formality, terminology, banned phrases. It may not override factual discipline, representation safeguards, universal anti-invention, or professional integrity.

## 4. Execution order

Fixed, per §1. Dynamic Working Memory is assembled **before** the Terra call, never after. Exactly one Terra call is made per user-facing request. No separate reasoning call exists without a documented, separately-approved architectural amendment to this document.

## 5. Universal boundaries

- Anti-invention (facts, motives, chronology, explanations, assumptions, legal arguments, strategy, claims about what another person may think or intend) applies regardless of surface, mode, or voice profile.
- Representation safeguards apply regardless of surface, mode, or voice profile.
- Progressive context assembly means: gather the strongest available context using surface, linked project, selected email/thread, explicit user instruction, and existing retrieval mechanisms, within strict source-count and budget limits, before the single Terra call. It does **not** mean JavaScript deciding whether an information gap has been substantively answered — that is a model judgment. Where assembled context remains incomplete, Terra identifies the gap; JavaScript never tries to resolve it first. Model-directed iterative retrieval is a distinct future capability requiring its own separate architectural approval under this document — it is not implemented in the initial V2 release, and must not be quietly recreated through JavaScript heuristics.

- Named-correspondent retrieval (13 Oct 2026): when the user's own words contain the full name of someone who has written to the linked project, the Operating System loads every email to or from that person on that project (newest 40) instead of only the newest 30 project emails. The match is plain text against the project's own senders — mechanical, owned by the Operating System's retrieval responsibility, with no judgement about relevance or about whether a gap is answered. Every email in Working Memory carries a Date / From / To / Subject / Direction header so evidence is labelled. Rollback: revert `api/lib/named-correspondent.js` and its call in `buildScopedEmailContext`; no data changes.

- Domain knowledge layer and statutory reference (26 Nov 2026): Nora's case-law library and other supplied professional knowledge (`global_party_wall_knowledge`) is a shared knowledge layer loaded on chat and drafting surfaces; it informs reasoning and does not control style. The Universal Brain owns *when* to use it (the DISPUTE AUTHORITY section: only where the context shows a genuine disagreement; cite only supplied authority; never from memory). Whether a dispute exists is a model judgement, never a code test. Separately, the Operating System attaches matching sections of the Party Wall etc. Act 1996, Faculty (FPWS) entries and the GOV.UK Explanatory Booklet from `knowledge_base`, chosen by plain-text patterns in the user's own words, capped at 6 entries and 7,000 characters, appended to the domain knowledge text. Amended 26 Nov 2026: on the same surfaces as the shared knowledge layer the whole stored text of the Act (sections 1 to 17 and 20, about 19,000 characters) is attached every time, because questions about the Act are often "does it say anything about X?" and keyword matching cannot answer that; keyword matching now only adds the supporting Faculty and GOV.UK entries. The stored Act is a condensed working copy (section 8, for example, omits subsection (4)), so it is labelled as such and Nora must not present it as verbatim. This is mechanical retrieval with no relevance or gap judgement. Personal attributions (for example "X told me") belong in the User Brain, not in shared layers. Rollback: remove the `loadStatutoryReference` call in `api/ely-smart.js` (delete `api/lib/statutory-reference.js`), and restore `universal_brain_v2` from `universal_brain_v2_backup_20261126`; no other data changes.

- User knowledge box (26 Nov 2026): `user_brain_v2.knowledge_content` holds a user's own reviewed notes (CPD, reading, Faculty material). Owner: User Brain (user-specific professional knowledge, section 2). The Operating System attaches it only where the shared domain knowledge layer is attached, beside the case library, so the Universal Brain's DISPUTE AUTHORITY section governs when it is used; it is read only from the authenticated user's own row and never reaches another user. Capped at 12,000 characters (about 2,000 words). Uploads are condensed to about 250 words by a one-off ingestion call (`api/summarise-knowledge.js`) whose output the user reviews, edits and saves; it is not a user-facing answer, so the single-call rule in section 4 is unaffected, and nothing is saved by the call. Rollback: remove `withUserKnowledge` in `api/ely-smart.js`; drop the column `knowledge_content`.

- Project-chat retrieval widening (26 Nov 2026): a confirmed fact (a 3pm inspection) was in the project, as an email and a memory note, but sat outside every "newest N" window and the semantic search was asked with only the latest message, which carried no meaning. Changes, all mechanical and owned by the Operating System's retrieval responsibility, with no judgement about relevance or whether a gap is answered: (1) the semantic search is asked with the user's previous two messages plus the current one, and this conversation's own saved messages are removed from the results; (2) near-duplicate stored copies of one email are collapsed before the limit is applied, the fetch is 40 and the thread window is 14 emails (budget 30,000 characters) instead of 8; (3) the newest 100 project memory notes are fetched instead of 30, still capped by the 10,000-character memory budget; (4) literal times and dates in the conversation's own words ("3pm", "26 November") are looked up as plain text in the project's email bodies, and a short quotation around each match (up to 6, 6,000 characters) is added as the `keywordMatches` category. Rollback: revert `api/lib/retrieval-queries.js` and its calls in `api/ely-smart.js`, restore the previous limits; no data changes.
- Project-chat retrieval: named day and shared-address fix (30 Nov 2026): a sent email (3 Nov, naming two surveyors) was stored, linked and embedded, but project chat said it could not see it. Two mechanical causes, both owned by the Operating System's retrieval responsibility, with no judgement about relevance or whether a gap is answered: (1) `filterByMatchedAnchor` treated every comma-separated part of another owner's address ("London", often the postcode) as a reason to discard a result, which removed most of the project's emails whenever the user named one owner; it now ignores any part the matched owner or the building owner also has, so only parts that separate the owners count; (2) a day named in words ("the email I sent on the third", "on the 3rd", "3 November", "yesterday") is turned into a real UK calendar date (`extractCalendarDays` in `api/lib/retrieval-queries.js`; a word ordinal needs "on the" and is ignored before words such as "surveyor") and that day's project emails, both directions, without their quoted chains, are added to the `keywordMatches` category (up to 16, budget raised to 12,000 characters, item cap 24). Rollback: revert the `filterByMatchedAnchor` change, the day lookup block after the keyword lookup in `api/ely-smart.js`, `extractCalendarDays` / `dayEmailItems`, and the two `keywordMatches` limits; no data changes.

- Central model configuration (26 Nov 2026): which OpenAI model, reasoning effort, token limit and fallback each function uses now lives in one file, `api/lib/model-config.js`, instead of being written into each function. This is plumbing only: no prompt, retrieval, memory or ownership change, and every default equals what the code used before (so behaviour is unchanged until a model is deliberately switched, by `NORA_CORE_MODEL` or `NORA_MODEL_<FUNCTION>` on Vercel). It also replaces the `startsWith('gpt-5.6')` family checks in the SOC v2 files with a capability check, so a newer family (e.g. gpt-6.x, which rejects `temperature`) gets the right request shape rather than the old-model one. Owner: model-config.js (model choice); each function keeps its own prompt. Duplicate ownership: none; the previously hard-coded literals were removed from the migrated call sites.

- Direct-drafting consolidation (3 Dec 2026): after the move to gpt-6.2-sol, drafts added arguments, disclosed private analysis, reordered the user's emphasis and sometimes challenged the user's own invoicing instead of delivering the draft. Cause: several layers (Surface Contracts, final check, Universal Brain, voice profile) each told the model, partly in conflict, how to behave, and Sol followed every layer literally. Ownership now, one owner each: (1) task mode (direct drafting, collaborative discussion, research-led drafting), scope of disclosure, flags, relevance, proportionality, revisions and corrections, and how to refer to people (new section REFERRING TO PEOPLE IN CORRESPONDENCE) belong to the Universal Brain; (2) style, formatting and time format belong to the Default Voice Profile, personal style and standing clauses to the User Brain; (3) the Surface Contracts for Draft with Nora and Project Chat keep only surface mechanics (recipient, missing facts, the draft markers) and point to the Universal Brain; (4) the final check lives only in `FINAL_VALIDATION_INSTRUCTION` (last position in the prompt); the duplicate FINAL VALIDATION section in the Universal Brain was removed. The user's voice profile was shortened on purpose to drop duplicated behavioural rules; the Agreed Surveyor wording and the party wall surveyor's role limits were returned to it as genuine personal preferences and a triplicated standing clause was reduced to one. Not consolidated (distinct purposes, now scoped): the strategic-argument sections of the Universal Brain, DISCUSS VERSUS DRAFT (which request is which) and COLLABORATIVE BRIEFING MODEL. Model and effort unchanged. Rollback: restore `universal_brain_v2` and `default_voice_profile_v2` from the `_backup_20261203c` rows (voice: `private_nora_voice_backup_20261203c`; earlier `private_nora_voice_backup_20261203`), and revert the commit.

- Guaranteed draft (3 Dec 2026), an amendment to section 4: a drafting request (`modeHint` draft) must end with an actual draft. If the reply has no draft between the `<<<DRAFT>>>` markers (commentary only, markers skipped, or the token budget spent on reasoning), `runV2Pipeline` makes ONE further call in the same conversation (`DRAFT_REPAIR_INSTRUCTION`) asking for just the draft; the commentary-only reply is then dropped. This is the only case with a second call; it is mechanical (a marker check, never a judgement about the draft's content) and does not retrieve anything new. Rollback: remove the repair block in `runV2Pipeline`.

- Conflict handling and Project Chat draft display (3 Dec 2026): (1) the Project Chat page (`ProjectDetail.jsx`) kept only the reply when one existed and discarded the draft (`reply || draft`), so any note Nora wrote outside the draft hid the draft although the server had returned it; the page and the saved history (`useEly.js`, project chat only) now keep note and draft together between the fixed draft markers (`combineReplyAndDraft` / `splitDraftMessage`). Display only: no change to what the server returns. (2) Conflict handling is owned by the Universal Brain (DELEGATED CORRESPONDENCE AUTHORITY): when an instruction differs from earlier correspondence, write the draft as instructed, add a short separate note saying what was said, by whom and when, and ask; identifying a conflict gives no authority to resolve it. The final check no longer asks for "no material contradiction" (which the model read as licence to change the instruction); it asks that the draft follow the instruction and any conflict sit in a separate note. Analytical capability is unchanged. Rollback: restore `universal_brain_v2` from `universal_brain_v2_backup_20261203d`; revert the commit.

- Draft bubble and note bubble (3 Dec 2026): the model sometimes wrote its note to the user inside the draft markers after the sign-off, so Copy and Open in email composer would have taken the note into the email. Two mechanical guards, neither judging content: `splitDraftFromCommentary` ends the draft at its sign-off line (the voice profile says nothing follows it) or at a labelled note, and moves the rest into the commentary; Project Chat shows a message that holds both as two bubbles, the draft alone with its buttons and the note as a standalone message underneath (`expandNoteAndDraft`). Rollback: revert the commit.

> **Amendment 2026-12-03 (draft-mode detection).** Mode classification (`inferModeHint`, in `api/ely-smart.js`) remains the single owner of draft vs discuss. Two corrections, no new layer: (1) a first-person instruction to reply ("I want to / I need to respond to X…") is a drafting request whatever its length; "Let's respond…" stays collaborative above 40 words, and an explicit ask to talk it through still wins. (2) A working draft saved earlier in Project Chat between `<<<DRAFT>>>` markers counts as a confirmed draft (`confirmedDraftFromBody`), so a correction is treated as an amendment in draft mode. Draft mode is what loads the user's gold standard example, the draft markers, the guaranteed-draft repair and the separate note. Rollback: revert the commit.

## 6. Amendment rules

A change to Nora's behaviour, prompts, retrieval, memory, reasoning, or assembly must, before implementation:
1. Identify which component in §2 is affected.
2. Confirm no other component already owns the responsibility.
3. Confirm the change does not create duplicate ownership.
4. Confirm the change does not conflict with §3's authority hierarchy.
5. Determine whether this document itself requires amendment.
6. Determine whether regression testing is required.
7. Determine how the change can be rolled back.

Where a requested change conflicts with this document, implementation stops and the conflict is surfaced before proceeding — it is not silently resolved.

## 7. Specialist-workspace inheritance

A future specialist workspace (mediation, adjudication, litigation preparation, contract administration, defect investigation, Schedule of Condition, award preparation, project management) inherits: Universal Brain, effective User Brain and voice profile, representation, factual discipline, anti-invention, this authority hierarchy, and project access controls. It may add specialist knowledge, workflow, tools, temporary memory, permissions, templates. **It may not redefine any constitutional component this document defines.** No specialist workspace is built under this version of the document — this section exists so one can be registered later without a core rewrite.

## 8. Versioning and rollback principles

- Runtime version controlled by `NORA_BRAIN_VERSION` (`v1`/`v2`), read once per request.
- Initial release: V2 routes only to an explicit per-user allowlist (Itzik's authenticated UUID), independent of the flag's value — the flag alone is not sufficient to reach V2.
- Exactly one assembler's output reaches the single Terra call per request — never both, never merged.
- V1's source content (`ely_master_v3`, `global_drafting`, `nora_system_default`, `party_wall_drafting`, the existing `user_brain` table) is never written to by V2. V2 reads from separate, dedicated sources. This makes rollback (reverting the flag or the allowlist) require zero data reversal — it is a routing change only.
- V1 remains the rollback path until V2 is proven and formally promoted. After promotion, V1 receives a planned removal date — it is not left running indefinitely alongside V2.

## 9. Governing evidence

This document's content is built from, and must remain traceable to: the confirmed known-good period (26 June–5 July 2026), the byte-recovered `ely_master_v3_backup_20260624`, the ChatGPT-reviewed and approved `e4cbd432` additions, and the reconciliation diff run against today's live `ely_master_v3` (documented separately, `NORA_V2_RECONCILIATION.md`). Content not traceable to this evidence chain is not part of the Universal Brain or Default Voice Profile by default.

## Email intake filters (27 Nov 2026)
Plain code, no AI. (1) `blocked_senders`: senders/domains the user marked as junk are dropped by the mail sync before anything is saved (Outlook edge function `sync_outlook` v61 and `api/sync-gmail.js`; rules in `api/lib/email-filters.js`). (2) `emails.is_other`: mail the provider itself files outside the main inbox (Outlook Other, Gmail Promotions/Social/Forums) is saved for the Others folder only: no embedding, project linking, memory extraction, auto-draft, push notification or dashboard listing. (3) Project auto-linking by address/reference matches whole phrases only (`contains_whole_phrase`, `auto-link-emails` v5).

## Plans and entitlements (27-28 Nov 2026)
Plans are Core plus bolt-ons (prices ex VAT): Core £20 (no AI), Schedule of Condition +£20, Nora Assistant +£39; all three £79. Which bolt-ons a user pays for (`addons`), trials (14 days, everything included), complimentary access (`complimentary_addons`, with an end date or indefinite when none is set) and account locks live in `user_plans`; the owner manages them on the Admin page (`api/admin-users.js`). The single place that decides "may this user use this feature?" is `api/lib/entitlements.js` (`checkFeature` / `canUse`); no feature may carry its own plan check. It is plumbing only: no prompt, retrieval, memory or ownership change.

Rule: without Nora Assistant no AI runs, except the Schedule of Condition tools, which need the Schedule of Condition bolt-on. Feature keys: `main_chat`, `project_chat`, `ai_drafting`, `project_memory`, `ai_tools` (every other AI helper) need Assistant; `soc_ai` needs Schedule of Condition; `voice` needs either; `generators`, `job_statuses`, `email_integration` and `auto_link_emails` (rule-based, no AI) are Core.

How it is applied: AI endpoints are wrapped once with `withAiGate(feature, handler)` (`api/lib/ai-gate.js`), which identifies the user from the signed-in token (the app adds it to every `/api` call in `src/utils/apiAuth.js`); Nora's own server calls prove themselves with `CRON_SECRET` and name the user in `x-nora-user`. Three places check inside the handler because they have no signed-in caller or several kinds of caller: `ely-smart.js` (all chat and drafting), `extract-email-memory.js` and `cron-memory-reconcile.js` (the project's owner). Automatic drafting (`cron-auto-draft.js`) is admins-only for now, by a fixed rule (it skips an email whose owner is not an admin, before any AI call), not by the record-only check; replace it with the plan check when drafting is offered to customers. The catch-up embedding jobs (`backfill-email-embeddings.js`, `backfill-embeddings.js`) only filter by plan once enforcing, using `api/lib/plan-owners.js`. Not gated: `cron-aos-invoice-chase.js` (already owner-only), the internal test tools and `case-review.js` (only reached through the gated `ely-smart.js`). The CDM extractor and project-management module are switched off.

Mode: record-only. Until `ENTITLEMENTS_ENFORCE=1` is set on Vercel nothing is ever refused; what would have been refused (and calls with no sign-in) is recorded in `entitlement_would_block`. Before enforcing: review that table. When a call is refused with 402 the app shows an upgrade prompt (`src/components/layout/UpgradePrompt.jsx`); "Request" saves a row in `upgrade_requests`, shown against the user on the Admin page and cleared when the bolt-on is switched on for them (there is no billing yet). Rollback: remove the `withAiGate` wrappers and the three inline checks; the plan tables can stay. Replaces the earlier Essentials / Inspect / Complete wording.
