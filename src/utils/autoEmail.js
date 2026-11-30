// Tells the server an adjoining owner's response was just recorded, so it can send the building owner's automatic email
// (only if the user has switched it on in Settings > Automations). Fire and forget: it can never get in the way.
import sb from '../supabaseClient';

export async function triggerAoResponseEmail(projectId, ao, outcome) {
  try {
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    if (!token || !projectId || !ao) return;
    await fetch('/api/auto-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ project_id: projectId, ao_id: ao.id ?? ao.num, outcome }),
    });
  } catch { /* never blocks the status change */ }
}
