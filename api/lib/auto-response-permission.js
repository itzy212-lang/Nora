// Who may have Nora respond to email automatically.
//
// Two switches, both must be on, and both default to OFF for every new subscriber:
//   1. user_plans.auto_response_authorised  - granted by the main administrator only (api/admin-users.js).
//   2. firm_settings.nora_auto_draft        - the subscriber's own switch for automatic drafting.
//      firm_settings.nora_auto_send         - the subscriber's own switch for sending without review (needs 1 and 2 too).
// A subscriber can read user_plans but never write it, so they cannot grant themselves the permission.
const asBool = (v) => v === true;

/** Pure: effective permissions from the two rows. */
export function resolveAutoResponse(plan, settings) {
  const authorised = asBool(plan?.auto_response_authorised);
  const draft = authorised && asBool(settings?.nora_auto_draft);
  const send = draft && asBool(settings?.nora_auto_send);
  return { authorised, draft, send };
}

/** Permissions for every user in one pass (used by the cron). Fails closed: a read error means nobody is permitted. */
export async function loadAutoResponsePermissions(supabase) {
  const map = new Map();
  try {
    const [{ data: plans, error: pe }, { data: settings, error: se }] = await Promise.all([
      supabase.from('user_plans').select('user_id, auto_response_authorised'),
      supabase.from('firm_settings').select('user_id, nora_auto_draft, nora_auto_send'),
    ]);
    if (pe || se) throw (pe || se);
    const settingsById = new Map((settings || []).map((s) => [s.user_id, s]));
    for (const p of plans || []) map.set(p.user_id, resolveAutoResponse(p, settingsById.get(p.user_id)));
  } catch (e) {
    console.warn('[auto-response] could not read permissions, automatic responses are off for everyone this run:', e.message);
    map.clear();
  }
  const none = { authorised: false, draft: false, send: false };
  return {
    get: (userId) => map.get(userId) || none,
    canDraft: (userId) => !!userId && (map.get(userId) || none).draft,
    canSend: (userId) => !!userId && (map.get(userId) || none).send,
  };
}

/** Permissions for one user. */
export async function autoResponseFor(supabase, userId) {
  if (!userId) return { authorised: false, draft: false, send: false };
  const [{ data: plan }, { data: settings }] = await Promise.all([
    supabase.from('user_plans').select('auto_response_authorised').eq('user_id', userId).maybeSingle(),
    supabase.from('firm_settings').select('nora_auto_draft, nora_auto_send').eq('user_id', userId).maybeSingle(),
  ]);
  return resolveAutoResponse(plan, settings);
}
