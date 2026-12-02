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
