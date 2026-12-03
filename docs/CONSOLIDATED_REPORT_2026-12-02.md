# Nora — consolidated report, 2 Dec 2026

Production: commit 885cab7d is live (Vercel READY). Runtime errors since deploy: only the dummy account's expired Gmail token (pre-existing, harmless). Everything below is on main; no branches or test sites were created. Git history was not rewritten.

## Done
- **Authorised deletions**: synthetic `selftest` rate-limit rows and the 17 Sep OAuth debug record are gone (verified: 0 left).
- **Multi-subscriber readiness**: owner email/UUID/identity/bank details removed from code, prompts and generated documents; each subscriber's details come from their own settings. Your account behaves as before (authorised = true, draft = on, send = on).
- **Automatic responses**: per-subscriber admin permission (`user_plans.auto_response_authorised`, set by you in Admin > Users), then the subscriber's own on/off switch. Default off for everyone new; fails closed. Only 1 of 2 plans is authorised (yours).
- **Rotation safety**: new secret ring. Introducing `NOTICE_RESPONSE_LINK_SECRET` does not invalidate existing notice links or unseal existing tokens (old values open with the service key or `_PREVIOUS`, and are re-sealed on use). Same for LOA links, portal sessions, OAuth state and staff TOTP secrets. Covered by tests.
- **Rate limiting**: portal public actions now use the persistent shared limiter (keyed on a hash of email/token).
- **Staff TOTP**: secrets encrypted at rest (AES-GCM); existing plaintext secrets keep working and are encrypted on each person's next successful sign-in. No re-enrolment.
- **Fixtures**: genuine third-party emails, names, phone and addresses replaced with synthetic data in tests and the SOC regression harness (which now needs `REGRESSION_TEST_USER_ID`).
- **Firma**: 16 outstanding requests confirmed (15 owner-side, 1 adjoining owner; oldest sent 8 Jul 2026). Nothing cancelled. Creation code was already removed; `firma-webhook` stays to receive signatures.
- **Tests**: 98 files / 977 tests pass; production build succeeds.

