// Seals the raw notice-response token before it is stored in notice_response_short_links.response_token, so a copy of
// the database (or a leaked backup / SQL result) no longer gives working response links. AES-256-GCM.
//
// Keys come from the secret ring (api/lib/secret-ring.js): new values are sealed with NOTICE_RESPONSE_LINK_SECRET when it
// is set (otherwise the service-role key, as before), and old values still open with the previous secret or the
// service-role key. Setting NOTICE_RESPONSE_LINK_SECRET therefore never makes an existing sealed token unreadable.
// openTokenInfo() reports whether a value was sealed with the current primary key so callers can re-seal it lazily.
// Legacy rows hold the raw token; open() accepts both.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { ring } from './secret-ring.js';

const PREFIX = 'v1.';
const keyFor = (secret) => createHash('sha256').update('nora-notice-token-vault-v1:' + secret).digest();

export const isSealed = (value) => typeof value === 'string' && value.startsWith(PREFIX);

export function sealToken(token) {
  const secret = ring('NOTICE_RESPONSE_LINK_SECRET')[0];
  if (!secret) throw new Error('Notice token key missing');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret), iv);
  const ct = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
}

/** { token, current } - current is true only for a value sealed with the primary key. token is null when unreadable. */
export function openTokenInfo(stored, { primaryOnly = false } = {}) {
  if (!stored) return { token: null, current: false };
  if (!isSealed(stored)) return { token: String(stored), current: false }; // legacy row: raw token
  const [iv, tag, ct] = stored.slice(PREFIX.length).split('.').map((s) => Buffer.from(s, 'base64url'));
  const keys = primaryOnly ? ring('NOTICE_RESPONSE_LINK_SECRET').slice(0, 1) : ring('NOTICE_RESPONSE_LINK_SECRET');
  for (let i = 0; i < keys.length; i++) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', keyFor(keys[i]), iv);
      decipher.setAuthTag(tag);
      return { token: Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8'), current: i === 0 };
    } catch { /* try the next key */ }
  }
  return { token: null, current: false }; // no key opens it: treat the link as unavailable
}

export function openToken(stored, opts) {
  return openTokenInfo(stored, opts).token;
}
