// The filter for finding a person's emails by the name or address the user typed, for the PostgREST `.or()` call.
// Every word of a full name must appear in the sender name (so "Rob French" also finds "French, Rob"), or the typed
// words joined together must appear in the sender address. Characters that would change the filter's own syntax
// (commas, brackets, quotes, percent signs) are stripped, so what the user types can only ever be a search word.

export function senderSearchWords(senderName) {
  return String(senderName || '')
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9'\-@._]/g, ''))
    .filter(Boolean)
    .slice(0, 5);
}

export function buildSenderFilter(senderName) {
  const words = senderSearchWords(senderName);
  if (!words.length) return null;
  const name = words.length > 1
    ? `and(${words.map((w) => `sender_name.ilike.%${w}%`).join(',')})`
    : `sender_name.ilike.%${words[0]}%`;
  return `${name},sender_email.ilike.%${words.join('')}%`;
}

// Whose emails these are. The emails table records the owner two ways: a user id (most users) or the mailbox address
// (older accounts, including the original one). Both mean "mine", exactly as the app's other ownership checks treat them.
// Returns a PostgREST `.or()` filter, or null when there is nothing to match (so nothing is searched).
export function buildOwnerFilter(userId, userEmail) {
  const parts = [];
  const id = String(userId || '').replace(/[^A-Za-z0-9\-]/g, '');
  if (id) parts.push(`user_id.eq.${id}`);
  // % and _ are wildcards in ilike; an address never needs them, so they are dropped rather than escaped.
  const email = String(userEmail || '').trim().toLowerCase().replace(/[^a-z0-9.+@\-]/g, '');
  if (email.includes('@')) parts.push(`user_id.ilike.${email}`);
  return parts.length ? parts.join(',') : null;
}

// The same filter for several possible names at once: each pair needs both words in the sender name.
export function buildNamePairsFilter(pairs) {
  const parts = (pairs || [])
    .map((pair) => senderSearchWords((pair || []).join(' ')))
    .filter((w) => w.length === 2)
    .map((w) => `and(sender_name.ilike.%${w[0]}%,sender_name.ilike.%${w[1]}%)`);
  return parts.length ? parts.join(',') : null;
}
