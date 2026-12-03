import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { rekey, verifyRekey, readiness } from '../rekey.js';
import { sealToken } from '../notice-token-vault.js';
import { sealSecret, isEncrypted } from '../staff-secret-vault.js';
import { loaSignerToken, loaTokenHash } from '../../_lib/loa-signing.js';
import { newSecret } from '../staff-auth.js';

const OLD = 'old-service-role-key-text-0123456789abcdef';
const NEW = 'new-service-role-key-text-0123456789abcdef';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const saved = { ...process.env };

// A tiny in-memory stand-in for the parts of the Supabase client the re-key uses.
function fakeDb(tables) {
  const from = (name) => {
    let rows = tables[name]; let filters = []; let patch = null; let range = null;
    const api = {
      select() { return api; }, order() { return api; },
      range(a, b) { range = [a, b]; return api; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return api; },
      eq(col, v) { filters.push((r) => r[col] === v); return api; },
      update(p) { patch = p; return api; },
      then(res, rej) {
        let hit = rows.filter((r) => filters.every((f) => f(r)));
        if (patch) { hit.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: hit.map((r) => ({ ...r })), error: null }).then(res, rej); }
        if (range) hit = hit.slice(range[0], range[1] + 1);
        return Promise.resolve({ data: hit.map((r) => ({ ...r })), error: null }).then(res, rej);
      },
    };
    return api;
  };
  return { from };
}

beforeEach(() => {
  for (const k of ['NOTICE_RESPONSE_LINK_SECRET', 'STAFF_TOTP_SECRET', 'LOA_LINK_SECRET', 'PORTAL_SESSION_SECRET', 'OAUTH_STATE_SECRET', 'SUPABASE_SERVICE_ROLE_KEY_PREVIOUS']) delete process.env[k];
  process.env.SUPABASE_SERVICE_ROLE_KEY = OLD;
});
afterEach(() => { process.env = { ...saved }; });

function seed() {
  // Created while only the old key exists (today's production state).
  const rawNotice = 'noticeRawToken1234567890abcdef';
  const signerId = '11111111-1111-1111-1111-111111111111';
  const loaRaw = loaSignerToken(signerId);
  const staffSecret = newSecret();
  return {
    rawNotice, loaRaw, staffSecret, signerId,
    tables: {
      notice_response_short_links: [{ slug: 'AAAA-1111', token_hash: sha(rawNotice), response_token: rawNotice }],
      loa_signers: [
        { id: signerId, status: 'invited', token_hash: loaTokenHash(loaRaw), link_token_sealed: null },
        { id: '22222222-2222-2222-2222-222222222222', status: 'invited', token_hash: loaTokenHash('random-pre-derivation-token'), link_token_sealed: null },
        { id: '33333333-3333-3333-3333-333333333333', status: 'verified', token_hash: 'x', link_token_sealed: null },
      ],
      nora_staff: [{ id: 's1', totp_secret: staffSecret }],
    },
  };
}

function rotate() {
  process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS = OLD;
  process.env.SUPABASE_SERVICE_ROLE_KEY = NEW;
  for (const k of ['NOTICE_RESPONSE_LINK_SECRET', 'STAFF_TOTP_SECRET', 'LOA_LINK_SECRET', 'PORTAL_SESSION_SECRET', 'OAUTH_STATE_SECRET']) process.env[k] = k.toLowerCase() + '-dedicated-value-0123456789abcdef';
}

describe('re-key', () => {
  it('refuses to change anything until all five dedicated secrets are set', async () => {
    const { tables } = seed(); const before = JSON.stringify(tables);
    const r = await rekey(fakeDb(tables), 'run');
    expect(r.error).toMatch(/not all set/);
    expect(JSON.stringify(tables)).toBe(before);
    expect(readiness().ready).toBe(false);
  });

  it('plan writes nothing and reports what would change', async () => {
    const { tables } = seed();
    process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS = OLD; process.env.SUPABASE_SERVICE_ROLE_KEY = NEW;
    for (const k of ['NOTICE_RESPONSE_LINK_SECRET', 'STAFF_TOTP_SECRET', 'LOA_LINK_SECRET', 'PORTAL_SESSION_SECRET', 'OAUTH_STATE_SECRET']) process.env[k] = k + '-dedicated-value-0123456789abcdef';
    const before = JSON.stringify(tables);
    const r = await rekey(fakeDb(tables), 'plan');
    expect(JSON.stringify(tables)).toBe(before);
    expect(r.notice.converted).toBe(1); expect(r.loa.converted).toBe(1); expect(r.loa.notRecoverable).toBe(1); expect(r.staff.converted).toBe(1);
  });

  it('converts, is repeatable, and verifies using only the new secrets', async () => {
    const s = seed(); const db = fakeDb(s.tables);
    rotate();
    const first = await rekey(db, 'run');
    expect(first.notice).toMatchObject({ converted: 1, failed: 0 });
    expect(first.loa).toMatchObject({ converted: 1, notRecoverable: 1, failed: 0 });
    expect(first.staff).toMatchObject({ converted: 1, failed: 0 });
    expect(isEncrypted(s.tables.nora_staff[0].totp_secret)).toBe(true);
    expect(s.tables.notice_response_short_links[0].response_token).not.toContain(s.rawNotice);

    const second = await rekey(db, 'run'); // nothing left to do
    expect(second.notice.converted + second.loa.converted + second.staff.converted).toBe(0);
    expect(second.notice.alreadyCurrent).toBe(1);

    // Now remove every trace of the old key: the verify must still be clear.
    delete process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS; process.env.SUPABASE_SERVICE_ROLE_KEY = 'a-third-completely-new-key-0123456789abcdef';
    const v = await verifyRekey(db);
    expect(v.notice).toMatchObject({ checked: 1, ok: 1, bad: 0 });
    expect(v.loa).toMatchObject({ ok: 1, bad: 0, notRecoverable: 1 });
    expect(v.staff).toMatchObject({ ok: 1, bad: 0 });
    expect(v.clear).toBe(true);
  });

  it('verify is NOT clear before conversion (so it cannot give false comfort)', async () => {
    const s = seed(); rotate();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS;
    const v = await verifyRekey(fakeDb(s.tables));
    expect(v.clear).toBe(false);
  });

  it('an interrupted run can simply be run again', async () => {
    const s = seed(); const db = fakeDb(s.tables); rotate();
    s.tables.notice_response_short_links[0].response_token = sealToken(s.rawNotice); // as if only part had been converted
    const r = await rekey(db, 'run');
    expect(r.notice.failed + r.loa.failed + r.staff.failed).toBe(0);
    expect(r.notice.alreadyCurrent).toBe(1);
  });

  it('keeps unreadable values untouched and reports them', async () => {
    const s = seed(); rotate();
    s.tables.nora_staff[0].totp_secret = sealSecret(s.staffSecret);
    process.env.STAFF_TOTP_SECRET = 'staff-secret-changed-without-previous-0123456789';
    const r = await rekey(fakeDb(s.tables), 'run');
    expect(r.staff.unreadable).toBe(1);
  });
});
