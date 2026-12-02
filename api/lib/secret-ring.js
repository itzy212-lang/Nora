// Ordered list of secrets that may sign or protect a value, newest first.
//
// Several features derive keys from a server secret (notice response links, sealed notice tokens, LOA signer links,
// portal sessions, OAuth state). They used to fall back to the Supabase service-role key, which meant rotating that
// key would silently break every link already sent out. The ring makes rotation safe:
//   1. <NAME>            the dedicated secret (used for everything new)
//   2. <NAME>_PREVIOUS   the secret it replaced, kept while old values still exist
//   3. the Supabase service-role key, and SUPABASE_SERVICE_ROLE_KEY_PREVIOUS, accepted only for reading old values
// New values are always made with ring(name)[0]; existing values are checked against every entry.
export function ring(name) {
  const env = process.env;
  const list = [env[name], env[name + '_PREVIOUS'], env.SUPABASE_SERVICE_ROLE_KEY, env.SUPABASE_SERVICE_ROLE_KEY_PREVIOUS]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  return [...new Set(list)];
}

export const primary = (name) => ring(name)[0] || null;
