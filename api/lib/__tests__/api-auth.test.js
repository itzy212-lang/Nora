import { describe, it, expect, beforeEach } from 'vitest';
import { authenticate, requireUser, claimsMatch, requireSelf, userOwnsProject, requireProject, isAdmin, requireInternal, rateLimited, identity } from '../api-auth.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const fakeAuth = users => ({ auth: { getUser: async token => (users[token] ? { data: { user: users[token] }, error: null } : { data: null, error: { message: 'bad' } }) } });
const fakeDb = ({ projects = [], plans = [] } = {}) => ({
  from: table => ({
    select: () => ({
      eq: (col, val) => ({
        maybeSingle: async () => ({ data: (table === 'projects' ? projects : table === 'user_plans' ? plans : []).find(r => String(r[col]) === String(val)) || null }),
      }),
    }),
  }),
});
const req = (token, extra = {}) => ({ headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...extra } });
const res = () => { const r = { code: 200, body: null, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; };

beforeEach(() => { process.env.CRON_SECRET = 'cron-secret-value'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-value'; });

describe('authenticate', () => {
  const sbu = fakeAuth({ tokA: { id: A, email: 'A@Example.com' }, tokB: { id: B, email: 'b@example.com' } });
  it('rejects a missing or invalid token', async () => {
    expect(await authenticate(req(null), sbu)).toBeNull();
    expect(await authenticate(req('nope'), sbu)).toBeNull();
  });
  it('returns the token owner, lower-cased email', async () => {
    expect(await authenticate(req('tokA'), sbu)).toMatchObject({ internal: false, userId: A, email: 'a@example.com' });
  });
  it('recognises Nora internal callers by secret only', async () => {
    expect((await authenticate(req('cron-secret-value', { 'x-nora-user': B }), sbu))).toMatchObject({ internal: true, userId: B });
    expect((await authenticate(req('cron-secret-valuX'), sbu))).toBeNull();
  });
});

describe('requireUser', () => {
  it('401s when anonymous, and when internal is not allowed', async () => {
    const r1 = res(); expect(await requireUser(req(null), r1)).toBeNull(); expect(r1.code).toBe(401);
    const r2 = res(); expect(await requireUser(req('cron-secret-value'), r2)).toBeNull(); expect(r2.code).toBe(401);
    const r3 = res(); expect(await requireUser(req('cron-secret-value'), r3, { allowInternal: true })).toMatchObject({ internal: true });
  });
});

describe('claims', () => {
  const a = { internal: false, userId: A, email: 'a@example.com' };
  it('accepts own uuid and email (any case), rejects anyone else', () => {
    expect(claimsMatch(a, { email: 'A@EXAMPLE.com', uuid: A })).toBe(true);
    expect(claimsMatch(a, { uuid: B })).toBe(false);
    expect(claimsMatch(a, { email: 'b@example.com' })).toBe(false);
    expect(claimsMatch(a, {})).toBe(true);
  });
  it('requireSelf sends 403 for a cross-account claim', () => {
    const r = res(); expect(requireSelf(a, r, { uuid: B })).toBe(false); expect(r.code).toBe(403);
  });
  it('signed-in identity ignores what the body claims', () => {
    expect(identity(a, { uuid: B, email: 'b@example.com' })).toEqual({ userUuid: A, userEmail: 'a@example.com' });
    expect(identity({ internal: true, userId: null }, { uuid: B, email: 'b@example.com' })).toEqual({ userUuid: B, userEmail: 'b@example.com' });
  });
});

describe('project ownership', () => {
  const db = fakeDb({ projects: [{ id: 'p1', user_id: A }, { id: 'p2', user_id: B }, { id: 'p3', user_id: 'a@example.com' }] });
  const a = { internal: false, userId: A, email: 'a@example.com' };
  it('allows own project (uuid or legacy email owner), denies another user\'s, denies unknown', async () => {
    expect(await userOwnsProject(a, 'p1', db)).toBe(true);
    expect(await userOwnsProject(a, 'p3', db)).toBe(true);
    expect(await userOwnsProject(a, 'p2', db)).toBe(false);
    expect(await userOwnsProject(a, 'nope', db)).toBe(false);
    expect(await userOwnsProject(null, 'p1', db)).toBe(false);
  });
  it('gives the same 404 for foreign and missing projects', async () => {
    const r1 = res(); expect(await requireProject(a, r1, 'p2', db)).toBe(false);
    const r2 = res(); expect(await requireProject(a, r2, 'nope', db)).toBe(false);
    expect(r1.code).toBe(404); expect(r2.code).toBe(404); expect(r1.body).toEqual(r2.body);
  });
});

describe('admin and internal', () => {
  it('isAdmin reads user_plans', async () => {
    const db = fakeDb({ plans: [{ user_id: A, is_admin: true }, { user_id: B, is_admin: false }] });
    expect(await isAdmin({ internal: false, userId: A }, db)).toBe(true);
    expect(await isAdmin({ internal: false, userId: B }, db)).toBe(false);
  });
  it('requireInternal needs the secret', () => {
    const r = res(); expect(requireInternal(req('wrong'), r)).toBe(false); expect(r.code).toBe(401);
    expect(requireInternal(req('cron-secret-value'), res())).toBe(true);
    expect(requireInternal(req('service-key-value'), res())).toBe(true);
  });
});

describe('rateLimited', () => {
  it('blocks after the limit', () => {
    const k = 't' + Math.random();
    for (let i = 0; i < 3; i++) expect(rateLimited(k, 3, 1000)).toBe(false);
    expect(rateLimited(k, 3, 1000)).toBe(true);
  });
});
