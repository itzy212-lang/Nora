// auth.admin.listUsers() returns one page (50 users) unless told otherwise, so any lookup that used the first page would
// stop finding users once a deployment has more than 50 subscribers. These helpers read every page.
export async function listAllAuthUsers(supabase, { perPage = 200, maxPages = 100 } = {}) {
  const users = [];
  for (let page = 1; page <= maxPages; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) return { data: { users }, error };
    const batch = data?.users || [];
    users.push(...batch);
    if (batch.length < perPage) break;
  }
  return { data: { users }, error: null };
}

export async function findAuthUserByEmail(supabase, email) {
  const target = String(email || '').trim().toLowerCase();
  if (!target) return { user: null, error: null };
  const { data, error } = await listAllAuthUsers(supabase);
  if (error) return { user: null, error };
  return { user: data.users.find((u) => (u.email || '').toLowerCase() === target) || null, error: null };
}
