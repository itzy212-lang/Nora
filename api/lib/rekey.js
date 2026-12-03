// Re-key: moves everything that is protected by a server secret onto the dedicated secrets, so the old Supabase
// service-role key is no longer needed as key material and can be revoked. Three steps, all safe to repeat:
//   plan    counts what would change and checks the dedicated secrets are really set. Writes nothing.
//   run     converts in small batches. Each row is changed with a compare-and-set (only if it still holds the value that
//           was read), so a stopped or repeated run never damages anything; the old key keeps working until you revoke it.
//   verify  independent check: opens every protected value using ONLY the new primary secret (exactly what will be the
//           case once the old key is gone) and confirms it still matches its stored hash / produces a valid code.
// What it converts (everything else is stateless):
//   - notice short links: the sealed copy of the response token (the link itself is validated by its stored hash, so it
//     is never re-issued: the same URL keeps working)
//   - LOA signing links already emailed: the token is recalculated once with the old secret, checked against the stored
//     hash, and kept sealed in loa_signers.link_token_sealed so reminders can resend the identical link
//   - staff authenticator secrets: sealed (encrypted) with STAFF_TOTP_SECRET
// Not converted, by design: portal sessions (30 days) and OAuth state (15 minutes) are signed, not stored, so after the
// old key goes, portal users simply sign in again once. Returns counts only, never a secret or a token.
import { createHash } from 'node:crypto';
import { ring } from './secret-ring.js';
import { openTokenInfo, sealToken, isSealed } from './notice-token-vault.js';
import { openSecretInfo, sealSecret, isEncrypted } from './staff-secret-vault.js';
import { loaSignerTokenCandidates, loaTokenHash } from '../_lib/loa-signing.js';
import { base32Decode, totpAt } from './staff-auth.js';

const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const REQUIRED = ['NOTICE_RESPONSE_LINK_SECRET', 'STAFF_TOTP_SECRET', 'LOA_LINK_SECRET', 'PORTAL_SESSION_SECRET', 'OAUTH_STATE_SECRET'];

/** Which dedicated secrets are set, and whether each is different from the service-role key (booleans only). */
export function readiness(env = process.env) {
  const svc = [env.SUPABASE_SERVICE_ROLE_KEY, env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS].filter(Boolean).map((v) => v.trim());
  const secrets = Object.fromEntries(REQUIRED.map((n) => {
    const v = (env[n] || '').trim();
    return [n, v.length >= 32 && !svc.includes(v)];
  }));
  return { secrets, ready: Object.values(secrets).every(Boolean), previousServiceKeyPresent: !!(env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS || '').trim() };
}

async function allRows(sb, table, cols, filter) {
  const out = []; const page = 500;
  for (let from = 0; ; from += page) {
    let q = sb.from(table).select(cols).order(cols.split(',')[0], { ascending: true }).range(from, from + page - 1);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw new Error(table + ': ' + error.message);
    out.push(...(data || []));
    if ((data || []).length < page) break;
  }
  return out;
}

const OPEN_STATES = ['invited', 'pending_verification'];

