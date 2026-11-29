// api/lib/staff-auth.js
//
// Sign-in for Nora staff, completely separate from Nora users (Supabase auth). A staff member has a row in
// nora_staff, signs in with email + a 6-digit authenticator (TOTP, RFC 6238) code, and gets a server-side session
// (staff_sessions) held in an HttpOnly cookie. Nothing here touches user accounts.
import crypto from 'node:crypto';

export const SESSION_HOURS = 12;
export const COOKIE = 'nora_staff';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
export const newToken = () => crypto.randomBytes(32).toString('base64url');

export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  let bits = 0, value = 0; const out = [];
  for (const c of String(str).toUpperCase().replace(/=+$/, '')) {
    const i = B32.indexOf(c); if (i < 0) continue;
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export const newSecret = () => base32Encode(crypto.randomBytes(20));

export function totpAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
/** Returns the matching time step (within one step either side) or null. */
export function verifyTotp(secret, code, now = Date.now()) {
  if (!/^\d{6}$/.test(String(code || ''))) return null;
  const step = Math.floor(now / 30000);
  for (const s of [step, step - 1, step + 1]) {
    const a = Buffer.from(totpAt(secret, s)); const b = Buffer.from(String(code));
    if (crypto.timingSafeEqual(a, b)) return s;
  }
  return null;
}
export const otpauthUri = (email, secret) => `otpauth://totp/${encodeURIComponent(`Nora Staff:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('Nora Staff')}&digits=6&period=30`;

export function readCookie(req, name = COOKIE) {
  const m = String(req.headers?.cookie || '').split(/;\s*/).find(c => c.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
export const sessionCookie = token => `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}`;
export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/** The signed-in, active staff member for this request, or null. */
export async function staffFromRequest(supabase, req) {
  const token = readCookie(req);
  if (!token) return null;
  const { data: s } = await supabase.from('staff_sessions').select('staff_id, expires_at, revoked_at').eq('token_hash', sha256(token)).maybeSingle();
  if (!s || s.revoked_at || Date.parse(s.expires_at) < Date.now()) return null;
  const { data: staff } = await supabase.from('nora_staff').select('id, email, name, active').eq('id', s.staff_id).maybeSingle();
  return staff?.active ? staff : null;
}
