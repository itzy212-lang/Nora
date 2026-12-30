# Evaluation harness: must be removed before any merge to main

Added 30 Dec 2026 on branch `nora-sol-editorial-20261230` for the Nora drafting evaluation. It is preview-only test tooling, not a product feature.

Delete before merging to `main`:

- `api/eval-run.js` (token-protected route; answers 404 unless `EVAL_TOKEN` is set and supplied)
- `api/lib/eval-variants.js`
- `public/eval-runner.html`
- `api/lib/__tests__/eval-run-auth.test.js`
- The `EVAL_TOKEN` environment variable on the Vercel preview environment
- Optionally the Supabase tables `eval_cases` and `eval_runs` and the function `eval_clean_html` (they hold test cases built from sent emails and model outputs; keep them until the report is accepted, then remove only with the owner's agreement)

The route never returns email text or project content; it writes results to `eval_runs` and returns counts and costs only.
