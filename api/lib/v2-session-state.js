// api/lib/v2-session-state.js
//
// What Nora keeps for one conversation, in the conversation's own session row (ai_sessions.metadata): the working position
// and the draft versions. Read and written only for the signed-in user's own session.

import { emptyPosition } from './v2-working-position.js';

export async function loadSessionState(sb, sessionId, userId) {
  if (!sb || !sessionId || !userId) return null;
  try {
    const { data } = await sb.from('ai_sessions').select('id, metadata').eq('id', sessionId).eq('user_id', userId).maybeSingle();
    if (!data) return null;
    const md = data.metadata || {};
    const p = md.working_position;
    return { metadata: md, position: p && Array.isArray(p.entries) ? p : emptyPosition(), versions: Array.isArray(md.draft_versions) ? md.draft_versions : [] };
  } catch { return null; }
}

export async function saveSessionState(sb, sessionId, userId, state) {
  if (!sb || !sessionId || !userId || !state) return false;
  try {
    const { error } = await sb.from('ai_sessions').update({ metadata: { ...(state.metadata || {}), working_position: state.position, draft_versions: state.versions } }).eq('id', sessionId).eq('user_id', userId);
    return !error;
  } catch { return false; }
}