export async function rekey(sb, mode) {
  const apply = mode === 'run';
  const r = { mode, readiness: readiness(), notice: { total: 0, converted: 0, alreadyCurrent: 0, unreadable: 0, failed: 0 }, loa: { openLinks: 0, converted: 0, alreadyCurrent: 0, notRecoverable: 0, failed: 0 }, staff: { total: 0, converted: 0, alreadyCurrent: 0, unreadable: 0, failed: 0 } };
  if (apply && !r.readiness.ready) { r.error = 'The five dedicated secrets are not all set (or one equals the service-role key). Nothing was changed.'; return r; }

  // ── notice short links ──
  for (const row of await allRows(sb, 'notice_response_short_links', 'slug,response_token', null)) {
    r.notice.total++;
    if (!row.response_token) continue;
    const { token, current } = openTokenInfo(row.response_token);
    if (!token) { r.notice.unreadable++; continue; }
    if (current && isSealed(row.response_token)) { r.notice.alreadyCurrent++; continue; }
    if (!apply) { r.notice.converted++; continue; }
    const { data, error } = await sb.from('notice_response_short_links').update({ response_token: sealToken(token) }).eq('slug', row.slug).eq('response_token', row.response_token).select('slug');
    if (error || !data?.length) r.notice.failed++; else r.notice.converted++;
  }

  // ── LOA links already sent ──
  for (const s of await allRows(sb, 'loa_signers', 'id,token_hash,link_token_sealed', (q) => q.in('status', OPEN_STATES))) {
    if (!s.token_hash) continue;
    r.loa.openLinks++;
    if (s.link_token_sealed) {
      const { token, current } = openTokenInfo(s.link_token_sealed);
      if (token && current && loaTokenHash(token) === s.token_hash) { r.loa.alreadyCurrent++; continue; }
    }
    const hit = loaSignerTokenCandidates(s.id).find((c) => loaTokenHash(c) === s.token_hash);
    if (!hit) { r.loa.notRecoverable++; continue; }
    if (!apply) { r.loa.converted++; continue; }
    const { data, error } = await sb.from('loa_signers').update({ link_token_sealed: sealToken(hit) }).eq('id', s.id).eq('token_hash', s.token_hash).select('id');
    if (error || !data?.length) r.loa.failed++; else r.loa.converted++;
  }

  // ── staff authenticator secrets ──
  for (const st of await allRows(sb, 'nora_staff', 'id,totp_secret', null)) {
    if (!st.totp_secret) continue;
    r.staff.total++;
    const { secret, current } = openSecretInfo(st.totp_secret);
    if (!secret) { r.staff.unreadable++; continue; }
    if (current && isEncrypted(st.totp_secret)) { r.staff.alreadyCurrent++; continue; }
    if (!apply) { r.staff.converted++; continue; }
    const { data, error } = await sb.from('nora_staff').update({ totp_secret: sealSecret(secret) }).eq('id', st.id).eq('totp_secret', st.totp_secret).select('id');
    if (error || !data?.length) r.staff.failed++; else r.staff.converted++;
  }
  return r;
}

/** Independent check using only the primary secrets (what remains after the old key is revoked). */
export async function verifyRekey(sb) {
  const v = { readiness: readiness(), notice: { checked: 0, ok: 0, bad: 0 }, loa: { checked: 0, ok: 0, notRecoverable: 0, bad: 0 }, staff: { checked: 0, ok: 0, bad: 0 } };
  const only = { primaryOnly: true };
  for (const row of await allRows(sb, 'notice_response_short_links', 'slug,token_hash,response_token', null)) {
    v.notice.checked++;
    const t = isSealed(row.response_token) ? openTokenInfo(row.response_token, only).token : null;
    if (t && sha(t) === row.token_hash) v.notice.ok++; else v.notice.bad++;
  }
  for (const s of await allRows(sb, 'loa_signers', 'id,token_hash,link_token_sealed', (q) => q.in('status', OPEN_STATES))) {
    if (!s.token_hash) continue;
    v.loa.checked++;
    const t = s.link_token_sealed ? openTokenInfo(s.link_token_sealed, only).token : null;
    if (t && loaTokenHash(t) === s.token_hash) v.loa.ok++;
    else if (s.link_token_sealed) v.loa.bad++;
    else v.loa.notRecoverable++; // random pre-derivation link: a reminder replaces it, as it always has
  }
  for (const st of await allRows(sb, 'nora_staff', 'id,totp_secret', null)) {
    if (!st.totp_secret) continue;
    v.staff.checked++;
    const secret = isEncrypted(st.totp_secret) ? openSecretInfo(st.totp_secret, only).secret : null;
    let good = false;
    try { good = !!secret && /^\d{6}$/.test(String(totpAt(secret, Math.floor(Date.now() / 30000)))) && base32Decode(secret).length >= 10; } catch { good = false; }
    if (good) v.staff.ok++; else v.staff.bad++;
  }
  v.clear = v.readiness.ready && v.notice.bad === 0 && v.loa.bad === 0 && v.staff.bad === 0;
  v.note = 'Portal sessions and OAuth state are signed, not stored: after the old key is revoked, portal users sign in once more.';
  return v;
}

export { ring };
