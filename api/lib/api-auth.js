// api/lib/api-auth.js
//
// Compliance review, 2 Dec 2026. One place that decides WHO is calling an /api endpoint and WHAT they may touch.
// The app already sends the signed-in user's token on every /api call (src/utils/apiAuth.js). Endpoints must use
// the identity from that token and never trust a user id, email or project id sent in the request body or query.
//
//   const auth = await requireUser(req, res);                    // 401 when not signed in
//   if (!auth) return;
//   if (!(await requireSelf(auth, res, { email: user_id, uuid: user_uuid }))) return;   // 403 when claiming someone else
//   if (!(await requireProject(auth, res, project_id))) return;  // 403/404 unless the project is theirs
//
// Internal callers (Nora's own cron jobs and Supabase functions) prove themselves with CRON_SECRET or the service
// key and are only accepted by endpoints that opt in with { allowInternal: true }. Internal callers name the user
// they act for in the x-nora-user header or the body, exactly as before.
import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual, createHash } from 'crypto';

let client;
const sb = () => (client ||= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } }));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bearerToken(req) {
  const h = req?.headers?.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function same(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

const serviceOk = new Map(); // token fingerprint -> expiry (positive results only, 60 s)
/** True for a genuine Supabase service-role key even if it is not the same string as this server's own copy
 *  (Supabase functions hold their own copy, and after a key rotation the two can differ for a while). Supabase itself
 *  is asked (an admin-only call), so a revoked or forged key is refused. Ordinary user tokens never reach the network call. */
export async function isServiceRoleToken(token) {
  try {
    if (!token) return false;
    let looks = token.startsWith('sb_secret_');
    if (!looks) {
      const part = token.split('.')[1];
      if (!part) return false;
      looks = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).role === 'service_role';
    }
    if (!looks) return false;
    const fp = createHash('sha256').update(token).digest('hex');
    if ((serviceOk.get(fp) || 0) > Date.now()) return true;
    const r = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users?per_page=1`, { headers: { apikey: token, Authorization: `Bearer ${token}` } });
    await r.body?.cancel?.();
    if (r.ok) { serviceOk.set(fp, Date.now() + 60000); return true; }
    return false;
  } catch { return false; }
}

export function isInternalToken(token) {
  return !!token && (same(token, process.env.CRON_SECRET) || same(token, process.env.SUPABASE_SERVICE_ROLE_KEY));
}

/** Returns { internal, userId, email, token } or null. Never throws. */
export async function authenticate(req, supabase = null) {
  try {
    const token = bearerToken(req);
    if (!token) return null;
    if (isInternalToken(token) || (await isServiceRoleToken(token))) {
      const named = String(req.headers?.['x-nora-user'] || '').trim();
      return { internal: true, userId: UUID_RE.test(named) ? named : null, email: null, token };
    }
    const { data, error } = await (supabase || sb()).auth.getUser(token);
    if (error || !data?.user?.id) return null;
    return { internal: false, userId: data.user.id, email: String(data.user.email || '').toLowerCase(), token };
  } catch {
    return null;
  }
}

/** 401 unless a signed-in user (or, with allowInternal, Nora's own server) is calling. Sends the response itself. */
export async function requireUser(req, res, { allowInternal = false } = {}) {
  const auth = await authenticate(req);
  if (!auth || (auth.internal && !allowInternal)) {
    res.status(401).json({ error: 'Please sign in' });
    return null;
  }
  return auth;
}

/** True when the id/email the caller claims is the caller. Internal callers act for whoever they name. */
export function claimsMatch(auth, { email, uuid } = {}) {
  if (!auth) return false;
  if (auth.internal) return true;
  if (uuid && String(uuid).toLowerCase() !== String(auth.userId).toLowerCase()) return false;
  if (email) {
    const e = String(email).toLowerCase();
    if (e !== auth.email && e !== String(auth.userId).toLowerCase()) return false;
  }
  return true;
}

/** 403 unless the body's user_id/user_uuid (if any) is the signed-in user. Fills nothing in: callers should read auth.userId/auth.email. */
export function requireSelf(auth, res, claimed) {
  if (!claimsMatch(auth, claimed)) {
    res.status(403).json({ error: 'Not allowed' });
    return false;
  }
  return true;
}

/** The identity an endpoint should use: the token's for signed-in users, the named one for internal callers. */
export function identity(auth, claimed = {}) {
  if (auth && !auth.internal) return { userUuid: auth.userId, userEmail: auth.email };
  return { userUuid: claimed.uuid || auth?.userId || null, userEmail: claimed.email || null };
}

/** True when the project belongs to the signed-in user. Internal callers pass. */
export async function userOwnsProject(auth, projectId, supabase = null) {
  if (!auth || !projectId) return false;
  if (auth.internal) return true;
  const { data } = await (supabase || sb()).from('projects').select('id, user_id').eq('id', projectId).maybeSingle();
  if (!data) return false;
  const owner = String(data.user_id || '').toLowerCase();
  return owner === String(auth.userId).toLowerCase() || owner === auth.email;
}

export async function requireProject(auth, res, projectId, supabase = null) {
  if (!projectId) { res.status(400).json({ error: 'project_id is required' }); return false; }
  // The same answer for "not yours" and "does not exist" so project ids cannot be probed.
  if (!(await userOwnsProject(auth, projectId, supabase))) { res.status(404).json({ error: 'Project not found' }); return false; }
  return true;
}

export async function userOwnsEmail(auth, emailId, supabase = null) {
  if (!auth || !emailId) return false;
  if (auth.internal) return true;
  // emails.id is a uuid; some callers hold the provider's own message id instead, so look that up by external_id.
  const { data } = await (supabase || sb()).from('emails').select('user_id').eq(UUID_RE.test(String(emailId)) ? 'id' : 'external_id', emailId).limit(1).maybeSingle();
  if (!data) return false;
  const owner = String(data.user_id || '').toLowerCase();
  return owner === String(auth.userId).toLowerCase() || owner === auth.email;
}

export async function isAdmin(auth, supabase = null) {
  if (!auth) return false;
  if (auth.internal) return true;
  const { data } = await (supabase || sb()).from('user_plans').select('is_admin').eq('user_id', auth.userId).maybeSingle();
  return !!data?.is_admin;
}

export async function requireAdmin(req, res, { allowInternal = false } = {}) {
  const auth = await requireUser(req, res, { allowInternal });
  if (!auth) return null;
  if (!(await isAdmin(auth))) { res.status(403).json({ error: 'Not allowed' }); return null; }
  return auth;
}

/** Endpoints that only Nora's own cron jobs or Supabase functions call. */
export function requireInternal(req, res) {
  if (!isInternalToken(bearerToken(req))) { res.status(401).json({ error: 'Unauthorized' }); return false; }
  return true;
}

// Small per-instance limiter (the same approach as api/client-diagnostic.js). Serverless instances do not share
// memory, so this stops a runaway client or a simple loop, not a distributed attack; the Vercel firewall is the
// right tool for that and is a separate, paid-plan decision.
const buckets = new Map();
export function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const b = buckets.get(key) || { n: 0, reset: now + windowMs };
  if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
  b.n += 1;
  buckets.set(key, b);
  if (buckets.size > 5000) { for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k); }
  return b.n > limit;
}

const ownerIs = (auth, v) => { const o = String(v || '').toLowerCase(); return o === String(auth.userId).toLowerCase() || o === auth.email; };

/** An AI/SOC session belongs to the caller if they own the session row, or (for notes saved before a session row existed) the project its notes belong to. */
export async function userOwnsSession(auth, sessionId, supabase = null) {
  if (!auth || !sessionId) return false;
  if (auth.internal) return true;
  const db = supabase || sb();
  const { data: s } = await db.from('ai_sessions').select('user_id, project_id').eq('id', sessionId).maybeSingle();
  if (s) return ownerIs(auth, s.user_id) || (s.project_id ? await userOwnsProject(auth, s.project_id, db) : false);
  const { data: n } = await db.from('soc_notes').select('project_id').eq('session_id', sessionId).limit(1).maybeSingle();
  return n?.project_id ? userOwnsProject(auth, n.project_id, db) : false;
}

/** True only when the session exists AND belongs to someone else. A brand-new session id (no rows yet) is not foreign. */
export async function sessionIsForeign(auth, sessionId, supabase = null) {
  if (!auth || !sessionId || auth.internal) return false;
  if (await userOwnsSession(auth, sessionId, supabase)) return false;
  const db = supabase || sb();
  const { data: s } = await db.from('ai_sessions').select('id').eq('id', sessionId).maybeSingle();
  if (s) return true;
  const { data: n } = await db.from('soc_notes').select('session_id').eq('session_id', sessionId).limit(1).maybeSingle();
  return !!n;
}

/** A Schedule of Condition report belongs to the caller through its project. */
export async function userOwnsSocReport(auth, reportId, supabase = null) {
  if (!auth || !reportId) return false;
  if (auth.internal) return true;
  const db = supabase || sb();
  const { data: r } = await db.from('soc_reports').select('project_id').eq('id', reportId).maybeSingle();
  return r?.project_id ? userOwnsProject(auth, r.project_id, db) : false;
}

/** Several checks at once; one shared 404 answer so ids cannot be probed. */
export async function requireOwned(auth, res, { projects = [], sessions = [], reports = [] } = {}) {
  const deny = () => { res.status(404).json({ error: 'Not found' }); return false; };
  for (const p of [].concat(projects).filter(Boolean)) if (!(await userOwnsProject(auth, p))) return deny();
  for (const x of [].concat(sessions).filter(Boolean)) if (!(await userOwnsSession(auth, x))) return deny();
  for (const r of [].concat(reports).filter(Boolean)) if (!(await userOwnsSocReport(auth, r))) return deny();
  return true;
}

/**
 * Which of these email_attachments ids belong to the signed-in user (through the email they came with).
 * Internal callers own everything. Returns a Set of ids.
 */
export async function ownedAttachmentIds(auth, ids, supabase = null) {
  const list = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!auth || !list.length) return new Set();
  if (auth.internal) return new Set(list);
  const db = supabase || sb();
  const { data: atts } = await db.from('email_attachments').select('id, email_id, email_external_id').in('id', list);
  if (!atts?.length) return new Set();
  const emailIds = [...new Set(atts.map(a => a.email_id).filter(Boolean))];
  const externalIds = [...new Set(atts.map(a => a.email_external_id).filter(Boolean))];
  const mine = r => { const o = String(r.user_id || '').toLowerCase(); return o === String(auth.userId).toLowerCase() || o === auth.email; };
  const okIds = new Set(); const okExt = new Set();
  if (emailIds.length) { const { data } = await db.from('emails').select('id, user_id').in('id', emailIds); (data || []).filter(mine).forEach(r => okIds.add(String(r.id))); }
  if (externalIds.length) { const { data } = await db.from('emails').select('external_id, user_id').in('external_id', externalIds); (data || []).filter(mine).forEach(r => okExt.add(String(r.external_id))); }
  return new Set(atts.filter(a => (a.email_id && okIds.has(String(a.email_id))) || (a.email_external_id && okExt.has(String(a.email_external_id)))).map(a => String(a.id)));
}

/**
 * Wrap a handler so it only runs for an authorised caller.
 *   export default withUser(handler, { claim: req => ({ email: req.body?.user_id }), project: req => req.body?.project_id })
 * - CORS preflight (OPTIONS) passes straight through.
 * - claim(req):   the user id/email/uuid the request says it is for; must be the signed-in user (403 otherwise).
 * - project(req): a project id the request touches; must be the signed-in user's (404 otherwise).
 * - newSession(req): like session, but a not-yet-existing id is allowed (first note of a new session).
 * - session(req) / report(req): AI or Schedule of Condition session / report ids (single id or array) that must be theirs.
 * - admin: true   only administrators.
 * - allowInternal: Nora's own cron jobs / Supabase functions (CRON_SECRET or service key) may call it.
 * The authenticated caller is passed to the handler as a third argument.
 */
export function withUser(handler, { claim, project, session, newSession, report, admin = false, allowInternal = false } = {}) {
  return async function guarded(req, res) {
    if (req.method === 'OPTIONS') return handler(req, res);
    const auth = admin ? await requireAdmin(req, res, { allowInternal }) : await requireUser(req, res, { allowInternal });
    if (!auth) return undefined;
    try {
      if (claim) {
        const c = claim(req) || {};
        if (!requireSelf(auth, res, c)) return undefined;
      }
      if (project) {
        const p = project(req);
        if (p !== undefined && !(await requireProject(auth, res, p))) return undefined;
      }
      if (newSession) {
        // A session id the client may be creating right now: refuse only when it already exists and is someone else's.
        const ns = newSession(req);
        if (ns && (await sessionIsForeign(auth, ns))) return res.status(404).json({ error: 'Not found' });
      }
      if (session || report) {
        if (!(await requireOwned(auth, res, { sessions: session ? session(req) : [], reports: report ? report(req) : [] }))) return undefined;
      }
    } catch (e) {
      console.error('[api-auth] check failed:', e.message);
      return res.status(500).json({ error: 'Could not check access' });
    }
    return handler(req, res, auth);
  };
}
