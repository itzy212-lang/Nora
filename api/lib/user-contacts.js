// The signed-in user's contacts, read by the server itself. The browser also sends them with each chat message, but that
// depends on a fetch finishing in the browser first and has arrived empty before (see the notes in src/hooks/useEly.js).
// The server knows who is signed in, so when nothing usable arrives it reads them directly.

// The browser puts a placeholder row in the list when its fetch came back empty; that is not a contact.
export function usableContacts(list) {
  return (Array.isArray(list) ? list : []).filter((c) => c && typeof c === 'object' && !c.__fetch_error && (c.name || c.email));
}

export async function loadUserContacts(sb, userId, limit = 500) {
  if (!sb || !userId) return [];
  try {
    const { data, error } = await sb
      .from('contacts')
      .select('name, firm, email, phone, type')
      .eq('user_id', userId)
      .order('name', { ascending: true })
      .limit(limit);
    if (error) throw error;
    return usableContacts(data);
  } catch (err) {
    console.warn('[ely-smart] loadUserContacts failed:', err.message);
    return [];
  }
}

// What the chat uses: the browser's list when it has real contacts, otherwise the user's own from the database.
export async function resolveContacts({ sent, sb, userId }) {
  const fromBrowser = usableContacts(sent);
  if (fromBrowser.length) return { contacts: fromBrowser, source: 'browser' };
  return { contacts: await loadUserContacts(sb, userId), source: 'database' };
}
