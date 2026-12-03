// Encrypts staff authenticator (TOTP) secrets at rest (AES-256-GCM, prefix "enc1."), so a copy of the database no longer
// lets anyone generate staff codes. Keys come from the secret ring (STAFF_TOTP_SECRET, else the service-role key, with
// *_PREVIOUS accepted), so rotating either never locks staff out.
// Existing plaintext secrets keep working: openSecret() accepts both, and staff.js re-encrypts a plaintext secret the
// next time that person signs in successfully. Staff do not need to re-enrol.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { ring } from './secret-ring.js';

const PREFIX = 'enc1.';
const keyFor = (secret) => createHash('sha256').update('nora-staff-totp-v1:' + secret).digest();

export const isEncrypted = (v) => typeof v === 'string' && v.startsWith(PREFIX);

export function sealSecret(secret) {
  const key = ring('STAFF_TOTP_SECRET')[0];
  if (!key) throw new Error('Staff secret key missing');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyFor(key), iv);
  const ct = Buffer.concat([c.update(String(secret), 'utf8'), c.final()]);
  return PREFIX + [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.');
}

/** { secret, current } - secret is null when no key opens it. current is true for plaintext-free, primary-key values only. */
export function openSecretInfo(stored, { primaryOnly = false } = {}) {
  if (!stored) return { secret: null, current: false };
  if (!isEncrypted(stored)) return { secret: String(stored), current: false }; // legacy plaintext
  const [iv, tag, ct] = stored.slice(PREFIX.length).split('.').map((s) => Buffer.from(s, 'base64url'));
  const keys = primaryOnly ? ring('STAFF_TOTP_SECRET').slice(0, 1) : ring('STAFF_TOTP_SECRET');
  for (let i = 0; i < keys.length; i++) {
    try {
      const d = createDecipheriv('aes-256-gcm', keyFor(keys[i]), iv);
      d.setAuthTag(tag);
      return { secret: Buffer.concat([d.update(ct), d.final()]).toString('utf8'), current: i === 0 };
    } catch { /* next key */ }
  }
  return { secret: null, current: false };
}

export const openSecret = (stored, opts) => openSecretInfo(stored, opts).secret;
