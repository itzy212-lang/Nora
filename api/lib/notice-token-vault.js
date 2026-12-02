// Seals the raw notice-response token before it is stored in notice_response_short_links.response_token, so a copy of
// the database (or a leaked backup / SQL result) no longer gives working response links. AES-256-GCM, key derived from
// NOTICE_RESPONSE_LINK_SECRET (falls back to the service key, as the link signing does). Legacy rows hold the raw token;
// open() accepts both, and the redirect upgrades a legacy row the first time it is used.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

const PREFIX = 'v1.';
const keyBytes = () => {
  const secret = process.env.NOTICE_RESPONSE_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('Notice token key missing');
  return createHash('sha256').update('nora-notice-token-vault-v1:' + secret).digest();
};

export const isSealed = (value) => typeof value === 'string' && value.startsWith(PREFIX);

export function sealToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(), iv);
  const ct = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
}

export function openToken(stored) {
  if (!stored) return null;
  if (!isSealed(stored)) return String(stored); // legacy row: raw token
  try {
    const [iv, tag, ct] = stored.slice(PREFIX.length).split('.').map((s) => Buffer.from(s, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', keyBytes(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null; // wrong key or damaged value: treat the link as unavailable
  }
}
