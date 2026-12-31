# Evaluation harness: removed

Added 30 Dec 2026 on branch `nora-sol-editorial-20261230` for the Nora drafting evaluation, and removed on 31 Dec 2026 once the evaluation was finished.

Removed from the branch: `api/eval-run.js`, `api/lib/eval-variants.js`, `api/lib/eval-diag.js`, `public/eval-runner.html`, `api/lib/__tests__/eval-run-auth.test.js`. The temporary exports in `api/ely-smart.js` that only the harness used were removed too. The frontend plumbing from the abandoned editorial approach (`draftOperation`, `inboxEditorialParts`, `workingDraft` message fields) was removed; the parts that help (sending the current draft as `context.previousDraft`, restoring the last draft when a chat is reopened, clearing the session on delete) stay.

Kept on purpose: the Supabase tables `eval_cases`, `eval_runs`, `eval_handoffs`, `eval_amends`, the functions `eval_clean_html` and `eval_emails_before`, and the findings reports. They are historical records and are not to be deleted without the owner's authorisation.

Still to do, with the owner's authorisation: the `EVAL_TOKEN` environment variable on Vercel is no longer read by anything and can be removed.