## Not done / risks
- **Repo is still PUBLIC.** GitHub blocks repository-settings changes from this session. Action 1 below. History still contains earlier exposed values; rotate (below) rather than rely on privacy.
- **Stripe webhook**: env-based `pwai-stripe-webhook` is written (party-wall.ai repo) but NOT deployed, because setting the secret needs you. The live v14 still has its embedded secret. No synthetic signed webhook test was run, as the new version isn't live.
- **Service-role key not rotated** (needs you; steps below).
- **Edge-function source control**: only `auto-link-emails` committed (supabase/functions). Still not in source control: `sync_outlook`, `send_email_via_gmail`, `send_email_via_microsoft`, `ai_router`, `letter_renderer`, `pwai-propertydata-lookup`, `pwai-generate-notice-pack`, `pwai-send-notice-email`, `pwai-seed-templates`, `pwai-manual-trigger`, `pwai-pd-probe`, `pwai-env-check`.
- **Isolation testing** was code- and unit-level plus database state; no live second-subscriber run (the second account's Gmail token is invalid).
- **87 unassigned emails** untouched. The 275 assigned all map to your projects.
- Some historical comments/prose still name "Itzik" (no functional effect).

## Environment variables
Keep: INTELLIPRINT_*, API2PDF_API_KEY, FIRMA_* (until the 16 are resolved). Confirmed referenced nowhere in code: **DIAG_SECRET, PHOENIX_TEST_SECRET, MEDIATION_SUPABASE_URL, MEDIATION_SUPABASE_SERVICE_ROLE_KEY, STAGE1_MODEL, ANTHROPIC_API_KEY, DRAFTING_MODEL, PROJECT_CHAT_DISCUSS_MODEL**. My tools cannot delete variables; you can remove those eight. Everything else listed is referenced.

## Your actions (in this order)
1. **GitHub** > Nora > Settings > Danger zone > Change visibility > Private. Then check the next Vercel deploy still triggers (Vercel's GitHub app keeps access).
2. **Vercel** > Settings > Environment Variables (Production): add `NOTICE_RESPONSE_LINK_SECRET`, `STAFF_TOTP_SECRET`, `LOA_LINK_SECRET`, `PORTAL_SESSION_SECRET`, `OAUTH_STATE_SECRET`, each a new random 32+ character value. Redeploy. Verify an existing notice link and a staff sign-in still work.
3. **Supabase** > Settings > API: create the new service-role key. Before revoking the old one, in Vercel add `SUPABASE_SERVICE_ROLE_KEY_PREVIOUS` = old key and set `SUPABASE_SERVICE_ROLE_KEY` = new key. Also update: the Vault secret `sync_outlook_service_key` (used by cron jobs 3 and 6), and any other place you pasted the old key (party-wall.ai Vercel project if any). Redeploy; check Outlook/Gmail sync, a notice link, an LOA link, staff login.
4. After a day of clean logs, revoke the old key and remove the `_PREVIOUS` variable. Also treat the old hard-coded key in `pwai-surveyor-referral` and the former admin password as exposed.
5. **Stripe**: Developers > Webhooks > roll the signing secret (keep the old valid for 24 h). Tell me when you have set Supabase secret `STRIPE_WEBHOOK_SECRET` (and old as `STRIPE_WEBHOOK_SECRET_PREVIOUS`) and I'll deploy the env-based function and run Stripe's "Send test webhook" (no payment).
6. Delete the eight unused Vercel variables above.
7. Reply "send test code" if you want the admin email-code test run.

---

# Rotation runbook (3 Dec 2026) — owner actions, in order

No secret value is ever pasted into chat. Generate values in your password manager (random, 40+ characters) and paste them only into the dashboards below.

## Step 1 — GitHub: make the repository private
GitHub > Nora > Settings > General > Danger Zone > Change visibility > Private. Then Vercel > nora-d9wy > Deployments: confirm the next push still builds (Vercel's GitHub app keeps access). Also do the same for party-wall.ai if it is public.

## Step 2 — Vercel (nora-d9wy) > Settings > Environment Variables > Production (and Preview if used)
Add five NEW variables (five different random values; none may equal any Supabase key):
`NOTICE_RESPONSE_LINK_SECRET`, `STAFF_TOTP_SECRET`, `LOA_LINK_SECRET`, `PORTAL_SESSION_SECRET`, `OAUTH_STATE_SECRET`.
Also add `SUPABASE_SERVICE_ROLE_KEY_PREVIOUS` = the CURRENT service-role key (copy it from the existing `SUPABASE_SERVICE_ROLE_KEY` entry via the dashboard's own copy button). Redeploy (Deployments > ... > Redeploy).
Check: an existing notice link and your staff sign-in still work.

## Step 3 — Nora > Admin > "Security re-key" (the panel at the bottom of the Admin page)
1. Press 1. Check. Expect `readiness.ready: true`; the counts show what will change (notice links, open LOA links, staff).
2. Press 2. Convert. Expect `failed: 0` everywhere. Safe to press again.
3. Press 3. Verify. It must say `"clear": true`. LOA `notRecoverable` > 0 only means an old random link that a reminder would replace, as before.
Do not continue until Verify says clear.

## Step 4 — Supabase: new service-role key (STOP-AND-CHECK POINT)
Supabase > Project Settings > API Keys. The cron job that syncs Outlook calls an edge function that requires a JWT, so the replacement must be a JWT-style key. Open the page and tell me (in words, no values) which of these you see:
(a) only the "Legacy anon, service_role" tab with an option to rotate/regenerate the JWT secret, or
(b) "Publishable and secret API keys" plus a legacy tab.
I will give you the exact click for your case before you change anything. Do NOT rotate the JWT secret blindly: it also replaces the anon key and signs everyone out.
Whatever the route, the places that must receive the new service-role key are:
- Vercel nora-d9wy: `SUPABASE_SERVICE_ROLE_KEY` (replace value; leave `_PREVIOUS` for now), then redeploy
- Supabase SQL editor: update the Vault secret named `sync_outlook_service_key` (Vault > Secrets > edit). This is used by cron job 3 (Outlook sync) and checked by cron job 6's own secret separately.
- party-wall.ai Vercel project, if it holds the service key
- any other place you pasted it (password manager notes, local .env files)

## Step 5 — Verify after the swap (10 minutes)
- Admin > Security re-key > 3. Verify still clear.
- Send yourself a test email to the Outlook and Gmail mailboxes: it appears in Nora within 5 minutes.
- Open one existing notice response link and one outstanding LOA link: both load.
- Staff sign-in works.
- Vercel > nora-d9wy > Logs: no new 401/500 bursts.

## Step 6 — Revoke the old key, remove `_PREVIOUS`
Only after Step 5 and a day of clean logs: revoke/disable the old key in Supabase, delete `SUPABASE_SERVICE_ROLE_KEY_PREVIOUS` in Vercel, redeploy, press Verify again. Portal users will have to sign in once more (their 30-day sessions were signed with the old key).

## Step 7 — Stripe webhook
Stripe Dashboard > Developers > Webhooks > the endpoint > Roll secret (keep the old valid for 24 hours). Copy the new signing secret straight into Supabase > Edge Functions > Secrets as `STRIPE_WEBHOOK_SECRET`. Tell me it is set; I deploy the env-based function and run Stripe's "Send test webhook" (no payment). After the test, expire the old Stripe secret.

## Step 8 — Vercel clean-up
Delete: `DIAG_SECRET`, `PHOENIX_TEST_SECRET`, `MEDIATION_SUPABASE_URL`, `MEDIATION_SUPABASE_SERVICE_ROLE_KEY`, `STAGE1_MODEL`, `ANTHROPIC_API_KEY`, `DRAFTING_MODEL`, `PROJECT_CHAT_DISCUSS_MODEL`.

## Step 9 — Gmail test account
Sign in to the dummy account in Nora and reconnect Gmail (Settings > Email). Then I run the live two-subscriber isolation test.

## What still depends on the old key until Step 6
Nothing stored: sealed notice tokens, open LOA links and staff authenticator secrets are converted in Step 3 and proven by Verify using only the new secrets. Portal sessions and OAuth state are signed, not stored (one re-login). The Outlook sync cron's Vault secret and Vercel's `SUPABASE_SERVICE_ROLE_KEY` are credentials, replaced in Step 4. Nora now accepts any genuine service-role key by asking Supabase, so the edge functions' own copy of the key does not have to match text-for-text.
